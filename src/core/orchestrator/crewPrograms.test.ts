/**
 * Programs as `CrewPrograms` runs them (docs/programs.md): script
 * choices through dispatch, each task() call filed as a part, the bound on a
 * call, the drops of parts, and a program started again from its record.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) and reads what it answers, the cards and the record.
 * A program runs in a real child process.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inLanguage } from "@shared/i18n/current";
import { englishOf, said, wordSaid } from "@shared/i18n/said";
import { placementSnapshotSchema } from "@shared/placement";
import type { WorkShapeAsk } from "@shared/routingPolicy";
import { describe, expect, it, vi } from "vitest";
import {
  catalogLessRouter,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  type SetupExtras,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { modelReasonOf } from "../routing/modelReason";
import { forkChildProcess } from "../sql/forkChildProcess";
import { DecisionStore } from "../storage/decisionStore";
import type { TaskRecord } from "../storage/taskRecords";
import { queueWaitOf } from "../tasks/queueWait";
import { TaskService } from "../tasks/taskService";
import type { ReportDeclaration } from "../tasks/taskTurns";
import { NO_WORDS_FOR_THIS_TASK } from "./intentBrief";
import { ModelWaitError } from "./taskMoves";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

function gitIn(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();
}

// INF-799 piece 2, the captain's Approve and build on "Plan task-graph
// programs, typed results first": the runner files each part as a child
// task and each part's checked result resolves the script's await; the
// program returns its branch and typed result; a call past the bound the
// first mate proposed is held until the captain says so (answer "bounds").
describe("programs (INF-799 piece 2)", () => {
  const PROGRAM_WAIT = { timeout: 20_000, interval: 25 };
  const programProcess = forkChildProcess(
    fileURLToPath(new URL("../program/programProcess.ts", import.meta.url)),
  );
  /** What the finder part hands on: the files that render a result. */
  const FILES = {
    type: "object",
    required: ["files"],
    properties: { files: { type: "array", items: { type: "string" } } },
  };

  async function programHarness(
    script: string,
    bound: number,
    options: {
      startPolicy?: "when-ready" | "on-request";
      spawns?: { count: number };
      premium?: boolean;
      extras?: SetupExtras;
      /** Where the project lives, so its parts run on Automatic. */
      remote?: string;
      /** The model each part's stand-in session reports it runs on. */
      model?: { provider: string; id: string };
      /** The model the captain named for the task whose crewmate starts the program. */
      captainModel?: string;
      /** Files the project's default branch starts with, committed before it is adopted. */
      files?: Record<string, string>;
    } = {},
  ) {
    const crewmate = () => fakeCrewmate(options.model ? { model: options.model } : {});
    const sessions = [crewmate(), crewmate(), crewmate(), crewmate()];
    const counted = options.spawns;
    const harness = setup(sessions[0] as FakeCrewmate, {
      ...options.extras,
      crewmates: sessions.slice(1),
      programProcess: counted
        ? {
            spawn: () => {
              counted.count += 1;
              return programProcess.spawn();
            },
          }
        : programProcess,
    });
    const dir = scratchDir("infinitary-program-");
    execFileSync("git", ["-C", dir, "init", "--initial-branch=main"]);
    if (options.remote) execFileSync("git", ["-C", dir, "remote", "add", "origin", options.remote]);
    if (options.files) {
      for (const [file, text] of Object.entries(options.files))
        writeFileSync(join(dir, file), text);
      gitIn(dir, "add", ".");
      gitIn(dir, "commit", "-m", "chore: the project as it starts");
    }
    const { repo } = await harness.repos.setup({ kind: "adopt", path: dir, name: "meterlab" });
    const starter = options.captainModel
      ? harness.supervisor.intake.plan({
          title: "Audit the meter",
          intent: intentOf("Audit the meter; this should be done by a meter-9 crewmate."),
          repoId: repo.id,
          startPolicy: "on-request",
          shape: { override_model_id: options.captainModel },
        })
      : undefined;
    const program = harness.supervisor.intake.plan(
      {
        title: "Cap the meter's rendered results",
        intent: intentOf("Cap what the meter renders."),
        repoId: repo.id,
        startPolicy: options.startPolicy ?? "when-ready",
        shape: { program: { script, bound }, ...(options.premium ? { premium_ask: true } : {}) },
      },
      // Found on the starter's task as start_program links it.
      (filed) => {
        if (starter) harness.tasks.graph.link(filed.id, starter.id, "discovered-from", "crewmate");
      },
    );
    harness.supervisor.intake.graphChanged();
    const part = (call: number) =>
      vi.waitFor(() => {
        const found = harness.tasks.graph
          .children(program.id)
          .find((child) => child.shape?.program_part?.call === call);
        if (found?.status !== "active" || !sessions[call]?.promptCalls.length)
          throw new Error(`part ${call} has not started`);
        return found;
      }, PROGRAM_WAIT);
    const report = async (call: number, text: string, result?: Record<string, unknown>) => {
      const found = await part(call);
      const spec = harness.specs[call];
      await spec?.onReport?.(text, undefined, result ? { result } : undefined);
      sessions[call]?.emit({ type: "turn_end", taskId: found.id });
      sessions[call]?.finishPrompt();
      return found;
    };
    return { ...harness, open: harness.sessions.open, sessions, program, part, report, dir };
  }

  // INF-974: the selected level survives filing and the queued dispatch's classification.
  it("persists each script choice through dispatch without changing unchosen parts", async () => {
    const h = await programHarness(
      `
      for (const intelligence of ["low", "medium", "high", undefined]) {
        await task("Read the meter's existing output.", { intelligence });
      }
      return "read";
    `,
      4,
    );
    for (const [call, intelligence] of ["low", "medium", "high", undefined].entries()) {
      const part = await h.part(call);
      expect(part.shape?.program_part?.intelligence).toBe(intelligence);
      expect(part.difficulty).toBe(intelligence ?? "high");
      await h.report(call, "Read the output.");
    }
    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
  });

  it("refuses premium without consent and files it with the program's premium ask", async () => {
    const script = `await task("Investigate the meter.", { intelligence: "premium" }); return "checked";`;
    const denied = await programHarness(script, 1);
    await vi.waitFor(
      () => expect(denied.tasks.get(denied.program.id)?.status).toBe("dropped"),
      PROGRAM_WAIT,
    );
    expect(denied.tasks.graph.children(denied.program.id)).toEqual([]);
    expect(denied.ops.join(" ")).toContain(
      "the captain must request premium for the program first",
    );
    const allowed = await programHarness(script, 1, { premium: true });
    const part = await allowed.part(0);
    expect(part.shape).toMatchObject({
      premium_ask: true,
      program_part: { intelligence: "premium" },
    });
    expect(part.difficulty).toBe("premium");
    await allowed.report(0, "Checked the meter.");
    await vi.waitFor(
      () => expect(allowed.tasks.get(allowed.program.id)?.status).toBe("done"),
      PROGRAM_WAIT,
    );
  });

  // INF-7694 piece 2: a part runs on a model the captain named, routed as override_model_id (R0).
  describe("a part on a named model", () => {
    const usual = { provider: "openrouter", id: "meter-0" };
    const named = { provider: "openrouter", id: "meter-1" };
    const premium = { provider: "openrouter", id: "meter-9" };
    // The usual pick serves every level but premium; the named model sits at
    // low only, so only the name can route a medium-or-higher part onto it.
    const slotsFor = (model: { provider: string; id: string }) =>
      model.id === premium.id
        ? (["premium"] as const)
        : model.id === named.id
          ? (["low"] as const)
          : (["high", "medium"] as const);
    const router = (models: { provider: string; id: string }[]) => ({
      realRouter: (db: Parameters<typeof catalogLessRouter>[0]) =>
        catalogLessRouter(db, models, { slotsFor }),
    });

    it("files the part pinned to the model by key or id, starts it there by R0, and names it", async () => {
      const h = await programHarness(
        `await task("Read the meter.", { model: "openrouter/meter-1" });
         await task("Read the gauge.", { model: "meter-1" });
         return "read";`,
        2,
        { extras: router([usual, named]), model: named },
      );
      for (const [call, model] of ["openrouter/meter-1", "meter-1"].entries()) {
        const part = await h.part(call);
        expect(part.shape).toMatchObject({
          override_model_id: model,
          program_part: { model },
        });
        expect(part.shape?.program_part).not.toHaveProperty("intelligence");
        expect(
          new DecisionStore(h.db).routing({ taskIds: [part.id], chosen: true }).at(-1),
        ).toMatchObject({ rule: "R0", provider: named.provider, model: named.id });
        const reason = modelReasonOf(part, {
          decisions: new DecisionStore(h.db),
          pins: () => [],
          keyOf: (ref) => h.tasks.resolve(ref)?.key,
        });
        expect(reason).toMatchObject({ rule: "R0", named: true });
        expect(h.sessionSpecs.find((spec) => spec.owner === part.id)?.model).toEqual(named);
        await h.report(call, "Read it.");
      }
      await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    });

    it("refuses a model placed at premium without the program's premium ask, and files it with one", async () => {
      const script = `await task("Investigate the meter.", { model: "meter-9" }); return "checked";`;
      const denied = await programHarness(script, 1, { extras: router([usual, premium]) });
      await vi.waitFor(
        () => expect(denied.tasks.get(denied.program.id)?.status).toBe("dropped"),
        PROGRAM_WAIT,
      );
      expect(denied.tasks.graph.children(denied.program.id)).toEqual([]);
      expect(denied.ops.join(" ")).toContain(
        "names meter-9, which is placed at premium; the captain must request premium for the program first",
      );
      const allowed = await programHarness(script, 1, {
        premium: true,
        extras: router([usual, premium]),
        model: premium,
      });
      const part = await allowed.part(0);
      expect(part.shape).toMatchObject({
        override_model_id: "meter-9",
        program_part: { model: "meter-9" },
      });
      expect(
        new DecisionStore(allowed.db).routing({ taskIds: [part.id], chosen: true }).at(-1),
      ).toMatchObject({ rule: "R0", provider: premium.provider, model: premium.id });
      expect(allowed.sessionSpecs.find((spec) => spec.owner === part.id)?.model).toEqual(premium);
      await allowed.report(0, "Checked the meter.");
      await vi.waitFor(
        () => expect(allowed.tasks.get(allowed.program.id)?.status).toBe("done"),
        PROGRAM_WAIT,
      );
    });

    it("names a model only this Mac's account-less runtime serves in the part's routing record", async () => {
      const standalone = { provider: "fm-mock", id: "mock-1" };
      const h = await programHarness(
        `await task("Read the meter.", { model: "fm-mock/mock-1" }); return "read";`,
        1,
        {
          extras: { ...router([]), accountlessModels: () => [standalone] },
          model: standalone,
        },
      );
      const part = await h.part(0);
      expect(h.sessionSpecs.find((spec) => spec.owner === part.id)?.model).toEqual(standalone);
      expect(
        modelReasonOf(part, {
          decisions: new DecisionStore(h.db),
          pins: () => [],
          keyOf: (ref) => h.tasks.resolve(ref)?.key,
        }),
      ).toMatchObject({ rule: "R0", named: true });
      await h.report(0, "Read it.");
      await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    });

    it("records no account-less choice when the session opened on another model than the one named", async () => {
      const standalone = { provider: "fm-mock", id: "mock-1" };
      const h = await programHarness(
        `await task("Read the meter.", { model: "fm-mock/mock-1" }); return "read";`,
        1,
        {
          extras: { ...router([]), accountlessModels: () => [standalone] },
          model: { provider: "fm-mock", id: "mock-2" },
        },
      );
      const part = await h.part(0);
      expect(
        new DecisionStore(h.db)
          .routing({ taskIds: [part.id], chosen: true })
          .filter((row) => row.rule === "R0"),
      ).toEqual([]);
      await h.report(0, "Read it.");
      await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    });

    // INF-8592 finding 3 part 3: the audit task the captain named a premium model for had its
    // program's parts on that same model refused.
    it("starts a part on the premium model the captain named for the starter's task, and refuses another", async () => {
      const script = `await task("Investigate the meter.", { model: "meter-9" }); return "checked";`;
      for (const captainModel of ["meter-9", "openrouter/meter-9"]) {
        const h = await programHarness(script, 1, {
          extras: router([usual, premium]),
          model: premium,
          captainModel,
        });
        const part = await h.part(0);
        expect(part.shape).toMatchObject({ override_model_id: "meter-9" });
        expect(h.sessionSpecs.find((spec) => spec.owner === part.id)?.model).toEqual(premium);
        await h.report(0, "Checked the meter.");
        await vi.waitFor(
          () => expect(h.tasks.get(h.program.id)?.status).toBe("done"),
          PROGRAM_WAIT,
        );
      }
      const other = await programHarness(script, 1, {
        extras: router([usual, premium]),
        captainModel: "meter-1",
      });
      await vi.waitFor(
        () => expect(other.tasks.get(other.program.id)?.status).toBe("dropped"),
        PROGRAM_WAIT,
      );
      expect(other.tasks.graph.children(other.program.id)).toEqual([]);
    });

    // Outside issue #227 review: a custom server's model whose own id is a whole key
    // (fm-custom-.../openrouter/meter-9) is another offering than that key. The captain's
    // pick of the key consents to that key alone, and the key keeps its own levels.
    it("refuses a part naming another provider's premium model whose own id is the captain's key, and starts one naming the key", async () => {
      const custom = "fm-custom-0123456789abcdef";
      const collision = { provider: custom, id: "openrouter/meter-9" };
      const collisionLevels = (model: { provider: string; id: string }) =>
        model.provider === custom ? (["premium"] as const) : slotsFor(model);
      const extras = {
        realRouter: (db: Parameters<typeof catalogLessRouter>[0]) =>
          catalogLessRouter(db, [usual, named, premium, collision], {
            slotsFor: collisionLevels,
          }),
      };
      const other = await programHarness(
        `await task("Investigate the meter.", { model: "${custom}/openrouter/meter-9" }); return "checked";`,
        1,
        { extras, captainModel: "openrouter/meter-9" },
      );
      await vi.waitFor(
        () => expect(other.tasks.get(other.program.id)?.status).toBe("dropped"),
        PROGRAM_WAIT,
      );
      expect(other.tasks.graph.children(other.program.id)).toEqual([]);
      expect(other.ops.join(" ")).toContain(
        `names ${custom}/openrouter/meter-9, which is placed at premium`,
      );
      // The key meter-1 sits at low beside a premium custom model whose own id is that key.
      const lowCollision = { provider: custom, id: "openrouter/meter-1" };
      const keyed = await programHarness(
        `await task("Read the meter.", { model: "openrouter/meter-1" }); return "read";`,
        1,
        {
          extras: {
            realRouter: (db: Parameters<typeof catalogLessRouter>[0]) =>
              catalogLessRouter(db, [usual, named, lowCollision], { slotsFor: collisionLevels }),
          },
          model: named,
        },
      );
      const part = await keyed.part(0);
      expect(
        new DecisionStore(keyed.db).routing({ taskIds: [part.id], chosen: true }).at(-1),
      ).toMatchObject({ rule: "R0", provider: named.provider, model: named.id, named: true });
      expect(keyed.sessionSpecs.find((spec) => spec.owner === part.id)?.model).toEqual(named);
      await keyed.report(0, "Read it.");
      await vi.waitFor(
        () => expect(keyed.tasks.get(keyed.program.id)?.status).toBe("done"),
        PROGRAM_WAIT,
      );
    });

    // Outside issue #227 review: an own id two providers serve reaches both offerings, and the
    // captain's pick of one key consents to that offering alone. The part is filed, since its
    // name also reaches the consented offering, and the session waits when routing would open
    // it on the other.
    it("never opens a part on a premium offering the captain's pick does not reach, though its name reaches one that does", async () => {
      const custom = { provider: "fm-custom-0123456789abcdef", id: premium.id };
      const h = await programHarness(
        `await task("Investigate the meter.", { model: "meter-9" }); return "checked";`,
        1,
        {
          extras: {
            realRouter: (db: Parameters<typeof catalogLessRouter>[0]) =>
              catalogLessRouter(db, [usual, custom, premium], { slotsFor }),
          },
          captainModel: "openrouter/meter-9",
        },
      );
      const filed = await vi.waitFor(() => {
        const found = h.tasks.graph.children(h.program.id)[0];
        if (!found) throw new Error("the part is not filed yet");
        return found;
      }, PROGRAM_WAIT);
      await h.supervisor.starts.startQueuedNow(filed.key);
      await tick();
      const part = h.tasks.get(filed.id);
      expect(part?.shape?.placement_wait).toMatchObject({
        kind: "model",
        words: englishOf(said("placePremiumModelWait", { model: "meter-9" })),
      });
      expect(h.sessionSpecs.filter((spec) => spec.owner === filed.id)).toEqual([]);
    });

    it("never starts a waiting part whose model was moved to premium without the program's premium ask", async () => {
      // Filed while no computer serves its model, so it waits; then the
      // captain signs in to it and places it at premium.
      const served: { provider: string; id: string }[] = [usual];
      const levels = new Map<string, readonly ("premium" | "high" | "medium" | "low")[]>([
        [named.id, ["low"]],
      ]);
      const h = await programHarness(
        `await task("Read the meter.", { model: "openrouter/meter-1" }); return "read";`,
        1,
        {
          extras: {
            realRouter: (db) =>
              catalogLessRouter(db, served, {
                slotsFor: (model) => levels.get(model.id) ?? slotsFor(model),
              }),
          },
          model: named,
        },
      );
      const part = await vi.waitFor(() => {
        const found = h.tasks.graph.children(h.program.id)[0];
        if (!found?.shape?.placement_wait) throw new Error("the part is not waiting yet");
        return found;
      }, PROGRAM_WAIT);
      served.push(named);
      levels.set(named.id, ["premium"]);
      await h.supervisor.starts.startQueuedNow(part.key);
      await tick();
      expect(h.tasks.get(part.id)).toMatchObject({
        status: "open",
        shape: {
          placement_wait: {
            kind: "model",
            words: englishOf(said("placePremiumModelWait", { model: "openrouter/meter-1" })),
          },
        },
      });
      expect(h.sessionSpecs.filter((spec) => spec.owner === part.id)).toEqual([]);
      // Back below premium, the same part starts on its model.
      levels.set(named.id, ["low"]);
      await h.supervisor.starts.startQueuedNow(part.key);
      await tick();
      expect(h.tasks.get(part.id)?.status).toBe("active");
      expect(h.sessionSpecs.find((spec) => spec.owner === part.id)?.model).toEqual(named);
    });

    it("keeps a part's context restart waiting on its lane while its model sits at premium without the program's premium ask", async () => {
      const levels = new Map<string, readonly ("premium" | "high" | "medium" | "low")[]>([
        [named.id, ["low"]],
      ]);
      const h = await programHarness(
        `await task("Read the meter.", { model: "openrouter/meter-1" }); return "read";`,
        1,
        {
          extras: {
            realRouter: (db) =>
              catalogLessRouter(db, [usual, named], {
                slotsFor: (model) => levels.get(model.id) ?? slotsFor(model),
              }),
          },
          model: named,
        },
      );
      const part = await h.part(0);
      expect(h.sessionSpecs.filter((spec) => spec.owner === part.id)).toHaveLength(1);
      // The captain places the running part's model at premium; then its
      // conversation reaches the context limit and asks for a fresh one.
      levels.set(named.id, ["premium"]);
      h.sessions[0]?.emit({
        type: "turn_failed",
        taskId: part.id,
        error: "This request exceeds the context window.",
        contextOverflow: true,
      });
      h.sessions[0]?.emit({ type: "turn_end", taskId: part.id });
      h.sessions[0]?.finishPrompt();
      await tick();
      expect(h.sessionSpecs.filter((spec) => spec.owner === part.id)).toHaveLength(1);
      expect(h.tasks.get(part.id)?.status).toBe("active");
      // Back below premium, the lane's next pass opens the waiting restart fresh.
      levels.set(named.id, ["low"]);
      await h.supervisor.watch.sweepInbox(Date.now());
      await vi.waitFor(() => {
        const opened = h.sessionSpecs.filter((spec) => spec.owner === part.id);
        expect(opened).toHaveLength(2);
        expect(opened[1]?.model).toEqual(named);
        const shape = opened[1]?.shape;
        expect(shape?.turns === "rolling" && shape.record.resume).toBeUndefined();
      }, PROGRAM_WAIT);
    });

    // Outside issue #227 review: a running part's fresh conversation is checked on the offering
    // it would open, so the captain's pick of another provider's key with the same own id does not
    // let a restart open it once the captain places it at premium.
    it("keeps a part's context restart waiting when its own offering moves to premium and the captain's pick reaches only another", async () => {
      // Another provider's model with the same own id; a custom connection's model cannot
      // open a fresh conversation in this harness, which has no such connection.
      const other = { provider: "github-copilot", id: premium.id };
      const levels = new Map<string, readonly ("premium" | "high" | "medium" | "low")[]>([
        [`${other.provider}/${other.id}`, ["low"]],
      ]);
      const h = await programHarness(
        `await task("Investigate the meter.", { model: "meter-9" }); return "checked";`,
        1,
        {
          extras: {
            realRouter: (db: Parameters<typeof catalogLessRouter>[0]) =>
              catalogLessRouter(db, [usual, other, premium], {
                slotsFor: (model) => levels.get(`${model.provider}/${model.id}`) ?? slotsFor(model),
              }),
          },
          model: other,
          captainModel: "openrouter/meter-9",
        },
      );
      const part = await h.part(0);
      const opened = () => h.sessionSpecs.filter((spec) => spec.owner === part.id);
      expect(opened().map((spec) => spec.model)).toEqual([other]);
      levels.set(`${other.provider}/${other.id}`, ["premium"]);
      h.sessions[0]?.emit({
        type: "turn_failed",
        taskId: part.id,
        error: "This request exceeds the context window.",
        contextOverflow: true,
      });
      h.sessions[0]?.emit({ type: "turn_end", taskId: part.id });
      h.sessions[0]?.finishPrompt();
      await tick();
      expect(opened()).toHaveLength(1);
      expect(h.tasks.get(part.id)?.status).toBe("active");
      // Back below premium, the lane's next pass opens the waiting restart fresh on it.
      levels.set(`${other.provider}/${other.id}`, ["low"]);
      await h.supervisor.watch.sweepInbox(Date.now());
      await vi.waitFor(
        () => expect(opened().map((spec) => spec.model)).toEqual([other, other]),
        PROGRAM_WAIT,
      );
    });

    it("opens no new conversation for a part whose model sits at premium without the program's premium ask, by resume or a computer's reopen", async () => {
      const levels = new Map<string, readonly ("premium" | "high" | "medium" | "low")[]>([
        [named.id, ["low"]],
      ]);
      const h = await programHarness(
        `await task("Read the meter.", { model: "openrouter/meter-1" }); return "read";`,
        1,
        {
          extras: {
            realRouter: (db) =>
              catalogLessRouter(db, [usual, named], {
                slotsFor: (model) => levels.get(model.id) ?? slotsFor(model),
              }),
          },
          model: named,
        },
      );
      const part = await h.part(0);
      h.sessions[0]?.emit({ type: "turn_end", taskId: part.id });
      h.sessions[0]?.finishPrompt();
      await tick();
      expect(await h.supervisor.reopenModel(part.id, "mini", false)).not.toBe("wait");
      levels.set(named.id, ["premium"]);
      // A computer that reopens it after a restart is told to wait for a model.
      expect(await h.supervisor.reopenModel(part.id, "mini", false)).toBe("wait");
      // Let go there, the ordinary resume, which may open a new conversation
      // when its transcript cannot be reopened, waits instead of opening.
      h.supervisor.placedLetGo(part.id);
      const error = await h.supervisor.sessions.resumeTask(part.id).catch((caught) => caught);
      expect(error).toBeInstanceOf(ModelWaitError);
      expect(error.said).toEqual({
        m: "placePremiumModelWait",
        a: { model: "openrouter/meter-1" },
      });
      expect(h.sessionSpecs.filter((spec) => spec.owner === part.id)).toHaveLength(1);
      // Back below premium, it resumes its conversation on its model.
      levels.set(named.id, ["low"]);
      await h.supervisor.sessions.resumeTask(part.id);
      const opened = h.sessionSpecs.filter((spec) => spec.owner === part.id);
      expect(opened).toHaveLength(2);
      expect(opened[1]?.model).toEqual(named);
    });

    it("holds a part on Automatic whose model reaches premium, before a computer is chosen and while its session is set up", async () => {
      const served: { provider: string; id: string }[] = [usual];
      const levels = new Map<string, readonly ("premium" | "high" | "medium" | "low")[]>([
        [named.id, ["low"]],
      ]);
      // As Automatic does once asked: commit a pending reservation on this
      // computer, on the model the part's script named.
      let places = false;
      let order = 0;
      const reserve = (taskId: string) =>
        h.tasks.placement.commitPlacement(taskId, () =>
          placementSnapshotSchema.parse({
            version: 1,
            at: Date.parse("2026-11-29T18:00:00Z"),
            computerId: null,
            computerName: "This Mac",
            physicalComputerId: "c".repeat(64),
            orderId: `order-${++order}`,
            demand: { cpu: 0.5, memoryBytes: 2 * 1024 ** 3 },
            model: named,
            acceptedFallback: false,
            requirements: { tools: [] },
            candidateCount: 1,
            candidates: [],
          }),
        );
      const choose = vi.fn(async (record: TaskRecord) => {
        if (!places) return undefined;
        reserve(record.id);
        return {
          computerId: null,
          routed: { choice: named, bucket: "low" as const, rule: "R0" as const },
        };
      });
      // The session's setup can be held at its last step before the open.
      let setup: { reached: () => void; held: Promise<void> } | undefined;
      const h = await programHarness(
        `await task("Read the meter.", { model: "openrouter/meter-1" }); return "read";`,
        1,
        {
          extras: {
            realRouter: (db) =>
              catalogLessRouter(db, served, {
                slotsFor: (model) => levels.get(model.id) ?? slotsFor(model),
              }),
            automatic: { choose } as unknown as SetupExtras["automatic"],
            commitName: async () => {
              const holding = setup;
              setup = undefined;
              if (holding) {
                holding.reached();
                await holding.held;
              }
              return { name: "Crew", email: "crew@example.com" };
            },
          },
          remote: "https://github.com/o/meterlab.git",
          model: named,
        },
      );
      const part = await vi.waitFor(() => {
        const found = h.tasks.graph.children(h.program.id)[0];
        if (!found?.shape?.placement_wait) throw new Error("the part is not waiting yet");
        return found;
      }, PROGRAM_WAIT);
      const premiumWait = {
        kind: "model",
        words: englishOf(said("placePremiumModelWait", { model: "openrouter/meter-1" })),
      };
      // At premium before the start: Automatic is never asked for a computer to reserve.
      served.push(named);
      levels.set(named.id, ["premium"]);
      places = true;
      const asked = choose.mock.calls.length;
      await h.supervisor.starts.startQueuedNow(part.key);
      await tick();
      expect(choose).toHaveBeenCalledTimes(asked);
      expect(h.tasks.get(part.id)).toMatchObject({
        status: "open",
        placement: null,
        shape: { placement_wait: premiumWait },
      });
      expect(h.sessionSpecs.filter((spec) => spec.owner === part.id)).toEqual([]);
      // Placed at premium while its session is set up, after Automatic
      // reserved this computer: nothing opens and the reservation ends.
      levels.set(named.id, ["low"]);
      let reached!: () => void;
      const atSetup = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let release!: () => void;
      setup = {
        reached,
        held: new Promise<void>((resolve) => {
          release = resolve;
        }),
      };
      const starting = h.supervisor.starts.startQueuedNow(part.key);
      await atSetup;
      expect(h.tasks.get(part.id)?.placement?.reservation).toBe("pending");
      levels.set(named.id, ["premium"]);
      release();
      await starting;
      await tick();
      expect(choose).toHaveBeenCalledTimes(asked + 1);
      expect(h.tasks.get(part.id)).toMatchObject({
        status: "open",
        placement: { reservation: "ended" },
        shape: { placement_wait: premiumWait },
      });
      expect(h.tasks.placement.pendingPlacements()).toEqual([]);
      // The captain's choice on the review: the wait reads in the person's
      // language on the tile, in Activity and on the timeline.
      const fact = { m: "placePremiumModelWait", a: { model: "openrouter/meter-1" } };
      const german =
        "Wartet: openrouter/meter-1, das für diese Aufgabe genannte Modell, liegt jetzt auf Premium, und Premium wurde nicht angefragt. Bestehende Arbeit bleibt, wo sie begonnen hat.";
      const held = h.tasks.get(part.id) as TaskRecord;
      expect(held.shape?.placement_wait?.said).toEqual(fact);
      const tile = inLanguage("de", () => queueWaitOf(held, [], []));
      expect(tile?.line).toMatch(new RegExp(`^${german.replace(/[.]/g, "\\.")} · seit `));
      expect(tile?.said).toEqual(fact);
      const note = h.events.findLast(
        (event) => event.type === "firstmate_note" && event.taskId === part.id,
      );
      expect(note?.type === "firstmate_note" && note.said).toEqual({
        m: "placeTaskWait",
        a: { title: part.title, wait: fact },
      });
      expect(
        inLanguage("de", () => note?.type === "firstmate_note" && note.said && wordSaid(note.said)),
      ).toBe(`„${part.title}“: ${german}`);
      expect(
        h.tasks
          .timeline(part.id)
          .findLast(
            (event) => event.kind === "status" && event.text === held.shape?.placement_wait?.words,
          )?.data,
      ).toMatchObject({ said: fact });
      expect(h.sessionSpecs.filter((spec) => spec.owner === part.id)).toEqual([]);
      expect(h.workspace.removeTaskWorktree).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: part.id }),
      );
      // A reservation Automatic committed before a quit, whose preparation
      // never began, ends at the next start's hold and keeps its computer.
      const recovered = reserve(part.id);
      expect(recovered?.reservation).toBe("pending");
      await h.supervisor.starts.startQueuedNow(part.key);
      await tick();
      expect(choose).toHaveBeenCalledTimes(asked + 1);
      expect(h.tasks.get(part.id)).toMatchObject({
        status: "open",
        deviceId: null,
        placement: {
          reservation: "ended",
          snapshot: { orderId: recovered?.snapshot.orderId, computerName: "This Mac" },
        },
      });
      expect(h.tasks.placement.pendingPlacements()).toEqual([]);
      // Back below premium, the same part starts on its model.
      levels.set(named.id, ["low"]);
      await h.supervisor.starts.startQueuedNow(part.key);
      await tick();
      expect(h.tasks.get(part.id)?.status).toBe("active");
      expect(h.sessionSpecs.find((spec) => spec.owner === part.id)?.model).toEqual(named);
    });

    it("waits for a named model no computer serves, never starting the part on another", async () => {
      const h = await programHarness(
        `await task("Read the meter.", { model: "openrouter/meter-1" }); return "read";`,
        1,
        { extras: router([usual]) },
      );
      const part = await vi.waitFor(() => {
        const found = h.tasks.graph.children(h.program.id)[0];
        if (!found?.shape?.placement_wait) throw new Error("the part is not waiting yet");
        return found;
      }, PROGRAM_WAIT);
      expect(part.status).toBe("open");
      expect(part.shape?.placement_wait).toMatchObject({ kind: "model" });
      expect(h.sessions.every((session) => session.promptCalls.length === 0)).toBe(true);
      expect(h.ops.filter((op) => op.includes(`queued task ${part.id}`))).toEqual([
        expect.stringContaining("was asked to run on openrouter/meter-1"),
      ]);
    });
  });

  it("files each task() call as a part, resolves its await with the part's result, and returns the program's result and branch", async () => {
    const h = await programHarness(
      `
      const found = await task("Find where the meter renders a result.", { label: "find", schema: ${JSON.stringify(FILES)} });
      const capped = await Promise.all(found.files.map((file) => task("Cap the result rendered in " + file + ".", { after: ["find"] })));
      return { files: found.files, capped, branch: "part 2" };
      `,
      3,
    );
    const finder = await h.part(0);
    expect(finder).toMatchObject({
      parentId: h.program.id,
      // Captain's program naming fix: the label is the title, not the instructions.
      title: "find",
      intent: { goal: "Find where the meter renders a result." },
    });
    expect(finder.shape).toMatchObject({ internal_step: true, result_schema: FILES });
    // The part carries no words of the captain's: its own goal is its ask, and it is told how a part ships.
    expect(h.sessions[0]?.promptCalls[0]).toContain(NO_WORDS_FOR_THIS_TASK);
    expect(h.sessions[0]?.promptCalls[0]).not.toContain("Cap what the meter renders.");
    expect(h.sessions[0]?.promptCalls[0]).toContain(
      `Program part: this task is one part of the program ${h.program.key} "Cap the meter's rendered results"`,
    );
    const files = ["src/meter.ts", "src/gauge.ts"];
    await h.report(0, "Found two renderers.", { files });
    // The program reads the answer: no wake, and the part closes done, answered.
    await vi.waitFor(() => expect(h.tasks.get(finder.id)?.status).toBe("done"), PROGRAM_WAIT);
    expect(h.sorts.find((sort) => sort.taskId === finder.id)?.rule).toBe("program-part");
    expect(h.ops.filter((line) => line.includes(finder.id))).toEqual([]);

    // Both capping parts run at once, each waiting on the finder's result.
    const meter = await h.part(1);
    const gauge = await h.part(2);
    // Unlabelled calls keep the runner's default names, not their prompts.
    expect([meter.title, gauge.title]).toEqual(["part 2", "part 3"]);
    expect(h.events).toContainEqual({
      type: "firstmate_note",
      text: `The program "${h.program.title}" (${h.program.key}) filed part ${finder.key}: "${finder.title}".`,
    });
    expect(h.tasks.graph.blockers(meter.id).map((row) => row.id)).toEqual([finder.id]);
    await h.report(2, "Capped src/gauge.ts at 4 KiB.");
    await h.report(1, "Capped src/meter.ts at 4 KiB.");

    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    const result = {
      files,
      capped: ["Capped src/meter.ts at 4 KiB.", "Capped src/gauge.ts at 4 KiB."],
      branch: "part 2",
    };
    expect(h.tasks.latestResult(h.program.id)?.value).toEqual(result);
    const ended = h.ops.find((line) => line.includes(`the program on task ${h.program.key}`)) ?? "";
    expect(ended).toContain("finished after 3 parts.");
    expect(ended).toContain(JSON.stringify(result));
    // The branch is the part the script returned by label, not the last to finish (captain, F5).
    expect(ended).toContain(`Its branch is ${meter.key}'s last commit`);
    expect(ended).not.toContain(gauge.key);
  });

  it("holds a call past the proposed bound, telling the first mate once, and goes on when the bound is raised", async () => {
    const h = await programHarness(
      `
      for (const file of ["meter.ts", "gauge.ts"]) await task("Cap the result rendered in " + file + ".");
      return "capped";
      `,
      1,
    );
    await h.report(0, "Capped meter.ts.");
    await vi.waitFor(
      () =>
        expect(h.ops.some((line) => line.includes("reached its bound of 1 task() calls"))).toBe(
          true,
        ),
      PROGRAM_WAIT,
    );
    const bound = h.ops.filter((line) => line.includes("reached its bound of"));
    expect(bound).toHaveLength(1);
    expect(bound[0]).toContain(
      "on the captain's words raise it with update_task program_bound, or drop the program",
    );
    expect(h.tasks.graph.children(h.program.id)).toHaveLength(1);
    expect(h.tasks.updateFields(h.program.id, { programBound: 2 }, "firstmate")).toEqual([
      "bound 2",
    ]);
    await h.report(1, "Capped gauge.ts.");
    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    expect(h.tasks.latestResult(h.program.id)?.value).toEqual({ value: "capped" });
    // A script that returns no branch leaves nothing to ship; the host picks no part for it (captain, F5).
    const ended = h.ops.find((line) => line.includes("finished after 2 parts.")) ?? "";
    expect(ended).toContain("Its script returned no branch, so there is nothing to ship.");
    expect(ended).not.toContain("Its branch is");
  });

  it("fails a program whose returned branch names no part that finished done", async () => {
    const h = await programHarness(
      `
      await task("Cap the meter.", { label: "cap" });
      return { branch: "ship" };
      `,
      1,
    );
    await h.report(0, "Capped the meter.");
    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("dropped"), PROGRAM_WAIT);
    const ended = h.ops.find((line) => line.includes(`the program on task ${h.program.key}`)) ?? "";
    expect(ended).toContain(
      'its script returned branch "ship", which names no part\'s label that finished done',
    );
  });

  it.each([
    ["a null", null],
    ["an empty", ""],
  ])(
    "reads %s returned branch as no branch, keeping the result (captain's N2 answer)",
    async (_name, empty) => {
      const h = await programHarness(
        `
      await task("Cap the meter.", { label: "cap" });
      return { capped: 1, branch: ${JSON.stringify(empty)} };
      `,
        1,
      );
      await h.report(0, "Capped the meter.");
      await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
      expect(h.tasks.latestResult(h.program.id)?.value).toEqual({ capped: 1, branch: empty });
      const ended =
        h.ops.find((line) => line.includes(`the program on task ${h.program.key}`)) ?? "";
      expect(ended).toContain("Its script returned no branch, so there is nothing to ship.");
    },
  );

  it("finishes once with one process when its end drops a part it never waited for (F3)", async () => {
    const spawns = { count: 0 };
    const h = await programHarness(
      `
      const meter = task("Cap the meter.");
      task("Cap the gauge.");
      return await meter;
      `,
      2,
      { spawns },
    );
    await h.part(1);
    await h.report(0, "Capped the meter.");
    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    const gauge = h.tasks.graph
      .children(h.program.id)
      .find((part) => part.shape?.program_part?.call === 1);
    expect(gauge?.status).toBe("dropped");
    // The dropped part's close swept the graph while the program finished: no second runner.
    await tick();
    expect(spawns.count).toBe(1);
    expect(
      h.ops.filter((line) => line.includes(`the program on task ${h.program.key}`)),
    ).toHaveLength(1);
  });

  // INF-2037: a user's loop program ended and dropped two tasks the first
  // mate had filed under it, which were not its parts.
  it("drops only its own parts at its end, leaving a task filed under it running", async () => {
    const h = await programHarness(`return await task("Cap the meter.");`, 1);
    const part = await h.part(0);
    const { taskId: other, started } = await h.supervisor.intake.commission({
      title: "Write the gauge's docs",
      intent: intentOf("Document the gauge."),
      parent: h.program.key,
    });
    await started;
    expect(h.tasks.get(other)).toMatchObject({ parentId: h.program.id, status: "active" });
    await h.report(0, "Capped the meter.");
    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    expect(h.tasks.get(part.id)?.status).toBe("done");
    expect(h.tasks.get(other)?.status).toBe("active");
    expect(
      h.tasks
        .timeline(other)
        .map((event) => event.text)
        .join(" "),
    ).not.toContain("its program ended");
  });

  // INF-2037: the user's last loop round reported that its checks were still
  // running, with a check-back, and the app took that report as its answer.
  it("reads a part's check-back report as progress, and its later report as the answer", async () => {
    const ROUND = {
      type: "object",
      required: ["done"],
      properties: { done: { type: "boolean" } },
    };
    const h = await programHarness(
      `return await task("Run the meter's checks.", { schema: ${JSON.stringify(ROUND)} });`,
      1,
    );
    const part = await h.part(0);
    const crewmate = h.sessions[0] as FakeCrewmate;
    const turn = async (text: string, declared: ReportDeclaration) => {
      const prompts = crewmate.promptCalls.length;
      await h.supervisor.steer.steerCrewmate(
        part.id,
        "The app woke you: look at the meter's checks.",
      );
      await vi.waitFor(() => expect(crewmate.promptCalls.length).toBeGreaterThan(prompts));
      await h.specs[0]?.onReport?.(text, undefined, declared);
      crewmate.emit({ type: "turn_end", taskId: part.id });
      crewmate.finishPrompt();
      await tick();
    };
    const checkBack = { minutes: 10, waitingFor: "the meter's checks" };
    // A part with a result shape sends its progress without a result.
    await h.specs[0]?.onReport?.("The checks are still running.", undefined, { checkBack });
    crewmate.emit({ type: "turn_end", taskId: part.id });
    crewmate.finishPrompt();
    await tick();
    expect(h.tasks.get(part.id)?.status).toBe("active");
    expect(h.tasks.get(h.program.id)?.status).toBe("open");
    // A result beside a check-back is still progress: the work is not over.
    await turn("Still running.", { result: { done: false }, checkBack });
    expect(h.tasks.get(part.id)?.status).toBe("active");
    expect(h.sorts.filter((sort) => sort.taskId === part.id)).toHaveLength(2);
    expect(h.sorts.map((sort) => sort.rule)).not.toContain("program-part");
    await turn("The checks passed.", { result: { done: true } });
    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    expect(h.tasks.latestResult(h.program.id)?.value).toEqual({ done: true });
  });

  async function unstartedPart() {
    const h = await programHarness(`return await task("Cap the meter.");`, 1);
    h.open.mockRejectedValueOnce(new Error("the provider did not answer"));
    const part = await vi.waitFor(() => {
      const found = h.tasks.graph.children(h.program.id)[0];
      if (
        !found ||
        !h.tasks.timeline(found.id).some((event) => event.text.includes("could not start"))
      )
        throw new Error("the part has not been returned to the queue");
      return found;
    }, PROGRAM_WAIT);
    expect(h.tasks.get(part.id)?.status).toBe("open");
    return { h, part };
  }

  it("keeps running when its drop is refused for a part that has not started (F8)", async () => {
    const { h, part } = await unstartedPart();
    expect(h.supervisor.intake.dropTask(h.program.key, { reason: "changed course" })).toMatch(
      /^Cannot close/,
    );
    expect(h.tasks.get(h.program.id)?.status).toBe("open");
    expect(await h.supervisor.starts.startQueuedNow(part.key)).toContain(
      `${part.key} "${part.title}" is starting.`,
    );
    await vi.waitFor(() => expect(h.tasks.get(part.id)?.status).toBe("active"), PROGRAM_WAIT);
    // The failed open took the first crewmate spec; the started crewmate's is the last.
    await h.specs.at(-1)?.onReport?.("Capped the meter.");
    h.sessions[0]?.emit({ type: "turn_end", taskId: part.id });
    h.sessions[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    expect(h.tasks.latestResult(h.program.id)?.value).toEqual({
      value: "Capped the meter.",
    });
  });

  it("stops on a confirmed drop of a part that has not started (F8)", async () => {
    const { h, part } = await unstartedPart();
    expect(
      h.supervisor.intake.dropTask(h.program.key, { reason: "changed course", confirm: true }),
    ).toMatch(/^Dropped/);
    expect(h.tasks.get(h.program.id)?.status).toBe("dropped");
    expect(h.tasks.get(part.id)?.status).toBe("dropped");
  });

  it("starts an on-request program on Start, and runs it again from its record after a quit (F1)", async () => {
    const h = await programHarness(`return await task("Cap the meter.");`, 1, {
      startPolicy: "on-request",
    });
    await tick();
    expect(h.tasks.graph.children(h.program.id)).toHaveLength(0);
    expect(await h.supervisor.starts.startQueuedNow(h.program.key)).toBe(
      `Started ${h.program.key} "Cap the meter's rendered results".`,
    );
    expect(h.tasks.get(h.program.id)).toMatchObject({ status: "open" });
    expect(h.tasks.starts.programStarted(h.program.id)).toBe(true);
    // No crewmate holds a program: its start is not the crewmate fact that draws the Crewmate tab (INF-866 N3).
    expect(h.tasks.get(h.program.id)?.startedAt).toBeNull();
    const part = await h.part(0);
    // The part reports, and the app quits before the program reads it.
    h.tasks.turns.recordReport(part.id, { text: "Capped the meter." });
    await h.supervisor.disposeAll();

    const restartedTasks = new TaskService({ db: h.db, strict: true });
    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      vi.fn(async () => fakeCrewmate()),
      {
        tasks: restartedTasks,
        programProcess,
      },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    try {
      restarted.intake.graphChanged();
      await vi.waitFor(
        () => expect(restartedTasks.get(h.program.id)?.status).toBe("done"),
        PROGRAM_WAIT,
      );
      expect(restartedTasks.latestResult(h.program.id)?.value).toEqual({
        value: "Capped the meter.",
      });
      expect(restartedTasks.graph.children(h.program.id)).toHaveLength(1);
    } finally {
      await restarted.disposeAll();
    }
  });

  // The two combining tests each chain real git through a program: 2.3 and
  // 2.6 s on the Linux check's fastest run, so five times that rounded up
  // to a whole 5 s (docs/test-cohorts.md, "Budgets").
  const COMBINE_BUDGET = 15_000;

  // INF-10622 part combine-parts, the captain's Approve and build: a part
  // from two or more labels waits for each, starts at the branch work goes
  // into and brings each part's saved work in as one commit of its own,
  // whichever default-branch version the part began at.
  it(
    "combines two parts begun at two default-branch versions into one commit each, leaving out one with nothing saved",
    async () => {
      const h = await programHarness(
        `
      await task("Cap the meter.", { label: "meter" });
      await task("Cap the gauge.", { label: "gauge" });
      await task("Look over the dial.", { label: "dial" });
      return { combined: await task("Combine the caps.", { label: "both", from: ["meter", "gauge", "dial"] }), branch: "both" };
      `,
        4,
        {
          extras: { realWorkspace: true },
          files: {
            "meter.ts": "export const meter = 1;\n",
            "gauge.ts": "export const gauge = 1;\n",
          },
        },
      );
      const meter = await h.part(0);
      const v1 = gitIn(h.dir, "rev-parse", "main");
      expect(gitIn(meter.worktreeDir, "rev-parse", "HEAD")).toBe(v1);
      writeFileSync(join(meter.worktreeDir, "meter.ts"), "export const meter = 2;\n");
      gitIn(meter.worktreeDir, "commit", "-am", "feat: cap the meter");
      const meterCap = gitIn(meter.worktreeDir, "rev-parse", "HEAD");
      // The default branch moves on before the next part begins.
      writeFileSync(join(h.dir, "readme.md"), "Meter lab.\n");
      gitIn(h.dir, "add", "readme.md");
      gitIn(h.dir, "commit", "-m", "docs: name the lab");
      const v2 = gitIn(h.dir, "rev-parse", "main");
      await h.report(0, "Capped the meter.");
      const gauge = await h.part(1);
      expect(gitIn(gauge.worktreeDir, "rev-parse", "HEAD")).toBe(v2);
      writeFileSync(join(gauge.worktreeDir, "gauge.ts"), "export const gauge = 2;\n");
      gitIn(gauge.worktreeDir, "commit", "-am", "feat: cap the gauge");
      const gaugeCap = gitIn(gauge.worktreeDir, "rev-parse", "HEAD");
      await h.report(1, "Capped the gauge.");
      // The dial's part commits nothing, so it saves nothing to bring in.
      const dial = await h.part(2);
      // Both caps are saved home on their kept refs before the combining part starts.
      for (const part of [meter, gauge])
        await vi.waitFor(
          () => expect(h.tasks.get(part.id)?.workspaceState).toBe("removed"),
          PROGRAM_WAIT,
        );
      const saved = (part: { id: string }) =>
        h.tasks
          .timeline(part.id)
          .map((event) => (event.data as { saved?: { sha?: string } } | null)?.saved?.sha)
          .find(Boolean) as string;
      const [meterSaved, gaugeSaved] = [saved(meter), saved(gauge)];
      // Each save holds that part's own commit.
      expect(gitIn(h.dir, "merge-base", "--is-ancestor", meterCap, meterSaved)).toBe("");
      expect(gitIn(h.dir, "merge-base", "--is-ancestor", gaugeCap, gaugeSaved)).toBe("");
      await h.report(2, "The dial needs no cap.");

      const both = await h.part(3);
      expect(both.shape?.merge_from).toEqual([meter.key, gauge.key, dial.key]);
      expect(both.shape).not.toHaveProperty("branch_from");
      expect(
        h.tasks.graph
          .blockers(both.id)
          .map((row) => row.id)
          .sort(),
      ).toEqual([meter.id, gauge.id, dial.id].sort());
      // It starts at the branch work goes into as it stands, not at any part's commit.
      expect(gitIn(both.worktreeDir, "rev-parse", "HEAD")).toBe(v2);
      const brief = h.sessions[3]?.promptCalls[0] ?? "";
      expect(brief).toContain(
        `Bring in each part's work in this order, each as one commit of its own that names the part, for example git merge --squash <commit> and then git commit: 1. ${meter.key} "meter": ${meterSaved}; 2. ${gauge.key} "gauge": ${gaugeSaved}.`,
      );
      expect(brief).toContain(
        `Left out, with nothing to bring in: ${dial.key} "dial" closed with no saved work.`,
      );

      // What the brief asks, as a crewmate runs it: each part one commit of its own.
      for (const [commit, subject] of [
        [meterSaved, "feat: bring in the meter's cap"],
        [gaugeSaved, "feat: bring in the gauge's cap"],
      ] as const) {
        gitIn(both.worktreeDir, "merge", "--squash", commit);
        gitIn(both.worktreeDir, "commit", "-m", subject);
      }
      const changed = (rev: string) =>
        gitIn(both.worktreeDir, "diff-tree", "--no-commit-id", "--name-only", "-r", rev);
      expect([changed("HEAD~1"), changed("HEAD")]).toEqual(["meter.ts", "gauge.ts"]);
      expect(gitIn(both.worktreeDir, "rev-parse", "HEAD~2")).toBe(v2);
      expect(readFileSync(join(both.worktreeDir, "meter.ts"), "utf8")).toBe(
        "export const meter = 2;\n",
      );
      expect(readFileSync(join(both.worktreeDir, "gauge.ts"), "utf8")).toBe(
        "export const gauge = 2;\n",
      );
      expect(readFileSync(join(both.worktreeDir, "readme.md"), "utf8")).toBe("Meter lab.\n");
      await h.report(3, "Combined the caps.");
      await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
    },
    COMBINE_BUDGET,
  );

  // INF-10622 part combine-parts: every label in from is waited on as after
  // is, a single label included, and a part already dropped when the
  // combining part is filed holds nothing to wait for and is left out.
  it(
    "waits on a single from part, and combines without waiting on a part dropped before it was filed",
    async () => {
      const h = await programHarness(
        `
      const meter = task("Cap the meter.", { label: "meter" });
      const polish = task("Polish the meter.", { label: "polish", from: "meter" });
      await meter;
      await polish;
      const gauge = await task("Cap the gauge.", { label: "gauge" });
      return { gauge, combined: await task("Combine the caps.", { label: "both", from: ["polish", "gauge"] }), branch: "both" };
      `,
        4,
        { extras: { realWorkspace: true }, files: { "meter.ts": "export const meter = 1;\n" } },
      );
      const meter = await h.part(0);
      const polishFiled = await vi.waitFor(() => {
        const found = h.tasks.graph
          .children(h.program.id)
          .find((child) => child.shape?.program_part?.call === 1);
        if (!found) throw new Error("polish is not filed");
        return found;
      }, PROGRAM_WAIT);
      expect(polishFiled.shape?.branch_from).toBe(meter.key);
      expect(h.tasks.graph.blockers(polishFiled.id).map((row) => row.id)).toEqual([meter.id]);
      writeFileSync(join(meter.worktreeDir, "meter.ts"), "export const meter = 2;\n");
      gitIn(meter.worktreeDir, "commit", "-am", "feat: cap the meter");
      await h.report(0, "Capped the meter.");
      const polish = await h.part(1);
      writeFileSync(join(polish.worktreeDir, "meter.ts"), "export const meter = 3;\n");
      gitIn(polish.worktreeDir, "commit", "-am", "feat: polish the meter");
      await h.report(1, "Polished the meter.");
      const gauge = await h.part(2);
      // The first mate discards the gauge's part while it runs: the script reads null.
      expect(
        (await h.supervisor.settling.settle.settleTaskDetailed(gauge.id, "discard", true)).ok,
      ).toBe(true);
      await vi.waitFor(() => expect(h.tasks.get(gauge.id)?.status).toBe("dropped"), PROGRAM_WAIT);
      await vi.waitFor(
        () => expect(h.tasks.get(polish.id)?.workspaceState).toBe("removed"),
        PROGRAM_WAIT,
      );
      const both = await h.part(3);
      expect(both.shape?.merge_from).toEqual([polish.key, gauge.key]);
      expect(h.tasks.graph.blockers(both.id).map((row) => row.id)).toEqual([polish.id]);
      const brief = h.sessions[3]?.promptCalls[0] ?? "";
      expect(brief).toMatch(new RegExp(`git commit: 1\\. ${polish.key} "polish": [0-9a-f]{40}\\.`));
      expect(brief).toContain(
        `Left out, with nothing to bring in: ${gauge.key} "gauge" was dropped.`,
      );
      await h.report(3, "Combined the caps.");
      await vi.waitFor(() => expect(h.tasks.get(h.program.id)?.status).toBe("done"), PROGRAM_WAIT);
      expect(h.tasks.latestResult(h.program.id)?.value).toEqual({
        gauge: null,
        combined: "Combined the caps.",
        branch: "both",
      });
    },
    COMBINE_BUDGET,
  );

  // INF-8592 finding 3 part 1: the captain asked why a program needed a project; its parts
  // run in working copies of the default workspace instead.
  it("files a program outside a project, for the default workspace", () => {
    const { supervisor, tasks } = setup(fakeCrewmate(), { programProcess });
    const filed = supervisor.intake.plan({
      title: "Cap results",
      intent: intentOf("Cap them."),
      shape: { program: { script: "return 1;", bound: 1 } } satisfies WorkShapeAsk,
    });
    expect(tasks.list().map((row) => row.id)).toEqual([filed.id]);
    expect(tasks.get(filed.id)).toMatchObject({ repoId: null, shape: { program: { bound: 1 } } });
  });
});
