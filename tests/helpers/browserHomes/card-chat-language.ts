import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-chat-language";

/** The card's thread, empty until the captain replies, read when the card shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

type Words = { title: string; body: string };

/** A lone note of the first mate's, written in the saved language, the only card on the stack. */
export default function seed(userDataDir: string, { title, body }: Words): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 25,
      title,
      body: `<p>${body}</p>`,
      actions: [],
      status: "ready",
      createdAt: 1000,
    });
  } finally {
    db.close();
  }
}
