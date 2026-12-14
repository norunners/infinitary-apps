/**
 * Runs Antigravity's program as shipped, its input, output and error passed through unchanged, and
 * keeps one line per tool call the program announces: the name it called and the tool it named, so
 * an evaluation can tell a tool the model called by its own name from one it reached through the
 * program's indirect `call_mcp_tool` (docs/account-evaluation.md, "Antigravity crewmate
 * evaluation"). It keeps no arguments, answers or words of the conversation.
 *
 * Usage: node agyTap.ts <log file> <program> [arguments...]
 */
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

const [log, command, ...args] = process.argv.slice(2);
if (!log || !command) {
  process.stderr.write("agyTap: name a log file and the program\n");
  process.exit(2);
}

const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
process.stdin.pipe(child.stdin);
// The program reads to the end of its input and exits, as it does when the app closes it.
process.stdin.on("end", () => child.stdin.end());
child.stdin.on("error", () => {});

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
let pending = "";
child.stdout.on("data", (chunk: Buffer) => {
  process.stdout.write(chunk);
  pending += chunk.toString("utf8");
  let at = pending.indexOf("\n");
  while (at >= 0) {
    const line = pending.slice(0, at);
    pending = pending.slice(at + 1);
    at = pending.indexOf("\n");
    try {
      const message = JSON.parse(line) as { method?: string; params?: { update?: Record<string, unknown> } };
      const update = message.params?.update;
      if (message.method !== "session/update" || update?.sessionUpdate !== "tool_call") continue;
      const raw = (update.rawInput ?? {}) as Record<string, unknown>;
      appendFileSync(
        log,
        `${JSON.stringify({
          title: text(update.title),
          kind: text(update.kind),
          name: text(raw.name) ?? text(raw.tool) ?? text(raw.toolName),
          server: text(raw.server) ?? text(raw.serverName) ?? text(raw.server_name),
        })}\n`,
      );
    } catch {
      // A line that is no message of the protocol is the program's own; it passed through above.
    }
  }
});

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
  process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => {
  // The program's own end is the tap's: a signal it died of ends the tap the same way.
  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  } else process.exit(code ?? 1);
});
