import { describe, expect, it } from "vitest";
import { headersOnlyRoom, heldByLift, type RailRoomPanel, railRoom } from "./railRoom";

// INF-609's accepted middle-first ladder: real header and four-row body readings.
const panels: RailRoomPanel[] = [
  "Computers",
  "Subscriptions",
  "Mac CI",
  "Open changes",
  "Tasks",
].map((id, index) => ({
  id,
  end: index === 4 ? "bottom" : "top",
  header: 40,
  body: 140,
  collapsed: false,
  pinned: false,
}));

describe("the accepted rail fold ladder", () => {
  it("folds the panels nearest the middle and restores them when height returns", () => {
    const short = railRoom(panels, 600, 12, 40);
    expect([...short.folded]).toEqual(["Open changes", "Mac CI", "Subscriptions"]);
    expect(short.hidden.size).toBe(0);
    expect(railRoom(panels, 1000, 12, 40).folded.size).toBe(0);
  });
  it("keeps an explicitly expanded middle panel until the unpinned panels have folded", () => {
    const pinned = panels.map((panel) => ({ ...panel, pinned: panel.id === "Open changes" }));
    expect([...railRoom(pinned, 600, 12, 40).folded]).toEqual([
      "Mac CI",
      "Subscriptions",
      "Computers",
    ]);
  });
  it("reserves the More header and hides at least two when one header no longer fits", () => {
    const result = railRoom(panels, 240, 12, 40);
    expect([...result.hidden]).toEqual(["Open changes", "Mac CI"]);
    expect(panels.filter((panel) => !result.hidden.has(panel.id)).map((panel) => panel.id)).toEqual(
      ["Computers", "Subscriptions", "Tasks"],
    );
  });
  it("folds the highest bottom panel first and honors personal collapse without writing it", () => {
    const bottom = panels.map((panel) => ({ ...panel, end: "bottom" as const }));
    expect([...railRoom(bottom, 800, 12, 40).folded]).toEqual(["Computers", "Subscriptions"]);
    const collapsed = panels.map((panel) => ({ ...panel, collapsed: true }));
    expect(railRoom(collapsed, 300, 12, 40).folded.size).toBe(0);
    expect(collapsed.every((panel) => panel.collapsed)).toBe(true);
  });
  it("keeps every panel reachable through More when even one panel cannot fit", () => {
    const result = railRoom(panels, 40, 12, 40);
    expect(result.hidden.size).toBe(panels.length);
  });
});

it("INF-609 write-move: a More choice returns even when the other panels were expanded explicitly", () => {
  const pinned = panels.map((panel) => ({ ...panel, pinned: panel.id !== "Open changes" }));
  const result = railRoom(pinned, 144, 12, 40, "Open changes");
  expect(result.hidden.has("Open changes")).toBe(false);
  expect(result.hidden.size).toBe(3);
});

// A held panel keeps its rail lifted, which stops the rail folding and
// reopening; only a panel the lift itself folded may be held, not one that
// never fit.
describe("what the lift alone folded", () => {
  const [tasks] = panels.slice(-1);
  const rail = tasks ? [tasks] : [];
  const room = (height: number) => railRoom(rail, height, 12, 40);

  it("holds a panel that fits down to the window's bottom and not above the input", () => {
    expect([...heldByLift(room(150), room(200))]).toEqual(["Tasks"]);
  });
  it("holds no panel that would be folded either way", () => {
    expect([...heldByLift(room(100), room(150))]).toEqual([]);
  });
});

// The header-only fallback (docs/renderer.md): a rail with no room above the
// input for each panel's header keeps its full height and shows only headers.
describe("a rail with no room above the main message", () => {
  const shown = panels.map((panel) => ({ ...panel, collapsed: false }));

  it("folds every panel to its header and gathers none where the headers fit", () => {
    const room = headersOnlyRoom(shown, 2_000, 12, 40);
    expect([...room.folded]).toEqual(shown.map((panel) => panel.id));
    expect(room.hidden.size).toBe(0);
  });
});
