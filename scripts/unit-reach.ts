import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, normalize, relative, resolve } from "node:path";
import ts from "typescript";

/**
 * INF-9437's audit, the captain's pick "4. Capped two-hop reach, replacing reactive rows":
 * also select an unedited test file that imports a module importing a changed file,
 * when at most this many test files import that middle module.
 *
 * Tuned by replay (INF-9787's fix 6): over 197 branch-check heads, middle modules with 26 to 40
 * test importers added about 4% of the selected tests' measured seconds and no known catch.
 * The widest catch two-hop reach owns, src/shared/providers.ts reaching the Claude classifier
 * test, goes through a middle module with 20 test importers; 25 leaves room for a few more.
 * A catch whose middle module grows past this cap needs a contract row below.
 */
export const TWO_HOP_IMPORTER_CAP = 25;

export const VITEST_FILE = /^(src|tests)\/.+\.test\.tsx?$/;

/** What the compiler reads as a module; any other imported file is data. */
const CODE_FILE = /\.[cm]?[jt]sx?$/;

/**
 * Served text: words the app serves its agents, which a test reads through
 * the module that builds the prompt (INF-2925's audit: the crew prompt's
 * budget test imports piResources.ts, which imports the generated runbook
 * fallback, two edges from the change). A served-text module is carried like
 * data, one step past the test's own imports, and a test naming a folder
 * that holds it, as the runbook loaders' tests do, reads it too.
 */
export function servedText(path: string): boolean {
  return path.startsWith("resources/runbooks/") || path === "src/core/runbooks/fallback.generated.ts";
}

export function unitFiles(root: string): string[] {
  return ["src", "tests"]
    .flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
        .filter((file) => VITEST_FILE.test(file)),
    )
    .sort();
}

/**
 * Explicit indirect contracts that capped two-hop reach does not cover:
 * hub middle modules (> TWO_HOP_IMPORTER_CAP test importers), chains of
 * three or more hops, and non-import readers such as globs or literal paths.
 */
const CONTRACT_DEPENDENCIES: ReadonlyArray<{
  owns: (path: string, root: string) => boolean;
  readers: readonly string[];
  includeTests?: true;
}> = [
  {
    owns: (path) =>
      path === "src/core/orchestrator/taskMoves.ts" ||
      path === "src/core/orchestrator/computerMoveEligibility.ts",
    readers: [
      "src/core/orchestrator/taskMoves.test.ts",
      "src/core/orchestrator/taskMoves.computer.test.ts",
    ],
  },
  // The tests that route a task again off a model that left every level reach
  // its owner three hops away, through crewHarness or placedHome and CrewSupervisor.
  {
    owns: (path) => path === "src/core/orchestrator/modelReroutes.ts",
    readers: [
      "src/core/orchestrator/crewSessions.leftModel.test.ts",
      "src/core/orchestrator/crewSessions.leftModelThere.test.ts",
      "src/core/orchestrator/crewSessions.useOnWait.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
    ],
  },
  {
    owns: (path) => path.startsWith("src/shared/channels/"),
    readers: ["src/shared/actions.test.ts", "src/shared/ipc.test.ts"],
  },
  {
    owns: (path) => path === "src/core/storage/migrations.ts",
    readers: [
      "src/core/storage/decisionMigrations.test.ts",
      "src/core/storage/inboxMigrations.test.ts",
      "src/core/storage/retireKeepOpen.test.ts",
    ],
  },
  // The wake words pins read every wake's words byte for byte through
  // tests/helpers/wakeWords.ts and wakes.ts, which takes them from its
  // `*Wakes.ts` modules, and the waiting messages' words they quote: a
  // changed wake reached the merge batch unread (INF-3614).
  {
    owns: (path) =>
      /^src\/core\/orchestrator\/(wakes|[a-z]+Wakes|waitingWords)\.ts$/.test(path),
    readers: [
      "src/core/orchestrator/wakes.words.batches.test.ts",
      "src/core/orchestrator/wakes.words.cards.test.ts",
      "src/core/orchestrator/wakes.words.corrections.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.checks.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.forge.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.test.ts",
      "src/core/orchestrator/wakes.words.finishedOpen.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.captain.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.idle.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.notices.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.outages.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.reports.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.starts.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.turns.test.ts",
    ],
  },
  // The alpha's build-list test walks the desktop build's imports into
  // scripts/ and refuses a script the build reaches that the alpha's list of
  // what it builds from leaves out: a new build script missing from that list
  // passed its pull request check and failed the alpha cut (INF-4500's weekly
  // audit, addition 6).
  {
    owns: (path) => path.startsWith("scripts/"),
    readers: ["tests/release-workflows-alpha-cut.test.ts"],
  },
  // The Claude session contract runs the co-released client through
  // tests/e2e/mockClaudeClient.ts, which loads the provider catalog: a hub
  // over TWO_HOP_IMPORTER_CAP (28 test importers).
  {
    owns: (path) => path === "src/shared/providers.ts",
    readers: ["src/core/claude/claudeSession.contract.integration.test.ts"],
  },
  // The publication tests pin putIn's exact arguments, through the forge
  // barrel (a hub over TWO_HOP_IMPORTER_CAP) and tests/helpers/prCiHarness.ts.
  {
    owns: (path) => path === "src/core/forge/forge.ts",
    readers: [
      "src/core/orchestrator/changeCutover.test.ts",
      "src/core/orchestrator/changePublication.stories.test.ts",
      "src/core/orchestrator/mergeReviews.test.ts",
    ],
  },
  // A placed computer's working copy is published through the delivery that
  // tests/helpers/placedHome.ts builds: an address guard refused its stand-in.
  {
    owns: (path) =>
      path === "src/core/orchestrator/changePublication.ts" ||
      path === "src/core/orchestrator/changeContext.ts",
    readers: ["src/core/placed/placedWorkingCopies.test.ts"],
  },
  // The fixed-context ledgers pin the tool words served to the first mate
  // and a crewmate, through the supervisor and its tool modules (widened to
  // `*Tool.ts` in INF-9437 so single-tool files such as personalizeTool.ts
  // select the ledgers too).
  {
    owns: (path) => /^src\/core\/pi\/[a-zA-Z]+Tools?\.ts$/.test(path),
    readers: ["tests/crewmate-fixed-context.test.ts", "tests/firstmate-fixed-context.test.ts"],
  },
  // The task service's close and drop, a crewmate's own filings and the read of
  // the captain's task card clicks sit behind TaskService's own methods, a hub
  // over TWO_HOP_IMPORTER_CAP, so the tests that drive them reach them only
  // through it.
  {
    owns: (path) => path === "src/core/tasks/recordCloses.ts",
    readers: [
      "src/core/orchestrator/doneClose.test.ts",
      "src/core/orchestrator/taskDrop.test.ts",
      "src/core/tasks/recordConcerns.test.ts",
      "src/core/tasks/taskService.graph.test.ts",
      "src/core/tasks/taskService.stepDrop.test.ts",
      "src/core/tasks/taskService.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/tasks/crewFilings.ts",
    readers: [
      "src/core/orchestrator/crewStarted.automation.test.ts",
      "src/core/tasks/taskProtocol.view.test.ts",
      "src/core/tasks/taskService.graph.test.ts",
      "src/core/tasks/taskService.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/tasks/taskCardClicks.ts",
    readers: [
      "src/core/orchestrator/idleLadder.test.ts",
      "src/core/tasks/taskService.graph.test.ts",
    ],
  },
  // The answers to a device's link at /pair and to a request for the app at
  // /firstmate sit behind startConnection's listener, a hub over
  // TWO_HOP_IMPORTER_CAP, so the tests that post to them reach them only
  // through it.
  {
    owns: (path) => path === "src/core/connection/pairRequest.ts",
    readers: [
      "src/core/connection/connection.test.ts",
      "src/core/connection/localDoor.test.ts",
      "src/core/tailscale/admissionEquivalence.test.ts",
      "src/main/shell.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/connection/homeApp.ts",
    readers: [
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/joinCommand.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/tailscale/admissionEquivalence.test.ts",
    ],
  },
  // The started core broadcasts through the services' presentation and
  // notifications, three or more hops from core.projects.test.ts and the
  // beside window's test.
  {
    owns: (path) =>
      path === "src/core/tasks/homeTaskProtocol.ts" ||
      path === "src/core/tasks/homeCrewRecords.ts" ||
      path === "src/core/tasks/workPresentation.ts" ||
      path === "src/core/notifications.ts",
    readers: ["src/core/core.projects.test.ts"],
  },
  {
    owns: (path) => path === "src/core/notifications.ts",
    readers: ["src/main/shell.beside.test.ts"],
  },
  // The thread migrations read cardThreadRows through cardStore and
  // tests/helpers/cardServiceHarness.ts (three hops).
  {
    owns: (path) => path === "src/core/storage/cardThreadRows.ts",
    readers: ["src/core/storage/cardThreadMigrations.test.ts"],
  },
  // The placed Claude contract reads the call ledger's bytes through
  // tests/helpers/placedContractWorld.ts.
  {
    owns: (path) => path === "src/core/placed/placedLedger.ts",
    readers: ["src/core/placed/placedClaude.contract.test.ts"],
  },
  // A program's parts get their briefs through tests/helpers/crewHarness.ts.
  {
    owns: (path) => path === "src/core/program/programRunner.ts",
    readers: ["src/core/orchestrator/crewPrograms.test.ts"],
  },
  // A placed computer's copies and sessions run under tests/helpers/placedHome.ts.
  {
    owns: (path) =>
      path === "src/core/placed/placedCopies.ts" || path === "src/core/placed/placedSessions.ts",
    readers: ["src/core/placed/placedCallbacks.test.ts"],
  },
  {
    owns: (path) => path === "src/core/placed/placedCopies.ts",
    readers: ["src/core/placed/placedSignIns.test.ts"],
  },
  // The crewmate wake words quote the override sentences the wakes take
  // from the shared holds module.
  {
    owns: (path) => path === "src/shared/holds.ts",
    readers: ["src/core/orchestrator/wakes.words.crewmate.test.ts"],
  },
  // The GitLab review runs through tests/helpers/prCiHarness.ts, which
  // reaches the publication's repository three hops away.
  {
    owns: (path) => path === "src/core/orchestrator/publicationRepo.ts",
    readers: ["tests/gitlabMergeReview.test.ts"],
  },
  // The workflow tests read every workflow's job names through
  // tests/helpers/ciJobNames.ts: a renamed job failed cut-stop.test.ts.
  {
    owns: (path) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path),
    readers: [
      "tests/batch-pull.alpha.test.ts",
      "tests/batch-pull.confirm.test.ts",
      "tests/batch-pull.main.test.ts",
      "tests/batch-pull.test.ts",
      "tests/ci-job-names.test.ts",
      "tests/cut-stop.test.ts",
      "tests/installer-reuse.test.ts",
      "tests/journey-budget.test.ts",
      "tests/phone-order.test.ts",
      "tests/release-workflows-main-check.test.ts",
      "tests/release-workflows-verification.test.ts",
    ],
  },
  // The settings and thread migrations open their database through db.ts
  // (a hub over TWO_HOP_IMPORTER_CAP), which runs migrations and builds indexes.
  {
    owns: (path) =>
      path === "src/core/storage/migrations.ts" || path === "src/core/storage/queryIndexes.ts",
    readers: [
      "src/core/storage/cardThreadMigrations.test.ts",
      "src/core/storage/settingsMigrations.test.ts",
    ],
  },
  // These four tests pin the exact arguments a card reply passes to the first
  // mate, through tests/helpers/crewHarness.ts (a hub over TWO_HOP_IMPORTER_CAP).
  {
    owns: (path) =>
      /^src\/core\/orchestrator\/(cardActions|crewSupervisorOptions|firstmateAgent|firstmateContext|projectFilter)\.ts$/.test(
        path,
      ),
    readers: [
      "src/core/orchestrator/cardActions.settle.test.ts",
      "src/core/orchestrator/cardAnnotations.test.ts",
      "src/core/orchestrator/idleLadder.test.ts",
      "src/core/orchestrator/starts.queued.test.ts",
    ],
  },
  // INF-9437's audit, the captain's pick "1. Four reach rows" (the `*Tool.ts`
  // widening sits above): firstmateTools.ts reaches firstmateAgent.actions.test.ts
  // through three hops, mac-unit-gates.test.ts globs every test file, and
  // core.capture.test.ts boots the whole core.
  {
    owns: (path) => path === "src/core/orchestrator/firstmateTools.ts",
    readers: ["src/core/orchestrator/firstmateAgent.actions.test.ts"],
  },
  {
    owns: (path) => VITEST_FILE.test(path),
    includeTests: true,
    readers: ["tests/mac-unit-gates.test.ts"],
  },
  {
    owns: (path) => path.startsWith("src/core/"),
    readers: ["src/core/core.capture.test.ts"],
  },
  // INF-10224's audit, the captain's pick "1. Six reach rows for tests that read
  // files at run time" (repo rule). Each row names the late fault it answers.
  //
  // The appearance save test reaches the look's slice only through the shell
  // store, a hub over TWO_HOP_IMPORTER_CAP: a change to when a save settles
  // passed its branch check and failed merge batch #626 (INF-9347).
  {
    owns: (path) => path === "src/renderer/src/app/appearance.ts",
    readers: ["src/renderer/src/app/appearance.test.ts"],
  },
  // The Linux native modules test loads electron-builder, whose builder-util
  // installs source-map-support for its whole worker, after which the statement
  // census names compiled lines: merge batch #626 failed on statement-check.test.ts
  // after a change edited only the first (INF-9098). vitest.config.ts now runs the
  // first in a process of its own, so a change to that config reaches the census too.
  {
    owns: (path) => path === "tests/linux-native-modules.test.ts" || path === "vitest.config.ts",
    includeTests: true,
    readers: ["tests/statement-check.test.ts"],
  },
  // The first mate capture test pins refusal words its tools build through
  // askAttribution.ts and refusalList.ts, three hops or more away: a reworded
  // origin refusal failed merge batch #626 (INF-9109).
  {
    owns: (path) =>
      path === "src/shared/refusalList.ts" ||
      path === "src/core/orchestrator/askAttribution.ts" ||
      /^src\/core\/pi\/[a-zA-Z]+Tools?\.ts$/.test(path),
    readers: ["src/core/orchestrator/firstmateAgent.capture.test.ts"],
  },
  // The release handoff test runs the publication scripts as child processes
  // with a storage stand-in preloaded: uploading every download file at once
  // failed merge batch #658 (INF-9681).
  {
    owns: (path) => path === "scripts/publish-downloads.ts" || path === "scripts/release-storage.mjs",
    readers: ["tests/release-workflows-handoff.test.ts"],
  },
  // The secret task folder test builds the command process into one bundle and
  // forks it, so every file the bundle inlines is read at run time: a change that
  // pulled SQLite into the bundle failed merge batch #338 (INF-8265, repaired by INF-8390).
  {
    owns: (path, root) => axiProcessBundle(root).has(path),
    readers: ["src/core/axi/secretTaskFolder.test.ts"],
  },
];

const AXI_PROCESS_ENTRY = "src/core/axi/axiProcess.ts";
const bundleCache = new Map<string, ReadonlySet<string>>();

/**
 * The project files tests/helpers/axiProcessBundle.ts inlines into the command
 * process: the value imports of its entry, followed to the end, with the data
 * they import. This one bundle is the only closure the reader builds, because a
 * test forks it and so reads all of it; built once per root, only when a change
 * could reach its reader.
 */
function axiProcessBundle(root: string): ReadonlySet<string> {
  const known = bundleCache.get(root);
  if (known) return known;
  const config = ts.readConfigFile(join(root, "tsconfig.node.json"), ts.sys.readFile);
  const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root).options;
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const files = new Set<string>();
  const pending = [AXI_PROCESS_ENTRY];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const absolute = join(root, file);
    if (!CODE_FILE.test(file) || !existsSync(absolute)) continue;
    const visit = (node: ts.Node): void => {
      let specifier: string | undefined;
      if (
        (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) ||
        (ts.isExportDeclaration(node) && !node.isTypeOnly)
      ) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
          specifier = node.moduleSpecifier.text;
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        specifier = node.arguments[0].text;
      }
      if (specifier !== undefined) {
        const bare = specifier.replace(/\?.*$/, "");
        const resolved =
          ts.resolveModuleName(bare, absolute, options, ts.sys, cache).resolvedModule
            ?.resolvedFileName ?? (bare.startsWith(".") ? resolve(dirname(absolute), bare) : undefined);
        const imported = resolved === undefined ? undefined : relative(root, resolved);
        if (imported && !imported.startsWith("..") && !imported.includes("node_modules/"))
          pending.push(imported);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true));
  }
  bundleCache.set(root, files);
  return files;
}

/**
 * Read the compiler aliases, including renderer UI imports; never build a closure.
 *
 * A data file or served text a module imports is part of that module's own text,
 * so every test importing that module directly reads it with no importer cap
 * (INF-2426, INF-2925). Any other changed file also reaches tests two hops away
 * when the middle module has at most `TWO_HOP_IMPORTER_CAP` test importers
 * (INF-9437), so non-hub helpers and barrels are covered without reactive rows.
 */
export function directUnitReach(
  changed: readonly string[],
  files: readonly string[],
  root: string,
): string[] {
  if (changed.length === 0) return [];
  const changedSet = new Set(changed);
  const subjects = new Set(changed.filter((file) => !VITEST_FILE.test(file)));
  const matchesContract = (file: string) =>
    CONTRACT_DEPENDENCIES.some(
      ({ owns, readers, includeTests }) =>
        readers.includes(file) &&
        (includeTests ? changed : [...subjects]).some((path) => owns(path, root)),
    );
  if (subjects.size === 0) {
    return files.filter((file) => !changedSet.has(file) && matchesContract(file)).sort();
  }
  const paths: Record<string, string[]> = {};
  let options: ts.CompilerOptions = {};
  for (const name of ["tsconfig.node.json", "tsconfig.web.json"]) {
    const config = ts.readConfigFile(join(root, name), ts.sys.readFile);
    if (config.error)
      throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
    const converted = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root);
    if (converted.errors.length)
      throw new Error(ts.flattenDiagnosticMessageText(converted.errors[0]!.messageText, "\n"));
    options = converted.options;
    Object.assign(paths, options.paths);
  }
  options.paths = paths;
  const aliasTargets = new Map<string, string[]>();
  for (const [alias, targets] of Object.entries(paths)) {
    if (alias.includes("*")) continue;
    for (const raw of targets) {
      const normalized = normalize(raw);
      const list = aliasTargets.get(normalized) ?? [];
      list.push(alias);
      aliasTargets.set(normalized, list);
    }
  }
  const quickTokens = (file: string): string[] => {
    const stem = basename(file).replace(/\.[cm]?[jt]sx?$/, "");
    const tokens = [stem];
    if (stem === "index") tokens.push(basename(dirname(file)));
    for (const alias of aliasTargets.get(file) ?? []) tokens.push(alias);
    return tokens;
  };
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const data = [...subjects].filter((file) => !CODE_FILE.test(file) || servedText(file));
  // A module is imported without its extension; data keeps its own.
  const dataNames = [...new Set(data.flatMap(quickTokens))];
  const subjectNames = [...new Set([...subjects].flatMap(quickTokens))];
  const host: ts.ModuleResolutionHost = {
    ...ts.sys,
    // A deleted module still has direct importers that must run.
    fileExists: (file) => subjects.has(file.slice(root.length + 1)) || ts.sys.fileExists(file),
  };
  /** The project file a specifier names, ignoring a bundler query such as `?raw`. */
  const target = (specifier: string, from: string): string | undefined => {
    const bare = specifier.replace(/\?.*$/, "");
    const resolved =
      ts.resolveModuleName(bare, from, options, host, cache).resolvedModule?.resolvedFileName ??
      (bare.startsWith(".") ? resolve(dirname(from), bare) : undefined);
    const file = resolved === undefined ? undefined : relative(root, resolved);
    return file && !file.startsWith("..") ? file : undefined;
  };
  const specifiers = (node: ts.Node): string | undefined => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      return node.moduleSpecifier.text;
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      const specifier = node.arguments[0];
      if (specifier && ts.isStringLiteral(specifier)) return specifier.text;
    }
    return undefined;
  };
  const readsData = new Map<string, boolean>();
  /** Whether a module a test imports imports a changed data file itself. */
  const importsChangedData = (imported: string): boolean => {
    // A package never imports a project file.
    if (data.length === 0 || VITEST_FILE.test(imported) || imported.includes("node_modules/"))
      return false;
    const known = readsData.get(imported);
    if (known !== undefined) return known;
    const absolute = join(root, imported);
    const text = CODE_FILE.test(imported) && existsSync(absolute) ? readFileSync(absolute, "utf8") : "";
    let found = false;
    if (dataNames.some((name) => text.includes(name))) {
      const visit = (node: ts.Node): void => {
        if (found) return;
        const specifier = specifiers(node);
        if (specifier !== undefined) {
          const file = target(specifier, absolute);
          if (file && data.includes(file)) found = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile(imported, text, ts.ScriptTarget.Latest, true));
    }
    readsData.set(imported, found);
    return found;
  };
  const readsSubject = new Map<string, boolean>();
  /** Whether a middle module directly imports any changed non-test file. */
  const importsSubject = (imported: string): boolean => {
    if (VITEST_FILE.test(imported) || imported.includes("node_modules/") || !CODE_FILE.test(imported))
      return false;
    const known = readsSubject.get(imported);
    if (known !== undefined) return known;
    const absolute = join(root, imported);
    const text = existsSync(absolute) ? readFileSync(absolute, "utf8") : "";
    let found = false;
    if (subjectNames.some((name) => text.includes(name))) {
      const visit = (node: ts.Node): void => {
        if (found) return;
        const specifier = specifiers(node);
        if (specifier !== undefined) {
          const file = target(specifier, absolute);
          if (file && subjects.has(file)) found = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile(imported, text, ts.ScriptTarget.Latest, true));
    }
    readsSubject.set(imported, found);
    return found;
  };
  const testText = new Map<string, string>();
  const readTestText = (file: string): string => {
    let text = testText.get(file);
    if (text === undefined) {
      text = readFileSync(join(root, file), "utf8");
      testText.set(file, text);
    }
    return text;
  };
  const aliasPrefixes = Object.keys(paths).map((key) =>
    key.endsWith("/*") ? key.slice(0, -1) : key,
  );
  const isLocalSpecifier = (specifier: string) =>
    specifier.startsWith(".") ||
    aliasPrefixes.some((prefix) =>
      prefix.endsWith("/") ? specifier.startsWith(prefix) : specifier === prefix,
    );
  const IMPORT_SPECIFIER = /(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g;
  let importerCounts: Map<string, number> | undefined;
  /**
   * Count direct test importers across the whole repository in one pass so a
   * narrow `files` argument never undercounts a hub module and wide changes
   * never re-parse test files per middle module.
   */
  const withinTwoHopCap = (mid: string): boolean => {
    if (importerCounts === undefined) {
      importerCounts = new Map<string, number>();
      for (const testFile of unitFiles(root)) {
        const seen = new Set<string>();
        const from = resolve(root, testFile);
        for (const [, specifier] of readTestText(testFile).matchAll(IMPORT_SPECIFIER)) {
          if (!specifier || !isLocalSpecifier(specifier)) continue;
          const imported = target(specifier, from);
          if (imported && !imported.includes("node_modules/")) seen.add(imported);
        }
        for (const imported of seen) importerCounts.set(imported, (importerCounts.get(imported) ?? 0) + 1);
      }
    }
    return (importerCounts.get(mid) ?? 0) <= TWO_HOP_IMPORTER_CAP;
  };
  return files
    .filter((file) => {
      if (changedSet.has(file)) return false;
      if (matchesContract(file)) return true;
      const source = ts.createSourceFile(file, readTestText(file), ts.ScriptTarget.Latest, true);
      let reached = false;
      const directImports: string[] = [];
      const pathMatches = (value: string) => {
        if (!value) return false;
        const candidates = [normalize(value), normalize(join(dirname(file), value))];
        return [...subjects].some(
          (subject) =>
            candidates.includes(subject) ||
            // A test that loads the runbook folder serves every runbook in it.
            (servedText(subject) &&
              candidates.some(
                (folder) => servedText(`${folder}/`) && subject.startsWith(`${folder}/`),
              )),
        );
      };
      const visit = (node: ts.Node): void => {
        if (reached) return;
        const specifier = specifiers(node);
        if (specifier !== undefined) {
          const imported = target(specifier, resolve(root, file));
          if (imported) {
            if (subjects.has(imported) || importsChangedData(imported)) reached = true;
            else directImports.push(imported);
          }
        } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          if (pathMatches(node.text)) reached = true;
        } else if (ts.isTemplateExpression(node)) {
          // Workflow readers iterate names inside a literal directory. Keep that
          // directory's candidates rather than trying to execute the test.
          if (
            node.head.text.endsWith("/") &&
            [...subjects].some((subject) => subject.startsWith(node.head.text))
          )
            reached = true;
        } else if (ts.isCallExpression(node)) {
          const name = ts.isIdentifier(node.expression)
            ? node.expression.text
            : ts.isPropertyAccessExpression(node.expression)
              ? node.expression.name.text
              : "";
          if (name === "join" || name === "resolve") {
            const parts = node.arguments
              .filter((arg) => ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
              .map((arg) => arg.text);
            if (parts.length && pathMatches(join(...parts))) reached = true;
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      if (reached) return true;
      return directImports.some((mid) => importsSubject(mid) && withinTwoHopCap(mid));
    })
    .sort();
}
