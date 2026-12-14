/**
 * An override that cites a heard direction (INF-6987's approved plan, piece
 * A2; docs/delivery-rigor.md, "The override"): update_task override may cite
 * a heard, current direction of the task's project by its d: id, on any
 * turn, a scheduled check's included; the override ends when that direction
 * is revised or retired, at once or at the next start; and the captain's own
 * words stand over it, both ways. Each case drives the first mate's own
 * tools, or the crew's CaptainOverrides, over the real knowledge collection
 * and task record.
 */

import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkspaceService } from "@core/workspace/workspaceService";
import { overridePasses } from "@shared/holds";
import { setCurrentLanguage } from "@shared/i18n/current";
import { saidSchema, wordedLine } from "@shared/i18n/said";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setup as crewSetup, fakeCrewmate, reboot } from "../../../tests/helpers/crewHarness";
import {
  bindDirections,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { KnowledgeService } from "../knowledge/knowledgeService";
import { InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { DIRECTION_REFUSED, OVERRIDE_REFUSED, SCHEDULED_CITES_DIRECTION } from "./captainOverrides";

fakeClockEachTest();
afterEach(() => setCurrentLanguage("en"));

type Harness = ReturnType<typeof setup>;

const RULE = "Release checks on Harbor may run and merge without asking me.";
const DEPLOY = "Deploy checks on Harbor may run without asking me.";
const DOCS = "Docs checks on Harbor may run without asking me.";

/** The first mate's update_task override, answering its text. */
async function override(
  h: Harness,
  task: string,
  value: { holds: string[]; until: "version" | "task"; from?: string },
): Promise<string> {
  const result = await toolsOf(h.specs)
    .get("update_task")
    ?.execute(`override-${task}`, { task, override: value });
  return result?.content[0]?.text ?? "";
}

/** A direction the captain's own words were heard for this turn, as app_change saves one. */
function heard(knowledge: KnowledgeService, id: string, scope: string, text: string) {
  knowledge.directions.change({
    op: "add",
    id,
    scope,
    text,
    reason: "The captain said so.",
    heard: { from: "turn" },
  });
}

/** The newest timeline line on a task whose text the check names. */
function line(tasks: TaskService, taskId: string, text: string) {
  return tasks.timeline(taskId).findLast((event) => event.text === text);
}

/** A first mate over a Harbor project whose crew reads the same knowledge, with one idle task. */
async function harbor(): Promise<{ h: Harness; knowledge: KnowledgeService; repo: string }> {
  const h = setup({ silent: true, crewKnowledge: true });
  const { repo } = await h.repos.setup({ kind: "init", name: "harbor" });
  for (const [id, title] of [
    ["t-release", "Release the harbor build"],
    ["t-deploy", "Deploy the harbor build"],
  ] as const)
    seedTask(h.tasks, { id, title, status: "idle", repoId: repo.id });
  return { h, knowledge: h.knowledge as KnowledgeService, repo: repo.id };
}

describe("an override citing a heard direction", () => {
  // The captain's pick on INF-7021's review: the row names each hold the
  // direction passes, in every language the app speaks.
  it("records the direction's words with its id and revision, and names it and each hold it passes on the row", async () => {
    const { h, knowledge, repo } = await harbor();
    heard(knowledge, "release-checks", repo, RULE);
    await h.agent.converse("Use my Harbor release rule for this release's checks.");

    const answer = await override(h, "t-release", {
      holds: ["checks", "asks-first"],
      until: "task",
      from: "d:release-checks",
    });
    expect(answer).toContain("from the captain's direction d:release-checks (revision 1)");
    const delivery = h.tasks.get("t-release")?.delivery;
    expect(delivery?.override).toMatchObject({
      words: RULE,
      holds: ["checks", "asks-first"],
      until: "task",
      direction: { id: "release-checks", revision: 1 },
    });
    expect(overridePasses(delivery, "checks")).toBe(true);
    const row = line(
      h.tasks,
      "t-release",
      `Your direction d:release-checks passes the checks and asking first for the rest of this task, until it is revised or retired: “${RULE}”`,
    );
    expect(row).toMatchObject({ kind: "note", actor: "firstmate" });
    // The window words the row's saved fact in the captain's language.
    setCurrentLanguage("de");
    expect(wordedLine({ text: row?.text ?? "", said: saidSchema.parse(row?.data?.said) })).toBe(
      `Wegen deiner Vorgabe d:release-checks halten diese Punkte die Aufgabe für den Rest ihrer Laufzeit nicht mehr zurück: die Überprüfungen und das Fragen vorher. Das gilt, bis die Vorgabe eine neue Revision bekommt oder zurückgezogen wird: „${RULE}“`,
    );
  });

  it("refuses a direction that is no yes on the task, and records nothing", async () => {
    const { h, knowledge, repo } = await harbor();
    const { repo: other } = await h.repos.setup({ kind: "init", name: "lighthouse" });
    knowledge.directions.change({
      op: "add",
      id: "own-judgment",
      scope: repo,
      text: "Release checks may merge without asking.",
      reason: "The first mate's reading of an earlier choice.",
    });
    heard(knowledge, "first-mate-only", "captain", "Merge on green everywhere.");
    heard(knowledge, "lighthouse", other.id, "Lighthouse checks may merge without asking.");
    heard(knowledge, "retired", repo, "Retired rule.");
    knowledge.directions.change({
      op: "retire",
      id: "d:retired",
      reason: "The captain dropped it.",
      heard: { from: "turn" },
    });
    await h.agent.converse("Use my rules for this release's checks.");

    const attempts = [
      ["d:own-judgment", "d:own-judgment's current revision was not heard from the captain"],
      ["d:first-mate-only", "d:first-mate-only is not a direction"],
      [
        "d:first-mate-only",
        "a First mate only one, or one of another project, passes no hold here",
      ],
      ["d:lighthouse", "d:lighthouse is not a direction"],
      ["d:retired", "There is no current direction d:retired"],
      ["d:nowhere", "There is no current direction d:nowhere"],
    ] as const;
    for (const [from, why] of attempts) {
      const answer = await override(h, "t-release", { holds: ["checks"], until: "task", from });
      expect(answer).toContain(OVERRIDE_REFUSED);
      expect(answer).toContain(why);
      expect(h.tasks.get("t-release")?.delivery?.override).toBeUndefined();
    }
    // A task with no project reads no project's directions, so it cannot cite
    // one (it may cite a heard Everywhere one: the captain's pick on #395's review).
    seedTask(h.tasks, { id: "t-loose", title: "Tidy the release notes", status: "idle" });
    const loose = await override(h, "t-loose", {
      holds: ["checks"],
      until: "task",
      from: "d:lighthouse",
    });
    expect(loose).toContain(OVERRIDE_REFUSED);
    expect(loose).toContain("d:lighthouse is not a direction");
    expect(h.tasks.get("t-loose")?.delivery?.override).toBeUndefined();
  });

  it("records one on a scheduled check, which cites none of the captain's own words", async () => {
    const { h, knowledge, repo } = await harbor();
    heard(knowledge, "release-checks", repo, RULE);
    const replied = h.supervisor.cards.addFirstmateCard({
      id: "fm-harbor-release",
      taskId: "t-release",
      title: "Run the harbor release's checks?",
      body: "<p>The release waits on its checks.</p>",
      actions: [
        { id: "run", label: "Run them", default: true },
        { id: "wait", label: "Wait" },
      ],
    });
    h.supervisor.cardActions.replyToCard(replied, "Run them and merge if they pass.");
    // The reply's own turn starts first: a reply folded into the scheduled
    // turn arrives with it, and citing it there is allowed.
    await tick();
    h.agent.notifyOp(
      { facts: { kind: "scheduled", prompt: "check the harbor release", catchUp: false } },
      "scheduled",
    );
    await tick();
    // Each turn ends in turn until the scheduled check's own turn runs.
    for (let turns = 0; !h.session.prompts.at(-1)?.includes("check the harbor release"); turns++) {
      if (turns > 4) throw new Error("The scheduled check never ran.");
      h.session.emitTurnEnd("done");
      h.session.resolveNextPrompt();
      await tick();
    }

    // The captain's reply reached an earlier turn, never this one.
    expect(h.session.prompts.slice(0, -1).join("\n")).toContain("Run them and merge if they pass.");
    expect(h.session.prompts.at(-1)).not.toContain("Run them and merge if they pass.");
    const refused = await override(h, "t-release", {
      holds: ["checks"],
      until: "task",
      from: replied,
    });
    expect(refused).toContain(
      `${OVERRIDE_REFUSED} A scheduled check cites no card, Crewmate tab line or standing words`,
    );
    // It points the override at the citation a scheduled check may make.
    expect(refused).toContain(SCHEDULED_CITES_DIRECTION);
    expect(h.tasks.get("t-release")?.delivery?.override).toBeUndefined();
    // A close cites no direction, so its refusal names none.
    const close = await toolsOf(h.specs).get("settle_task")?.execute("close-scheduled", {
      task_id: "t-release",
      mode: "done",
      why: "finished",
      evidence: "The harbor build is out and its checks passed.",
      captain_words: replied,
      closing_sentence: "The harbor release shipped.",
    });
    expect(close?.content[0]?.text).toContain(
      "Not closed: A scheduled check cites no card, Crewmate tab line or standing words",
    );
    expect(close?.content[0]?.text).not.toContain(SCHEDULED_CITES_DIRECTION);
    expect(h.tasks.get("t-release")?.status).not.toBe("done");
    expect(
      await override(h, "t-release", {
        holds: ["checks"],
        until: "task",
        from: "d:release-checks",
      }),
    ).toContain("Recorded an override on");
    expect(h.tasks.get("t-release")?.delivery?.override).toMatchObject({
      words: RULE,
      direction: { id: "release-checks", revision: 1 },
    });
  });

  it("ends the override when its direction is revised or retired", async () => {
    const { h, knowledge, repo } = await harbor();
    bindDirections(h.agent, knowledge);
    heard(knowledge, "release-checks", repo, RULE);
    heard(knowledge, "deploy-checks", repo, DEPLOY);
    heard(knowledge, "docs-checks", repo, DOCS);
    seedTask(h.tasks, {
      id: "t-docs",
      title: "Publish the harbor docs",
      status: "idle",
      repoId: repo,
    });
    await h.agent.converse("Use my Harbor rules for each build's checks.");
    for (const [task, id] of [
      ["t-release", "release-checks"],
      ["t-deploy", "deploy-checks"],
      ["t-docs", "docs-checks"],
    ] as const)
      expect(
        await override(h, task, { holds: ["checks"], until: "task", from: `d:${id}` }),
      ).toContain("Recorded an override on");

    // The first mate revises one through the direction line on the captain's
    // words; the captain retires the other in Knowledge.
    const revised = await toolsOf(h.specs)
      .get("app_change")
      ?.execute("direction-narrow", {
        action: "direction",
        value: {
          op: "revise",
          id: "d:release-checks",
          expectedRevision: 1,
          text: "Release checks on Harbor may run without asking me; ask before merging on red.",
          from: "turn",
        },
        evidence: "The captain narrowed the release rule this turn.",
      });
    expect(revised?.content[0]?.text).not.toContain(DIRECTION_REFUSED);
    knowledge.directions.change({
      op: "retire",
      id: "d:deploy-checks",
      reason: "The captain dropped it.",
      heard: { from: "window" },
    });
    await tick();

    for (const task of ["t-release", "t-deploy"]) {
      const delivery = h.tasks.get(task)?.delivery;
      expect(delivery?.override).toBeUndefined();
      expect(overridePasses(delivery, "checks")).toBe(false);
    }
    expect(
      line(
        h.tasks,
        "t-release",
        "Your direction d:release-checks has a new revision, so it stops passing the checks on this task.",
      ),
    ).toMatchObject({ kind: "note", actor: "host" });
    expect(
      line(
        h.tasks,
        "t-deploy",
        "Your direction d:deploy-checks no longer stands, so it stops passing the checks on this task.",
      ),
    ).toMatchObject({ kind: "note", actor: "host" });
    // Its crewmate hears that the override ended, on its next turn.
    expect(
      new InboxStore(h.db)
        .allFor("t-release")
        .map((row) => row.facts)
        .filter((facts) => facts?.kind === "task-override-changed"),
    ).toContainEqual(
      expect.objectContaining({
        withdrawn: true,
        directionChanged: true,
        override: expect.objectContaining({ direction: { id: "release-checks", revision: 1 } }),
      }),
    );
    // An override citing a direction that did not change still stands.
    expect(h.tasks.get("t-docs")?.delivery?.override).toMatchObject({
      words: DOCS,
      direction: { id: "docs-checks", revision: 1 },
    });
  });

  it("keeps the captain's own words standing over a direction, and lets theirs replace one", async () => {
    const { h, knowledge, repo } = await harbor();
    heard(knowledge, "release-checks", repo, RULE);
    const words = "Merge the harbor release once its checks finish, whatever they say.";
    await h.agent.converse(words);
    expect(await override(h, "t-release", { holds: ["checks"], until: "task" })).toContain(
      "Recorded the captain's override",
    );

    const refused = await override(h, "t-release", {
      holds: ["checks", "waits"],
      until: "task",
      from: "d:release-checks",
    });
    expect(refused).toContain(OVERRIDE_REFUSED);
    expect(refused).toContain("an override citing a direction never replaces them");
    expect(h.tasks.get("t-release")?.delivery?.override).toMatchObject({
      words,
      holds: ["checks"],
    });
    expect(h.tasks.get("t-release")?.delivery?.override?.direction).toBeUndefined();

    expect(
      await override(h, "t-deploy", { holds: ["checks"], until: "task", from: "d:release-checks" }),
    ).toContain("Recorded an override on");
    expect(await override(h, "t-deploy", { holds: ["checks", "waits"], until: "task" })).toContain(
      "Recorded the captain's override",
    );
    expect(h.tasks.get("t-deploy")?.delivery?.override).toMatchObject({
      words,
      holds: ["checks", "waits"],
    });
    expect(h.tasks.get("t-deploy")?.delivery?.override?.direction).toBeUndefined();
    // The captain's words now stand there, so revising the direction leaves them.
    knowledge.directions.change({
      op: "revise",
      id: "d:release-checks",
      expectedRevision: 1,
      text: `${RULE} Ask before red merges.`,
      reason: "The captain narrowed it.",
      heard: { from: "turn" },
    });
    await tick();
    expect(h.tasks.get("t-deploy")?.delivery?.override).toMatchObject({ words });
  });

  it("refuses a direction's words at a revision that is no longer current", async () => {
    const { h, knowledge, repo } = await harbor();
    heard(knowledge, "release-checks", repo, RULE);
    knowledge.directions.change({
      op: "revise",
      id: "d:release-checks",
      expectedRevision: 1,
      text: `${RULE} Ask before red merges.`,
      reason: "The captain narrowed it.",
      heard: { from: "turn" },
    });

    const declared = h.supervisor.overrides.declareOverride("t-release", {
      words: RULE,
      holds: ["checks"],
      until: "task",
      direction: { id: "release-checks", revision: 1 },
    });
    expect(declared.ok).toBe(false);
    expect(declared.text).toContain(
      `${OVERRIDE_REFUSED} d:release-checks is no longer at revision 1`,
    );
    expect(h.tasks.get("t-release")?.delivery?.override).toBeUndefined();
  });

  it("ends a closed task's override that its live part reads", async () => {
    const { h, knowledge, repo } = await harbor();
    heard(knowledge, "release-checks", repo, RULE);
    await h.agent.converse("Use my Harbor release rule for the release.");
    await override(h, "t-release", { holds: ["checks"], until: "task", from: "d:release-checks" });
    seedTask(h.tasks, {
      id: "t-notes",
      title: "Write the harbor release notes",
      status: "idle",
      repoId: repo,
      parentId: "t-release",
    });
    h.tasks.close("t-release", { status: "done", reason: "finished", actor: "host" });

    knowledge.directions.change({
      op: "retire",
      id: "d:release-checks",
      reason: "The captain dropped it.",
      heard: { from: "turn" },
    });
    await tick();

    expect(h.tasks.get("t-release")?.delivery?.override).toBeUndefined();
    expect(
      await override(h, "t-notes", { holds: ["checks"], until: "task", from: "standing" }),
    ).toContain(OVERRIDE_REFUSED);
    expect(h.tasks.get("t-notes")?.delivery?.override).toBeUndefined();
  });

  it("carries the direction when the standing words name more holds, and closes nothing on them", async () => {
    const { h, knowledge, repo } = await harbor();
    heard(knowledge, "release-checks", repo, RULE);
    await h.agent.converse("Use my Harbor release rule for this release.");
    await override(h, "t-release", { holds: ["checks"], until: "task", from: "d:release-checks" });
    expect(
      await override(h, "t-release", {
        holds: ["checks", "waits"],
        until: "task",
        from: "standing",
      }),
    ).toContain("Recorded an override on");
    expect(h.tasks.get("t-release")?.delivery?.override).toMatchObject({
      words: RULE,
      holds: ["checks", "waits"],
      direction: { id: "release-checks", revision: 1 },
    });

    // Nor are they the captain's words asking a close, which pass every hold.
    const close = await toolsOf(h.specs).get("settle_task")?.execute("close-release", {
      task_id: "t-release",
      mode: "done",
      why: "finished",
      evidence: "The harbor build is out and its checks passed.",
      captain_words: "standing",
      closing_sentence: "The harbor release shipped.",
    });
    expect(close?.content[0]?.text).toContain(
      "Not closed: the standing words are the captain's direction d:release-checks",
    );
    expect(h.tasks.get("t-release")?.status).not.toBe("done");
  });
});

describe("a direction's own words", () => {
  it("never hear a direction change cited from the override that rests on them", async () => {
    const { h, knowledge, repo } = await harbor();
    bindDirections(h.agent, knowledge);
    heard(knowledge, "release-checks", repo, RULE);
    await h.agent.converse("Use my Harbor release rule for this release.");
    await override(h, "t-release", { holds: ["checks"], until: "task", from: "d:release-checks" });
    const key = h.tasks.get("t-release")?.key ?? "t-release";

    const result = await toolsOf(h.specs)
      .get("app_change")
      ?.execute("direction-widen", {
        action: "direction",
        value: {
          op: "revise",
          id: "d:release-checks",
          expectedRevision: 1,
          text: `${RULE} Deploys too.`,
          from: "standing",
          task: key,
        },
        evidence: "Cited the standing override on the release.",
      });
    expect(result?.content[0]?.text).toContain(
      `${DIRECTION_REFUSED} The override standing on ${key} cites direction d:release-checks`,
    );
    const read = knowledge.directions.read({ id: "release-checks" });
    expect(read.state === "ready" && read.direction.revision).toBe(1);
  });
});

describe("a direction changed while the app was closed", () => {
  /** A crew over a Harbor project whose two tasks' overrides cite two heard directions. */
  async function closedCrew(dir?: string) {
    let knowledge: KnowledgeService | undefined;
    const opened = (repos: RepoRegistry) => {
      knowledge = new KnowledgeService({
        dir,
        projects: { get: (id) => repos.get(id), list: () => repos.list() },
      });
      return knowledge;
    };
    const crewmate = fakeCrewmate();
    const first = crewSetup(crewmate, { knowledge: opened });
    if (!knowledge) throw new Error("No knowledge.");
    const { repo } = await first.repos.setup({ kind: "init", name: "harbor" });
    for (const [task, title, id, words] of [
      ["t-release", "Release the harbor build", "release-checks", RULE],
      ["t-deploy", "Deploy the harbor build", "deploy-checks", DEPLOY],
    ] as const) {
      seedTask(first.tasks, { id: task, title, status: "idle", repoId: repo.id });
      heard(knowledge, id, repo.id, words);
      const cited = first.supervisor.overrides.citedDirection(task, `d:${id}`);
      if (!cited.ok) throw new Error(cited.text);
      expect(
        first.supervisor.overrides.declareOverride(task, {
          words: cited.words,
          holds: ["checks"],
          until: "task",
          direction: cited.direction,
        }).ok,
      ).toBe(true);
    }
    void first.supervisor.disposeAll();
    return { first, crewmate, knowledge };
  }

  /** The crew started again over the same record and the given knowledge. */
  async function restart(
    { first, crewmate }: Awaited<ReturnType<typeof closedCrew>>,
    knowledge: KnowledgeService,
  ) {
    const next = reboot(
      {
        paths: first.paths,
        db: first.db,
        workspace: first.workspace as unknown as WorkspaceService,
      },
      vi.fn(async () => crewmate),
      { tasks: first.tasks, repos: first.repos, knowledge },
    );
    next.setFirstmateHooks({
      notifyOp: vi.fn(),
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    await tick();
    return next;
  }

  it("ends the override that cited it when the app next starts", async () => {
    const crew = await closedCrew();
    const { first, knowledge } = crew;

    // The captain retires one rule in Knowledge while the crew is closed.
    knowledge.directions.change({
      op: "retire",
      id: "d:release-checks",
      reason: "The captain dropped it.",
      heard: { from: "turn" },
    });
    await tick();
    expect(first.tasks.get("t-release")?.delivery?.override).toMatchObject({ words: RULE });

    const next = await restart(crew, knowledge);
    expect(first.tasks.get("t-release")?.delivery?.override).toBeUndefined();
    expect(
      line(
        first.tasks,
        "t-release",
        "Your direction d:release-checks no longer stands, so it stops passing the checks on this task.",
      ),
    ).toMatchObject({ kind: "note", actor: "host" });
    // The rule left as it was still passes its task's holds.
    expect(first.tasks.get("t-deploy")?.delivery?.override).toMatchObject({
      words: DEPLOY,
      direction: { id: "deploy-checks", revision: 1 },
    });
    void next.disposeAll();
  });

  it("ends nothing when Knowledge cannot be read at the next start", async () => {
    const dir = scratchDir("fm-override-direction-unreadable-");
    const crew = await closedCrew(dir);
    const { first } = crew;
    crew.knowledge.close();
    for (const file of ["knowledge.db-wal", "knowledge.db-shm"])
      rmSync(join(dir, file), { force: true });
    writeFileSync(join(dir, "knowledge.db"), "this is not a database");
    const unreadable = new KnowledgeService({
      dir,
      projects: { get: (id) => first.repos.get(id), list: () => first.repos.list() },
    });
    expect(unreadable.directions.revisions()).not.toBeInstanceOf(Map);

    const next = await restart(crew, unreadable);
    for (const [task, words] of [
      ["t-release", RULE],
      ["t-deploy", DEPLOY],
    ] as const) {
      expect(first.tasks.get(task)?.delivery?.override).toMatchObject({ words });
      expect(
        first.tasks.timeline(task).some((event) => event.text.includes("no longer stands")),
      ).toBe(false);
    }
    void next.disposeAll();
    unreadable.close();
  });
});
