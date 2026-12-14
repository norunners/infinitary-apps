import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import { seedTask } from "../tasks/seedTask";

// INF-12216: a crewmate's card counts in a report wake and blocks a duplicate
// first-mate card only while it is on the stack, even beside another open card.
it("uses only shown cards in the wake and duplicate check for every pair of note placements", async () => {
  const { supervisor, tasks, tools } = await firstmateSeat();
  const emit = tools.find((tool) => tool.name === "emit_card");
  if (!emit) throw new Error("No first-mate card tool");
  const evidence = process.env.INFINITARY_HELD_CARD_EVIDENCE;
  const readings: { first: string; second: string; shown: string[]; receipt: string }[] = [];
  const places = ["waiting for close-out", "shown", "put aside"] as const;
  for (const first of places) {
    for (const second of places) {
      const task = seedTask(tasks, {
        id: `checks-${places.indexOf(first)}-${places.indexOf(second)}`,
        title: "Check the release checks",
        status: "idle",
      });
      const visible: string[] = [];
      for (const [place, title] of [
        [first, "The Linux checks finished"],
        [second, "The Android checks failed"],
      ] as const) {
        const id = supervisor.cards.emitCrewmateCard(
          task.id,
          { title, body: `<p>${title}.</p>`, actions: [] },
          "Release checks",
        );
        if (place !== "waiting for close-out") supervisor.cards.showOpenCard(id);
        if (place === "put aside") supervisor.cards.setMinimized(id, true);
        if (place === "shown") visible.push(id);
      }
      const shown = supervisor.cards.shownCards(task.id).map((card) => card.id);
      expect(shown, `${first}, ${second}`).toEqual(visible);
      const title = "Release checks need attention";
      const id = `status-${task.id}`;
      const offer = emit.run({
        id,
        title,
        body: "<p>The Android checks failed.</p>",
        related: [task.id],
      });
      const newest = visible.at(-1);
      if (newest) {
        await expect(offer).rejects.toThrow(newest);
      } else {
        await offer;
        expect(supervisor.cards.get(`card-fm-${id}`)?.title).toBe(title);
      }
      if (evidence)
        readings.push({
          first,
          second,
          shown,
          receipt: await offer.then((result) => result.text, String),
        });
    }
  }
  if (evidence)
    writeFileSync(
      join(evidence, "firstmate-card-transcript.json"),
      JSON.stringify(readings, null, 2),
    );
});
