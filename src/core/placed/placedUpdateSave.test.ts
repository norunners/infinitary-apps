import type { DeviceView } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { UPDATE_SAVE_LIMIT_MS, WORK_RELEASE_ORDER, WORK_SAVE_ORDER } from "@shared/workUpdate";
import { describe, expect, it, vi } from "vitest";
import {
  api,
  gate,
  holdingProgress,
  model,
  placedWorldHooks,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { Computers } from "../devices/computers";
import { ComputerWorkSaves } from "../devices/computerWorkSaves";
import { pauseTasksFor, saveThereFor } from "../devices/saveThere";
import { QUIT_SETTLE_MS } from "../orchestrator/crewRuntime";
import { HELD_ASK_AGAIN_MS, type SaveThere } from "../orchestrator/crewUpdates";
import { renderWake } from "../orchestrator/wakes";
import { RESTART_RESUMED_WORDS } from "../tasks/recordActivity";
import { seedTask } from "../tasks/seedTask";

/**
 * A computer that runs work saves its own crew's work before its home
 * updates it (docs/devices.md, "Saving work before an update"; docs/helper.md,
 * "Saving its work before an update"): the call a crewmate runs there
 * finishes, its turn stops there, the home has its end before the update
 * goes on, and it carries on once after - or goes on as if never asked when
 * the update is let go.
 */

// Integration budget (docs/test-cohorts.md): a real computer that runs work
// and a real home over the connection, as `placedReach.test.ts` runs them.
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

let ahead = 0;
placedWorldHooks({
  now: () => Date.now() + ahead,
  reset: () => {
    ahead = 0;
  },
});

/** A contract one minor past `contract`. */
function aheadOf(contract: string): string {
  const [major, minor] = contract.split(".").map(Number);
  return `${major}.${(minor ?? 0) + 1}.0`;
}

describe("a computer that runs work saving its crew's work before its update", () => {
  it("waits for the call a turn runs there, has the turn's end before it is saved, and carries it on once after repeated restarts", async () => {
    const progress = holdingProgress();
    const at = await world(undefined, { tools: progress.tools });
    model([
      { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
      { text: "Picked the footer up again." },
    ]);
    const requests = api.requests.length;
    await at.start("t-save");
    await progress.reached;
    const home = at.home();
    const computer = at
      .pairing()
      .list()
      .find((device) => device.id === at.deviceId)?.name;

    const there = saveThereFor(home.devices, at.deviceId);
    expect(there).toBeDefined();
    const waiting: string[][] = [];
    let saved: string | undefined;
    const saving = home.supervisor.updates.pauseForUpdate(at.deviceId, {
      signal: new AbortController().signal,
      waiting: (tasks) => waiting.push(tasks),
      ...(there ? { there } : {}),
    });
    void saving.then((outcome) => {
      saved = outcome;
    });
    // A second ask, as a duplicate update request, joins the first.
    expect(home.supervisor.updates.pauseForUpdate(at.deviceId)).toBe(saving);
    await expect.poll(() => waiting.at(-1)).toEqual(["website"]);
    // The call there still runs, so the work is not saved yet.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(saved).toBeUndefined();
    expect(progress.finished()).toBe(0);

    progress.open();
    expect(await saving).toBe("saved");
    // The call finished and kept its result; the turn's end is here before the update goes on.
    expect(progress.finished()).toBe(1);
    expect(home.tasks.get("t-save")?.activity).toBe("idle");
    expect(waiting.at(-1)).toEqual([]);
    expect(api.requests.length - requests).toBe(1);

    // The update restarts the computer, here twice, and the connection drops meanwhile.
    await at.restartComputer();
    await at.restartComputer();
    await at.inReach("t-save");
    expect(api.requests.length - requests).toBe(1);
    // Settings -> Devices says that computer resumes this work until its turn starts again.
    expect(home.supervisor.updates.resumingByComputer()).toEqual(
      new Map([[at.deviceId, ["website"]]]),
    );
    home.supervisor.updates.resumeAfterUpdate(at.deviceId);

    await expect.poll(() => home.tasks.get("t-save")?.outcome).toBe("Picked the footer up again.");
    // One carry-on turn, which starts with why it stopped.
    expect(api.requests.length - requests).toBe(2);
    expect(said(api.requests.at(-1))).toContain(
      renderWake({ facts: { kind: "turn-resumed", stopped: "update", computer } }),
    );
    expect(home.tasks.timeline("t-save").some((event) => event.kind === "failed")).toBe(false);
    expect(home.events.some((event) => event.type === "turn_failed")).toBe(false);
    expect(home.inbox.allFor("t-save")).toEqual([]);
    expect(home.supervisor.updates.resumingByComputer().size).toBe(0);
  });

  it("lets the save go on Update later: the turn it had not stopped goes on there as if never asked, and starts nothing again", async () => {
    const progress = holdingProgress();
    const at = await world(undefined, { tools: progress.tools });
    model([
      { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
      { text: "Fixed the footer." },
    ]);
    const requests = api.requests.length;
    await at.start("t-later");
    await progress.reached;
    const home = at.home();
    const there = saveThereFor(home.devices, at.deviceId);
    const later = new AbortController();
    const saving = home.supervisor.updates.pauseForUpdate(at.deviceId, {
      signal: later.signal,
      ...(there ? { there } : {}),
    });
    await expect
      .poll(() => home.inbox.allFor("t-later").map((row) => row.facts?.kind))
      .toEqual(["turn-resumed"]);

    later.abort();
    expect(await saving).toBe("withdrawn");
    home.supervisor.updates.resumeAfterUpdate(at.deviceId);
    // Let go there, the turn is no longer held: its row goes, and its call finishes.
    await expect.poll(() => home.inbox.allFor("t-later")).toEqual([]);
    progress.open();

    await expect.poll(() => home.tasks.get("t-later")?.outcome).toBe("Fixed the footer.");
    // The same turn went on: no second turn, and nothing said it stopped.
    expect(api.requests.length - requests).toBe(2);
    expect(said(api.requests.at(-1))).not.toContain("turn-resumed");
    expect(home.events.some((event) => event.type === "turn_failed")).toBe(false);
    expect(home.tasks.timeline("t-later").some((event) => event.kind === "failed")).toBe(false);
  });

  // The captain's choice on the review: a computer that comes back while this
  // Mac no longer follows its update is asked to let its save go first.
  it("asks a computer that comes back after its home restarted mid-update to let its save go, and carries the stopped turn on there", async () => {
    const progress = holdingProgress();
    const at = await world(undefined, { tools: progress.tools });
    model([
      { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
      { text: "Picked the footer up again." },
    ]);
    const requests = api.requests.length;
    await at.start("t-return");
    await progress.reached;
    const there = saveThereFor(at.home().devices, at.deviceId);
    const saving = at.home().supervisor.updates.pauseForUpdate(at.deviceId, {
      signal: new AbortController().signal,
      ...(there ? { there } : {}),
    });
    progress.open();
    expect(await saving).toBe("saved");

    // The home quits before the update goes on, and the computer still holds the save.
    await at.restartHome();
    await at.inReach("t-return");
    const home = at.home();
    const failed = () => home.tasks.timeline("t-return").some((event) => event.kind === "failed");
    await expect.poll(() => failed() || Boolean(home.tasks.get("t-return")?.outcome)).toBe(true);
    // One carry-on turn, which ran there: none was refused as held.
    expect(failed()).toBe(false);
    expect(home.tasks.get("t-return")?.outcome).toBe("Picked the footer up again.");
    expect(api.requests.length - requests).toBe(2);
    expect(home.events.some((event) => event.type === "turn_failed")).toBe(false);
    expect(home.inbox.allFor("t-return")).toEqual([]);
  });

  // From review: the computer's let-go names a stop it withdrew, whose
  // turn goes on there, so nothing carries that turn on a second time.
  it("lets a turn whose stop still waited go on there when its computer comes back after its home restarted, and carries nothing on after it", async () => {
    const progress = holdingProgress();
    const at = await world(undefined, { tools: progress.tools });
    model([
      { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
      { text: "Fixed the footer." },
    ]);
    const requests = api.requests.length;
    await at.start("t-withdrawn");
    await progress.reached;
    const there = saveThereFor(at.home().devices, at.deviceId);
    void at.home().supervisor.updates.pauseForUpdate(at.deviceId, {
      signal: new AbortController().signal,
      ...(there ? { there } : {}),
    });
    await expect
      .poll(() =>
        at
          .home()
          .inbox.allFor("t-withdrawn")
          .map((row) => row.facts?.kind),
      )
      .toEqual(["turn-resumed"]);

    // The home quits while the call there still runs, so the save has not answered.
    await at.restartHome();
    await at.inReach("t-withdrawn");
    const home = at.home();
    // Let go there, the turn is no longer held: its row goes, and its call finishes.
    await expect.poll(() => home.inbox.allFor("t-withdrawn")).toEqual([]);
    progress.open();

    await expect.poll(() => home.tasks.get("t-withdrawn")?.outcome).toBe("Fixed the footer.");
    // The same turn went on: no second turn, and nothing said it stopped.
    expect(api.requests.length - requests).toBe(2);
    expect(said(api.requests.at(-1))).not.toContain("turn-resumed");
    expect(home.events.some((event) => event.type === "turn_failed")).toBe(false);
    expect(home.tasks.timeline("t-withdrawn").some((event) => event.kind === "failed")).toBe(false);
  });

  // The captain's pick for every update: a save still waiting at its limit
  // (2 minutes) cuts the turn its computer's save holds, from here, and the
  // update goes on; the cut turn carries on once after, from its row.
  it("cuts the turn its computer's save still waits for at the limit, and carries it on once after", async () => {
    const progress = holdingProgress();
    try {
      const at = await world(undefined, { tools: progress.tools });
      model([
        { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
        { text: "Picked the footer up again." },
      ]);
      const requests = api.requests.length;
      await at.start("t-limit");
      await progress.reached;
      const home = at.home();
      const device = at
        .pairing()
        .list()
        .find((entry) => entry.id === at.deviceId);
      if (!device) throw new Error("The computer is not on the list.");
      expect(saveThereFor(home.devices, at.deviceId)).toBeDefined();
      const aborts: string[] = [];
      const ask = home.devices.ask.bind(home.devices);
      vi.spyOn(home.devices, "ask").mockImplementation((async (
        deviceId,
        channel,
        args,
        options,
      ) => {
        if (channel === "inf:session:abort") aborts.push(deviceId);
        return ask(deviceId, channel, args, options);
      }) as typeof home.devices.ask);
      const limits: (() => void)[] = [];
      const saves = new ComputerWorkSaves({
        pauseTasks: pauseTasksFor(home.devices, home.supervisor.updates),
        now: Date.now,
        schedule: (ms, run) => {
          if (ms !== UPDATE_SAVE_LIMIT_MS) {
            const timer = setTimeout(run, ms);
            return () => clearTimeout(timer);
          }
          limits.push(run);
          return () => {};
        },
        timer: () => () => {},
        changed: () => {},
        restarting: () => false,
        updating: () => false,
      });

      let outcome: unknown;
      const saving = saves.save(device);
      void saving.then((saved) => {
        outcome = saved;
      });
      await expect
        .poll(() => home.inbox.allFor("t-limit").map((row) => row.facts?.kind))
        .toEqual(["turn-resumed"]);
      await expect.poll(() => limits.length).toBe(1);
      // The call there still runs, so the save still waits.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(outcome).toBeUndefined();
      expect(aborts).toEqual([]);

      limits[0]?.();
      expect(await saving).toBe("saved");
      // Cut from here, not finished: its call was not waited for.
      expect(aborts).toEqual([at.deviceId]);
      expect(progress.finished()).toBe(0);
      expect(saves.workOf(at.deviceId, new Map())).toEqual({});
      // An app tool's call takes no abort: the cut turn ends once that call returns.
      progress.open();
      await expect.poll(() => home.tasks.get("t-limit")?.activity).toBe("idle");
      expect(api.requests.length - requests).toBe(1);

      await at.restartComputer();
      await at.inReach("t-limit");
      home.supervisor.updates.resumeAfterUpdate(at.deviceId);
      await expect
        .poll(() => home.tasks.get("t-limit")?.outcome)
        .toBe("Picked the footer up again.");
      // One carry-on turn, which starts with why it stopped.
      expect(api.requests.length - requests).toBe(2);
      expect(said(api.requests.at(-1))).toContain(
        renderWake({ facts: { kind: "turn-resumed", stopped: "update", computer: device.name } }),
      );
      expect(home.events.some((event) => event.type === "turn_failed")).toBe(false);
      expect(home.inbox.allFor("t-limit")).toEqual([]);
    } finally {
      progress.open();
    }
  });

  it("keeps the save there holding through a Remote Login copy slower than the computer's wait, and carries the stopped turn on once after", async () => {
    const progress = holdingProgress();
    const logged: string[] = [];
    let updating: Promise<unknown> | undefined;
    try {
      // The computer lets its save go after 1.5 s of its home asking nothing, six asks' worth.
      const at = await world(undefined, {
        tools: progress.tools,
        remoteLogin: "sam@mini.local",
        updateReturnMs: 1_500,
        computerLog: (line) => logged.push(line),
      });
      model([
        { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
        { text: "Picked the footer up again." },
      ]);
      const requests = api.requests.length;
      await at.start("t-slow");
      await progress.reached;
      const home = at.home();
      const viewOf = () =>
        at
          .pairing()
          .list()
          .find((entry) => entry.id === at.deviceId);
      const computer = viewOf()?.name;
      const asks = vi.spyOn(home.devices, "ask");
      const saveOrders = () =>
        asks.mock.calls.filter(([, order]) => order === WORK_SAVE_ORDER).length;
      let askedDuringCopy = 0;
      const computers = new Computers({
        pairing: at.pairing(),
        work: home.devices,
        tasks: home.tasks,
        repos: home.repos,
        stopTasks: async () => {},
        bringHome: async () => {},
        pauseTasks: pauseTasksFor(home.devices, home.supervisor.updates),
        resumeTasks: (deviceId) => home.supervisor.updates.resumeAfterUpdate(deviceId),
        schedule: (ms, run) => {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
        // RemoteLogin's own copy (remoteLogin.ts) asks the save again on its
        // `stillSaving` while the copy moves; this copy takes 2 s.
        updateOverRemoteLogin: async (deviceId, asked) => {
          const paused = asked?.pause?.(() => {
            throw new Error("That computer is out of reach.");
          });
          await expect
            .poll(() => home.inbox.allFor("t-slow").map((row) => row.facts?.kind))
            .toEqual(["turn-resumed"]);
          progress.open();
          await paused;
          const saved = saveOrders();
          for (let round = 0; round < 8; round++) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            asked?.stillSaving?.();
          }
          askedDuringCopy = saveOrders() - saved;
          await at.restartComputer();
          await at.inReach("t-slow");
          return viewOf() as DeviceView;
        },
        emit: () => {},
        onProblem: () => {},
        now: Date.now,
        bootedAt: () => 0,
        home: { contract: aheadOf(PROTOCOL_VERSION) },
      });

      updating = computers.update(at.deviceId, {});
      await updating;
      expect(askedDuringCopy).toBe(8);
      // The computer never let its save go, so nothing new started there while the copy moved.
      expect(logged.filter((line) => line.includes("did not update it after saving"))).toEqual([]);
      await expect
        .poll(() => home.tasks.get("t-slow")?.outcome)
        .toBe("Picked the footer up again.");
      // One turn before the save and one carry-on turn, which starts with why it stopped.
      expect(api.requests.length - requests).toBe(2);
      expect(said(api.requests.at(-1))).toContain(
        renderWake({ facts: { kind: "turn-resumed", stopped: "update", computer } }),
      );
    } finally {
      progress.open();
      await updating?.catch(() => {});
    }
  });
  // Review INF-8024: the let-go a returning computer asks for speaks only for
  // what there was when it was asked. A turn an update's limit cut while that answer
  // was on its way keeps its row and the newer update's restart record, and
  // the inbox carries it on once after - whether the cut turn ends before or
  // after the answer arrives.
  it.each([
    ["before", true],
    ["after", false],
  ])(
    "carries on once, and reads resumed, a turn a save's limit cut while a returning computer's let-go was answered, the cut turn ending %s the answer",
    async (_when, endsFirst) => {
      const progress = holdingProgress();
      const answers = gate();
      try {
        const at = await world(undefined, { tools: progress.tools });
        model([
          { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
          { text: "Picked the footer up again." },
        ]);
        const requests = api.requests.length;
        await at.start("t-back");
        await progress.reached;
        const home = at.home();
        const computer = at
          .pairing()
          .list()
          .find((device) => device.id === at.deviceId)?.name;
        const there = saveThereFor(home.devices, at.deviceId);
        if (!there) throw new Error("The computer does not save its own work.");
        // Its answer names the task withdrawn, as for a save an earlier update let go there.
        const returned = home.supervisor.updates.letGoReturned(at.deviceId, {
          ...there,
          release: async () => {
            await answers.held;
            await there.release();
            return { stopped: [], withdrawn: ["t-back"] };
          },
        });
        const pause = pauseTasksFor(home.devices, home.supervisor.updates);
        expect(
          await pause(at.deviceId, {
            signal: new AbortController().signal,
            waiting: () => {},
            cut: AbortSignal.abort(),
          }),
        ).toBe("saved");
        const cutRow = [{ kind: "turn-resumed", stopped: "update", computer }];
        const resumedRows = () =>
          home.inbox
            .allFor("t-back")
            .filter((row) => row.facts?.kind === "turn-resumed")
            .map((row) => row.facts);
        expect(resumedRows()).toEqual(cutRow);
        const restart = () => home.supervisor.facts.crewStatus("t-back")[0]?.restart?.text;
        expect(restart()).toContain("is being updated");
        const turnEnds = async () => {
          // An app tool's call takes no abort: the cut turn ends once that call returns.
          progress.open();
          await expect.poll(() => home.tasks.get("t-back")?.activity).toBe("idle");
        };
        if (endsFirst) await turnEnds();
        answers.open();
        await returned;
        expect(resumedRows()).toEqual(cutRow);
        if (!endsFirst) await turnEnds();
        expect(api.requests.length - requests).toBe(1);

        await at.restartComputer();
        await at.inReach("t-back");
        home.supervisor.updates.resumeAfterUpdate(at.deviceId);
        await expect
          .poll(() => home.tasks.get("t-back")?.outcome)
          .toBe("Picked the footer up again.");
        // One carry-on turn, from the inbox row, which starts with why it stopped.
        expect(api.requests.length - requests).toBe(2);
        expect(said(api.requests.at(-1))).toContain(
          renderWake({ facts: { kind: "turn-resumed", stopped: "update", computer } }),
        );
        expect(home.inbox.allFor("t-back")).toEqual([]);
        expect(restart()).toBe(RESTART_RESUMED_WORDS);
      } finally {
        answers.open();
        progress.open();
      }
    },
  );

  // A computer from before `work-update-saving` saves nothing itself: its home
  // cuts its turn at once, as before the save's limit, and goes on with the
  // update within the quit's settle time while that turn's call still runs.
  it("cuts a computer's turn that saves nothing itself at once, and goes on within the quit's settle time while its call runs", async () => {
    const progress = holdingProgress();
    let pausing: Promise<unknown> | undefined;
    try {
      const at = await world(undefined, {
        tools: progress.tools,
        changes: CONTRACT_CHANGES.names.filter((name) => name !== "work-update-saving"),
      });
      model([
        { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
        { text: "Picked the footer up again." },
      ]);
      const requests = api.requests.length;
      await at.start("t-older");
      await progress.reached;
      const home = at.home();
      const computer = at
        .pairing()
        .list()
        .find((device) => device.id === at.deviceId)?.name;
      expect(saveThereFor(home.devices, at.deviceId)).toBeUndefined();

      const pause = pauseTasksFor(home.devices, home.supervisor.updates);
      pausing = pause(at.deviceId, { signal: new AbortController().signal, waiting: () => {} });
      // Waited for only a little past the quit's settle time, so a pause that
      // waits on the running call fails here rather than at the test's own limit.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const past = new Promise((resolve) => {
        timer = setTimeout(() => resolve("still waiting"), QUIT_SETTLE_MS + 500);
      });
      const outcome = await Promise.race([pausing, past]).finally(() => clearTimeout(timer));
      expect(outcome).toBe("saved");
      // Its call still holds there, and nothing asked it to save.
      expect(progress.finished()).toBe(0);
      expect(at.ordered).not.toContain(WORK_SAVE_ORDER);
      expect(home.inbox.allFor("t-older").map((row) => row.facts)).toEqual([
        { kind: "turn-resumed", stopped: "update", computer },
      ]);

      progress.open();
      await expect.poll(() => home.tasks.get("t-older")?.activity).toBe("idle");
      await at.restartComputer();
      await at.inReach("t-older");
      home.supervisor.updates.resumeAfterUpdate(at.deviceId);
      await expect
        .poll(() => home.tasks.get("t-older")?.outcome)
        .toBe("Picked the footer up again.");
      expect(api.requests.length - requests).toBe(2);
      expect(said(api.requests.at(-1))).toContain(
        renderWake({ facts: { kind: "turn-resumed", stopped: "update", computer } }),
      );
    } finally {
      progress.open();
      // A pause the break left waiting ends with the call before the world is torn down.
      await pausing;
    }
  });

  // INF-11585, the captain's ask: a computer from before
  // `work-update-save-past-let-go` may never answer its save once its turns
  // stopped (INF-11578), so its home goes on once no turn runs there, as
  // past the save's limit, and stops asking that save.
  it("goes on once the stopped turn's end is here when an older computer's save never answers, and carries it on once after", async () => {
    const progress = holdingProgress();
    const at = await world(undefined, {
      tools: progress.tools,
      changes: CONTRACT_CHANGES.names.filter((name) => name !== "work-update-save-past-let-go"),
    });
    model([
      { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
      { text: "Picked the footer up again." },
    ]);
    const requests = api.requests.length;
    await at.start("t-older-save");
    await progress.reached;
    const home = at.home();
    const real = saveThereFor(home.devices, at.deviceId);
    if (!real) throw new Error("The computer saves its own work.");
    expect(real.mayWaitPastTurns).toBe(true);
    const { there, withdrawn } = neverAnswering(real);
    let saved: string | undefined;
    const saving = home.supervisor.updates.pauseForUpdate(at.deviceId, {
      signal: new AbortController().signal,
      there,
    });
    void saving.then((outcome) => {
      saved = outcome;
    });
    await expect.poll(() => at.ordered).toContain(WORK_SAVE_ORDER);
    // The call there still runs, so it does not go on yet.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(saved).toBeUndefined();

    progress.open();
    expect(await saving).toBe("saved");
    // The call kept its result, the turn's end is here, and the save is no longer asked.
    expect(progress.finished()).toBe(1);
    expect(home.tasks.get("t-older-save")?.activity).toBe("idle");
    expect(withdrawn()).toBe(true);

    await at.restartComputer();
    await at.inReach("t-older-save");
    home.supervisor.updates.resumeAfterUpdate(at.deviceId);
    await expect
      .poll(() => home.tasks.get("t-older-save")?.outcome)
      .toBe("Picked the footer up again.");
    expect(api.requests.length - requests).toBe(2);
    expect(home.events.some((event) => event.type === "turn_failed")).toBe(false);
  });

  // The other side: a computer with the change is waited for until its save answers.
  it("waits for the save of a computer with the change after its turns ended, until Update later", async () => {
    const progress = holdingProgress();
    const at = await world(undefined, { tools: progress.tools });
    model([
      { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
      { text: "Fixed the footer." },
    ]);
    await at.start("t-new-save");
    await progress.reached;
    const home = at.home();
    const real = saveThereFor(home.devices, at.deviceId);
    if (!real) throw new Error("The computer saves its own work.");
    expect(real.mayWaitPastTurns).toBeUndefined();
    const { there } = neverAnswering(real);
    const later = new AbortController();
    let saved: string | undefined;
    const saving = home.supervisor.updates.pauseForUpdate(at.deviceId, {
      signal: later.signal,
      there,
    });
    void saving.then((outcome) => {
      saved = outcome;
    });
    progress.open();
    await expect.poll(() => home.tasks.get("t-new-save")?.activity).toBe("idle");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(saved).toBeUndefined();
    later.abort();
    expect(await saving).toBe("withdrawn");
  });

  // Outside issue #1349: a new task sent to a computer that holds new turns
  // for an update this Mac no longer follows stays open and goes once that
  // save is let go (docs/helper.md, "Saving its work before an update").
  describe("a new task sent while its computer still holds for an update this Mac does not follow", () => {
    type At = Awaited<ReturnType<typeof world>>;
    const prompts = (at: At) =>
      at.ordered.filter((channel) => channel === "inf:session:prompt").length;
    const failed = (at: At, id: string) =>
      at
        .home()
        .tasks.timeline(id)
        .some((event) => event.kind === "failed");
    const dispatch = async (at: At, id: string) => {
      seedTask(at.home().tasks, {
        id,
        title: "website",
        prompt: "Fix the footer.",
        status: "queued",
        deviceId: at.deviceId,
      });
      await at.home().supervisor.starts.dispatchQueuedTask(id);
    };
    const holding = async (at: At) => {
      const there = saveThereFor(at.home().devices, at.deviceId);
      if (!there) throw new Error("the computer does not save its own work");
      await there.save(new AbortController().signal);
    };

    it("lets the save go, keeps the task open with its working copy, and sends its words once", async () => {
      const at = await world();
      model([{ text: "Fixed the footer." }]);
      const home = at.home();
      // The computer holds, and no update of this Mac's follows it.
      await holding(at);
      const requests = api.requests.length;
      const releases = () => at.ordered.filter((channel) => channel === WORK_RELEASE_ORDER).length;
      const released = releases();
      await dispatch(at, "t-held");

      await expect.poll(() => home.tasks.get("t-held")?.outcome).toBe("Fixed the footer.");
      expect(failed(at, "t-held")).toBe(false);
      expect(home.tasks.get("t-held")?.status).toBe("active");
      expect(at.holds().workingCopies).toContain("t-held");
      // The refused turn, then the one its model took after the let-go.
      expect(releases() - released).toBe(1);
      expect(prompts(at)).toBe(2);
      expect(api.requests.length - requests).toBe(1);
      expect(home.events.some((event) => event.type === "turn_failed")).toBe(false);
    });

    it("asks the let-go again when the release after this Mac's update did not reach the computer", async () => {
      const at = await world();
      model([{ text: "Fixed the footer." }]);
      const home = at.home();
      const real = saveThereFor(home.devices, at.deviceId);
      if (!real) throw new Error("the computer does not save its own work");
      // The update's release is refused, so the computer goes on holding.
      const there: SaveThere = { ...real, release: async () => undefined };
      const saving = home.supervisor.updates.pauseForUpdate(at.deviceId, {
        signal: new AbortController().signal,
        there,
      });
      expect(await saving).toBe("saved");
      home.supervisor.updates.resumeAfterUpdate(at.deviceId);
      const requests = api.requests.length;
      await dispatch(at, "t-lost");

      await expect.poll(() => home.tasks.get("t-lost")?.outcome).toBe("Fixed the footer.");
      expect(failed(at, "t-lost")).toBe(false);
      expect(at.holds().workingCopies).toContain("t-lost");
      expect(api.requests.length - requests).toBe(1);
    });

    it("waits before sending again when the computer cannot be asked to let go, rather than resending at once", {
      timeout: 30_000,
    }, async () => {
      const at = await world();
      model([{ text: "Fixed the footer." }]);
      const home = at.home();
      await holding(at);
      const ask = home.devices.ask.bind(home.devices);
      let refuse = true;
      vi.spyOn(home.devices, "ask").mockImplementation((deviceId, channel, args) =>
        refuse && channel === WORK_RELEASE_ORDER
          ? Promise.reject(new Error("refused"))
          : ask(deviceId, channel, args),
      );
      const sent = Date.now();
      await dispatch(at, "t-wait");
      await expect.poll(() => prompts(at)).toBe(1);
      // Resending at once would order the turn dozens of times a second.
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      expect(prompts(at)).toBe(1);
      expect(home.tasks.get("t-wait")?.status).toBe("active");
      expect(failed(at, "t-wait")).toBe(false);

      refuse = false;
      await expect
        .poll(() => home.tasks.get("t-wait")?.outcome, { timeout: HELD_ASK_AGAIN_MS * 2 })
        .toBe("Fixed the footer.");
      expect(Date.now() - sent).toBeGreaterThanOrEqual(HELD_ASK_AGAIN_MS);
      expect(failed(at, "t-wait")).toBe(false);
      expect(at.holds().workingCopies).toContain("t-wait");
    });
  });
});

/**
 * The computer's own save, whose answer never comes back once it saved:
 * as an older computer's save waits on events it let go of. `withdrawn`
 * says whether the home stopped asking it.
 */
function neverAnswering(real: SaveThere): { there: SaveThere; withdrawn: () => boolean } {
  let withdrawn = false;
  return {
    there: {
      ...real,
      save: async (signal) => {
        signal.addEventListener("abort", () => {
          withdrawn = true;
        });
        await real.save(signal);
        return await new Promise<never>((_resolve, reject) => {
          if (signal.aborted) reject(signal.reason);
          else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
    },
    withdrawn: () => withdrawn,
  };
}
