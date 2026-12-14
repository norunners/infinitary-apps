import type { Card, CardAction } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import {
  PLACE_ALLOW_ONCE as ALLOW_ONCE,
  PLACE_TOOL_ALWAYS as ALLOW_TOOL_ALWAYS,
  PLACE_DENY_ONCE as DENY_ONCE,
  type IntegrationRule,
  isPlaceAlwaysChoice,
} from "@shared/integrations";
import type { IntegrationAsk } from "@shared/writeAsk";
import { escapeCardText } from "./cardText";
import { HOST_CARD_PRIORITY } from "./hostCards";
import { APPROVAL_CARD_META } from "./integrationApprovalCard";
import { writeAskStrip } from "./requestStrips";

/**
 * A place's question, which Google writes in Markdown: its bold and code
 * spans show as such, and every other mark as the text it is. The words are
 * escaped before any tag is added, so nothing the place writes becomes markup.
 */
function placeMarkdown(message: string): string {
  return escapeCardText(message)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>");
}

/**
 * The card for a place's own question about one call (docs/integrations.md,
 * "Google"): Google stopped a call Infinitary let run, to ask the captain
 * first. Its title names the service that asks (Gmail, Google Calendar,
 * Google Drive, Google Docs, Google Sheets) and the action, or, for a read
 * the action needs first (`step`), that read as a step of the action, with
 * a line saying the click answers only it; its body shows Google's words and question line as sent.
 * Each of Google's choices is a footer button with Google's own label, and
 * a click sends that one value once; nothing is picked before it. Don't
 * allow is the declining choice and Allow once the default, with the Always
 * choices quiet beside them; Not now, which sends nothing, is offered
 * only when Google gives no such choice. It offers no lasting allowance of
 * Infinitary's own, and no other ask joins it. Its words are worded in the
 * captain's language each time it is drawn.
 *
 * A question about the very call a sending action is named for (Gmail's
 * send_message) reads the captain's rule for that action (INF-9048, the
 * captain's answer "Always allow this tool: one question per send after one
 * click"): while it is Asks you, Infinitary's own card comes before every
 * send, so Google's Always allow this tool is the default and its line says
 * Infinitary still asks. Every other question keeps Allow once. While the
 * action is Always allowed, which Settings draws as Google asking, the line
 * under an Always choice says nothing asks before the action after it
 * (INF-10361's answer "Reads and changes"). A step, a rule not given, and a
 * send that ran under Asks you with no card of Infinitary's own before it
 * (`unasked`) say only that Google keeps the choice.
 *
 * The agent's reason shows under Google's words, since for an action at
 * Always allowed this is the only card that shows it.
 */
export function integrationConfirmCard(
  ask: IntegrationAsk & { confirm: NonNullable<IntegrationAsk["confirm"]> },
  task?: { id: string; title: string },
  options: { id?: string; actionRule?: IntegrationRule } = {},
): Card {
  const text = escapeCardText;
  // A question kept before the card named its asker names the place.
  const asker = ask.confirm.asker ?? ask.place;
  const action = ask.label ?? ask.action;
  const step = ask.confirm.step;
  const panel = !task && ask.by === "panel" ? ask.panel : undefined;
  const choices = ask.confirm.options;
  const declines = choices.some((choice) => choice.value === DENY_ONCE);
  const always = choices.some((choice) => isPlaceAlwaysChoice(choice.value));
  // A question kept before it named its call (`tool`) is never taken for the send itself.
  const ownSend =
    ask.effect === "sends" && step === undefined && ask.confirm.tool === ask.action && always;
  // A send a standing yes or job let run with no card of the app's own would
  // go with no question at all after an Always choice.
  const sendAsks = ownSend && options.actionRule === "ask" && !ask.confirm.unasked;
  const recommended =
    sendAsks && choices.some((choice) => choice.value === ALLOW_TOOL_ALWAYS)
      ? ALLOW_TOOL_ALWAYS
      : choices.some((choice) => choice.value === ALLOW_ONCE)
        ? ALLOW_ONCE
        : choices.find((choice) => choice.value !== DENY_ONCE)?.value;
  const alwaysLine = sendAsks
    ? m.integrationsConfirmSendAsks({ asker, action })
    : always && step === undefined && options.actionRule === "allow"
      ? m.integrationsConfirmNothingAsks({ asker, action })
      : always
        ? m.integrationsConfirmKeeps({ asker })
        : undefined;
  const why = task
    ? m.integrationsConfirmWhyCrewmate()
    : panel
      ? m.integrationsConfirmWhyPanel()
      : m.integrationsConfirmWhyFirstmate();
  const button = (choice: { value: string; label: string }, index: number): CardAction => ({
    id: `choice-${index}`,
    label: choice.label,
    // An Always choice that is not the default is quiet, so it keeps its own
    // row when Google's long labels leave no room for one; Don't allow and
    // Allow once stay together at the right, as Google draws them.
    variant:
      choice.value === recommended
        ? "primary"
        : choice.value === DENY_ONCE || choice.value === ALLOW_ONCE
          ? "secondary"
          : "ghost",
    default: choice.value === recommended,
    ...(choice.value === DENY_ONCE ? { declines: true as const } : {}),
    effect: { kind: "request_write", ask: ask.id, integration: "once", pick: choice.value },
  });
  const buttons = choices.map(button);
  const actions: CardAction[] = declines
    ? buttons
    : [
        {
          id: "deny",
          label: m.integrationsConfirmNotNow(),
          variant: "secondary",
          default: false,
          declines: true,
          effect: { kind: "request_write", ask: ask.id, integration: "deny" },
        },
        ...buttons,
      ];
  return {
    id: options.id ?? `integration-ask-${ask.id}`,
    ...(task ? { taskId: task.id } : {}),
    author: "host",
    priority: HOST_CARD_PRIORITY,
    title: step
      ? m.integrationsConfirmStepTitle({ asker, step, action })
      : m.integrationsConfirmTitle({ asker, action }),
    // Google's words name no asker of ours, so a panel's card names the panel.
    meta: task ? task.title : panel ? panel.title : APPROVAL_CARD_META,
    ...(task
      ? { answeredBy: "crewmate" as const }
      : panel
        ? {}
        : { answeredBy: "firstmate" as const }),
    body: [
      `<p style="white-space:pre-wrap">${placeMarkdown(ask.confirm.message)}</p>`,
      ask.confirm.question ? `<p><strong>${text(ask.confirm.question)}</strong></p>` : "",
      step ? `<p>${text(m.integrationsConfirmStepLine({ asker, step, action }))}</p>` : "",
      ask.reason ? `<h3>${text(why)}</h3><blockquote>${text(ask.reason)}</blockquote>` : "",
      alwaysLine ? `<p class="inf-muted">${text(alwaysLine)}</p>` : "",
      writeAskStrip(ask),
    ].join(""),
    actions,
    status: "ready",
    createdAt: ask.at,
  };
}
