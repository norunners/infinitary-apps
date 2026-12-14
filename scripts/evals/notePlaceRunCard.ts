import { DomUtils, parseDocument } from "htmlparser2";
import { cardBodyMarkup } from "../../src/shared/cardBodyMarkup.ts";
import type { CardNote } from "../../src/shared/cardNotes.ts";
import { cardNavigationParts } from "../../src/shared/cardParts.ts";
import type { Card, CardAnswer } from "../../src/shared/cards.ts";
import { runCardIdOf } from "../../src/core/orchestrator/runCards.ts";
import type { approvalHost } from "./host.ts";

type Host = Awaited<ReturnType<typeof approvalHost>>;

/** The outside intake rule whose run the picks card's round came from, as `docs/automation.md` keeps a run. */
export const NOTE_RULE = { kind: "automation" as const, ruleId: "outside-intake-evening", name: "Outside intake", run: 41 };

/** Where on the picks card's row the captain picked words for the note. */
export type NoteSpot = {
  /** Words that occur in the row's drawn text, found at their nth place. */
  within: string;
  nth: number;
  /** The picked words inside `within`, which the note quotes. */
  excerpt: string;
  comment: string;
};

/** The picks card as the round's crewmate raises it: one question per issue, each offering a plan. */
export type PicksCard = {
  id: string;
  title: string;
  body: string;
  /** Each question's field name and the value the captain picks in it. */
  picks: Record<string, string>;
};

/**
 * A note as the card's frame makes it on the run card: the part by its target, the characters
 * counted over the part's text in the drawn markup, as a Range counts them
 * (`src/shared/plugins/frameAnnotationScript.ts`).
 */
export function noteOnRow(card: Card, rowCardId: string, spot: NoteSpot): CardNote {
  const parts = cardNavigationParts(card.body);
  const part = parts.find((entry) => entry.key.includes(rowCardId));
  if (!part) throw new Error(`The run card draws no row for ${rowCardId}`);
  const drawn = parseDocument(cardBodyMarkup(card.body).html);
  const node = DomUtils.findOne(
    (element) => element.attribs["data-inf-target"] === String(part.start),
    drawn.children,
  );
  if (!node) throw new Error("The drawn run card has no target for the row");
  const text = DomUtils.textContent(node);
  let at = -1;
  for (let i = 0; i < spot.nth; i++) {
    at = text.indexOf(spot.within, at + 1);
    if (at < 0) throw new Error(`"${spot.within}" is not in the row ${spot.nth} times`);
  }
  const start = at + spot.within.indexOf(spot.excerpt);
  if (start < at) throw new Error(`"${spot.excerpt}" is not in "${spot.within}"`);
  return {
    start: part.start,
    key: part.key,
    kind: "text",
    excerpt: spot.excerpt,
    span: { start, end: start + spot.excerpt.length },
    comment: spot.comment,
    line: card.body.slice(0, part.start).split("\n").length,
  };
}

/**
 * Raises the picks card on the round's task, lets the host draw it as a row of the rule's run
 * card, and presses Send my picks there with the captain's picks and one note, through the same
 * `CardActions.act` a window's click reaches. Each row's pick goes to its own card; the note goes
 * to the first mate, with its place as the host reads it from the run card's body.
 */
export function sendPicksWithNote(host: Host, roundId: string, picks: PicksCard, spot: NoteSpot): CardNote {
  host.supervisor.cards.put({
    id: picks.id,
    taskId: roundId,
    author: "crewmate",
    priority: 30,
    title: picks.title,
    meta: "Outside intake round",
    body: picks.body,
    asking: true,
    actions: [
      { id: "send", label: "Send my picks", default: true },
      { id: "later", label: "Not now" },
    ],
    status: "ready",
    createdAt: Date.now(),
  });
  host.supervisor.cards.runCardRows();
  const runCardId = runCardIdOf(NOTE_RULE.ruleId);
  const runCard = host.supervisor.cards.shown(runCardId);
  if (!runCard) throw new Error("The host drew no run card for the round's picks card");
  const drawn = host.supervisor.cards.runs
    .answerable(NOTE_RULE.ruleId, runCard.offerId ?? "")
    .find((entry) => entry.drawn.cardId === picks.id)?.drawn;
  if (!drawn) throw new Error("The run card drew no row for the picks card");
  const alias = (name: string) => {
    const found = [...drawn.aliases].find(([, original]) => original === name)?.[0];
    if (!found) throw new Error(`The row names no field ${name}`);
    return found;
  };
  const answers: CardAnswer[] = [
    { name: drawn.field, values: ["send"], changed: false },
    ...Object.entries(picks.picks).map(([name, value]) => ({
      name: alias(name),
      values: [value],
      changed: true,
    })),
  ];
  const note = noteOnRow(runCard, picks.id, spot);
  host.supervisor.cardActions.act(
    runCardId,
    "send",
    "chrome",
    { answers, notes: [note] },
    { id: `gesture-${picks.id}`, lifecycleId: runCard.lifecycleId, offerId: runCard.offerId },
  );
  return note;
}
