/**
 * The runbook scan behind the offers is kept
 * (INF-10016's answer, which the captain chose to fix: batch offers and
 * every child's git environment walked each runbook folder synchronously,
 * and a busy disk held a walk for 1.5 s on the core's main thread).
 * Repeated reads walk nothing; an added runbook, a replaced one and an
 * edit to a person's own are each read again. Issue #1145 asked the same of
 * listing runbooks and finding a story's sections (INF-12719 reproduced it).
 */
import * as fs from "node:fs";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/cards";
import type { ChangePresentation } from "@shared/changePresentation";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SHORT_VALIDATION_FILES,
  SHORT_VALIDATION_MANIFEST,
  SHORT_VALIDATION_SECTION,
  writeShortValidationRunbook,
} from "../../../tests/helpers/cardSectionRunbook";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { programsWithheld } from "../orchestrator/crewmatePrograms";
import type { CrewSupervisorOptions } from "../orchestrator/crewSupervisorOptions";
import { SettleFacts } from "../orchestrator/settleCardFacts";
import { appPanelGates } from "../personal/appPanelsServed";
import { plainSettingsChannels } from "../settingsChannels";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { Runbooks } from "./runbooks";

vi.mock("node:fs", { spy: true });

const root = join(__dirname, "../../../resources/runbooks");

function offerBookAt(dir: string, id: string, words: string): string {
  cpSync(join(root, "naming"), dir, { recursive: true });
  const path = join(dir, "runbook.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(
    path,
    JSON.stringify({
      ...manifest,
      id,
      name: words,
      author: "You",
      version: "1.0.0",
      offers: [words.endsWith(" two") ? "fseventsd-watch" : "cleanup-look"],
    }),
  );
  return dir;
}

/** Disable the built-in offers so a changed reading can only come from the installed or personal copy. */
function runbooksWith(installed: () => string[], personal: string, made = true): Runbooks {
  if (made) mkdirSync(personal, { recursive: true });
  const settings = new SettingsStore(openInMemoryDatabase());
  settings.setRunbookStates({ "computer-cleanup": false, batches: false });
  return new Runbooks(root, settings, installed, personal);
}

function lstatsUnder(folder: string): number {
  return vi.mocked(fs.lstatSync).mock.calls.filter(([path]) => String(path).startsWith(folder))
    .length;
}

/**
 * Waits until a watch is listening: a watch starts a moment after it returns,
 * so each poll changes `touch` and asks whether the kept scan was dropped,
 * which the next offer read shows by walking the folders again.
 */
async function listening(books: Runbooks, home: string, touch: string): Promise<void> {
  let poll = 0;
  await vi.waitFor(
    () => {
      poll += 1;
      writeFileSync(touch, `${poll}\n`);
      // With no personal folder yet, a walk only asks whether it exists.
      const looks = () =>
        lstatsUnder(home) +
        vi.mocked(fs.existsSync).mock.calls.filter(([path]) => String(path).startsWith(home))
          .length;
      const walked = looks();
      books.offers();
      expect(looks()).toBeGreaterThan(walked);
    },
    { timeout: 4_000 },
  );
}

afterEach(() => {
  vi.mocked(fs.lstatSync).mockClear();
});

describe("the kept runbook scan", () => {
  it("walks the runbook folders once for repeated offer reads", () => {
    const home = scratchDir("inf-runbook-reads-");
    const added = offerBookAt(join(home, "plugins", "team-names"), "team-names", "Team names");
    const books = runbooksWith(() => [added], join(home, "runbooks"));
    expect(Array.from(books.offers())).toEqual(["cleanup-look"]);
    const walked = lstatsUnder(home);
    expect(walked).toBeGreaterThan(0);
    for (let read = 0; read < 5; read += 1) {
      books.offers();
    }
    expect(lstatsUnder(home)).toBe(walked);
  });

  it("reads again when a runbook is added, replaced or edited by hand", async () => {
    const home = scratchDir("inf-runbook-reads-");
    const installed: string[] = [];
    const books = runbooksWith(() => installed, join(home, "runbooks"));
    expect(Array.from(books.offers())).toEqual([]);
    installed.push(offerBookAt(join(home, "plugins", "team-names"), "team-names", "Team names"));
    expect(Array.from(books.offers())).toEqual(["cleanup-look"]);
    // An update replaces the files in the same folder; the installer asks for a reread.
    offerBookAt(join(home, "plugins", "team-names"), "team-names", "Team names two");
    expect(Array.from(books.offers())).toEqual(["cleanup-look"]);
    books.reread();
    expect(Array.from(books.offers())).toEqual(["fseventsd-watch"]);
    // A person edits their own folder in place, and the watch hears it.
    const ownRoot = join(home, "own-runbooks");
    const own = runbooksWith(() => [], ownRoot);
    expect(Array.from(own.offers())).toEqual([]);
    await listening(own, home, join(ownRoot, "probe.txt"));
    offerBookAt(join(ownRoot, "my-names"), "my-names", "My names");
    expect(Array.from(own.offers())).toEqual([]);
    // The watch hears the edit after the disk does, which a loaded computer delays past waitFor's default second.
    await vi.waitFor(() => expect(Array.from(own.offers())).toEqual(["cleanup-look"]), {
      timeout: 4_000,
    });
  });

  it("hears a person's runbooks folder made by hand when it did not exist yet", async () => {
    const home = scratchDir("inf-runbook-reads-");
    const personal = join(home, "runbooks");
    const books = runbooksWith(() => [], personal, false);
    expect(Array.from(books.offers())).toEqual([]);
    await listening(books, home, join(home, "probe.txt"));
    offerBookAt(join(personal, "my-names"), "my-names", "My names");
    expect(Array.from(books.offers())).toEqual([]);
    // The parent's watch hears the folder made, after the disk does, which a loaded computer delays past waitFor's default second.
    await vi.waitFor(() => expect(Array.from(books.offers())).toEqual(["cleanup-look"]), {
      timeout: 4_000,
    });
    // From then on the folder's own watch hears edits inside it. The read that
    // found the folder kept nothing; this one starts the folder's watch, so the
    // wait below polls a watch that already exists.
    books.offers();
    await listening(books, home, join(personal, "probe.txt"));
    offerBookAt(join(personal, "my-names"), "my-names", "My names two");
    await vi.waitFor(() => expect(Array.from(books.offers())).toEqual(["fseventsd-watch"]), {
      timeout: 4_000,
    });
  });

  // INF-12193, the main-thread stalls the captain asked to find and fix: the
  // merge card's fact strip is drawn again for every open card on each
  // refresh, and each draw walked every added and personal runbook to find
  // the sections it counts.
  it("finds a person's redrawn section in the last walk each time the merge cards' strips are drawn again", () => {
    const home = scratchDir("inf-runbook-reads-");
    const personal = join(home, "runbooks");
    const own = join(personal, "short-validation");
    const counted = {
      ...SHORT_VALIDATION_MANIFEST,
      cardSections: [
        {
          ...SHORT_VALIDATION_SECTION,
          foot: { label: "footLabel", value: "footRows", count: "rows" },
        },
      ],
    };
    for (const [file, text] of Object.entries({
      ...SHORT_VALIDATION_FILES,
      "runbook.json": JSON.stringify(counted),
      "messages/en.json": JSON.stringify({
        footLabel: "Live",
        footRows: { plural: "count", one: "{count} scenario", other: "{count} scenarios" },
      }),
    })) {
      mkdirSync(join(own, file, ".."), { recursive: true });
      writeFileSync(join(own, file), text);
    }
    const books = runbooksWith(() => [], personal);
    const head = "5b69b7e32257d7e49adb27d02ea21019ca45d3f4";
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => 0 });
    const open = [
      ["t1", "Name the sign in button", "Sign in with a screen reader on"],
      ["t2", "Keep the window size after a restart", "Restart with the window enlarged"],
      ["t3", "Show the export's progress", "Export a project of 400 files"],
    ] as const;
    for (const [id, title, action] of open) {
      seedTask(tasks, { id, title, status: "completed" });
      seedDelivery(tasks, id, { mode: "local-only", headSha: head });
      const story = {
        version: 2,
        taskId: id,
        revision: 1,
        title: `fix: ${title.toLowerCase()}`,
        base: "9c551a6d0b2f4e1a8c3d5b7e9f1a2c4e6b8d0f13",
        head,
        destination: { kind: "branch", origin: "https://github.com/example-studio/desk" },
        why: [`${title}.`],
        whatChanged: [`${title}.`],
        before: ["It did not."],
        after: ["It does."],
        views: [],
        noPicture: "Nothing on screen changed.",
        checked: [],
        verification: [],
        risk: Object.fromEntries(
          RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "One area" }]),
        ) as RiskDeclaration,
        requiredActions: [],
        unfinished: [],
        projectText: "",
        pictures: [],
        assets: [],
        liveValidation: {
          label: "Demonstrated for this version",
          reason: "Every required scenario passed live on this version.",
          revision: 1,
          rows: [{ id: "first", action, result: "Passed live", reason: "As asked.", evidence: [] }],
        },
      } as ChangePresentation;
      tasks.delivery.updateChangePresentation(id, () => ({ revisions: [story], receipts: [] }));
    }
    const facts = new SettleFacts(
      {
        tasks,
        repos: { get: () => undefined },
        runbooks: books,
      } as unknown as CrewSupervisorOptions,
      { now: () => 0, taskDelivery: () => "local-only", reviewOpen: () => false },
    );
    // A walk reads each runbook's manifest; drawing the section reads only the section's own files.
    const walks = () =>
      vi
        .mocked(fs.readFileSync)
        .mock.calls.filter(([path]) => String(path) === join(own, "runbook.json")).length;
    for (const [id] of open) expect(facts.strip(id)).toContain('data-section="live-validation"');
    const walked = walks();
    expect(walked).toBeGreaterThan(0);
    for (let redraw = 0; redraw < 5; redraw += 1) {
      for (const [id] of open) expect(facts.strip(id)).toContain('data-section="live-validation"');
    }
    expect(walks()).toBe(walked);
  });

  // #1145: the app panels' gates are read again on every feed line and
  // project event, the Programs switch in every crew brief, the comment wake
  // on every pull request read and a story's sections each time it is drawn,
  // and each read walked every added and personal runbook again.
  it("answers the panel gates, the Programs switch, the comment wake and a story's sections from the last walk", () => {
    const home = scratchDir("inf-runbook-reads-");
    const personal = join(home, "runbooks");
    const own = join(personal, SHORT_VALIDATION_MANIFEST.id);
    mkdirSync(personal, { recursive: true });
    cpSync(writeShortValidationRunbook(), own, { recursive: true });
    const books = runbooksWith(() => [], personal);
    const withheld = { repos: { get: () => undefined }, runbooks: books } as unknown as Pick<
      CrewSupervisorOptions,
      "repos" | "runbooks"
    >;
    const sources = {
      scheduler: { rules: () => [] },
      keptJobs: { list: () => [] },
      runbooks: books,
    };
    const read = () => {
      // Batched pull requests start off, so their panel's gate is shut.
      expect(appPanelGates(sources)).toEqual({
        knowledge: false,
        automation: false,
        "runbook-batches": false,
      });
      expect(programsWithheld(withheld, { repoId: null })).toBeUndefined();
      expect(books.wakes()).toEqual(new Set());
      expect(books.cardSection("live-validation")?.declaration.title).toBe("Scenarios run live");
    };
    const walks = () =>
      vi
        .mocked(fs.readFileSync)
        .mock.calls.filter(([path]) => String(path) === join(own, "runbook.json")).length;
    read();
    const walked = walks();
    expect(walked).toBeGreaterThan(0);
    for (let again = 0; again < 5; again += 1) read();
    expect(walks()).toBe(walked);
  });

  // #1145's fix keeps a fresh read where a person looks right after editing:
  // Settings, Runbooks lists a folder made by hand before the watch hears it.
  it("lists a runbook a person just made in Settings at once, and keeps that walk", () => {
    const home = scratchDir("inf-runbook-reads-");
    const personal = join(home, "runbooks");
    const books = runbooksWith(() => [], personal);
    const settings = plainSettingsChannels({ runbooks: books } as unknown as Parameters<
      typeof plainSettingsChannels
    >[0]);
    const listed = (views: { id: string }[]) => views.some((view) => view.id === "my-names");
    expect(listed(books.list({ kept: true }))).toBe(false);
    offerBookAt(join(personal, "my-names"), "my-names", "My names");
    expect(listed(books.list({ kept: true }))).toBe(false);
    expect(listed(settings["inf:settings:runbooks:get"]())).toBe(true);
    expect(listed(books.list({ kept: true }))).toBe(true);
  });
});
