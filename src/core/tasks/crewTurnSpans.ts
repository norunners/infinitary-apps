import { statSync } from "node:fs";
import { userTextOf } from "@shared/servedFrame";
import type { TaskTimeSpan } from "@shared/taskTime";
import { CLIENT_INTERRUPT_NOTICE, type FollowerRead, timeOf } from "../storage/sessionReader";
import type { TaskRecord } from "../storage/taskRecords";
import type { FollowedSession } from "./crewTranscript";

type JsonRecord = Record<string, unknown>;

/**
 * How many session files' turns are kept at once, the least recently read let
 * go first. Far more than the transcript reader's followers: a file's turns
 * are a few numbers each, while its follower holds every entry, and a file
 * whose turns were let go is parsed whole again at its next read.
 */
const SPANS_KEPT_MAX = 2048;

/**
 * A crewmate's turns, read from the sessions the app keeps for its task
 * (docs/task-record.md, "Where a task's time went"): each runs from a
 * message the crewmate was sent to the last line of the conversation before
 * the next one. The client's interrupt notice is nobody's message, so it
 * starts no turn. A line with no time of its own takes the newest time read
 * before it.
 */
export function turnSpansOf(entries: readonly JsonRecord[]): TaskTimeSpan[] {
  const spans: TaskTimeSpan[] = [];
  let open: TaskTimeSpan | null = null;
  let clock = 0;
  for (const entry of entries) {
    const at = timeOf(entry) ?? clock;
    clock = Math.max(clock, at);
    if (entry.type === "compaction") {
      if (open) open.to = Math.max(open.to, at);
      continue;
    }
    if (entry.type !== "message") continue;
    const message = entry.message as JsonRecord | undefined;
    if (!message) continue;
    if (message.role === "user") {
      const text = userTextOf(message.content).trim();
      if (CLIENT_INTERRUPT_NOTICE.test(text)) {
        if (open) open.to = Math.max(open.to, at);
        continue;
      }
      if (open) spans.push(open);
      open = { from: at, to: at };
      continue;
    }
    if (open) open.to = Math.max(open.to, at);
  }
  if (open) spans.push(open);
  return spans.filter((span) => span.from > 0);
}

/**
 * Every turn a task's crewmate took, across its kept sessions, oldest first.
 * The sessions are read through the transcript reader's followers
 * (`CrewTranscripts.sessions`), so no second copy of their entries is held;
 * only each file's turns are kept, with the inode and size its follower read
 * them at. A file still at that inode and size is not read again, even after
 * its follower was let go under the followers' cap; one that moved is read
 * through its follower, which parses only the lines added while it is held,
 * and its turns are worked out again when the follower's generation moved.
 */
export class CrewTurnSpans {
  private readonly kept = new Map<string, KeptSpans>();

  constructor(private readonly sessions: (task: TaskRecord) => readonly FollowedSession[]) {}

  of(task: TaskRecord): TaskTimeSpan[] {
    return this.sessions(task)
      .flatMap((session) => this.read(session))
      .sort((a, b) => a.from - b.from);
  }

  private read(session: FollowedSession): TaskTimeSpan[] {
    let kept = this.kept.get(session.path);
    if (kept) this.kept.delete(session.path);
    if (!kept || !sameFile(kept.file, fileAt(session.path))) {
      const { entries, generation, file } = session.read();
      kept =
        kept?.generation === generation
          ? { ...kept, file }
          : { generation, file, spans: turnSpansOf(entries) };
    }
    this.kept.set(session.path, kept);
    if (this.kept.size > SPANS_KEPT_MAX) {
      const oldest = this.kept.keys().next().value;
      if (oldest !== undefined) this.kept.delete(oldest);
    }
    return kept.spans;
  }
}

type FileAt = FollowerRead["file"];

type KeptSpans = { generation: number; file: FileAt; spans: TaskTimeSpan[] };

function fileAt(path: string): FileAt {
  try {
    const { ino, size } = statSync(path);
    return { ino, size };
  } catch {
    return null;
  }
}

/** A file that could not be read is never the same, so its next read asks its follower again. */
function sameFile(a: FileAt, b: FileAt): boolean {
  return a !== null && b !== null && a.ino === b.ino && a.size === b.size;
}
