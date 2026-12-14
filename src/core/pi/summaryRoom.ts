import { clampMaxTokensToContext } from "@earendil-works/pi-ai/api/simple-options";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import {
  type AgentSession,
  convertToLlm,
  findCutPoint,
  type SessionEntry,
  serializeConversation,
  sessionEntryToContextMessages,
} from "@earendil-works/pi-coding-agent";

/**
 * Whether Pi's next summary would be left fewer than `reserve` tokens to be
 * written in (issue #984). Pi's compactor summarizes the turns its last
 * summary kept and everything since, less the newest turns it keeps
 * (`findCutPoint`), in one request, or two when the cut splits a turn. Each
 * request is built here as Pi builds it - the turns as `serializeConversation`
 * writes them, after the summary it updates - and measured by the clamp Pi's
 * adapters apply to every request's output. That clamp counts a request at 3.5
 * characters a token, above what the conversation counts as (Pi's 4, or the
 * provider's usage), so near a full window the summary stops fitting before
 * the conversation does, and a summary Pi starts there is cut. Pi's fixed
 * summary instructions, a few hundred tokens Pi does not export, are left out
 * of the count.
 */
export async function summaryCrowded(session: AgentSession, reserve: number): Promise<boolean> {
  const model = session.model;
  if (!model || model.contextWindow <= 0) return false;
  const branch = session.sessionManager.getBranch();
  const last = branch.findLastIndex((entry) => entry.type === "compaction");
  // Pi refuses to summarize again right after a summary ("Already compacted").
  if (last >= 0 && last === branch.length - 1) return false;
  let entries: SessionEntry[] = branch;
  let previous = "";
  if (last >= 0) {
    const summary = branch[last] as Extract<SessionEntry, { type: "compaction" }>;
    const kept = branch.findIndex((entry) => entry.id === summary.firstKeptEntryId);
    entries = [
      ...branch.slice(kept >= 0 && kept < last ? kept : last + 1, last),
      ...branch.slice(last + 1),
    ];
    previous = `<previous-summary>\n${summary.summary}\n</previous-summary>\n\n`;
  }
  const cut = findCutPoint(
    entries,
    0,
    entries.length,
    session.settingsManager.getCompactionKeepRecentTokens(model),
  );
  const historyEnd = cut.isSplitTurn ? cut.turnStartIndex : cut.firstKeptEntryIndex;
  const requests = [
    { entries: entries.slice(0, historyEnd), previous },
    ...(cut.isSplitTurn
      ? [{ entries: entries.slice(cut.turnStartIndex, cut.firstKeptEntryIndex), previous: "" }]
      : []),
  ];
  return requests.some(({ entries: part, previous: before }) => {
    const messages = part.flatMap((entry) =>
      entry.type === "compaction" ? [] : sessionEntryToContextMessages(entry),
    );
    if (messages.length === 0) return false;
    const text = `<conversation>\n${serializeConversation(convertToLlm(messages))}\n</conversation>\n\n${before}`;
    const context = normalizeContext({
      messages: [{ role: "user", content: [{ type: "text", text }], timestamp: 0 }],
    });
    return clampMaxTokensToContext(model, context, reserve) < reserve;
  });
}
