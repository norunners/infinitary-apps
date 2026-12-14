import { LOAD_ENDINGS, type LoadEndedRun, loadDemandSchema } from "@shared/load";
import { z } from "zod";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskWriter } from "./taskWriter";

const wholeMs = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/**
 * A run that left its line, as the home keeps it on its task: its times on
 * the home's own clock, in epoch milliseconds, and the computer whose line
 * held it, null for the first mate's own.
 */
export const keptLoadRunSchema = z.object({
  id: z.string().uuid(),
  computer: z.string().min(1).nullable(),
  how: z.enum(LOAD_ENDINGS),
  demand: loadDemandSchema,
  peakBytes: wholeMs.optional(),
  readings: z.number().int().nonnegative(),
  joined: wholeMs.optional(),
  admitted: wholeMs.optional(),
  ended: wholeMs,
});
export type KeptLoadRun = z.infer<typeof keptLoadRunSchema>;

/**
 * An ended run placed on the home's clock: `at` is when the home heard it,
 * and each length counts back from its end. A length that reaches back past
 * the epoch leaves that time out.
 */
export function keptLoadRunOf(run: LoadEndedRun, computer: string | null, at: number): KeptLoadRun {
  const ended = Math.max(0, at - run.endedAgoMs);
  const admitted = run.ranMs === undefined ? undefined : ended - run.ranMs;
  const waitEnd = admitted ?? ended;
  const joined = run.waitedMs === undefined ? undefined : waitEnd - run.waitedMs;
  return {
    id: run.id,
    computer,
    how: run.how,
    demand: run.demand,
    ...(run.peakBytes === undefined ? {} : { peakBytes: run.peakBytes }),
    readings: run.readings,
    ...(joined !== undefined && joined >= 0 ? { joined } : {}),
    ...(admitted !== undefined && admitted >= 0 ? { admitted } : {}),
    ended,
  };
}

/**
 * A declared heavy run that left its line, kept on its task (docs/heavy-runs.md,
 * "A run that ended"): a host `note` whose `data.heavyRun` holds its typed
 * facts and whose `ref` names the run, so the same run reported again finds
 * itself and is kept once. It is timeline evidence, never a row of Activity,
 * and `journal: true` keeps compaction from folding it into a count.
 */
export const KEPT_LOAD_RUN_PREFIX = "heavy-run:";

/** The facts of a kept heavy run, or undefined for any other event. */
export function keptLoadRunInEvent(
  event: Pick<TaskEvent, "kind" | "data" | "ref">,
): KeptLoadRun | undefined {
  if (event.kind !== "note" || !event.ref?.startsWith(KEPT_LOAD_RUN_PREFIX)) return undefined;
  const parsed = keptLoadRunSchema.safeParse(event.data?.heavyRun);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Keeps each run on its task in one transaction, unless that task already
 * holds it. Answers the ids it kept, held already, or whose task this record
 * does not have, which the line that sent them may stop sending.
 */
export function keepLoadRuns(
  writer: TaskWriter,
  runs: readonly { taskId: string; run: KeptLoadRun }[],
): string[] {
  const settled: string[] = [];
  writer.write(() => {
    for (const { taskId, run } of runs) {
      settled.push(run.id);
      if (!writer.store.get(taskId)) continue;
      const ref = `${KEPT_LOAD_RUN_PREFIX}${run.id}`;
      if (writer.events.latestAtForRef(taskId, "note", ref) !== undefined) continue;
      writer.addEvent({
        taskId,
        at: run.ended,
        actor: "host",
        kind: "note",
        // i18n-exempt: a timeline evidence line Activity never shows; the facts are in data
        text: `A heavy run left its line (${run.how}).`,
        data: { heavyRun: run, news: false, journal: true },
        ref,
        feed: false,
      });
    }
  })();
  return settled;
}
