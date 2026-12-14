import { contractChange, listsChange } from "@core/connection/contractChanges";

/** A panel's feed or task record read with each Claude account named (`panel-read-names.md`). */
export const PANEL_READ_NAMES = contractChange("panel-read-names");

/** Where each of the two reads carries its panel argument. */
const PANEL_ARGUMENT: Readonly<Record<string, number>> = {
  "inf:feed:recent": 0,
  "inf:tasks:detail": 1,
};

/**
 * A panel's read as a home can take it: one that does not list the change
 * refuses the panel argument, so the read goes without it and the panel
 * reads the lines as they were recorded.
 */
export function panelReadArgsFor(
  channel: string,
  rawArgs: unknown[],
  homeChanges: readonly string[] | null,
): unknown[] {
  const at = PANEL_ARGUMENT[channel];
  if (at === undefined || rawArgs.length <= at) return rawArgs;
  return listsChange(homeChanges, PANEL_READ_NAMES) ? rawArgs : rawArgs.slice(0, at);
}
