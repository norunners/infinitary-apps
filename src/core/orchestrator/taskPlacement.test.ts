/**
 * Where a task runs, as the crew's placement reads and says it (docs/helper.md,
 * "Runs on" and "A task's own Runs on"; `TaskPlacement`). These cases pin the
 * behaviour no other test reaches: the wait for a computer on an older
 * version, the wait of a task with no project for a computer too old to take
 * one, a lost start's reconciliation, whether a placed task's turn is
 * running, and the refusals and Details words of a task's own Runs on. Each
 * drives a public door of the supervisor or its placement and reads the
 * record, the feed and the words.
 */

import { HERE } from "@shared/deviceNames";
import { deviceForgeGateRef, deviceForgeWaitLine, updateWaitLine } from "@shared/deviceSetup";
import {
  noNewWorkDayLine,
  noNewWorkStartRefusal,
  noNewWorkWaitLine,
} from "@shared/deviceUpdateNudge";
import type { FmEvent } from "@shared/events";
import { forgeSignInCardId } from "@shared/forges";
import { AUTOMATIC_COMPUTER, AUTOMATIC_WORD, UNCOMPARED_WAIT } from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { signInPlace } from "@shared/signIns";
import { RUNS_ON_SOURCE_WORDS } from "@shared/taskPolicies";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import { crewmateComputersNote } from "../pi/piResources";
import type { CrewMachines } from "../placed/crewMachines";
import { LOCAL_MACHINE_ID } from "../session/session";
import { seedTask } from "../tasks/seedTask";
import { UNCONFIRMED_START_RETURNED } from "../tasks/taskStarts";
import { seedProject } from "../workspace/seedProject";
import { QUIT_SETTLE_MS } from "./crewRuntime";
import { PLACED_WAIT_DAY_MS } from "./taskPlacement";

fakeCrewTimersEachTest();

const MINI = "mini";
const MINI_NAME = "Mac mini";

/** One computer that runs work, as the crew reads it; `reach.now` says whether it is in reach. */
function oneComputer(options: { takesRepoless?: boolean } = {}) {
  const reach = { now: false };
  const machines = {
    computers: () => [MINI],
    ready: () => reach.now,
    nameOf: () => MINI_NAME,
    placeOf: () => signInPlace({ name: MINI_NAME, onThisMac: false }),
    signInWait: () => undefined,
    signInsOf: async () => undefined,
    takesRepoless: () => options.takesRepoless ?? true,
    served: async () => undefined,
    accountOf: () => undefined,
    cutOffOf: () => undefined,
  } as unknown as CrewMachines;
  return { machines, reach };
}

function feed(events: FmEvent[]): string[] {
  return events.flatMap((event) => (event.type === "firstmate_note" ? [event.text] : []));
}

describe("where a task runs", () => {
  it("says once that a task waits for a computer on an older version, brings back its Update card, and says so again after a day", async () => {
    let at = 1_000_000;
    const recallUpdateCard = vi.fn();
    const { machines } = oneComputer();
    const { supervisor, tasks, events } = setup(fakeCrewmate(), {
      machines,
      now: () => at,
      takesNoWorkUntilUpdated: (device) => device === MINI,
      recallUpdateCard,
    });
    seedTask(tasks, {
      id: "t-older",
      title: "Footer",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    await supervisor.starts.dispatchQueuedTask("t-older");
    await supervisor.starts.dispatchQueuedTask("t-older");
    expect(tasks.get("t-older")).toMatchObject({ status: "open", deviceId: MINI });
    expect(feed(events)).toEqual([noNewWorkWaitLine('"Footer"', MINI_NAME)]);
    expect(recallUpdateCard.mock.calls).toEqual([[MINI]]);
    const record = tasks.get("t-older");
    expect(record && supervisor.placement.taskPlace(record)).toEqual({
      name: MINI_NAME,
      where: `on ${MINI_NAME}`,
      said: { name: MINI_NAME, where: { m: "placeOn", a: { computer: MINI_NAME } } },
      reach: "out-of-reach",
      noNewWork: true,
    });

    at += PLACED_WAIT_DAY_MS;
    await supervisor.starts.dispatchQueuedTask("t-older");
    await supervisor.starts.dispatchQueuedTask("t-older");
    expect(feed(events).slice(1)).toEqual([
      noNewWorkDayLine(MINI_NAME, '"Footer"'),
      `To run it here instead, ask your first mate to run "Footer" on ${HERE.this}.`,
    ]);
    expect(recallUpdateCard).toHaveBeenCalledTimes(1);
  });

  // INF-5442 behavior 3: this Mac already knew its work computer had to be
  // updated before it could take a turn, and a new task still started there,
  // made its working copy and then waited. A computer in reach that takes no
  // new work until it is updated holds the task before it starts.
  it("holds a task for a computer in reach that takes no new work until it is updated, before it starts there", async () => {
    const recallUpdateCard = vi.fn();
    const { machines, reach } = oneComputer();
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, events } = setup(crewmate, {
      machines,
      takesNoWorkUntilUpdated: (device) => device === MINI,
      recallUpdateCard,
    });
    seedTask(tasks, {
      id: "t-behind",
      title: "Header",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    const claimed = vi.spyOn(tasks.starts, "claimForDispatch");
    await supervisor.starts.dispatchQueuedTask("t-behind");
    await supervisor.starts.dispatchQueuedTask("t-behind");
    await tick();
    // It never claims its start there, so no working copy is made there.
    expect(claimed).not.toHaveBeenCalled();
    expect(tasks.get("t-behind")).toMatchObject({ status: "open", deviceId: MINI });
    expect(crewmate.promptCalls).toHaveLength(0);
    expect(feed(events)).toEqual([noNewWorkWaitLine('"Header"', MINI_NAME)]);
    expect(recallUpdateCard.mock.calls).toEqual([[MINI]]);
    const record = tasks.get("t-behind");
    expect(record && supervisor.placement.taskPlace(record)).toMatchObject({ noNewWork: true });
  });

  // Intent: INF-6917's goal - where a task runs reads in the reader's language
  // on the Tasks row, the Now panel, the crew summary and the phone's Tasks.
  // The core sends the place's facts beside its English, so each reader words
  // another user of this Mac, not only a computer's own name.
  it("sends where a task runs as facts beside its English, for another user of this Mac as for another computer", () => {
    const machines = {
      ...oneComputer().machines,
      placeOf: () => signInPlace({ name: "Mac Studio", user: "builder", onThisMac: true }),
    } as unknown as CrewMachines;
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-there",
      title: "Footer",
      status: "queued",
      repoId: null,
      deviceId: MINI,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    const record = tasks.get("t-there");
    expect(record && supervisor.placement.taskPlace(record)).toMatchObject({
      name: "Running as Builder",
      where: "as Builder",
      said: {
        name: { m: "placeRunningAs", a: { user: "Builder" } },
        where: { m: "placeAs", a: { user: "Builder" } },
      },
    });
  });

  // The captain's Start of a backlog task held there is a wait, never a failed start.
  it("keeps the captain's Start of a backlog task for a computer in reach that takes no new work as a wait, never a failed start", async () => {
    const { machines, reach } = oneComputer();
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate, {
      machines,
      takesNoWorkUntilUpdated: (device) => device === MINI,
    });
    seedTask(tasks, {
      id: "t-asked",
      title: "Header",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
      startPolicy: "on-request",
    });

    const said = await supervisor.starts.startQueuedNow("t-asked", {
      audience: "captain",
      direct: true,
    });
    const key = tasks.get("t-asked")?.key;
    expect(said).toBe(noNewWorkStartRefusal(`${key} "Header"`, MINI_NAME, HERE.this));
    expect(crewmate.promptCalls).toHaveLength(0);
    // Not returned to Backlog with Could not start: it waits there for the update.
    expect(tasks.get("t-asked")?.startNotice).toBeFalsy();
    expect(tasks.starts.startAttemptOf("t-asked")).toBeUndefined();
    expect(tasks.get("t-asked")).toMatchObject({ status: "open", deviceId: MINI });
  });

  it("holds a task with no project for a computer too old to take one, and says so once", async () => {
    const { machines, reach } = oneComputer({ takesRepoless: false });
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, events } = setup(crewmate, { machines });
    seedTask(tasks, {
      id: "t-repoless",
      title: "Notes",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    await supervisor.starts.dispatchQueuedTask("t-repoless");
    await supervisor.starts.dispatchQueuedTask("t-repoless");
    expect(tasks.get("t-repoless")).toMatchObject({ status: "open", deviceId: MINI });
    expect(feed(events)).toEqual([updateWaitLine(MINI_NAME, '"Notes"')]);
    expect(crewmate.promptCalls).toHaveLength(0);
  });

  it("settles each lost start once contact is back: a recorded session started, none returns it to the queue, and one on a computer still out of reach keeps waiting", async () => {
    const { machines, reach } = oneComputer();
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    /** A start accepted, claimed, then cut off before its session was confirmed. */
    const lost = (id: string, device?: string) => {
      seedTask(tasks, {
        id,
        title: id,
        status: "queued",
        repoId: null,
        ...(device ? { deviceId: device } : {}),
      });
      expect(tasks.starts.beginStartAttempt(id)).toBe(true);
      expect(tasks.starts.claimForDispatch(id)).toBe(true);
      tasks.starts.markStartChecking(id);
    };
    lost("t-here");
    lost("t-recorded");
    tasks.turns.setSessionFile("t-recorded", "session-1");
    lost("t-away", MINI);

    supervisor.reconcileCutOffs();
    // None recorded here: back to open work, with no failure, and Start is offered again.
    expect(tasks.get("t-here")).toMatchObject({ status: "open", startNotice: null });
    expect(tasks.starts.startAttemptOf("t-here")).toBeUndefined();
    expect(tasks.timeline("t-here").map((event) => event.text)).toContain(
      UNCONFIRMED_START_RETURNED,
    );
    expect(tasks.starts.startAttemptOf("t-recorded")).toBeUndefined();
    expect(tasks.get("t-recorded")?.status).toBe("active");
    expect(tasks.starts.startAttemptOf("t-away")?.phase).toBe("checking");
    expect(tasks.get("t-away")?.status).toBe("active");

    // That computer is back with no session recorded: it did not start.
    reach.now = true;
    supervisor.reconcileCutOffs();
    expect(tasks.starts.startAttemptOf("t-away")).toBeUndefined();
    expect(tasks.get("t-away")?.status).toBe("open");
  });

  it("calls a placed task's turn running only while it streams and its computer is in reach", async () => {
    const { machines, reach } = oneComputer();
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate, { machines });
    const { taskId } = await supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("Fix the meter's unit."),
    });
    await tick();
    const running = () => {
      const record = tasks.get(taskId);
      return record ? supervisor.placement.placementRunning(record) : undefined;
    };
    expect(running()).toBe(true);
    tasks.placement.setDevice(taskId, MINI);
    expect(running()).toBe(true);
    reach.now = false;
    expect(running()).toBe(false);
    reach.now = true;
    crewmate.finishPrompt();
    await tick();
    expect(running()).toBe(false);
  });

  it("refuses a task's own Runs on for closed work, a project the record lacks, and Automatic without a project", () => {
    const { machines } = oneComputer();
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, { id: "t-closed", title: "Old", status: "cancelled", repoId: null });
    seedTask(tasks, { id: "t-lost", title: "Lost", status: "queued", repoId: "gone" });
    seedTask(tasks, { id: "t-free", title: "Free", status: "queued", repoId: null });
    const handle = (id: string) => `${tasks.get(id)?.key} "${tasks.get(id)?.title}"`;

    expect(supervisor.placement.runsOnRefusal("t-closed", MINI)).toBe(
      `${handle("t-closed")} is not open work, so where it runs cannot change.`,
    );
    expect(supervisor.placement.runsOnRefusal("t-lost", MINI)).toBe(
      `${handle("t-lost")} has no project, so it runs on ${HERE.this}.`,
    );
    expect(supervisor.placement.runsOnRefusal("t-free", AUTOMATIC_COMPUTER)).toBe(
      "Automatic needs a project that can run on another computer.",
    );
    expect(supervisor.placement.runsOnRefusal("t-free", MINI)).toBeUndefined();
    expect(supervisor.placement.runsOnRefusal("t-free", RUNS_ON_THIS_MAC)).toBeUndefined();
  });

  it("names where a task runs in Details only once a computer is listed and the task can follow one", () => {
    const listed = { now: false };
    const machines = {
      ...oneComputer().machines,
      computers: () => (listed.now ? [MINI] : []),
    } as unknown as CrewMachines;
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-asked",
      title: "Asked",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });
    seedTask(tasks, {
      id: "t-part",
      title: "Part",
      status: "queued",
      repoId: null,
      parentId: "t-asked",
    });
    seedTask(tasks, { id: "t-free", title: "Free", status: "queued", repoId: null });
    seedTask(tasks, { id: "t-lost", title: "Lost", status: "queued", repoId: "gone" });
    const fact = (id: string) => {
      const record = tasks.get(id);
      return record && supervisor.placement.runsOnFact(record);
    };

    // No computer that runs work is listed: nothing to say.
    expect(fact("t-asked")).toBeUndefined();
    listed.now = true;
    expect(fact("t-asked")).toEqual({ label: MINI_NAME, source: "task" });
    expect(fact("t-part")).toEqual({ label: MINI_NAME, source: "parent" });
    // A task with no project nobody asked about, and one whose project runs only here.
    expect(fact("t-free")).toBeUndefined();
    expect(fact("t-lost")).toBeUndefined();
    expect(supervisor.placement.runsOnWords("t-free", MINI)).toBe(
      `${MINI_NAME} (${RUNS_ON_SOURCE_WORDS.task})`,
    );
    expect(supervisor.placement.runsOnWords("t-free", null)).toBe(HERE.This);
  });

  it("says why a task on Automatic has no computer yet, by how it starts", () => {
    const { machines } = oneComputer();
    const { supervisor, tasks } = setup(fakeCrewmate(), {
      automatic: { choose: async () => undefined },
      machines,
    });
    const shape = { kind: "unclear" as const, runs_on_ask: AUTOMATIC_COMPUTER };
    seedTask(tasks, { id: "t-ready", title: "Ready", status: "queued", repoId: null, shape });
    seedTask(tasks, {
      id: "t-asked",
      title: "Asked",
      status: "queued",
      repoId: null,
      shape,
      startPolicy: "on-request",
    });
    const fact = (id: string) => {
      const record = tasks.get(id);
      return record && supervisor.placement.runsOnFact(record);
    };

    expect(fact("t-ready")).toEqual({
      label: AUTOMATIC_WORD,
      source: "task",
      reason: UNCOMPARED_WAIT.words,
    });
    expect(fact("t-asked")).toEqual({
      label: AUTOMATIC_WORD,
      source: "task",
      reason: "Your first mate chooses a computer when this task starts. It stays there.",
    });
  });

  it("tells a crewmate and the first mate to hand the captain files on a card only where that computer takes them (INF-3757)", () => {
    // An older computer's emit_card has no files: its crewmate keeps the old way.
    const takes = { now: false };
    const machines = {
      ...oneComputer().machines,
      takesCardFiles: () => takes.now,
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    expect(supervisor.placement.computersFor(MINI).computers?.cardFiles).toBe(false);
    expect(supervisor.placement.everyComputerTakesCardFiles()).toBe(false);
    // A crewmate on the home always has them.
    expect(supervisor.placement.computersFor(LOCAL_MACHINE_ID).computers).not.toHaveProperty(
      "cardFiles",
    );
    takes.now = true;
    expect(supervisor.placement.computersFor(MINI).computers).not.toHaveProperty("cardFiles");
    expect(supervisor.placement.everyComputerTakesCardFiles()).toBe(true);
  });

  // Intent: INF-7554, piece 1 of the approved plan - a crewmate on the first
  // mate's computer learns which computers that computer reaches with the
  // captain's own SSH, so it carries out a brief that acts there instead of
  // refusing it; its stamped note never holds the address or the state.
  it("tells only a crewmate on the first mate's computer which computers it reaches over SSH (INF-7554)", () => {
    const machines = {
      ...oneComputer().machines,
      reachedBySsh: (device: string) => device === MINI,
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    const home = supervisor.placement.computersFor(LOCAL_MACHINE_ID).computers;
    expect(home?.workers).toEqual([{ name: MINI_NAME, ssh: true }]);
    const note = crewmateComputersNote(home!);
    expect(note).toContain(
      `${MINI_NAME}, which runs work and which this computer reaches with the captain's own SSH`,
    );
    expect(note).toContain(
      "when your brief names its SSH address and the step, run that one step there with ssh at that address",
    );
    // The crewmate on the Mac mini itself is told nothing of this computer's SSH.
    const there = supervisor.placement.computersFor(MINI).computers;
    expect(there?.workers).toEqual([{ name: MINI_NAME }]);
    expect(crewmateComputersNote(there!)).not.toContain("SSH");
  });

  // Intent: INF-8443's approved plan, part 1 - the served text names a
  // renamed computer by its chosen name and once by its own, so either word
  // from the captain resolves.
  it("names a computer the captain renamed by that name and once by its own in a crewmate's list", () => {
    const machines = {
      ...oneComputer().machines,
      nameOf: () => "Build box",
      ownWordOf: () => MINI_NAME,
      placeOf: () => ({ label: "Build box", where: "on Build box", who: "Build box" }),
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    const home = supervisor.placement.computersFor(LOCAL_MACHINE_ID).computers;
    expect(home?.workers).toEqual([{ name: "Build box", ownName: MINI_NAME }]);
    expect(crewmateComputersNote(home!)).toContain(
      `Build box (also called ${MINI_NAME}), which runs work`,
    );
  });

  // Intent: INF-8443's approved plan, part 1 - a renamed computer's own name
  // still selects it, so a task placed by that name lands where it did on
  // main, even for another user on this Mac, whose crew word is its user.
  it("places a task on a renamed computer by its chosen name or its own, never by its user word", () => {
    const machines = {
      ...oneComputer().machines,
      nameOf: () => "Studio box",
      ownNameOf: () => "Mac Studio",
      ownWordOf: () => "Builder",
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    expect(supervisor.placement.resolveRunsOn("studio box")).toBe(MINI);
    expect(supervisor.placement.resolveRunsOn("Mac Studio")).toBe(MINI);
    expect(() => supervisor.placement.resolveRunsOn("Builder")).toThrow(
      "No computer that runs work has that deviceId",
    );
  });

  // Intent: outside request #341 and docs/devices.md, "What a computer can
  // do": a computer whose Can take work is off is offered no new task. The
  // first mate's Runs on is refused with the way to turn it on, and a task
  // whose own Runs on names it starts on this Mac instead.
  it("places no new task on a computer whose Can take work is off", () => {
    const machines = {
      ...oneComputer().machines,
      takesNewWork: (device: string) => device !== MINI,
    } as unknown as CrewMachines;
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-asked",
      title: "Asked",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });
    const refusal = `${MINI_NAME} takes no new work: its Can take work is off in Settings → Devices. Only the captain turns it on there.`;

    expect(() => supervisor.placement.resolveRunsOn(MINI_NAME)).toThrow(refusal);
    expect(supervisor.placement.runsOnRefusal("t-asked", MINI)).toBe(refusal);
    expect(supervisor.placement.resolveRunsOn(RUNS_ON_THIS_MAC)).toBe(RUNS_ON_THIS_MAC);
    const record = tasks.get("t-asked");
    expect(record && supervisor.placement.placementOf(record)).toBeNull();
    expect(record && supervisor.placement.runsOnFact(record)).toEqual({
      label: HERE.This,
      source: "task",
    });
  });

  // INF-11366's approved plan, part 3: an unsafe data reader runs, with the
  // same fence, on a computer that lists `fenced-reader`, and stays on this
  // Mac for any other, on Automatic, or with no project, whose empty
  // folder only this Mac gives it (docs/agents-reach.md).
  it("places an unsafe data reader only on a computer that builds its fence, never by Automatic or without a project", () => {
    const placeOf = (lists: boolean, runsOn: string, project = true) => {
      const machines = {
        ...oneComputer().machines,
        listsChange: (device: string, change: string) =>
          lists && device === MINI && change === "fenced-reader",
      } as unknown as CrewMachines;
      const { supervisor, tasks, db } = setup(fakeCrewmate(), { machines });
      seedProject(db, {
        id: "meter",
        name: "meter",
        path: "/code/meter",
        origin: "https://github.com/acme/meter.git",
        delivery: "queue-pr",
      });
      seedTask(tasks, {
        id: "t-reader",
        title: "Read the reported issue",
        status: "queued",
        repoId: project ? "meter" : null,
        shape: { kind: "research", unsafe_data_reader: true, runs_on_ask: runsOn },
      });
      const record = tasks.get("t-reader");
      return record && supervisor.placement.placementOf(record);
    };
    expect(placeOf(true, MINI)).toBe(MINI);
    expect(placeOf(false, MINI)).toBeNull();
    expect(placeOf(true, AUTOMATIC_COMPUTER)).toBeNull();
    expect(placeOf(true, MINI, false)).toBeNull();
  });

  // Intent: INF-4461, main's failing check - docs/helper.md, "A quit lifts no
  // more of these gates". A computer's new sign-in starts the tasks held for
  // it one after another; a quit during one of those starts, after which the
  // host closes its database, leaves the rest held for that computer's next
  // report instead of lifting a hold in the closed database, which reached
  // nobody and made an unheard rejection.
  it("lifts no more holds for a computer's own sign-in once a quit came during one held task's start", async () => {
    const reached = deferred<void>();
    const held = deferred<void>();
    const { supervisor, tasks, sessions, db } = setup(fakeCrewmate());
    vi.mocked(sessions.open).mockImplementationOnce(async () => {
      reached.resolve();
      await held.promise;
      throw new Error("This computer is stopping.");
    });
    const ref = deviceForgeGateRef("gitlab.com", MINI);
    for (const id of ["t-first", "t-second"])
      seedTask(tasks, {
        id,
        title: "website",
        prompt: "Fix the footer.",
        status: "queued",
        gate: { kind: "captain", ref },
      });
    const resuming = supervisor.placement.resumeDeviceForgeSignInTasks(MINI, "gitlab.com");
    await reached.promise;
    const quitting = supervisor.disposeAll();
    await vi.advanceTimersByTimeAsync(QUIT_SETTLE_MS);
    await quitting;
    expect(tasks.listOpen().filter((record) => record.gate?.ref === ref)).toHaveLength(1);
    db.close();
    held.resolve();
    await expect(resuming).resolves.toBeUndefined();
  });
  // INF-9012 review: an Automatic task held on the Mac mini's own GitHub
  // sign-in is not bound to it, so once it started on this computer its
  // wait stayed recorded and the next wait for that sign-in, after the
  // Mac mini signed in and its sign-in lapsed, raised no card.
  it("raises a computer's GitHub card for the next wait after a task held on it started on this computer", async () => {
    const { machines } = oneComputer();
    const { supervisor, tasks, cards } = setup(fakeCrewmate(), { machines });
    for (const id of ["t-first", "t-second"])
      seedTask(tasks, { id, title: "website", prompt: "Fix the footer.", status: "queued" });
    const first = tasks.get("t-first");
    if (!first) throw new Error("t-first is seeded");
    const forge = { kind: "forge", host: "github.com" } as const;
    const card = forgeSignInCardId("github.com", MINI);
    supervisor.placement.sayPlacedWait(supervisor.placement.waitSubject(first), MINI, forge);
    supervisor.placement.sayPlacedStarted("t-first");
    await supervisor.placement.resumeDeviceForgeSignInTasks(MINI, "github.com");
    await tick();
    expect(cards().map((shown) => shown.id)).not.toContain(card);

    const second = tasks.get("t-second");
    if (!second) throw new Error("t-second is seeded");
    supervisor.placement.sayPlacedWait(supervisor.placement.waitSubject(second), MINI, forge);
    await tick();
    expect(cards().map((shown) => shown.id)).toContain(card);
  });

  // INF-9012 review: the computer's sign-in resumes a task held on it, and
  // that task starting there still says the wait's last line.
  it("says a task held on a computer's own GitHub sign-in started there after that sign-in", async () => {
    const { machines } = oneComputer();
    const { supervisor, tasks, events } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-held",
      title: "website",
      prompt: "Fix the footer.",
      status: "queued",
      deviceId: MINI,
    });
    const held = tasks.get("t-held");
    if (!held) throw new Error("t-held is seeded");
    supervisor.placement.sayPlacedWait(supervisor.placement.waitSubject(held), MINI, {
      kind: "forge",
      host: "github.com",
    });
    await supervisor.placement.resumeDeviceForgeSignInTasks(MINI, "github.com");
    supervisor.placement.sayPlacedStarted("t-held");
    expect(feed(events)).toEqual([
      deviceForgeWaitLine("website's next task", MINI_NAME),
      `website's next task started on ${MINI_NAME}.`,
    ]);
  });
});
