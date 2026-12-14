import { describe, expect, it } from "vitest";
import type { SelfSourceFacts } from "../selfSource/resolve";
import { SourceFactsRead } from "./sourceFactsRead";

const facts = (version: string): SelfSourceFacts => ({
  computer: "Mac mini",
  version,
  commit: null,
  mutable: false,
  root: "/Applications/Infinitary.app/Contents/Resources/self-source",
  index: "/Applications/Infinitary.app/Contents/Resources/self-source/self-map.json",
  availability: "available",
});

/** A read that finishes only when the test says so, counting each walk. */
function heldReads() {
  const walks: Array<(read: SelfSourceFacts) => void> = [];
  return {
    walks,
    read: () =>
      new Promise<SelfSourceFacts>((resolve) => {
        walks.push(resolve);
      }),
  };
}

// The task's ask: the send path moves what the model request does not need
// behind it, so a captain's message does not wait on the source walk while
// the source is as the newest read found it; the walk runs when that turn
// ends. An update or a move of the source still waits for a fresh read.
describe("SourceFactsRead", () => {
  it("waits for the first read, then hands a captain's turn the newest facts at once and reads again after it", async () => {
    const held = heldReads();
    const source = new SourceFactsRead(held.read, () => "installed 0.8.16");
    const first = source.forCaptain();
    expect(held.walks).toHaveLength(1);
    held.walks[0]?.(facts("0.8.16"));
    expect(await first).toEqual(facts("0.8.16"));

    // No walk starts while the turn runs: its request goes out first.
    expect(await source.forCaptain()).toEqual(facts("0.8.16"));
    expect(held.walks).toHaveLength(1);
    source.turnEnded();
    expect(held.walks).toHaveLength(2);
    held.walks[1]?.(facts("0.8.16"));
    await Promise.resolve();
    expect(await source.forCaptain()).toEqual(facts("0.8.16"));
    expect(held.walks).toHaveLength(2);
  });

  it("waits for a fresh read once the source moved or was updated, and always without a stamp", async () => {
    const held = heldReads();
    let stamp = "installed 0.8.16";
    const source = new SourceFactsRead(held.read, () => stamp);
    const first = source.forCaptain();
    held.walks[0]?.(facts("0.8.16"));
    await first;
    stamp = "installed 0.8.17";
    const updated = source.forCaptain();
    expect(held.walks).toHaveLength(2);
    held.walks[1]?.(facts("0.8.17"));
    expect(await updated).toEqual(facts("0.8.17"));

    const unstamped = heldReads();
    const plain = new SourceFactsRead(unstamped.read);
    const one = plain.forCaptain();
    unstamped.walks[0]?.(facts("0.8.16"));
    await one;
    void plain.forCaptain();
    expect(unstamped.walks).toHaveLength(2);
  });

  it("walks for each read on its own, keeps the read started last, and reads nothing after a turn that used none", async () => {
    const held = heldReads();
    const source = new SourceFactsRead(held.read, () => "installed 0.8.16");
    const boot = source.fresh();
    const drain = source.fresh();
    expect(held.walks).toHaveLength(2);
    held.walks[1]?.(facts("0.8.17"));
    expect(await drain).toEqual(facts("0.8.17"));
    held.walks[0]?.(facts("0.8.16"));
    expect(await boot).toEqual(facts("0.8.16"));
    expect(await source.forCaptain()).toEqual(facts("0.8.17"));
    expect(held.walks).toHaveLength(2);
    source.turnEnded();
    expect(held.walks).toHaveLength(3);

    const idle = new SourceFactsRead(held.read, () => "installed 0.8.16");
    void idle.fresh();
    idle.turnEnded();
    expect(held.walks).toHaveLength(4);
  });
});
