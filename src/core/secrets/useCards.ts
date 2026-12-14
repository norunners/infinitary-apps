import { SECRET_USE_CARD as CARD, SECRET_CARD_ROWS } from "@shared/secrets";

/**
 * Which uses have their approval card up, by which card id, and in which
 * order its rows list them. A use's card is named by its own request, unless
 * it took over the card of an earlier ask of the same task for the same run,
 * which revised that row in place (docs/secrets.md, "A waiting ask"), or
 * joined the card of crew uses already waiting ("Uses that wait together").
 */
export class UseCards {
  private readonly rows = new Map<string, string[]>();
  private readonly cardOf = new Map<string, string>();

  card(request: string): string {
    return this.cardOf.get(request) ?? `${CARD}${request}`;
  }

  has(request: string): boolean {
    return this.cardOf.has(request);
  }

  /** The uses a card lists, oldest row first. */
  on(card: string): readonly string[] {
    return this.rows.get(card) ?? [];
  }

  /**
   * The use's row is up: in place of `revises`'s row when it names one, at
   * the end of `joins` when it names a card, otherwise on its own card;
   * answers its card's id. A use already up keeps its row.
   */
  shown(request: string, place: { revises?: string; joins?: string } = {}): string {
    const kept = this.cardOf.get(request);
    if (kept) return kept;
    const revised = place.revises ? this.cardOf.get(place.revises) : undefined;
    const card = revised ?? place.joins ?? `${CARD}${request}`;
    const rows = this.rows.get(card) ?? [];
    const at = place.revises ? rows.indexOf(place.revises) : -1;
    if (at >= 0) rows.splice(at, 1, request);
    else rows.push(request);
    if (place.revises) this.cardOf.delete(place.revises);
    this.rows.set(card, rows);
    this.cardOf.set(request, card);
    return card;
  }

  /**
   * The use left its card: answers the card and the rows still on it, which
   * a card with none left withdraws and one with some draws again.
   */
  ended(request: string): { card: string; rows: readonly string[] } | undefined {
    const card = this.cardOf.get(request);
    if (!card) return undefined;
    this.cardOf.delete(request);
    const rows = (this.rows.get(card) ?? []).filter((one) => one !== request);
    if (rows.length > 0) this.rows.set(card, rows);
    else this.rows.delete(card);
    return { card, rows };
  }

  /**
   * The use whose row a new ask revises in place (INF-7339's plan, piece 4;
   * INF-10968's plan, part 1): another use whose row is up, still waiting,
   * asked by the same task for the same program and exactly the same
   * secrets. Any other ask joins as a row of its own.
   */
  revisable(
    request: string,
    task: string,
    facts: {
      requester: (request: string) => string | undefined;
      waiting: (request: string) => boolean;
      secrets: (request: string) => readonly string[];
      program: (request: string) => string | undefined;
    },
  ): string | undefined {
    const sorted = (one: string) => [...facts.secrets(one)].sort();
    const refs = sorted(request);
    if (refs.length === 0) return undefined;
    const program = facts.program(request);
    return [...this.cardOf.keys()].find((other) => {
      if (other === request || facts.requester(other) !== task || !facts.waiting(other))
        return false;
      if (facts.program(other) !== program) return false;
      const theirs = sorted(other);
      return theirs.length === refs.length && theirs.every((ref, i) => ref === refs[i]);
    });
  }

  /**
   * The card a new crew use joins: the newest card up whose every row is a
   * crew use (`crew`) and that has room, while no answer of it is running
   * (`deciding`); undefined when the use raises its own.
   */
  joinable(crew: (request: string) => boolean, deciding: (card: string) => boolean) {
    return [...this.rows]
      .reverse()
      .find(
        ([card, rows]) =>
          rows.length < SECRET_CARD_ROWS && !deciding(card) && rows.every((one) => crew(one)),
      )?.[0];
  }
}

/** The offers' group of a use card, which names it: `card-secrets-<group>`. */
export function cardGroupOf(card: string): string {
  return card.slice("card-secrets-".length);
}
