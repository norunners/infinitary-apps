import { describe, expect, it } from "vitest";
import {
  declares,
  derivedFlagUsesIn,
  type Ledger,
  ledgerProblems,
  placeBases,
  placeBranchesIn,
  placeNamesIn,
  storeReadsIn,
  treeOf,
} from "../scripts/second-copies";

/**
 * The second-copies ledger (INF-8661's plan, part 1, the captain's approved
 * "refuse new second copies": a count may only fall and a new entry needs a
 * listed reason; docs/helper.md, "A new feature"). `pnpm check` runs it over
 * the tree; here, over a fixture tree of the code's own lines, what it counts
 * and what it refuses.
 */
describe("the second-copies ledger", () => {
  const PUBLICATION = "src/core/orchestrator/changePublication.ts";
  const HANDLERS = "src/core/dispatcher/accountHandlers.ts";
  const PLACED = "src/core/placed/placedCopies.ts";
  const FORGE = "src/renderer/src/settings/ForgeSection.tsx";
  const DEVICE_FORGE = "src/renderer/src/settings/DeviceForgeRows.tsx";
  const fixture: Record<string, string> = {
    [PUBLICATION]: [
      'import { LOCAL_MACHINE_ID } from "@shared/machines";',
      "    if (record.deviceId) {",
      "    const read = own || !record.deviceId ? branch : await this.otherBranchHome(record, branch);",
      "    // if (record.deviceId) is a comment, and counts for nothing",
      "      (entry) => entry.deviceId === pending.deviceId && entry.host === pending.host,",
    ].join("\n"),
    [HANDLERS]: [
      "    if (deviceId) return services.deviceSignIns.signOut(deviceId, accountId);",
      "    if (deviceId)",
      "      return services.deviceSignIns.rename(deviceId, accountId, label);",
    ].join("\n"),
    // An adapter folder: a branch here is how a side is told apart.
    [PLACED]: "    if (record.deviceId && !this.inReach(record.deviceId)) return;",
    [FORGE]: "export function forgeRowView(row: ForgeRow): RowView {\n  return row;\n}",
    [DEVICE_FORGE]:
      "export function deviceForgeRowView(row: DeviceForgeRow): RowView {\n  return row;\n}",
  };
  const tree = (files: Record<string, string>) => treeOf(Object.keys(files), (path) => files[path]);
  const ledger = (): Ledger => ({
    branches: {
      [PUBLICATION]: [{ stands: "one record", why: "merges happen only at the home", count: 2 }],
      [HANDLERS]: [{ merges: "computer-port", count: 2 }],
    },
    pairs: {
      "forge-row-view": {
        merges: "sign-in-views",
        sides: [
          { path: FORGE, name: "forgeRowView" },
          { path: DEVICE_FORGE, name: "deviceForgeRowView" },
        ],
      },
    },
    nameOnly: {},
    // A base that holds the baseline readings: what a part merges only falls against it.
    flags: {},
  });
  const POINTER = 'docs/helper.md, "A new feature"';

  it("counts a line that tests a place or compares it with the home, never a lookup by id or a comment", () => {
    expect(placeBranchesIn(fixture[PUBLICATION] as string)).toEqual([2, 3]);
    expect(
      placeBranchesIn(
        "        machine === LOCAL_MACHINE_ID ? file : { ...file, computer: machine },",
      ),
    ).toEqual([1]);
    expect(placeBranchesIn("    if (!panel || !panel.deviceId) return false;")).toEqual([1]);
    expect(
      placeBranchesIn('  data-now-out-of-reach={trailing.outOfReach ? "" : undefined}'),
    ).toEqual([1]);
    // Any comparison with the home's id, and a place made a boolean or kept by a list.
    expect(
      placeBranchesIn("    if (this.core.facts.machineOf(task.id) === LOCAL_MACHINE_ID) {"),
    ).toEqual([1]);
    expect(
      placeBranchesIn(
        "    if (from === RUNS_ON_THIS_MAC || this.host.beingUpdated(from)) return false;",
      ),
    ).toEqual([1]);
    expect(placeBranchesIn("    (!record.worktreeDir || Boolean(record.deviceId))")).toEqual([1]);
    expect(placeBranchesIn("      .filter((record) => record.deviceId)")).toEqual([1]);
    // A lookup of one id by another, an optional field, a key and a mapped id are not branches.
    expect(
      placeBranchesIn("    return this.read().standbys.map((each) => each.deviceId);"),
    ).toEqual([]);
    expect(placeBranchesIn("    if (choice !== second.copy.deviceId) return false;")).toEqual([]);
    expect(
      placeBranchesIn("  deviceId?: string;\n  const where = { deviceId: options.deviceId };"),
    ).toEqual([]);
    // `machine` is a computer's id only where the file names the home's.
    expect(placeBranchesIn("    if (!machine) return;")).toEqual([]);
    expect(placeBranchesIn("const home = LOCAL_MACHINE_ID;\n    if (!machine) return;")).toEqual([
      2,
    ]);
  });

  it("holds today's tree as it is, leaving the adapter folders out", () => {
    const found = tree(fixture);
    expect(found.branches).toEqual({ [PUBLICATION]: [2, 3], [HANDLERS]: [1, 2] });
    expect(ledgerProblems(found, ledger(), ledger())).toEqual([]);
  });

  it("refuses a new branch in a file the ledger does not hold, pointing at the rule", () => {
    const problems = ledgerProblems(
      tree({ ...fixture, "src/core/orchestrator/newRule.ts": "    if (task.deviceId) {" }),
      ledger(),
      ledger(),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      "src/core/orchestrator/newRule.ts:1: 1 branch on where a task or account lives",
    );
    expect(problems[0]).toContain(POINTER);
  });

  it("refuses a branch past a file's slices, and a part's slice raised to cover it", () => {
    const grown = tree({ ...fixture, [HANDLERS]: `${fixture[HANDLERS]}\n    if (deviceId)` });
    expect(ledgerProblems(grown, ledger(), ledger())[0]).toContain(`${HANDLERS}:1,2,4: 3 branches`);
    const raised = ledger();
    raised.branches[HANDLERS] = [{ merges: "computer-port", count: 3 }];
    const problems = ledgerProblems(grown, raised, ledger());
    expect(problems).toEqual([
      `scripts/second-copies-ledger.ts: slices computer-port merges hold 3 branches, 2 on the base; they only fall, so a new branch stands with a listed reason (${POINTER})`,
    ]);
    // The same branch standing for a listed reason is a new entry with its reason, and passes.
    const reasoned = ledger();
    reasoned.branches[HANDLERS] = [
      { merges: "computer-port", count: 2 },
      { stands: "older", why: "a computer on an older contract lacks the order", count: 1 },
    ];
    expect(ledgerProblems(grown, reasoned, ledger())).toEqual([]);
  });

  it("lets a split carry a part's slice to a new file", () => {
    const SPLIT = "src/core/dispatcher/accountSignOuts.ts";
    const split = tree({
      ...fixture,
      [HANDLERS]: "    if (deviceId) return services.deviceSignIns.signOut(deviceId, accountId);",
      [SPLIT]: "    if (deviceId)",
    });
    const carried = ledger();
    carried.branches[HANDLERS] = [{ merges: "computer-port", count: 1 }];
    carried.branches[SPLIT] = [{ merges: "computer-port", count: 1 }];
    expect(ledgerProblems(split, carried, ledger())).toEqual([]);
  });

  it("asks a fallen count to be lowered, and a reason to say why", () => {
    const fell = tree({
      ...fixture,
      [HANDLERS]: "    if (deviceId) return services.deviceSignIns.signOut(deviceId, accountId);",
    });
    expect(ledgerProblems(fell, ledger(), ledger())).toEqual([
      `${HANDLERS}: 1 branch on where a task or account lives, 2 in the ledger; lower its slices to match, as the ledger only falls`,
    ]);
    const silent = ledger();
    silent.branches[PUBLICATION] = [{ stands: "one record", why: " ", count: 2 }];
    expect(ledgerProblems(tree(fixture), silent, ledger())).toEqual([
      `scripts/second-copies-ledger.ts: ${PUBLICATION} slice 1 stands for one record without saying why`,
    ]);
  });

  it("refuses a pair that left while both copies remain, and one whose side is gone", () => {
    const left = ledger();
    left.pairs = {};
    const problems = ledgerProblems(tree(fixture), left, ledger());
    expect(problems).toContain(
      `scripts/second-copies-ledger.ts: pair forge-row-view left the ledger while forgeRowView and deviceForgeRowView remain; merge them into one, or keep the entry (${POINTER})`,
    );
    const { [DEVICE_FORGE]: _gone, ...merged } = fixture;
    expect(ledgerProblems(tree(merged), ledger(), ledger())).toEqual([
      `pair forge-row-view: ${DEVICE_FORGE} is gone; delete the entry, or name the file that now holds this side`,
    ]);
    // Once a side is gone, the pair may leave.
    expect(ledgerProblems(tree(merged), left, ledger())).toEqual([]);
  });

  it("lets a pair leave once a side only imports or calls the one shared version", () => {
    const HAND_OVER = "src/main/runHandOver.ts";
    const WORK = "src/main/work.ts";
    const sides = {
      [HAND_OVER]: 'export const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;',
      [WORK]: [
        'const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;',
        "  for (const signal of STOP_SIGNALS) process.on(signal, () => stop());",
      ].join("\n"),
    };
    const pair = (): Ledger => {
      const kept = ledger();
      kept.pairs["run-scaffolding"] = {
        merges: "start-and-update",
        sides: [
          { path: WORK, name: "STOP_SIGNALS" },
          { path: HAND_OVER, name: "STOP_SIGNALS" },
        ],
      };
      return kept;
    };
    const shared = tree({
      ...fixture,
      ...sides,
      [WORK]: [
        'import { STOP_SIGNALS } from "./runHandOver";',
        "  for (const signal of STOP_SIGNALS) process.on(signal, () => stop());",
      ].join("\n"),
    });
    expect(ledgerProblems(shared, pair(), pair())).toEqual([
      `pair run-scaffolding: ${WORK} no longer declares STOP_SIGNALS; delete the entry, or name what now holds this side`,
    ]);
    expect(ledgerProblems(shared, ledger(), pair())).toEqual([]);
    // While both still declare it, the entry stays.
    expect(ledgerProblems(tree({ ...fixture, ...sides }), ledger(), pair())).toHaveLength(1);
  });

  it("reads a method, a member function and exact text as a side's declaration", () => {
    expect(
      declares("  private serial<T>(key: string, run: () => Promise<T>): Promise<T> {", "serial"),
    ).toBe(true);
    expect(declares("    noteCutOff: (accountId, cutOff) => {", "noteCutOff")).toBe(true);
    expect(
      declares("    loaded.vault.noteCutOff(accountId, held.cutOff, held.seen);", "noteCutOff"),
    ).toBe(false);
    expect(declares("  checkPushOrigin(url, target);", "checkPushOrigin")).toBe(false);
    const wrappedCall = [
      "    bind: async (binding) =>",
      "      bindHere(",
      "        binding,",
      '        binding.backend === "pi" ? await options.accounts?.() : await options.signedIn?.(),',
      "      ),",
    ].join("\n");
    expect(declares(wrappedCall, "bindHere")).toBe(false);
    const wrappedMethod = [
      "  private async ended(",
      '    event: Extract<PlacedEvent, { type: "turn_ended" }>,',
      "    unheard = false,",
      "  ): Promise<void> {",
    ].join("\n");
    expect(declares(wrappedMethod, "ended")).toBe(true);
    const thrown = 'throw new Error("This intent already names a different operation.");';
    expect(declares(thrown, "This intent already names a different operation.")).toBe(true);
    expect(
      declares(
        'throw new Error("This intent names a different operation.");',
        "This intent already names a different operation.",
      ),
    ).toBe(false);
  });

  it("refuses a new place-named copy of an export, and a new pair a part would merge", () => {
    const copied = tree({
      ...fixture,
      "src/core/accounts/claudeAccountCardsThere.ts": "export class ClaudeAccountCardsThere {}",
      "src/core/accounts/claudeAccountCards.ts": "export class ClaudeAccountCards {}",
    });
    const problems = ledgerProblems(copied, ledger(), ledger());
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      "ClaudeAccountCardsThere is a place-named copy of ClaudeAccountCards",
    );
    expect(problems[0]).toContain(POINTER);
    const listed = ledger();
    listed.pairs["claude-account-cards"] = {
      merges: "account-cards",
      sides: [
        { path: "src/core/accounts/claudeAccountCards.ts", name: "ClaudeAccountCards" },
        { path: "src/core/accounts/claudeAccountCardsThere.ts", name: "ClaudeAccountCardsThere" },
      ],
    };
    expect(ledgerProblems(copied, listed, ledger())).toEqual([
      `scripts/second-copies-ledger.ts: pair claude-account-cards is new and merges with account-cards; a new pair stands with a listed reason (${POINTER})`,
    ]);
  });

  it("reads a place prefix or suffix as a copy's mark", () => {
    expect(placeBases("deviceForgeRowView")).toEqual(["forgeRowView"]);
    expect(placeBases("PlacedLedger")).toEqual(["Ledger"]);
    expect(placeBases("roomThere")).toEqual(["room"]);
    expect(placeBases("devices")).toEqual([]);
  });
  /**
   * INF-11366's plan, part 8 (guard-reads): later tests of a derived place flag,
   * place names and Here and There twins, each held at today's count and
   * refused only on a rise.
   */
  describe("the baseline readings", () => {
    const STARTS = "src/core/orchestrator/starts.ts";
    const SPENT = "src/core/orchestrator/spentStarts.ts";
    const startsText = [
      'import { LOCAL_MACHINE_ID } from "@shared/machines";',
      "    const machine = this.core.facts.machineOf(taskId);",
      "    const placed = machine !== LOCAL_MACHINE_ID;",
      "    // placed here is a comment, and counts for nothing",
      '    const message = "the work was placed first";',
      "    const inPlace = !live && !placed && worksInPlace(taskId);",
      "    if (placed && spec.routed) throw new Error();",
      "    keepWorkspace: placed,",
      "    const where = { placed: true };",
      "    return entry.placed;",
      "    elsewhere,",
    ].join("\n");
    const spentText = [
      "export function noModelHere(routed: RouteResult): Error {}",
      "export function noModelThere(routed: RouteResult, deviceId: string): Error {}",
      "export function heldThere(): void {}",
    ].join("\n");
    const files: Record<string, string> = { [STARTS]: startsText, [SPENT]: spentText };
    const baseline = (flags: number, names: number, twins: number): Ledger => ({
      branches: {
        [STARTS]: [
          { stands: "owns", why: "the working copy is made where the task runs", count: 1 },
        ],
      },
      pairs: {},
      nameOnly: {},
      flags: { [STARTS]: [{ stands: "owns", why: "the same branch, read again", count: flags }] },
      names: { [STARTS]: [{ stands: "owns", why: "words for where it runs", count: names }] },
      twins: { [SPENT]: [{ merges: "accounts-shape", count: twins }] },
    });

    it("counts a flag derived from a place branch where it is read later, never its key, property or a word in text", () => {
      expect(derivedFlagUsesIn(startsText)).toEqual([6, 7, 8]);
      expect(derivedFlagUsesIn("    const placed = machine !== LOCAL_MACHINE_ID;")).toEqual([]);
      // A flag of anything else is no place's.
      expect(derivedFlagUsesIn("const ready = isReady();\n if (ready) go();")).toEqual([]);
    });

    it("counts place names that are no branch or flag use already, and reads placed as a word only where a computer's id is handled", () => {
      expect(
        placeNamesIn(
          "const a = LOCAL_MACHINE_ID;\n  placed,\n  const b = elsewhere();\n  if (row.computerId === null) return;",
        ),
      ).toEqual([2, 3, 4]);
      expect(placeNamesIn("  const placed = new Set<string>();\n  placed.add(id);")).toEqual([]);
      expect(placeNamesIn(startsText)).toEqual([11]);
    });

    it("holds today's tree, and refuses only a rise, naming the slice that passes", () => {
      const found = treeOf(Object.keys(files), (path) => files[path]);
      expect(found.flags).toEqual({ [STARTS]: [6, 7, 8] });
      expect(found.names).toEqual({ [STARTS]: [11] });
      expect(found.twins).toEqual({ [SPENT]: ["noModel"] });
      expect(ledgerProblems(found, baseline(3, 1, 1), baseline(3, 1, 1))).toEqual([]);
      // A change that removes uses still passes, and nothing asks to lower the slice.
      expect(ledgerProblems(found, baseline(5, 4, 3), baseline(5, 4, 3))).toEqual([]);

      const grown = treeOf(Object.keys(files), (path) =>
        path === STARTS
          ? `${startsText}\n    if (placed) return;\n    placed ? 1 : 2;`
          : files[path],
      );
      const problems = ledgerProblems(grown, baseline(3, 1, 1), baseline(3, 1, 1));
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(
        `${STARTS}:6,7,8,12,13: 5 later uses of a flag derived from where a task or account lives, 3 in the ledger's flags`,
      );
      expect(problems[0]).toContain('flags["src/core/orchestrator/starts.ts"]');
      expect(problems[0]).toContain('{ stands: "<reason>", why: "<why>", count: 2 }');
    });

    it("refuses a new place name and a new twin, and a part's baseline raised to cover one", () => {
      const named = treeOf(Object.keys(files), (path) =>
        path === STARTS ? `${startsText}\n  const elsewhere = 1;` : files[path],
      );
      expect(ledgerProblems(named, baseline(3, 1, 1), baseline(3, 1, 1))[0]).toContain(
        `${STARTS}:11,12: 2 lines that name a place`,
      );
      const twinned = treeOf(Object.keys(files), (path) =>
        path === SPENT ? `${spentText}\nexport function heldHere(): void {}` : files[path],
      );
      expect(ledgerProblems(twinned, baseline(3, 1, 1), baseline(3, 1, 1))[0]).toContain(
        `${SPENT}: 2 Here and There twins of one stem (noModel, held), 1 in the ledger's twins`,
      );
      // A part's slice raised past the base, which a part only lowers.
      const raised = baseline(3, 1, 2);
      expect(ledgerProblems(twinned, raised, baseline(3, 1, 1))).toEqual([
        `scripts/second-copies-ledger.ts: slices accounts-shape merges hold 2 branches, 1 on the base; they only fall, so a new branch stands with a listed reason (${POINTER})`,
      ]);
    });

    it("lets a file with only ordinary words stand out of the names, until it compares a computer's id with nothing", () => {
      const rows = "src/panels/now/rows.ts";
      const text =
        "const x = deviceId;\n  const placed = new Set<string>();\n  if (placed.has(id)) return;";
      const sets = (extra: string) => treeOf([rows], () => `${text}${extra}`);
      const spoken: Ledger = {
        branches: {},
        pairs: {},
        nameOnly: {},
        flags: {},
        wordsOnly: { [rows]: "placed is the set of rows already drawn" },
      };
      expect(ledgerProblems(sets(""), spoken, spoken)).toEqual([]);
      expect(
        ledgerProblems(sets("\n  if (row.computerId === null) return;"), spoken, spoken)[0],
      ).toContain(`${rows}`);
    });

    it("asks a slice of a baseline to stand with a reason that says why", () => {
      const silent = baseline(3, 1, 1);
      silent.flags = { [STARTS]: [{ stands: "owns", why: " ", count: 3 }] };
      const found = treeOf(Object.keys(files), (path) => files[path]);
      expect(ledgerProblems(found, silent, baseline(3, 1, 1))).toEqual([
        `scripts/second-copies-ledger.ts: flags ${STARTS} slice 1 stands for owns without saying why`,
      ]);
    });
  });

  describe("the reads of an area's stores", () => {
    // INF-11366's plan, part 9: a rule reads an area's shape through the computer port, never its store.
    const ROUTER = "src/core/routing/accountRouter.ts";
    const SETTINGS = "src/core/dispatcher.ts";
    const COPY_RULE = "src/core/orchestrator/taskClose.ts";
    const PLACED_COPIES = "src/core/placed/placedCopies.ts";
    const stores = {
      "account vault": String.raw`\b(?:vault|accountVault)\.(?:views|customViews|availableModelsByAccount)\(`,
      "allowance reading": String.raw`\bquota\.latest\(`,
    };
    const files: Record<string, string> = {
      [ROUTER]: [
        "  const rows = this.options.quota.latest()?.providers ?? [];",
        "  // vault.views() in a comment, and 'quota.latest(' in a string, count for nothing",
        '  const note = "read quota.latest() here";',
      ].join("\n"),
      [SETTINGS]: '    "inf:accounts:list": () => services.vault.views(),',
      [COPY_RULE]: "  const folder = record.worktreeDir;",
      // An adapter folder reads its own store: that is how the shape is built.
      [PLACED_COPIES]: "  const rows = vault.views();\n  const folder = record.worktreeDir;",
    };
    const held = (reads: Record<string, Ledger["branches"][string]>): Ledger => ({
      branches: {},
      pairs: {},
      nameOnly: {},
      flags: {},
      shapes: {
        accounts: { shape: "ComputerSignIns through the port's signIns side", stores, reads },
        copies: {
          shape: "CopyShape through the port's copies side",
          stores: { "worktree folder": String.raw`\b(?:worktreeDir|worktreePath)\b` },
          reads: {
            [COPY_RULE]: [{ stands: "one record", why: "the record keeps the folder", count: 1 }],
          },
        },
      },
    });
    const tree = (changed: Record<string, string> = {}) =>
      treeOf(Object.keys(files), (path) => changed[path] ?? files[path]);
    const stand = (count: number) => [
      { stands: "owns" as const, why: "Settings draws the home's own rows", count },
    ];

    it("finds a line that reads a store, never a comment or a sentence", () => {
      expect(storeReadsIn(files[ROUTER] as string, stores)).toEqual([
        { line: 1, store: "allowance reading" },
      ]);
      expect(storeReadsIn(files[SETTINGS] as string, stores)).toEqual([
        { line: 1, store: "account vault" },
      ]);
    });

    it("refuses a read the ledger does not hold, outside the adapter folders only", () => {
      const problems = ledgerProblems(
        tree(),
        held({ [SETTINGS]: stand(1) }),
        held({ [SETTINGS]: stand(1) }),
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(
        `${ROUTER}:1: 1 direct reads of the accounts stores (allowance reading), 0 in the ledger's shapes.accounts`,
      );
      expect(problems[0]).toContain("ComputerSignIns through the port's signIns side");
      expect(problems[0]).toContain(`shapes.accounts.reads["${ROUTER}"]`);
      expect(problems[0]).toContain('{ stands: "<reason>", why: "<why>", count: 1 }');
    });

    it("passes the reads it holds, lets a count fall, and refuses a rise", () => {
      const both = held({ [ROUTER]: stand(1), [SETTINGS]: stand(1) });
      expect(ledgerProblems(tree(), both, both)).toEqual([]);
      expect(
        ledgerProblems(tree(), held({ [ROUTER]: stand(3), [SETTINGS]: stand(1) }), both),
      ).toEqual([]);
      const grown = tree({
        [SETTINGS]: `${files[SETTINGS]}\n    const again = vault.customViews();`,
      });
      expect(ledgerProblems(grown, both, both)[0]).toContain(
        `${SETTINGS}:1,2: 2 direct reads of the accounts stores (account vault), 1 in the ledger's`,
      );
    });

    it("asks a held read to stand with a reason that says why, and a part's reads to only fall", () => {
      const silent = held({
        [ROUTER]: [{ stands: "owns", why: " ", count: 1 }],
        [SETTINGS]: stand(1),
      });
      expect(ledgerProblems(tree(), silent, silent)).toEqual([
        "scripts/second-copies-ledger.ts: shapes.accounts.reads src/core/routing/accountRouter.ts slice 1 stands for owns without saying why",
      ]);
      const merging = (count: number) =>
        held({ [ROUTER]: [{ merges: "accounts-readers", count }], [SETTINGS]: stand(1) });
      expect(ledgerProblems(tree(), merging(1), merging(1))).toEqual([]);
      expect(ledgerProblems(tree(), merging(2), merging(1))).toEqual([
        `scripts/second-copies-ledger.ts: slices accounts-readers merges hold 2 branches, 1 on the base; they only fall, so a new branch stands with a listed reason (${POINTER})`,
      ]);
    });
  });
});
