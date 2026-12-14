/**
 * A plan's steps for the captain (INF-7250 finding 3, which the captain chose
 * to start: "i assume this just means every user step is its own task, with
 * the right dependency chain setup?"; docs/required-actions.md, "A plan's
 * steps"). The plan card declares each step only the captain can do; the
 * plan keeps it and starts nothing, whatever the captain chose, and the first
 * mate's start_plan makes each its own task with its own card, once.
 */
import { cardNavigationParts } from "@shared/cardParts";
import { inLanguage } from "@shared/i18n/current";
import { wordSaidMarks } from "@shared/i18n/said";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import {
  CHAIN,
  GOOGLE_REQUEST,
  GUARD,
  lines,
  PRIVACY,
  plannerWithPlanCard,
  SIGN_IN,
  stepsOf,
  strip,
} from "../../../tests/helpers/planCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import type { BoundTool } from "../session/tools";
import { bindTool } from "../session/tools";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { queueWaitOf } from "../tasks/queueWait";
import { seedTask } from "../tasks/seedTask";
import { queryTasks } from "../tasks/taskQuery";
import type { CrewmateSpec } from "./crewSession";
import { Scheduler } from "./scheduler";
import { lookOnClose, TASK_CLOSED_EVENT, TASK_EVENTS_ID, withTaskEvents } from "./taskEvents";
import { renderWake, type WakeFacts } from "./wakes";

fakeCrewTimersEachTest();

describe("a plan's steps for the captain", () => {
  const endFirstmateTurn = (h: Awaited<ReturnType<typeof plannerWithPlanCard>>) =>
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");

  it("are kept on the plan and start nothing until the first mate starts them, then each is its own task with its own card, once", async () => {
    const h = await plannerWithPlanCard();
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer?.actions).toEqual([GOOGLE_REQUEST]);
    expect(h.steps()).toEqual([]);

    // The captain's choice closes the plan; the host never reads it as approval.
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "done", closedReason: "answered" });
    expect(h.steps()).toEqual([]);

    const steps = stepsOf(h.supervisor.startPlan(h.taskId));
    expect(steps.map((step) => step.title)).toEqual([GOOGLE_REQUEST.title]);
    const [step] = steps;
    expect(step).toMatchObject({ kind: "operation", status: "open" });
    endFirstmateTurn(h);
    const card = h.cardStore.listOpen().find((shown) => shown.taskId === step?.id);
    expect(card?.title).toBe(GOOGLE_REQUEST.title);

    // A second call answers the same step and files nothing new.
    const again = h.supervisor.startPlan(h.taskId);
    expect("again" in again && again.again).toBe(true);
    expect(stepsOf(again).map((row) => row.id)).toEqual([step?.id]);
    expect(h.steps()).toHaveLength(1);
  });

  // A plan's step has no prerequisites before any of the plan's tasks exist.
  it("are kept with no prerequisites when the plan card leaves them out", async () => {
    const h = await plannerWithPlanCard();
    const { prerequisites: _none, ...declared } = GOOGLE_REQUEST;
    await h.planCard({ required_actions: [declared] });
    await tick();
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer?.actions).toEqual([
      { ...declared, prerequisites: [] },
    ]);
  });

  // Only what the approved card showed is started.
  it("are taken back when the plan card is revised to declare none", async () => {
    const h = await plannerWithPlanCard();
    await h.planCard({
      body: "<p>Part 1 adds the guard. Part 2 adds the sign-in; the crew asks Google itself.</p>",
    });
    await tick();
    expect(h.cardStore.listOpen().find((card) => card.taskId === h.taskId)?.id).toBe(h.plan.id);
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer).toBeUndefined();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    expect(h.supervisor.startPlan(h.taskId)).toEqual({ refused: "no-chain" });
    expect(h.steps()).toEqual([]);
  });

  it("name on the step's card the part filed after it went up to wait on it", async () => {
    const h = await plannerWithPlanCard();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const step = stepsOf(h.supervisor.startPlan(h.taskId))[0];
    if (!step) throw new Error("the plan's step filed no task");
    endFirstmateTurn(h);
    const before = h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    expect(before?.body).not.toContain("waits on this step");

    const part = seedTask(h.tasks, {
      id: "part-3",
      title: "Add the Gemini sign-in",
      status: "queued",
      startPolicy: "when-ready",
    });
    h.tasks.graph.link(step.id, part.id, "blocks", "firstmate");
    await h.supervisor.watch.sweepGates(Date.now());
    const after = h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    expect(after?.id).toBe(before?.id);
    expect(after?.body).toContain("Add the Gemini sign-in waits on this step.");
    expect(h.tasks.get(part.id)?.status).toBe("open");
  });

  // The captain's answer to the review: a step's card is held until the crew finishes the
  // work it needs, so planned work starts at the right moment, never before it can be done.
  it("hold a step's card until the first mate's turn ends and the part it needs is done", async () => {
    const h = await plannerWithPlanCard();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const step = stepsOf(h.supervisor.startPlan(h.taskId))[0];
    if (!step) throw new Error("the plan's step filed no task");
    const stepCard = () => h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()).toBeUndefined();

    const page = seedTask(h.tasks, {
      id: "privacy-page",
      title: "Publish the privacy page",
      status: "queued",
    });
    h.tasks.graph.link(page.id, step.id, "blocks", "firstmate");
    endFirstmateTurn(h);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()).toBeUndefined();

    h.tasks.close(page.id, { status: "done", reason: "merged", actor: "host" });
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()?.title).toBe(GOOGLE_REQUEST.title);
  });

  // The same answer: a step already shown when a later turn links work it needs comes down.
  it("take down a shown step's card for work linked later, through a second start_plan", async () => {
    const h = await plannerWithPlanCard();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const step = stepsOf(h.supervisor.startPlan(h.taskId))[0];
    if (!step) throw new Error("the plan's step filed no task");
    endFirstmateTurn(h);
    const stepCard = () => h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    expect(stepCard()?.title).toBe(GOOGLE_REQUEST.title);

    const page = seedTask(h.tasks, {
      id: "privacy-page",
      title: "Publish the privacy page",
      status: "queued",
    });
    h.tasks.graph.link(page.id, step.id, "blocks", "firstmate");
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()).toBeUndefined();

    h.supervisor.startPlan(h.taskId);
    // A step activated again with changed words keeps the link the first mate made.
    h.tasks.delivery.declareRequiredActions(
      h.taskId,
      {
        cardId: h.plan.id,
        offerId: "offer-reworded",
        actions: [{ ...GOOGLE_REQUEST, consequence: "Google answers within a week." }],
      },
      true,
    );
    endFirstmateTurn(h);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.tasks.graph.blockers(step.id).map((row) => row.id)).toEqual([page.id]);
    expect(stepCard()).toBeUndefined();

    h.tasks.close(page.id, { status: "done", reason: "merged", actor: "host" });
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()?.title).toBe(GOOGLE_REQUEST.title);
  });
});

describe("the first mate's update_task start_plan", () => {
  function toolOf(tools: BoundTool[], name: string): BoundTool {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`the first mate has no ${name}`);
    return tool;
  }

  it("answers each step's key on a plan and refuses a task whose card declared none", async () => {
    const { tools, tasks } = await firstmateSeat();
    seedTask(tasks, {
      id: "gemini-plan",
      title: "Plan the Gemini sign-in",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
    });
    tasks.delivery.declareRequiredActions("gemini-plan", {
      cardId: "card-gemini-plan",
      offerId: "offer-plan",
      actions: [GOOGLE_REQUEST],
    });
    seedTask(tasks, {
      id: "guard",
      title: "Add the sign-in guard",
      status: "completed",
      shape: { kind: "implement", deliverable: "change" },
    });
    const updateTask = toolOf(tools, "update_task");

    const { text } = await updateTask.run({ task: "gemini-plan", start_plan: {} } as never);
    const step = tasks.list().find((row) => row.delivery?.captainAction);
    expect(text).toContain(
      `${step?.key} (google-request): ${GOOGLE_REQUEST.title} - its card shows when your turn ends`,
    );

    // The first mate links the part a step needs as blocking the step itself.
    await updateTask.run({ task: step?.key, blocked_by: ["guard"] } as never);
    expect(tasks.graph.blockers(step?.id ?? "").map((row) => row.id)).toEqual(["guard"]);

    const refused = await updateTask.run({ task: "guard", start_plan: {} } as never);
    expect(refused.text).toContain("declared no parts or steps on a plan card");
    expect(tasks.list().filter((row) => row.delivery?.captainAction)).toHaveLength(1);
  });

  // INF-11057 finding 2, which the captain started: a step's outside event reaches the first mate
  // as a part's does, and a filed step holds on its event alone, as the delivery guide says.
  it("names a step's outside event in its answer, and holds a filed step on on_event with no time", async () => {
    const { tools, tasks, supervisor } = await firstmateSeat();
    const release = seedTask(tasks, {
      id: "library-release",
      title: "Ship the runtime library release",
      status: "running",
    });
    const scheduler = new Scheduler({
      store: new ScheduleStore(freshDatabase()),
      notify: vi.fn(),
      broadcastEvent: () => {},
      now: () => Date.now(),
      events: withTaskEvents(tasks),
      endHold: (taskId, ruleId, events) => supervisor.holdRules.ran(taskId, ruleId, events),
      removed: (rule) => supervisor.holdRules.ruleGone(rule),
    });
    supervisor.holdRules.bindRules(scheduler);
    const onRelease = {
      integration: TASK_EVENTS_ID,
      event: TASK_CLOSED_EVENT,
      filter: { task: release.key || release.id },
    };
    seedTask(tasks, {
      id: "gemini-plan",
      title: "Plan the Gemini sign-in",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
    });
    tasks.delivery.declareRequiredActions("gemini-plan", {
      cardId: "card-gemini-plan",
      offerId: "offer-plan",
      actions: [
        { ...GOOGLE_REQUEST, waits_for: { ...onRelease, why: "the runtime library's release" } },
        { ...GOOGLE_REQUEST, id: "tell-reporter", title: "Tell the reporter the fix shipped" },
      ],
    });
    const updateTask = toolOf(tools, "update_task");

    const { text } = await updateTask.run({ task: "gemini-plan", start_plan: {} } as never);
    const stepFor = (id: string) =>
      tasks
        .list()
        .find((row) =>
          row.delivery?.captainAction?.requirements.some((entry) => entry.action.id === id),
        );
    const google = stepFor(GOOGLE_REQUEST.id);
    expect(text).toContain(
      `${google?.key} (google-request): ${GOOGLE_REQUEST.title} - its card shows when the outside event comes: the runtime library's release`,
    );

    const tell = stepFor("tell-reporter");
    const held = await updateTask.run({
      task: tell?.key,
      hold: { reason: "the runtime library's release", on_event: onRelease },
    } as never);
    expect(held.text).toContain(`${tell?.key}'s card shows once ${TASK_CLOSED_EVENT}`);
    expect(tasks.get(tell?.id ?? "")?.gate).toMatchObject({
      kind: "at-time",
      reason: "the runtime library's release",
    });
    expect(tasks.get(tell?.id ?? "")?.gate).not.toHaveProperty("until");

    const untimed = await updateTask.run({
      task: "library-release",
      hold: { reason: "the runtime library's release", on_event: onRelease },
    } as never);
    expect(untimed.text).toContain("hold.until takes an ISO time");
    expect(tasks.get("library-release")?.gate ?? null).toBeNull();
  });

  // INF-7341's plan, part 2: the answer names each waiter whose wait moved to the filed parts.
  it("names each task whose wait on the plan moved to the parts it filed", async () => {
    const { tools, tasks } = await firstmateSeat();
    seedTask(tasks, {
      id: "gemini-plan",
      title: "Plan the Gemini sign-in",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
    });
    tasks.delivery.declareRequiredActions("gemini-plan", {
      cardId: "card-gemini-plan",
      offerId: "offer-plan",
      actions: [],
      chain: {
        parts: [
          {
            id: "guard",
            title: "Add the sign-in guard",
            kind: "implement",
            goal: "Never offer a sign-in Google has not verified.",
            needs: [],
          },
        ],
        stepNeeds: {},
      },
    });
    seedTask(tasks, {
      id: "announce",
      title: "Announce the Gemini sign-in",
      status: "queued",
      blockedBy: ["gemini-plan"],
      shape: { kind: "implement" },
    });
    const { text } = await toolOf(tools, "update_task").run({
      task: "gemini-plan",
      start_plan: {},
    } as never);
    const guard = tasks.list().find((row) => row.title === "Add the sign-in guard");
    expect(text).toContain(
      `${tasks.get("announce")?.key} "Announce the Gemini sign-in" waited on ${tasks.get("gemini-plan")?.key}; it now waits on ${guard?.key}.`,
    );
    expect(tasks.graph.blockers("announce").map((row) => row.id)).toEqual([guard?.id]);
  });
});

/**
 * An approved plan's chain (INF-7341's approved plan, part 1: "this should be
 * baked into the infinitary app logic, not written as direction"; docs/task-graph.md,
 * "An approved plan's chain"). The plan card declares its parts and what each
 * needs; one start_plan call files every part, step and link in one write.
 * The parts are the Gemini sign-in plan's, paraphrased from a real one.
 */
describe("an approved plan's chain", () => {
  const byTitle = (h: { tasks: { list(): { title: string; id: string }[] } }, title: string) =>
    h.tasks.list().find((row) => row.title === title);
  const blockersOf = (h: Awaited<ReturnType<typeof plannerWithPlanCard>>, title: string) =>
    h.tasks.graph.blockers(byTitle(h, title)?.id ?? "").map((row) => row.title);

  it("files every part, step and link in one call, each waiting on exactly what it needs", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    const before = h.tasks.list().length;
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    expect(h.tasks.list()).toHaveLength(before);

    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => [entry.id, entry.kind])).toEqual([
      ["privacy-page", "part"],
      ["guard", "part"],
      ["sign-in", "part"],
      ["google-request", "step"],
    ]);
    expect(h.tasks.list()).toHaveLength(before + 4);
    expect(blockersOf(h, PRIVACY.title)).toEqual([]);
    expect(blockersOf(h, GUARD.title)).toEqual([]);
    expect(blockersOf(h, GOOGLE_REQUEST.title)).toEqual([PRIVACY.title]);
    expect(blockersOf(h, SIGN_IN.title).toSorted()).toEqual(
      [GOOGLE_REQUEST.title, GUARD.title].toSorted(),
    );
    const signIn = byTitle(h, SIGN_IN.title);
    const record = h.tasks.get(signIn?.id ?? "");
    expect(record).toMatchObject({
      startPolicy: "when-ready",
      shape: {
        basis: h.taskId,
        kind: "implement",
        needs_merge: [h.tasks.get(byTitle(h, GUARD.title)?.id ?? "")?.key],
      },
    });
    expect(record?.intent?.userWords).toBe(h.tasks.get(h.taskId)?.intent?.userWords);
    expect(record?.intent?.constraints).toContainEqual(
      expect.objectContaining({ kind: "free", text: expect.stringContaining("Part sign-in of") }),
    );

    // A second call files nothing new and answers the same tasks.
    const again = h.supervisor.startPlan(h.taskId);
    expect("again" in again && again.again).toBe(true);
    expect(h.tasks.list()).toHaveLength(before + 4);
  });

  it("files a plan of more than twelve parts, each waiting on the part before it", async () => {
    const parts = Array.from({ length: 30 }, (_, index) => ({
      id: `piece-${index + 1}`,
      title: `Build piece ${index + 1}`,
      kind: "implement",
      goal: `Build piece ${index + 1} of the Gemini sign-in.`,
      needs: index ? [{ on: `piece-${index}` }] : [],
    }));
    const h = await plannerWithPlanCard({ parts });
    const shown = strip(h.plan.body);
    for (const part of parts) expect(shown).toContain(`<strong>${part.title}</strong>`);
    const before = h.tasks.list().length;
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();

    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(parts.map((part) => part.id));
    expect(h.tasks.list()).toHaveLength(before + parts.length);
    expect(blockersOf(h, "Build piece 1")).toEqual([]);
    expect(blockersOf(h, "Build piece 30")).toEqual(["Build piece 29"]);
  });

  // The approved plan's picture of done: approving with "drop part 2" files only parts 1 and 3
  // and the step, in one write, with no wait on part 2 left behind.
  it("drops a part by the approval's words and hands its needs on, leaving no wait on it", async () => {
    const h = await plannerWithPlanCard({
      parts: [
        {
          id: "part-1",
          title: "Keep each part's needs",
          kind: "implement",
          goal: "Plan cards declare parts.",
          needs: [],
        },
        {
          id: "part-2",
          title: "Show the chain on the plan card",
          kind: "implement",
          goal: "Draw the chain.",
          needs: [{ on: "part-1" }],
        },
        {
          id: "part-3",
          title: "Teach the planner the chain",
          kind: "implement",
          goal: "Served words.",
          needs: [{ on: "part-2", moment: "merged", why: "the release that ships the chain" }],
        },
      ],
      required_actions: [{ ...GOOGLE_REQUEST, prerequisites: ["part-2"] }],
    });
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlan(h.taskId, { changes: [{ id: "part-2", drop: true }] });
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["part-1", "part-3", "google-request"]);
    expect(started.left).toEqual([{ id: "part-2", why: "dropped by the approval's words" }]);
    expect(byTitle(h, "Show the chain on the plan card")).toBeUndefined();
    expect(blockersOf(h, "Teach the planner the chain")).toEqual(["Keep each part's needs"]);
    expect(blockersOf(h, GOOGLE_REQUEST.title)).toEqual(["Keep each part's needs"]);
    // The dropped part's merged moment carries on to the need it handed over.
    const part1 = h.tasks.get(byTitle(h, "Keep each part's needs")?.id ?? "");
    expect(
      h.tasks.get(byTitle(h, "Teach the planner the chain")?.id ?? "")?.shape?.needs_merge,
    ).toEqual([part1?.key]);
  });

  it("files nothing when a change leaves a cycle", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const before = h.tasks.list().length;
    const refused = h.supervisor.startPlan(h.taskId, {
      changes: [{ id: "guard", needs: [{ on: "sign-in", moment: "approved" }] }],
    });
    expect(refused).toEqual({ refused: expect.stringContaining("cycle") });
    expect(h.tasks.list()).toHaveLength(before);
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer?.chain?.filed).toBeUndefined();
  });

  // The live plan-chain evaluation: a first mate that could not read the declared part ids
  // guessed one, was refused, and filed the parts by hand.
  it("shows the declared parts on the plan's read, and a change naming no declared id lists them", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const read = queryTasks(h.tasks, { key: h.tasks.get(h.taskId)?.key }).rows[0];
    expect(read?.plan_parts?.map((part) => part.id)).toEqual(["privacy-page", "guard", "sign-in"]);
    const before = h.tasks.list().length;
    const refused = h.supervisor.startPlan(h.taskId, { changes: [{ id: "part-1", drop: true }] });
    expect(refused).toEqual({
      refused:
        "changes names part-1, which the plan card did not declare; it declared privacy-page, guard, sign-in, google-request. A new part needs the captain's word on a card first.",
    });
    expect(h.tasks.list()).toHaveLength(before);
  });

  // INF-7341's own approval: a part only for one answer, and the careful answer naming parts.
  it("files a part with a when only for its answer, include files it anyway, and careful parts are Careful", async () => {
    const PHONE = {
      id: "phone",
      title: "Show the chain on the phone",
      kind: "implement",
      goal: "The phone draws the chain.",
      when: { question: "show-chain", values: ["draw"] },
      needs: [{ on: "guard" }],
    };
    const h = await plannerWithPlanCard({ parts: [GUARD, PHONE], required_actions: [] });
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [
        { name: "show-chain", values: ["list"], changed: true },
        { name: "careful", values: ["guard"], changed: true },
      ],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["guard"]);
    expect(started.left).toEqual([
      { id: "phone", why: "only when show-chain is draw; the captain answered list" },
    ]);
    expect(h.tasks.policiesOf(h.tasks.get(byTitle(h, GUARD.title)?.id ?? ""))?.rigor.value).toBe(
      "reviewed",
    );

    const h2 = await plannerWithPlanCard({ parts: [GUARD, PHONE], required_actions: [] });
    h2.supervisor.cardActions.act(h2.plan.id, "build", "chrome", {
      answers: [{ name: "show-chain", values: ["list"], changed: true }],
    });
    await tick();
    const included = h2.supervisor.startPlan(h2.taskId, {
      changes: [{ id: "phone", include: true }],
    });
    if ("refused" in included) throw new Error(included.refused);
    expect(included.filed.map((entry) => entry.id)).toEqual(["guard", "phone"]);
    expect(
      h2.tasks.policiesOf(h2.tasks.get(byTitle(h2, GUARD.title)?.id ?? ""))?.rigor.value,
    ).not.toBe("reviewed");
  });

  // The captain's choice on the plan chain's review: a part needing approved work in another
  // project waits for that work's merge, then starts.
  it("holds a part needing approved work in another project until that work merges", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const site = h.repos.ensurePersonal(scratchDir("plan-site-"));
    await h.planCard({
      parts: [
        GUARD,
        {
          id: "site",
          title: "Link the sign-in from the site",
          kind: "implement",
          goal: "The site links it.",
          repo: site.name,
          needs: [{ on: "guard" }],
        },
      ],
      required_actions: [],
    });
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    const guard = h.tasks.get(byTitle(h, GUARD.title)?.id ?? "");
    const linked = h.tasks.get(byTitle(h, "Link the sign-in from the site")?.id ?? "");
    expect(linked).toMatchObject({ repoId: site.id, shape: { needs_merge: [guard?.key] } });
    expect(linked?.shape?.start_at_approval).toBeUndefined();
    expect(h.tasks.graph.waitingOn(linked?.id ?? "").map((row) => row.id)).toEqual([guard?.id]);
  });

  it.each([
    [
      "a cycle",
      [
        { ...GUARD, needs: [{ on: "sign-in" }] },
        { ...SIGN_IN, needs: [{ on: "guard" }] },
      ],
      "the needs form a cycle: guard -> sign-in -> guard",
    ],
    [
      "an unresolved need",
      [{ ...GUARD, needs: [{ on: "pi-release" }] }],
      "part guard needs pi-release, which is no part, step or task",
    ],
    [
      "an unknown project",
      [{ ...GUARD, repo: "lighthouse" }],
      "part guard names project lighthouse, which is not a project here",
    ],
    [
      "a part with no needs",
      [{ id: "guard", title: GUARD.title, goal: GUARD.goal }],
      "parts[0].needs is required (a list).",
    ],
  ])("refuses a plan card whose parts hold %s and keeps nothing", async (_what, parts, words) => {
    const h = await plannerWithPlanCard();
    const kept = h.tasks.get(h.taskId)?.delivery?.requiredActionOffer;
    await expect(h.planCard({ parts, required_actions: [GOOGLE_REQUEST] })).rejects.toThrow(words);
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer).toEqual(kept);
  });

  it("refuses a part that needs its own plan", async () => {
    const h = await plannerWithPlanCard();
    const key = h.tasks.get(h.taskId)?.key ?? "";
    await expect(
      h.planCard({ parts: [{ ...GUARD, needs: [{ on: key }] }], required_actions: [] }),
    ).rejects.toThrow(`part guard needs ${key}, which is this plan`);
  });

  // The captain's choice on the plan chain's review: "this should behave as if i clicked
  // \"approve and build\" on the original card where i pressed \"save\"".
  describe("a saved plan's build", () => {
    /** A plan saved with Save and defer, its saved build filed and the first mate's seat hooked. */
    async function saved(declared: Record<string, unknown>, cannot?: string) {
      const h = await plannerWithPlanCard(declared);
      h.supervisor.cardActions.act(h.plan.id, "defer");
      await tick();
      const build = h.supervisor.intake.plan({
        title: "Build the saved plan: Gemini sign-in",
        intent: intentOf("plan a Google sign-in for Gemini plans"),
        shape: { kind: "implement", basis: h.taskId },
      });
      h.supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) =>
          h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => cannot,
        retryConverse: vi.fn(),
      });
      h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
      const wakes = () => h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.facts);
      return { ...h, build, wakes };
    }
    const TWO_PARTS = { parts: [PRIVACY, GUARD], required_actions: [] };

    it("gives way to the parts the first mate's start_plan files on the captain's Start", async () => {
      const h = await saved(TWO_PARTS);
      const waiter = h.supervisor.intake.plan({
        title: "Announce the sign-in",
        intent: intentOf("announce it"),
        blockedBy: [h.build.id],
      });
      const release = h.supervisor.intake.plan({
        title: "Release the sign-in",
        intent: intentOf("release it once it merges"),
        blockedBy: [h.build.id],
        shape: { needs_merge: [h.build.key ?? h.build.id] },
      });
      expect(h.supervisor.hostOps.runTaskOp(h.build.id, "start-task")).toBeUndefined();
      await tick();
      const [row] = h.inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(row?.facts).toMatchObject({
        kind: "captain-start",
        task: { id: h.build.id },
        savedPlan: { id: h.taskId, key: h.tasks.get(h.taskId)?.key },
      });

      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      expect(started.replaced.map((task) => task.id)).toEqual([h.build.id]);
      const privacy = byTitle(h, PRIVACY.title);
      // Work another task carries on closes done through it.
      expect(h.tasks.get(h.build.id)).toMatchObject({ status: "done", closedReason: "superseded" });
      expect(h.tasks.graph.replacementOf(h.build.id)).toBe(h.tasks.get(privacy?.id ?? "")?.key);
      // Work that waited on the saved plan now waits on every part it filed.
      expect(blockersOf(h, waiter.title).toSorted()).toEqual([GUARD.title, PRIVACY.title]);
      // Work that waited for the saved build's merge waits for every part's merge.
      expect(h.tasks.get(release.id)?.shape?.needs_merge?.toSorted()).toEqual(
        [GUARD.title, PRIVACY.title]
          .map((title) => h.tasks.get(byTitle(h, title)?.id ?? "")?.key)
          .toSorted(),
      );
      // The first mate's turn ends with no start_now, and the dropped build does not start.
      expect(h.supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean")).toEqual([]);
      await tick();
      expect(h.tasks.get(h.build.id)?.status).toBe("done");
      expect(h.tasks.starts.startAttemptOf(h.build.id)).toBeUndefined();
    });

    it("treats a drag to Queued as its Start", async () => {
      const h = await saved(TWO_PARTS);
      expect(h.supervisor.hostOps.runTaskOp(h.build.id, "queue-task")).toBeUndefined();
      await tick();
      expect(h.wakes()).toEqual([
        expect.objectContaining({
          kind: "captain-start",
          move: "start",
          savedPlan: expect.anything(),
        }),
      ]);
      expect(h.tasks.get(h.build.id)).toMatchObject({ status: "open", startPolicy: "on-request" });
    });

    it("starts nothing whole while the first mate cannot answer, or when its turn files nothing", async () => {
      const h = await saved(TWO_PARTS, "your first mate is paused");
      h.supervisor.hostOps.runTaskOp(h.build.id, "start-task");
      await tick();
      expect(h.tasks.get(h.build.id)?.status).toBe("open");
      const [row] = h.inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(row?.facts).toMatchObject({ kind: "captain-start", savedPlan: expect.anything() });
      h.inbox.ack([row?.id ?? 0]);
      h.supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean");
      await tick();
      expect(h.tasks.get(h.build.id)?.status).toBe("open");
      expect(h.tasks.starts.startAttemptOf(h.build.id)).toBeUndefined();
      expect(h.wakes()).toEqual([
        expect.objectContaining({
          kind: "plan-unfiled",
          savedBuild: expect.objectContaining({ id: h.build.id }),
        }),
      ]);
    });

    it("keeps its Start on a plan of steps alone, whose steps do not build the plan", async () => {
      const h = await saved({ required_actions: [GOOGLE_REQUEST] });
      h.supervisor.hostOps.runTaskOp(h.build.id, "start-task");
      await tick();
      const [row] = h.inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(row?.facts).toMatchObject({ kind: "captain-start", task: { id: h.build.id } });
      expect(row?.facts).not.toHaveProperty("savedPlan");
      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      expect(started.replaced).toEqual([]);
      expect(started.standing.map((task) => task.id)).toEqual([h.build.id]);
      expect(h.supervisor.hostOps.pendingStarts.has(h.build.id)).toBe(true);
    });

    it("stays open and unstarted when the close rule holds it, and the answer lists it", async () => {
      const h = await saved(TWO_PARTS);
      h.supervisor.intake.plan({
        title: "Draft the sign-in copy",
        intent: intentOf("draft it"),
        parent: h.build.id,
      });
      const waiter = h.supervisor.intake.plan({
        title: "Announce the sign-in",
        intent: intentOf("announce it"),
        blockedBy: [h.build.id],
      });
      h.supervisor.hostOps.runTaskOp(h.build.id, "start-task");
      await tick();
      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      expect(started.replaced).toEqual([]);
      expect(started.standing.map((task) => task.id)).toEqual([h.build.id]);
      expect(h.tasks.get(h.build.id)?.status).toBe("open");
      // Its waits stay where they are, on the build.
      expect(blockersOf(h, waiter.title)).toEqual([h.build.title]);
      // Its Start ends: starting it whole would build the plan beside its parts.
      expect(h.supervisor.hostOps.pendingStarts.has(h.build.id)).toBe(false);
      const [row] = h.inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(h.supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean")).toEqual([]);
      await tick();
      expect(h.tasks.get(h.build.id)).toMatchObject({ status: "open", startedAt: null });
      expect(h.tasks.starts.startAttemptOf(h.build.id)).toBeUndefined();
    });

    it("is named in the Start's wake only while its plan's parts are unfiled", async () => {
      const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
      h.supervisor.cardActions.act(h.plan.id, "build");
      await tick();
      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      const later = h.supervisor.intake.plan({
        title: "Polish the sign-in",
        intent: intentOf("polish it"),
        shape: { kind: "implement", basis: h.taskId },
      });
      h.supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) =>
          h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => undefined,
        retryConverse: vi.fn(),
      });
      h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
      h.supervisor.hostOps.runTaskOp(later.id, "start-task");
      await tick();
      const [row] = h.inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(row?.facts).toMatchObject({ kind: "captain-start", task: { id: later.id } });
      expect(row?.facts).not.toHaveProperty("savedPlan");
    });
  });

  /**
   * A wait on a later plan (INF-7341's approved plan, part 2: "a part waiting
   * on a plan that declared parts stays unstarted when that plan is answered";
   * docs/task-graph.md, "A wait on a later plan"). The waiter is the Gemini
   * plan's announcement, which needs the sign-in built, not only planned.
   */
  describe("a wait on a later plan", () => {
    async function waitingOnPlan(declared: Record<string, unknown> = CHAIN) {
      const h = await plannerWithPlanCard(declared);
      const planTask = h.tasks.get(h.taskId);
      const waiter = h.supervisor.intake.plan({
        title: "Announce the Gemini sign-in",
        intent: intentOf("announce the sign-in once it is built"),
        blockedBy: [h.taskId],
        startPolicy: "when-ready",
        shape: { kind: "implement", needs_merge: [planTask?.key ?? h.taskId] },
      });
      h.supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) =>
          h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        retryConverse: vi.fn(),
      });
      const sweep = () => h.supervisor.watch.sweepGates(Date.now());
      const waits = () =>
        h.inbox
          .allFor(FIRSTMATE_RECIPIENT)
          .map((row) => renderWake(row))
          .filter((line) => line.includes(`${waiter.key} "${waiter.title}" stays unstarted`));
      return { ...h, planTask, waiter, sweep, waits };
    }

    it("holds the waiter when the plan is answered, then moves its wait to each part no other part needs", async () => {
      const h = await waitingOnPlan();
      h.supervisor.cardActions.act(h.plan.id, "build");
      await tick();
      await h.sweep();
      await h.sweep();
      expect(h.tasks.get(h.taskId)?.status).toBe("done");
      expect(h.tasks.get(h.waiter.id)).toMatchObject({ status: "open", startedAt: null });
      expect(h.tasks.graph.listReady().map((row) => row.id)).not.toContain(h.waiter.id);
      // Dated from the plan's answer, as a nothing-merged wait is from its close.
      expect(queryTasks(h.tasks, { key: h.waiter.key }).rows[0]?.waiting).toMatch(
        /^Waiting for the plan's parts to be filed · since /,
      );

      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      // The sign-in needs the guard, so the guard reaches the waiter through the sign-in.
      const parts = [PRIVACY, SIGN_IN].map((part) => h.tasks.get(byTitle(h, part.title)?.id ?? ""));
      expect(
        started.carried.map(({ waiter, to }) => [waiter.id, to.map((part) => part.id)]),
      ).toEqual([[h.waiter.id, parts.map((part) => part?.id)]]);
      expect(blockersOf(h, h.waiter.title).toSorted()).toEqual(
        [PRIVACY.title, SIGN_IN.title].toSorted(),
      );
      // Its need for the plan merged becomes a need for each of those parts merged.
      expect(h.tasks.get(h.waiter.id)?.shape?.needs_merge?.toSorted()).toEqual(
        parts.map((part) => part?.key).toSorted(),
      );
      expect(h.tasks.timeline(h.waiter.id)).toContainEqual(
        expect.objectContaining({
          kind: "unlinked",
          data: expect.objectContaining({ fromId: h.taskId }),
        }),
      );
      await h.sweep();
      expect(h.tasks.get(h.waiter.id)?.startedAt).toBeNull();
      expect(h.waits()).toEqual([]);
    });

    it("tells the first mate once when the plan files nothing, and its start_now still starts the waiter", async () => {
      const h = await waitingOnPlan();
      h.supervisor.cardActions.act(h.plan.id, "abandon");
      await tick();
      // The first mate's turn on the plan's close comes first: that turn may file the parts.
      await h.sweep();
      expect(h.waits()).toEqual([]);
      h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
      await h.sweep();
      await h.sweep();
      expect(h.waits()).toHaveLength(1);
      expect(h.waits()[0]).toContain(
        `it waits on plan ${h.planTask?.key} "${h.planTask?.title}", whose declared parts (${PRIVACY.title}, ${GUARD.title}, ${SIGN_IN.title}) were never filed.`,
      );
      expect(h.tasks.get(h.waiter.id)).toMatchObject({ status: "open", startedAt: null });

      await h.supervisor.starts.startQueuedNow(h.waiter.id);
      await tick();
      expect(h.tasks.get(h.waiter.id)?.startedAt).not.toBeNull();
    });

    it("tells the first mate once when the approval drops every part", async () => {
      const h = await waitingOnPlan({ parts: [GUARD], required_actions: [] });
      h.supervisor.cardActions.act(h.plan.id, "build");
      await tick();
      const started = h.supervisor.startPlan(h.taskId, { changes: [{ id: "guard", drop: true }] });
      if ("refused" in started) throw new Error(started.refused);
      expect(started.carried).toEqual([]);
      h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
      await h.sweep();
      await h.sweep();
      expect(h.tasks.get(h.waiter.id)).toMatchObject({ status: "open", startedAt: null });
      expect(h.waits()).toEqual([
        expect.stringContaining("whose approval filed none of its declared parts"),
      ]);
    });

    it("moves a wait linked after the parts were filed before the ready query reads it", async () => {
      const h = await waitingOnPlan({ parts: [GUARD], required_actions: [] });
      h.supervisor.cardActions.act(h.plan.id, "build");
      await tick();
      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      const late = h.supervisor.intake.plan({
        title: "Write the sign-in help page",
        intent: intentOf("document the sign-in"),
        blockedBy: [h.taskId],
        startPolicy: "when-ready",
      });
      await h.sweep();
      expect(blockersOf(h, late.title)).toEqual([GUARD.title]);
      expect(h.tasks.get(late.id)?.startedAt).toBeNull();
    });

    it("keeps the wait on the plan when its only part needs the waiter, and tells the first mate once", async () => {
      const h = await waitingOnPlan({ parts: [GUARD], required_actions: [] });
      await h.planCard({
        parts: [{ ...GUARD, needs: [{ on: h.waiter.key ?? h.waiter.id }] }],
        required_actions: [],
      });
      h.supervisor.cardActions.act(h.plan.id, "build");
      await tick();
      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      expect(started.carried).toEqual([]);
      expect(blockersOf(h, h.waiter.title)).toEqual([h.planTask?.title]);
      h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
      await h.sweep();
      await h.sweep();
      const guard = h.tasks.get(byTitle(h, GUARD.title)?.id ?? "");
      expect(h.waits()).toEqual([
        expect.stringContaining(
          `whose filed parts (${guard?.key}) cannot take its wait without closing a cycle`,
        ),
      ]);
      expect(h.tasks.get(h.waiter.id)?.startedAt).toBeNull();
    });

    it("leaves a wait on a plan that declared no parts as it was, so the waiter starts at its answer", async () => {
      const h = await waitingOnPlan({ required_actions: [GOOGLE_REQUEST] });
      h.supervisor.cardActions.act(h.plan.id, "build");
      await tick();
      h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
      await h.sweep();
      expect(h.tasks.get(h.waiter.id)?.startedAt).not.toBeNull();
      expect(h.waits()).toEqual([]);
    });
  });

  // The approved plan: a missed call after a default-choice approval wakes the first mate once.
  it("wakes the first mate once when a default-choice approval files nothing", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    const reminders = () => h.ops.filter((line) => line.includes("were never filed"));
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    // While the first mate has not finished a turn on the plan's close, that turn files it.
    await h.supervisor.watch.sweepGates(Date.now());
    expect(reminders()).toEqual([]);
    h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
    await h.supervisor.watch.sweepGates(Date.now());
    await h.supervisor.watch.sweepGates(Date.now());
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0]).toContain(
      `parts (${PRIVACY.title}, ${GUARD.title}, ${SIGN_IN.title}) and steps for the captain (${GOOGLE_REQUEST.title}) were never filed`,
    );
    // The reminder files nothing; the first mate's call still does.
    expect(byTitle(h, GUARD.title)).toBeUndefined();
    const started = h.supervisor.startPlan(h.taskId);
    expect("filed" in started && started.filed).toHaveLength(4);
  });

  it("does not wake the first mate after another choice or words sent with the approval", async () => {
    const reminded = async (action: string, answers: unknown[]) => {
      const h = await plannerWithPlanCard(CHAIN);
      h.supervisor.cardActions.act(h.plan.id, action, "chrome", { answers });
      await tick();
      h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
      await h.supervisor.watch.sweepGates(Date.now());
      return h.ops.filter((line) => line.includes("were never filed"));
    };
    expect(await reminded("defer", [])).toEqual([]);
    expect(
      await reminded("build", [
        { name: "anything_else", values: ["drop the guard"], changed: true },
      ]),
    ).toEqual([]);
  });

  it("does not send the unfiled reminder for a note-only approval (INF-8032)", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    const excerpt =
      "Part 1 adds the guard. Part 2 is your request to Google. Part 3 adds the sign-in once Google answers.";
    const marked = cardNavigationParts(h.plan.body ?? "").find((part) =>
      h.plan.body?.slice(part.start).startsWith(`<p>${excerpt}`),
    );
    if (!marked) throw new Error("missing text for the Gemini sign-in plan");
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [],
      notes: [
        {
          start: marked.start,
          key: marked.key,
          kind: "paragraph",
          line: 1,
          excerpt,
          comment: "Drop the guard.",
        },
      ],
    });
    await tick();
    expect(
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .map((row) => renderWake(row))
        .join("\n"),
    ).toContain('the captain wrote: "Drop the guard."');
    h.inbox.ack(h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.ops.filter((line) => line.includes("were never filed"))).toEqual([]);
  });
});

/**
 * INF-7341's plan, part 4, which the captain chose to build now ("Build it now,
 * as a fourth part"): a part can wait for an outside event, such as another
 * project's release, and start_plan records that wait so the part starts when
 * the event comes. Automation is the real Scheduler over a migrated store, with
 * the app's own task events as the outside event a part waits for.
 */
describe("a part that waits for an outside event", () => {
  /** A plan whose card declares `parts`, with Automation bound as at home and the outside work it waits for. */
  async function withAutomation(
    parts: Record<string, unknown>[],
    steps: Record<string, unknown>[] = [],
  ) {
    let scheduler: Scheduler | undefined;
    let store: ScheduleStore | undefined;
    let outside: { id: string; key: string } | undefined;
    const waitingFor = (declared: Record<string, unknown>) =>
      declared.waits_for === "outside"
        ? {
            ...declared,
            waits_for: {
              integration: TASK_EVENTS_ID,
              event: TASK_CLOSED_EVENT,
              filter: { task: outside?.key },
              why: "the runtime library's release",
            },
          }
        : declared;
    const declare = () => ({
      ...(parts.length ? { parts: parts.map(waitingFor) } : {}),
      required_actions: steps.map(waitingFor),
    });
    const h = await plannerWithPlanCard({}, (harness) => {
      const seeded = seedTask(harness.tasks, {
        id: "library-release",
        title: "Ship the runtime library release",
        status: "running",
      });
      outside = { id: seeded.id, key: seeded.key || seeded.id };
      store = new ScheduleStore(freshDatabase());
      scheduler = new Scheduler({
        store,
        notify: vi.fn(),
        broadcastEvent: () => {},
        now: () => Date.now(),
        events: withTaskEvents(harness.tasks),
        endHold: (taskId, ruleId, events) =>
          harness.supervisor.holdRules.ran(taskId, ruleId, events),
        removed: (rule) => harness.supervisor.holdRules.ruleGone(rule),
      });
      harness.supervisor.holdRules.bindRules(scheduler);
      lookOnClose(harness.tasks, scheduler);
      return declare();
    });
    if (!scheduler || !store || !outside) throw new Error("Automation is not bound");
    const rules = scheduler;
    const saved = store;
    const release = outside;
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const part = (title: string) => {
      const row = h.tasks.list().find((entry) => entry.title === title);
      if (!row) throw new Error(`${title} was not filed`);
      return h.tasks.get(row.id) ?? row;
    };
    const waiting = (taskId: string) =>
      rules.rules().filter((rule) => rule.task === taskId && rule.state !== "completed");
    const ship = async () => {
      h.tasks.close(release.id, { status: "done", reason: "finished", actor: "host" });
      await rules.settled();
      await tick();
    };
    /** The first mate's wakes saying nothing watches for a part's event any more. */
    const unwatchedWakes = () =>
      h.ops.filter((op) => op.includes("is gone, so nothing will start it"));
    /** The event each of the plan's waiting parts watches for, as declared. */
    const watched = {
      integration: TASK_EVENTS_ID,
      event: TASK_CLOSED_EVENT,
      filter: { task: release.key },
    };
    return {
      ...h,
      scheduler: rules,
      store: saved,
      release,
      watched,
      part,
      waiting,
      ship,
      unwatchedWakes,
    };
  }

  const GUARD_PART = {
    id: "guard",
    title: "Add the sign-in guard",
    kind: "implement",
    goal: "Guard it.",
    needs: [],
  };
  const SIGN_IN_PART = {
    id: "sign-in",
    title: "Add the provider sign-in",
    kind: "implement",
    goal: "Offer the sign-in once the library ships it.",
    needs: [{ on: "guard", moment: "merged", why: "a release that holds the guard" }],
    waits_for: "outside",
  };
  const DOCS_PART = {
    id: "docs",
    title: "Document the provider sign-in",
    kind: "implement",
    goal: "Say how to sign in.",
    needs: [],
    waits_for: "outside",
  };

  it("is filed unstarted, and starts once the event comes and its needs are met, never before", async () => {
    const h = await withAutomation([GUARD_PART, SIGN_IN_PART, DOCS_PART]);
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    await tick();
    expect(started.watched.map((entry) => [entry.id, entry.ok])).toEqual([
      ["sign-in", true],
      ["docs", true],
    ]);
    const docs = h.part(DOCS_PART.title);
    const [rule] = h.waiting(docs.id);
    // One rule, tied to the part, turned on without the captain: it runs once.
    expect(rule).toMatchObject({ state: "enabled", task: docs.id, spec: { kind: "event" } });
    expect(docs.gate).toEqual({
      kind: "at-time",
      reason: "the runtime library's release",
      ref: rule?.id,
    });
    expect(h.part(GUARD_PART.title).startedAt).not.toBeNull();
    expect(docs.startedAt).toBeNull();
    expect(queueWaitOf(docs, [], [])?.line).toMatch(
      /^Waiting for the runtime library's release · since /,
    );
    expect(h.part(SIGN_IN_PART.title).intent?.constraints).toContainEqual(
      expect.objectContaining({
        text: expect.stringContaining("the outside event: the runtime library's release"),
      }),
    );

    await h.supervisor.watch.sweepGates(Date.now());
    await tick();
    expect(h.part(DOCS_PART.title).startedAt).toBeNull();

    await h.ship();
    // The event lifted both waits; the docs part needs nothing else, and the sign-in still needs the guard merged.
    expect(h.part(DOCS_PART.title).gate).toBeNull();
    expect(h.part(DOCS_PART.title).startedAt).not.toBeNull();
    expect(h.part(SIGN_IN_PART.title).gate).toBeNull();
    expect(h.part(SIGN_IN_PART.title).startedAt).toBeNull();
    expect(h.waiting(docs.id)).toEqual([]);
  });

  // The plan card's strip names a part's outside event, so a part waiting only for it no longer
  // reads "Starts when you approve this plan" (the gap INF-7360's builder found); the test above
  // shows the parts start at exactly these moments.
  it("is named on the plan card's strip among the part's waits, never as a start at approval", async () => {
    const h = await withAutomation([GUARD_PART, SIGN_IN_PART, DOCS_PART]);
    expect(lines(strip(h.plan.body)).slice(1)).toEqual([
      "Starts when you approve this plan",
      "Starts after all of these:",
      "part 1 merges, for a release that holds the guard",
      "the runtime library's release arrives",
      "Starts after the runtime library's release arrives",
    ]);
    // The same facts in another language, as the Mac and the phone word them.
    expect(lines(inLanguage("de", () => wordSaidMarks(strip(h.plan.body)))).slice(4)).toEqual([
      "the runtime library's release da ist",
      "Startet, sobald the runtime library's release da ist",
    ]);
  });

  it("refuses a plan card whose part waits for an event Automation cannot watch", async () => {
    const h = await withAutomation([GUARD_PART]);
    await expect(
      h.planCard({
        parts: [
          {
            ...DOCS_PART,
            waits_for: { integration: "nowhere", event: "anything", why: "something" },
          },
        ],
        required_actions: [],
      }),
    ).rejects.toThrow("part docs waits for anything from nowhere, which cannot be watched");
  });

  it("files a part without its event when the approval's words clear it, and a dropped part's event goes with it", async () => {
    const h = await withAutomation([GUARD_PART, SIGN_IN_PART, DOCS_PART]);
    const started = h.supervisor.startPlan(h.taskId, {
      changes: [
        { id: "docs", waits_for: null },
        { id: "sign-in", drop: true },
      ],
    });
    if ("refused" in started) throw new Error(started.refused);
    await tick();
    expect(started.left).toEqual([
      {
        id: "sign-in",
        why: "dropped by the approval's words; its wait for the runtime library's release is not handed on",
      },
    ]);
    const docs = h.part(DOCS_PART.title);
    expect(docs.gate).toBeNull();
    expect(h.waiting(docs.id)).toEqual([]);
    expect(docs.startedAt).not.toBeNull();
  });

  it("lifts on the first mate's hold null, taking its rule away", async () => {
    const h = await withAutomation([DOCS_PART]);
    h.supervisor.startPlan(h.taskId);
    const docs = h.part(DOCS_PART.title);
    expect(h.waiting(docs.id)).toHaveLength(1);
    const lifted = await h.supervisor.holdRules.hold(docs.id, null);
    expect(lifted).toEqual({
      ok: true,
      text: `Lifted ${docs.key}'s wait for the runtime library's release; it starts once its other waits clear.`,
    });
    expect(h.part(DOCS_PART.title).gate).toBeNull();
    expect(h.waiting(docs.id)).toEqual([]);
    expect(h.unwatchedWakes()).toEqual([]);
  });

  // The captain's choice on the review of this part: when a waiting part's rule is deleted,
  // "Tell the first mate, who restores the rule or asks you".
  it("tells the first mate once when its rule is deleted, and watches again on hold with on_event", async () => {
    const h = await withAutomation([DOCS_PART]);
    h.supervisor.startPlan(h.taskId);
    const docs = h.part(DOCS_PART.title);
    const [rule] = h.waiting(docs.id);
    if (!rule) throw new Error("no rule watches for the part's event");
    h.scheduler.cancel(rule.id);
    // Its words are pinned with the other start wakes' (wakes.words.firstmate.starts.test.ts).
    expect(h.unwatchedWakes()).toHaveLength(1);
    expect(h.unwatchedWakes()[0]).toContain(`unstarted part ${docs.id} ${docs.key}`);
    expect(h.unwatchedWakes()[0]).toContain(
      `watching for ${TASK_CLOSED_EVENT} from ${TASK_EVENTS_ID} (task ${h.release.key}) is gone`,
    );
    expect(h.part(DOCS_PART.title).startedAt).toBeNull();

    const watched = await h.supervisor.holdRules.hold(docs.id, {
      until: Date.now() + 3_600_000,
      reason: "the runtime library's 1.8.0 release",
      onEvent: h.watched,
    });
    expect(watched.ok).toBe(true);
    const [again] = h.waiting(docs.id);
    // The restored watch names what the part now waits for, which its row reads after Waiting for.
    expect(h.part(DOCS_PART.title).gate).toEqual({
      kind: "at-time",
      reason: "the runtime library's 1.8.0 release",
      ref: again?.id,
    });
    expect(h.unwatchedWakes()).toHaveLength(1);
    await h.ship();
    expect(h.part(DOCS_PART.title).startedAt).not.toBeNull();
  });

  it("tells the first mate at the next start when an older build took its rule away", async () => {
    const h = await withAutomation([DOCS_PART]);
    h.supervisor.startPlan(h.taskId);
    const docs = h.part(DOCS_PART.title);
    const [rule] = h.waiting(docs.id);
    if (!rule) throw new Error("no rule watches for the part's event");
    // An older build's letGo cancels a rule tied to an unstarted task, which it never kept.
    h.store.delete(rule.id);
    // The next launch, in the app's order: Automation binds, then the first mate attaches its wakes.
    const next = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      vi.fn(async () => fakeCrewmate()),
      { tasks: h.tasks, repos: h.repos },
    );
    const scheduler = new Scheduler({
      store: h.store,
      notify: vi.fn(),
      broadcastEvent: () => {},
      now: () => Date.now(),
      events: withTaskEvents(h.tasks),
      removed: (gone) => next.holdRules.ruleGone(gone),
    });
    next.holdRules.bindRules(scheduler);
    const wakes: WakeFacts[] = [];
    next.setFirstmateHooks({
      notifyOp: (wake) => {
        if (typeof wake !== "string") wakes.push(wake.facts);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    await tick();
    expect(wakes.filter((facts) => facts.kind === "event-watch-gone")).toEqual([
      {
        kind: "event-watch-gone",
        task: { id: docs.id, key: docs.key, title: DOCS_PART.title },
        waitsFor: "the runtime library's release",
        watched: h.watched,
      },
    ]);
  });

  it("takes its rule away when the part is dropped before the event comes", async () => {
    const h = await withAutomation([DOCS_PART]);
    h.supervisor.startPlan(h.taskId);
    const docs = h.part(DOCS_PART.title);
    h.supervisor.intake.dropTask(docs.id, { reason: "the captain dropped it" });
    expect(h.waiting(docs.id)).toEqual([]);
    expect(h.unwatchedWakes()).toEqual([]);
  });
  // INF-11057 finding 2, which the captain started: a step for the captain reuses the task's
  // own waits - "it should reuse the task primitive, then everything would have worked".
  describe("on a step for the captain", () => {
    const stepCard = (h: Awaited<ReturnType<typeof withAutomation>>, id: string) =>
      h.cardStore.listOpen().find((shown) => shown.taskId === id);
    const RELEASE_STEP = { ...GOOGLE_REQUEST, waits_for: "outside" };

    it("holds a plan step's card until the event comes, then shows it and starts nothing", async () => {
      const h = await withAutomation([], [RELEASE_STEP]);
      const started = h.supervisor.startPlan(h.taskId);
      if ("refused" in started) throw new Error(started.refused);
      await tick();
      const [step] = stepsOf(started);
      if (!step) throw new Error("the plan's step filed no task");
      expect(started.watched).toEqual([
        { id: GOOGLE_REQUEST.id, ok: true, text: expect.any(String) },
      ]);
      const [rule] = h.waiting(step.id);
      expect(h.tasks.get(step.id)?.gate).toEqual({
        kind: "at-time",
        reason: "the runtime library's release",
        ref: rule?.id,
      });
      h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
      await h.supervisor.watch.sweepGates(Date.now());
      expect(stepCard(h, step.id)).toBeUndefined();

      await h.ship();
      await h.supervisor.watch.sweepGates(Date.now());
      const cardId = h.tasks.get(step.id)?.delivery?.captainAction?.cardId;
      expect(h.tasks.get(step.id)?.gate).toEqual({ kind: "captain", ref: cardId });
      expect(stepCard(h, step.id)?.title).toBe(GOOGLE_REQUEST.title);
      expect(h.tasks.get(step.id)).toMatchObject({ status: "open", startedAt: null });
      expect(h.waiting(step.id)).toEqual([]);
    });

    // The plan card the captain approves shows when the step's card comes, as a part's row shows its start.
    it("is named on the plan card's strip among the step's waits", async () => {
      const h = await withAutomation([GUARD_PART], [RELEASE_STEP]);
      const shown = lines(strip(h.plan.body));
      expect(shown).toContain("Asks you after the runtime library's release arrives");
      expect(shown).not.toContain("Asks you when you approve this plan");
    });

    it("is named on a plan card of steps alone, which draws no chart", async () => {
      const h = await withAutomation([], [RELEASE_STEP]);
      expect(strip(h.plan.body)).toBe("");
      expect(lines(h.plan.body)).toContain("Asks you after the runtime library's release arrives");
    });

    it("holds a filed step's card on update_task hold with on_event, and refuses a timed hold", async () => {
      const h = await withAutomation([], [GOOGLE_REQUEST]);
      const [step] = stepsOf(h.supervisor.startPlan(h.taskId));
      if (!step) throw new Error("the plan's step filed no task");
      h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
      await h.supervisor.watch.sweepGates(Date.now());
      expect(stepCard(h, step.id)?.title).toBe(GOOGLE_REQUEST.title);

      const timed = await h.supervisor.holdRules.hold(step.id, {
        until: Date.now() + 86_400_000,
        reason: "the runtime library's release",
      });
      expect(timed).toEqual({
        ok: false,
        text: `${step.key} is a step for the captain, which no time holds: its card waits for an outside event with hold.on_event, or for a tag with side_effect and moment tag.`,
      });

      const held = await h.supervisor.holdRules.hold(step.id, {
        until: Date.now() + 86_400_000,
        reason: "the runtime library's release",
        onEvent: h.watched,
      });
      expect(held.ok).toBe(true);
      await h.supervisor.watch.sweepGates(Date.now());
      expect(stepCard(h, step.id)).toBeUndefined();
      expect(h.tasks.get(step.id)?.delivery?.captainAction?.state).toBe("blocked");

      await h.ship();
      await h.supervisor.watch.sweepGates(Date.now());
      expect(stepCard(h, step.id)?.title).toBe(GOOGLE_REQUEST.title);
      expect(h.tasks.get(step.id)).toMatchObject({ status: "open", startedAt: null });
    });

    it("lifts a step's event wait on hold null back to its own card's wait", async () => {
      const h = await withAutomation([], [RELEASE_STEP]);
      const [step] = stepsOf(h.supervisor.startPlan(h.taskId));
      if (!step) throw new Error("the plan's step filed no task");
      expect(await h.supervisor.holdRules.hold(step.id, null)).toEqual({
        ok: true,
        text: `Lifted ${step.key}'s wait for the runtime library's release; its card shows once its other waits clear.`,
      });
      const cardId = h.tasks.get(step.id)?.delivery?.captainAction?.cardId;
      expect(h.tasks.get(step.id)?.gate).toEqual({ kind: "captain", ref: cardId });
      expect(h.waiting(step.id)).toEqual([]);
      h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
      await h.supervisor.watch.sweepGates(Date.now());
      expect(stepCard(h, step.id)?.title).toBe(GOOGLE_REQUEST.title);
    });

    it("refuses a plan card whose step waits for an event Automation cannot watch", async () => {
      const h = await withAutomation([GUARD_PART]);
      await expect(
        h.planCard({
          parts: [GUARD_PART],
          required_actions: [
            {
              ...GOOGLE_REQUEST,
              waits_for: { integration: "nowhere", event: "anything", why: "something" },
            },
          ],
        }),
      ).rejects.toThrow(
        "step google-request waits for anything from nowhere, which cannot be watched",
      );
    });

    it("tells the first mate its step's card waits on a gone watch, naming the card", async () => {
      const h = await withAutomation([], [RELEASE_STEP]);
      const [step] = stepsOf(h.supervisor.startPlan(h.taskId));
      if (!step) throw new Error("the plan's step filed no task");
      const [rule] = h.waiting(step.id);
      if (!rule) throw new Error("no rule watches for the step's event");
      h.scheduler.cancel(rule.id);
      const gone = h.ops.filter((op) => op.includes("is gone, so nothing will show it"));
      expect(gone).toHaveLength(1);
      expect(gone[0]).toContain(`step for the captain ${step.id} ${step.key}`);
    });
  });
});

describe("parts on a card that is not a plan's", () => {
  it("are refused on a task that ships a change", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    await h.supervisor.intake.commission({
      title: "Add the sign-in guard",
      intent: intentOf("add the sign-in guard"),
    });
    await tick();
    const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
    await expect(
      emitCard.run({
        title: "Which guard",
        body: "<p>Which guard should it be?</p>",
        actions: [
          { id: "strict", label: "Strict", default: true },
          { id: "loose", label: "Loose" },
        ],
        parts: [
          { id: "guard", title: "Add the guard", kind: "implement", goal: "Guard it.", needs: [] },
        ],
      } as never),
    ).rejects.toThrow("parts are for an answer task's plan card");
  });
});
