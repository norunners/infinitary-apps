import { userTextOf } from "../../src/shared/servedFrame";

/**
 * Whether a Claude client's transcript entries show `text` handed to the
 * client as a message queued behind a running turn. The client records a
 * string message's words on its enqueue, and a message sent as text blocks,
 * as typed words travel, with no words at all: its words appear only once the
 * turn takes it, on a `queued_command` attachment. So for those an enqueue
 * the client has not dequeued yet is what shows the message is in its hands.
 */
export function holdsQueued(entries: readonly Record<string, unknown>[], text: string): boolean {
  // The client takes queued messages in order; each place says whether its
  // enqueue carried no words.
  const queue: boolean[] = [];
  for (const entry of entries) {
    if (entry.type === "queue-operation") {
      if (entry.operation === "enqueue") {
        if (userTextOf(entry.content).includes(text)) return true;
        queue.push(entry.content === undefined);
      } else if (entry.operation === "dequeue" || entry.operation === "remove") {
        queue.shift();
      }
    }
    const attachment = entry.attachment as { type?: unknown; prompt?: unknown } | undefined;
    if (attachment?.type === "queued_command" && userTextOf(attachment.prompt).includes(text)) {
      return true;
    }
  }
  return queue.includes(true);
}

/** A transcript's entries, past a line the client is still writing. */
export function entriesOf(jsonl: string): Record<string, unknown>[] {
  return jsonl.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
}
