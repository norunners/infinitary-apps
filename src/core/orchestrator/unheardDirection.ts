import type { KnowledgeDirectionChanged, KnowledgeDirectionHeard } from "@shared/knowledge";
import type { StandingDirections } from "../knowledge/directions";
import type { TurnOrigin } from "./askCapture";
import { type CaptainOverrides, heardDirection } from "./captainOverrides";

/** The running turn as a direction change's notice reads it (`FirstmateTurn`). */
export type NoticeTurn = {
  canCreate: boolean;
  asked: readonly string[];
  typed: boolean;
  originsRead: readonly TurnOrigin[];
};

/** A direction change as `app_change` passes it, before the host saves it. */
export type NoticeChange = { op: string; id?: string; text?: string; scope?: string };

/**
 * What a direction change that cites no words of the captain's is told
 * first, when the turn carries some (INF-9366 finding 1, the captain's pick:
 * "Start a task now to build it"): its revision is not heard, so no crewmate
 * may use it as the captain's yes; a heard revision it replaced, so the yes
 * that one gave has ended; and the citation this turn would pass. The change
 * still saves on the first mate's judgment, as built (docs/knowledge.md,
 * "Heard from the captain"); the notice refuses and decides nothing.
 *
 * It is read before the change saves, so the heard mark it names ended is
 * the one the change replaced, and answered after, with the saved revision.
 * Nothing when the change cites words, or the turn carries none: a turn
 * woken by a report or a schedule has no words of the captain's to cite.
 */
export function unheardDirectionNotice(
  turn: NoticeTurn,
  change: NoticeChange & { from?: string; task?: string },
  overrides: Pick<CaptainOverrides, "directionWords">,
  directions: Pick<StandingDirections, "resolveId" | "read"> | undefined,
): ((saved: KnowledgeDirectionChanged) => string) | undefined {
  if (change.from !== undefined || change.task !== undefined) return undefined;
  if (change.op === "retire") return undefined;
  const clicks = turn.originsRead.flatMap(({ origin }) =>
    origin.kind === "chose" && origin.cardId ? [origin] : [],
  );
  const words = turn.typed && turn.asked.join("\n").trim() !== "";
  if (!words && clicks.length === 0) return undefined;
  const carries = words ? NOTICE.typed : NOTICE.click(clicks.at(-1)?.card ?? "");
  // The citation is the one the host would accept for this very change,
  // checked by the same rule a cited change meets, newest click first.
  const cite = [...(words ? ["turn"] : []), ...clicks.map((c) => c.cardId).reverse()].find(
    (from) => heardDirection(turn, { ...change, from }, overrides).ok,
  );
  const named = change.id && directions ? directions.resolveId(change.id) : undefined;
  const before =
    named?.ok && directions ? directions.read({ id: named.id }) : { state: "missing" as const };
  const replaced = before.state === "ready" && !before.direction.retired ? before.direction : null;
  return (saved) => {
    const id = `d:${saved.direction.id}`;
    return [
      NOTICE.notHeard(carries),
      NOTICE.saved(saved.direction.revision, id),
      ...(replaced?.heard
        ? [NOTICE.ended(replaced.revision, NOTICE.where[replaced.heard.from](replaced.heard))]
        : []),
      cite ? NOTICE.cite(id, cite) : NOTICE.noCite,
    ].join(" ");
  };
}

/** The notice's words, which only the first mate reads. */
// i18n-exempt: served to the first mate, never shown to a person
const NOTICE = {
  typed: "words the captain typed",
  click: (title: string) => `the captain's click on card "${title}"`,
  notHeard: (carries: string) =>
    `Not heard: this change cited no words of the captain's, though this turn carries ${carries}.`,
  saved: (revision: number, id: string) =>
    `Revision ${revision} of ${id} is saved on your judgment alone, so no crewmate can use it as the captain's yes.`,
  ended: (revision: number, where: string) =>
    `It replaced revision ${revision}, heard ${where}, so the yes that revision gave has ended.`,
  cite: (id: string, from: string) =>
    `To save it heard, revise ${id} again with the same text and from "${from}".`,
  noCite: "None of this turn's words or clicks would pass as its citation.",
  /** Where a revision was heard, in the words a citation names it by. */
  where: {
    turn: () => "from words the captain typed",
    card: (heard) => `on card ${heard.card ?? ""}${heard.title ? ` ("${heard.title}")` : ""}`,
    "crewmate-tab": (heard) => `in ${heard.task ?? "a task"}'s Crewmate tab`,
    standing: (heard) => `from ${heard.task ?? "a task"}'s standing reply`,
    window: () => "from the captain's own change in the window",
  } satisfies Record<KnowledgeDirectionHeard["from"], (heard: KnowledgeDirectionHeard) => string>,
};
