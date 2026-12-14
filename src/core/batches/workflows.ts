import type { BatchRecord } from "@shared/batches";
import type { ForgeCheck, ForgeChecks } from "../forge";

/** A workflow a batch's checks ran, by the host's id for it and the event that started it. */
export type BatchWorkflow = NonNullable<BatchRecord["workflows"]>[number];

/**
 * How long after a batch version's push a workflow the project's last finished batch ran may
 * still be missing from its reading before the batch is read without it (docs/forge.md, "A
 * batch's own workflows"). GitHub registers a pull request's `pull_request` runs only after it
 * computed the pull request's test merge, which took 92 seconds for a batch of 27 changes
 * while its `pull_request_target` runs had already passed; a workflow whose paths or branches
 * leave a batch out never registers at all, and the two look the same until this passes.
 */
export const BATCH_WORKFLOWS_WAIT_MS = 10 * 60_000;

const same = (a: { workflow?: number; event?: string }, b: BatchWorkflow) =>
  a.workflow === b.workflow && a.event === b.event;

/**
 * The reading with one pending row for each workflow `expected` names that has no run in it
 * yet, while the version was pushed less than `BATCH_WORKFLOWS_WAIT_MS` ago, so the batch
 * waits for it. A row sums up a workflow run (`ForgeCheck.summary`): no check is re-run by
 * its name.
 */
export function awaitingWorkflows<T extends ForgeCheck>(
  items: readonly T[],
  expected: readonly BatchWorkflow[] | undefined,
  pushed: number,
  now: number,
): (T | ForgeCheck)[] {
  if (!expected?.length || now - pushed >= BATCH_WORKFLOWS_WAIT_MS) return [...items];
  const missing = expected.filter((workflow) => !items.some((item) => same(item, workflow)));
  return [
    ...items,
    ...missing.map(
      (workflow): ForgeCheck => ({
        // i18n-exempt: a check row named as the host's own unfinished run rows are
        name: `${workflow.name} (not started)`,
        state: "pending",
        summary: true,
        workflow: workflow.workflow,
        workflowName: workflow.name,
        event: workflow.event,
      }),
    ),
  ];
}

/**
 * The workflows a finished reading ran, each once in a fixed order; undefined while any row
 * is pending, the reading is incomplete or unreadable, or no row names its workflow (a host
 * whose checks are not workflow runs).
 */
export function workflowsRan(
  checks: Pick<ForgeChecks, "complete" | "problem">,
  items: readonly ForgeCheck[],
): BatchWorkflow[] | undefined {
  if (checks.complete === false || checks.problem) return undefined;
  if (items.some((item) => item.state === "pending")) return undefined;
  const ran: BatchWorkflow[] = [];
  for (const item of items) {
    if (item.workflow === undefined || item.event === undefined) continue;
    const workflow = {
      workflow: item.workflow,
      event: item.event,
      name: item.workflowName ?? item.name,
    };
    if (!ran.some((known) => same(known, workflow))) ran.push(workflow);
  }
  ran.sort((a, b) => a.workflow - b.workflow || a.event.localeCompare(b.event));
  return ran.length ? ran : undefined;
}
