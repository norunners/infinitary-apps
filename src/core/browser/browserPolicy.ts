import * as m from "@shared/i18n/messages.generated";

export function browserPolicyRefusal() {
  // i18n-exempt: the task command's answer is served to a model.
  return {
    text: "Your organization disabled task browsers with the disableBrowser policy. Integrations, files, stops and Secrets remain available where granted. Links the captain clicks and their sign-ins still open in the default browser.",
    refused: "refused" as const,
  };
}

export function browserPolicyResult() {
  return { ok: false as const, text: m.settingsPolicyBrowserOff() };
}

export function isOpenBrowser(effect: { kind: string } | undefined): boolean {
  return effect?.kind === "open" && "target" in effect && effect.target === "browser";
}

export function withoutBrowserActions<T extends { effect?: { kind: string } | undefined }>(
  actions: readonly T[],
): T[] {
  return actions.filter((action) => !isOpenBrowser(action.effect));
}

export function withoutBrowserAttachment<
  T extends { actions: import("@shared/cards").CardAction[]; attachment?: unknown },
>(card: T): T {
  const { attachment: _attachment, ...rest } = card;
  return { ...rest, actions: withoutBrowserActions(card.actions) } as T;
}
