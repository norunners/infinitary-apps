import type { CaptainAction, RequiredAction } from "@shared/requiredActions";
import { type TerminalComputer, unknownComputersRefusal } from "@shared/terminalStep";

/**
 * The computers a terminal step may name, as the home's device list holds
 * them (docs/required-actions.md, "A step that runs in your terminal"). Unset,
 * as in a test with no devices, a step's computers are read only for their shape.
 */
export class TerminalComputerList {
  private computers: (() => readonly TerminalComputer[]) | undefined;

  set(computers: () => readonly TerminalComputer[]): void {
    this.computers = computers;
  }

  /** A computer's name, or its id when the home no longer knows it. */
  name(id: string): string {
    return this.computers?.().find((computer) => computer.id === id)?.name ?? id;
  }

  /** Why a declared step cannot be offered as written, or undefined when it can. */
  refusal(action: RequiredAction): string | undefined {
    if (action.completion.kind === "terminal" && !action.terminal)
      // i18n-exempt: a refusal served to the model stays English
      return `Required action ${action.id}: completion terminal needs the step's terminal command; declare terminal {command, on}, or use manual completion.`;
    const computers = action.terminal ? this.computers?.() : undefined;
    return action.terminal && computers
      ? unknownComputersRefusal(action.id, action.terminal.on, computers)
      : undefined;
  }
}

/**
 * Whether `mode` may finish the captain's action: their own confirmation
 * finishes manual steps it was presented for, a typed observation finishes
 * device versions, and a run the captain started with Return that exited 0
 * (`ran`) finishes terminal steps.
 */
export function completionAllowed(
  action: CaptainAction,
  generation: number,
  mode: "confirmed" | "checked" | "ran",
  ran: { runId: string; computer: string } | undefined,
): boolean {
  const kinds = action.requirements.map((requirement) => requirement.action);
  if (mode === "ran")
    return !!ran && kinds.every((step) => step.completion.kind === "terminal" && !!step.terminal);
  if (mode === "checked") return kinds.every((step) => step.completion.kind === "device-version");
  return (
    action.presentedGeneration === generation &&
    kinds.every((step) => step.completion.kind === "manual")
  );
}
