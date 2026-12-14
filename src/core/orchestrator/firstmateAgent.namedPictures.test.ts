import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import {
  drained,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { solidPng } from "../../../tests/helpers/images";
import { attachmentPath, keepImages } from "../attachments";
import { crewmateTempDir } from "../paths";
import { InboxStore } from "../storage/inboxStore";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";

fakeClockEachTest();

/**
 * The approved plan for handing a set of pictures to a running task (part 3,
 * "Carry every named message's pictures to a crewmate"): a steer may name
 * several of the captain's messages as a start can, and a steer or a start
 * carries the pictures of every message it names, in order, each once.
 * Driven through the real agent, crew and task record over scripted
 * sessions, with real PNG pictures.
 */
describe("work that names several messages carries all their pictures", () => {
  type Fixture = ReturnType<typeof setup>;
  const finish = async (f: Fixture, text = "On it.") => {
    f.session.emitTurnEnd(text);
    f.session.resolveNextPrompt();
    await tick();
  };
  const run = async (f: Fixture, name: string, params: Record<string, unknown>) =>
    (await toolsOf(f.specs).get(name)?.execute(name, params))?.content[0]?.text ?? "";
  /** What the task's crewmate session was handed, prompts and steers alike. */
  const handed = (f: Fixture, taskId: string) => {
    const session = f.crewSessions[f.crewSpecs.findIndex((spec) => spec.owner === taskId)];
    return [...(session?.prompts ?? []), ...(session?.steers ?? [])];
  };
  /** Where a task on this computer finds the files handed to it. */
  const handoverIn = (f: Fixture, taskId: string) =>
    join(crewmateTempDir(f.paths, taskId), HANDOVER_IN_DIR_NAME);
  const started = async (f: Fixture, taskId: string) =>
    vi.waitFor(() => {
      expect(f.tasks.get(taskId)?.status).toBe("active");
      expect(f.tasks.starts.startAttemptOf(taskId)).toBeUndefined();
      expect(handed(f, taskId)).not.toHaveLength(0);
    });
  /** A crewmate already at work on the dialog fix, from a turn of its own. */
  const runningCrewmate = async (f: Fixture) => {
    await f.agent.converse("fix the settings dialog");
    const text = await run(f, "spawn_crewmate", {
      title: "Fix the settings dialog",
      goal: "The settings dialog opens and closes cleanly.",
      user_words: "fix the settings dialog",
    });
    const taskId = text.match(/task (\w{8})/)?.[1] ?? "";
    await started(f, taskId);
    await finish(f);
    return taskId;
  };

  it("one steer naming messages of 4, 4 and 1 pictures carries all 9, each once", async () => {
    const f = setup({ silent: true });
    const taskId = await runningCrewmate(f);
    const pictures = Array.from({ length: 9 }, (_, n) => solidPng(20 * n, 255 - 20 * n, 90));
    await f.agent.converse({ text: "here is how it looks now", images: pictures.slice(0, 4) });
    await f.agent.converse({ text: "and after clicking Save", images: pictures.slice(4, 8) });
    // The last message repeats the first picture, which goes once.
    await f.agent.converse({
      text: "and the error",
      images: [...pictures.slice(8), ...pictures.slice(0, 1)],
    });
    const asks = f.tasks.capture.listAsks().slice(-3);
    await run(f, "steer_crewmate", {
      task_id: taskId,
      message: "Compare these screens with your fix.",
      response_mode: "guidance-only",
      ask_id: asks.map((ask) => ask.id),
    });
    let steer: ReturnType<typeof handed>[number] | undefined;
    await vi.waitFor(() => {
      steer = handed(f, taskId).find((input) => input.text.includes("Compare these screens"));
      expect(steer).toBeDefined();
    });
    // The first four ride with the words, in message order.
    expect(steer?.images?.map((image) => image.data)).toEqual(
      pictures.slice(0, 4).map((picture) => picture.data),
    );
    // The other five are copies in the task's hand-over folder, named by path.
    const named = [...(steer?.text ?? "").matchAll(/^- .+: (\/.+)$/gm)].map((line) => line[1]);
    expect(named).toHaveLength(5);
    for (const path of named) expect(path?.startsWith(handoverIn(f, taskId))).toBe(true);
    expect(named.map((path) => readFileSync(path ?? "").toString("base64"))).toEqual(
      pictures.slice(4, 9).map((picture) => picture.data),
    );
    expect(steer?.text).toContain("This message carries 5 more pictures than ride with it.");
    // Every named message is about the task.
    expect(asks.map((ask) => f.tasks.capture.getAsk(ask.id)?.taskId)).toEqual([
      taskId,
      taskId,
      taskId,
    ]);
    await finish(f);
  });

  it("a steer whose message lost one saved copy still carries every other picture, and says one did not arrive", async () => {
    const f = setup({ silent: true });
    const taskId = await runningCrewmate(f);
    const pictures = Array.from({ length: 6 }, (_, n) => solidPng(30 * n, 200 - 30 * n, 60));
    await f.agent.converse({ text: "here is the whole flow", images: pictures });
    const [ask] = f.tasks.capture.listAsks().slice(-1);
    // The second picture's saved copy is gone, as after a cleanup outside the app.
    const lost = f.tasks.capture.getAsk(ask?.id ?? "")?.attachments[1];
    expect(lost).toBeDefined();
    if (lost) rmSync(attachmentPath(lost));
    await run(f, "steer_crewmate", {
      task_id: taskId,
      message: "Walk through this flow.",
      response_mode: "guidance-only",
      ask_id: [ask?.id],
    });
    let steer: ReturnType<typeof handed>[number] | undefined;
    await vi.waitFor(() => {
      steer = handed(f, taskId).find((input) => input.text.includes("Walk through this flow"));
      expect(steer?.text).toContain("- ");
    });
    // The next intact picture takes the lost one's place among those that ride.
    expect(steer?.images?.map((image) => image.data)).toEqual(
      [pictures[0], pictures[2], pictures[3], pictures[4]].map((picture) => picture?.data),
    );
    const named = [...(steer?.text ?? "").matchAll(/^- .+: (\/.+)$/gm)].map(
      (line) => line[1] ?? "",
    );
    expect(named.map((path) => readFileSync(path).toString("base64"))).toEqual([pictures[5]?.data]);
    expect(steer?.text).toContain("1 more of its pictures did not reach your hand-over folder.");
    await finish(f);
  });

  it("a start naming two messages briefs both messages' pictures, each once", async () => {
    const f = setup({ silent: true });
    const [before, after, error] = [
      solidPng(200, 30, 30),
      solidPng(30, 200, 30),
      solidPng(30, 30, 200),
    ];
    await f.agent.converse({ text: "the dialog before and after", images: [before, after] });
    await f.agent.converse({ text: "and the error it shows", images: [after, error] });
    const asks = f.tasks.capture.listAsks();
    const text = await run(f, "spawn_crewmate", {
      title: "Fix the settings dialog",
      goal: "The settings dialog opens and closes cleanly.",
      user_words: "the dialog before and after, and the error it shows",
      ask_id: asks.map((ask) => ask.id),
    });
    const taskId = text.match(/task (\w{8})/)?.[1] ?? "";
    await started(f, taskId);
    const [brief] = handed(f, taskId);
    expect(brief?.images?.map((image) => image.data)).toEqual([
      before.data,
      after.data,
      error.data,
    ]);
    expect(brief?.text).toContain("the captain attached 3 pictures");
    const named = [...(brief?.text ?? "").matchAll(/^- .+: (\/.+)$/gm)].map(
      (line) => line[1] ?? "",
    );
    for (const path of named) expect(path.startsWith(handoverIn(f, taskId))).toBe(true);
    expect(named.map((path) => readFileSync(path).toString("base64"))).toEqual([
      before.data,
      after.data,
      error.data,
    ]);
    await finish(f);
  });

  it("a steer naming two messages ties both to its answer, and the turn reading it answers both", async () => {
    const f = setup({ silent: true });
    const taskId = await runningCrewmate(f);
    await f.agent.converse("does the dialog still flicker?");
    await f.agent.converse("on the second monitor, I mean");
    const asks = f.tasks.capture.listAsks().slice(-2);
    await run(f, "steer_crewmate", {
      task_id: taskId,
      message: "Does the dialog still flicker on a second monitor?",
      ask_id: asks.map((ask) => ask.id),
    });
    const inbox = new InboxStore(f.db);
    const [request] = inbox.pendingResponses(taskId);
    expect(f.tasks.capture.requestAsks(taskId, request?.id ?? "").map((ask) => ask.id)).toEqual(
      asks.map((ask) => ask.id),
    );
    await finish(f);

    // The crewmate answers; the first mate's turn reading it shows one card.
    const prompts = f.session.prompts.length;
    inbox.submitResponse(
      { requestId: request?.id ?? "", responseId: "r-flicker", status: "answered" },
      { task: taskId, session: null },
      "No: it no longer flickers on a second monitor.",
    );
    f.agent.pokeInbox();
    await drained(f.session, prompts + 1);
    await run(f, "emit_card", {
      id: "flicker-gone",
      title: "The dialog no longer flickers",
      body: "<p>It no longer flickers on a second monitor.</p>",
      // The answer's wake shares the turn, so the card names both (INF-11307).
      ask_id: asks.map((ask) => ask.id),
    });
    await finish(f);
    // Both messages record that card as the action that answered them.
    const cardsOn = (id: string) =>
      (f.tasks.capture.getAsk(id)?.deliveryFacts?.entries ?? []).flatMap((entry) =>
        entry.outcome === "action" && entry.kind === "card" ? [entry.ref] : [],
      );
    expect(asks.map((ask) => cardsOn(ask.id))).toEqual([
      ["card-fm-flicker-gone"],
      ["card-fm-flicker-gone"],
    ]);
  });

  it("a steer naming a message no turn read is refused, and nothing reaches the crewmate", async () => {
    const f = setup({ silent: true });
    const taskId = await runningCrewmate(f);
    // A read message whose pictures overflow one turn, and one still waiting for its own turn.
    await f.agent.converse({
      text: "here is how it looks now",
      images: Array.from({ length: 5 }, (_, n) => solidPng(9 * n, 9, 9)),
    });
    const [read] = f.tasks.capture.listAsks().slice(-1);
    const waiting = f.tasks.capture.openAsk({
      id: "ask-waiting",
      text: "and after clicking Save",
      attachments: keepImages(
        "ask-waiting",
        Array.from({ length: 5 }, (_, n) => solidPng(9, 9 * n, 9)),
      ),
    });
    const before = handed(f, taskId).length;
    await expect(
      run(f, "steer_crewmate", {
        task_id: taskId,
        message: "Compare these screens with your fix.",
        response_mode: "guidance-only",
        ask_id: [read?.id, waiting.id],
      }),
    ).rejects.toThrow("ask_id must name a message a step has read");
    expect(handed(f, taskId)).toHaveLength(before);
    expect(existsSync(handoverIn(f, taskId))).toBe(false);
    expect(f.tasks.capture.getAsk(waiting.id)?.taskId).toBeNull();
    await finish(f);
  });

  it("a steer to a task still starting leaves its pictures to the brief, and a refused one sends none", async () => {
    const f = setup({ silent: true });
    // The start waits after it is published, before routing and placement.
    const held = deferred<void>();
    const startTask = f.supervisor.starts.startTask.bind(f.supervisor.starts);
    vi.spyOn(f.supervisor.starts, "startTask").mockImplementation(async (spec) => {
      await held.promise;
      return startTask(spec);
    });
    await f.agent.converse("fix the settings dialog");
    const text = await run(f, "spawn_crewmate", {
      title: "Fix the settings dialog",
      goal: "The settings dialog opens and closes cleanly.",
      user_words: "fix the settings dialog",
    });
    const taskId = text.match(/task (\w{8})/)?.[1] ?? "";
    const shown = Array.from({ length: 6 }, (_, n) => solidPng(30 * n, 40, 200 - 30 * n));
    const unsent = solidPng(250, 250, 10);
    await f.agent.converse({ text: "here is how it looks now", images: shown });
    const [looks] = f.tasks.capture.listAsks().slice(-1);
    await f.agent.converse({ text: "and this one too", images: [unsent] });
    const [also] = f.tasks.capture.listAsks().slice(-1);

    // Refused: its message is about the task, but its picture is never sent there.
    await expect(
      run(f, "steer_crewmate", {
        task_id: taskId,
        message: "and this one too",
        files_from: "t-none",
        ask_id: [also?.id],
      }),
    ).rejects.toThrow("There is no task t-none to hand files from.");
    expect(f.tasks.capture.getAsk(also?.id ?? "")?.taskId).toBe(taskId);
    // Accepted while the start is published but has not chosen its computer.
    await run(f, "steer_crewmate", {
      task_id: taskId,
      message: "Compare these screens with your fix.",
      response_mode: "guidance-only",
      ask_id: [looks?.id],
    });
    expect(f.tasks.starts.startAttemptOf(taskId)).toBeDefined();
    expect(existsSync(handoverIn(f, taskId))).toBe(false);
    expect(new InboxStore(f.db).pending(taskId).map((row) => row.facts)).toContainEqual(
      expect.objectContaining({ kind: "attachments-kept", briefed: 2 }),
    );

    held.resolve();
    await started(f, taskId);
    const [brief] = handed(f, taskId);
    const named = [...(brief?.text ?? "").matchAll(/^- .+: (\/.+)$/gm)].map(
      (line) => line[1] ?? "",
    );
    for (const path of named) expect(path.startsWith(handoverIn(f, taskId))).toBe(true);
    expect(named.map((path) => readFileSync(path).toString("base64"))).toEqual(
      shown.map((picture) => picture.data),
    );
    await finish(f);
  });

  it("a message a refused steer named reaches the brief once a later steer naming it is accepted", async () => {
    const f = setup({ silent: true });
    const held = deferred<void>();
    const startTask = f.supervisor.starts.startTask.bind(f.supervisor.starts);
    vi.spyOn(f.supervisor.starts, "startTask").mockImplementation(async (spec) => {
      await held.promise;
      return startTask(spec);
    });
    await f.agent.converse("fix the settings dialog");
    const text = await run(f, "spawn_crewmate", {
      title: "Fix the settings dialog",
      goal: "The settings dialog opens and closes cleanly.",
      user_words: "fix the settings dialog",
    });
    const taskId = text.match(/task (\w{8})/)?.[1] ?? "";
    const picture = solidPng(250, 250, 10);
    await f.agent.converse({ text: "and this one too", images: [picture] });
    const [also] = f.tasks.capture.listAsks().slice(-1);
    const steer = (params: Record<string, unknown>) =>
      run(f, "steer_crewmate", {
        task_id: taskId,
        message: "and this one too",
        response_mode: "guidance-only",
        ask_id: [also?.id],
        ...params,
      });
    await expect(steer({ files_from: "t-none" })).rejects.toThrow("There is no task t-none");
    await steer({});

    held.resolve();
    await started(f, taskId);
    const [brief] = handed(f, taskId);
    expect(brief?.images?.map((image) => image.data)).toEqual([picture.data]);
    await finish(f);
  });

  it("a message a refused steer named stays off the brief when another action for it is refused too", async () => {
    const f = setup({ silent: true });
    const held = deferred<void>();
    const startTask = f.supervisor.starts.startTask.bind(f.supervisor.starts);
    vi.spyOn(f.supervisor.starts, "startTask").mockImplementation(async (spec) => {
      await held.promise;
      return startTask(spec);
    });
    await f.agent.converse("fix the settings dialog");
    const text = await run(f, "spawn_crewmate", {
      title: "Fix the settings dialog",
      goal: "The settings dialog opens and closes cleanly.",
      user_words: "fix the settings dialog",
    });
    const taskId = text.match(/task (\w{8})/)?.[1] ?? "";
    await f.agent.converse({ text: "and this one too", images: [solidPng(250, 250, 10)] });
    const [also] = f.tasks.capture.listAsks().slice(-1);
    await expect(
      run(f, "steer_crewmate", {
        task_id: taskId,
        message: "and this one too",
        response_mode: "guidance-only",
        ask_id: [also?.id],
        files_from: "t-none",
      }),
    ).rejects.toThrow("There is no task t-none");
    // A merge of a task that delivers no pull request is refused after it ties the message there.
    expect(
      await run(f, "settle_task", {
        task_id: taskId,
        mode: "merge-pr",
        why: "done",
        closing_sentence: "The settings dialog work merged.",
      }),
    ).toContain("Cannot merge");
    expect(f.tasks.capture.pictures(taskId)).toEqual([]);

    held.resolve();
    await started(f, taskId);
    const [brief] = handed(f, taskId);
    expect(brief?.images ?? []).toEqual([]);
    await finish(f);
  });
});
