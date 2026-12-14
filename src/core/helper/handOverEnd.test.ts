import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  readTakeOverAnswer,
  TAKE_OVER_ANSWER,
  TakeOverHere,
  writeTakeOverAsk,
} from "../standby/takeOver";
import { TAKE_OVER_WORDS } from "../standby/words";
import { HandOverEnd } from "./handOverEnd";

/**
 * INF-13042 (INF-13035's approved plan, part 1): a work run that handed its
 * work to the first mate arriving on its computer ends once the old home lets
 * go; in a takeover, which hands the work over inside its own arrive, only
 * after the takeover's answer, which the window reads, is written.
 */

const ASK = "1d7c3a8e-2f4b-4c6d-8e9f-0a1b2c3d4e5f";

/** The run's end, noting what the takeover's answer said when it came. */
function ending(workDir: string) {
  const ends: (string | null)[] = [];
  return { ends, end: () => ends.push(readTakeOverAnswer(workDir)?.state ?? null) };
}

const opened: { dispose: () => void }[] = [];
afterEach(() => {
  for (const each of opened.splice(0)) each.dispose();
  vi.useRealTimers();
});

describe("a run that handed its work over", () => {
  it("ends at once with its old home out of reach, and with it in reach once the home lets go", () => {
    const workDir = scratchDir("infinitary-hand-over-end-");
    const away = ending(workDir);
    new HandOverEnd({ workDir, inReach: () => false, end: away.end }).finished();
    expect(away.ends).toEqual([null]);

    const near = ending(workDir);
    const end = new HandOverEnd({ workDir, inReach: () => true, end: near.end });
    end.letGo();
    expect(near.ends).toEqual([]);
    end.finished();
    expect(near.ends).toEqual([]);
    end.letGo();
    expect(near.ends).toEqual([null]);
  });

  it("ends after its linger with the old home still holding on", () => {
    vi.useFakeTimers();
    const workDir = scratchDir("infinitary-hand-over-end-");
    const run = ending(workDir);
    new HandOverEnd({ workDir, inReach: () => true, end: run.end, lingerMs: 600_000 }).finished();
    vi.advanceTimersByTime(599_999);
    expect(run.ends).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(run.ends).toEqual([null]);
  });

  it("in a takeover's arrive, ends only once the takeover's answer is written", async () => {
    const workDir = scratchDir("infinitary-hand-over-end-");
    const run = ending(workDir);
    const end = new HandOverEnd({ workDir, inReach: () => false, end: run.end });
    writeTakeOverAsk(workDir, { version: 1, id: ASK, at: 1 });
    const answer = (state: string) =>
      writeFileSync(
        join(workDir, TAKE_OVER_ANSWER),
        `${JSON.stringify({ version: 1, id: ASK, state, text: TAKE_OVER_WORDS.running })}\n`,
      );
    answer("running");
    // The arrive's last step lets the run go, while the takeover still runs.
    await end.takeOver(async () => end.finished());
    expect(run.ends).toEqual([]);
    // `TakeOverHere` tells the start, then writes its answer in the same turn.
    end.takeOverStarted();
    answer("started");
    expect(run.ends).toEqual([]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(run.ends).toEqual(["started"]);
  });

  it("after a restart that cut a takeover short past its arrival, ends once the takeover answers again", async () => {
    const workDir = scratchDir("infinitary-hand-over-end-");
    const run = ending(workDir);
    const end = new HandOverEnd({ workDir, inReach: () => false, end: run.end });
    writeTakeOverAsk(workDir, { version: 1, id: ASK, at: 1 });
    writeFileSync(
      join(workDir, TAKE_OVER_ANSWER),
      `${JSON.stringify({ version: 1, id: ASK, state: "running", text: TAKE_OVER_WORDS.running })}\n`,
    );
    // The service's start finishes the hand-over first (`finishHandOvers`).
    end.finished();
    expect(run.ends).toEqual([]);
    const here = new TakeOverHere({
      workDir,
      own: async () => ({ deviceId: "service-device", name: "Mac mini" }),
      homeNumber: () => 1,
      inReach: () => false,
      firstMateHere: async () => true,
      filesOf: (move) => join(workDir, "home-arriving", move, "files"),
      arrive: async () => {
        throw new Error("A takeover cut short is recovered, never arrived again.");
      },
      recover: async () => ({ addresses: ["192.168.1.30:47213"], homeNumber: 2 }),
      started: () => end.takeOverStarted(),
      log: () => {},
    });
    opened.push(here);
    here.start();
    await vi.waitFor(() => expect(run.ends).toEqual(["started"]));
    expect(JSON.parse(readFileSync(join(workDir, TAKE_OVER_ANSWER), "utf8"))).toMatchObject({
      id: ASK,
      state: "started",
    });
  });
});
