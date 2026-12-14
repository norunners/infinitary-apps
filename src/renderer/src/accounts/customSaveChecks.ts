import type { CustomApiFailureCategory, CustomApiView } from "@shared/customApi";
import { customCheckRetry, customChecksAtOnce, runCustomChecks } from "@shared/customCheckPool";
import {
  type FailureContext,
  type PlacedFailure,
  placeCustomApiFailure,
} from "./customApiFailures";

type CheckedModel = CustomApiView["models"][number];

/** What Save's checks tell the form, row by row, as they run and finish. */
export type SaveCheckEvents<Row> = {
  running: (row: Row) => void;
  passed: (row: Row, after: CheckedModel | undefined) => void;
  failed: (row: Row, category: CustomApiFailureCategory, placed: PlacedFailure) => void;
  /** How many of the rows have a final result, after each one does. */
  counted: (done: number) => void;
};

/**
 * Checks Save's rows through the shared pool (docs/custom-api.md, "Checking
 * several models at once"): a model's own failure leaves the rest checking,
 * while an address or key failure starts no further check.
 *
 * With `firstAlone`, the first row is checked on its own before the rest
 * start: on Use or Approve again of the first mate's computer's connection
 * it is the first model checked there, and its pass here lets the others
 * take that computer's checks (`borrowHomeChecks`), so a row whose check
 * counts after it is reported passed without a check of its own.
 */
export async function checkForSave<Row extends { id: string }>(
  rows: readonly Row[],
  draft: Pick<CustomApiView, "draftId" | "mode">,
  check: (draftId: string, modelId: string) => Promise<CustomApiView>,
  context: Omit<FailureContext, "stage">,
  events: SaveCheckEvents<Row>,
  firstAlone = false,
): Promise<void> {
  let done = 0;
  // From final results only: a refusal for rate limits is tried again before it counts.
  let stopped = false;
  let refused = false;
  let latest: CustomApiView | undefined;
  const run = (batch: readonly Row[], atOnce: number) =>
    runCustomChecks<
      Row,
      { after?: CheckedModel; category?: CustomApiFailureCategory; placed?: PlacedFailure }
    >(batch, {
      atOnce,
      check: async (row) => {
        const modelId = row.id.trim();
        events.running(row);
        const checked = await check(draft.draftId ?? "", modelId);
        latest = checked;
        const after = checked.models.find((model) => model.id === modelId);
        if (after?.checked) return { result: { after } };
        const category: CustomApiFailureCategory = after?.category ?? "malformed";
        const placed = placeCustomApiFailure(category, {
          ...context,
          stage: "check",
          model: modelId,
          ...(after?.status !== undefined ? { status: after.status } : {}),
          ...(after?.reason ? { reason: after.reason } : {}),
          ...(after?.settingsRefused && after.reasoningProfile
            ? { settingsRefused: true, profile: after.reasoningProfile }
            : {}),
          ...(after?.timedOutAt ? { timedOutAt: after.timedOutAt } : {}),
        });
        const retry = customCheckRetry({ category, retryAfterMs: after?.retryAfterMs });
        if (retry?.reason === "rate-limit") refused = true;
        return {
          result: { after, category, placed },
          retry,
          // The address or the key is at fault, so the other models would fail the same way.
          stop: placed.at !== "row",
        };
      },
      finished: (row, { after, category, placed }) => {
        done += 1;
        events.counted(done);
        if (placed && placed.at !== "row") stopped = true;
        if (placed && category) events.failed(row, category, placed);
        else events.passed(row, after);
      },
    });
  const atOnce = customChecksAtOnce(draft.mode);
  if (!firstAlone || rows.length < 2) return run(rows, atOnce);
  await run(rows.slice(0, 1), 1);
  if (stopped) return;
  const rest: Row[] = [];
  for (const row of rows.slice(1)) {
    const after = latest?.models.find((model) => model.id === row.id.trim());
    if (!after?.checked) {
      rest.push(row);
      continue;
    }
    done += 1;
    events.counted(done);
    events.passed(row, after);
  }
  // The first model's run is its own pool, so a refusal for rate limits there
  // carries over: the rest go one at a time, as the same run would.
  await run(rest, refused ? 1 : atOnce);
}
