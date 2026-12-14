import { requestWriteEffectOf } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { WriteAsk } from "@shared/writeAsk";
import { type AppToolWordsMode, appTool } from "../axi/appToolWords";
import { clean, KnowledgeRefusal, MAX } from "../knowledge/access";
import { CardRefusedError, type DeclaredCardInput, type EmittedAction } from "../session/tools";
import type { TaskRecord } from "../storage/taskRecords";
import { escapeCardText } from "./cardText";

/**
 * A crewmate card's yeses the host keeps: a marked yes (`allows`) and a
 * standing yes beside a kept write (`standing`, docs/forge.md, "A yes that
 * still stands"), the same send whose click also asks the first mate to keep
 * the card's words as a project direction heard from that card.
 */

/**
 * A crewmate's marked yes (`allows`, INF-3170 piece 2) names one ordinary
 * action of the card - no effect, and not the validation approval, whose
 * click the app keeps on its own (a check's yes among the captain's other
 * yeses, INF-4446) - and says what the yes covers.
 */
export function allowsRefusal(input: DeclaredCardInput): void {
  const allows = input.allows;
  if (!allows) return;
  const action = input.actions.find((entry) => entry.id === allows.action);
  if (!action || action.effect)
    throw new Error(
      `Card refused: allows names "${allows.action}", which is not an ordinary action of this card. Name the action whose click is the captain's yes, one with no effect.`,
    );
  if (input.validationDecision?.action === allows.action)
    throw new Error(
      "Card refused: allows and validation_request name the same action. The app keeps that approval itself, a check's as the captain's yes; mark a different yes, or leave allows out.",
    );
  if (!allows.covers.trim())
    throw new Error(
      "Card refused: allows needs covers, saying what the captain's yes allows, as the card asks it.",
    );
}

/** The host's standing yes's action id, which no declared action may take. */
export const STANDING_YES_ACTION_ID = "inf-standing-yes";

/** Why `standing` is refused on a card that sends no kept write. */
// i18n-exempt: a refusal served to the crewmate, never shown to a person
export function standingWithoutWrite(mode?: AppToolWordsMode): string {
  // i18n-exempt: served to the crewmate, never shown to a person
  return `standing rides only a card that asks to send a write ${appTool("github_write", mode)} kept.`;
}

export const STANDING_WITHOUT_WRITE = standingWithoutWrite("tools");

/**
 * Refuses `standing` unless the card sends one kept write where the task's own
 * project lives, from a task that is no unsafe data reader, with room for the
 * host's extra button.
 */
export function standingRefusal(
  input: DeclaredCardInput,
  ask: WriteAsk | undefined,
  record: TaskRecord | undefined,
): void {
  // i18n-exempt: refusals served to the crewmate, never shown to a person
  const why = !ask
    ? standingWithoutWrite()
    : ask.kind === "integration" || ask.kind === "web" || ask.kind === "build" || ask.feedback
      ? `standing rides only a write ${appTool("github_write")} kept on your project, never an integration's, a page read, a Build row or a feedback report.`
      : ask.via !== "project" || ask.own !== true || !record?.repoId
        ? "standing rides only a write on your task's own repository; a project direction cannot cover another place."
        : record.shape?.unsafe_data_reader === true
          ? "an unsafe data reader's writes always wait for the captain's tick; leave standing out."
          : input.actions.some((action) => action.id === STANDING_YES_ACTION_ID)
            ? `${STANDING_YES_ACTION_ID} is the host's own button's id; give your actions other ids.`
            : input.actions.length > 2
              ? "the host adds Yes, and make it standing as a third button, so the card declares at most its send and one other action."
              : coversRefusal(input.standing?.covers ?? "");
  if (why) throw new CardRefusedError(`Card refused: ${why}`, "shape", why);
}

/**
 * Why the direction's words cannot be saved as they stand, by the direction
 * writer's own bounds and checks, or undefined: the click approves exactly
 * the words the card showed, so none are trimmed or cut afterwards.
 */
function coversRefusal(covers: string): string | undefined {
  // i18n-exempt: refusals served to the crewmate, never shown to a person
  if (!covers.trim())
    return "standing needs covers, the project direction's words in the captain's voice.";
  try {
    if (clean(covers, "covers", MAX.explanation, true) !== covers)
      // i18n-exempt: a refusal served to the crewmate, never shown to a person
      return "covers must be the direction's exact words, with no space before or after them.";
  } catch (refused) {
    if (refused instanceof KnowledgeRefusal) return refused.message;
    throw refused;
  }
  return undefined;
}

/** The host's standing yes: the same send, carrying the words its click asks the first mate to keep. */
export function standingAction(
  input: DeclaredCardInput,
  actions: readonly Parameters<typeof requestWriteEffectOf>[0][],
): EmittedAction[] {
  const sendEffect = actions.map((action) => requestWriteEffectOf(action)).find(Boolean);
  if (!input.standing || !sendEffect) return [];
  return [
    {
      id: STANDING_YES_ACTION_ID,
      label: m.cardStandingYes(),
      effect: { ...sendEffect, standing: input.standing.covers },
    },
  ];
}

/** What the standing yes beside a kept write's send asks the first mate to keep, drawn by the host. */
export function standingStrip(covers: string): string {
  return [
    '<section class="inf-call" data-inf-call="standing">',
    `<div class="inf-call-k">${escapeCardText(m.cardStandingStripLead({ button: m.cardStandingYes() }))}</div>`,
    `<div class="inf-call-line" data-inf-call-line>${escapeCardText(covers.trim())}</div>`,
    `<p class="inf-muted">${escapeCardText(m.cardStandingStripNote())}</p>`,
    "</section>",
  ].join("");
}
