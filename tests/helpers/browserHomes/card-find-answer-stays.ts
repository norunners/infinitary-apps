import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-find-answer";

/** What the card-find-answer-stays test's story reads back: the card's words. */
type Input = { title: string; body: string };

/** The card's thread, read when the card shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

/**
 * The first mate's decision the captain answers with Find open: a body long
 * enough to scroll, the found words near its top and its questions near its
 * foot.
 */
export default function seed(userDataDir: string, { title, body }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "first mate",
      priority: 30,
      title,
      body,
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "later", label: "Save for later", variant: "secondary" },
        { id: "go", label: "Approve", variant: "primary", default: true },
      ],
    });
  } finally {
    db.close();
  }
}
