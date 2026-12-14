import { ACTION_NAMES, ACTIONS, type ActionName } from "@shared/actions";
import { describe, expect, it } from "vitest";
import { actionValue } from "../pi/appTools";

/**
 * The lines whose trail has a branch of its own in `createCatalogDispatch`
 * (catalogDispatch.ts), ahead of its generic tail. A line named here that
 * leaves the catalog fails the first test below.
 */
const OWN_BRANCH: readonly ActionName[] = [
  "ambient-music",
  "crew-reasoning",
  "crew-slots",
  "crew-slots-reset",
  "crew-speed",
  "device-remove",
  "direction",
  "firstmate-account",
  "forge-sign-out",
  "integration-add",
  "integration-add-mcp",
  "panel",
  "panel-collapse",
  "private-site-allow",
  "project-batch-answer",
  "project-file-apply",
  "project-move",
  "project-name",
  "project-remove",
  "project-runs-on",
  "project-settings",
  "project-setup",
  "refresh-usage",
  "runbook",
  "runbook-copy",
  "show-card",
  "show-settings",
  "show-task",
  "show-whats-new",
];

/** The catalog lines whose Activity line the generic tail words from `readValue`'s value. */
function genericTail(): ActionName[] {
  return ACTION_NAMES.filter((name) => {
    const line = ACTIONS[name];
    return (
      line.change !== undefined &&
      line.change !== null &&
      !line.trailOf &&
      !line.alwaysTrail &&
      line.area !== "automation" &&
      !name.startsWith("account-") &&
      !OWN_BRANCH.includes(name)
    );
  });
}

/**
 * Any value of any shape: every key holds another, it can be called and
 * iterated, and it reads as text. A line's `readValue` run on it gives the
 * keys the generic tail hands `done`, whatever the setting's state.
 */
function anyCurrent(): unknown {
  const target = () => undefined;
  return new Proxy(target, {
    get: (_target, key) => {
      if (key === Symbol.toPrimitive) return () => "x";
      if (key === Symbol.iterator) return function* () {};
      return anyCurrent();
    },
    apply: () => anyCurrent(),
    has: () => true,
  });
}

/** The keys `done` reads that the value it was given does not hold. */
function missingReads(name: ActionName): string[] {
  const value = actionValue(name, anyCurrent());
  const missing = new Set<string>();
  const watched = new Proxy(value, {
    get: (target, key, receiver) => {
      if (typeof key === "string" && !(key in target)) missing.add(key);
      return Reflect.get(target, key, receiver);
    },
  });
  try {
    ACTIONS[name].done(watched);
  } catch {
    // A done that parses what a key holds refuses the stand-in's shape after reading the key.
  }
  return [...missing];
}

// #1325: integration-action-rule had no trailOf, so the generic tail handed its done the
// whole integrations list and Activity read "Changed approval for undefined's undefined".
describe("the catalog trail's generic tail", () => {
  it("names only lines that have a branch of their own", () => {
    expect(OWN_BRANCH.filter((name) => !ACTION_NAMES.includes(name))).toEqual([]);
  });

  it("words every line it writes from keys its value holds", () => {
    const lines = genericTail();
    expect(lines.length).toBeGreaterThan(0);
    expect(
      lines.flatMap((name) => {
        const missing = missingReads(name);
        return missing.length ? [`${name}: ${missing.join(", ")}`] : [];
      }),
    ).toEqual([]);
  });
});
