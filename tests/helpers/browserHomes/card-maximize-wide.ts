import { CardService } from "../../../src/core/orchestrator/cardService";
import { resolveFirstmateCardId } from "../../../src/core/pi/cardTool";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

const IDS = ["wide-reading", "wide-preview"];

export const asked: HomeRead[] = IDS.map((id) => [
  "inf:cards:thread",
  [resolveFirstmateCardId(id)],
]);

/** One card: its words, and with `revised`, the body the first mate wrote after the captain saw it. */
type Words = { cards: { title: string; body: string; revised?: string }[] };

/**
 * Full-width first mate notes whose bodies are the given HTML, the first one
 * on top, put up through the card service as the host puts a card up. A card
 * with `revised` was seen, then revised in place, so the window draws its new
 * parts' change bars.
 */
export default function seed(userDataDir: string, { cards }: Words): void {
  const db = openDatabase(userDataDir);
  try {
    const service = new CardService({
      now: () => Date.now(),
      tasks: new TaskService({ db, strict: true }),
      cardStore: new CardStore(db),
      syncCaptainGate: () => {},
      closeAnsweredTask: () => false,
      settleFacts: () => undefined,
      followupNotice: () => undefined,
      broadcastCrewCounts: () => {},
      broadcastEvent: () => {},
      broadcastCards: () => {},
    });
    try {
      cards.forEach(({ title, body, revised }, index) => {
        const write = {
          id: IDS[index] as string,
          title,
          body,
          width: "full" as const,
          actions: [],
        };
        const id = service.addFirstmateCard(write);
        if (revised !== undefined) {
          service.seen(id, service.get(id)?.offerId as string);
          service.addFirstmateCard({ ...write, body: revised });
        }
      });
      service.closeOut({ kind: "firstmate" }, "turn-end");
    } finally {
      service.dispose();
    }
  } finally {
    db.close();
  }
}
