import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

type Input = { id: string; title: string; body: string };

export const asked: HomeRead[] = [
  ["inf:cards:thread", ["past-draft-starter"]],
  ["inf:cards:past", ["past-draft-starter"]],
];

/** One decision card the captain answered, whose body holds a draft starter and an action button. */
export default function seed(userDataDir: string, { id, title, body }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const cards = new CardStore(db);
    cards.upsert({
      id,
      author: "firstmate",
      meta: "firstmate",
      priority: 50,
      title,
      body,
      status: "ready",
      createdAt: Date.now() - 60_000,
      actions: [
        { id: "later", label: "Not now" },
        { id: "keep", label: "Keep it", default: true },
      ],
    });
    cards.resolve(id, "keep");
  } finally {
    db.close();
  }
}
