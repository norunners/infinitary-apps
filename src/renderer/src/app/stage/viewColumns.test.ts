import { describe, expect, it } from "vitest";
import type { CenterView } from "../stack";
import {
  type ColumnBand,
  type ColumnFacts,
  columnBand,
  columnBeside,
  columnChange,
  columnEscape,
  columnPlaces,
  columnsOnScreen,
  keepsConversation,
} from "./viewColumns";

// Side-by-side views on wide windows (the captain's ask: "on ultra wide
// monitors ... all 3 views can show at the same time as columns? but
// keyboard control needs to be thoughtful here"), and the approved plan's
// rules: columns stand only where the stage would otherwise sit empty
// beside a full-size card, they never overlap or spill past the stage, and
// Esc and the view keys never leave the keyboard in a column that is gone.
// Each rule is checked on every case up to the bounds named in it.

const VIEWS: readonly CenterView[] = ["list", "stack", "conversation"];
const BANDS: readonly ColumnBand[] = [1, 2, 3];
/** Stack lengths 0 to 4 cover none, one (under the list's least) and more. */
const COUNTS = [0, 1, 2, 3, 4];

function* everyFacts(): Generator<ColumnFacts> {
  for (const band of BANDS)
    for (const count of COUNTS)
      for (const conversation of [false, true]) yield { band, count, conversation };
}

describe("how many views stand side by side", () => {
  it("stands one view below 1,648 px of stage, two from there, three from 2,104 px", () => {
    // The plan's widths, typed: a full-size card (1,040) and its 32 px
    // margin, then the wider of the list (440) or the conversation (560)
    // with a 16 px gap for two, and both with two gaps for three.
    for (let stage = 0; stage <= 6000; stage++) {
      const expected = stage >= 2104 ? 3 : stage >= 1648 ? 2 : 1;
      expect(columnBand(stage), `stage ${stage}`).toBe(expected);
    }
  });

  it("shows the first mate alone on an empty stack, and the conversation in three columns always", () => {
    for (const facts of everyFacts()) {
      const on = columnsOnScreen(facts);
      if (facts.band === 1 || facts.count === 0) {
        expect(on, JSON.stringify(facts)).toBeNull();
        continue;
      }
      expect(on, JSON.stringify(facts)).toContain("stack");
      if (facts.band === 3) expect(on).toContain("conversation");
      // In two columns the conversation, once open, stands in the list's place.
      if (facts.band === 2) expect(on?.length).toBeLessThanOrEqual(2);
      if (facts.band === 2 && facts.conversation) expect(on).toEqual(["stack", "conversation"]);
      // The list draws only with two entries or more.
      if (facts.count < 2) expect(on).not.toContain("list");
    }
  });
});

describe("where the columns stand", () => {
  it("never overlaps two columns nor spills past the stage, for every stage width and card width", () => {
    for (let stage = 0; stage <= 4000; stage++) {
      const band = columnBand(stage);
      if (band === 1) continue;
      for (const count of [2, 3])
        for (const conversation of [false, true]) {
          const views = columnsOnScreen({ band, count, conversation }) ?? [];
          for (let card = 300; card <= 1200; card += 20) {
            const places = columnPlaces(views, card);
            const left = places[0]?.left ?? 0;
            const last = places[places.length - 1];
            const right = last ? last.left + last.width : 0;
            const at = `stage ${stage}, card ${card}, ${views.join(" ")}`;
            // Centred: the group's edges sit as far either side of the centre.
            expect(left + right, at).toBeCloseTo(0, 6);
            // Inside the stage less its 32 px margin.
            expect(right - left, at).toBeLessThanOrEqual(stage - 32);
            for (let index = 1; index < places.length; index++) {
              const before = places[index - 1];
              const place = places[index];
              if (!before || !place) continue;
              expect(place.left - (before.left + before.width), at).toBe(16);
            }
            // A card wider than a full-size one still takes only its column.
            const cardPlace = places.find((place) => place.view === "stack");
            expect(cardPlace?.width, at).toBe(Math.min(card, 1040));
          }
        }
    }
  });
});

describe("the keyboard among the columns", () => {
  it("sends Esc back to the column it came from while that one stands, never to one that is gone", () => {
    for (const facts of everyFacts()) {
      const on = columnsOnScreen(facts);
      if (!on) continue;
      for (const at of on)
        for (const from of [...VIEWS, null]) {
          const { close, to } = columnEscape(facts, at, from);
          const case_ = `${JSON.stringify(facts)} at ${at} from ${from}`;
          // The conversation closes only in two columns, where the list waits behind it.
          expect(close, case_).toBe(at === "conversation" && facts.band === 2);
          const after = columnsOnScreen({ ...facts, conversation: facts.conversation && !close });
          if (to !== null) expect(after, case_).toContain(to);
          expect(to, case_).not.toBe(at);
          // From the list Esc goes nowhere.
          if (at === "list") expect(to, case_).toBeNull();
          // Back where it came from, when that column still stands.
          if (at !== "list" && from !== null && from !== at && after?.includes(from))
            expect(to, case_).toBe(from);
          // Out of the conversation or a lone stack's neighbour, the card takes it.
          if (at === "conversation" && (from === null || !after?.includes(from)))
            expect(to, case_).toBe("stack");
        }
    }
  });

  it("puts the keyboard only in a column that stands once ⌥⌘← or ⌥⌘→ has opened it", () => {
    for (const facts of everyFacts()) {
      const on = columnsOnScreen(facts);
      if (!on) continue;
      for (const from of on)
        for (const dir of [-1, 1] as const) {
          const to = columnBeside(facts.count, from, dir);
          if (to === undefined) continue;
          const change = columnChange(facts, to);
          const case_ = `${JSON.stringify(facts)} ${from} ${dir}`;
          expect(change, case_).not.toBeNull();
          const conversation =
            change === "open" ? true : change === "close" ? false : facts.conversation;
          expect(columnsOnScreen({ ...facts, conversation }), case_).toContain(to);
        }
    }
  });

  it("keeps the column the keyboard was last in when fewer columns stand", () => {
    for (const facts of everyFacts())
      for (const was of BANDS) {
        if (was <= facts.band) continue;
        for (const last of [...VIEWS, null]) {
          // The list draws only with two entries, so it cannot have been last in with fewer.
          if (last === "list" && facts.count < 2) continue;
          const conversation = keepsConversation(facts.band, last);
          const case_ = `${JSON.stringify(facts)} from ${was} last ${last}`;
          // One view: the conversation stays in front only for the person last in it.
          if (facts.band === 1) {
            expect(conversation, case_).toBe(last === "conversation");
            continue;
          }
          const on = columnsOnScreen({ ...facts, conversation });
          if (!on) continue;
          if (last !== null) expect(on, case_).toContain(last);
          // From three to two, the conversation that stood stays beside the
          // card unless the list was last in, which takes its place back.
          if (last === "list") expect(on, case_).not.toContain("conversation");
          else expect(on, case_).toContain("conversation");
        }
      }
  });
});
