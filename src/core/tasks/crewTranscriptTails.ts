import { createHash } from "node:crypto";
import type { CrewLine, CrewTranscript, CrewTranscriptTail } from "@shared/crewTranscript";

/**
 * How many of a task's latest transcripts a reader may name and be answered
 * with only the lines from the first one that moved; a reader holding an
 * older one gets the whole transcript. A reader re-reads on each of the
 * crewmate's calls and task events as well as each second, and each read
 * that finds the session grown keeps a new transcript, so a fast reader
 * can keep several while a second one - the phone, or a view on a slow
 * link - waits a second for its next read. At 8 bytes a line, 16 of them
 * cost at most 1.25 MiB for a task at the 10,000-line cut.
 */
export const TAILS_KEPT = 16;

/** One transcript as a later read compares it: its revision, its cut and one print per line. */
type Kept = { revision: string; earlier: number; prints: Float64Array };

/**
 * A line's print: the first 48 bits of the SHA-1 of its JSON, which a
 * Float64Array holds exactly, so a 10,000-line transcript costs 80 KB to
 * keep rather than its lines. Two lines that differ share a print by chance
 * about once in 2^48 pairs; the reader would then keep the held line.
 */
function printOf(line: CrewLine): number {
  return createHash("sha1").update(JSON.stringify(line)).digest().readUIntBE(0, 6);
}

/**
 * The Crewmate tab's tails (`crewmate-transcript-tails.md`): for each task,
 * each line's print in its latest few transcripts by revision, so a read
 * naming one of them is answered with the index of the first line that
 * differs and the lines from there instead of the whole transcript.
 */
export class TranscriptTails {
  private readonly kept = new Map<string, Kept[]>();

  /** Keeps a transcript just built as its task's newest, letting its oldest go past `TAILS_KEPT`. */
  note(transcript: CrewTranscript): void {
    const kept = this.kept.get(transcript.taskId) ?? [];
    if (kept[0]?.revision === transcript.revision) return;
    const prints = new Float64Array(transcript.lines.length);
    transcript.lines.forEach((line, index) => {
      prints[index] = printOf(line);
    });
    kept.unshift({ revision: transcript.revision, earlier: transcript.earlier, prints });
    kept.length = Math.min(kept.length, TAILS_KEPT);
    this.kept.set(transcript.taskId, kept);
  }

  /** Lets a task's kept transcripts go, as its built transcript is let go. */
  forget(taskId: string): void {
    this.kept.delete(taskId);
  }

  /**
   * `transcript` as a tail to the reader holding `base`; null when `base`
   * is not kept, or the reader would need lines it never held: a cut that
   * moved back, or no line in common, where the whole transcript is as small.
   */
  tail(transcript: CrewTranscript, base: string): CrewTranscriptTail | null {
    const kept = this.kept.get(transcript.taskId) ?? [];
    const now = kept.find((one) => one.revision === transcript.revision);
    const held = kept.find((one) => one.revision === base);
    if (!now || !held) return null;
    // A line's place in the session's whole list of lines, which the cut does not move.
    const shift = transcript.earlier - held.earlier;
    if (shift < 0) return null;
    let from = 0;
    while (
      from < now.prints.length &&
      shift + from < held.prints.length &&
      now.prints[from] === held.prints[shift + from]
    )
      from += 1;
    if (from === 0) return null;
    return {
      taskId: transcript.taskId,
      base,
      earlier: transcript.earlier,
      from,
      lines: transcript.lines.slice(from),
      revision: transcript.revision,
    };
  }
}
