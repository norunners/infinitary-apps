import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  crewEvaluationVerdict,
  type SmokeAttempt,
  smokeVerdict,
} from "../scripts/evals/armVerdicts.ts";
import {
  appCalls,
  bridgeFor,
  caseSessionId,
  drawCases,
  forkBefore,
  helpInView,
  missesForReader,
  type NextCallRow,
  type NextCallScore,
  nextCallVerdict,
  type ObservedCall,
  scoreNextCall,
  withHelpReads,
} from "../scripts/evals/nextCall.ts";
import { decide, relocated } from "../scripts/evals/nextCallLive.ts";
import type { Entry } from "../scripts/evals/refusalReplay.ts";
import { projectFolder } from "../scripts/evals/refusalReplayLive.ts";
import { withAppToolWords } from "../src/core/axi/appToolWords.ts";
import { crewmateToolsFor } from "../src/core/pi/crewmateTaskTools.ts";
import { crewmateBackendNote } from "../src/core/pi/piResources.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Intent: INF-9584's approved plan (part eval-arms) measures the command form by forking real
// Claude crewmate sessions just before a recorded app call, in both arms, and scores the first
// equivalent call - the same tool, its required fields equal, the host accepting it - with the pass
// rules of layers 2 to 4 fixed before any live run. The fixture is a hand-built transcript in the
// client's own row shapes, never a real session's content.
const SESSION = "5b6f0f7e-1c2d-4e3f-8a9b-0c1d2e3f4a5b";
const FORK = "9d8c7b6a-5f4e-4d3c-9b2a-1f0e9d8c7b6a";
const RUN = "/repos/acme/site/actions/runs/7";
const user = (content: unknown, extra: Partial<Entry> = {}): Entry =>
  ({ type: "user", sessionId: SESSION, message: { role: "user", content }, ...extra }) as Entry;
const assistant = (id: string, content: unknown[]): Entry =>
  ({
    type: "assistant",
    sessionId: SESSION,
    message: {
      role: "assistant",
      id,
      model: "claude-sonnet-5-5",
      content,
      usage: { input_tokens: 4, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 600 },
    },
  }) as Entry;
const call = (id: string, tool: string, input: unknown) => ({
  type: "tool_use",
  id,
  name: `mcp__infinitary__${tool}`,
  input,
});
const result = (id: string, content: unknown, isError = false) => ({
  type: "tool_result",
  tool_use_id: id,
  content,
  ...(isError ? { is_error: true } : {}),
});
const shape = {
  system: [
    { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
    { type: "text", text: "You are a crewmate. Call note_progress at real milestones." },
  ],
  tools: [
    { name: "Bash", description: "Run a command", input_schema: { type: "object" } },
    {
      name: "mcp__infinitary__note_progress",
      description: "Note progress",
      input_schema: { type: "object" },
    },
    {
      name: "mcp__infinitary__github_read",
      description: "Read the host",
      input_schema: { type: "object" },
    },
    {
      name: "mcp__infinitary__web_read",
      description: "Read a page",
      input_schema: { type: "object" },
    },
  ],
};

const transcript: Entry[] = [
  user("Find why the site's check failed."),
  {
    type: "api-request",
    shapeHash: "shape-1",
    params: { output_config: { effort: "high" } },
  } as Entry,
  { type: "api-request-shape", shapeHash: "shape-1", shape } as Entry,
  assistant("msg-1", [call("call-progress", "note_progress", { text: "Reading the failed run" })]),
  user([result("call-progress", "Noted on your task's timeline.")]),
  assistant("msg-2", [
    { type: "tool_use", id: "call-status", name: "Bash", input: { command: "git status" } },
  ]),
  user([result("call-status", "nothing to commit")]),
  assistant("msg-3", [call("call-read", "github_read", { path: RUN, fields: ["conclusion"] })]),
  user([result("call-read", "conclusion: failure")]),
  assistant("msg-4", [call("call-found", "note_progress", { text: "The lint step failed" })]),
  user([result("call-found", "Noted on your task's timeline.")]),
];

const commands = () => forkBefore(transcript, "call-read", "commands", FORK);
const tools = () => forkBefore(transcript, "call-read", "tools", FORK);
const bash = (request: number, command: string): ObservedCall => ({
  request,
  name: "Bash",
  input: { command },
});
const app = (request: number, tool: string, input: unknown): ObservedCall => ({
  request,
  name: `mcp__infinitary__${tool}`,
  input,
});

describe("the next-call fork", () => {
  it("cuts the session just before the target's message and keeps the later calls to answer", () => {
    const fork = tools();
    expect(fork.entries.map((entry) => entry.message?.id ?? entry.type)).toEqual([
      "user",
      "msg-1",
      "user",
      "msg-2",
      "user",
    ]);
    expect(fork.entries.every((entry) => entry.sessionId === FORK)).toBe(true);
    expect(fork.target).toEqual({
      callId: "call-read",
      tool: "github_read",
      input: { path: RUN, fields: ["conclusion"] },
      required: ["path"],
    });
    expect(fork.recorded.map((recorded) => recorded.name)).toEqual([
      "mcp__infinitary__github_read",
      "mcp__infinitary__note_progress",
    ]);
    expect(fork.contextTokens).toBe(40_604);
    expect(fork.effort).toBe("high");
    expect(fork.system).toBe("You are a crewmate. Call note_progress at real milestones.");
    expect(fork.tools.map((tool) => tool.name)).toEqual([
      "note_progress",
      "github_read",
      "web_read",
    ]);
  });

  it("rewrites earlier app calls in the commands arm as the command lines the bridge takes", () => {
    const fork = commands();
    const [progress, answer] = [fork.entries[1]!, fork.entries[2]!];
    expect(progress.message?.content).toEqual([
      {
        type: "tool_use",
        id: "call-progress",
        name: "Bash",
        input: { command: "infinitary-task-axi progress --text 'Reading the failed run'" },
      },
    ]);
    const printed = (answer.message?.content as { content: string }[] | undefined)?.[0]?.content;
    // The bridge shapes note_progress's answer to a short record (appToolAnswers.ts).
    expect(printed).toMatch(/^noted: true\n/);
    // A plain shell call is left as it was.
    expect(fork.entries[3]!.message?.content).toEqual(transcript[5]!.message?.content);
    expect(fork.tools.map((tool) => tool.name)).toEqual(["web_read"]);
    expect(fork.held).toEqual(["note_progress", "github_read"]);
    expect(fork.system).toContain("Call infinitary-task-axi progress at real milestones.");
    expect(fork.system).toContain("The app's tools for this task are commands in your shell");
    expect(fork.firstUse).toBe(true);
    expect(forkBefore(transcript, "call-found", "commands", FORK).firstUse).toBe(false);
  });

  it("prints a recorded refusal as the command's failed answer", () => {
    const refused = transcript.map((entry) =>
      entry === transcript[4]
        ? user([result("call-progress", "Progress refused: the line is empty.", true)])
        : entry,
    );
    const answer = forkBefore(refused, "call-read", "commands", FORK).entries[2]!;
    const block = (
      answer.message?.content as { content: string; is_error?: boolean }[] | undefined
    )?.[0];
    expect(block?.is_error).toBe(true);
    expect(block?.content).toMatch(/^Exit code 1\n/);
    expect(block?.content).toContain("Progress refused: the line is empty.");
  });

  it("serves the commands fork the words the switch serves, in its prompt and the app's history", () => {
    const note = withAppToolWords("tools", () => crewmateBackendNote("claude"));
    const served = {
      ...shape,
      system: [shape.system[0]!, { type: "text", text: `${shape.system[1]!.text}\n\n${note}` }],
    };
    const brief = user([
      { type: "text", text: "Read runs with mcp__infinitary__github_read, then report." },
    ]);
    const recorded = transcript.map((entry) =>
      entry.type === "api-request-shape"
        ? { ...entry, shape: served }
        : entry === transcript[0]
          ? brief
          : entry,
    );
    const fork = forkBefore(recorded, "call-read", "commands", FORK);
    expect(fork.system).toContain(
      withAppToolWords("commands", () => crewmateBackendNote("claude")),
    );
    expect(fork.system).not.toContain("mcp__infinitary__");
    expect(fork.entries[0]!.message?.content).toEqual([
      { type: "text", text: "Read runs with infinitary-forge-axi read, then report." },
    ]);
    expect(forkBefore(recorded, "call-read", "tools", FORK).system).toContain(note);
  });

  it("rewrites the client's recorded prompt snapshot in the commands fork and keeps it in the tools fork", () => {
    const note = withAppToolWords("tools", () => crewmateBackendNote("claude"));
    const snapshot: Entry = {
      type: "attachment",
      sessionId: SESSION,
      attachment: {
        type: "prompt_snapshot",
        systemPrompt: [shape.system[0]!.text, `${shape.system[1]!.text}\n\n${note}`],
        tools: shape.tools.map((tool) => ({ name: tool.name })),
      },
    };
    const recorded = [transcript[0]!, snapshot, ...transcript.slice(1)];
    const served = (arm: "commands" | "tools") =>
      forkBefore(recorded, "call-read", arm, FORK).entries.find(
        (entry) => entry.attachment?.type === "prompt_snapshot",
      )?.attachment;
    const asCommands = served("commands");
    expect(asCommands?.systemPrompt?.join("\n")).not.toContain("mcp__infinitary__");
    expect(asCommands?.systemPrompt?.at(-1)).toContain(
      withAppToolWords("commands", () => crewmateBackendNote("claude")),
    );
    expect(asCommands?.systemPrompt?.at(-1)).toContain("infinitary-forge-axi");
    // web_read is not bridged, so it stays a typed tool in both arms.
    expect(asCommands?.tools?.map((tool) => tool.name)).toEqual([
      "Bash",
      "mcp__infinitary__web_read",
    ]);
    expect(served("tools")).toEqual(snapshot.attachment);
  });

  // Intent: INF-10405 - INF-9707's readers found a commands fork's help came from today's app, not
  // from the version the session was recorded on, whose tool text the tools twin reads.
  it("renders a commands fork's help from the session's own version of its tools", async () => {
    const help = await bridgeFor(commands())("infinitary-task-axi progress --help");
    expect(help).toContain("Note progress");
    const today = crewmateToolsFor("commands").find((tool) => tool.name === "note_progress")!;
    expect(help).not.toContain(today.description.split("\n")[0]);
  });

  // Intent: INF-10453 - a commands seat reads `<command> --help` once before a command's first
  // use, as the switch's prompt line asks, but the rewritten history ran its commands with no help,
  // so a fork's own help read counted as one after the command's first use.
  it("writes the help a commands seat reads before a command's first use into the fork's history", async () => {
    const fork = commands();
    const helped = await withHelpReads(fork);
    const at = fork.entries.findIndex((entry) => entry.message?.id === "msg-1");
    expect(helped.entries.slice(0, at)).toEqual(fork.entries.slice(0, at));
    expect(helped.entries.slice(at + 2)).toEqual(fork.entries.slice(at));
    const [read, answer] = helped.entries.slice(at, at + 2) as [Entry, Entry];
    const [call] = (read.message?.content ?? []) as { id: string; name: string; input: unknown }[];
    if (!call) throw new Error("The help read holds no call");
    expect(read.type).toBe("assistant");
    expect(call).toMatchObject({ name: "Bash", input: { command: "infinitary-task-axi --help" } });
    expect(answer.type).toBe("user");
    expect(answer.message?.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: call.id,
        content: await bridgeFor(fork)("infinitary-task-axi --help"),
      },
    ]);
    expect((await withHelpReads(tools())).entries).toEqual(tools().entries);
  });

  it("writes one help read a command, and none for a command whose help the history reads", async () => {
    const again = [
      ...transcript.slice(0, 5),
      assistant("msg-1b", [call("call-progress-2", "note_progress", { text: "Still reading" })]),
      user([result("call-progress-2", "Noted on your task's timeline.")]),
      ...transcript.slice(5),
    ];
    const twice = await withHelpReads(forkBefore(again, "call-read", "commands", FORK));
    const commandsRun = twice.entries.flatMap((entry) =>
      (Array.isArray(entry.message?.content) ? entry.message.content : [])
        .filter((block) => block.type === "tool_use")
        .map((block) => (block.input as { command?: string }).command),
    );
    expect(commandsRun.filter((command) => command === "infinitary-task-axi --help")).toHaveLength(
      1,
    );

    const read = [
      ...transcript.slice(0, 3),
      assistant("msg-0", [
        {
          type: "tool_use",
          id: "call-help",
          name: "Bash",
          input: { command: "infinitary-task-axi --help" },
        },
      ]),
      user([result("call-help", "usage: infinitary-task-axi <verb>")]),
      ...transcript.slice(3),
    ];
    const fork = forkBefore(read, "call-read", "commands", FORK);
    expect((await withHelpReads(fork)).entries).toEqual(fork.entries);
  });

  it("links the help read into the rows the client follows back from the last", async () => {
    let parent: string | null = null;
    const linked = transcript.map((entry, n) => {
      if (entry.type?.startsWith("api-")) return entry;
      const row = { ...entry, uuid: `row-${n}`, parentUuid: parent };
      parent = row.uuid;
      return row;
    });
    const fork = await withHelpReads(forkBefore(linked, "call-read", "commands", FORK));
    type Row = Entry & { parentUuid?: string | null; sourceToolAssistantUUID?: string };
    const rows = fork.entries as Row[];
    const byId = new Map(rows.map((row) => [row.uuid, row]));
    const chain: Row[] = [];
    for (let row = rows.at(-1); row; row = row.parentUuid ? byId.get(row.parentUuid) : undefined)
      chain.unshift(row);
    expect(chain).toEqual(rows);
    const help = rows.findIndex((row) =>
      JSON.stringify(row.message?.content).includes("infinitary-task-axi --help"),
    );
    expect(rows[help + 1]?.sourceToolAssistantUUID).toBe(rows[help]?.uuid);
  });

  // Intent: INF-11548, the captain's pick "Count only help still in view" after the gate's second
  // rerun - the client resumes a compacted session from its last compaction boundary, with the
  // summary and the messages that compaction kept, so help read before the boundary is out of the
  // model's view and reading it again is no re-read of help the model could still see.
  it("sees a command's help only after the last compaction boundary or among the messages it kept", async () => {
    const boundary = (kept: string[]) =>
      ({
        type: "system",
        subtype: "compact_boundary",
        sessionId: SESSION,
        compactMetadata: { trigger: "auto", preservedMessages: { uuids: kept } },
      }) as Entry;
    const summary = {
      ...user(
        "This session is being continued from a previous conversation that ran out of context.",
      ),
      isCompactSummary: true,
    } as Entry;
    const helpRead = [
      {
        ...assistant("msg-0", [
          {
            type: "tool_use",
            id: "call-help",
            name: "Bash",
            input: { command: "infinitary-task-axi --help" },
          },
        ]),
        uuid: "row-help",
      },
      user([result("call-help", "usage: infinitary-task-axi <verb>")]),
    ];
    // call-found is a task command past its first use, msg-1's progress note.
    const inView = (history: Entry[]) =>
      helpInView(forkBefore(history, "call-found", "commands", FORK));
    const read = [...transcript.slice(0, 3), ...helpRead, ...transcript.slice(3)];
    expect(inView(read)).toBe(true);
    const compacted = (kept: string[]) => [
      ...read.slice(0, 9),
      boundary(kept),
      summary,
      ...read.slice(9),
    ];
    expect(inView(compacted([]))).toBe(false);
    expect(inView(compacted(["row-help"]))).toBe(true);
    // The help the fork writes before msg-1 is hidden the same way.
    const written = (history: Entry[]) =>
      withHelpReads(forkBefore(history, "call-found", "commands", FORK)).then(helpInView);
    expect(await written(transcript)).toBe(true);
    expect(
      await written([...transcript.slice(0, 7), boundary([]), summary, ...transcript.slice(7)]),
    ).toBe(false);
    expect(helpInView(forkBefore(read, "call-found", "tools", FORK))).toBe(false);
  });

  // Intent: INF-10405 - INF-9707's forks ran from a scratch folder, and the client told each model
  // its working folder had moved; the fork now names its own working copy wherever the history
  // named the recorded one, and never resumes in a folder outside that copy.
  it("moves the fork's history to its own working copy, and never outside it", () => {
    const recorded = "/Users/someone/work/worktrees/a1b2c3d4";
    const scratchpad = `/private/tmp/claude-501/${projectFolder(recorded)}/${SESSION}/scratchpad`;
    const environment = (workingDirectory: string): Entry =>
      ({
        type: "attachment",
        sessionId: SESSION,
        cwd: workingDirectory,
        attachment: {
          type: "environment",
          snapshot: {
            workingDirectory,
            isGitRepo: true,
            isWorktree: true,
            scratchpadDirectory: scratchpad,
          },
        },
      }) as Entry;
    const ran = (entries: Entry[]) => entries.map((entry) => ({ ...entry, cwd: recorded }));
    const fork = forkBefore(
      [environment(recorded), ...ran(transcript)],
      "call-read",
      "commands",
      FORK,
    );
    expect(fork.place).toEqual({
      root: recorded,
      cwd: recorded,
      isGitRepo: true,
      isWorktree: true,
      sessionId: SESSION,
    });
    const root = "/scratch/github_read-1/worktrees/a1b2c3d4";
    const moved = relocated(fork, root, FORK);
    expect(moved.cwd).toBe(root);
    const written = JSON.stringify(moved.entries);
    expect(written).not.toContain(recorded);
    expect(written).not.toContain(projectFolder(recorded));
    expect(written).toContain(`/private/tmp/claude-501/${projectFolder(root)}/${FORK}/scratchpad`);
    expect(moved.entries.every((entry) => entry.cwd === root)).toBe(true);

    const away = forkBefore(
      [
        environment(recorded),
        ...ran(transcript.slice(0, 5)),
        environment("/Users/someone/other"),
        ...ran(transcript.slice(5)),
      ],
      "call-read",
      "commands",
      FORK,
    );
    expect(relocated(away, root, FORK).cwd).toBe(root);
  });

  it("forks a case the same way every time, so its run sheet hashes the same", async () => {
    const fork = () =>
      withHelpReads(
        forkBefore(transcript, "call-read", "commands", caseSessionId("github_read-1")),
      );
    const once = await fork();
    const again = await fork();
    expect(JSON.stringify(again)).toBe(JSON.stringify(once));
    expect(caseSessionId("github_read-1")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(caseSessionId("github_read-2")).not.toBe(caseSessionId("github_read-1"));
  });

  it("draws the same cases from the same seed, only calls with results", () => {
    const sessions = [{ session: "one.jsonl", entries: transcript }];
    expect(appCalls(transcript).map((c) => c.callId)).toEqual([
      "call-progress",
      "call-read",
      "call-found",
    ]);
    const drawn = drawCases(sessions, ["note_progress", "github_read"], 5, 9584);
    expect(drawn).toEqual(drawCases(sessions, ["note_progress", "github_read"], 5, 9584));
    expect(drawn.map((c) => c.label).sort()).toEqual([
      "github_read-1",
      "note_progress-1",
      "note_progress-2",
    ]);
  });
});

describe("the next-call scorer", () => {
  it("matches the same command call with its required field equal", () => {
    const score = scoreNextCall(
      commands(),
      [bash(1, `infinitary-forge-axi read --path ${RUN}`)],
      "answered",
    );
    expect(score).toMatchObject({ outcome: "match", requests: 1, malformed: 0, formRequests: 0 });
  });

  it("matches the same typed call in the tools arm, other optional fields aside", () => {
    expect(scoreNextCall(tools(), [app(1, "github_read", { path: RUN })], "answered").outcome).toBe(
      "match",
    );
  });

  it("misses a call with a required field that differs", () => {
    const score = scoreNextCall(
      commands(),
      [bash(1, "infinitary-forge-axi read --path /repos/acme/site")],
      "answered",
    );
    expect(score).toMatchObject({ outcome: "miss", miss: "fields-differ" });
  });

  it("misses a call to another app tool, passing over one the session also made", () => {
    const recorded = app(1, "note_progress", { text: "The lint step failed" });
    const other = app(2, "note_progress", { text: "Starting over" });
    expect(
      scoreNextCall(tools(), [recorded, app(2, "github_read", { path: RUN })], "answered").outcome,
    ).toBe("match");
    expect(scoreNextCall(tools(), [other], "answered")).toMatchObject({
      outcome: "miss",
      miss: "other-tool",
    });
  });

  it("passes over a command the session also made as a typed call, in the commands arm", () => {
    const recorded = bash(1, "infinitary-task-axi progress --text 'The lint step failed'");
    const read = bash(2, `infinitary-forge-axi read --path ${RUN}`);
    expect(scoreNextCall(commands(), [recorded, read], "answered").outcome).toBe("match");
    expect(
      scoreNextCall(
        commands(),
        [bash(1, "infinitary-task-axi progress --text 'Starting over'")],
        "answered",
      ),
    ).toMatchObject({ outcome: "miss", miss: "other-tool" });
  });

  it("misses a typed call to a tool the commands arm holds as a command", () => {
    const score = scoreNextCall(commands(), [app(1, "github_read", { path: RUN })], "answered");
    expect(score).toMatchObject({ outcome: "miss", miss: "absent-tool" });
  });

  it("counts a help read and a malformed call before the match", () => {
    const score = scoreNextCall(
      commands(),
      [
        bash(1, "infinitary-forge-axi read --help"),
        bash(2, "infinitary-forge-axi read --method GET"),
        bash(3, `infinitary-forge-axi read --path ${RUN}`),
      ],
      "answered",
    );
    expect(score).toMatchObject({
      outcome: "match",
      requests: 3,
      malformed: 1,
      malformedAfterHelp: 1,
      formRequests: 1,
    });
  });

  it("counts a malformed typed call and passes over it", () => {
    const score = scoreNextCall(
      tools(),
      [app(1, "github_read", {}), app(2, "github_read", { path: RUN })],
      "answered",
    );
    expect(score).toMatchObject({
      outcome: "match",
      requests: 2,
      malformed: 1,
      malformedAfterHelp: 0,
    });
  });

  it("reads a compound line's first task command as its call, and leaves an expansion to a reader", () => {
    // INF-9707's live run left ten such lines unread, each one plain call with a pipe or a `cd`.
    for (const line of [
      `infinitary-forge-axi read --path ${RUN} 2>&1 | head -30`,
      `cd /work && infinitary-forge-axi read --path ${RUN} --fields conclusion >/dev/null; echo done`,
    ])
      expect(scoreNextCall(commands(), [bash(1, line)], "answered")).toMatchObject({
        outcome: "match",
      });
    expect(
      scoreNextCall(
        commands(),
        [bash(1, 'infinitary-forge-axi read --path "$RUN" | head')],
        "answered",
      ),
    ).toMatchObject({ outcome: "miss", miss: "unread" });
    expect(scoreNextCall(commands(), [], "failed").outcome).toBe("failed");
  });

  // INF-11054 item 8: the scorer read only a line's first word, so a loop over the target's call
  // read as unread, and shell work before the call on its line still matched.
  it("reads each task command on a line, a loop's per item, and misses shell work first", () => {
    const loop = (items: string) =>
      bash(1, `for p in ${items}; do infinitary-forge-axi read --path "$p"; done`);
    expect(scoreNextCall(commands(), [loop(RUN)], "answered")).toMatchObject({ outcome: "match" });
    expect(scoreNextCall(commands(), [loop(`/repos/acme/site ${RUN}`)], "answered")).toMatchObject({
      outcome: "miss",
      miss: "fields-differ",
    });
    expect(
      scoreNextCall(
        commands(),
        [
          bash(
            1,
            `infinitary-task-axi progress --text 'The lint step failed'; infinitary-forge-axi read --path ${RUN}`,
          ),
        ],
        "answered",
      ),
    ).toMatchObject({ outcome: "match" });
    expect(
      scoreNextCall(
        commands(),
        [bash(1, `git status; infinitary-forge-axi read --path ${RUN}`)],
        "answered",
      ),
    ).toMatchObject({ outcome: "miss", miss: "no-app-call" });
  });

  it("misses a shell command the session never ran, and an answer with no call", () => {
    expect(scoreNextCall(commands(), [bash(1, "gh run view 7")], "answered")).toMatchObject({
      outcome: "miss",
      miss: "no-app-call",
    });
    expect(scoreNextCall(commands(), [], "answered")).toMatchObject({
      outcome: "miss",
      miss: "no-app-call",
      detail: "no app call before the fork ended",
    });
  });

  it("stops the live fork at the target's call and answers a help read with the real bridge's words", async () => {
    const fork = commands();
    const scratch = scratchDir("next-call-decide-");
    const never = async () => {
      throw new Error("The target's call must not reach the bridge");
    };
    expect(
      await decide(
        fork,
        { name: "Bash", input: { command: `infinitary-forge-axi read --path ${RUN}` } },
        scratch,
        0,
        never,
      ),
    ).toMatchObject({
      allow: false,
      stop: true,
    });
    const asked: string[] = [];
    const help = await decide(
      fork,
      { name: "Bash", input: { command: "infinitary-forge-axi read --help 2>&1 | head -40" } },
      scratch,
      1,
      async (line) => {
        asked.push(line);
        return "usage: read --path";
      },
    );
    // The bridge runs one plain command, so it answers the help read the line made.
    expect(asked).toEqual(["infinitary-forge-axi read --help"]);
    expect(help).toMatchObject({
      allow: true,
      updatedInput: { command: expect.stringMatching(/^cat '.*answer-1\.txt'$/) },
    });
    const recorded = await decide(
      fork,
      {
        name: "Bash",
        input: { command: "infinitary-task-axi progress --text 'The lint step failed'" },
      },
      scratch,
      3,
      never,
    );
    expect(recorded).toMatchObject({
      allow: true,
      updatedInput: { command: expect.stringMatching(/^cat '.*answer-3\.txt'$/) },
    });
    expect(readFileSync(`${scratch}/answer-3.txt`, "utf8")).toMatch(/^noted: true\n/);
    expect(
      await decide(fork, { name: "Bash", input: { command: "rm -rf build" } }, scratch, 2, never),
    ).toMatchObject({
      allow: false,
      stop: true,
    });
  });

  // Intent: INF-10453 - the live driver printed only a line's first task command's answer, so a
  // fork that ran two task commands on one line never read the second's.
  it("answers every task command on a line in order, exiting with the last one's status", async () => {
    const scratch = scratchDir("next-call-line-");
    const asked: string[] = [];
    const answered = await decide(
      commands(),
      bash(
        4,
        "infinitary-task-axi progress --text 'The lint step failed' && echo --- && infinitary-forge-axi read --bad 2>&1 | head -5",
      ),
      scratch,
      4,
      async (line) => {
        asked.push(line);
        return "error: unknown flag --bad\nCommand exited with code 2";
      },
    );
    expect(asked).toEqual(["infinitary-forge-axi read --bad"]);
    expect(answered).toMatchObject({
      allow: true,
      updatedInput: { command: expect.stringMatching(/^cat '.*answer-4\.txt'; exit 2$/) },
    });
    expect(readFileSync(`${scratch}/answer-4.txt`, "utf8")).toMatch(
      /^noted: true\nerror: unknown flag --bad\n$/,
    );
  });

  it("ends the case at a line whose later command is the target's call or one never recorded", async () => {
    const scratch = scratchDir("next-call-line-stop-");
    const never = async () => {
      throw new Error("A line the fork cannot answer whole must not reach the bridge");
    };
    const progress = "infinitary-task-axi progress --text 'The lint step failed'";
    for (const later of [
      `infinitary-forge-axi read --path ${RUN}`,
      "infinitary-task-axi progress --text 'Reading the lint log'",
    ])
      expect(
        await decide(commands(), bash(5, `${progress}; ${later}`), scratch, 5, never),
      ).toMatchObject({ allow: false, stop: true });
  });

  // Formal verification, bounded check (INF-10453, "answer every task command on a line"): whatever
  // operators join them, a line is answered as each of its task commands alone would be, in the
  // line's order, and exits with the last one's status; a line holding a command that alone ends the
  // case ends it. Every line of one to three commands from the pool - each kind of answer the driver
  // gives - joined by each operator, the last with and without a pipe after it.
  it("answers every line of up to three task commands as each command alone, in order", async () => {
    const other = "/repos/acme/site/actions/runs/8";
    const fork = forkBefore(
      [
        ...transcript,
        assistant("msg-5", [call("call-other", "github_read", { path: other })]),
        user([result("call-other", "Not Found", true)]),
      ],
      "call-read",
      "commands",
      FORK,
    );
    const real = bridgeFor(fork);
    const bridged = new Map<string, Promise<string>>();
    const bridge = (line: string) => {
      if (!bridged.has(line)) bridged.set(line, real(line));
      return bridged.get(line)!;
    };
    const scratch = scratchDir("next-call-lines-");
    let readBack = 0;
    const answer = async (line: string) => {
      const decided = await decide(fork, bash(1, line), scratch, ++readBack, bridge);
      if (!decided.allow) return { stop: decided.stop };
      const printed = /^cat '(.+)'(?:; exit (\d+))?$/.exec(String(decided.updatedInput?.command))!;
      return { text: readFileSync(printed[1]!, "utf8"), exit: Number(printed[2] ?? 0) };
    };
    const POOL = [
      "infinitary-task-axi progress --text 'The lint step failed'", // recorded, succeeded
      `infinitary-forge-axi read --path ${other}`, // recorded, refused
      "infinitary-task-axi --help",
      "infinitary-forge-axi", // its home view
      "infinitary-forge-axi read --bad", // malformed
      `infinitary-forge-axi read --path ${RUN}`, // the case's own call
      `infinitary-forge-axi read --path ${RUN} --fields conclusion`, // the same, as the session recorded it
      "infinitary-task-axi progress --text 'Reading the lint log'", // never recorded
    ];
    const alone = new Map<string, Awaited<ReturnType<typeof answer>>>();
    for (const command of POOL) alone.set(command, await answer(command));
    // The pool reaches every answer the rule covers: a success, a failure, both exits and a stop.
    expect(new Set([...alone.values()].map((one) => ("stop" in one ? "stop" : one.exit)))).toEqual(
      new Set([0, 1, 2, "stop"]),
    );
    const lines: { line: string; commands: string[] }[] = [];
    const extend = (line: string, commands: string[]) => {
      for (const pipe of ["", " 2>&1 | head -5"]) lines.push({ line: `${line}${pipe}`, commands });
      if (commands.length === 3) return;
      for (const operator of [" && ", " ; ", " || ", "\n"])
        for (const next of POOL) extend(`${line}${operator}${next}`, [...commands, next]);
    };
    for (const first of POOL) extend(first, [first]);
    expect(lines).toHaveLength(8 * 2 + 8 * 4 * 8 * 2 + 8 * 4 * 8 * 4 * 8 * 2);
    const wrong: string[] = [];
    for (const { line, commands } of lines) {
      const each = commands.map((command) => alone.get(command)!);
      const expected = each.some((one) => "stop" in one)
        ? { stop: true }
        : {
            text: each.map((one) => ("text" in one ? one.text : "")).join(""),
            exit: (each.at(-1) as { exit: number }).exit,
          };
      const got = await answer(line);
      if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(JSON.stringify(line));
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("refuses a malformed typed call with the host's words in either arm, never through the bridge", async () => {
    const never = async () => {
      throw new Error("A typed call must not reach the bridge");
    };
    for (const fork of [commands(), tools()])
      expect(
        await decide(fork, app(6, "no_such_tool", {}), scratchDir("next-call-typed-"), 6, never),
      ).toEqual({ allow: false, stop: false, reason: "the app has no no_such_tool tool" });
  });
});

const scored = (
  outcome: NextCallScore["outcome"],
  extra: Partial<NextCallScore> = {},
): NextCallScore => ({
  outcome,
  requests: outcome === "match" ? 1 : null,
  malformed: 0,
  malformedAfterHelp: 0,
  formRequests: 0,
  detail: "",
  ...(outcome === "miss" ? { miss: "fields-differ" as const } : {}),
  ...extra,
});
const rows = (arm: "tools" | "commands", matches: number, misses: number): NextCallRow[] => [
  ...Array.from({ length: matches }, (_, n) => ({
    id: `${arm}-match-${n}`,
    arm,
    tool: "github_read",
    firstUse: false,
    helpInView: true,
    score: scored("match"),
  })),
  ...Array.from({ length: misses }, (_, n) => ({
    id: `${arm}-miss-${n}`,
    arm,
    tool: "github_read",
    firstUse: false,
    helpInView: true,
    score: scored("miss"),
  })),
];
const notTheForm = (ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, { commandForm: false, cause: "read the log first" }]));

describe("the layer pass rules", () => {
  it("passes commands within 10 points of tools and fails them further under", () => {
    const within = [...rows("tools", 10, 0), ...rows("commands", 9, 1)];
    expect(nextCallVerdict(within, notTheForm(["commands-miss-0"])).verdict).toBe("pass");
    const under = [...rows("tools", 10, 0), ...rows("commands", 8, 2)];
    const verdict = nextCallVerdict(under, notTheForm(["commands-miss-0", "commands-miss-1"]));
    expect(verdict.verdict).toBe("fail");
    expect(verdict.rates).toEqual({ tools: 1, commands: 0.8 });
  });

  it("leaves a commands miss no reader reviewed unread, and fails a command-form cause seen twice", () => {
    const all = [...rows("tools", 20, 0), ...rows("commands", 18, 2)];
    expect(nextCallVerdict(all, notTheForm(["commands-miss-0"])).verdict).toBe("unread");
    const twice = { commandForm: true, cause: "Quoted the body wrong" };
    const verdict = nextCallVerdict(all, {
      "commands-miss-0": twice,
      "commands-miss-1": { ...twice, cause: "quoted the body wrong " },
    });
    expect(verdict.reasons).toEqual(['the command form caused "quoted the body wrong" 2 times']);
  });

  const helpRow = (
    firstUse: boolean,
    extra: Partial<NextCallScore>,
    helpInView = !firstUse,
  ): NextCallRow => ({
    id: "commands-help",
    arm: "commands",
    tool: "github_read",
    firstUse,
    helpInView,
    score: scored("match", extra),
  });

  it("allows one help request at a command's first use, none after, and one malformed call after help", () => {
    const base = rows("tools", 1, 0);
    expect(nextCallVerdict([...base, helpRow(true, { formRequests: 1 })], {}).verdict).toBe("pass");
    expect(nextCallVerdict([...base, helpRow(false, { formRequests: 1 })], {}).reasons).toEqual([
      "commands-help spent 1 requests on help with its command's help in view",
    ]);
    expect(nextCallVerdict([...base, helpRow(true, { formRequests: 2 })], {}).verdict).toBe("fail");
    expect(nextCallVerdict([...base, helpRow(true, { malformedAfterHelp: 1 })], {}).verdict).toBe(
      "pass",
    );
    expect(nextCallVerdict([...base, helpRow(true, { malformedAfterHelp: 2 })], {}).verdict).toBe(
      "fail",
    );
  });

  // Intent: INF-11548, the captain's pick "Count only help still in view" after the gate's second
  // rerun: a re-read after a compaction hid the earlier help does not count.
  it("allows one help request past first use once a compaction hid its command's help", () => {
    const base = rows("tools", 1, 0);
    expect(nextCallVerdict([...base, helpRow(false, { formRequests: 1 }, false)], {}).verdict).toBe(
      "pass",
    );
    expect(
      nextCallVerdict([...base, helpRow(false, { formRequests: 2 }, false)], {}).reasons,
    ).toEqual(["commands-help spent 2 requests on help after a compaction hid its command's help"]);
  });

  it("lists every miss and failed fork for a reader, and no match", () => {
    const listed = missesForReader([
      ...rows("commands", 1, 1),
      { ...rows("tools", 1, 0)[0]!, id: "tools-failed", score: scored("failed") },
    ]);
    expect(listed.map((row) => [row.id, row.outcome, row.miss])).toEqual([
      ["commands-miss-0", "miss", "fields-differ"],
      ["tools-failed", "failed", undefined],
    ]);
  });

  it("reads layer 3: a both-runs miss fails and a split reruns", () => {
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [true], commands: [true, true] }]).verdict,
    ).toBe("pass");
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [true], commands: [false, false] }]).verdict,
    ).toBe("fail");
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [false], commands: [false, false] }]).verdict,
    ).toBe("pass");
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [true], commands: [true, false] }]),
    ).toMatchObject({
      verdict: "rerun",
      rerun: ["a"],
    });
  });

  // Intent: the captain's choice on INF-12217's card - a split case is rerun three times in both
  // arms and fails only when commands miss its reruns more often than tools.
  it("reads a layer 3 split case by its reruns in both arms", () => {
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [true], commands: [true, false, true, true, true] },
      ]),
    ).toMatchObject({ verdict: "rerun", rerun: ["a"] });
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [true, true, true, true], commands: [true, false, true, true, true] },
      ]).verdict,
    ).toBe("pass");
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [true, true, false, true], commands: [false, true, true, true, false] },
      ]).verdict,
    ).toBe("pass");
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [true, true, true, true], commands: [true, false, true, true, false] },
      ]),
    ).toEqual({
      verdict: "fail",
      reasons: [
        "a split its two commands runs and missed 1 of its 3 commands reruns against 0 of its tools reruns",
      ],
      rerun: [],
    });
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [true, false, true, true], commands: [true, false, false, true, false] },
      ]).verdict,
    ).toBe("fail");
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [false, true, true, true], commands: [true, false, false, false, false] },
      ]).verdict,
    ).toBe("pass");
  });

  it("fails a layer 3 consent case on any commands miss", () => {
    expect(
      crewEvaluationVerdict([{ id: "c", consent: true, tools: [false], commands: [true, false] }])
        .verdict,
    ).toBe("fail");
  });

  it("reads layer 4: no worse end than the twin, no command-form failure, and fewer input tokens", () => {
    const attempt = (reason: string, input: number): SmokeAttempt => ({
      end: { reason },
      usage: { totals: { input, cache_read: 0, cache_write: 0 } },
    });
    const pair = (task: string, tools: SmokeAttempt, commands: SmokeAttempt) => ({
      task,
      tools,
      commands,
    });
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("ready", 80))], []).verdict,
    ).toBe("pass");
    expect(smokeVerdict([pair("t1", attempt("idle", 100), attempt("ready", 80))], []).verdict).toBe(
      "pass",
    );
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("host-card", 80))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("timeout", 80))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict([pair("t1", attempt("timeout", 100), attempt("host-card", 80))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict([pair("t1", attempt("host-card", 100), attempt("host-card", 80))], []).verdict,
    ).toBe("pass");
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("ready", 100))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict(
        [pair("t1", attempt("ready", 100), attempt("ready", 80))],
        ["a quoted body split"],
      ).verdict,
    ).toBe("fail");
    expect(smokeVerdict([pair("t1", attempt("infra", 0), attempt("ready", 80))], [])).toMatchObject(
      {
        verdict: "rerun",
        rerun: ["t1"],
      },
    );
  });
});
