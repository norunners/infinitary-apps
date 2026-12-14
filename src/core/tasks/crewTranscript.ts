import { createHash } from "node:crypto";
import { basename } from "node:path";
import { sentFilesOf, sentPicturesOf, wordsWithFiles } from "@shared/attachments";
import {
  CREW_CALL_TEXT_MAX,
  CREW_DIFF_LINES_MAX,
  CREW_RESULT_TEXT_MAX,
  CREW_TEXT_MAX,
  CREW_TRANSCRIPT_LINES_MAX,
  type CrewDiff,
  type CrewDiffLine,
  type CrewLine,
  type CrewLive,
  type CrewPicture,
  type CrewPictureRef,
  type CrewResult,
  type CrewResultText,
  type CrewSender,
  type CrewTranscript,
  type CrewTranscriptTail,
} from "@shared/crewTranscript";
import type { FmEvent } from "@shared/events";
import { userTextOf, withoutWordsMarks } from "@shared/servedFrame";
import { planItemStateSchema } from "@shared/taskPlan";
import { cutText, cutTextEnd } from "@shared/textCut";
import { bridgedToolFromShellCommand } from "../axi/appToolRegistry";
import { runsTaskCommand, taskCommandShown } from "../axi/names";
import { redactObserveText } from "../observe/redact";
import { CAPTAIN_MESSAGE_OPENINGS, CAPTAIN_WORDS_HEAD } from "../orchestrator/captainWakes";
import { withoutOutsideWords } from "../storage/outsideDataScrub";
import { spanWords, steerFiles, steerTyped } from "../storage/sentFiles";
import { steerPictures } from "../storage/sentPictureRead";
import {
  CLIENT_INTERRUPT_NOTICE,
  CLIENT_NOTICE,
  type FollowerRead,
  SessionFollower,
  sessionFilesIn,
} from "../storage/sessionReader";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { actionText } from "./crewActions";
import { TranscriptTails } from "./crewTranscriptTails";

type JsonRecord = Record<string, unknown>;

/**
 * The app's own tools whose calls the Crewmate tab draws as blocks rather
 * than as calls (docs/task-card-tabs.md, "The Crewmate tab"): the plan a
 * progress note carries, a report, a card, the pull request. Named as the
 * tools name themselves (`crewTranscript.test.ts` holds them to the tools).
 */
export const CREW_BLOCK_TOOLS = {
  plan: "note_progress",
  report: "report",
  card: "emit_card",
  change: "open_change",
} as const;

export type CrewTranscriptsOptions = {
  /** Where the app keeps a task's sessions (`crewmates/<task>/sessions/`). */
  recordDirOf: (taskId: string) => string;
  /**
   * The file holding the session the crewmate runs now, when it is not the
   * copy in its record dir: a Claude client's own file while it holds a
   * turn's tail the copy has not caught up with yet.
   */
  currentSession?: (task: TaskRecord) => string | null;
};

/**
 * A session file of a task, and a read of it through this reader's follower,
 * taken only when called, so a reader that already holds what it needs from
 * an unchanged file neither parses it nor moves the followers' order.
 */
export type FollowedSession = {
  path: string;
  read: () => FollowerRead;
};

/** How many session files the reader follows at once, the least recently read let go first. */
const FOLLOWED_MAX = 16;

/**
 * A crewmate's sessions read as its Crewmate tab's transcript, at each read
 * and never stored (docs/task-card-tabs.md, "The Crewmate tab"). Each
 * session is followed as it grows through the one session reader
 * (`SessionFollower`), so a long session costs one parse; a transcript
 * whose sessions and record have not moved since the last read is the same
 * one. A session's generation is its follower's, which no other follower
 * shares, so the Claude client's own file standing in for the app's copy of
 * it, or the copy taking its place again, moves the transcript too.
 */
export class CrewTranscripts {
  private readonly followed = new Map<string, SessionFollower>();
  private readonly built = new Map<string, CrewTranscript>();
  private readonly tails = new TranscriptTails();

  constructor(private readonly options: CrewTranscriptsOptions) {}

  /**
   * The transcript of the task's crewmate: its sessions, oldest first, with
   * the lines it was sent told apart by the record's own `steered` events,
   * and the ones the captain sent that its session does not hold yet at the
   * end, queued. `events` is the task's timeline; `servedBrief` reads its `briefed` receipt
   * back whole (`TaskService.servedBrief`), only when the transcript is read again.
   */
  of(
    task: TaskRecord,
    events: readonly TaskEvent[],
    closed: boolean,
    servedBrief: (receipt: TaskEvent) => string = (receipt) => receipt.text,
  ): CrewTranscript {
    const sessions = this.files(task).map((path) => ({ path, ...this.follower(path).read() }));
    const steers = events.filter((event) => event.kind === "steered");
    const stops = events.filter(
      (event) => event.kind === "interrupted" && event.data?.effect === "aborted-turn",
    );
    const revision = [
      ...sessions.map((session) => `${basename(session.path)}:${session.generation}`),
      `s${steers.length}:${steers.at(-1)?.id ?? 0}`,
      // A read noted on a steer already recorded changes where it reads, though no event was added.
      `r${steers.reduce((count, steer) => count + (readsOf(steer)?.length ?? 0), 0)}`,
      `i${stops.length}`,
      closed ? "closed" : "open",
    ].join("|");
    const held = this.built.get(task.id);
    if (held?.revision === revision) return held;
    const ordered = [...sessions].sort(
      (a, b) =>
        (startOf(a.entries) ?? Number.POSITIVE_INFINITY) -
          (startOf(b.entries) ?? Number.POSITIVE_INFINITY) || a.path.localeCompare(b.path),
    );
    const lines = transcriptLines(
      ordered.map((session) => ({ file: basename(session.path), entries: session.entries })),
      task.worktreeDir,
      steers,
      stops,
      closed,
      briefOf(
        events.find((event) => event.kind === "briefed"),
        servedBrief,
      ),
    );
    const earlier = Math.max(0, lines.length - CREW_TRANSCRIPT_LINES_MAX);
    const transcript: CrewTranscript = {
      taskId: task.id,
      earlier,
      lines: earlier > 0 ? lines.slice(earlier) : lines,
      revision,
    };
    this.built.delete(task.id);
    this.built.set(task.id, transcript);
    this.tails.note(transcript);
    if (this.built.size > FOLLOWED_MAX) {
      const oldest = this.built.keys().next().value;
      if (oldest !== undefined) {
        this.built.delete(oldest);
        this.tails.forget(oldest);
      }
    }
    return transcript;
  }

  /**
   * The transcript `of` just answered, as the lines from the first one that
   * moved since `base`, one of its task's latest few; null when `base` is
   * not among them (`TranscriptTails`).
   */
  tail(transcript: CrewTranscript, base: string): CrewTranscriptTail | null {
    return this.tails.tail(transcript, base);
  }

  /** A call's whole result, by the ref its line carries, cut at its bound; null when it is gone. */
  result(task: TaskRecord, ref: string): CrewResultText | null {
    const entry = this.entryAt(task, ref);
    const message = entry?.message as JsonRecord | undefined;
    if (message?.role !== "toolResult") return null;
    const text = redactObserveText(textOf(message.content)).replace(/\s+$/, "");
    return {
      text: cutText(text, CREW_RESULT_TEXT_MAX),
      cut: Math.max(0, text.length - CREW_RESULT_TEXT_MAX),
    };
  }

  /** A picture a call's result holds, by the ref its line carries; null when it is gone. */
  picture(task: TaskRecord, ref: string): CrewPicture | null {
    const last = ref.lastIndexOf("#");
    if (last <= 0) return null;
    const content = (this.entryAt(task, ref.slice(0, last))?.message as JsonRecord | undefined)
      ?.content;
    const image = Array.isArray(content)
      ? (content[Number(ref.slice(last + 1))] as JsonRecord | undefined)
      : undefined;
    if (image?.type !== "image" || typeof image.data !== "string") return null;
    return {
      mimeType: typeof image.mimeType === "string" ? image.mimeType : "image/png",
      data: image.data,
    };
  }

  /** The entry a `<file>#<entry id>` ref names in the task's sessions; the file never holds a `#`. */
  private entryAt(task: TaskRecord, ref: string): JsonRecord | undefined {
    const split = ref.indexOf("#");
    if (split <= 0) return undefined;
    const file = ref.slice(0, split);
    const entryId = ref.slice(split + 1);
    const path = this.files(task).find((candidate) => basename(candidate) === file);
    if (!path) return undefined;
    const { entries } = this.follower(path).read();
    return entries.find((candidate, index) => entryIdOf(candidate, index) === entryId);
  }

  /**
   * The task's session files, each read on call through this reader's
   * followers under their cap, for another reading of the same entries
   * (`CrewTurnSpans`) that keeps none of them.
   */
  sessions(task: TaskRecord): FollowedSession[] {
    return this.files(task).map((path) => ({ path, read: () => this.follower(path).read() }));
  }

  private files(task: TaskRecord): string[] {
    return crewSessionFiles(
      this.options.recordDirOf(task.id),
      this.options.currentSession?.(task) ?? null,
    );
  }

  private follower(path: string): SessionFollower {
    let follower = this.followed.get(path);
    if (follower) this.followed.delete(path);
    else follower = new SessionFollower(path);
    this.followed.set(path, follower);
    if (this.followed.size > FOLLOWED_MAX) {
      const oldest = this.followed.keys().next().value;
      if (oldest !== undefined) this.followed.delete(oldest);
    }
    return follower;
  }
}

/**
 * A crewmate's session files: those its record dir holds, with the file
 * holding the session it runs now (`currentSession`) in place of the copy
 * of it by the same name.
 */
export function crewSessionFiles(recordDir: string, current: string | null): string[] {
  const files = sessionFilesIn(recordDir);
  if (!current || files.includes(current)) return files;
  // The same session, further along: it stands in for the copy of it.
  return [...files.filter((file) => basename(file) !== basename(current)), current];
}

const LIVE_TEXT_MAX = 16_000;

/**
 * What each crewmate is writing in its running turn, before its session
 * holds it: the text since its last call, cleared at each call and at the
 * turn's end, when the session has it. Fed from the one event seam.
 */
export class CrewLiveText {
  private readonly text = new Map<string, string>();

  apply(event: FmEvent): void {
    switch (event.type) {
      case "assistant_delta": {
        const current = this.text.get(event.taskId) ?? "";
        this.text.set(event.taskId, cutTextEnd(current + event.text, LIVE_TEXT_MAX));
        return;
      }
      case "tool_start":
      case "tool_end":
      case "turn_end":
      case "turn_failed":
      case "task_finished":
        this.text.delete(event.taskId);
        return;
      default:
        return;
    }
  }

  read(taskId: string, since: number | null): CrewLive {
    return { taskId, text: redactObserveText(this.text.get(taskId) ?? ""), since };
  }
}

type SessionEntries = { file: string; entries: readonly JsonRecord[] };

/**
 * The brief a first prompt served, whole, and for each prompt that served it, by `promptDigest`,
 * how long the context it added after the lane's messages was and which lane rows it carried
 * (`TaskTurns.notePromptContext`).
 */
type ServedBrief = { text: string; contexts: Readonly<Record<string, unknown>> };

/** A prompt as its session holds it, ends trimmed, named by its text alone. */
export function promptDigest(prompt: string): string {
  return createHash("sha256").update(withoutWordsMarks(prompt).trim()).digest("hex").slice(0, 32);
}

function briefOf(
  receipt: TaskEvent | undefined,
  served: (receipt: TaskEvent) => string,
): ServedBrief | undefined {
  if (!receipt) return undefined;
  const contexts = receipt.data?.contexts;
  return {
    text: served(receipt),
    contexts: contexts && typeof contexts === "object" ? (contexts as Record<string, unknown>) : {},
  };
}

/** The lines of a crewmate's sessions, oldest first, with what its record says about them. */
export function transcriptLines(
  sessions: readonly SessionEntries[],
  worktree: string,
  steers: readonly TaskEvent[],
  stops: readonly TaskEvent[],
  closed: boolean,
  servedBrief?: ServedBrief,
): CrewLine[] {
  const lines: CrewLine[] = [];
  const calls = new Map<string, Extract<CrewLine, { kind: "tool" }>>();
  const delivered = new Set<number>();
  /** The newest time a prompt reached the crewmate: a later steer is still on its way. */
  let lastPrompt = Number.NEGATIVE_INFINITY;
  let briefed = false;
  // The first prompt is the brief; its receipt, when kept, is the brief it served.
  const receipt = servedBrief ?? null;
  let clock = 0;
  for (const { file, entries } of sessions) {
    // An entry id Pi or Antigravity gives is unique only within its session, which its read names.
    const session = entries.find((entry) => entry.type === "session")?.id;
    entries.forEach((entry, index) => {
      const at = timeOf(entry) ?? clock;
      clock = Math.max(clock, at);
      const id = `${file}#${entryIdOf(entry, index)}`;
      if (entry.type === "compaction") {
        lines.push({ kind: "compacted", id, at });
        return;
      }
      if (entry.type !== "message") return;
      const message = entry.message as JsonRecord | undefined;
      if (!message) return;
      if (message.role === "user") {
        // The client's own notices - one of its background commands finished,
        // a turn was interrupted - are nobody's words: the record says the rest.
        if (message.commandMode === CLIENT_NOTICE) return;
        const text = userTextOf(message.content).trim();
        if (!text || CLIENT_INTERRUPT_NOTICE.test(text)) return;
        lastPrompt = Math.max(lastPrompt, at);
        // Where the session's read of an input names it (`input_read`'s entry).
        const served = [entry.served, entry.id].find((at) => typeof at === "string");
        const held = [
          ...(served ? [`id:${served}`] : []),
          ...(typeof session === "string" && typeof entry.id === "string"
            ? [`id:${session}/${entry.id}`]
            : []),
        ];
        lines.push(
          ...sentLines(id, at, text, steers, delivered, briefed ? undefined : receipt, false, held),
        );
        briefed = true;
        return;
      }
      if (message.role === "assistant") {
        const content = Array.isArray(message.content) ? (message.content as JsonRecord[]) : [];
        let words = "";
        const flush = (part: number) => {
          const said = words.trim();
          words = "";
          if (said) {
            lines.push({
              kind: "said",
              id: `${id}#${part}`,
              at,
              text: bounded(redactObserveText(said)),
            });
          }
        };
        content.forEach((part, partIndex) => {
          if (part.type === "text" && typeof part.text === "string") {
            words += `${words ? "\n\n" : ""}${part.text}`;
            return;
          }
          if (part.type !== "toolCall" || typeof part.name !== "string") return;
          flush(partIndex);
          const callId = typeof part.id === "string" && part.id ? part.id : `${id}#${partIndex}`;
          const args = (
            part.arguments && typeof part.arguments === "object" ? part.arguments : {}
          ) as JsonRecord;
          const block = blockLine(part.name, args, `${id}#${partIndex}`, at);
          if (block) {
            lines.push(block);
            return;
          }
          const line = callLine(part.name, args, callId, at, worktree);
          calls.set(callId, line);
          lines.push(line);
        });
        flush(content.length);
        if (message.stopReason === "error") {
          const error =
            typeof message.errorMessage === "string" ? message.errorMessage : "The turn failed.";
          lines.push({ kind: "failed", id: `${id}#error`, at, text: redactObserveText(error) });
        }
        return;
      }
      if (message.role === "toolResult") {
        const callId = typeof message.toolCallId === "string" ? message.toolCallId : "";
        const call = calls.get(callId);
        if (!call) return;
        call.result = resultOf(message, `${file}#${entryIdOf(entry, index)}`);
      }
    });
  }
  for (const stop of stops) {
    placeByTime(lines, {
      kind: "stopped",
      id: `stop#${stop.id}`,
      at: stop.at,
      by: senderOf(stop),
    });
  }
  // A line the captain sent that the session does not hold: on its way while
  // no prompt reached the crewmate after it, or no input its session read
  // carried it, else it went out in other words. One kept on the lane for a
  // later turn, or never read, before the task closed never reached it, and
  // says so.
  for (const steer of steers) {
    if (delivered.has(steer.id) || steer.actor !== "captain") continue;
    const line = steerLine(steer, `steer#${steer.id}`, steer.at, false);
    // One its session read reads as sent even where no entry is known; only an older one goes by clock.
    const waiting = neverRead(steer) || (unnoted(steer) && steer.at >= lastPrompt);
    if (waiting && !closed) lines.push({ ...line, queued: true });
    else if (waiting && (keptForLaterTurn(steer) || neverRead(steer)))
      lines.push({ ...line, queued: true, undelivered: true });
    else placeByTime(lines, line);
  }
  return lines;
}

/**
 * The lines one prompt the crewmate was sent reads as: each steer the
 * record holds whose words it carries, by who sent it, or one line from the
 * app when no steer names it (a wake the host sent itself). The record's
 * steer is the steer's whole text, so this is a match on exact words the
 * host wrote, never a reading of them. The first prompt is the brief: the
 * part before the first steer it carries, which a stop before the first turn
 * can send together with a steer.
 */
function sentLines(
  id: string,
  at: number,
  text: string,
  steers: readonly TaskEvent[],
  delivered: Set<number>,
  brief?: ServedBrief | null,
  carriedKnown = false,
  held: readonly string[] = [],
): CrewLine[] {
  // The steers its session's read of this very entry noted as carried (`inputNote`, `entryNote`).
  const notes = new Set(held.flatMap((at) => [inputNote(text, at), entryNote(at)]));
  const noted = carriedKnown
    ? []
    : steers.filter((steer) => readsOf(steer)?.some((note) => notes.has(note)));
  if (brief) {
    // The brief the receipt served, whole, ends where it ends in the prompt. The lane's messages
    // that rode with it follow it, and the context its turn added follows them, as the receipt kept
    // for this very prompt says: only the steers of the rows it carried are matched between, and
    // the context reads with the brief. A prompt the receipt kept nothing for - one sent before
    // receipts kept it - has no known boundary: it reads whole only when no captain's message, the
    // one kind that carries files, opens after the brief, else as the served brief alone. Its
    // steers read as their own lines where their records place them, none claimed as delivered.
    const start = text.indexOf(brief.text);
    if (start >= 0) {
      const end = start + brief.text.length;
      const kept = brief.contexts[promptDigest(text)];
      const length = (kept as { length?: unknown } | undefined)?.length;
      const rows = (kept as { rows?: unknown } | undefined)?.rows;
      if (typeof length !== "number" || !Array.isArray(rows)) {
        const opens = CAPTAIN_MESSAGE_OPENINGS.some((opening) => text.includes(opening, end));
        const shown = redactObserveText(opens ? text.slice(0, end) : text).trim();
        return shown ? [{ kind: "brief", id, at, text: bounded(shown) }] : [];
      }
      // The rows the turn handed, those its session read here or recorded before reads were noted.
      const carried = steers.filter(
        (steer) => rows.includes(steer.data?.inboxId) && (unnoted(steer) || noted.includes(steer)),
      );
      const context = Math.max(end, text.length - length);
      const lane = text.slice(end, context);
      const shown = redactObserveText(
        lane.trim()
          ? [text.slice(0, end), text.slice(context)].map((part) => part.trim()).join("\n\n")
          : text,
      ).trim();
      return [
        ...(shown ? [{ kind: "brief" as const, id, at, text: bounded(shown) }] : []),
        ...(lane.trim()
          ? sentLines(`${id}#sent`, at, lane, carried, delivered, undefined, true)
          : []),
      ];
    }
  }
  // The record keeps a steer's text as `TaskTurns.recordSteer` wrote it - outside words noted,
  // then redacted - so it is found in the prompt written the same way.
  const prompt = redactObserveText(withoutOutsideWords(text, at));
  // Where in the prompt a steer stands, each place read once, so two steers with the same words
  // (two lines of pictures or files alone) are two places, never one place twice.
  const taken = new Set<number>();
  // The rows noted with the session's read of this entry are what it carried. A prompt with none
  // is matched by words, only to steers recorded before reads were noted: one recorded since is
  // placed by its reads alone.
  const known = carriedKnown || noted.length > 0;
  const candidates = carriedKnown ? steers : known ? noted : steers.filter(unnoted);
  // Every row a read confirms here is shown here, one it confirmed at an earlier entry too: a
  // retry carried it again. Only a match by words leaves out a steer already shown.
  const fresh = known
    ? candidates
    : matched(
        prompt,
        candidates.filter((steer) => !delivered.has(steer.id)),
        taken,
      );
  if (known) for (const steer of fresh) placeOf(prompt, steer, taken);
  if (brief !== undefined) {
    // The brief reads as it was sent, outside words included, up to the first message after it: a
    // steer it carries, or any captain's message, matched or not, whose files follow its opening.
    const sent = redactObserveText(text);
    const cuts = [
      ...fresh
        .map(steerHead)
        .filter(Boolean)
        .map((head) => sent.indexOf(head)),
      ...CAPTAIN_MESSAGE_OPENINGS.map((opening) => sent.indexOf(opening)),
    ].filter((start) => start >= 0);
    const briefText =
      cuts.length > 0 || fresh.length === 0
        ? sent.slice(0, cuts.length > 0 ? Math.min(...cuts) : sent.length).trim()
        : prompt.slice(0, Math.min(...taken)).trim();
    const briefLine: CrewLine[] = briefText
      ? [{ kind: "brief", id, at, text: bounded(briefText) }]
      : [];
    return [
      ...briefLine,
      ...fresh.map((steer, index) => {
        delivered.add(steer.id);
        return steerLine(steer, `${id}#${index}`, at, false);
      }),
    ];
  }
  // A steer the crewmate was sent again - a turn's end took it back and sent it
  // as the next turn - reads as its sender's line again, never as the app's.
  const carried = fresh.length > 0 || known ? fresh : matched(prompt, candidates, new Set());
  if (carried.length === 0) {
    // A captain's message no steer was matched to stops at its lead: what follows is theirs and
    // its files, which the app's own line never shows.
    const shown = captainLead(prompt) ?? prompt;
    return [{ kind: "sent", id, at, from: "app", text: bounded(shown), queued: false }];
  }
  return carried.map((steer, index) => {
    delivered.add(steer.id);
    return steerLine(steer, carried.length === 1 ? id : `${id}#${index}`, at, false);
  });
}

/**
 * How a read of an input is noted on the steers it carried (`TaskEventStore.notePromptRows`): its
 * words' digest and the session record's entry that holds it, `?` where its session named none.
 */
export function inputNote(text: string, entry: string | undefined): string {
  return `${promptDigest(text)}@${entry ?? "?"}`;
}

/**
 * How a read is noted when only the entry that holds the input is known, not its words: a prompt an
 * earlier run of the app handed (`CrewSteer.adoptPrompt`). The entry names one saved input.
 */
export function entryNote(entry: string): string {
  return `*@${entry}`;
}

/** The reads noted on a steer recorded since reads were noted; none on an older one. */
function readsOf(steer: TaskEvent): string[] | undefined {
  const prompts = steer.data?.prompts;
  return Array.isArray(prompts) ? prompts.filter((note) => typeof note === "string") : undefined;
}

/** A steer recorded before the record noted the inputs that carried its row. */
function unnoted(steer: TaskEvent): boolean {
  return readsOf(steer) === undefined;
}

/** A steer recorded since rows were noted that no input its session read has carried yet. */
function neverRead(steer: TaskEvent): boolean {
  return readsOf(steer)?.length === 0;
}

/** Where a steer's recorded text stands in a prompt from `from`, its files left out between. */
function placeOf(
  prompt: string,
  steer: TaskEvent,
  taken: Set<number>,
  from = 0,
  allowed: (start: number) => boolean = () => true,
): { start: number; files?: [number, number] } | undefined {
  const at = steer.data?.filesAt;
  const split = typeof at === "number" && at >= 0 && at <= steer.text.length;
  // The record left the files block out at `filesAt`; the prompt holds both sides around it.
  const head = steerHead(steer);
  const tail = split ? withoutWordsMarks(steer.text.slice(at)).trim() : "";
  if (!head && !tail) return undefined;
  for (
    let start = prompt.indexOf(head, from);
    start >= 0;
    start = prompt.indexOf(head, start + 1)
  ) {
    if (taken.has(start) || !allowed(start)) continue;
    const end = tail ? prompt.indexOf(tail, start + head.length) : start + head.length;
    if (end < 0) return undefined;
    // A tail found twice may be quoted in the files before it: where they end is not known.
    const ends = tail && prompt.includes(tail, end + 1) ? prompt.length : end;
    taken.add(start);
    return {
      start,
      ...(split ? { files: [start + head.length, tail ? ends : prompt.length] } : {}),
    };
  }
  return undefined;
}

/**
 * The steers a prompt no turn noted rows for carries, by their words, read in order through it: a
 * captain's message at a time, the next one found after the last; the span where a matched one's
 * files stood, and all of the prompt from a captain's message no steer matches, may hold file text
 * that repeats any message's words, so nothing is read as sent there.
 */
function matched(prompt: string, steers: readonly TaskEvent[], taken: Set<number>): TaskEvent[] {
  const found = new Set<TaskEvent>();
  const skipped: [number, number][] = [];
  let open = prompt.length;
  const allowed = (start: number) =>
    start < open && !skipped.some(([from, to]) => start >= from && start < to);
  const openings = CAPTAIN_MESSAGE_OPENINGS.flatMap((opening) => {
    const all: number[] = [];
    for (let at = prompt.indexOf(opening); at >= 0; at = prompt.indexOf(opening, at + 1))
      all.push(at);
    return all;
  }).sort((a, b) => a - b);
  let cursor = 0;
  for (;;) {
    let next: { steer: TaskEvent; start: number; files?: [number, number] } | undefined;
    for (const steer of steers) {
      if (steer.actor !== "captain" || found.has(steer)) continue;
      const place = placeOf(prompt, steer, new Set(taken), cursor, allowed);
      if (place && (!next || place.start < next.start)) next = { steer, ...place };
    }
    const unmatched = openings.find((at) => at >= cursor && allowed(at));
    if (unmatched !== undefined && (!next || unmatched < next.start)) {
      open = Math.min(open, unmatched);
      break;
    }
    if (!next) break;
    found.add(next.steer);
    taken.add(next.start);
    cursor = next.files ? next.files[1] : next.start + steerHead(next.steer).length;
    if (next.files) skipped.push(next.files);
  }
  for (const steer of steers)
    if (steer.actor !== "captain" && placeOf(prompt, steer, taken, 0, allowed)) found.add(steer);
  return steers.filter((steer) => found.has(steer));
}

/** A steer's recorded words before where its files stood, or all of them. */
function steerHead(steer: TaskEvent): string {
  const at = steer.data?.filesAt;
  const split = typeof at === "number" && at >= 0 && at <= steer.text.length;
  // A prompt is read without its words marks (`userTextOf`), so the record's text is matched without them.
  return withoutWordsMarks(split ? steer.text.slice(0, at) : steer.text).trim();
}

/** The host's lead of a captain's message, before their words; undefined for any other prompt. */
function captainLead(prompt: string): string | undefined {
  const head = prompt.indexOf(CAPTAIN_WORDS_HEAD);
  return head < 0 ? undefined : prompt.slice(0, head).trimEnd();
}

function steerLine(
  steer: TaskEvent,
  id: string,
  at: number,
  queued: boolean,
): Extract<CrewLine, { kind: "sent" }> {
  const from = senderOf(steer);
  const via = steer.data?.via;
  const sent =
    from === "captain"
      ? sentPicturesOf({ kind: "steer", id: steer.id }, steerPictures(steer))
      : undefined;
  // A line that sent files shows the captain's words and a row for each,
  // never their previews; one whose words cannot be found shows its whole text.
  const typed = steerTyped(steer);
  const files = typed !== undefined ? sentFilesOf(steerFiles(steer)) : undefined;
  return {
    kind: "sent",
    id,
    at,
    from,
    text: bounded(
      redactObserveText(
        typed !== undefined && files
          ? wordsWithFiles(typed, files, sent?.pictures)
          : (captainWords(steer) ?? steer.text),
      ),
    ),
    queued,
    ...(from === "captain"
      ? { via: via === "crewmate-tab" ? "crewmate-tab" : via === "thread" ? "thread" : "other" }
      : {}),
    ...(sent ? { sent } : {}),
    ...(files && typed !== undefined ? { files, words: bounded(redactObserveText(typed)) } : {}),
  };
}

/** A steer its lane kept for a later turn rather than handing it to the running one. */
function keptForLaterTurn(steer: TaskEvent): boolean {
  const outcome = steer.data?.outcome;
  return (
    outcome === "queued-next-turn" || outcome === "recorded-held" || outcome === "recorded-queued"
  );
}

function senderOf(event: TaskEvent): CrewSender {
  return event.actor === "captain" ? "captain" : event.actor === "firstmate" ? "firstmate" : "app";
}

/**
 * The captain's own words in a steer that carries them (`SteerEventData.words`): empty for a line
 * of pictures or files alone, whose steer text is only the host's lead.
 */
function captainWords(steer: TaskEvent): string | undefined {
  return spanWords(steer);
}

/** A line placed among the others by its time, after every line at or before it. */
function placeByTime(lines: CrewLine[], line: CrewLine): void {
  const at = lines.findIndex((other) => other.at > line.at);
  if (at < 0) lines.push(line);
  else lines.splice(at, 0, line);
}

/** A call to one of the app's own tools that reads as a block, or null for an ordinary call. */
function blockLine(name: string, args: JsonRecord, id: string, at: number): CrewLine | null {
  if (name === CREW_BLOCK_TOOLS.plan) {
    const items = Array.isArray(args.plan)
      ? (args.plan as JsonRecord[]).flatMap((item) => {
          const state = planItemStateSchema.safeParse(item?.state);
          return typeof item?.label === "string" && state.success
            ? [{ label: redactObserveText(item.label), state: state.data }]
            : [];
        })
      : [];
    return { kind: "plan", id, at, text: redactObserveText(stringOf(args.text)), items };
  }
  if (name === CREW_BLOCK_TOOLS.report) {
    const text = bounded(redactObserveText(stringOf(args.text)));
    const summary = redactObserveText(firstLine(args.summary)) || firstLine(text);
    return { kind: "report", id, at, summary, text };
  }
  if (name === CREW_BLOCK_TOOLS.card) {
    return {
      kind: "card",
      id,
      at,
      title: redactObserveText(firstLine(args.title)),
      cardId: typeof args.id === "string" && args.id ? args.id : null,
    };
  }
  if (name === CREW_BLOCK_TOOLS.change) {
    return { kind: "change", id, at, title: redactObserveText(firstLine(args.title)) };
  }
  return null;
}

function callLine(
  name: string,
  args: JsonRecord,
  id: string,
  at: number,
  worktree: string,
): Extract<CrewLine, { kind: "tool" }> {
  const bridged =
    name.toLowerCase() === "bash" && typeof args.command === "string"
      ? bridgedToolFromShellCommand(args.command)
      : undefined;
  const shownName = bridged?.tool ?? name;
  const target = bridged?.verb
    ? `${bridged.command} ${bridged.verb}`
    : clip(redactObserveText(targetOf(name, args, worktree)));
  const described = firstLine(args.description);
  const reading = described
    ? clip(redactObserveText(described))
    : target
      ? ""
      : actionText({ at, name: shownName, arguments: args }, worktree);
  const diff = diffOf(shownName, args);
  return {
    kind: "tool",
    id,
    at,
    name: shownName,
    target,
    reading,
    result: null,
    ...(diff ? { diff } : {}),
  };
}

/** The one argument a call is about, in one line, a path in the working copy relative to it. */
function targetOf(name: string, args: JsonRecord, worktree: string): string {
  const path = (value: unknown): string => {
    const raw = firstLine(value);
    if (!raw || !worktree) return raw;
    if (raw === worktree) return ".";
    return raw.startsWith(`${worktree}/`) ? raw.slice(worktree.length + 1) : raw;
  };
  const file = path(args.file_path ?? args.path ?? args.notebook_path);
  const pattern = firstLine(args.pattern);
  switch (name.toLowerCase()) {
    case "bash": {
      // The app's own task command reads as what it was asked to do, never
      // what a crewmate typed into a page with it (docs/axi-commands.md).
      const command = firstLine(args.command);
      return runsTaskCommand(command) ? taskCommandShown(command) : command;
    }
    case "grep":
      return pattern ? `"${pattern}"${file ? ` in ${file}` : ""}` : file;
    case "glob":
    case "find":
      return pattern || file;
    case "webfetch":
    case "browser_navigate":
      return firstLine(args.url);
    case "websearch":
    case "web_search":
      return firstLine(args.query);
    case "browser_act":
      return [firstLine(args.action), firstLine(args.ref)].filter(Boolean).join(" ");
    case "browser_capture":
      return firstLine(args.name);
    case "github_read":
    case "github_write":
      return [firstLine(args.method), firstLine(args.path)].filter(Boolean).join(" ");
    case "tasks":
      return firstLine(args.key ?? args.text ?? args.project);
    case "knowledge":
      return firstLine(args.query ?? args.id);
    case "reply":
    case "close_card":
      return firstLine(args.card_id);
    case "file_followup":
    case "record_knowledge":
      return firstLine(args.title);
    default:
      return file;
  }
}

/** What a call's result answered: its line count, its first line, and its pictures by ref. */
function resultOf(message: JsonRecord, entryRef: string): CrewResult {
  const content = Array.isArray(message.content) ? (message.content as JsonRecord[]) : [];
  const text = textOf(content).replace(/\s+$/, "");
  const pictures: CrewPictureRef[] = [];
  content.forEach((part, index) => {
    if (part?.type === "image" && typeof part.data === "string" && part.data) {
      pictures.push({
        ref: `${entryRef}#${index}`,
        mimeType: typeof part.mimeType === "string" && part.mimeType ? part.mimeType : "image/png",
      });
    }
  });
  return {
    ref: entryRef,
    lines: text ? text.split("\n").length : 0,
    preview: clip(redactObserveText(firstLine(text))),
    error: message.isError === true,
    pictures,
  };
}

/**
 * What an edit or a write changed, from the call's own arguments: each
 * replacement as the lines it took out and put in, with up to two lines of
 * what it kept on either side, and a whole new file as its lines. Redacted
 * before it is split, so a secret over several lines goes whole.
 */
export function diffOf(name: string, args: JsonRecord): CrewDiff | undefined {
  const pairs: { before: string; after: string }[] = [];
  const tool = name.toLowerCase();
  if (tool === "edit" || tool === "multiedit") {
    const edits = Array.isArray(args.edits) ? (args.edits as JsonRecord[]) : [args];
    for (const edit of edits) {
      const before = edit?.old_string ?? edit?.oldText;
      const after = edit?.new_string ?? edit?.newText;
      if (typeof before === "string" && typeof after === "string") pairs.push({ before, after });
    }
  } else if (tool === "write" && typeof args.content === "string") {
    pairs.push({ before: "", after: args.content });
  } else {
    return undefined;
  }
  if (pairs.length === 0) return undefined;
  const lines: CrewDiffLine[] = [];
  let added = 0;
  let removed = 0;
  pairs.forEach((pair, index) => {
    if (index > 0) lines.push({ kind: "gap", text: "" });
    const hunk = hunkOf(redactObserveText(pair.before), redactObserveText(pair.after));
    for (const line of hunk) {
      if (line.kind === "added") added += 1;
      if (line.kind === "removed") removed += 1;
      lines.push(line);
    }
  });
  return {
    added,
    removed,
    lines: lines.slice(0, CREW_DIFF_LINES_MAX),
    more: Math.max(0, lines.length - CREW_DIFF_LINES_MAX),
  };
}

/** How many unchanged lines a hunk keeps on either side of what changed. */
const CONTEXT_LINES = 2;

function hunkOf(before: string, after: string): CrewDiffLine[] {
  const old = before ? before.replace(/\n$/, "").split("\n") : [];
  const next = after ? after.replace(/\n$/, "").split("\n") : [];
  let head = 0;
  while (head < old.length && head < next.length && old[head] === next[head]) head += 1;
  let tail = 0;
  while (
    tail < old.length - head &&
    tail < next.length - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  ) {
    tail += 1;
  }
  const context = (text: string): CrewDiffLine => ({ kind: "context", text });
  return [
    ...old.slice(Math.max(0, head - CONTEXT_LINES), head).map(context),
    ...old.slice(head, old.length - tail).map((text): CrewDiffLine => ({ kind: "removed", text })),
    ...next.slice(head, next.length - tail).map((text): CrewDiffLine => ({ kind: "added", text })),
    ...old.slice(old.length - tail, old.length - tail + CONTEXT_LINES).map(context),
  ];
}

function startOf(entries: readonly JsonRecord[]): number | null {
  for (const entry of entries) {
    const at = timeOf(entry);
    if (at !== null) return at;
  }
  return null;
}

function entryIdOf(entry: JsonRecord, index: number): string {
  return typeof entry.id === "string" && entry.id ? entry.id : `@${index}`;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" && (part as JsonRecord).type === "text"
        ? String((part as JsonRecord).text ?? "")
        : "",
    )
    .filter(Boolean)
    .join("\n");
}

function timeOf(entry: JsonRecord): number | null {
  const value = entry.timestamp ?? (entry.message as JsonRecord | undefined)?.timestamp;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstLine(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const end = trimmed.indexOf("\n");
  return (end < 0 ? trimmed : trimmed.slice(0, end)).trim();
}

/** A call's target or reading in one line, ending in an ellipsis past its bound. */
function clip(text: string): string {
  return text.length > CREW_CALL_TEXT_MAX
    ? `${cutText(text, CREW_CALL_TEXT_MAX - 1).trimEnd()}…`
    : text;
}

function bounded(text: string): string {
  return text.length > CREW_TEXT_MAX ? `${cutText(text, CREW_TEXT_MAX - 1).trimEnd()}…` : text;
}
