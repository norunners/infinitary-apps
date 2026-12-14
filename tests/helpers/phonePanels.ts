import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Core } from "@core/index";
import { openDatabase } from "@core/storage/db";
import { seedTask } from "@core/tasks/seedTask";
import { seedProject } from "@core/workspace/seedProject";
import { englishOf, said } from "@shared/i18n/said";
import type { PersonalExtensionView, PersonalSnapshot } from "@shared/personal/manifest";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import { budgetTimer } from "./budgets";
import { seedDelivery } from "./taskDelivery";

/**
 * Builds the panel library this checkout makes, as the app's build makes it. The test home runs inside a
 * development module runner, whose NODE_ENV would make the library's JSX call React's development runtime, which a
 * production library does not carry, so no panel would import; the build sees "production" while it runs.
 */
export async function buildPanelLibrary(dir: string) {
  const { buildFrameLib } = await import("../../scripts/frame-lib");
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    return { dir, pins: await buildFrameLib(join(import.meta.dirname, "..", ".."), dir) };
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
}

/** The fixture panel the phone's Panels journey draws (tests/fixtures/phone-panels/phone-tally). */
export const PHONE_PANEL_ID = "phone-tally";
/** The fixture panel that decides for itself whether it shows (tests/fixtures/phone-panels/phone-shy). */
export const PHONE_SHY_ID = "phone-shy";

/**
 * The desk fixture (tests/fixtures/phone-panels/phone-desk): a panel of the captain's own granted the computer's
 * notifications setting and task moves, which tries a change as it opens and queues a task on a tap.
 */
export const PHONE_DESK_ID = "phone-desk";
/** The task the desk queues: waiting for the captain's word. */
export const PHONE_DESK_TASK = "phone-desk-task";
/** The batched project whose waiting change the Batches panel shows on the phone. */
export const PHONE_BATCHED_REPO = "repo-meterlab";

/**
 * The panel-files fixture (tests/fixtures/panel-files/reports), whose server keeps a file for its page and its card to
 * show with `files.show`: the phone's panels-files part opens what it kept.
 */
export const PHONE_REPORTS_ID = "phone-reports";
/** The report it keeps, as its server names it. */
export const PHONE_REPORT_NAME = "harbour-tides.pdf";

/**
 * A harbour office's tide report as a PDF: a title page, then a page for each day of the season listing its readings
 * every six minutes, with cross-reference offsets counted from its own bytes. About 1.2 MB, so the phone reads it in
 * two pieces.
 */
export function harbourTidesPdf(): Buffer {
  const pages: string[] = [
    ["Harbour tides report", "Spring season, north entrance"]
      .map(
        (line, row) => `BT /F1 ${row === 0 ? 24 : 14} Tf 72 ${700 - row * 32} Td (${line}) Tj ET`,
      )
      .join("\n"),
  ];
  const start = Date.UTC(2026, 2, 1);
  for (let day = 0; day < 92; day += 1) {
    const lines: string[] = [];
    for (let minute = 0; minute < 24 * 60; minute += 6) {
      const hours = day * 24 + minute / 60;
      const height =
        2.4 +
        1.9 * Math.cos((2 * Math.PI * hours) / 12.42) +
        0.3 * Math.cos((2 * Math.PI * hours) / 12);
      const at = new Date(start + hours * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
      lines.push(
        `BT /F1 3 Tf ${36 + Math.floor(lines.length / 120) * 140} ${756 - (lines.length % 120) * 6} Td (${at}  ${height.toFixed(2)} m) Tj ET`,
      );
    }
    pages.push(lines.join("\n"));
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((content, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + index * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    ]),
  ];
  let text = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const at = Buffer.byteLength(text);
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(text);
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) text += `${String(at).padStart(10, "0")} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(text);
}

/** A runbook of the captain's own whose one panel is the panel-cards fixture (docs/runbooks.md, "Panels"). */
export const PHONE_RUNBOOK_ID = "phone-desk";
/** That panel's id: its runbook's and its folder's. */
export const PHONE_RUNBOOK_PANEL_ID = `${PHONE_RUNBOOK_ID}-reading`;

/** The saved rule the Automation panel lists on the phone. */
export const PHONE_AUTOMATION_RULE = "Morning summary";

/**
 * INF-3830 piece 2's phone part: the computer's side of the Panels journey
 * (ios/Infinitary/InfinitaryUITests/PhoneJourney+Panels.swift). The real core
 * serves its panels, files and library to the phone; these put the fixture
 * panel in the captain's workspace and take it away, write its data and its
 * note card's from the computer, end its background work, change a library
 * file the build made and read what the computer holds.
 */
export function phonePanelControls(
  core: Core,
  /** The library the computer serves, which these build on first use: its pins are filled in place. */
  frameLib: { dir: string; pins: Record<string, string> },
) {
  const folder = join(core.paths.personalWorkspaceDir, PHONE_PANEL_ID);
  const runbook = join(core.paths.personalWorkspaceDir, "runbooks", PHONE_RUNBOOK_ID);
  const reports = join(core.paths.personalWorkspaceDir, PHONE_REPORTS_ID);
  const listedAs = async (id: string): Promise<PersonalExtensionView | undefined> =>
    ((await core.dispatch("inf:plugins:personal:list", [])) as PersonalSnapshot).extensions.find(
      (extension) => extension.id === id,
    );
  const listed = () => listedAs(PHONE_PANEL_ID);
  /** Waits until what the computer holds says what the journey needs, read again as each push on the channel lands. */
  const whenHeard = async <T>(
    pushed: string,
    read: () => Promise<T>,
    check: (value: T) => boolean,
    failure: string,
  ) => {
    if (check(await read())) return;
    await new Promise<void>((resolve, reject) => {
      const off = core.events.subscribe((channel) => {
        if (channel !== pushed) return;
        void read().then((value) => {
          if (!check(value)) return;
          timer.cancel();
          off();
          resolve();
        });
      });
      const timer = budgetTimer(() => {
        off();
        reject(new Error(failure));
      }, 60_000);
    });
  };
  const until = (
    check: (panel: PersonalExtensionView | undefined) => boolean,
    failure: string,
    id = PHONE_PANEL_ID,
  ) => whenHeard("inf:plugins:personal", () => listedAs(id), check, failure);
  // The library file the journey changes: the boot module every panel's frame loads first.
  const boot = join(frameLib.dir, "boot.mjs");
  let built: Promise<Buffer> | undefined;
  const library = () => {
    built ??= buildPanelLibrary(frameLib.dir).then(({ pins }) => {
      Object.assign(frameLib.pins, pins);
      return readFileSync(boot);
    });
    return built;
  };
  let automationRule: string | undefined;
  return {
    /**
     * The controls a route names (`POST panel-runbook-on`): a runbook of the captain's own shows its panel while it is
     * on (docs/runbooks.md, "Panels"), the app's own Automation panel shows while a rule is saved, and the Batches
     * panel's controls and a panel's granted change and moves on the phone (docs/ios.md, "Panels"); undefined for
     * any other route.
     */
    async command(route: string): Promise<unknown> {
      const controls: Record<string, () => Promise<unknown>> = {
        "POST panel-runbook-on": () => this.runbookOn(),
        "POST panel-runbook-off": () => this.runbookOff(),
        "POST panel-automation-on": () => this.automationOn(),
        "POST panel-automation-off": () => this.automationOff(),
        "POST panel-desk-seed": () => this.deskSeed(),
        "POST panel-desk-remove": () => this.deskRemove(),
        "GET panel-desk-state": () => this.deskState(),
        "POST panel-batches-seed": () => this.batchesSeed(),
        "POST panel-batches-remove": () => this.batchesRemove(),
        "GET panel-batches-state": () => this.batchesState(),
      };
      return controls[route]?.();
    },
    async seed() {
      await library();
      cpSync(join(process.cwd(), "tests", "fixtures", "phone-panels", PHONE_PANEL_ID), folder, {
        recursive: true,
      });
      await until(
        (panel) => Boolean(panel?.frame && panel.server),
        "The fixture panel was not built",
      );
      return { ok: true };
    },
    /**
     * The panel-files fixture, and the tide report its server keeps through `context.files.keep` from a folder beside
     * the workspace, as a panel keeps a file its own work made; answers the kept file and its sha256. Unseeded, the
     * panel and its made file go.
     */
    async reports(seed: boolean) {
      if (!seed) return this.removeReports();
      await library();
      cpSync(join(process.cwd(), "tests", "fixtures", "panel-files", "reports"), reports, {
        recursive: true,
      });
      await until(
        (panel) => Boolean(panel?.frame && panel.server),
        "The reports panel was not built",
        PHONE_REPORTS_ID,
      );
      const report = harbourTidesPdf();
      const made = join(
        dirname(core.paths.personalWorkspaceDir),
        "phone-reports-made",
        PHONE_REPORT_NAME,
      );
      mkdirSync(dirname(made), { recursive: true });
      writeFileSync(made, report);
      const kept = (await core.dispatch("inf:plugins:invoke", [
        PHONE_REPORTS_ID,
        "keep",
        { path: made },
      ])) as {
        ok: boolean;
        result?: { id: string; name: string; size: number };
        error?: string;
      };
      if (!kept.ok || !kept.result)
        throw new Error(`The reports panel kept nothing: ${kept.error ?? "no answer"}`);
      return { ...kept.result, sha256: createHash("sha256").update(report).digest("hex") };
    },
    async removeReports() {
      rmSync(reports, { recursive: true, force: true });
      rmSync(join(dirname(core.paths.personalWorkspaceDir), "phone-reports-made"), {
        recursive: true,
        force: true,
      });
      await until(
        (panel) => panel === undefined,
        "The reports panel was not forgotten",
        PHONE_REPORTS_ID,
      );
      return { ok: true };
    },
    /** The panel that decides for itself, which starts out saying it does not show. */
    async seedShy() {
      await library();
      cpSync(
        join(process.cwd(), "tests", "fixtures", "phone-panels", PHONE_SHY_ID),
        join(core.paths.personalWorkspaceDir, PHONE_SHY_ID),
        { recursive: true },
      );
      await until((panel) => Boolean(panel?.frame), "The shy panel was not built", PHONE_SHY_ID);
      return { ok: true };
    },
    /** The computer writes whether the shy panel shows; its own code reads it and says so. */
    async showShy(show: boolean) {
      await core.dispatch("inf:plugins:db", [
        { op: "set", extensionId: PHONE_SHY_ID, key: "show", value: show },
      ]);
      return { ok: true };
    },
    /**
     * Waits until the shy panel's own page has said whether it shows: it writes what it said to its store, so the
     * computer hears that its page ran on the phone, out of sight.
     */
    async shySaid(shown: boolean) {
      const said = async () =>
        (
          (await core.dispatch("inf:plugins:db", [
            { op: "get", extensionId: PHONE_SHY_ID, key: "said" },
          ])) as { value?: unknown }
        ).value;
      await whenHeard(
        "inf:plugins:db",
        said,
        (value) => value === shown,
        "The shy panel's page never said",
      );
      return { ok: true };
    },
    /** The captain's own runbook, written off and then turned on, so its panel shows only while it is on. */
    async runbookOn() {
      await library();
      cpSync(
        join(process.cwd(), "tests", "fixtures", "panel-cards", "reading-list"),
        join(runbook, "reading"),
        { recursive: true },
      );
      writeFileSync(
        join(runbook, "runbook.json"),
        JSON.stringify({
          id: PHONE_RUNBOOK_ID,
          name: "Phone desk",
          description: "Keeps a reading list beside your work.",
          author: "You",
          version: "1.0.0",
          panels: ["reading"],
          startsOff: true,
        }),
      );
      await core.dispatch("inf:settings:runbooks:set", [PHONE_RUNBOOK_ID, true]);
      await until(
        (panel) => Boolean(panel?.frame),
        "The runbook's panel was not built",
        PHONE_RUNBOOK_PANEL_ID,
      );
      return { ok: true };
    },
    async runbookOff() {
      await core.dispatch("inf:settings:runbooks:set", [PHONE_RUNBOOK_ID, false]);
      await until(
        (panel) => panel === undefined,
        "The runbook's panel stayed after it was turned off",
        PHONE_RUNBOOK_PANEL_ID,
      );
      rmSync(runbook, { recursive: true, force: true });
      return { ok: true };
    },
    /**
     * A saved automation rule, which opens the app's own Automation panel on the computer and so on the phone
     * (docs/automation.md, "The Automation panel"), saved through the action Settings → Automation saves with.
     */
    async automationOn() {
      await library();
      const rule = await core.dispatch("inf:automation:save", [
        {
          name: PHONE_AUTOMATION_RULE,
          spec: { kind: "daily", hour: 8, minute: 0, timeZone: "America/Los_Angeles" },
          prompt: "Summarize what changed in the project since yesterday.",
          enable: true,
        },
      ]);
      automationRule = rule.id;
      return { ok: true };
    },
    async automationOff() {
      if (automationRule) await core.dispatch("inf:automation:delete", [automationRule]);
      automationRule = undefined;
      return { ok: true };
    },
    /**
     * The desk fixture, notifications on, and one task waiting for the captain's word, so its page's unasked change and
     * a tap's move each show on the computer.
     */
    async deskSeed() {
      await library();
      await core.dispatch("inf:settings:notifications:set", [true]);
      seedTask(core.services.tasks, {
        id: PHONE_DESK_TASK,
        title: "Sort the harbour readings",
        status: "queued",
        startPolicy: "on-request",
      });
      cpSync(
        join(process.cwd(), "tests", "fixtures", "phone-panels", PHONE_DESK_ID),
        join(core.paths.personalWorkspaceDir, PHONE_DESK_ID),
        { recursive: true },
      );
      await until((panel) => Boolean(panel?.frame), "The desk panel was not built", PHONE_DESK_ID);
      return { ok: true };
    },
    /** Whether the computer's notifications are on, whether the desk's task waits or is queued, and the panel its newest move names. */
    async deskState() {
      const task = core.services.tasks.get(PHONE_DESK_TASK);
      const moved = core.services.tasks
        .timeline(PHONE_DESK_TASK)
        .findLast((event) => typeof event.data?.panel === "string");
      return {
        notifications: await core.dispatch("inf:settings:notifications:get", []),
        startPolicy: task?.startPolicy ?? null,
        panel: moved?.data?.panel ?? null,
      };
    },
    async deskRemove() {
      rmSync(join(core.paths.personalWorkspaceDir, PHONE_DESK_ID), {
        recursive: true,
        force: true,
      });
      await until(
        (panel) => panel === undefined,
        "The desk panel was not forgotten",
        PHONE_DESK_ID,
      );
      return { ok: true };
    },
    /**
     * A batched project whose approved change waits in line for its next batch, a 3-hour gap after the last one keeping
     * it there, with the Batches runbook on: the computer shows the app's own Batches panel, as a Mac window draws it
     * (tests/e2e/paired-window-settings.spec.ts seeds the same record). The project's row is written as a project
     * added before is, then the line through the registry's own writer, which the computer's reads hear.
     */
    async batchesSeed() {
      await library();
      const repoDir = join(dirname(core.paths.personalWorkspaceDir), "meterlab");
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
      mkdirSync(repoDir, { recursive: true });
      git("init", "--quiet", "--initial-branch=main");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@localhost");
      git("commit", "--quiet", "--allow-empty", "-m", "init");
      const title = "fix(parser): read dates with a time zone";
      git("checkout", "--quiet", "-b", "inf/parser");
      writeFileSync(join(repoDir, "parser.txt"), `${title}\n`);
      git("add", "parser.txt");
      git("commit", "--quiet", "-m", title);
      git("checkout", "--quiet", "main");
      const head = git("rev-parse", "inf/parser").toString().trim();
      const db = openDatabase(core.paths.userData);
      try {
        seedProject(db, {
          id: PHONE_BATCHED_REPO,
          path: repoDir,
          name: "meterlab",
          origin: "https://github.com/o/meterlab.git",
          runsOn: null,
          delivery: "queue-pr",
          rigor: "quick",
        });
      } finally {
        db.close();
      }
      core.services.repos.configure(PHONE_BATCHED_REPO, { batchGap: 180 });
      const now = Date.now();
      seedTask(core.services.tasks, {
        id: "t-parser",
        title,
        repoId: PHONE_BATCHED_REPO,
        repoDir,
        branch: "inf/parser",
        status: "idle",
        startPolicy: "on-request",
      });
      seedDelivery(core.services.tasks, "t-parser", {
        mergeAuthorization: {
          version: 1,
          id: "approval-parser",
          generation: 1,
          issuer: "captain",
          at: now - 60 * 60_000,
          card: { id: "card-parser", offerId: "offer-parser", actionId: "merge" },
          target: {
            repoId: PHONE_BATCHED_REPO,
            host: "github.com",
            owner: "o",
            name: "meterlab",
            branch: "inf/parser",
            delivery: "direct-pr",
            method: "squash",
          },
          approvedHead: head,
          lineage: [],
          proceedWithOpen: false,
          status: "standing",
        },
      });
      core.services.repos.recordBatch(PHONE_BATCHED_REPO, {
        line: [
          {
            taskId: "t-parser",
            branch: "inf/parser",
            head,
            title,
            body: "",
            at: now - 60 * 60_000,
          },
        ],
        formed: now - 41 * 60_000,
        receipts: [],
        leftOut: [],
      });
      await core.dispatch("inf:settings:runbooks:set", ["batches", true]);
      return { ok: true };
    },
    /** The batched project's changes going in one by one and the Batches runbook off, so its panel leaves. */
    async batchesRemove() {
      // The runbook stays on while a project still batches, so the project stops batching first.
      core.services.repos.configure(PHONE_BATCHED_REPO, { delivery: "direct-pr" });
      await core.dispatch("inf:settings:runbooks:set", ["batches", false]);
      return { ok: true };
    },
    /** Since when the computer's own record says the batched project's new batches are paused, or null. */
    async batchesState() {
      const repos = (await core.dispatch("inf:repos:list", [])) as {
        id: string;
        batch?: { paused?: { at: number } };
      }[];
      const repo = repos.find((each) => each.id === PHONE_BATCHED_REPO);
      // Activity's lines that name the Batches panel as where the captain set it, as a Mac window's press writes them.
      const named = englishOf(
        said("feedCaptainSetInPanel", { text: "", panel: batchesManifest.title }),
      );
      const lines = (await core.dispatch("inf:feed:recent", [])) as { text: string }[];
      return {
        listed: repo !== undefined,
        paused: repo?.batch?.paused?.at ?? null,
        namedPanel: lines.filter((line) => line.text.startsWith(named)).length,
      };
    },
    async removeShy() {
      rmSync(join(core.paths.personalWorkspaceDir, PHONE_SHY_ID), { recursive: true, force: true });
      await until((panel) => panel === undefined, "The shy panel was not forgotten", PHONE_SHY_ID);
      return { ok: true };
    },
    async remove() {
      rmSync(folder, { recursive: true, force: true });
      await until((panel) => panel === undefined, "The fixture panel was not forgotten");
      return { ok: true };
    },
    /** The computer writes the panel's tally itself, as its own background work would. */
    async write(tally: number) {
      await core.dispatch("inf:plugins:db", [
        { op: "set", extensionId: PHONE_PANEL_ID, key: "tally", value: tally },
      ]);
      return { ok: true };
    },
    /** The computer writes what the panel's note card shows (`noted`), while the card shows on the phone's Home. */
    async note(noted: number) {
      await core.dispatch("inf:plugins:db", [
        { op: "set", extensionId: PHONE_PANEL_ID, key: "noted", value: noted },
      ]);
      return { ok: true };
    },
    /** Its background work ends on its own; the computer records the stop. */
    async quit() {
      await core.dispatch("inf:plugins:invoke", [PHONE_PANEL_ID, "quit", null]);
      await until(
        (panel) => panel?.stopped?.reason === "exited",
        "The panel's background work did not stop",
      );
      return { ok: true };
    },
    async tamperLibrary() {
      await library();
      writeFileSync(boot, "fetch('https://example.com');\n");
      return { ok: true };
    },
    async restoreLibrary() {
      writeFileSync(boot, await library());
      return { ok: true };
    },
    async state() {
      const panel = await listed();
      const tally = (await core.dispatch("inf:plugins:db", [
        { op: "get", extensionId: PHONE_PANEL_ID, key: "tally" },
      ])) as { value?: unknown };
      return {
        listed: panel !== undefined,
        stopped: panel?.stopped?.reason ?? null,
        tally: tally.value ?? null,
      };
    },
  };
}
