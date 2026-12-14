import type { AuditBody } from "@shared/auditEvents";
import type { IntegrationsView } from "@shared/integrations";
import type { McpPolicy } from "@shared/mcpPolicy";
import type { AheadAnswer } from "./askAhead";
import type { IntegrationAskStore } from "./askStore";
import type {
  IntegrationAnswer,
  IntegrationBinding,
  IntegrationCaller,
  IntegrationEventFilter,
  IntegrationEventSpec,
  IntegrationLook,
} from "./binding";
import type { InsideJobModels } from "./insideJob";
import type { IntegrationSettingsStore } from "./store";
import type { OpenTaskAllowances } from "./yeses";

/**
 * The shapes `IntegrationsService` (`service.ts`) is built with and answers
 * through: its options, a task's and a panel's reach, and an event a rule
 * may listen for.
 */

export type IntegrationsServiceOptions = {
  bindings: readonly IntegrationBinding[];
  store: IntegrationSettingsStore;
  /**
   * The administrator's MCP limits a caller's call is held to
   * (docs/managed-policy.md, "MCP servers"): a task's are its effective
   * policy, the strictest of its home's and its computer's; every other
   * caller's, and what Settings and the lists show, the home's own.
   */
  mcpPolicy?: (caller?: IntegrationCaller) => McpPolicy;
  /**
   * Each call that reached a rule's decision, for the organization's audit
   * stream (docs/audit-stream.md): who called, what let it run, and how it
   * ended. Its input leaves only where the managed setup allows a tool's
   * details.
   */
  audit?: (caller: IntegrationCaller, call: IntegrationCallAudit) => void;
  /**
   * An unapproved action is kept with its reason and exact input - on the
   * caller's task, or for the first mate on the row the host files - the
   * host presents its card and the captain's choice takes it once.
   */
  asks?: IntegrationAskStore;
  /**
   * Which conversation received fenced words, and when (`OutsideReads`):
   * a call's caller, and the first mate for a rule's events.
   */
  reads?: {
    note: (reader: string, at: number) => void;
    /** A file from outside a task's call saved, by its kept name, so it goes when due. */
    saved?: (reader: string, file: string, label: string, at: number) => void;
  };
  /**
   * A panel received fenced words of a kind kept for a while
   * (`IntegrationBinding.kept`), by the fence's label: its store keys not
   * rewritten in that kind's days go, and the captain's delete empties its
   * store (`PanelOutsideData`).
   */
  panelReads?: (panel: string, label: string, at: number) => void;
  /**
   * Saves a file an action delivers (`IntegrationActionSpec.delivers`) into
   * the calling task's hand-over folder, on whichever computer runs it, and
   * answers its kept name and path there. `refusal` says why that task
   * cannot take one now - its computer needs an update - before anything
   * runs. Absent, such an action is refused.
   */
  files?: {
    refusal: (taskId: string) => string | undefined;
    save: (taskId: string, name: string, bytes: Buffer) => Promise<{ file: string; path: string }>;
  };
  /**
   * Unsafe data readers (docs/agents-reach.md, "An unsafe data reader"):
   * which tasks are readers, and the host's record of the first time one
   * held something of the captain's (`TaskDeliveries.markReaderHolds`),
   * named by the integration it came from. Absent, no task is a reader.
   */
  readers?: {
    is: (taskId: string) => boolean;
    holds: (taskId: string, what: string) => void;
  };
  /**
   * The captain's delete of words from outside (`SavedOutsideData.deleteNow`),
   * which a removed connection whose kind keeps them for days starts: what
   * agents read through it may not outlive the connection (docs/integrations.md,
   * "Google"). It covers every kept kind, as the Settings delete does.
   */
  deleteOutside?: () => Promise<unknown>;
  now?: () => number;
  /**
   * A request inside a job the captain allowed (INF-7339 piece 6,
   * `insideJob.ts`): the decision models, read only once a crewmate's call
   * would raise a card, and the task's timeline, which names each call a
   * model placed inside a job. Absent, every such call raises its card.
   */
  jobs?: {
    models: () => InsideJobModels;
    note: (taskId: string, text: string) => void;
  };
  /** Each open task's Allow for this task, for Settings' list (INF-7339 piece 2). */
  openAllowances?: () => readonly OpenTaskAllowances[];
  /** The whole view, after every change (`inf:integrations`). */
  push?: (view: IntegrationsView) => void;
  /**
   * The captain changed an action's rule: a place's question up on a card
   * reads it, so its card is drawn again (`IntegrationAsks.redrawQuestions`).
   */
  ruleChanged?: () => void;
};

/**
 * One task's reach, as its crewmate's command asks it
 * (`infinitary-integrations-axi`): this service's `forTask` on this Mac, and
 * on a computer that runs work the home asked each time (`SessionHost`,
 * docs/integrations.md "On a computer that runs work"); or, for an unsafe
 * data reader, as its two typed tools ask it (`forReader`). `signal` ends a
 * wait the command could no longer answer.
 */
export type TaskIntegrations = {
  list: (signal?: AbortSignal) => Promise<Record<string, unknown>[]>;
  show: (
    name: string,
    signal?: AbortSignal,
  ) => Promise<Record<string, unknown> | IntegrationAnswer>;
  call: (
    name: string,
    action: string,
    input: unknown,
    signal?: AbortSignal,
    reason?: string,
  ) => Promise<IntegrationAnswer>;
  /** Ask ahead (docs/integrations.md, "Asking ahead"); absent where the computer holding the sign-ins predates it. */
  ahead?: (rows: unknown, signal?: AbortSignal) => Promise<AheadAnswer>;
};

/**
 * One panel's reach (`forPanel`): the verbs a crewmate's command has, over
 * only the connections, actions and events its manifest names, plus `look`
 * for the events it hears.
 */
export type PanelIntegrationsReach = {
  list: () => Record<string, unknown>[];
  show: (name: string) => Record<string, unknown> | IntegrationAnswer;
  call: (name: string, action: string, input: unknown) => Promise<IntegrationAnswer>;
  look: (
    name: string,
    event: string,
    cursor: string | null,
  ) => Promise<IntegrationLook | IntegrationAnswer>;
  /** How often, in minutes, the event wants looking at; undefined when it cannot be heard. */
  every: (name: string, event: string) => number | undefined;
};

/** Whether `show` answered a refusal's words rather than an integration's actions. */
export function isIntegrationAnswer(
  shown: Record<string, unknown> | IntegrationAnswer,
): shown is IntegrationAnswer {
  return "refused" in shown && typeof shown.text === "string";
}

/** An event an Automation rule may listen for, found by its integration's id or name. */
export type IntegrationListen = {
  /** The integration's id, which a rule keeps. */
  integration: string;
  /** Which connection the id stands for now, which a rule keeps beside it. */
  connection: string;
  name: string;
  event: string;
  label: string;
  /** How often the app looks, in the tick's minutes. */
  every: number;
  /** `IntegrationEventSpec.shared`. */
  shared?: true;
  filters?: readonly IntegrationEventFilter[];
  checkFilter?: IntegrationEventSpec["checkFilter"];
  atOnce?: boolean;
  /** Paused in Settings → Integrations: it answers no look until resumed. */
  paused?: boolean;
};

/** A refusal the catalog line's caller reads as the reason. */
export class IntegrationRefusal extends Error {}

/** One integration call as the audit stream hears it (`AuditBody`'s `integration.call`). */
export type IntegrationCallAudit = Extract<AuditBody, { name: "integration.call" }>;
