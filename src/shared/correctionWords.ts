import * as m from "./i18n/messages.generated";

/**
 * Where a kept rule applies, as the Keep card names it: a project by its
 * name, every project, or the first mate alone (docs/knowledge.md, "Scope").
 */
export type KeepReach =
  | { kind: "project"; name: string }
  | { kind: "everywhere" }
  | { kind: "first-mate" };

/**
 * The Keep card's own words, shared by the independent correction offer and
 * its product journeys; worded in the captain's language each time the core
 * draws the card.
 */
export const CORRECTION_OFFER_WORDS = {
  get title() {
    return m.correctionOfferTitle();
  },
  /** The Keep button that saves at one reach, named by it. */
  keep: (reach: KeepReach) =>
    reach.kind === "project"
      ? m.correctionOfferKeepFor({ project: reach.name })
      : reach.kind === "everywhere"
        ? m.correctionOfferKeepEverywhere()
        : m.correctionOfferKeepFirstMate(),
  /** A replacement's keep: it saves new wording for a kept direction, whatever its reach. */
  get keepWording() {
    return m.correctionOfferKeepWording();
  },
  get decline() {
    return m.correctionOfferDecline();
  },
  /** The card's question names the proposed reach; a project's name is the slot the card draws bold. */
  question: (reach: KeepReach) =>
    reach.kind === "project"
      ? m.correctionOfferQuestion({ project: reach.name })
      : reach.kind === "everywhere"
        ? m.correctionOfferQuestionEverywhere()
        : m.correctionOfferQuestionFirstMate(),
  fromTask: (task: string) => m.correctionOfferFromTask({ task }),
  get fromConversation() {
    return m.correctionOfferFromConversation();
  },
  untilMerges: (task: string) => m.correctionOfferUntilMerges({ task }),
  untilDone: (task: string, title: string) => m.correctionOfferUntilDone({ task, title }),
  get reword() {
    return m.correctionOfferReword();
  },
  get yourCorrection() {
    return m.correctionOfferYourCorrection();
  },
  /** Why the card ended without a keep, shown on the ended card. */
  get endedNotSaved() {
    return m.correctionEndedNotSaved();
  },
  get endedNotNeeded() {
    return m.correctionEndedNotNeeded();
  },
  get endedNoProject() {
    return m.correctionEndedNoProject();
  },
};

/** The kept confirmation; a project the app no longer knows reads as this project. */
export function keptProjectDirection(project: string | undefined, text: string): string {
  return project ? m.correctionKept({ project, text }) : m.correctionKeptHere({ text });
}

/** The kept confirmation at the reach the captain's Keep saved. */
export function keptDirection(reach: KeepReach | undefined, text: string): string {
  return reach?.kind === "everywhere"
    ? m.correctionKeptEverywhere({ text })
    : reach?.kind === "first-mate"
      ? m.correctionKeptFirstMate({ text })
      : keptProjectDirection(reach?.name, text);
}
