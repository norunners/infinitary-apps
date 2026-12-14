import { describe, expect, it } from "vitest";
import { PageFrameIds } from "./pageFrameIds";

/**
 * A file a task page downloads in Chrome reaches the task's folder only when
 * the page owns the frame that started it (docs/task-browser.md, "A
 * download"). A service account key Google Cloud console built in a frame
 * from another site stayed in Chrome's temporary folder, told to nobody,
 * because the page forgot that frame once Chrome moved it into a process
 * of its own.
 *
 * The rule: every frame under the page, at any depth and in the page's
 * process or its own, is the page's from the moment it attaches until it
 * or a frame above it is removed, in every order Chrome tells it in.
 *
 * A bounded check over every frame tree of up to `MAX_FRAMES` frames under
 * the top, each frame in the page's process or its own, every order of
 * their events that Chrome can send, and then each frame's removal. Chrome
 * tells of a frame in its own process as observed on Chrome 158: attached
 * in its parent's session, its document in its own, and detached from its
 * parent's with reason `swap`, in either order after it attached.
 */

const MAX_FRAMES = 3;
const TOP = "63E484FF12AD66B6B8121253BD0ED367";
/** A frame of another page, which this page never owns. */
const ELSEWHERE = "0FC6FCEFFAA91B330C3747254E67E5CD";

/** Chrome's frame ids are 32 upper-case hex digits. */
const frameId = (n: number): string =>
  `${n.toString(16).toUpperCase().padStart(4, "0")}${"A".repeat(28)}`;

type Frame = { id: string; parent: string; ownProcess: boolean };
type Step = { frame: string; kind: "attached" | "navigated" | "swapped" };
type Event = { method: string; params: Record<string, unknown> };

/** Every tree of `count` frames under the top: each frame's parent is the top or a frame before it. */
function trees(count: number): string[][] {
  if (count === 0) return [[]];
  return trees(count - 1).flatMap((tree) =>
    [TOP, ...tree.map((_, at) => frameId(at))].map((parent) => [...tree, parent]),
  );
}

/** Every order Chrome can tell the frames' steps in: a frame attaches once its parent's document is in. */
function orders(frames: readonly Frame[]): Step[][] {
  const steps = (frame: Frame): Step["kind"][] =>
    frame.ownProcess ? ["attached", "navigated", "swapped"] : ["attached", "navigated"];
  const done = new Map<string, Set<Step["kind"]>>(frames.map((frame) => [frame.id, new Set()]));
  const all: Step[][] = [];
  const walk = (sequence: Step[]): void => {
    let moved = false;
    for (const frame of frames) {
      const own = done.get(frame.id) as Set<Step["kind"]>;
      const parentIn = frame.parent === TOP || done.get(frame.parent)?.has("navigated") === true;
      for (const kind of steps(frame)) {
        if (own.has(kind)) continue;
        if (kind === "attached" ? !parentIn : !own.has("attached")) continue;
        own.add(kind);
        moved = true;
        walk([...sequence, { frame: frame.id, kind }]);
        own.delete(kind);
      }
    }
    if (!moved) all.push(sequence);
  };
  walk([]);
  return all;
}

function eventOf(step: Step, frames: readonly Frame[]): Event {
  const frame = frames.find((f) => f.id === step.frame) as Frame;
  if (step.kind === "attached") {
    return {
      method: "Page.frameAttached",
      params: { frameId: frame.id, parentFrameId: frame.parent },
    };
  }
  if (step.kind === "navigated") {
    return {
      method: "Page.frameNavigated",
      params: {
        frame: { id: frame.id, parentId: frame.parent, url: "https://console.example/key" },
      },
    };
  }
  return { method: "Page.frameDetached", params: { frameId: frame.id, reason: "swap" } };
}

/** The frame and every frame under it. */
function subtree(root: string, frames: readonly Frame[]): Set<string> {
  const gone = new Set([root]);
  for (const frame of frames) if (gone.has(frame.parent)) gone.add(frame.id);
  return gone;
}

/** Every frame the page owns after `steps` and the removed frames, worked out from the tree rather than the class. */
function expectedOwned(steps: readonly Step[], removed: Set<string>): Set<string> {
  const owned = new Set([TOP]);
  for (const step of steps) if (step.kind === "attached") owned.add(step.frame);
  for (const id of removed) owned.delete(id);
  return owned;
}

describe("the frames a Chrome page owns, for the downloads they start", () => {
  it(`owns every attached frame at any depth and process, in every order Chrome tells, up to ${MAX_FRAMES} frames`, () => {
    let cases = 0;
    const misses: string[] = [];
    for (let count = 1; count <= MAX_FRAMES; count += 1) {
      for (const parents of trees(count)) {
        for (let processes = 0; processes < 2 ** count; processes += 1) {
          const frames: Frame[] = parents.map((parent, at) => ({
            id: frameId(at),
            parent,
            ownProcess: (processes & (2 ** at)) !== 0,
          }));
          for (const order of orders(frames)) {
            // No removal, then each frame's removal once every step is told.
            for (const removedRoot of [undefined, ...frames.map((frame) => frame.id)]) {
              cases += 1;
              const ids = new PageFrameIds(TOP);
              const told: Step[] = [];
              const check = (removed: Set<string>, after: string): void => {
                const owned = expectedOwned(told, removed);
                for (const frame of [TOP, ...frames.map((f) => f.id)]) {
                  if (ids.has(frame) !== owned.has(frame)) {
                    misses.push(`${JSON.stringify(frames)} after ${after}: ${frame}`);
                  }
                }
                if (ids.has(ELSEWHERE)) misses.push(`another page's frame after ${after}`);
              };
              for (const step of order) {
                const event = eventOf(step, frames);
                ids.onEvent(event.method, event.params);
                told.push(step);
                check(new Set(), `${step.kind} ${step.frame}`);
              }
              if (removedRoot) {
                // Chrome tells of each frame that goes, the deepest first.
                const gone = subtree(removedRoot, frames);
                for (const id of [...gone].reverse()) {
                  ids.onEvent("Page.frameDetached", { frameId: id, reason: "remove" });
                }
                check(gone, `removing ${removedRoot}`);
              }
            }
          }
        }
      }
    }
    expect(misses.slice(0, 5)).toEqual([]);
    // Every tree of 1 to 3 frames, each frame in either process, every order, and each removal.
    expect(cases).toBe(125_499);
  });
});
