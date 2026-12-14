/**
 * Outside report #346: an earlier card of a task was put off with a Not
 * until choice; later the same task reported a heavy local job queued with a
 * check-back, the job failed, and the check-back time passed with no wake,
 * no stall notice and no Heartbeat entry, so the task stayed silent for
 * hours. The reporter expected the earlier card's delay not to stop the
 * task's own recovery. The put-off holds the task as the captain's only
 * until the task moves on its own after the click; the turn that only hears
 * the choice leaves it holding (putOffs.test.ts owns that).
 *
 * Each case drives a real CrewSupervisor through the crew harness on the
 * host's one clock, with the watchdog ticking each minute, as the
 * reproduction did: the crewmate's card goes up and the captain puts it off
 * until tomorrow; twenty minutes later the first mate steers the task on, it
 * reports a check-back of 30 minutes on a heavy job, and the job fails at 12
 * minutes, by one of the three ways the reproduction found silent.
 */
import type { Card } from "@shared/cards";
import type { PutOffUntil } from "@shared/putOff";
import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  idleWakes,
  minutes,
  settle,
} from "../../../tests/helpers/idleLadderHarness";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { stallCardId } from "./idleLadder";
import { standingWork } from "./standingWork";
import { Ticker } from "./ticker";

fakeCrewTimersEachTest();

const HEAVY = "infinitary-load-axi run --processors 8 --memory-mib 12000 -- pnpm test:unit";

/**
 * How the job's failure reaches the task: `timer` never reaches its lane,
 * so only the check-back's time is left; `job-exit` reaches the lane and
 * that turn ends with no next look; `job-exit-then-report` also reports the
 * failure without a check-back.
 */
type Path = "timer" | "job-exit" | "job-exit-then-report";

/** The task's one heavy job, as the host's job reads see it. */
type Job = { running: boolean; startedAt: number };

describe("a put-off card after its task moves on its own (#346)", () => {
  const { clock, hostClock, stopped } = idleLadderHarness();

  /**
   * A stopped crewmate with one heavy job slot, whose card the captain put
   * off until tomorrow, its turn hearing the choice ended. `choiceTurn` runs
   * inside that turn, before it ends. `watch` false leaves the watchdog off,
   * so no stall card stands before the Heartbeat reads. `beforeClick` runs
   * once the card is up, before its turn ends and the captain clicks.
   */
  async function withPutOff(
    watch: boolean,
    choiceTurn?: (h: Awaited<ReturnType<typeof stopped>>, job: Job) => void,
    until?: (h: Awaited<ReturnType<typeof stopped>>) => PutOffUntil,
    beforeClick?: (jobFails: () => Promise<void>, job: Job) => Promise<void>,
  ) {
    const job: Job = { running: false, startedAt: 0 };
    const h = await stopped({
      hasRunningJobs: () => job.running,
      oldestRunningJob: () =>
        job.running ? { jobId: "heavy-1", command: HEAVY, startedAt: job.startedAt } : undefined,
    });
    const ticker = new Ticker({ now: hostClock, timers: { repeat: () => 0, cancel: () => {} } });
    if (watch) h.supervisor.watch.startWatchdog(ticker);
    const tickAt = async (at: number) => {
      clock.now = at;
      ticker.tick();
      await settle();
      await settle();
    };
    /** The job fails and its exit reaches the task's lane, starting a turn. */
    const jobFails = async () => {
      job.running = false;
      h.supervisor.watch.deliverJobEnd({
        jobId: "heavy-1",
        ownerId: h.taskId,
        command: HEAVY,
        exitCode: 1,
        durationMs: clock.now - job.startedAt,
        tail: "FAIL  12 tests failed",
      });
      await settle();
      await settle();
    };

    await h.supervisor.steer.steerCrewmate(h.taskId, "Ask the captain before shipping.");
    await settle();
    await h.specs[0]?.onCard?.({
      title: "Ship the settings change now?",
      body: "<p>It can wait for its moment.</p>",
      actions: [
        { id: "ship", label: "Ship it", default: true },
        {
          id: "later",
          label: "Not until tomorrow",
          until: until?.(h) ?? { kind: "date", at: clock.now + minutes(24 * 60) },
        },
      ],
    });
    await settle();
    await beforeClick?.(jobFails, job);
    await endTurn(h.crewmate, h.taskId, "Asked the captain.");
    const card = h.cards().find((entry) => entry.title === "Ship the settings change now?") as Card;
    clock.now += minutes(5);
    // The host's real clock moves while the click is carried out, so the
    // choice reaches the task after the click's millisecond; here each read
    // of the clock during the click is a millisecond later.
    const clickAt = clock.now;
    let reads = 0;
    Object.defineProperty(clock, "now", {
      configurable: true,
      get: () => clickAt + reads++,
    });
    h.supervisor.cardActions.act(card.id, "later");
    await settle();
    Object.defineProperty(clock, "now", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: clock.now,
    });
    expect(h.tasks.get(h.taskId)?.activity).toBe("running");
    // The turn hearing the choice takes a minute, so what it does comes after the click.
    clock.now += minutes(1);
    choiceTurn?.(h, job);
    await endTurn(h.crewmate, h.taskId, "Understood, the card waits until tomorrow.");
    expect(h.supervisor.cards.putOffs.forTask(h.taskId)).toHaveLength(1);
    return { h, job, tickAt, jobFails };
  }

  /** The sort rules and first mate wakes from here on, for the task. */
  function from(h: Awaited<ReturnType<typeof stopped>>) {
    const sorts = h.sorts.length;
    const ops = h.ops.length;
    return {
      rules: () =>
        h.sorts
          .slice(sorts)
          .filter((row) => row.taskId === h.taskId)
          .map((row) => row.rule),
      ops: () => h.ops.slice(ops),
    };
  }

  async function putOffThenOwnWork(path: Path, watch = true) {
    const { h, job, tickAt, jobFails } = await withPutOff(watch);
    // Only the choice's own turn so far: the put-off still holds the task.
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBe("wait");

    clock.now += minutes(20);
    await h.supervisor.steer.steerCrewmate(h.taskId, "Run the heavy unit suite next.");
    await settle();
    job.running = true;
    job.startedAt = clock.now;
    const after = from(h);
    h.specs[0]?.onReport?.("The heavy unit suite is queued in the load line.", undefined, {
      checkBack: { minutes: 30, waitingFor: "the heavy unit suite queued in the load line" },
    });
    await endTurn(h.crewmate, h.taskId);
    const reportedAt = clock.now;

    if (path === "timer") {
      clock.now = reportedAt + minutes(12);
      job.running = false;
    } else {
      await tickAt(reportedAt + minutes(12));
      await jobFails();
      if (path === "job-exit-then-report")
        h.specs[0]?.onReport?.(
          "The heavy suite failed; I will look at the failures.",
          undefined,
          {},
        );
      await endTurn(h.crewmate, h.taskId, "The heavy suite failed.");
    }

    const heartbeatLists = () =>
      standingWork(
        { tasks: h.tasks, inbox: h.inbox, waits: h.supervisor.waits, repos: { list: () => [] } },
        clock.now,
      ).rows.some((row) => row.taskId === h.taskId);
    if (!watch) {
      clock.now = reportedAt + minutes(3 * 60);
      return { listed: heartbeatLists() };
    }
    for (let minute = 13; minute <= 8 * 60; minute += 1) {
      await tickAt(reportedAt + minutes(minute));
      if (h.tasks.get(h.taskId)?.activity === "running") await endTurn(h.crewmate, h.taskId);
    }
    return {
      putOff: h.supervisor.waits.witnesses(h.taskId, clock.now).putOff,
      kept: h.supervisor.cards.putOffs.forTask(h.taskId).length,
      rules: after.rules(),
      idleWakes: idleWakes(after.ops()).length,
      stallCard: h.cards().some((shown) => shown.id === stallCardId(h.taskId)),
    };
  }

  for (const path of ["timer", "job-exit", "job-exit-then-report"] as const)
    it(`wakes the first mate and raises the stall card when the job fails by ${path}`, async () => {
      const result = await putOffThenOwnWork(path);
      // The put-off no longer holds the task, though its card still comes back at its moment.
      expect(result.putOff).toBeUndefined();
      expect(result.kept).toBe(1);
      expect(result.rules).not.toContain("put-off");
      expect(result.idleWakes).toBeGreaterThan(0);
      expect(result.stallCard).toBe(true);
    }, 120_000);

  it("lists the task on the Heartbeat once it sits idle past the idle row's two hours", async () => {
    // The job's end cleared the check-back, so no wait of its own stands.
    const result = await putOffThenOwnWork("job-exit", false);
    expect(result).toEqual({ listed: true });
  }, 120_000);

  it("wakes the first mate on a plain report after the first mate steered the task on", async () => {
    const { h } = await withPutOff(true);
    clock.now += minutes(20);
    await h.supervisor.steer.steerCrewmate(h.taskId, "Write the migration's test meanwhile.");
    await settle();
    const after = from(h);
    const words = "I wrote the migration's test; nothing else is left to do now.";
    h.specs[0]?.onReport?.(words, undefined, {});
    await endTurn(h.crewmate, h.taskId);
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBeUndefined();
    expect(after.rules()).not.toContain("put-off");
    expect(after.ops().some((op) => op.includes(words))).toBe(true);
  }, 120_000);

  it("stops holding once the choice's own turn reports a check-back", async () => {
    const { h } = await withPutOff(true, (lane) => {
      lane.specs[0]?.onReport?.(
        "The unit suite still runs; I look again in 30 minutes.",
        undefined,
        {
          checkBack: { minutes: 30, waitingFor: "the unit suite already running" },
        },
      );
    });
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBeUndefined();
  }, 120_000);

  it("stops holding for good once a job the choice's own turn started has ended", async () => {
    const { h, job, jobFails } = await withPutOff(true, (_lane, slot) => {
      slot.running = true;
      slot.startedAt = clock.now;
    });
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBeUndefined();
    clock.now += minutes(12);
    await jobFails();
    await endTurn(h.crewmate, h.taskId, "The heavy suite failed.");
    expect(job.running).toBe(false);
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBeUndefined();
  }, 120_000);

  it("wakes the first mate when a job's end the host never saw running reaches the task", async () => {
    // Such as a Claude client's background task, whose end arrives with no
    // running job the host watched and no steer of its own.
    const { h, tickAt, jobFails } = await withPutOff(true);
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBe("wait");
    clock.now += minutes(12);
    const after = from(h);
    await jobFails();
    h.specs[0]?.onReport?.("The heavy suite failed; I will look at the failures.", undefined, {});
    await endTurn(h.crewmate, h.taskId);
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBeUndefined();
    const failedAt = clock.now;
    for (let minute = 1; minute <= 3 * 60; minute += 1) {
      await tickAt(failedAt + minutes(minute));
      if (h.tasks.get(h.taskId)?.activity === "running") await endTurn(h.crewmate, h.taskId);
    }
    expect(after.rules()).not.toContain("put-off");
    expect(idleWakes(after.ops()).length).toBeGreaterThan(0);
  }, 120_000);

  it("stops counting the task a close put-off awaits once the task moves on its own", async () => {
    const { h } = await withPutOff(true, undefined, (lane) => {
      const settings = seedTask(lane.tasks, {
        id: "settings",
        title: "Secrets settings",
        status: "running",
      });
      return { kind: "close", task: settings.key };
    });
    // While the put-off holds, the task waits on that work underway.
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now)).toMatchObject({
      putOff: "wait",
      waitsOnUnderway: true,
    });
    clock.now += minutes(20);
    await h.supervisor.steer.steerCrewmate(h.taskId, "Write the migration's test meanwhile.");
    await settle();
    h.specs[0]?.onReport?.("I wrote the migration's test.", undefined, {});
    await endTurn(h.crewmate, h.taskId);
    const witnesses = h.supervisor.waits.witnesses(h.taskId, clock.now);
    expect(witnesses.putOff).toBeUndefined();
    expect(witnesses.waitsOnUnderway).toBe(false);
  }, 120_000);

  it("wakes the first mate after news no steer sent, such as a batch's, reaches the task", async () => {
    const { h } = await withPutOff(true);
    clock.now += minutes(20);
    const after = from(h);
    h.supervisor.watch.deliverJobResult(
      h.taskId,
      "Your change went back from its merge batch: its unit check failed there.",
    );
    await settle();
    const words = "The batch sent my change back; I am reading its failed check.";
    h.specs[0]?.onReport?.(words, undefined, {});
    await endTurn(h.crewmate, h.taskId);
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBeUndefined();
    expect(after.rules()).not.toContain("put-off");
    expect(after.ops().some((op) => op.includes(words))).toBe(true);
  }, 120_000);

  it("keeps holding when a job's end the task heard before the click is told again", async () => {
    // As after a lost answer or a restart: the lane keeps each end once by its job.
    const { h, jobFails } = await withPutOff(true, undefined, undefined, async (fails, slot) => {
      slot.running = true;
      slot.startedAt = clock.now;
      await fails();
    });
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBe("wait");
    clock.now += minutes(12);
    await jobFails();
    expect(h.tasks.get(h.taskId)?.activity).not.toBe("running");
    expect(h.supervisor.waits.witnesses(h.taskId, clock.now).putOff).toBe("wait");
  }, 120_000);

  it("leaves put off by you once the task moves on its own", async () => {
    const { h } = await withPutOff(true);
    const posture = () => h.supervisor.postures.workPosture(h.tasks.get(h.taskId) as TaskRecord);
    expect(posture()).toMatchObject({ putOff: "date" });
    clock.now += minutes(20);
    await h.supervisor.steer.steerCrewmate(h.taskId, "Write the migration's test meanwhile.");
    await settle();
    h.specs[0]?.onReport?.("I wrote the migration's test.", undefined, {});
    await endTurn(h.crewmate, h.taskId);
    expect(posture()).not.toHaveProperty("putOff");
  }, 120_000);
});
