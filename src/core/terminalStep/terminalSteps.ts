import { randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { CaptainAction } from "@shared/requiredActions";
import {
  type TerminalStepPress,
  type TerminalStepResult,
  type TerminalStepRun,
  terminalStepPressSchema,
} from "@shared/terminalStep";
import type { TypedWake } from "../orchestrator/wakes";

/** Why a press opens nothing: not the step its card shows now, or words naming what to do instead. */
export type TerminalStepRefusal = { refused: "changed" } | { refused: "words"; words: string };

/** A computer a step may open on, as the home reaches it now. */
export type TerminalStepComputer = {
  id: string;
  name: string;
  /** False for a computer that runs work on an Infinitary from before terminal steps. */
  opens: boolean;
};

export type TerminalStepsHost = {
  /** The step's task: its key, title and current captain action. */
  task: (
    id: string,
  ) => { key: string; status: string; action: CaptainAction | undefined } | undefined;
  ready: (id: string) => boolean;
  complete: (id: string, generation: number, ran: { runId: string; computer: string }) => boolean;
  /** Keeps the run still out on the step, or drops it once heard (`CaptainAction.opened`). */
  opened: (id: string, run: { runId: string; computer: string } | undefined) => void;
  /** Offers the step's card again, as It failed does. */
  offerAgain: (id: string) => void;
  /** A host line in the card's thread. */
  say: (cardId: string, text: string) => void;
  computers: () => readonly TerminalStepComputer[];
  /** Whether the window that pressed stands in front of a computer, by id. */
  inFrontOf: (computerId: string) => boolean;
  /** Opens the step on the home, or sends the order to a computer that runs work. */
  open: (computerId: string, run: TerminalStepRun) => Promise<TerminalStepResult>;
  /** Tells the first mate a run that did not complete the step. */
  tell: (wake: TypedWake) => void;
};

/**
 * Run in Terminal on a step's card (docs/required-actions.md, "A step that
 * runs in your terminal"): the click checks the step is the one the card
 * shows and the window stands in front of a computer it names, then opens
 * it there; how it ended goes to the step's thread, completes a terminal
 * step on exit 0, and offers any other outcome again as It failed does.
 */
export class TerminalSteps {
  /** The computer each pressed step opens on, from its click's check to its start. */
  private readonly chosen = new Map<string, string>();
  /** Steps open in a terminal now, by task, with the computer. */
  private readonly running = new Map<string, string>();

  constructor(private readonly host: TerminalStepsHost) {}

  private press(arg: string | undefined): TerminalStepPress | undefined {
    let raw: unknown;
    try {
      raw = JSON.parse(arg ?? "");
    } catch {
      return undefined;
    }
    const parsed = terminalStepPressSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  }

  private name(id: string): string {
    return this.host.computers().find((computer) => computer.id === id)?.name ?? id;
  }

  /**
   * Refuses a press before its card closes: `changed` for a press that is not
   * the step the card shows now, or the words to show for a window in front
   * of none of its computers (naming where to press), a computer that cannot
   * open it, or a step already open in a terminal.
   */
  check(arg: string | undefined, cardTaskId: string | undefined): TerminalStepRefusal | undefined {
    const press = this.press(arg);
    if (!press) return { refused: "changed" };
    const task = this.host.task(press.task);
    const action = task?.action;
    const terminal = action?.requirements.find((entry) => entry.action.terminal)?.action.terminal;
    if (
      press.task !== cardTaskId ||
      !action ||
      !terminal ||
      action.generation !== press.generation ||
      action.presentedGeneration !== press.generation ||
      !this.host.ready(press.task) ||
      terminal.on.join("\n") !== press.on.join("\n")
    )
      return { refused: "changed" };
    const open = this.running.get(press.task);
    if (open)
      return {
        refused: "words",
        words: m.cardRequiredActionTerminalOpen({ computer: this.name(open) }),
      };
    const here = terminal.on.find((id) => this.host.inFrontOf(id));
    if (!here)
      return {
        refused: "words",
        words: m.cardRequiredActionTerminalWhere({
          computers: terminal.on.map((id) => this.name(id)).join(", "),
        }),
      };
    const computer = this.host.computers().find((entry) => entry.id === here);
    if (!computer) return { refused: "changed" };
    if (!computer.opens)
      return {
        refused: "words",
        words: m.cardRequiredActionTerminalOlder({ computer: computer.name }),
      };
    this.chosen.set(press.task, here);
    return undefined;
  }

  /** Opens the checked press and hears how it ended. */
  async start(arg: string | undefined): Promise<void> {
    const press = this.press(arg);
    if (!press) return;
    const computerId = this.chosen.get(press.task);
    this.chosen.delete(press.task);
    const task = this.host.task(press.task);
    const action = task?.action;
    const terminal = action?.requirements.find((entry) => entry.action.terminal)?.action.terminal;
    if (!computerId || !task || !action || !terminal || action.generation !== press.generation)
      return;
    const run: TerminalStepRun = {
      runId: randomUUID(),
      task: press.task,
      generation: press.generation,
      title: action.requirements[0]?.action.title ?? task.key,
      command: terminal.command,
      ...(terminal.folder ? { folder: terminal.folder } : {}),
      ...(terminal.version ? { version: terminal.version } : {}),
    };
    const computer = this.name(computerId);
    this.running.set(press.task, computerId);
    this.host.opened(press.task, { runId: run.runId, computer: computerId });
    this.host.say(action.cardId, m.cardRequiredActionTerminalOpened({ computer }));
    let result: TerminalStepResult;
    try {
      result = await this.host.open(computerId, run);
    } catch {
      result = { status: "unknown" };
    } finally {
      this.running.delete(press.task);
    }
    this.heard(press.task, action, run, computerId, result);
  }

  /**
   * A run a start found still out: the app that waited for it is gone, so its
   * result can no longer arrive, and the step is offered again as unknown.
   */
  lost(taskId: string): void {
    const action = this.host.task(taskId)?.action;
    if (!action?.opened) return;
    const { runId, computer } = action.opened;
    this.heard(taskId, action, { runId, generation: action.generation }, computer, {
      status: "unknown",
    });
  }

  private heard(
    taskId: string,
    action: CaptainAction,
    run: Pick<TerminalStepRun, "runId" | "generation">,
    computerId: string,
    result: TerminalStepResult,
  ): void {
    this.host.opened(taskId, undefined);
    const computer = this.name(computerId);
    const say = (text: string) => this.host.say(action.cardId, text);
    const completes = action.requirements.every(
      (entry) => entry.action.completion.kind === "terminal",
    );
    if (result.status === "ran") {
      const line = m.cardRequiredActionTerminalRan({ computer, exit: String(result.exit) });
      say(result.output ? `${line}\n\n${result.output}` : line);
      if (
        result.exit === 0 &&
        completes &&
        this.host.complete(taskId, run.generation, { runId: run.runId, computer: computerId })
      )
        return;
      this.host.offerAgain(taskId);
      if (result.exit !== 0)
        this.tellFailed(taskId, action, computer, { exit: result.exit, output: result.output });
      return;
    }
    if (result.status === "not-run") {
      const words = {
        closed: m.cardRequiredActionTerminalClosed(),
        declined: m.cardRequiredActionTerminalDeclined(),
        "folder-missing": m.cardRequiredActionTerminalFolderMissing({ computer }),
        "folder-version": m.cardRequiredActionTerminalFolderVersion(),
        "folder-edits": m.cardRequiredActionTerminalFolderEdits(),
      }[result.reason];
      say(words);
      this.host.offerAgain(taskId);
      // The person's own no needs nothing from the first mate; a folder that is not ready does.
      if (result.reason !== "closed" && result.reason !== "declined")
        this.tellFailed(taskId, action, computer, {
          refused: result.reason,
          ...(result.head ? { head: result.head } : {}),
        });
      return;
    }
    say(
      result.status === "no-terminal"
        ? m.cardRequiredActionTerminalNoTerminal({ computer })
        : m.cardRequiredActionTerminalUnknown({ computer }),
    );
    this.host.offerAgain(taskId);
  }

  private tellFailed(
    taskId: string,
    action: CaptainAction,
    computer: string,
    outcome: { exit: number; output: string } | { refused: string; head?: string },
  ): void {
    const task = this.host.task(taskId);
    this.host.tell({
      facts: {
        kind: "terminal-step",
        task: { id: taskId, key: task?.key ?? taskId },
        card: { id: action.cardId, title: action.requirements[0]?.action.title ?? "" },
        computer,
        ...outcome,
      },
    });
  }
}
