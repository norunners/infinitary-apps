/**
 * The journey stand-in's readers (INF-2625's plan, the journey stand-ins
 * piece): what the scenarios read of a request and of a crewmate's tool
 * answers. The split moves these out of `mockProvider.ts` and rebases the
 * request readers on `providerRequest.ts`; these tests hold what each one
 * returns for the requests and answers the app's clients actually send, so
 * the move changes where they live and nothing a scenario reads.
 */
import { frameServedInput } from "@shared/servedFrame";
import { encode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { BROWSER_COMMAND } from "../src/core/browser/commandWords";
import { DELIVERY_CHANGES, DELIVERY_COMPLETE } from "../src/core/orchestrator/contextDelivery";
import { IN_TURN } from "../src/core/orchestrator/openWork";
import { renderWake } from "../src/core/orchestrator/wakes";
import { backgroundJobReceipt } from "../src/core/pi/bashWords";
import { type CrewDelegate, createCrewTools } from "../src/core/pi/crewTools";
import { createTasksQueryTool } from "../src/core/pi/taskTools";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../src/core/storage/sessionReader";
import type { TaskQueryRow } from "../src/core/tasks/taskQuery";
import {
  browser,
  browserShellMessages,
  firstSentence,
  knownRefOf,
  refOf,
  shellJobsRunning,
  toolAnswers,
} from "./e2e/browserScript";
import {
  MOCK_MODEL_ID,
  MOCK_PROVIDER_ID,
  mockModelsJson,
  mockProviderOverrideModelsJson,
} from "./e2e/mockModels";
import { newestOpenAsk } from "./e2e/mockProvider";
import {
  calledTool,
  indexTaskId,
  lookUpTask,
  providerMessages,
  servedInstructions,
  sinceLastUser,
  spawnedTaskOf,
  toolCallCount,
} from "./e2e/providerRequest";

/** A chat-completions tool loop's two legs, as Pi sends them. */
const chatCall = (name: string, args: unknown, id = "call_1") => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
});
const chatResult = (content: string, id = "call_1") => ({
  role: "tool",
  tool_call_id: id,
  content,
});

describe("calledTool reads a call of a tool, never its definition", () => {
  const definitions = {
    tools: [
      { type: "function", function: { name: "report", description: "Report.", parameters: {} } },
    ],
  };

  it("on Pi's completions wire, compact or spaced", () => {
    const body = JSON.stringify({ ...definitions, messages: [{ role: "user", content: "go" }] });
    expect(calledTool(body, "report")).toBe(false);
    const called = JSON.stringify({
      ...definitions,
      messages: [
        { role: "user", content: "go" },
        chatCall("report", { text: "Done." }),
        chatResult("ok"),
      ],
    });
    expect(calledTool(called, "report")).toBe(true);
    expect(calledTool(called, "emit_card")).toBe(false);
    const spaced = JSON.stringify(JSON.parse(called), null, 1).replace(/\n\s*/g, " ");
    expect(spaced).toContain('"name": "report", "arguments"');
    expect(calledTool(spaced, "report")).toBe(true);
  });

  it("on the Responses wire", () => {
    const body = JSON.stringify({
      tools: [{ type: "function", name: "report", parameters: {} }],
      input: [
        { role: "user", content: [{ type: "input_text", text: "go" }] },
        { type: "function_call", call_id: "call_1", name: "report", arguments: "{}" },
        { type: "function_call_output", call_id: "call_1", output: "ok" },
      ],
    });
    expect(calledTool(body, "report")).toBe(true);
    expect(calledTool(body, "emit_card")).toBe(false);
  });

  // Pi 1.8.0 puts a status between a call's name and its arguments; the
  // critical path's crewmate repeated its commit forever while this read none.
  it("on the Responses wire, as Pi 1.8.0 sends a finished call", () => {
    const tools = [
      { type: "function", name: "bash", description: 'Run a "shell" command.', parameters: {} },
    ];
    const ask = { role: "user", content: [{ type: "input_text", text: "go" }] };
    expect(toolCallCount(JSON.stringify({ tools, input: [ask] }), "bash")).toBe(0);
    const body = JSON.stringify({
      tools,
      input: [
        ask,
        {
          type: "function_call",
          id: "fc_5_1",
          call_id: "call_5_1",
          name: "bash",
          status: "completed",
          arguments:
            '{"background":true,"command":"git commit -m \'fix: the meter reads on time\'"}',
        },
        {
          type: "function_call_output",
          call_id: "call_5_1",
          output: "Still running as background job 0aac86f4.",
        },
      ],
    });
    expect(toolCallCount(body, "bash")).toBe(1);
    expect(toolCallCount(body, "report")).toBe(0);
  });

  it("on Anthropic's wire, under the name Claude's client serves the tool by", () => {
    const tool = `${CLAUDE_SEAT_TOOL_PREFIX}report`;
    const defined = {
      tools: [{ name: tool, description: "Report.", input_schema: { type: "object" } }],
    };
    const ask = { role: "user", content: [{ type: "text", text: "go" }] };
    expect(calledTool(JSON.stringify({ ...defined, messages: [ask] }), "report")).toBe(false);
    const body = JSON.stringify({
      ...defined,
      messages: [
        ask,
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "toolu_1", name: tool, input: { text: "Done." } }],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      ],
    });
    expect(calledTool(body, "report")).toBe(true);
  });
});

describe("sinceLastUser reads the newest words and the results after them", () => {
  it("on Pi's completions wire", () => {
    const body = JSON.stringify({
      messages: [
        { role: "system", content: "You are a crewmate." },
        { role: "user", content: "older words" },
        { role: "assistant", content: "Done." },
        {
          role: "user",
          content: [
            { type: "text", text: "newest " },
            { type: "text", text: "words" },
          ],
        },
        chatCall("tasks", { text: "meter" }),
        chatResult("first"),
        chatCall("tasks", { text: "gauge" }, "call_2"),
        chatResult("second", "call_2"),
      ],
    });
    const read = sinceLastUser(body);
    expect(read.user).toBe("newest words");
    expect(read.results).toEqual(["first", "second"]);
    expect(read.tail).not.toContain("older words");
    expect(JSON.parse(read.tail)).toHaveLength(5);
  });

  it("on Anthropic's wire, where a result rides a user message of its own and the client adds notes", () => {
    const body = JSON.stringify({
      messages: [
        { role: "user", content: [{ type: "text", text: "older words" }] },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "<system-reminder>\nToday's date is 2026-11-05.\n</system-reminder>",
            },
            { type: "text", text: "newest words" },
          ],
        },
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "toolu_1", name: "tasks", input: {} }],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_1",
              content: [{ type: "text", text: "first" }],
            },
            { type: "text", text: "<system-reminder>\nA note.\n</system-reminder>" },
          ],
        },
      ],
    });
    const read = sinceLastUser(body);
    expect(read.user).toContain("newest words");
    expect(read.results).toEqual(["first"]);
  });

  it("reads nothing of a body that is not a request", () => {
    expect(sinceLastUser("not json")).toEqual({ user: "", results: [], tail: "" });
    expect(sinceLastUser(JSON.stringify({ messages: [] }))).toEqual({
      user: "",
      results: [],
      tail: "",
    });
  });
});

describe("servedInstructions reads the instructions in any dialect", () => {
  it.each([
    [
      "Pi's completions",
      {
        messages: [
          { role: "system", content: "Be brief." },
          { role: "user", content: "hi" },
        ],
      },
    ],
    [
      "a developer message",
      { messages: [{ role: "developer", content: [{ type: "text", text: "Be brief." }] }] },
    ],
    ["Responses", { instructions: "Be brief.", input: [] }],
    ["Anthropic's", { system: [{ type: "text", text: "Be brief." }], messages: [] }],
  ])("%s", (_, request) => {
    expect(servedInstructions(JSON.stringify(request)).trim()).toBe("Be brief.");
  });

  it("reads nothing of a body that is not a request", () => {
    expect(servedInstructions("not json")).toBe("");
  });
});

describe("a task's id, read the way a first mate finds it", () => {
  const crew = [
    { task_id: "task-1", title: "Steady the meter", status: "idle" },
    { task_id: "task-2", title: "Steady the meter twice", status: "idle" },
  ];
  const body = JSON.stringify({
    messages: [
      {
        role: "user",
        content: frameServedInput([
          {
            kind: "context",
            body: `[fm-op] context (not the user)\n${encode({ delivery: DELIVERY_COMPLETE, repos: [], crew })}`,
          },
          { kind: "user", origin: "captain", body: "[user]\nhello" },
        ]).text,
      },
    ],
  });

  it("off the context's crew, by its exact title", () => {
    expect(indexTaskId(body, "Steady the meter twice")).toBe("task-2");
    expect(indexTaskId(body, "Steady")).toBeUndefined();
  });

  // The read is the tasks tool's own answer: a list row carries the key and no
  // task id, so a hand-typed row of an older shape sent every journey that
  // starts a filed task to start "missing".
  it("off a tasks list when it is not started: the read, then the call that names its key, then nothing", async () => {
    const start = (task: string) =>
      [{ name: "update_task", args: { task, start_now: true } }] as const;
    expect(lookUpTask("Fix the gauge", [], (task) => [...start(task)])).toEqual({
      calls: [{ name: "tasks", args: { text: "Fix the gauge" } }],
    });
    const planned = (task_id: string, key: string, title: string): TaskQueryRow => ({
      key,
      task_id,
      kind: "work",
      status: "open",
      title,
      project: "INF",
      priority: 2,
      waiting: "Waiting for the first mate’s go · since Dec 5, 9:39 AM",
      updated_at: "2026-12-05T17:39:12.418Z",
    });
    const tasks = createTasksQueryTool(() => ({
      rows: [
        planned("5b9e21c4", "INF-9", "Fix the gauge twice"),
        planned("7c3e9a1f", "INF-8", "Fix the gauge"),
      ],
      total: 2,
    }));
    const read = (await tasks.run({ text: "Fix the gauge" })).text;
    expect(lookUpTask("Fix the gauge", [read], (task) => [...start(task)])).toEqual({
      calls: [...start("INF-8")],
    });
    expect(lookUpTask("Fix the gauge", ["No tasks match."], (task) => [...start(task)])).toEqual({
      calls: [...start("missing")],
    });
    expect(
      lookUpTask("Fix the gauge", [read, "Started."], (task) => [...start(task)]),
    ).toBeUndefined();
  });
});

describe("a started task's id, read off spawn_crewmate's own answer", () => {
  // Scenarios link, steer and file behind the task a spawn names, so this
  // reads the tool's real answer, where the record's key and title follow the id.
  const answer = async (crewmate: "starting" | "queued") => {
    const delegate = {
      commission: async () => ({
        taskId: "7c3e9a1f",
        crewmate,
        key: "INF-8592",
        title: "Ship the gauge",
      }),
    } as unknown as CrewDelegate;
    const spawn = createCrewTools(delegate).find((tool) => tool.name === "spawn_crewmate");
    const result = await spawn?.run({
      title: "Ship the gauge",
      goal: "Ship the gauge.",
      user_words: "ship the gauge",
    });
    return result?.text;
  };

  it("from a recorded task's answer", async () => {
    expect(spawnedTaskOf(await answer("starting"))).toBe("7c3e9a1f");
  });

  it("from a queued task's answer", async () => {
    expect(spawnedTaskOf(await answer("queued"))).toBe("7c3e9a1f");
  });

  it("reads nothing of another tool's answer", () => {
    expect(spawnedTaskOf('Planned INF-8593 "Ship the gauge" (task_id 7c3e9a20)')).toBeUndefined();
  });
});

describe("a crewmate's browser answers, as the browser scripts read them", () => {
  const page =
    'page: Sign in\nrefs: g2\noutline: lines 1-2 of 2\nheading "Sign in" (level 1)\nbutton "Send now" [g2:e4]';

  it("a browser command is one shell call of the task's browser, each word quoted only when it must be", () => {
    expect(browser("click", "g2:e4")).toEqual({
      name: "bash",
      args: { command: `${BROWSER_COMMAND} click g2:e4`, description: "Use this task's browser" },
    });
    expect(browser("fill", "g2:e5", "it's 5 o'clock").args).toMatchObject({
      command: `${BROWSER_COMMAND} fill g2:e5 'it'\\''s 5 o'\\''clock'`,
    });
  });

  it("reads each answer in the browser's own words, a slow one as the one answer it gave", () => {
    const messages = providerMessages(
      JSON.stringify({
        messages: [
          { role: "user", content: "Open the page." },
          chatResult("exit 0\nrunning: open"),
          chatResult(`exit 0\nearlier: Your earlier open finished\n${page}`),
          chatResult(
            'exit 0\npage: Sign in\nrefs: g2\ndid: "Clicked button \\"Send now\\" [g2:e4]."',
          ),
          chatResult('Exit code 1\nerror: "No control has ref g2:e9"'),
          chatResult("README.md\npackage.json"),
        ],
      }),
    );
    expect(toolAnswers(messages)).toEqual([
      page,
      'page: Sign in\nrefs: g2\ndid: Clicked button "Send now" [g2:e4].',
      "No control has ref g2:e9",
      "README.md\npackage.json",
    ]);
    expect(toolAnswers(messages, 4)).toEqual([
      "No control has ref g2:e9",
      "README.md\npackage.json",
    ]);
  });

  it("finds a control's ref in the newest outline of the current book", () => {
    expect(refOf(page, "button", "Send")).toBe("g2:e4");
    expect(refOf(page, "link", "Send")).toBeUndefined();
    const older = 'page: Sign in\nrefs: g1\nbutton "Send now" [g1:e3]';
    const changes = 'refs: g2\ndid: Typed.\n- old line 2: button "Send later" [g2:e7]';
    expect(knownRefOf([older, page, changes], "button", "Send")).toBe("g2:e4");
    expect(knownRefOf([older], "button", "Send")).toBe("g1:e3");
    expect(knownRefOf([older, changes], "button", "Send")).toBeUndefined();
  });

  it("quotes an answer's first sentence", () => {
    expect(firstSentence('did: Clicked button "Send now" [g2:e4]. The page moved.')).toBe(
      'Clicked button "Send now" [g2:e4].',
    );
    expect(firstSentence("exit 0\nThe captain returned control. Take a fresh look.")).toBe(
      "The captain returned control.",
    );
    expect(firstSentence(undefined)).toBe("");
  });

  it("holds a shell job running until its own exit wake comes", () => {
    const receipt = (id: string) => chatResult(backgroundJobReceipt(id));
    const exit = (id: string) => ({
      role: "user",
      content: frameServedInput([
        {
          kind: "wake",
          origin: "agent",
          body: renderWake({
            facts: {
              kind: "job-exit",
              to: "crewmate",
              jobId: id,
              command: "make build",
              exitCode: 0,
              durationMs: 4000,
              tail: "ok",
            },
          }),
        },
      ]).text,
    });
    const body = (...messages: unknown[]) =>
      JSON.stringify({ messages: [{ role: "user", content: "Build it." }, ...messages] });
    expect(shellJobsRunning(body())).toBe(false);
    expect(shellJobsRunning(body(receipt("j1")))).toBe(true);
    expect(shellJobsRunning(body(receipt("j1"), exit("j2")))).toBe(true);
    expect(shellJobsRunning(body(receipt("j1"), exit("j1")))).toBe(false);
    expect(shellJobsRunning(body(receipt("j1"), receipt("j2"), exit("j1")))).toBe(true);
  });

  it("reads a browser job's end at its exit or at the wake that says the quit stopped it", () => {
    const command = `${BROWSER_COMMAND} wait 'Booking confirmed'`;
    const end = (jobId: string, ended: "exit" | "quit") =>
      renderWake({
        facts: {
          kind: "job-exit",
          to: "crewmate",
          jobId,
          command,
          durationMs: 4000,
          ...(ended === "exit"
            ? { exitCode: 1, tail: "error: No browser is open for this task." }
            : { exitCode: null, interrupted: "quit" as const }),
        },
      });
    const read = (...messages: unknown[]) =>
      browserShellMessages(
        providerMessages(
          JSON.stringify({ messages: [{ role: "user", content: "Watch the page." }, ...messages] }),
        ),
      );
    const receipt = chatResult(backgroundJobReceipt("j1"));
    expect(read(receipt).pending).toBe(true);
    expect(read(receipt, { role: "user", content: end("j2", "quit") }).pending).toBe(true);
    const exited = read(receipt, { role: "user", content: end("j1", "exit") });
    expect(exited.pending).toBe(false);
    expect(exited.readings.at(-1)).toEqual({
      role: "tool",
      text: "error: No browser is open for this task.",
    });
    const stopped = read(receipt, { role: "user", content: end("j1", "quit") });
    expect(stopped.pending).toBe(false);
    expect(stopped.readings.at(-1)).toEqual({ role: "tool", text: end("j1", "quit") });
  });
});

describe("the models.json a journey points the app at the stand-in with", () => {
  it("defines the mock model under its own provider", () => {
    expect(JSON.parse(mockModelsJson(4321))).toEqual({
      providers: {
        [MOCK_PROVIDER_ID]: {
          name: "Mock provider",
          baseUrl: "http://127.0.0.1:4321/v1",
          api: "openai-completions",
          apiKey: "mock-key",
          models: [{ id: MOCK_MODEL_ID, name: "Mock model", input: ["text", "image"] }],
        },
      },
    });
  });

  it("points a key-signed provider at the stand-in and defines nothing else", () => {
    expect(JSON.parse(mockProviderOverrideModelsJson(4321))).toEqual({
      providers: { openrouter: { baseUrl: "http://127.0.0.1:4321/v1" } },
    });
    expect(JSON.parse(mockProviderOverrideModelsJson(4321, "xai"))).toEqual({
      providers: { xai: { baseUrl: "http://127.0.0.1:4321/v1" } },
    });
  });
});

// The stand-in first mate names the captain's message its turn carries on its
// own calls, as the served ask_id sentence asks beside any wake (INF-11307). A
// form it cannot read, or an earlier message it takes for the turn's, leaves
// its calls unnamed or naming the wrong message.
describe("newestOpenAsk names the message the served turn carries", () => {
  // The rows and note as a first mate context served them on a journey run.
  const inTurn = { ask_id: "5ca3c26b", sent: "2026-12-10T21:16:35.896Z", state: IN_TURN };
  const earlier = { ask_id: "63871d90", sent: "2026-12-10T21:16:34.792Z", state: "working" };
  const earlierRunning = { ...earlier, running: ["SCR-1: Read the gas meter"] };
  const note =
    "open_asks lists the captain's messages not yet answered on a card they accepted, one per row by ask_id, at most the newest 12, by when each was sent; their words are in your conversation. A row leaves when its message ends or newer ones push it past the listed few. Each ends on its own accepted answering card; two messages about one task can end on the same card. open_work reads every one, with its words.";
  /** The contexts as the stand-in reads them: user turns inside a chat request's JSON body. */
  const served = (...contexts: Record<string, unknown>[]) =>
    JSON.stringify({
      messages: contexts.map((fields) => ({
        role: "user",
        content: `[fm-op] context (not the user)\n${encode({ ...fields, as_of: "2026-12-10T21:16:36.499Z" })}`,
      })),
    });
  const complete = (rows: unknown[]) => ({
    delivery: DELIVERY_COMPLETE,
    open_asks_note: note,
    open_asks: rows,
  });
  const changes = (open_asks: Record<string, unknown>) => ({
    delivery: DELIVERY_CHANGES,
    open_asks,
  });

  it.each([
    ["whole, as a table", complete([inTurn, earlier])],
    ["whole, as a list", complete([inTurn, earlierRunning])],
    ["changed rows, as a table", changes({ changed: [inTurn, earlier] })],
    ["changed rows, as a list", changes({ changed: [inTurn, earlierRunning] })],
  ])("%s", (_form, fields) => {
    expect(newestOpenAsk(served(fields))).toBe("5ca3c26b");
  });

  it("keeps the in-turn message an earlier context listed when a later one changes only an earlier row", () => {
    // The journey's conversation: the reader's start, answered and gone; the
    // carry question and the meter message; then only the carry row changes.
    const started = { ask_id: "aa009ef0", sent: "2026-12-10T21:16:30.112Z", state: IN_TURN };
    const waiting = { ...earlier, state: "waiting on the captain: card card-fm-1-07831d" };
    expect(
      newestOpenAsk(
        served(
          complete([started]),
          changes({ changed: [inTurn, earlier], removed: ["aa009ef0"] }),
          changes({ changed: [waiting] }),
        ),
      ),
    ).toBe("5ca3c26b");
  });

  // askCapture.ts cuts ids from a UUID's hex digits, so some read as a
  // number (all digits, or digits around one e) and the encoder quotes them.
  it.each(["12345678", "1234e567"])("reads an id the encoder quotes, %s", (ask_id) => {
    const quoted = { ...inTurn, ask_id, sent: "2026-12-10T21:16:36.020Z" };
    expect(newestOpenAsk(served(complete([quoted, earlier])))).toBe(ask_id);
    expect(newestOpenAsk(served(complete([quoted, earlierRunning])))).toBe(ask_id);
    expect(newestOpenAsk(served(complete([quoted, inTurn]), changes({ removed: [ask_id] })))).toBe(
      "5ca3c26b",
    );
  });

  it("names none when no message is in the turn, or the in-turn one was removed", () => {
    expect(newestOpenAsk(served(complete([earlier])))).toBeUndefined();
    expect(
      newestOpenAsk(served(complete([inTurn, earlier]), changes({ removed: ["5ca3c26b"] }))),
    ).toBeUndefined();
  });
});
