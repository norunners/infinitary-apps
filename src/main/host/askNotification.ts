import { execFile } from "node:child_process";
import { hostEnv } from "@core/hostEnv";
import { hostPlatform } from "@core/platform";
import { Notification } from "electron";
import { type AskedNotification, askNotificationStandIn } from "./notificationCenterStandIn";

/** The notifications asking now, held so each still hears its buttons. */
const asking = new Set<Notification>();

/**
 * Asks the person at this computer with a system notification that has two
 * buttons (docs/managed-policy.md, "A yes on this computer"): Electron's own
 * on macOS and Windows, which draw a notification's buttons, and
 * `notify-send --action` on a Linux desktop, which Electron's draws without
 * them. A click on the notification itself opens the window, where the same
 * question waits. Answers null where none can be drawn: a run a test
 * isolated, a computer with no notifications, or a Linux desktop without
 * `notify-send`. A development or test run may stand it in
 * (`INFINITARY_NOTIFICATIONS_STAND_IN=1`).
 */
export function askNotification(options: {
  isolated: boolean;
  packaged: boolean;
  openWindow?: () => void;
}): ((asked: AskedNotification) => { close: () => void } | null) | undefined {
  const standIn = askNotificationStandIn(process.env, options.packaged);
  if (standIn) return standIn;
  if (options.isolated) return undefined;
  if (hostPlatform() === "linux") return askOnLinux;
  return (asked) => {
    if (!Notification.isSupported()) return null;
    const notification = new Notification({
      title: asked.title,
      body: asked.body,
      actions: asked.actions.map((text) => ({ type: "button" as const, text })),
    });
    asking.add(notification);
    const letGo = () => asking.delete(notification);
    notification.on("action", (_event, index) => {
      letGo();
      asked.onAction(index);
    });
    notification.on("click", () => {
      letGo();
      options.openWindow?.();
    });
    notification.on("close", letGo);
    notification.show();
    return {
      close: () => {
        letGo();
        notification.close();
      },
    };
  };
}

/**
 * `notify-send` waits for the press and prints the action's name; the
 * notification server draws the buttons where it can. One that ends with no
 * press, or a desktop without the command, answers nothing.
 */
function askOnLinux(asked: AskedNotification): { close: () => void } | null {
  const names = ["allow", "not-now"] as const;
  const child = execFile(
    "notify-send",
    [
      "--app-name=Infinitary",
      "--wait",
      ...asked.actions.map((text, index) => `--action=${names[index]}=${text}`),
      asked.title,
      asked.body,
    ],
    { env: hostEnv(), timeout: 0 },
    (error, stdout) => {
      if (error) return;
      const index = names.indexOf(String(stdout).trim() as (typeof names)[number]);
      if (index >= 0) asked.onAction(index);
    },
  );
  child.on("error", () => {});
  return { close: () => child.kill() };
}
