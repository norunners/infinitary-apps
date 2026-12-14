import { X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { HOME_ADDED_ADDRESSES } from "@core/connection/cardCompatibility";
import { HomeKeyMismatchError } from "@core/devices/dial";
import type { HomeLinkOptions, HomeLinkState } from "@core/devices/homeLink";
import { createKeyIdentity } from "@core/devices/identity";
import { JoinedHome } from "@core/devices/joinedHome";
import { DevicePairing } from "@core/devices/pairing";
import { reachAnother } from "@core/devices/reachAnother";
import type { UpdateChecker } from "@core/update/updateChecker";
import { parsePairingLink } from "@shared/devices";
import { afterAll, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ViewBackend } from "./viewBackend";

/**
 * The rule from outside request #386 (INF-10489's approved plan, part
 * reach-another-address), checked on every short history: a window keeps,
 * and a home offers, an address a person typed only after a dial answered
 * there with the home's key.
 *
 * Each history runs the real `reachAnother` (Try it's pinned dial and keep),
 * the real `ViewBackend` (which gives the home the address) and the real
 * `DevicePairing` (which keeps and offers it), against a link that stands in
 * for the dial: it connects at an address only where that address answers
 * with the home's key in the history's world.
 */

const HOME_KEY = "home-pin";
const OLD = "192.168.1.20:47623";
const TYPED = ["10.0.0.5", "10.0.0.6:5000"] as const;
const DIALED = ["10.0.0.5:47623", "10.0.0.6:5000"] as const;
type Answer = "home" | "other" | "none";
type Step = { try: 0 | 1 } | { connect: string } | { drop: true };

const STEPS: Step[] = [
  { try: 0 },
  { try: 1 },
  { connect: OLD },
  { connect: DIALED[0] },
  { connect: DIALED[1] },
  { drop: true },
];
const ANSWERS: Answer[] = ["home", "other", "none"];
/** Histories of up to this many steps. */
const BOUND = 3;

function* histories(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of histories(length - 1)) for (const step of STEPS) yield [...shorter, step];
}

const unused = () => {
  throw new Error("not used by this check");
};
const updates: UpdateChecker = {
  getStatus: unused,
  checkNow: unused,
  setChannel: unused,
  openReleasePage: unused,
  install: unused,
  later: unused,
};

const devicesDir = join(scratchDir("reach-another-home-"), "devices");
const pairing = new DevicePairing({
  dir: devicesDir,
  onProblem: () => {},
  interfaces: () => ({}),
  ownUid: 501,
});
afterAll(() => pairing.dispose());
const windowKey = createKeyIdentity("Firstmate device");
const claimed = pairing.claim(
  {
    code: parsePairingLink(pairing.invite({ kind: "view" }).link).code,
    kind: "view",
    name: "MacBook Air",
  },
  {
    headers: {},
    socket: {
      remoteAddress: "192.168.1.30",
      getPeerX509Certificate: () => new X509Certificate(windowKey.cert),
    },
  } as unknown as IncomingMessage,
);
if (!claimed.ok) throw new Error(claimed.reason);
const windowId = claimed.grant.deviceId;

/** Runs one history in one world; returns what broke the rule, or null. */
async function run(
  world: Record<string, Answer>,
  history: Step[],
  offers = false,
): Promise<string | null> {
  const answer = (at: string): Answer => world[at] ?? "none";
  let link: HomeLinkOptions | undefined;
  let open = false;
  let reachedAt = OLD;
  const state: HomeLinkState = {
    contact: "lost",
    access: "full",
    homeVersion: null,
    homeChanges: [HOME_ADDED_ADDRESSES],
    name: null,
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("reach-another-window-")),
    record: {
      version: 1,
      grant: { at: OLD, homeKey: HOME_KEY, deviceId: windowId, kind: "view", key: "k", cert: "c" },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates,
    link: (options) => {
      link = options;
      return {
        start: () => {},
        state: () => ({ ...state, contact: open ? "in-reach" : "lost" }),
        // The dispatcher's rule: a view's add names the view that asked.
        invoke: (async (channel: string, args: [string]) => {
          if (channel === "inf:devices:added-address:add")
            return pairing.addAddress(args[0], windowId);
          return null;
        }) as never,
        leave: async () => true,
        close: () => {},
        reachAt: () => {},
        reachedAddress: () => (open ? reachedAt : null),
      };
    },
  });
  const probedHome = new Set<string>();
  const welcomedAt = new Set<string>();
  const kept: string[] = [];
  try {
    for (const step of history) {
      if ("try" in step) {
        // Shell.reachAt: the pinned probe, then the window's link dials there.
        const found = await reachAnother(
          TYPED[step.try],
          { at: OLD, also: [], homeKey: HOME_KEY },
          async (at) => {
            const there = answer(at);
            if (there === "other") throw new HomeKeyMismatchError();
            if (there === "none") throw new Error(`nothing answered at ${at}`);
            probedHome.add(at);
          },
          (routes) => kept.push(routes.at),
        );
        if (found.outcome === "reached" && found.at) view.reachAt(found.at);
      } else if ("connect" in step) {
        // A pinned dial connects only where the home's key answers.
        if (answer(step.connect) !== "home" || open) continue;
        open = true;
        reachedAt = step.connect;
        welcomedAt.add(step.connect);
        link?.onState?.({ ...state, contact: "in-reach" });
        link?.onCaughtUp?.("replay");
      } else {
        open = false;
        link?.onState?.({ ...state, contact: "lost" });
      }
      await new Promise((settle) => setImmediate(settle));
      for (const at of kept)
        if (!probedHome.has(at))
          return `the window kept ${at} with no answer there in the home's key`;
      for (const entry of pairing.addresses().added ?? [])
        if (!welcomedAt.has(entry.address))
          return `the home offers ${entry.address} with no welcomed connection there`;
    }
    if (offers && !pairing.addresses().added?.some((entry) => entry.address === DIALED[0]))
      return `the home does not offer ${DIALED[0]}, where the window reached it`;
    return null;
  } finally {
    view.dispose();
    for (const entry of pairing.addresses().added ?? []) pairing.removeAddedAddress(entry.address);
  }
}

it("keeps and offers a typed address only after a dial answered there with the home's key, in every history up to three steps", async () => {
  let cases = 0;
  let offered = 0;
  for (const first of ANSWERS)
    for (const second of ANSWERS) {
      const world: Record<string, Answer> = {
        [OLD]: "home",
        [DIALED[0]]: first,
        [DIALED[1]]: second,
      };
      for (let length = 1; length <= BOUND; length += 1)
        for (const history of histories(length)) {
          cases += 1;
          const broken = await run(world, history);
          expect(broken, `${JSON.stringify(world)} ${JSON.stringify(history)}`).toBeNull();
          if (
            history.some((step) => "try" in step) &&
            history.some((step) => "connect" in step && step.connect !== OLD)
          )
            offered += 1;
        }
    }
  // 3 * 3 worlds, 6 + 36 + 216 histories each.
  expect(cases).toBe(9 * (6 + 36 + 216));
  expect(offered).toBeGreaterThan(0);
}, 120_000);

it("offers the address once a history reaches the home there", async () => {
  // The rule's other side: the check above is not passing by keeping nothing.
  const world: Record<string, Answer> = { [OLD]: "home", [DIALED[0]]: "home" };
  expect(await run(world, [{ try: 0 }, { connect: DIALED[0] }], true)).toBeNull();
});
