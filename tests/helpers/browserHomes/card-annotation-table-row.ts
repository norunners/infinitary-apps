import type { CardAction } from "@shared/cards";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const ID = "card-annotation-table-row";
export const asked: HomeRead[] = [["inf:cards:thread", [ID]]];

/** One first mate decision card whose body holds a paragraph, a table and a list, as #1099's card did. */
export default function seed(
  userDataDir: string,
  { title, body, actions }: { title: string; body: string; actions: CardAction[] },
): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: ID,
      author: "firstmate",
      meta: "firstmate",
      title,
      body,
      actions,
      priority: 50,
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
}
