import type { AgentSession } from "@earendil-works/pi-coding-agent";

export type QueuedMessage = Parameters<AgentSession["agent"]["steer"]>[0];

/**
 * Pi's steering queue, oldest first, which its agent keeps private; undefined
 * when that agent keeps it elsewhere, and then every steer keeps Pi's order.
 */
export function steeringQueue(
  agent: AgentSession["agent"],
): { messages: QueuedMessage[] } | undefined {
  const queue = (agent as unknown as { steeringQueue?: { messages?: unknown } }).steeringQueue;
  return queue && Array.isArray(queue.messages)
    ? (queue as { messages: QueuedMessage[] })
    : undefined;
}
