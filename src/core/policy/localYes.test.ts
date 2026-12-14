import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_YES_FILE } from "@shared/localYes";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createLocalYes, type LocalYesOrder, readLocalYes } from "./localYes";
import { localYesNotices } from "./localYesNotices";

/**
 * The yes at a computer (INF-10846's approved plan; docs/managed-policy.md,
 * "A yes on this computer"): where its own policy sets
 * `requireLocalApproval`, another device drives nothing there until the
 * person there says yes; a yes names the device and lasts 8 hours unless
 * ended; an update asks every time, naming both versions; Not now gives a
 * typed refusal; the yes is kept in a file only that computer writes.
 */

const HOUR = 60 * 60_000;
const LAPTOP: LocalYesOrder = { deviceId: "laptop-key", device: "Work laptop", kind: "session" };
const PHONE: LocalYesOrder = { deviceId: "phone-key", device: "iPhone", kind: "control" };
const UPDATE: LocalYesOrder = {
  deviceId: "laptop-key",
  device: "Work laptop",
  kind: "update",
  versions: { from: "0.8.18", to: "0.8.19" },
};

function computer(options: { required?: boolean; folder?: string } = {}) {
  let now = Date.UTC(2026, 11, 10, 9);
  let required = options.required ?? true;
  const folder = options.folder ?? scratchDir("infinitary-local-yes-");
  const yes = createLocalYes({
    folder,
    required: () => required,
    computer: () => "Build Mac",
    now: () => now,
  });
  return {
    yes,
    folder,
    later: (ms: number) => {
      now += ms;
    },
    setRequired: (to: boolean) => {
      required = to;
      yes.policyChanged();
    },
  };
}

describe("the yes at a computer", () => {
  it("lets every order through while its own policy does not ask", () => {
    const { yes } = computer({ required: false });
    for (const order of [LAPTOP, PHONE, UPDATE]) expect(yes.gate(order)).toEqual({ allowed: true });
    expect(yes.state().asks).toEqual([]);
  });

  it("asks once per device, refusing as waiting with this computer's name, until the person allows", () => {
    const { yes } = computer();
    const waiting = { kind: "local-yes", state: "waiting", computer: "Build Mac" };
    expect(yes.gate(LAPTOP)).toEqual({ allowed: false, refusal: waiting });
    expect(yes.gate({ ...LAPTOP, kind: "files" })).toEqual({ allowed: false, refusal: waiting });
    const [ask] = yes.state().asks;
    expect(yes.state().asks).toHaveLength(1);
    expect(ask).toMatchObject({ deviceId: "laptop-key", device: "Work laptop", kind: "session" });

    expect(yes.answer({ ask: ask?.id }, "allow")).toBe(1);
    expect(yes.gate(LAPTOP)).toEqual({ allowed: true });
    expect(yes.gate({ ...LAPTOP, kind: "files" })).toEqual({ allowed: true });
    expect(yes.state().yeses).toEqual([
      expect.objectContaining({ deviceId: "laptop-key", device: "Work laptop" }),
    ]);
    // Another device still waits: the yes names the device it answered.
    expect(yes.gate(PHONE)).toMatchObject({ allowed: false });
  });

  it("lasts 8 hours, then asks again", () => {
    const { yes, later } = computer();
    yes.gate(LAPTOP);
    yes.answer({ device: "Work laptop" }, "allow");
    later(8 * HOUR - 1);
    expect(yes.gate(LAPTOP)).toEqual({ allowed: true });
    expect(yes.holds("laptop-key")).toBe(true);
    later(1);
    expect(yes.holds("laptop-key")).toBe(false);
    expect(yes.gate(LAPTOP)).toMatchObject({ allowed: false, refusal: { state: "waiting" } });
  });

  it("ends a yes on its own at 8 hours, telling its listeners and its file", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 10, 9) });
    try {
      const folder = scratchDir("infinitary-local-yes-");
      const yes = createLocalYes({ folder, required: () => true, computer: () => "Build Mac" });
      yes.gate(LAPTOP);
      yes.answer({ device: "Work laptop" }, "allow");
      let told = 0;
      yes.subscribe(() => {
        told += 1;
      });
      vi.advanceTimersByTime(8 * HOUR - 1);
      expect(told).toBe(0);
      expect(readLocalYes(folder)?.yeses).toHaveLength(1);
      vi.advanceTimersByTime(1);
      // Nothing asked: the timer ended it, so a window it let in is cut now.
      expect(told).toBe(1);
      expect(readLocalYes(folder)?.yeses).toEqual([]);
      yes.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends early for one device or every one", () => {
    const { yes } = computer();
    for (const order of [LAPTOP, PHONE]) {
      yes.gate(order);
      yes.answer({ device: order.device }, "allow");
    }
    expect(yes.end("iPhone")).toBe(1);
    expect(yes.holds("phone-key")).toBe(false);
    expect(yes.holds("laptop-key")).toBe(true);
    expect(yes.end()).toBe(1);
    expect(yes.holds("laptop-key")).toBe(false);
    expect(yes.end()).toBe(0);
  });

  it("asks for every update, naming both versions, even while the device holds a yes", () => {
    const { yes } = computer();
    yes.gate(LAPTOP);
    yes.answer({ device: "Work laptop" }, "allow");

    expect(yes.gate(UPDATE)).toMatchObject({ allowed: false, refusal: { state: "waiting" } });
    const ask = yes.state().asks.find((each) => each.kind === "update");
    expect(ask?.versions).toEqual({ from: "0.8.18", to: "0.8.19" });
    yes.answer({ ask: ask?.id }, "allow");
    // Its yes covers that one update, once.
    expect(yes.gate(UPDATE)).toEqual({ allowed: true });
    expect(yes.gate(UPDATE)).toMatchObject({ allowed: false, refusal: { state: "waiting" } });
    // Another pair of versions is another question.
    const other = { ...UPDATE, versions: { from: "0.8.18", to: "0.9.0" } };
    expect(yes.state().asks.filter((each) => each.kind === "update")).toHaveLength(1);
    yes.gate(other);
    expect(yes.state().asks.filter((each) => each.kind === "update")).toHaveLength(2);
  });

  it("refuses after Not now without asking again for 10 minutes, then asks again", () => {
    const { yes, later } = computer();
    yes.gate(PHONE);
    expect(yes.answer({ device: "iPhone" }, "not-now")).toBe(1);
    const refused = { kind: "local-yes", state: "refused", computer: "Build Mac" };
    expect(yes.gate(PHONE)).toEqual({ allowed: false, refusal: refused });
    expect(yes.state().asks).toEqual([]);
    later(10 * 60_000);
    expect(yes.gate(PHONE)).toMatchObject({ allowed: false, refusal: { state: "waiting" } });
    expect(yes.state().asks).toHaveLength(1);
  });

  it("keeps its yeses, but no asks, in its own file for the next run", () => {
    const first = computer();
    first.yes.gate(LAPTOP);
    first.yes.answer({ device: "Work laptop" }, "allow");
    first.yes.gate(PHONE);
    const path = join(first.folder, LOCAL_YES_FILE);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readLocalYes(first.folder)?.asks).toHaveLength(1);
    expect(JSON.parse(readFileSync(path, "utf8")).yeses).toHaveLength(1);

    const next = computer({ folder: first.folder });
    expect(next.yes.holds("laptop-key")).toBe(true);
    expect(next.yes.state().asks).toEqual([]);
  });

  it("drops its asks when the policy stops asking", () => {
    const { yes, setRequired } = computer();
    yes.gate(PHONE);
    setRequired(false);
    expect(yes.state()).toMatchObject({ required: false, asks: [] });
  });

  it("asks through a notification whose Allow answers it and which is taken down once answered elsewhere", () => {
    const { yes } = computer();
    const posted: {
      title: string;
      body: string;
      actions: readonly string[];
      act: (i: number) => void;
    }[] = [];
    const closed: string[] = [];
    yes.addAsker(
      localYesNotices(yes, (shown) => {
        posted.push({ ...shown, act: shown.onAction });
        return { close: () => closed.push(shown.title) };
      }),
    );
    yes.gate(LAPTOP);
    yes.gate(UPDATE);
    expect(posted.map(({ title, body, actions }) => ({ title, body, actions }))).toEqual([
      {
        title: "Work laptop asks to use this computer",
        body: "Open crew conversations here and give them words",
        actions: ["Allow", "Not now"],
      },
      {
        title: "Work laptop asks to use this computer",
        body: "Update Infinitary here from 0.8.18 to 0.8.19",
        actions: ["Allow", "Not now"],
      },
    ]);
    posted[0]?.act(0);
    expect(yes.holds("laptop-key")).toBe(true);
    // The update still waits; answering it elsewhere takes its notification down.
    expect(closed).toEqual([]);
    yes.answer({ device: "Work laptop" }, "not-now");
    expect(closed).toEqual(["Work laptop asks to use this computer"]);
  });
});
