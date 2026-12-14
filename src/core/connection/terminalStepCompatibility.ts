import * as m from "@shared/i18n/messages.generated";
import { TERMINAL_STEP_OP, terminalStepPressSchema } from "@shared/terminalStep";
import { contractChange } from "./contractChanges";

/** A step that runs in the captain's terminal (`terminal-step.md`). */
export const TERMINAL_STEP = contractChange("terminal-step");

/**
 * What a window reads of a terminal step: whether it lists the change, and
 * the computers it stands in front of (the home's own window and a view on
 * the same Mac stand in front of the home; a paired window, of its own
 * computer). Run in Terminal shows only where it would open.
 */
export type TerminalStepReads = { reads: boolean; here: readonly string[] };

// A step's `terminal` and a captain action's `ran` and `opened` are objects, and JSON.stringify writes no spaces.
const MARKS = [TERMINAL_STEP_OP, '"terminal":{', '"ran":{', '"opened":{'];

/** Whether a serialized frame may hold anything this window reads differently. */
export function carriesTerminalStep(text: string): boolean {
  return MARKS.some((mark) => text.includes(mark));
}

function shownHere(action: { effect?: { arg?: unknown } }, reads: TerminalStepReads): boolean {
  if (!reads.reads) return false;
  let press: unknown;
  try {
    press = JSON.parse(String(action.effect?.arg ?? ""));
  } catch {
    return false;
  }
  const parsed = terminalStepPressSchema.safeParse(press);
  return parsed.success && parsed.data.on.some((id) => reads.here.includes(id));
}

/**
 * `value` as this window reads it: Run in Terminal only where it would open,
 * and for a window from before the change, each terminal step as a step the
 * captain confirms by hand, its command the last instruction. A part with
 * nothing to change comes back as the same object, so a reply without a
 * terminal step costs one walk and no copy.
 */
export function terminalStepFor(value: unknown, reads: TerminalStepReads): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const kept: unknown[] = [];
    for (const item of value) {
      if (
        item &&
        typeof item === "object" &&
        (item as { effect?: { op?: unknown } }).effect?.op === TERMINAL_STEP_OP &&
        !shownHere(item as { effect?: { arg?: unknown } }, reads)
      ) {
        changed = true;
        continue;
      }
      const next = terminalStepFor(item, reads);
      if (next !== item) changed = true;
      kept.push(next);
    }
    return changed ? kept : value;
  }
  if (!value || typeof value !== "object") return value;
  let object = value as Record<string, unknown>;
  for (const [key, inner] of Object.entries(object)) {
    const next = terminalStepFor(inner, reads);
    if (next !== inner) object = { ...object, [key]: next };
  }
  if (reads.reads) return object;
  const completion = object.completion as { kind?: unknown } | undefined;
  if (
    object.terminal &&
    typeof object.terminal === "object" &&
    Array.isArray(object.instructions)
  ) {
    const { terminal, ...rest } = object;
    const command = (terminal as { command?: unknown }).command;
    return {
      ...rest,
      instructions:
        typeof command === "string"
          ? [...(rest.instructions as unknown[]), command]
          : rest.instructions,
      ...(completion?.kind === "terminal"
        ? { completion: { kind: "manual", label: m.cardRequiredActionTerminalIRanIt() } }
        : {}),
    };
  }
  if (Array.isArray(object.requirements) && ("ran" in object || "opened" in object)) {
    const { ran: _ran, opened: _opened, ...rest } = object;
    return rest;
  }
  return object;
}
