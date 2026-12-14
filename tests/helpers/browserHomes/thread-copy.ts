import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "thread-copy";

type Input = { title: string; reply: string; answer: string };

/** The card's thread, read when the card shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

/**
 * A step only the captain can do, with the captain's question under it and
 * the first mate's answer naming the value they need: the thread opens beside
 * the card in a wide window.
 */
export default function seed(userDataDir: string, { title, reply, answer }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const cards = new CardStore(db);
    cards.upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title,
      body: "<p>Copy the new printer profile into the printer's settings folder on the office Mac.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [{ id: "done", label: "I installed it", variant: "primary", default: true }],
    });
    cards.appendMessage({ cardId: CARD_ID, who: "captain", text: reply });
    cards.appendMessage({ cardId: CARD_ID, who: "firstmate", text: answer });
  } finally {
    db.close();
  }
}
