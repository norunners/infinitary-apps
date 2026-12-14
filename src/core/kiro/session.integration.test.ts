import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { recordNameOf, type SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { createKiroSessionFactory } from "./session";

// A real child process speaking Kiro 3.10's ACP wire. No installed CLI or credentials.
const client = `
const send = (body) => console.log(JSON.stringify({ jsonrpc: "2.0", ...body }));
let model;
let pending;
require("node:readline").createInterface({input: process.stdin}).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const fail = (code) => send({id, error: {code, message: "refused"}});
  if (method === "initialize") return send({id, result: {protocolVersion: 1}});
  if (method === "session/new" || method === "session/load") {
    const [server] = params.mcpServers;
    if (server.type !== "http" || !server.url.endsWith("/mcp") || !server.headers.length) return fail(-32602);
    if (params.sessionId === "missing") return fail(-32002);
    return send({id,result: method === "session/load" ? {} : {sessionId: "sess_new"}});
  }
  if (method === "session/set_config_option") {
    model = params.value;
    return send({id,result: {configOptions: [{id: params.configId, currentValue: model}]}});
  }
  if (method === "session/cancel") return send({id: pending, result: {stopReason: "cancelled"}});
  if (method !== "session/prompt") return fail(-32601);
  const {sessionId, prompt} = params;
  const text = prompt.at(-1).text;
  const update = (update) => send({method:"session/update",params:{sessionId,update}});
  if (text === "auth") return fail(-32000);
  if (text === "quota") update({stopReason:"usage_limit"});
  if (text === "fail") return fail(-32603);
  if (text === "wait") pending = id;
  update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:[model,...prompt.map(x=>x.text)].join("|")}});
  if (text !== "wait") send({id,result:{stopReason:"end_turn"}});
});
`;

async function start(previous?: string) {
  const dir = scratchDir("kiro-acp-");
  const onCutOff = vi.fn();
  const factory = createKiroSessionFactory({
    clientVersion: "test",
    onCutOff,
    launch: (env, root) => ({
      command: process.execPath,
      args: ["-e", client],
      cwd: dir,
      env: { ...env, XDG_DATA_HOME: root },
    }),
  });
  const session = await factory.open({
    owner: "task",
    machine: "local",
    cwd: dir,
    binding: { backend: "kiro", accountId: "work", rootDir: dir },
    model: { provider: "kiro", id: "auto" },
    thinking: { level: "off" },
    instructions: { base: "Task rules" },
    builtins: "coding",
    tools: [
      boundTool({
        name: "example",
        label: "Example",
        description: "Example",
        parameters: Type.Object({}),
        run: () => ({ text: "ok" }),
      }),
    ],
    shape: {
      turns: "rolling",
      record: { dir, ...(previous ? { resume: { backend: "kiro", sessionId: previous } } : {}) },
    },
  });
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { session, dir, events, onCutOff };
}

it.each([
  [undefined, "sess_new"],
  ["saved", "saved"],
  ["missing", "sess_new"],
])(
  "opens from %s, records replies under the vendor ID and reattaches after detach",
  async (previous, id) => {
    const { session, dir, events } = await start(previous);
    try {
      expect(session.sessionId).toBe(id);
      const path = join(dir, `${recordNameOf(`kiro:${id}`)}.jsonl`);
      expect(session.recordPath()).toBe(path);
      await session.prompt("Hello");
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "input_read",
          textSha256: createHash("sha256").update("Hello").digest("hex"),
        }),
      );
      expect(events.at(-1)).toEqual({ type: "turn_closed", text: "auto|Task rules|Hello" });
      await session.detach();
      await session.prompt("Again");
      expect(session.sessionId).toBe(id);
      expect(events.at(-1)).toEqual({ type: "turn_closed", text: "auto|Task rules|Again" });
      const rows = readFileSync(path, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(rows.map((row) => row.message?.role ?? row.type)).toEqual([
        "session",
        "user",
        "assistant",
        "user",
        "assistant",
      ]);
    } finally {
      session.dispose();
      await session.closed();
    }
  },
);

it.each([
  ["auth", "signed_out"],
  ["quota", "no_headroom"],
  ["fail", undefined],
])("reports %s once and holds only the account with a typed cut-off", async (input, reason) => {
  const { session, events, onCutOff } = await start();
  try {
    await session.prompt(input);
    expect(events.filter((event) => event.type === "turn_failed")).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: "turn_closed" });
    expect(onCutOff.mock.calls).toEqual(reason ? [["work", { class: reason }]] : []);
  } finally {
    session.dispose();
    await session.closed();
  }
});

it("keeps a turn open after a steer and reports the caller's cancellation", async () => {
  const { session, events } = await start();
  try {
    const ready = deferred<void>();
    session.subscribe((event) => {
      if (event.type === "assistant_delta") ready.resolve();
    });
    const turn = session.prompt("wait");
    await ready.promise;
    await session.steer("Guidance");
    expect(session.isStreaming()).toBe(true);
    await session.abort("Time expired");
    await turn;
    expect(events).toContainEqual({ type: "turn_failed", taskId: "task", error: "Time expired" });
    expect(events.filter((event) => event.type === "turn_closed")).toHaveLength(1);
  } finally {
    session.dispose();
    await session.closed();
  }
});
