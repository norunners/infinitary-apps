import { type Said, said } from "@shared/i18n/said";
import type { SecretAction } from "@shared/secrets";
import { askingView } from "../askedFromAView";
import type { ContractChangeName } from "../connection/contractChanges";

/**
 * Settings -> Secrets from a window on another computer (docs/secrets.md,
 * "From a window on another computer"; the `secrets-from-a-view` contract
 * change). The window a request came from is a typed fact the paired
 * connection proved (`askingView`), never a guess.
 */

/**
 * Settings -> Secrets from a view (`secrets-from-a-view.md`). Named without
 * `contractChange`, which reads the changes folder when it loads: the command
 * processes that load this module have none. The window's own check
 * (`viewBackend.ts`) names it with `contractChange`, which refuses a name no
 * file has when the app starts.
 */
export const SIGNED_SECRET_REMOVALS = "signed-secret-removals" as ContractChangeName;

export const PAIRED_SECRET_COPY = "paired-secret-copy" as ContractChangeName;

export const SECRETS_FROM_A_VIEW = "secrets-from-a-view" as ContractChangeName;

/** Setting up an approving device confirmed on a computer that controls this one (`secret-approver-from-controller.md`). */
export const SECRET_APPROVER_FROM_CONTROLLER =
  "secret-approver-from-controller" as ContractChangeName;

/** The window this request came from: a paired view's device id, or "" for this computer's own window. */
export function askingWindow(): string {
  return askingView() ?? "";
}

/** Whether this request came from a window on another computer. */
export function fromAnotherWindow(): boolean {
  return askingView() !== undefined;
}

/**
 * What only the first mate's own window does (INF-7970's approved plan, part
 * 1): Copy value writes that computer's clipboard, backup, restore and Start
 * over replace the whole store under its own confirmation, and a phone's
 * switch can add authority. Unlock is not here: a window elsewhere sends it
 * with the keyring password to a GNOME Keyring home, and the controller
 * refuses any other Unlock from there itself, since only that computer's
 * screen shows the store's prompt (docs/secrets.md, "From a window on
 * another computer"). The switch, `ask-phone` and `cancel-phone`, is
 * answered from a computer that controls this one while this one cannot
 * confirm the person, since that computer then confirms the setup itself
 * (`SecretEnrollments`).
 */
export const ONLY_IN_ITS_OWN_WINDOW: ReadonlySet<SecretAction["kind"]> = new Set<
  SecretAction["kind"]
>([
  "copy",
  "clear-copy",
  "backup-recovery",
  "restore-recovery",
  "start-over",
  "ask-phone",
  "cancel-phone",
]);

/**
 * A change a window on another computer made, for its feed line: the
 * computer is that window's paired device, and `secret` the name Settings
 * shows. A deleted history names no secret.
 */
export type SecretChangeElsewhere = { window: string } & (
  | { kind: "added" | "replaced" | "forgot" | "ended" | "cancelled"; secret: string }
  | { kind: "history" }
  | { kind: "approver"; device: string }
);

/** The feed line for a change a window made, naming that window's computer (`computer`). */
export function secretChangeLine(change: SecretChangeElsewhere, computer: string): Said {
  switch (change.kind) {
    case "added":
      return said("secretsWindowAdded", { computer, secret: change.secret });
    case "replaced":
      return said("secretsWindowReplaced", { computer, secret: change.secret });
    case "forgot":
      return said("secretsWindowForgot", { computer, secret: change.secret });
    case "ended":
      return said("secretsWindowEnded", { computer, secret: change.secret });
    case "cancelled":
      return said("secretsWindowCancelled", { computer, secret: change.secret });
    case "history":
      return said("secretsWindowHistory", { computer });
    case "approver":
      return said("secretsWindowApprover", { computer, device: change.device });
  }
}
