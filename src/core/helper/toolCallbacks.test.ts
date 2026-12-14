import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLACED_COPY_CHUNK_BYTES, workRequests } from "@shared/work";
import { describe, expect, it } from "vitest";
import { storyFixture } from "../../../tests/helpers/savedStory";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { HANDOVER_OUT_DIR_NAME } from "../tasks/handoverFiles";
import { PlacedTasks } from "./placedTasks";
import { integrationsCommand, type TaskAsks, toolCallbacks } from "./toolCallbacks";

const TASK = "task-handing";

describe("toolCallbacks", () => {
  // docs/helper.md, "Handed files": a computer that runs work sends each handed
  // file to its home over inf:work:handover-file in pieces, before the report.
  it("sends a report's handed file home in pieces before the report that names it", async () => {
    const tasks = new PlacedTasks(scratchDir("infinitary-tool-callbacks-"));
    const folders = tasks.ensure(TASK);
    const rows = ["date,description,amount,balance"];
    for (let day = 0; rows.length < 120_000; day++)
      rows.push(
        `2026-${String((day % 12) + 1).padStart(2, "0")}-${String((day % 28) + 1).padStart(2, "0")},Card payment ${day},-${(day % 97) + 0.5},${10_000 - (day % 5_000)}`,
      );
    const statement = Buffer.from(`${rows.join("\n")}\n`);
    expect(statement.length).toBeGreaterThan(PLACED_COPY_CHUNK_BYTES);
    const sha256 = createHash("sha256").update(statement).digest("hex");
    const handed = { file: `${sha256.slice(0, 16)}-statement.csv`, size: statement.length, sha256 };
    mkdirSync(join(folders.temp, HANDOVER_OUT_DIR_NAME), { recursive: true });
    writeFileSync(join(folders.temp, HANDOVER_OUT_DIR_NAME, handed.file), statement);

    const asked: { channel: string; fields: Record<string, unknown> }[] = [];
    const asks: TaskAsks = {
      task: TASK,
      call: async (channel, fields) => {
        asked.push({ channel, fields: fields as Record<string, unknown> });
        return channel === "inf:work:report" ? { text: "Report kept." } : { ok: true };
      },
      withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
      log: () => {},
    };
    const callbacks = toolCallbacks(asks, folders, { tasks });

    const answer = await callbacks.onReport?.("Handed the statement on.", "Statement handed", {
      files: [handed],
    });

    expect(answer).toBe("Report kept.");
    expect(asked.at(-1)?.channel).toBe("inf:work:report");
    const report = workRequests["inf:work:report"].request.parse([
      { task: TASK, ...asked.at(-1)?.fields },
    ])[0];
    expect(report.declared?.files).toEqual([handed]);
    const pieces = asked.slice(0, -1).map(({ channel, fields }) => {
      expect(channel).toBe("inf:work:handover-file");
      return workRequests["inf:work:handover-file"].request.parse([{ task: TASK, ...fields }])[0];
    });
    expect(pieces).toHaveLength(Math.ceil(statement.length / PLACED_COPY_CHUNK_BYTES));
    let offset = 0;
    const received = pieces.map((piece) => {
      expect(piece).toMatchObject({ file: handed.file, size: handed.size, sha256, offset });
      const bytes = Buffer.from(piece.data, "base64");
      offset += bytes.length;
      return bytes;
    });
    expect(offset).toBe(statement.length);
    expect(createHash("sha256").update(Buffer.concat(received)).digest("hex")).toBe(sha256);
  });

  // story-sections.md (INF-8259): an older home's strict story schema
  // refuses the whole story, so a story carrying sections goes only to a
  // home that lists the change, and the crewmate hears how to say it instead.
  it("sends a story's sections only to a home that draws them", async () => {
    const tasks = new PlacedTasks(scratchDir("infinitary-tool-callbacks-"));
    const folders = tasks.ensure(TASK);
    const asked: Record<string, unknown>[] = [];
    const asks: TaskAsks = {
      task: TASK,
      call: async (_channel, fields) => {
        asked.push(fields as Record<string, unknown>);
        return { text: "prepared" };
      },
      withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
      log: () => {},
    };
    const story = {
      title: "fix: name the sign in button",
      views: [],
      pictures: [],
      assets: [],
      sections: [{ id: "screen-reader", data: { pages: [{ page: "Sign in", result: "passed" }] } }],
    } as unknown as Parameters<NonNullable<ReturnType<typeof toolCallbacks>["onPrepareChange"]>>[0];
    const older = toolCallbacks(asks, folders, { tasks, homeChanges: () => ["merge-card-files"] });
    expect(await older.onPrepareChange?.(story)).toBe(
      "Refused: the computer where your first mate lives runs an older Infinitary whose story cannot carry sections. Nothing was sent; say what each section would show in checked facts instead, or report the gap to the first mate.",
    );
    expect(asked).toEqual([]);

    const newer = toolCallbacks(asks, folders, {
      tasks,
      homeChanges: () => ["story-sections"],
    });
    expect(await newer.onPrepareChange?.(story)).toBe("prepared");
    expect(asked.map((fields) => fields.input)).toEqual([story]);
  });

  // Issue #755: an older home must not silently publish a story or accept a reconciliation without its commit words.
  it("forwards the author's squash text and reconciliation only to a home that can keep them", async () => {
    const tasks = new PlacedTasks(scratchDir("infinitary-tool-callbacks-"));
    const folders = tasks.ensure(TASK);
    const sent: unknown[] = [];
    const asks: TaskAsks = {
      task: TASK,
      call: async (channel, fields) => {
        if (channel === "inf:work:prepare-change" || channel === "inf:work:open-change")
          sent.push(workRequests[channel].request.parse([{ task: TASK, ...fields }])[0].input);
        else throw new Error(`Unexpected request: ${channel}`);
        return { text: "kept" };
      },
      withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
      log: () => {},
    };
    const { taskId: _task, revision, destination: _place, ...story } = storyFixture();
    const squash = { subject: "APP-42 Keep the reviewed login fix", body: "Refs: APP-42" };
    const staged = { ...story, squash };
    const input = {
      title: story.title,
      presentation: revision,
      recovery: {
        squash: {
          ...squash,
          reading: createHash("sha256").update("The reviewed description").digest("hex"),
        },
      },
    };
    const older = toolCallbacks(asks, folders, { tasks, homeChanges: () => ["story-sections"] });
    expect(await older.onPrepareChange?.(staged)).toContain("Nothing was sent");
    expect(await older.onOpenChange?.(input)).toContain("Nothing was sent");
    expect(sent).toEqual([]);
    const current = toolCallbacks(asks, folders, {
      tasks,
      homeChanges: () => ["story-squash-text"],
    });
    await current.onPrepareChange?.(staged);
    await current.onOpenChange?.(input);
    expect(sent).toEqual([staged, input]);
  });

  // github-read-fields.md: an older home drops fields it does not know and
  // answers whole, so a read that keeps only some fields goes only to a home
  // that lists the change.
  it("sends a read's fields only to a home that keeps them, and refuses it to an older one", async () => {
    const tasks = new PlacedTasks(scratchDir("infinitary-tool-callbacks-"));
    const folders = tasks.ensure(TASK);
    const asked: { channel: string; fields: Record<string, unknown> }[] = [];
    const asks: TaskAsks = {
      task: TASK,
      call: async (channel, fields) => {
        asked.push({ channel, fields: fields as Record<string, unknown> });
        return { text: "read" };
      },
      withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
      log: () => {},
    };
    const input = { path: "/repos/octo/meter/issues/11", fields: ["state", "user.login"] };
    const older = toolCallbacks(asks, folders, { tasks, homeChanges: () => ["card-sound-clips"] });
    expect(await older.onGithubRead?.(input)).toBe(
      "Refused: the computer where your first mate lives runs an older Infinitary that would send the whole answer, not only fields. Nothing was read.",
    );
    expect(await older.onGithubRead?.({ path: input.path })).toBe("read");
    expect(asked.map(({ fields }) => fields.input)).toEqual([{ path: input.path }]);

    const newer = toolCallbacks(asks, folders, {
      tasks,
      homeChanges: () => ["github-read-fields"],
    });
    expect(await newer.onGithubRead?.(input)).toBe("read");
    const sent = workRequests["inf:work:github-read"].request.parse([
      { task: TASK, ...asked.at(-1)?.fields },
    ])[0];
    expect(sent.input).toEqual(input);
  });

  // A reword sent to a home that cannot read it would be kept there as a
  // second write beside the one it rewords.
  it("sends a reword's replaces home only to a home that lists the change, and refuses it otherwise", async () => {
    const tasks = new PlacedTasks(scratchDir("infinitary-tool-callbacks-"));
    const folders = tasks.ensure(TASK);
    const asked: { channel: string; fields: Record<string, unknown> }[] = [];
    const asks: TaskAsks = {
      task: TASK,
      call: async (channel, fields) => {
        asked.push({ channel, fields: fields as Record<string, unknown> });
        return { text: "Kept." };
      },
      withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
      log: () => {},
    };
    const reword = {
      method: "POST" as const,
      path: "/repos/octo/meter/issues/147/comments",
      body: JSON.stringify({ body: "We will not add this." }),
      replaces: "wa-147",
    };

    const older = toolCallbacks(asks, folders, { tasks, homeChanges: () => [] });
    expect(await older.onGithubWrite?.(reword)).toContain("Refused: the home app is too old");
    expect(asked).toEqual([]);

    const newer = toolCallbacks(asks, folders, {
      tasks,
      homeChanges: () => ["github-write-replaces"],
    });
    expect(await newer.onGithubWrite?.(reword)).toBe("Kept.");
    expect(asked.map(({ channel }) => channel)).toEqual(["inf:work:github-write"]);
    const [request] = workRequests["inf:work:github-write"].request.parse([
      { task: TASK, ...asked[0]?.fields },
    ]);
    expect(request.input).toEqual(reword);
  });
});

// docs/integrations.md, "On a computer that runs work": an ask ahead goes to
// the home only when the home lists the integrations-ask-ahead change.
describe("asking ahead from a computer that runs work", () => {
  const rows = [
    { name: "GitHub", action: "write", input: { method: "POST", path: "/x" }, reason: "r" },
  ];
  function asksRecording() {
    const asked: { channel: string; fields: Record<string, unknown> }[] = [];
    const asks: TaskAsks = {
      task: TASK,
      call: async (channel, fields) => {
        asked.push({ channel, fields: fields as Record<string, unknown> });
        return { text: "Kept 1 row on the app's approval card for this task.", data: { rows: [] } };
      },
      withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
      log: () => {},
    };
    return { asked, asks };
  }

  it("asks the home that lists the change, with the rows as they were given", async () => {
    const { asked, asks } = asksRecording();
    const answer = await integrationsCommand(asks, () => ["integrations-ask-ahead"]).ahead?.(rows);
    expect(answer).toMatchObject({
      text: "Kept 1 row on the app's approval card for this task.",
      data: { rows: [] },
    });
    expect(asked.map((one) => [one.channel, (one.fields.input as { rows: unknown }).rows])).toEqual(
      [["inf:work:ask-integrations-ahead", rows]],
    );
  });

  it("refuses without asking a home that does not list the change, or whose changes are unknown", async () => {
    for (const changes of [() => [] as string[], () => null]) {
      const { asked, asks } = asksRecording();
      const answer = await integrationsCommand(asks, changes).ahead?.(rows);
      expect(answer?.refused).toBe("refused");
      expect(asked).toEqual([]);
    }
  });
});
