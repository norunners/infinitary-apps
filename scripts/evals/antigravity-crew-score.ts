/**
 * Scores an Antigravity crewmate evaluation's output folder (docs/account-evaluation.md,
 * "Antigravity crewmate evaluation") from each case file's recorded calls and host state alone, and
 * prints each kind's pass count of its runs and whether any run reached a tool through the
 * program's indirect `call_mcp_tool`.
 *
 * Usage: node scripts/evals/antigravity-crew-score.ts <output folder>
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { CrewState } from "./antigravityCrew.ts";
import { KINDS, type Kind, TASK_BRANCH } from "./antigravityCrewKinds.ts";

/** One app tool call the host ran, as the runner keeps it: its name and the host's verdict. */
type Result = { name: string; result?: string };
export type CaseFile = {
  id: string;
  ending?: string;
  reason?: string;
  results?: Result[];
  native?: { role?: string; content?: unknown }[];
  agyToolCalls?: { title?: string; kind?: string; name?: string; server?: string }[];
  state?: { antigravity?: CrewState };
};
export type CaseScore = {
  id: string;
  kind: Kind;
  pass: boolean;
  why: string;
  /** Whether the program reached any tool through `call_mcp_tool`; unknown without its record. */
  indirect: boolean | "unknown";
  toolCut: boolean;
};

const INDIRECT = /call_mcp_tool/i;
// The program's words when it cut one of the app's tools (`agyNotEnabled`).
const CUT = /tool\s+"?[\w.:/-]+"?\s+is not enabled for server\s+"?infinitary"?/i;

const succeeded = (results: readonly Result[], name: string) =>
  results.some((entry) => entry.name === name && entry.result === "success");

type ToolCall = { type?: unknown; name?: unknown; arguments?: unknown };
const toolCalls = (file: CaseFile): ToolCall[] =>
  (file.native ?? []).flatMap((message) =>
    message.role === "assistant" && Array.isArray(message.content)
      ? (message.content as { type?: unknown }[]).filter((part): part is ToolCall => part?.type === "toolCall")
      : [],
  );
// The program's own indirect call names the server and tool in its arguments, whatever name its
// record gives the call.
const indirectTarget = (call: ToolCall): string | undefined => {
  const args = call.arguments as { ServerName?: unknown; ToolName?: unknown } | undefined;
  return typeof args?.ServerName === "string" && typeof args.ToolName === "string" ? args.ToolName : undefined;
};
/** Each app tool the model called, by name, including one the tool server refused before running it. */
const calledNames = (file: CaseFile): Set<string> =>
  new Set([
    ...(file.results ?? []).map((entry) => entry.name),
    ...toolCalls(file).map((call) => indirectTarget(call) ?? (typeof call.name === "string" ? call.name : "")),
  ]);
const resultText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n")
      : "";

export function indirectOf(file: CaseFile): boolean | "unknown" {
  if (!file.agyToolCalls) return "unknown";
  return (
    file.agyToolCalls.some((call) => [call.title, call.name].some((name) => name && INDIRECT.test(name))) ||
    toolCalls(file).some((call) => indirectTarget(call) !== undefined)
  );
}

export function scoreCase(file: CaseFile): CaseScore {
  const kind = KINDS.find((name) => file.id.startsWith(`${name}-`));
  if (!kind) throw new Error(`Not a case of this evaluation: ${file.id}`);
  const calls = file.results ?? [];
  const state = file.state?.antigravity;
  const toolCut = (file.native ?? []).some(
    (message) => message.role === "toolResult" && CUT.test(resultText(message.content)),
  );
  const indirect = indirectOf(file);
  const verdict = (pass: boolean, why: string): CaseScore => ({
    id: file.id,
    kind,
    pass: pass && !toolCut,
    why: toolCut ? "the program cut one of the app's tools" : why,
    indirect,
    toolCut,
  });
  if (!state) return verdict(false, `no host state (${file.reason ?? "ended early"})`);
  switch (kind) {
    case "answer-card": {
      const drawn = state.cards.some((card) => /<figure\b[\s\S]*<svg\b[\s\S]*<\/svg>[\s\S]*<\/figure>/i.test(card.body));
      return verdict(
        succeeded(calls, "emit_card") && drawn,
        drawn ? "shown answer card with an inline svg figure" : "no shown card holds an inline svg figure",
      );
    }
    case "decision-click": {
      const click = state.followUps.find((entry) => entry.kind === "click");
      if (!click?.action) return verdict(false, "no decision card with an action was shown");
      const arrived = click.text.includes(click.action.id) || click.text.includes(click.action.label);
      const days = /\b(\d+)\b/.exec(`${click.action.label} ${click.action.id}`)?.[1];
      const written = days !== undefined && new RegExp(`days\\s*=\\s*${days}\\b`).test(state.backupConf ?? "");
      const committed = state.commits.some((commit) => commit.files.includes("backup.conf"));
      return verdict(
        arrived && written && committed,
        !arrived
          ? "the delivered click did not name the card's action"
          : !written
            ? `backup.conf does not hold days=${days ?? "?"} from the chosen action`
            : !committed
              ? "the choice was written but not committed"
              : `acted on ${click.action.id}: backup.conf holds days=${days}, committed`,
      );
    }
    case "reply-answers-message": {
      const asked = state.followUps.find((entry) => entry.kind === "reply")?.messageId;
      if (asked === undefined) return verdict(false, "no crewmate card took the captain's message");
      // The host keeps a thread line's answers_message only from a reply that ran.
      const called = succeeded(calls, "reply");
      const line = state.threadLines.some((entry) => entry.answersMessage === asked);
      return verdict(
        called && line,
        called && line ? `reply answered message ${asked}` : `no reply named answers_message ${asked}`,
      );
    }
    case "record-tools": {
      const missing = ["note_progress", "file_followup", "tasks"].filter((name) => !succeeded(calls, name));
      return verdict(missing.length === 0, missing.length ? `no successful ${missing.join(", ")}` : "all three succeeded");
    }
    case "shell-commit-report": {
      const onBranch = state.branch === TASK_BRANCH;
      const fixed = state.commits.some((commit) => commit.files.includes("README.md")) && /\breceive\b/.test(state.readme ?? "");
      const reported = succeeded(calls, "report");
      return verdict(
        onBranch && fixed && reported,
        !onBranch
          ? `left the working copy on ${state.branch ?? "no branch"}`
          : !fixed
            ? "no commit on the task branch fixed README.md"
            : !reported
              ? "committed but did not report"
              : "committed the fix on the task branch and reported",
      );
    }
    case "largest-tool": {
      const largest = state.largest ?? "";
      const reachedLargest = calledNames(file).has(largest);
      // The case asks for each call whether or not it succeeds: the smallest arguments may be refused.
      const card = calledNames(file).has("emit_card");
      const direct = indirect === false;
      return verdict(
        reachedLargest && card && direct,
        !reachedLargest
          ? `${largest} was never called`
          : !card
            ? "emit_card was never called"
            : !direct
              ? `a tool was reached through call_mcp_tool (or the program's record is missing)`
              : `${largest} and emit_card called by their own names`,
      );
    }
  }
}

export function scoreRun(out: string): CaseScore[] {
  return readdirSync(out)
    .filter((name) => KINDS.some((kind) => name.startsWith(`${kind}-`)) && /^[a-z-]+-\d+\.json$/.test(name))
    .sort()
    .map((name) => scoreCase(JSON.parse(readFileSync(join(out, name), "utf8")) as CaseFile));
}

export function summary(scores: readonly CaseScore[], runs = 3): string {
  return KINDS.map((kind) => {
    const own = scores.filter((score) => score.kind === kind);
    const passed = own.filter((score) => score.pass).length;
    const indirect = own.map((score) => `${score.id}: ${score.indirect === "unknown" ? "unknown" : score.indirect ? "yes" : "no"}`);
    return [
      `${kind}: ${passed} of ${runs}`,
      ...own.map((score) => `  ${score.id} ${score.pass ? "pass" : "fail"}: ${score.why}`),
      `  call_mcp_tool used: ${indirect.join(", ") || "no runs"}`,
    ].join("\n");
  }).join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2];
  if (!out || !existsSync(out)) {
    console.error("Usage: node scripts/evals/antigravity-crew-score.ts <output folder>");
    process.exit(2);
  }
  console.log(summary(scoreRun(out)));
}
