import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

type Input = { title: string };

/** The card's thread, read when it shows. */
export const asked: HomeRead[] = [["inf:cards:thread", ["figures-pause-1"]]];

/** One ordinary note from the first mate, which the test brings onto the stage. */
export default function seed(userDataDir: string, { title }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: "figures-pause-1",
      author: "firstmate",
      meta: "firstmate",
      priority: 50,
      title,
      body: "<p>The nightly backup finished.</p>",
      status: "ready",
      createdAt: 1,
      actions: [],
    });
  } finally {
    db.close();
  }
}
