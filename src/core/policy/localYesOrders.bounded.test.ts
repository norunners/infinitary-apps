import { FILE_ORDER_CHANNELS } from "@shared/files";
import { LEFT_BEHIND_ORDER } from "@shared/leftoverPrograms";
import { LOAD_ORDER } from "@shared/load";
import { LOCAL_NOT_NOW_MS, LOCAL_YES_MS, type LocalYesVersions } from "@shared/localYes";
import { WORK_ORDER_CHANNELS } from "@shared/work";
import {
  WORK_DOWNLOAD_ORDER,
  WORK_PACKAGE_ORDER,
  WORK_PROGRESS_ORDER,
  WORK_RESTART_ORDER,
  WORK_SOURCE_ORDER,
  WORK_UPDATE_ORDER,
} from "@shared/workUpdate";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createLocalYes, type LocalYes, localYesRefusalOf } from "./localYes";
import { gateHomeOrder } from "./localYesOrders";

/**
 * The rule (INF-10846's approved plan; docs/managed-policy.md, "A yes on
 * this computer"): on a computer whose own policy sets
 * `requireLocalApproval`, no order from its home that opens a crew
 * conversation or gives one words, reaches a file, or replaces Infinitary
 * there runs until the person at that computer said yes to that home; an
 * update runs only on a yes to that very update, naming its two versions,
 * and that yes is spent by it; while the policy does not ask, and for every
 * other order, nothing waits.
 *
 * A bounded check on the real gate (`gateHomeOrder` over `LocalYes`): every
 * order a home sends a computer that runs work, against the policy on and
 * off and each state the yes can be in for the asking home: none, its own
 * yes, a yes for another device only, its yes run out, a Not now still
 * holding and one run out, a yes ended early, an update yes for these
 * versions and for another pair, and an update yes already spent. The
 * expected answer is worked out here from the rule's sentences: which orders
 * wait is typed below by name, never read from the gate's own list.
 */

/** The orders the rule names, typed from its words. */
const SESSION = ["inf:session:open", "inf:session:prompt", "inf:session:steer"];
const FILES = ["inf:files:list", "inf:files:snapshot", "inf:files:read"];
const UPDATES = [
  "fm:firstmate:update",
  "fm:firstmate:update-download",
  "inf:source:build",
  "inf:package:install",
];

/** Every order a home sends a computer that runs work. */
const EVERY_ORDER = [
  ...new Set([
    ...WORK_ORDER_CHANNELS,
    ...FILE_ORDER_CHANNELS,
    WORK_UPDATE_ORDER,
    WORK_RESTART_ORDER,
    WORK_DOWNLOAD_ORDER,
    WORK_PROGRESS_ORDER,
    WORK_SOURCE_ORDER,
    WORK_PACKAGE_ORDER,
    LOAD_ORDER,
    LEFT_BEHIND_ORDER,
    "inf:app:healthcheck",
  ]),
];

const HOME = { deviceId: "home-key", name: "Office Mac" };
const OTHER = { deviceId: "other-key", device: "iPad" };
const VERSIONS: LocalYesVersions = { from: "0.8.18", to: "0.8.19" };
const OTHER_VERSIONS: LocalYesVersions = { from: "0.8.18", to: "0.9.0" };

type YesState =
  | "none"
  | "yes"
  | "other-device-yes"
  | "yes-run-out"
  | "not-now"
  | "not-now-run-out"
  | "yes-ended"
  | "update-yes"
  | "update-yes-other-versions"
  | "update-yes-spent";
const STATES: YesState[] = [
  "none",
  "yes",
  "other-device-yes",
  "yes-run-out",
  "not-now",
  "not-now-run-out",
  "yes-ended",
  "update-yes",
  "update-yes-other-versions",
  "update-yes-spent",
];

/** Brings a fresh computer's yes to a state through the person's own answers. */
function reach(state: YesState, required: boolean): LocalYes {
  let now = Date.UTC(2026, 11, 10, 9);
  let asking = true;
  const yes = createLocalYes({
    folder: scratchDir("infinitary-local-yes-bounded-"),
    required: () => asking,
    computer: () => "Build Mac",
    now: () => now,
  });
  const ask = (versions?: LocalYesVersions) =>
    yes.gate({
      deviceId: HOME.deviceId,
      device: HOME.name,
      kind: versions ? "update" : "session",
      ...(versions ? { versions } : {}),
    });
  switch (state) {
    case "none":
      break;
    case "yes":
      ask();
      yes.answer({ device: HOME.name }, "allow");
      break;
    case "other-device-yes":
      yes.gate({ ...OTHER, kind: "control" });
      yes.answer({ device: OTHER.device }, "allow");
      break;
    case "yes-run-out":
      ask();
      yes.answer({ device: HOME.name }, "allow");
      now += LOCAL_YES_MS;
      break;
    case "not-now":
      ask();
      yes.answer({ device: HOME.name }, "not-now");
      break;
    case "not-now-run-out":
      ask();
      yes.answer({ device: HOME.name }, "not-now");
      now += LOCAL_NOT_NOW_MS;
      break;
    case "yes-ended":
      ask();
      yes.answer({ device: HOME.name }, "allow");
      yes.end(HOME.name);
      break;
    case "update-yes":
      ask(VERSIONS);
      yes.answer({ device: HOME.name }, "allow");
      break;
    case "update-yes-other-versions":
      ask(OTHER_VERSIONS);
      yes.answer({ device: HOME.name }, "allow");
      break;
    case "update-yes-spent":
      ask(VERSIONS);
      yes.answer({ device: HOME.name }, "allow");
      ask(VERSIONS);
      break;
  }
  asking = required;
  yes.policyChanged();
  return yes;
}

/** What the rule says of one order in one state. */
function expected(channel: string, state: YesState, required: boolean): boolean {
  if (!required) return true;
  if (UPDATES.includes(channel)) return state === "update-yes";
  if (SESSION.includes(channel) || FILES.includes(channel)) return state === "yes";
  return true;
}

function runs(yes: LocalYes, channel: string): boolean {
  try {
    gateHomeOrder(yes, channel, { ...HOME, versions: VERSIONS });
    return true;
  } catch (caught) {
    if (!localYesRefusalOf(caught)) throw caught;
    return false;
  } finally {
    // A yes left standing keeps its end timer, which writes its folder again after the file's cleanup.
    yes.stop();
  }
}

describe("no order that drives a computer runs there without its person's yes", () => {
  it("holds for every order, policy and state of the yes", () => {
    const wrong: string[] = [];
    let cases = 0;
    for (const required of [true, false])
      for (const state of STATES)
        for (const channel of EVERY_ORDER) {
          cases += 1;
          const ran = runs(reach(state, required), channel);
          const should = expected(channel, state, required);
          if (ran !== should)
            wrong.push(`${channel} ${state} policy ${required ? "on" : "off"}: ran ${ran}`);
        }
    expect(wrong).toEqual([]);
    expect(cases).toBe(2 * STATES.length * EVERY_ORDER.length);
  });

  it("knows every file order a home can send", () => {
    // A new file order is a new kind of reach into this computer: the rule above names it, or says why it runs.
    expect([...FILE_ORDER_CHANNELS].sort()).toEqual([...FILES, "inf:files:release"].sort());
  });
});
