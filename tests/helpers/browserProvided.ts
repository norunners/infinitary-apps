import type { PushPayload } from "@shared/ipc";
import type { SecretsView } from "@shared/secrets";
import type { TaskBoard } from "@shared/tasks";
import type { WriteAsk } from "@shared/writeAsk";

/** A Secrets use card's inputs, as the core's card builder takes them. */
export type SecretUseCard = {
  use: SecretsView["uses"][number];
  ask: {
    task: string | null;
    run: {
      kind: "program";
      program: string;
      argv: string[];
      cwd: string;
      env: Record<string, string>;
    };
    runner?: string;
  };
  identities: { ref: string; label: string; environment: string }[];
};

/**
 * What the browser project's Node side gives its pages (docs/testing.md,
 * "The browser layer"): the fresh home's answers and the stories its core
 * played, provided by its global setup (./browserFreshHome.ts), and the
 * commands a page may ask of itself (./browserCommands.ts), a seeded home's
 * answers among them. Both sides read these types.
 */

/**
 * Each core read channel's answer, as a fresh or seeded home gives it:
 * `plain` for reads that take no arguments, `asked` for the reads with
 * arguments the setup or seed names, by channel and then by the request as
 * JSON.
 */
export type FreshHomeAnswers = {
  plain: Record<string, unknown>;
  asked: Record<string, Record<string, unknown>>;
};

/** One push main forwards to the window, as the core emitted it. */
export type StoryPush =
  | { channel: "inf:event"; payload: PushPayload<"inf:event"> }
  | { channel: "inf:tasks"; payload: PushPayload<"inf:tasks"> }
  | { channel: "inf:tasks:delta"; payload: PushPayload<"inf:tasks:delta"> };

/**
 * A crewmate sent out and then cancelled, as the fresh home's core played it
 * (./browserFreshHome.ts): each board the window reads on the way, and the
 * pushes between them in the order the core sent them.
 */
export type CrewStory = {
  fresh: TaskBoard;
  /** Sent as one crewmate goes out and goes idle. */
  arrive: StoryPush[];
  /** The board with that idle crewmate. */
  crewed: TaskBoard;
  cancel: StoryPush[];
  dropped: TaskBoard;
};

export type ReducedMotion = "reduce" | "no-preference";

/** Where one layout probe box stands, in CSS pixels, and whether its control is gone (`layoutReadings`). */
export type LayoutProbe = { left: number; top: number; controlRemoved?: boolean };

/** What the layout helper read of one probe: its losses, and whether `expectClearOf` accepted it. */
export type LayoutReading = { losses: string[]; accepted: boolean };

/**
 * The command process's beat for the page's load clock: whether the run
 * grades budgets, and the share of a processor its computer's load leaves.
 */
export type LoadReading = { grades: boolean; share: number };

/** One reading of the first mate idle wait: the label it read last, and whether it resolved. */
export type IdleReading = { read: string | null; resolved: boolean };

/**
 * One click on a site's copy button in `pageGuardCopies`: the command it
 * runs (or a copy event its script dispatches), what it selects first, what
 * the page's own copy handler does, and whether it removes what it selected
 * once the command ran.
 */
export type GuardCopyCase = {
  command: "copy" | "cut" | "script copy";
  selection: "none" | "page" | "field" | "readonly" | "editable";
  handler:
    | "none"
    | "own words"
    | "own words cleared"
    | "own words as an item"
    | "nothing set"
    | "own words not cancelled";
  afterwards: "kept" | "removed";
};

/** What the page guard told the host on one click, and the words on Chromium's clipboard after it. */
export type GuardCopyReading = { case: GuardCopyCase; told: string[]; after: string };

/** A gesture of the mouse on words in a frame: clicks on their first letter, or a drag across them. */
export type WordGesture =
  | { selector: string; words: string; clicks: number }
  | { selector: string; words: string; drag: true };

declare module "vitest" {
  interface ProvidedContext {
    freshHome: FreshHomeAnswers;
    crewStory: CrewStory;
  }
}

declare module "vitest/browser" {
  interface BrowserCommands {
    emulateReducedMotion(reducedMotion: ReducedMotion): Promise<void>;
    evaluateInFrame(
      frame: string | { title: string },
      source: string,
      argument?: unknown,
    ): Promise<unknown>;
    holdTouchInFrame(frame: string, selector: string, holdMs: number): Promise<void>;
    dragAcrossWordsInFrame(
      title: string,
      selector: string,
      words: string,
      overshootPx?: number,
    ): Promise<void>;
    clickWordsInFrame(title: string, selector: string, words: string): Promise<void>;
    wordGesturesInFrame(title: string, gestures: WordGesture[]): Promise<void>;
    clickInFrame(title: string, selector: string, at: { x: number; y: number }): Promise<void>;
    clearCookies(): Promise<void>;
    collectGarbage(): Promise<void>;
    seededHome(input?: unknown): Promise<FreshHomeAnswers>;
    layoutReadings(probes: LayoutProbe[]): Promise<LayoutReading[]>;
    firstmateIdleReadings(): Promise<IdleReading[]>;
    pageGuardCopies(held: string, cases: GuardCopyCase[]): Promise<GuardCopyReading[]>;
    loadReading(): Promise<LoadReading>;
    holdCommandProcess(milliseconds: number): Promise<void>;
    holdBootLine(milliseconds: number): Promise<void>;
    readerApprovalCardBody(asks: WriteAsk[], joined: string[]): Promise<string>;
    secretUseCardBody(card: SecretUseCard, offers?: "once" | "none"): Promise<string>;
  }
}
