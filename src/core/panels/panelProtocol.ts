/**
 * The messages between the core's panel runtime owner (./panelRuntimes.ts)
 * and one panel's background process (./panelProcess.ts), docs/personal-panels.md
 * "Background work runs apart". The panel's code reaches the app only
 * through `ask`: each store operation and each query is one ask, answered
 * by the core before the next one is sent (one in flight per process, so a
 * panel that fires a thousand writes queues them in its own process, never
 * in the app's).
 */

/**
 * What the panel's code may ask the core for: its own store slice, its
 * granted query, and the integrations its manifest names
 * (docs/integrations.md, "Panels"), and a file kept for its pages to show
 * in the app's viewer (`files.keep`, docs/personal-panels.md, "Files a panel
 * shows"). The integrations' asks wait in a lane of their own, one in
 * flight, so a slow call to a place never holds the panel's store asks
 * behind it; a file keep waits in its own lane for the same reason.
 */
export type PanelAskOp =
  | "store.get"
  | "store.set"
  | "store.delete"
  | "store.list"
  | "sql"
  | "integrations.list"
  | "integrations.show"
  | "integrations.call"
  | "files.keep";

/** One background task as the process scheduled it, after clamping. */
export type PanelLoadedTask = { id: string; everyMs: number; declaredMs: number };

/** The core to the panel process. */
export type PanelParentMessage =
  | {
      type: "load";
      /** The compiled module's `file:` URL. */
      entryUrl: string;
      /** The panel's id, for its context and its log lines. */
      id: string;
      /** The floor a background cadence is clamped up to. */
      minIntervalMs: number;
      /** How often to beat; the process starts beating before it imports the module. */
      beatMs: number;
      /** The most JSON one message it sends may carry. */
      maxBytes: number;
    }
  | { type: "invoke"; call: number; action: string; input: unknown }
  /**
   * An event the panel's manifest names arrived (`context.integrations.on`),
   * by the connection as the manifest spells it; the app wrote the same
   * items into the panel's store first (`panelEventKey`).
   */
  | {
      type: "event";
      integration: string;
      event: string;
      items: { id: string; summary: string }[];
    }
  | { type: "answer"; ask: number; ok: true; value: unknown }
  | { type: "answer"; ask: number; ok: false; message: string };

/** The panel process to the core. */
export type PanelChildMessage =
  /** Sent from the panel's own event loop: a loop stuck in panel code sends none. */
  | { type: "beat" }
  | { type: "loaded"; actions: string[]; background: PanelLoadedTask[] }
  | { type: "failed"; message: string }
  | { type: "result"; call: number; ok: true; value: unknown }
  | { type: "result"; call: number; ok: false; message: string }
  | { type: "ask"; ask: number; op: PanelAskOp; input: unknown[] }
  | { type: "log"; message: string }
  /** One background run ended: whether it threw, and its words when it did. */
  | { type: "ran"; task: string; ok: true }
  | { type: "ran"; task: string; ok: false; message: string };

/** How often the panel process beats while its event loop is free. */
export const PANEL_BEAT_MS = 250;

/**
 * The most JSON one message may carry either way: twice a whole store
 * slice (`PERSONAL_STORE_MAX_BYTES`), so a full `list` and an action that
 * returns it fit, and nothing a panel sends can make the app hold more.
 */
export const PANEL_MESSAGE_MAX_BYTES = 2 * 1_048_576;
