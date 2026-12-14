import { settingFrom } from "@shared/envSettings";

/** What the host posts and listens to on one notification, Electron's or the stand-in's. */
export type PostedNotification = {
  // Method syntax, so Electron's Notification, whose `on` is one overload per event, fits it.
  on(event: "click" | "close", listener: () => void): unknown;
  show(): void;
};

/** What the host asks of a notification it posts. */
export type NotificationParts = { title: string; subtitle?: string; body: string; silent: boolean };

/** One notification the stand-in holds, as a journey reads and clicks it. */
export type StoodInNotification = {
  title: string;
  subtitle?: string;
  body: string;
  /** The buttons of one that asks a question, in order (`askNotification`). */
  actions?: readonly string[];
  /** Runs the host's own button handler, as a press on that button does. */
  act?: (index: number) => void;
  /** Whether the host took it down. */
  closed?: boolean;
  /** Runs the host's own click handler, as a click in Notification Center does. */
  click: () => void;
};

/** Where a source build's stand-in keeps what it posted: `globalThis[Symbol.for(...)]`. */
export const STOOD_IN_NOTIFICATIONS = Symbol.for("infinitary.notification-center");

/**
 * The computer's Notification Center, stood in for a development or test run
 * that asks for it (`INFINITARY_NOTIFICATIONS_STAND_IN=1`): an isolated run
 * posts nothing to the real one, so a journey that follows a notification's
 * click (tests/e2e/several-first-mates.spec.ts) reads each post from the
 * main process's `globalThis[STOOD_IN_NOTIFICATIONS]` and clicks it there,
 * which runs the same click handler a real click does. A packaged build
 * always posts to the real Notification Center.
 */
export function notificationCenterStandIn(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
): ((parts: NotificationParts) => PostedNotification) | undefined {
  if (packaged || settingFrom(env, "NOTIFICATIONS_STAND_IN")?.trim() !== "1") return undefined;
  const shared = globalThis as typeof globalThis & {
    [STOOD_IN_NOTIFICATIONS]?: StoodInNotification[];
  };
  const posted = shared[STOOD_IN_NOTIFICATIONS] ?? [];
  shared[STOOD_IN_NOTIFICATIONS] = posted;
  return ({ title, subtitle, body }) => {
    const listeners: { click: (() => void)[]; close: (() => void)[] } = { click: [], close: [] };
    return {
      on: (event, listener) => {
        listeners[event].push(listener);
      },
      show: () => {
        posted.push({
          title,
          ...(subtitle ? { subtitle } : {}),
          body,
          click: () => {
            for (const listener of listeners.click) listener();
          },
        });
      },
    };
  };
}

/**
 * The stand-in for one that asks a question with buttons: posted to the same
 * list, where a journey presses a button by its index (`act`).
 */
export function askNotificationStandIn(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
): ((asked: AskedNotification) => { close: () => void }) | undefined {
  if (packaged || settingFrom(env, "NOTIFICATIONS_STAND_IN")?.trim() !== "1") return undefined;
  const shared = globalThis as typeof globalThis & {
    [STOOD_IN_NOTIFICATIONS]?: StoodInNotification[];
  };
  const posted = shared[STOOD_IN_NOTIFICATIONS] ?? [];
  shared[STOOD_IN_NOTIFICATIONS] = posted;
  return ({ title, body, actions, onAction }) => {
    const entry: StoodInNotification = {
      title,
      body,
      actions,
      act: (index) => onAction(index),
      click: () => {},
    };
    posted.push(entry);
    return {
      close: () => {
        entry.closed = true;
      },
    };
  };
}

/** One notification that asks the person a question with two buttons. */
export type AskedNotification = {
  title: string;
  body: string;
  actions: readonly [string, string];
  onAction: (index: number) => void;
};
