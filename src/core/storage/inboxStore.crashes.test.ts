/**
 * INF-9988 part 6, the crash breaker (docs/inbox.md, "A turn the app stops
 * under twice"): a lane whose turn was running at two unexpected ends of the
 * app in a row, with no turn answering between, is held with its rows kept
 * and never attempted; a quit keeps today's rule, and other lanes carry on.
 */
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { FIRSTMATE_RECIPIENT, INBOX_GRACE_MS, InboxStore } from "./inboxStore";

/** A store on a clock the test moves; a new store over the same database is the next launch. */
function setup() {
  const db = freshDatabase();
  const clock = { now: Date.UTC(2026, 11, 7, 1, 0) };
  const now = () => clock.now;
  const launch = () => new InboxStore(db, { now });
  return { clock, launch };
}

describe("InboxStore's crash breaker", () => {
  it("replays a lane's turn after one unexpected end and holds it after the second, its rows kept", () => {
    const { clock, launch } = setup();
    let inbox = launch();
    const id = inbox.enqueue("task-1", "Run the release checklist");
    inbox.markDelivered([id]);

    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    expect(inbox.stuck("task-1")).toBeUndefined();
    clock.now += INBOX_GRACE_MS;
    expect(inbox.pending("task-1", clock.now).map((row) => row.id)).toEqual([id]);

    inbox.markDelivered([id]);
    clock.now += 60_000;
    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    expect(inbox.stuck("task-1")).toEqual({ since: clock.now, refusals: 0, crashes: 2 });
    expect(inbox.crashHolds()).toEqual([{ recipient: "task-1", since: clock.now, crashes: 2 }]);
    clock.now += INBOX_GRACE_MS;
    // Kept, never attempted.
    expect(inbox.pending("task-1", clock.now)).toEqual([]);
    expect(inbox.allFor("task-1").map((row) => row.id)).toEqual([id]);
  });

  it("counts a row the lane gained between the two ends as part of the same run", () => {
    const { clock, launch } = setup();
    let inbox = launch();
    const first = inbox.enqueue("task-1", "Run the release checklist");
    inbox.markDelivered([first]);
    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    const steer = inbox.enqueue("task-1", "Also tag the release");
    clock.now += INBOX_GRACE_MS;
    // The replayed turn carries both rows, and the app stops under it again.
    inbox.markDelivered([first, steer]);
    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    expect(inbox.stuck("task-1")?.crashes).toBe(2);
  });

  it("starts the count again after a quit, or after a turn that ended", () => {
    const { launch } = setup();
    let inbox = launch();
    const quit = inbox.enqueue("task-1", "Run the release checklist");
    inbox.markDelivered([quit]);
    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    inbox.markDelivered([quit]);
    // A quit between: the run of unexpected ends is broken.
    inbox = launch();
    inbox.resetInFlight();
    inbox.markDelivered([quit]);
    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    expect(inbox.stuck("task-1")).toBeUndefined();

    const answered = inbox.enqueue("task-2", "Update the changelog");
    inbox.markDelivered([answered]);
    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    // A turn on the lane ended with the app still up.
    inbox.answered("task-2");
    inbox.markDelivered([answered]);
    inbox = launch();
    inbox.resetInFlight([], { unexpected: true });
    expect(inbox.stuck("task-2")).toBeUndefined();
  });

  it("holds only the lane whose turn ran, never the first mate's, and leaves a lane on another computer in flight", () => {
    const { launch } = setup();
    let inbox = launch();
    const running = inbox.enqueue("task-1", "Run the release checklist");
    const waiting = inbox.enqueue("task-2", "Update the changelog");
    const there = inbox.enqueue("task-3", "Build on the other computer");
    const firstmate = inbox.enqueue(FIRSTMATE_RECIPIENT, "The captain asked");
    // task-3's turn runs on a computer that runs work, which goes on without this app.
    inbox.markDelivered([there]);
    for (let end = 0; end < 2; end += 1) {
      inbox.markDelivered([running, firstmate]);
      inbox = launch();
      inbox.resetInFlight(["task-3"], { unexpected: true });
    }
    expect(inbox.crashHolds().map((hold) => hold.recipient)).toEqual(["task-1"]);
    expect(inbox.stuck("task-2")).toBeUndefined();
    expect(inbox.stuck("task-3")).toBeUndefined();
    expect(inbox.inFlight("task-3").map((row) => row.id)).toEqual([there]);
    expect(inbox.stuck(FIRSTMATE_RECIPIENT)).toBeUndefined();
    expect(inbox.allFor("task-2").map((row) => row.id)).toEqual([waiting]);
  });

  it("holds a lane on a computer that runs work after two unexpected ends there, and not after its stops", () => {
    const { launch } = setup();
    const inbox = launch();
    const crashed = inbox.enqueue("task-1", "Run the release checklist");
    inbox.markDelivered([crashed]);
    expect(inbox.releaseCut([crashed], { unexpected: true })).toEqual({ held: false });
    inbox.markDelivered([crashed]);
    expect(inbox.releaseCut([crashed], { unexpected: true })).toEqual({ held: true });
    expect(inbox.stuck("task-1")?.crashes).toBe(2);

    // An older computer says nothing, which reads as a stop.
    const stopped = inbox.enqueue("task-2", "Update the changelog");
    for (let end = 0; end < 3; end += 1) {
      inbox.markDelivered([stopped]);
      expect(inbox.releaseCut([stopped])).toEqual({ held: false });
    }
    expect(inbox.stuck("task-2")).toBeUndefined();
  });

  it("lets a held lane go when the first mate answers, its count started again", () => {
    const { clock, launch } = setup();
    const inbox = launch();
    const id = inbox.enqueue("task-1", "Run the release checklist");
    for (let end = 0; end < 2; end += 1) {
      inbox.markDelivered([id]);
      inbox.releaseCut([id], { unexpected: true });
    }
    expect(inbox.unstick("task-1")).toBe(true);
    expect(inbox.stuck("task-1")).toBeUndefined();
    expect(inbox.crashHolds()).toEqual([]);
    clock.now += INBOX_GRACE_MS;
    expect(inbox.pending("task-1", clock.now).map((row) => row.id)).toEqual([id]);
    // The count stays until a turn ends: one more unexpected end before then holds it again.
    inbox.markDelivered([id]);
    expect(inbox.releaseCut([id], { unexpected: true })).toEqual({ held: true });
  });

  // INF-9997's review: a move the host made by itself answers nothing about the
  // crash; a move the first mate or the captain asked for does.
  it("keeps the hold through a move the host made by itself, and lets it go on a move asked for", () => {
    const { launch } = setup();
    const inbox = launch();
    const id = inbox.enqueue("task-1", "Run the release checklist");
    for (let end = 0; end < 2; end += 1) {
      inbox.markDelivered([id]);
      inbox.releaseCut([id], { unexpected: true });
    }
    inbox.movedProvider("task-1", { keepCrashHold: true });
    expect(inbox.stuck("task-1")?.crashes).toBe(2);
    inbox.movedProvider("task-1");
    expect(inbox.stuck("task-1")).toBeUndefined();
  });
});
