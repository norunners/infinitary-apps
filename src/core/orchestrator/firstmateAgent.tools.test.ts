import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runsHereOnly } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import {
  decodeContext,
  fakeClockEachTest,
  setup,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import { firstmateSeat, firstmateTools } from "../../../tests/helpers/firstmateTools";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { readTaskQueryText } from "../../../tests/helpers/taskQueryText";
import {
  ANTIGRAVITY_CONTROL_PROFILE,
  ANTIGRAVITY_TOOL_ANSWER_WHOLE,
} from "../antigravity/antigravitySession";
import { crewmateHandoverDir } from "../paths";
import { toolsFingerprint } from "../pi/piResources";
import { piToolsOf } from "../pi/toolSpec";
import { parseAnswerPage } from "../session/answerPages";
import { FIRSTMATE_TOOLS } from "../session/tools";
import { CardStore } from "../storage/cardStore";
import { keepHandoverFiles } from "../tasks/handoverFiles";
import { seedTask } from "../tasks/seedTask";
import { queryTasks, taskResolutionBody } from "../tasks/taskQuery";
import { formatFlagshipError } from "./firstmateSeat";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/**
 * A start the first mate's tool answered before it ran (INF-3060) has run:
 * its crewmate holds it and the start it published is over.
 */
async function startedBehind(
  tasks: ReturnType<typeof setup>["tasks"],
  taskId: string,
): Promise<void> {
  await vi.waitFor(() => {
    expect(tasks.get(taskId)?.status).toBe("active");
    expect(tasks.starts.startAttemptOf(taskId)).toBeUndefined();
  });
}

describe("the Firstmate's served tool surface", () => {
  it("serves the Pi seat the whole tool set", async () => {
    const served = piToolsOf(await firstmateTools());
    expect(served.map((tool) => tool.name)).toEqual(FIRSTMATE_TOOLS.map((tool) => tool.name));
  });

  it("stamps a fingerprint that moves with any tool's name, description or schema", async () => {
    // What the model is offered is contract text too (R2 provenance), so
    // the stamp's fingerprint changes whenever one word of it does - no
    // number to move by hand, and none for two changes to collide on.
    type Surface = { name: string; description: string; parameters: unknown }[];
    const served: Surface = piToolsOf(await firstmateTools()).map(
      ({ name, description, parameters }) => ({ name, description, parameters }),
    );
    const fingerprint = toolsFingerprint(served);
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(toolsFingerprint(structuredClone(served))).toBe(fingerprint);
    const edited = (edit: (tool: Surface[number]) => void) => {
      const copy = structuredClone(served);
      const tool = copy.find((candidate) => candidate.name === "close_card");
      if (!tool) throw new Error("close_card is not served");
      edit(tool);
      return toolsFingerprint(copy);
    };
    expect(edited((tool) => (tool.name = "close_card_again"))).not.toBe(fingerprint);
    expect(edited((tool) => (tool.description = `${tool.description} Always.`))).not.toBe(
      fingerprint,
    );
    expect(
      edited((tool) => {
        const parameters = tool.parameters as { properties: Record<string, unknown> };
        parameters.properties.extra = { type: "string" };
      }),
    ).not.toBe(fingerprint);
    expect(toolsFingerprint([...served].reverse())).not.toBe(fingerprint);
  });

  // INF-8950 finding 1: on Antigravity the first mate read a cut middle of
  // long answers. A seat pages inside what its client says it takes whole.
  it("pages a long task list inside the Antigravity client's whole answer, read in one round of calls", async () => {
    const { tools, tasks } = await firstmateSeat({ controlProfile: ANTIGRAVITY_CONTROL_PROFILE });
    for (let index = 0; index < 60; index += 1) {
      seedTask(tasks, {
        id: `harbour-${index}`,
        title: `Chart the harbour soundings for berth ${index}`,
        status: "queued",
      });
    }
    const run = (name: string, params: unknown) => {
      const tool = tools.find((each) => each.name === name);
      if (!tool) throw new Error(`${name} is not served`);
      return tool.run(params);
    };
    const firstText = (await run("tasks", { limit: 60 })).text;
    expect(Buffer.byteLength(firstText)).toBeLessThanOrEqual(ANTIGRAVITY_TOOL_ANSWER_WHOLE);
    const first = parseAnswerPage(firstText);
    if (!first) throw new Error("the first page has no page line");
    // One round of calls, as the first page's list allows.
    const rest = await Promise.all(
      first.pageOffsets.map((offset) => run("read_more", { answer: first.answer, offset })),
    );
    for (const each of rest) {
      expect(Buffer.byteLength(each.text)).toBeLessThanOrEqual(ANTIGRAVITY_TOOL_ANSWER_WHOLE);
    }
    const pages = [first, ...rest.map((each) => parseAnswerPage(each.text))];
    expect(pages.length).toBeGreaterThan(1);
    const whole = pages.map((each) => each?.text).join("");
    expect(whole).toMatch(/^60 of 60 matching tasks:/);
    for (let index = 0; index < 60; index += 1) {
      expect(whole).toContain(`Chart the harbour soundings for berth ${index}"`);
    }
  });
});

describe("formatFlagshipError", () => {
  it("names the catalog provider and model id", () => {
    expect(
      formatFlagshipError(
        { provider: "xai", id: "grok-4.6" },
        "Response incomplete: max_time_limit",
      ),
    ).toBe("Grok grok-4.6: Response incomplete: max_time_limit");
    expect(
      formatFlagshipError(
        { provider: "xai", id: "grok-4.6" },
        "Error Code null: Internal error during token generation",
      ),
    ).toBe("Grok grok-4.6: Error Code null: Internal error during token generation");
  });

  it("does not double-prefix", () => {
    const labeled = "Grok grok-4.6: Response incomplete: max_time_limit";
    expect(formatFlagshipError({ provider: "xai", id: "grok-4.6" }, labeled)).toBe(labeled);
  });
});

describe("the graph tools at the Firstmate boundary (task-system P2)", () => {
  type GraphTool = {
    name: string;
    execute: (
      id: string,
      params: Record<string, unknown>,
      signal?: AbortSignal,
      onUpdate?: unknown,
      ctx?: unknown,
    ) => Promise<{ content: { type: string; text?: string }[] }>;
  };

  it("stores what the Firstmate declares about a step at creation, and infers nothing", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("fix the meter");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const tool = (name: string) => tools.find((entry) => entry.name === name) as GraphTool;
    const text = async (name: string, params: Record<string, unknown>) =>
      (await tool(name).execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    await text("create_task", {
      title: "Fix the meter",
      goal: "The meter keeps its reading",
      user_words: "fix the meter",
    });
    await text("create_task", {
      title: "Reproduce the meter reset",
      goal: "The reset is reproduced",
      user_words: "fix the meter",
      parent: "SCR-1",
      internal_step: true,
    });
    await text("create_task", {
      title: "Reproduce it again",
      goal: "The reset is reproduced",
      user_words: "fix the meter",
      parent: "SCR-1",
    });
    expect(tasks.byKey("SCR-2")?.shape?.internal_step).toBe(true);
    // Under the same parent, but not declared: the host does not guess.
    expect(tasks.byKey("SCR-3")?.shape?.internal_step).toBeUndefined();
  });

  it("executes separate grounding recovery and a reachable clarification/hold through native tools", async () => {
    const { agent, specs, tasks, supervisor, cards } = setup();
    await agent.converse("Implement the handoff correction");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    await text("create_task", {
      title: "Requested change",
      goal: "Requested change works",
      user_words: "Implement the handoff correction",
    });
    await text("create_task", {
      title: "Read-only plan",
      goal: "A ready plan",
      user_words: "Implement the handoff correction",
      parent: "SCR-1",
    });
    const plan = tasks.byKey("SCR-2");
    if (!plan) throw new Error("missing plan");
    tasks.turns.recordReport(plan.id, {
      text: "The full ready specification is recorded; selections are authoritative.",
    });
    tasks.turns.recordReport(plan.id, {
      text: "Later evidence preserves the original accepted scope.",
    });
    await text("create_task", {
      title: "Existing implementation",
      goal: "Implement the accepted specification",
      user_words: "Implement the handoff correction",
      parent: "SCR-1",
    });
    const build = tasks.byKey("SCR-3");
    if (!build) throw new Error("missing builder");
    await expect(
      text("update_task", { task: build.key, basis: plan.key, start_now: true }),
    ).rejects.toThrow("separate start_now");
    expect(tasks.get(build.id)?.shape?.basis).toBeUndefined();
    expect(tasks.get(build.id)?.status).toBe("open");
    await expect(
      text("steer_crewmate", { task_id: build.id, message: "Ask a question" }),
    ).rejects.toThrow("no longer steerable");
    await text("emit_card", {
      id: "fm-motion-question",
      task_id: tasks.byKey("SCR-1")?.id,
      title: "Choose reduced-motion reveal",
      body: "<p>Reduced-motion reveal needs one choice.</p><p>Should it appear instantly or with a short opacity fade?</p>",
      actions: [
        { id: "instant", label: "Instant reveal", default: true },
        { id: "fade", label: "Short opacity fade" },
      ],
    });
    supervisor.cards.flushBroadcast();
    expect(cards()).toContainEqual(
      expect.objectContaining({
        taskId: tasks.byKey("SCR-1")?.id,
        title: "Choose reduced-motion reveal",
      }),
    );
    await text("create_task", {
      title: "Welcome prerequisite",
      goal: "Welcome merges",
      user_words: "Hold until welcome merges",
    });
    await text("link_tasks", { from: "SCR-4", to: "SCR-3", type: "blocks" });
    expect(tasks.graph.waitingOn(build.id).map((task) => task.key)).toEqual(["SCR-4"]);
    expect(tasks.get(build.id)?.startPolicy).toBe("on-request");
    const question = cards().find((card) => card.title === "Choose reduced-motion reveal");
    if (!question) throw new Error("missing question");
    supervisor.cardActions.act(question.id, "instant");
    supervisor.cards.flushBroadcast();
    expect(cards().find((card) => card.id === question.id)).toBeUndefined();
    // This test explicitly removes its test hold before authorized recovery;
    // production must retain a captain's real hold until its prerequisite closes.
    await text("link_tasks", { from: "SCR-4", to: "SCR-3", type: "blocks", remove: true });
    expect(await text("update_task", { task: "SCR-3", basis: "SCR-2" })).toContain("basis SCR-2");
    expect(tasks.get(build.id)?.shape?.basis).toBe("SCR-2");
    const amendedGoal = "Implement the full accepted specification and its amendment";
    // start_now answers once the start is accepted, before it runs (INF-3060).
    expect(
      await text("update_task", { task: "SCR-3", goal: amendedGoal, start_now: true }),
    ).toContain('SCR-3 "Existing implementation" is starting.');
    await startedBehind(tasks, build.id);
    expect(tasks.get(build.id)?.intent?.goal).toBe(amendedGoal);
    // INF-8684 fix 3: the overview names the long brief, one field read away.
    const brief = await text("tasks", { key: "SCR-3", field: "brief" });
    expect(brief).toContain(`Goal: ${amendedGoal}`);
    expect(brief).toContain("The full ready specification is recorded");
    expect(brief).toContain("Later evidence preserves the original accepted scope");
    expect(tasks.get(build.id)?.status).toBe("active");
    expect(tasks.list().filter((row) => row.status === "active")).toHaveLength(1);
  });

  it("starts dropped work again through update_task and returns its new key without a second replacement", async () => {
    const { agent, specs, tasks } = setup({
      seedTasks: [{ id: "old-draft", title: "Finish the draft", status: "cancelled" }],
    });
    await agent.converse("start the dropped draft again");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const update = tools.find((tool) => tool.name === "update_task");
    if (!update) throw new Error("missing update_task");
    const answer = await update.execute(
      "again",
      { task: "old-draft", start_again: true },
      undefined,
      undefined,
      {},
    );
    const replacement = tasks.graph.replacementOf("old-draft");
    expect(replacement).toBeTruthy();
    expect(answer.content[0]?.text).toContain(`${replacement} replaces`);
    // The fresh attempt starts behind the answer (INF-3060).
    await vi.waitFor(() => {
      const fresh = tasks.resolve(replacement ?? "");
      expect(fresh?.status).toBe("active");
      expect(tasks.starts.startAttemptOf(fresh?.id ?? "")).toBeUndefined();
    });
    expect(tasks.get("old-draft")?.status).toBe("dropped");
    const seq = tasks.boardSeq();
    const refused = await update.execute(
      "duplicate",
      { task: "old-draft", start_again: true },
      undefined,
      undefined,
      {},
    );
    expect(refused.content[0]?.text).toContain("already replaces");
    expect(tasks.boardSeq()).toBe(seq);
  });

  it("starts a filed task on the model the captain named through native tools, never a replacement (FI3-436)", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("start FI3-431 with a fable crewmate");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    await text("create_task", { title: "Onboarding", goal: "Onboarding", user_words: "onboard" });
    await text("create_task", {
      title: "Teach working colors",
      goal: "First run teaches the working and idle colors",
      user_words: "teach the colors during first run",
      parent: "SCR-1",
    });
    await text("create_task", { title: "Color audit", goal: "Audit", user_words: "audit" });
    await text("link_tasks", { from: "SCR-3", to: "SCR-2", type: "related" });
    const filed = tasks.byKey("SCR-2");
    if (!filed) throw new Error("missing filed task");
    const before = tasks.list().length;

    const answer = await text("update_task", {
      task: "SCR-2",
      override_model_id: "claude-fable-5-1",
      start_now: true,
    });
    expect(answer).toContain("Updated SCR-2: model claude-fable-5-1.");
    // start_now answers once the start is accepted, before it runs (INF-3060).
    expect(answer).toContain('SCR-2 "Teach working colors" is starting.');
    await startedBehind(tasks, filed.id);
    expect(tasks.get(filed.id)).toMatchObject({
      key: "SCR-2",
      status: "active",
      parentId: tasks.byKey("SCR-1")?.id,
      shape: { override_model_id: "claude-fable-5-1" },
    });
    expect(tasks.graph.linksTo(filed.id)).toEqual([
      expect.objectContaining({ fromId: tasks.byKey("SCR-3")?.id, type: "related" }),
    ]);
    expect(tasks.list()).toHaveLength(before);
    // Once it is under way a named model moves it (INF-849); with automatic
    // model choice off here, the move is refused as text and nothing changes.
    expect(await text("update_task", { task: "SCR-2", override_model_id: "gpt-6-astra" })).toBe(
      "Automatic model choice is off, so the app cannot pick another model.",
    );
    expect(tasks.get(filed.id)?.shape?.override_model_id).toBe("claude-fable-5-1");
  });

  it("answers a spawn on a named model through native tools without confirming a model nothing recorded (FI3-444)", async () => {
    // This harness routes nothing and its crew sessions name no model, so
    // nothing confirms the one the captain named.
    const { agent, session, specs, tasks } = setup();
    await agent.converse("start the color lesson with a fable crewmate");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const spawn = tools.find((entry) => entry.name === "spawn_crewmate");
    if (!spawn) throw new Error("missing spawn_crewmate");
    const answer =
      (
        await spawn.execute(
          "c",
          {
            title: "Teach working colors",
            goal: "First run teaches the working and idle colors",
            user_words: "start the color lesson with a fable crewmate",
            shape: { override_model_id: "claude-fable-5-1" },
          },
          undefined,
          undefined,
          {},
        )
      ).content[0]?.text ?? "";
    // The spawn answers once the task is recorded, before any model takes
    // it (INF-3060), so the model reaches the first mate when it runs.
    const started = tasks.list().find((task) => task.title === "Teach working colors");
    expect(answer).toBe(
      `Recorded task ${started?.id}, key ${started?.key}, titled "Teach working colors"; it is starting now, and its tile shows any wait, such as for room on its computer. You hear an [fm-op] if it cannot start or waits for something its tile does not name, and which model took it once it runs.`,
    );
    await startedBehind(tasks, started?.id ?? "");
    expect(tasks.get(started?.id ?? "")).toMatchObject({ status: "active", model: null });
    // The wake follows the turn that started it.
    session.emitTurnEnd("Starting it.");
    session.resolveNextPrompt();
    await vi.waitFor(() =>
      expect(session.prompts.join("\n")).toContain(
        `[fm-op] task ${started?.id} "Teach working colors", which you started, is running now, with no model recorded, so claude-fable-5-1 is not confirmed.`,
      ),
    );
  });

  // INF-3060 finding 1: a start that took 91 seconds to prepare its working
  // copy held the first mate's reply for all of it.
  it("answers spawn_crewmate and start_now while the start itself is still running", async () => {
    const { agent, specs, tasks, supervisor } = setup();
    await agent.converse("start the color work");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    const held = deferred<void>();
    const startTask = supervisor.starts.startTask.bind(supervisor.starts);
    vi.spyOn(supervisor.starts, "startTask").mockImplementation(async (spec) => {
      await held.promise;
      return startTask(spec);
    });

    const spawned = await text("spawn_crewmate", {
      title: "Color audit",
      goal: "Audit the colors",
      user_words: "start the color work",
    });
    const audit = tasks.list().find((task) => task.title === "Color audit");
    expect(spawned).toContain(
      `Recorded task ${audit?.id}, key ${audit?.key}, titled "Color audit"; it is starting now`,
    );
    await vi.waitFor(() => expect(supervisor.starts.startTask).toHaveBeenCalled());
    // Its tile reads Starting for as long as the start runs.
    expect(tasks.starts.startAttemptOf(audit?.id ?? "")?.phase).toBe("preparing");

    await text("create_task", { title: "Color notes", goal: "Notes", user_words: "notes" });
    const notes = tasks.list().find((task) => task.title === "Color notes");
    const nudged = await text("update_task", { task: notes?.id ?? "", start_now: true });
    expect(nudged).toContain('"Color notes" is starting.');
    await vi.waitFor(() => expect(supervisor.starts.startTask).toHaveBeenCalledTimes(2));
    expect(tasks.starts.startAttemptOf(notes?.id ?? "")?.phase).toBe("preparing");
    expect(tasks.starts.startAttemptOf(audit?.id ?? "")?.phase).toBe("preparing");

    held.resolve();
    await startedBehind(tasks, audit?.id ?? "");
    await startedBehind(tasks, notes?.id ?? "");
  });

  // INF-3075's review of INF-3060: the takeover flow - spawn_crewmate
  // branch_from the blocked task, then steer_crewmate files_from it - sends
  // the steer while the takeover is still starting behind the answer.
  it("hands files and a message to a takeover still starting, once it has started", async () => {
    const { agent, specs, tasks, supervisor, paths, crewSpecs, crewSessions } = setup({
      seedTasks: [
        {
          id: "t-blocked",
          title: "Fix the meter",
          status: "idle",
          branch: "fm/task-t-blocked",
          worktreeDir: "/work/t-blocked",
        },
      ],
    });
    const picture = join(scratchDir("infinitary-takeover-"), "meter.png");
    writeFileSync(picture, "the meter as it stood");
    await keepHandoverFiles([picture], crewmateHandoverDir(paths, "t-blocked"));
    await agent.converse("take over the meter fix");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    const held = deferred<void>();
    const startTask = supervisor.starts.startTask.bind(supervisor.starts);
    vi.spyOn(supervisor.starts, "startTask").mockImplementation(async (spec) => {
      await held.promise;
      return startTask(spec);
    });

    await text("spawn_crewmate", {
      title: "Take over: fix the meter",
      goal: "Fix the meter",
      user_words: "take over the meter fix",
      branch_from: "t-blocked",
    });
    const takeover = tasks.list().find((task) => task.title === "Take over: fix the meter");
    const id = takeover?.id ?? "";
    const handed = await text("steer_crewmate", {
      task_id: id,
      message: "the screenshot shows the clipped meter",
      files_from: "t-blocked",
    });
    expect(handed).toContain("once the task has started");
    // A source the hand-over cannot use is refused now, not after the start.
    await expect(
      text("steer_crewmate", { task_id: id, message: "and these", files_from: "t-none" }),
    ).rejects.toThrow("There is no task t-none to hand files from.");
    expect(await text("steer_crewmate", { task_id: id, message: "keep its colors" })).toContain(
      "reads it right after your earlier message with files",
    );

    held.resolve();
    await startedBehind(tasks, id);
    const session = () => crewSessions[crewSpecs.findIndex((spec) => spec.owner === id)];
    await vi.waitFor(() => expect(session()?.steers).toHaveLength(1));
    // The files' line, then both messages, in the order the first mate sent them.
    const read = session()?.steers[0]?.text ?? "";
    const order = [
      "Files handed to you from",
      "the screenshot shows the clipped meter",
      "keep its colors",
    ].map((words) => read.indexOf(words));
    expect(order[0]).toBe(0);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  // INF-8: INF-3, moved from firstmate-3000's project into Infinitary's,
  // still worked in the old repository and would have opened its pull
  // request there.
  it("moves a planned task with update_task's project into that project's repository, where it starts", async () => {
    const { agent, specs, tasks, repos } = setup();
    const folder = (name: string, origin: string) => {
      const dir = scratchDir(`infinitary-move-${name}-`);
      execFileSync("git", ["init", "--initial-branch=main", dir], { stdio: "pipe" });
      execFileSync("git", ["-C", dir, "remote", "add", "origin", origin], { stdio: "pipe" });
      return dir;
    };
    const archive = await repos.setup({
      kind: "adopt",
      path: folder("archive", "https://github.com/infinitary-labs/firstmate-3000-archive.git"),
      name: "firstmate-3000-archive",
      key: "FI3",
    });
    const infinitary = await repos.setup({
      kind: "adopt",
      path: folder("infinitary", "https://github.com/infinitary-labs/infinitary.git"),
      name: "infinitary",
      key: "INF",
    });
    await agent.converse("open infinitary's first pull request");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    await text("create_task", {
      title: "Open the first pull request",
      goal: "infinitary-labs/infinitary's first pull request passes every check",
      user_words: "open infinitary's first pull request",
      repo_id: archive.repo.id,
    });
    const step = tasks.byKey("FI3-1");
    expect(step?.repoId).toBe(archive.repo.id);
    // Where firstmate-3000-archive ran, as its Runs on placed the task before it started.
    tasks.placement.setDevice(step?.id as string, "mini-mac");

    expect(await text("update_task", { task: "FI3-1", project: "INF" })).toBe(
      "Updated INF-1: moved to infinitary as INF-1.",
    );
    const read = await text("tasks", { key: "INF-1" });
    expect(JSON.parse(read.slice(read.indexOf("[")))[0]).toMatchObject({
      project: "INF",
      repo: "infinitary",
    });
    // infinitary runs on this Mac, so the task goes there before it starts.
    expect(tasks.get(step?.id as string)?.deviceId ?? null).toBeNull();
    expect(await text("update_task", { task: "INF-1", start_now: true })).toContain("is starting.");
    await startedBehind(tasks, step?.id as string);
    expect(tasks.get(step?.id as string)).toMatchObject({
      status: "active",
      repoId: infinitary.repo.id,
      repoDir: infinitary.repo.path,
    });
  });

  // INF-61's F2: runs_on was judged in the project a task was leaving.
  it("judges where a task runs in the project the same update_task moves it to", async () => {
    const { agent, specs, tasks, repos } = setup();
    const notes = await repos.setup({ kind: "init", name: "notes", key: "NOTE" });
    const dir = scratchDir("infinitary-move-infinitary-");
    execFileSync("git", ["init", "--initial-branch=main", dir], { stdio: "pipe" });
    execFileSync(
      "git",
      ["-C", dir, "remote", "add", "origin", "https://github.com/infinitary-labs/infinitary.git"],
      { stdio: "pipe" },
    );
    await repos.setup({ kind: "adopt", path: dir, name: "infinitary", key: "INF" });
    await agent.converse("write the release checklist and run it on this Mac");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    await text("create_task", {
      title: "Write the release checklist",
      goal: "The release checklist is written",
      user_words: "write the release checklist",
      repo_id: notes.repo.id,
    });
    const id = tasks.byKey("NOTE-1")?.id as string;
    const keptHere = runsHereOnly(notes.repo) as string;
    expect(await text("update_task", { task: "NOTE-1", runs_on: "this-mac" })).toContain(keptHere);

    const moved = await text("update_task", {
      task: "NOTE-1",
      project: "INF",
      runs_on: "this-mac",
    });
    expect(moved).toMatch(/^Updated INF-1: moved to infinitary as INF-1, Runs on: /);
    expect(tasks.get(id)).toMatchObject({ key: "INF-1", shape: { runs_on_ask: "this-mac" } });

    const before = tasks.get(id);
    expect(
      await text("update_task", { task: "INF-1", project: "NOTE", runs_on: "this-mac" }),
    ).toContain(keptHere);
    expect(tasks.get(id)).toEqual(before);
  });

  // INF-70: a part moved on its own stayed under its parent in the project it left.
  it("refuses update_task's project on a part whose parent stays behind, and moves it with its parent cleared in the same call", async () => {
    const { agent, specs, tasks, repos } = setup();
    const notes = await repos.setup({ kind: "init", name: "notes", key: "NOTE" });
    await repos.setup({ kind: "init", name: "website", key: "WEB" });
    await agent.converse("plan the launch, and write its checklist");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    await text("create_task", {
      title: "Plan the launch",
      goal: "The launch is planned",
      user_words: "plan the launch",
      repo_id: notes.repo.id,
    });
    await text("create_task", {
      title: "Write the launch checklist",
      goal: "The launch checklist is written",
      user_words: "write its checklist",
      parent: "NOTE-1",
    });
    const id = tasks.byKey("NOTE-2")?.id as string;
    const before = tasks.get(id);

    expect(await text("update_task", { task: "NOTE-2", project: "WEB" })).toBe(
      `Refused: NOTE-2 is a part of NOTE-1, which stays in notes, and a part lives in its parent's project. Move NOTE-1 instead, and its parts go with it, or clear NOTE-2's parent in the same update_task (parent "") to move it on its own; NOTE-1 then no longer waits for it.`,
    );
    expect(tasks.get(id)).toEqual(before);

    expect(await text("update_task", { task: "NOTE-2", project: "WEB", parent: "" })).toBe(
      "Updated WEB-1: moved to website as WEB-1, parent cleared.",
    );
    expect(tasks.get(id)).toMatchObject({ key: "WEB-1", parentId: null });
  });

  it("plans, edits, links and queries records, attaching the turn's ask to each task it acts on", async () => {
    const { agent, specs, tasks, supervisor, db } = setup();
    await agent.converse("plan the ADR, then the implementation behind it");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const tool = (name: string) => tools.find((entry) => entry.name === name) as GraphTool;
    const text = async (name: string, params: Record<string, unknown>) =>
      (await tool(name).execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";

    const planned = await text("create_task", {
      title: "Write the ADR",
      goal: "An ADR exists",
      user_words: "plan the ADR",
    });
    const adr = tasks.byKey("SCR-1");
    if (!adr) throw new Error("The planned ADR was not filed");
    // INF-1605: filing receipts use the same dated wait the first mate reads.
    const wait = queryTasks(tasks, { key: adr.id }, () => undefined).rows[0]?.waiting;
    expect(planned).toBe(`Planned ${adr.key} "Write the ADR" (task_id ${adr.id}) - ${wait}.`);
    expect(adr).toMatchObject({ status: "open", startPolicy: "on-request" });
    expect(tasks.capture.asksFor(adr?.id as string).map((ask) => ask.attachedVia)).toEqual([
      "tool:create_task",
    ]);
    // The same turn's second plan is about the same ask; it lands there too.
    // A part waits on its parent through containment alone: the parent
    // closes once its parts have, so a wait on the parent would be a loop
    // (INF-3167); on request, the part stays unstarted.
    await text("create_task", {
      title: "Implement the ADR",
      goal: "The ADR is implemented",
      user_words: "then the implementation behind it",
      parent: "SCR-1",
    });
    const impl = tasks.byKey("SCR-2");
    expect(impl).toMatchObject({ parentId: adr?.id, startPolicy: "on-request" });
    expect(tasks.graph.waitingOn(impl?.id as string)).toEqual([]);
    expect(tasks.timeline(impl?.id as string).filter((e) => e.kind === "ask")).toHaveLength(1);

    // Refusals are text the agent reads, never thrown tool errors.
    expect(await text("link_tasks", { from: "SCR-1", to: "SCR-2", type: "blocks" })).toMatch(
      /^Refused: Circular wait: SCR-2 → SCR-1 → SCR-2\. A task waits on its own open parts/,
    );
    expect(await text("update_task", { task: "SCR-1", parent: "SCR-2" })).toMatch(
      /already under SCR-1; making it the parent would close a cycle/,
    );
    expect(await text("update_task", { task: "SCR-1", drop: true, reason: "no" })).toMatch(
      /^Cannot close SCR-1 while its child is still open: SCR-2/,
    );
    expect(await text("update_task", { task: "SCR-1", title: "Write the ADR" })).toBe(
      "SCR-1 is unchanged.",
    );
    expect(await text("update_task", { task: "SCR-2", title: "Build it", priority: 0 })).toBe(
      'Updated SCR-2: title "Build it", priority 0.',
    );
    await expect(text("update_task", { task: "NOPE-1", title: "x" })).rejects.toThrow(
      /Unknown task "NOPE-1"/,
    );

    const rows = await text("tasks", { status: "open" });
    expect(rows).toContain("2 of 2 matching tasks:");
    expect(readTaskQueryText(rows).find((row) => row.key === impl?.key)?.waiting).toBe(
      queryTasks(tasks, { key: impl?.id }, () => undefined).rows[0]?.waiting,
    );
    // A list row is compact (INF-9156); the parent and children are a key read away.
    expect(await text("tasks", { key: "SCR-2" })).toContain('"parent": "SCR-1"');
    expect(await text("tasks", { key: "SCR-1" })).toContain('"children": "1 open of 1"');
    expect(await text("tasks", { key: "SCR-2" })).toContain('"title": "Build it"');
    expect(await text("tasks", { project: "NOPE" })).toBe("No tasks match.");

    // Recovery through the real Firstmate tasks tool sees actual saved welcome
    // answers, even when the old report still calls them unresolved.
    const store = new CardStore(db);
    store.upsert({
      id: "card-welcome-recovery",
      taskId: adr?.id,
      author: "crewmate",
      priority: 1,
      title: "Welcome plan",
      meta: "",
      body: "Agreement records design only.",
      actions: [{ id: "agree", label: "Agree to this plan", default: true }],
      status: "ready",
      createdAt: 1,
    });
    const answers = [
      { name: "copy", values: ["orientation"], changed: true },
      { name: "race", values: ["skip"], changed: true },
    ];
    store.resolve("card-welcome-recovery", "agree", answers);
    tasks.turns.recordReport(adr?.id as string, { text: "Copy and race still unresolved." });
    const recovered = await text("tasks", { key: "SCR-1" });
    const recoveredRow = readTaskQueryText(recovered)[0]!;
    expect(recoveredRow.resolution).toMatchObject({ action: "agree", answers });
    expect(taskResolutionBody(recoveredRow, "card")).toBe("Agreement records design only.");
    expect(recoveredRow.outcome).toBe("Copy and race still unresolved.");
    expect(await text("tasks", { status: "open" })).not.toContain('"resolution"');
    expect(tasks.get(impl?.id as string)?.status).toBe("open");
    expect(await text("update_task", { task: "SCR-2", basis: "SCR-1" })).toContain("basis SCR-1");
    expect(tasks.get(impl?.id as string)?.shape?.basis).toBe("SCR-1");
    expect(await text("tasks", { key: "SCR-2" })).toContain('"basis": "SCR-1"');
    expect(await text("update_task", { task: "SCR-2", basis: "SCR-2" })).toContain("own basis");
    expect(await text("update_task", { task: "SCR-2", basis: "NOPE-1" })).toContain(
      "Unknown basis",
    );
    await expect(
      text("update_task", { task: "SCR-2", basis: "SCR-1", start_now: true }),
    ).rejects.toThrow("separate start_now");

    // Unstarted, both are the backlog's count (INF-1712); the tasks read
    // names the graph: the parent's open child, and the child's waits.
    const context = decodeContext(agent.buildContextBlock());
    expect(context.backlog?.projects).toEqual([
      expect.objectContaining({ project: "SCR", unstarted: 2 }),
    ]);
    expect(readTaskQueryText(await text("tasks", { key: "SCR-1" }))[0]).toMatchObject({
      children: "1 open of 1",
    });
    const part = readTaskQueryText(await text("tasks", { key: "SCR-2" }))[0];
    expect(part).toMatchObject({ parent: "SCR-1" });
    expect(part?.blocked_by).toBeUndefined();
    expect(supervisor.facts.crewStatus().map((entry) => entry.gate)).toEqual(
      [adr, impl].map(
        (record) => queryTasks(tasks, { key: record?.id }, () => undefined).rows[0]?.waiting,
      ),
    );
  });

  // INF-416 piece I, captain's retype-test yes: a queued update adds a declared
  // prerequisite that is not linked yet. INF-143's omitted list stays refused.
  it("adds a declared prerequisite that is not linked yet and never removes one", async () => {
    const { agent, specs, tasks, supervisor } = setup();
    await agent.converse(
      "file the ADR and its implementation; enable automatic work after linking",
    );
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    for (const title of ["Write the ADR", "Implement the ADR"])
      await text("create_task", {
        title,
        goal: title,
        user_words: "file the ADR and its implementation",
      });
    const prerequisite = tasks.byKey("SCR-1")!;
    const piece = tasks.byKey("SCR-2")!;
    const before = tasks.get(piece.id);
    const eventsBefore = tasks.timeline(piece.id);
    expect(
      await text("update_task", {
        task: piece.key,
        start_policy: "when-ready",
        title: "Must not change",
      }),
    ).toContain("must declare blocked_by");
    expect(tasks.get(piece.id)).toEqual(before);
    expect(tasks.timeline(piece.id)).toEqual(eventsBefore);
    const added = await text("update_task", {
      task: piece.key,
      start_policy: "when-ready",
      blocked_by: [prerequisite.key],
      title: "Build it",
      start_now: true,
    });
    expect(added).toContain("waits for SCR-1");
    expect(added).toContain("Cannot start");
    expect(tasks.get(piece.id)).toMatchObject({
      status: "open",
      startPolicy: "when-ready",
      title: "Build it",
    });
    expect(tasks.graph.waitingOn(piece.id).map((row) => row.key)).toEqual(["SCR-1"]);
    // An empty declaration does not remove the link the update just added.
    expect(
      await text("update_task", {
        task: piece.key,
        blocked_by: [],
        goal: "The ADR is implemented",
      }),
    ).toMatch(/^Updated SCR-2: goal /);
    expect(tasks.graph.blockers(piece.id).map((row) => row.id)).toEqual([prerequisite.id]);
    // Ids and keys name the same prerequisite; duplicate references add nothing.
    expect(
      await text("update_task", {
        task: piece.key,
        blocked_by: [prerequisite.id, prerequisite.key.toLowerCase()],
      }),
    ).toBe("SCR-2 is unchanged.");
    expect(tasks.graph.blockers(piece.id).map((row) => row.id)).toEqual([prerequisite.id]);
    expect(
      await text("update_task", {
        task: prerequisite.key,
        blocked_by: [piece.key],
        title: "Must not cycle",
      }),
    ).toMatch(/would close a cycle/);
    expect(tasks.get(prerequisite.id)).toMatchObject({
      title: "Write the ADR",
      startPolicy: "on-request",
    });
    expect(tasks.graph.blockers(prerequisite.id)).toEqual([]);
    // Explicit independence keeps the existing automatic-start capability.
    expect(
      await text("update_task", {
        task: prerequisite.key,
        start_policy: "when-ready",
        blocked_by: [],
      }),
    ).toMatch(/^Updated SCR-1:/);
    // Its first start waits for the first mate's go (INF-9500's plan, part
    // queued-start-go): it shows Starting, and the piece still waits on it.
    expect(tasks.get(prerequisite.id)?.status).toBe("open");
    expect(supervisor.hostOps.pendingStarts.get(prerequisite.id)?.ready).toBeDefined();
    expect(tasks.get(piece.id)?.status).toBe("open");
  });

  // The captain approved INF-5269's plan, part 1: a part filed without the
  // start-at-approval mark gets it, or loses it, before it starts, and the
  // tasks reader shows it.
  it("sets, shows and clears the start-at-approval mark on a filed part", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("file the two parts and mark the second to start at approval");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    for (const title of ["Part one", "Part two", "Something else"])
      await text("create_task", { title, goal: title, user_words: "file the two parts" });
    const first = tasks.byKey("SCR-1")!;
    const second = tasks.byKey("SCR-2")!;
    const other = tasks.byKey("SCR-3")!;
    const read = async () => readTaskQueryText(await text("tasks", { key: second.key }))[0];

    // The wait and its mark in one call: the mark names the wait just added.
    expect(
      await text("update_task", {
        task: second.key,
        blocked_by: [first.key],
        start_at_approval: first.id,
      }),
    ).toBe(`Updated ${second.key}: starts at ${first.key}'s approval, waits for ${first.key}.`);
    expect(await read()).toMatchObject({ blocked_by: [first.key], start_at_approval: first.key });
    const listed = readTaskQueryText(await text("tasks", { status: "open" }));
    const waiting = (await read())?.waiting;
    expect(waiting).toContain(first.key);
    expect(listed.find((row) => row.key === second.key)?.waiting).toBe(waiting);

    // A task it does not wait on is refused in filing's words, and nothing changes.
    const before = tasks.get(second.id);
    expect(
      await text("update_task", {
        task: second.key,
        start_at_approval: other.key,
        title: "Must not change",
      }),
    ).toContain(`start_at_approval names ${other.key}, which is not one of this task's blocked_by`);
    expect(tasks.get(second.id)).toEqual(before);

    expect(await text("update_task", { task: second.key, start_at_approval: "" })).toBe(
      `Updated ${second.key}: start_at_approval cleared.`,
    );
    expect((await read())?.start_at_approval).toBeUndefined();
    expect(tasks.graph.blockers(second.id).map((row) => row.id)).toEqual([first.id]);
  });

  // INF-5269's plan, part 2, the captain's "default-on" answer: the filer says which
  // dependencies a task needs merged, not only their code, on filing or before the start.
  it("files, shows, changes and clears the waits a task needs merged", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("file the release behind the feature");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    for (const title of ["Feature", "Docs"])
      await text("create_task", { title, goal: title, user_words: "file the feature" });
    const feature = tasks.byKey("SCR-1")!;
    const docs = tasks.byKey("SCR-2")!;

    expect(
      await text("create_task", {
        title: "Release",
        goal: "Release",
        user_words: "release it",
        blocked_by: [feature.key],
        needs_merge: [docs.key],
      }),
    ).toContain(`needs_merge names ${docs.key}, which is not one of this task's blocked_by`);
    expect(tasks.list().map((record) => record.title)).toEqual(["Feature", "Docs"]);

    await text("create_task", {
      title: "Release",
      goal: "Release",
      user_words: "release it",
      blocked_by: [feature.key, docs.key],
      needs_merge: [feature.id],
    });
    const release = tasks.byKey("SCR-3")!;
    const read = async () => readTaskQueryText(await text("tasks", { key: release.key }))[0];
    expect(await read()).toMatchObject({ needs_merge: [feature.key] });

    // A wait cannot both start it at its approval and need its merge.
    expect(
      await text("update_task", { task: release.key, start_at_approval: feature.key }),
    ).toContain(`needs_merge names ${feature.key}, which start_at_approval names too`);
    expect(await text("update_task", { task: release.key, needs_merge: [docs.key] })).toBe(
      `Updated ${release.key}: needs_merge ${docs.key}.`,
    );
    expect(await text("update_task", { task: release.key, needs_merge: [] })).toBe(
      `Updated ${release.key}: needs_merge [].`,
    );
    expect((await read())?.needs_merge).toBeUndefined();

    // The review's finding: a wait the release needs merged is added with its merge need in
    // one call, as the core guidance says, so no approval can start it between the two.
    await text("create_task", { title: "Notes", goal: "Notes", user_words: "write the notes" });
    const notes = tasks.byKey("SCR-4")!;
    expect(
      await text("update_task", {
        task: release.key,
        blocked_by: [notes.key],
        needs_merge: [notes.key],
      }),
    ).toBe(`Updated ${release.key}: needs_merge ${notes.key}, waits for ${notes.key}.`);
    expect(await read()).toMatchObject({ needs_merge: [notes.key] });
  });

  // INF-6776 part 1, the captain's pick "Its own task, waiting on every task that does the
  // work": the first mate files an outside action as a side-effect task, which the tasks
  // reader shows, and which never starts at a wait's approval.
  it("files, shows and changes a side-effect task, refusing a start at a wait's approval", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("close the work item once the fix merges");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    await text("create_task", { title: "Fix", goal: "Fix", user_words: "fix it" });
    const fix = tasks.byKey("SCR-1")!;

    expect(
      await text("create_task", {
        title: "Close the work item",
        goal: "Close the work item",
        user_words: "close the work item once the fix merges",
        blocked_by: [fix.key],
        side_effect: true,
        start_at_approval: fix.key,
      }),
    ).toContain("A side-effect task starts only once all its work merged");
    expect(tasks.list().map((record) => record.title)).toEqual(["Fix"]);

    await text("create_task", {
      title: "Close the work item",
      goal: "Close the work item",
      user_words: "close the work item once the fix merges",
      blocked_by: [fix.key],
      side_effect: true,
    });
    const close = tasks.byKey("SCR-2")!;
    const read = async () => readTaskQueryText(await text("tasks", { key: close.key }))[0];
    expect(await read()).toMatchObject({ side_effect: true });
    expect(await text("update_task", { task: close.key, start_at_approval: fix.key })).toContain(
      "A side-effect task starts only once all its work merged",
    );
    expect(await text("update_task", { task: close.key, side_effect: false })).toBe(
      `Updated ${close.key}: side_effect cleared.`,
    );
    expect((await read())?.side_effect).toBeUndefined();
    expect(await text("update_task", { task: close.key, side_effect: true })).toBe(
      `Updated ${close.key}: side-effect task.`,
    );
    expect(await read()).toMatchObject({ side_effect: true });
  });

  // INF-7198 part 1, the captain's "Approve and build": the first mate sets a side-effect
  // task's moment, tag or merge (INF-7716's plan, Part 3, retired release), before it starts; the reader shows it, and a moment
  // on other work is refused with nothing written.
  it("files, shows and changes a side-effect task's moment, refusing it on other work", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("reply on the issue once the fix is in a release");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    await text("create_task", { title: "Fix", goal: "Fix", user_words: "fix it" });
    const fix = tasks.byKey("SCR-1")!;
    const reply = {
      title: "Reply on the issue",
      goal: "Reply on the issue once the fix is in a release",
      user_words: "reply on the issue once the fix is in a release",
      blocked_by: [fix.key],
    };
    expect(await text("create_task", { ...reply, moment: "tag" })).toBe(
      "Nothing was filed. moment applies only to a side-effect task: set side_effect too, or leave moment out.",
    );
    expect(tasks.list().map((record) => record.title)).toEqual(["Fix"]);

    await text("create_task", { ...reply, side_effect: true, moment: "tag" });
    const filed = tasks.byKey("SCR-2")!;
    const read = async () => readTaskQueryText(await text("tasks", { key: filed.key }))[0];
    expect(await read()).toMatchObject({ side_effect: true, moment: "tag" });
    expect(await text("update_task", { task: filed.key, moment: "merge" })).toBe(
      `Updated ${filed.key}: starts at the merge.`,
    );
    expect(await read()).toMatchObject({ moment: "merge" });
    expect(await text("update_task", { task: filed.key, side_effect: false })).toBe(
      `Updated ${filed.key}: side_effect cleared.`,
    );
    expect(tasks.get(filed.id)?.shape?.side_effect_moment).toBeUndefined();
    expect(await text("update_task", { task: filed.key, moment: "tag" })).toContain(
      "moment applies only to a side-effect task",
    );
    expect(tasks.get(filed.id)?.shape?.side_effect_moment).toBeUndefined();
  });

  // INF-7716's plan, Part 1: a side-effect task's moment may be a tag, with an optional
  // regular expression its name must match; one that does not compile is refused when
  // the wait is made, and leaving the tag moment clears the expression.
  it("files a tag-moment side-effect task with its tag expression, refusing one that does not compile", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("reply on the issue once the fix is in a desktop release");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    await text("create_task", { title: "Fix", goal: "Fix", user_words: "fix it" });
    const fix = tasks.byKey("SCR-1")!;
    const reply = {
      title: "Reply on the issue",
      goal: "Reply on the issue once the fix is in a desktop release",
      user_words: "reply on the issue once the fix is in a desktop release",
      blocked_by: [fix.key],
      side_effect: true,
    };
    expect(await text("create_task", { ...reply, moment: "tag", moment_tag: "^v[0-9" })).toMatch(
      /^Nothing was filed\. The tag expression "\^v\[0-9" is not a regular expression/,
    );
    expect(await text("create_task", { ...reply, moment: "merge", moment_tag: "^v[0-9]" })).toBe(
      "Nothing was filed. moment_tag applies only to a side-effect task whose moment is tag: set moment tag too, or leave moment_tag out.",
    );
    expect(tasks.list().map((record) => record.title)).toEqual(["Fix"]);

    await text("create_task", { ...reply, moment: "tag", moment_tag: "^v[0-9]" });
    const filed = tasks.byKey("SCR-2")!;
    const read = async () => readTaskQueryText(await text("tasks", { key: filed.key }))[0];
    expect(await read()).toMatchObject({ side_effect: true, moment: "tag", moment_tag: "^v[0-9]" });
    expect(await text("update_task", { task: filed.key, moment_tag: "(" })).toContain(
      'The tag expression "(" is not a regular expression',
    );
    expect(await text("update_task", { task: filed.key, moment_tag: "^phone-v" })).toBe(
      `Updated ${filed.key}: waits for a tag matching ^phone-v.`,
    );
    expect(await read()).toMatchObject({ moment: "tag", moment_tag: "^phone-v" });
    expect(await text("update_task", { task: filed.key, moment: "merge" })).toBe(
      `Updated ${filed.key}: starts at the merge.`,
    );
    expect(tasks.get(filed.id)?.shape?.side_effect_tag).toBeUndefined();
  });

  // INF-6845's piece 1: the first mate files, in one call, a waiting task that starts as a fenced
  // reader, and create_task refuses the mark on anything but an answer, as spawn_crewmate does.
  it("files a waiting task that starts as a reader in one call, refusing the mark on work that is not an answer", async () => {
    const { agent, specs, tasks, repos } = setup();
    await agent.converse("fix the issue a stranger opened and tell it once the fix ships");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    await text("create_task", { title: "Fix", goal: "Fix", user_words: "fix it" });
    const fix = tasks.byKey("SCR-1")!;
    const waiting = {
      title: "Tell the issue how the fix ended",
      goal: "Reply on https://github.com/example/nimbus-api/issues/7 and close it once the fix ships",
      user_words: "fix the issue a stranger opened and tell it once the fix ships",
      blocked_by: [fix.key],
      side_effect: true,
      unsafe_data_reader: true,
    };
    const refusal =
      "Nothing was filed. An unsafe data reader only answers in words: give it the read-only constraint, and neither operation, in_folder nor result_schema.";
    expect(await text("create_task", waiting)).toBe(refusal);
    const personal = repos.ensurePersonal(scratchDir("infinitary-personal-"));
    expect(
      await text("create_task", {
        ...waiting,
        constraints: [{ kind: "read-only" }],
        repo_id: personal.id,
      }),
    ).toBe(
      "Nothing was filed. An unsafe data reader never runs in the personal workspace, whose files are the captain's own: name another project as repo_id, or none for an empty folder of its own.",
    );
    expect(tasks.list().map((record) => record.title)).toEqual(["Fix"]);

    await text("create_task", { ...waiting, constraints: [{ kind: "read-only" }] });
    const filed = tasks.byKey("SCR-2")!;
    expect(filed.shape).toMatchObject({
      side_effect: true,
      unsafe_data_reader: true,
      deliverable: "answer",
    });
    expect(tasks.graph.blockers(filed.id).map((record) => record.key)).toEqual([fix.key]);
  });

  // The review's finding: adding an already approved wait the task needs merged, with its
  // merge need in the same update_task call, leaves queued work unstarted until that merge.
  it("keeps queued work unstarted when one call adds an approved wait it needs merged", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("queue the release behind the approved feature");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) =>
      (
        await tools
          .find((tool) => tool.name === name)!
          .execute("c", params, undefined, undefined, {})
      ).content[0]?.text ?? "";
    // Batched pull requests: a wait otherwise starts the waiter at the blocker's approval.
    const batched = (id: string, title: string) =>
      tasks.create({
        id,
        title,
        prompt: title,
        repoId: null,
        startPolicy: "on-request",
        shape: { kind: "implement", delivery_ask: "queue-pr" },
      });
    const feature = batched("feature", "Feature");
    const release = batched("release", "Release");
    const notes = batched("notes", "Release notes");
    seedDelivery(tasks, feature.id, {
      mergeAuthorization: {
        version: 1,
        id: "approval-feature",
        generation: 1,
        issuer: "captain",
        at: 1,
        card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
        target: {
          repoId: "r1",
          host: "github.com",
          owner: "example",
          name: "nimbus-api",
          branch: "inf/feature-a1b2",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a",
        proceedWithOpen: false,
        status: "standing",
        lineage: [],
      },
    });
    const queue = (task: string, needsMerge: string[]) =>
      text("update_task", {
        task,
        start_policy: "when-ready",
        blocked_by: [feature.key || feature.id],
        needs_merge: needsMerge,
      });
    await queue(release.key || release.id, [feature.key || feature.id]);
    // The notes need only the feature's code, so its approval opens them; the release waits.
    await queue(notes.key || notes.id, []);
    await tick();
    expect(tasks.get(release.id)).toMatchObject({ status: "open", startedAt: null });
    expect(tasks.graph.waitingOn(release.id).map((task) => task.id)).toEqual([feature.id]);
    expect(tasks.graph.waitingOn(notes.id)).toEqual([]);

    tasks.close(feature.id, { status: "done", reason: "merged", actor: "host" });
    expect(tasks.graph.waitingOn(release.id)).toEqual([]);
  });

  // INF-2062: the captain asked that pausing a task moves it back to the backlog, never a steer to stay idle.
  it("moves started work back to the backlog with update_task start_policy on-request, and start_now picks it up", async () => {
    const { agent, specs, tasks, supervisor } = setup();
    await agent.converse("pause the color work");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    await text("create_task", { title: "Color audit", goal: "Audit", user_words: "audit" });
    expect(await text("update_task", { task: "SCR-1", start_now: true })).toContain(
      'SCR-1 "Color audit" is starting.',
    );
    await startedBehind(tasks, tasks.byKey("SCR-1")?.id ?? "SCR-1");
    const started = tasks.byKey("SCR-1");
    if (started?.status !== "active") throw new Error("The task did not start");
    const moving = vi.spyOn(supervisor.hostOps, "moveToBacklog");

    const answer = await text("update_task", {
      task: "SCR-1",
      start_policy: "on-request",
      reason: "The captain asked to pause it.",
    });
    expect(answer).toContain("back to the backlog");
    expect(moving).toHaveBeenCalledWith(
      started.id,
      { actor: "firstmate", via: "tool", decision: null },
      "The captain asked to pause it.",
    );
    expect(tasks.get(started.id)).toMatchObject({ status: "active" });
    expect(tasks.get(started.id)?.backlogSince).toEqual(expect.any(Number));
    expect(await text("update_task", { task: "SCR-1", start_policy: "on-request" })).toContain(
      "already waits in the backlog",
    );

    expect(await text("update_task", { task: "SCR-1", start_now: true })).toContain(
      'Started SCR-1 "Color audit" again from the backlog',
    );
    expect(tasks.get(started.id)?.backlogSince).toBeNull();
  });

  // INF-3846 piece 2: a pause the captain asked for counts as their stop, and raises no alarm.
  it("records the captain's stop with update_task captain_stop, on started work it parks and on open work", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("pause the color work");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    await text("create_task", { title: "Color audit", goal: "Audit", user_words: "audit" });
    await text("update_task", { task: "SCR-1", start_now: true });
    await startedBehind(tasks, tasks.byKey("SCR-1")?.id ?? "SCR-1");
    const started = tasks.byKey("SCR-1");
    if (started?.status !== "active") throw new Error("The task did not start");

    // Started work: the move to the backlog lands first, then the stop.
    const parked = await text("update_task", {
      task: "SCR-1",
      start_policy: "on-request",
      captain_stop: true,
      reason: "The captain asked to pause it.",
    });
    expect(parked).toContain("back to the backlog");
    expect(parked).toContain("Recorded that the captain asked SCR-1 to wait.");
    expect(tasks.starts.stoppedByCaptain(tasks.get(started.id) ?? started)).toBe(true);
    expect(
      await text("update_task", { task: "SCR-1", start_policy: "on-request", captain_stop: true }),
    ).toContain("SCR-1 is already recorded as stopped by the captain.");

    await text("create_task", {
      title: "Color tokens",
      goal: "Tokens",
      user_words: "tokens",
      start_policy: "on-request",
      blocked_by: [],
    });
    const open = tasks.byKey("SCR-2");
    if (!open) throw new Error("The open task was not filed");
    expect(await text("update_task", { task: "SCR-2", captain_stop: true })).toContain(
      "Recorded that the captain asked SCR-2 to wait.",
    );
    expect(tasks.starts.stoppedByCaptain(tasks.get(open.id) ?? open)).toBe(true);

    // Started work still running does not wait for a start: refused, nothing written.
    await text("create_task", {
      title: "Color names",
      goal: "Names",
      user_words: "names",
      start_policy: "when-ready",
      blocked_by: [],
    });
    const running = tasks.byKey("SCR-3");
    if (!running) throw new Error("The third task was not filed");
    expect(await text("update_task", { task: "SCR-3", captain_stop: true })).toContain(
      "Cannot record a stop on SCR-3",
    );
  });

  // INF-4165 finding 3: work the captain filed for later was flagged as
  // standing still ten minutes on, because filing could not record the wait.
  it("records the captain's wait at filing with create_task captain_stop", async () => {
    const { agent, specs, tasks } = setup();
    await agent.converse("file it as its own task for later");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const text = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) throw new Error(`missing ${name}`);
      return (await tool.execute("c", params, undefined, undefined, {})).content[0]?.text ?? "";
    };
    const filed = await text("create_task", {
      title: "Color audit",
      goal: "Audit",
      user_words: "file it as its own task for later",
      captain_stop: true,
    });
    expect(filed).toContain("Recorded that the captain asked SCR-1 to wait.");
    const later = tasks.byKey("SCR-1");
    if (!later) throw new Error("The task was not filed");
    expect(later.startPolicy).toBe("on-request");
    expect(tasks.starts.stoppedByCaptain(later)).toBe(true);

    // Work queued to start does not wait for a start: it is filed, the stop refused in words.
    const queued = await text("create_task", {
      title: "Color names",
      goal: "Names",
      user_words: "names",
      start_policy: "when-ready",
      blocked_by: [],
      captain_stop: true,
    });
    expect(queued).toContain("Planned SCR-2");
    expect(queued).toContain("Cannot record a stop on SCR-2");
    const named = tasks.byKey("SCR-2");
    if (!named) throw new Error("The queued task was not filed");
    expect(tasks.starts.stoppedByCaptain(named)).toBe(false);
  });

  it("names the filed wait while an independent when-ready task starts immediately", async () => {
    const { agent, specs, tasks, supervisor } = setup();
    await agent.converse("fix the meter");
    const tools = piToolsOf(specs[0]?.tools ?? []) as unknown as GraphTool[];
    const create = tools.find((entry) => entry.name === "create_task") as GraphTool;
    const filing = vi.spyOn(supervisor.intake, "plan");
    const planned = await create.execute(
      "c",
      {
        title: "Fix the meter",
        goal: "The meter keeps its reading",
        user_words: "fix the meter",
        // INF-143: this existing independent-work case now declares that it has no blockers.
        blocked_by: [],
        start_policy: "when-ready",
      },
      undefined,
      undefined,
      {},
    );
    const record = tasks.byKey("SCR-1");
    if (!record) throw new Error("The independent task was not filed");
    // The receipt says its first start waits for the first mate's go, which
    // the plan's immediate sweep asks for (INF-9500's plan, part queued-start-go).
    expect(filing).toHaveBeenCalledOnce();
    expect(planned.content[0]?.text).toBe(
      `Planned ${record.key} "Fix the meter" (task_id ${record.id}) - it shows Starting until you give it the go on the ready-start wake that follows.`,
    );
    await tick();
    expect(tasks.get(record.id)?.status).toBe("open");
    expect(supervisor.hostOps.pendingStarts.get(record.id)?.ready).toBeDefined();
  });
});
