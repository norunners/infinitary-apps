import { describe, expect, it } from "vitest";
import { abilityChange } from "./deviceAbilities";
import {
  type FirstMateRole,
  KEEP_BOTH,
  lastSwitch,
  leftBehind,
  type MoveLeave,
  moveCandidates,
  offersTakeOver,
  type RoleSwitches,
  runFixedFor,
  switchStep,
} from "./firstMateRoles";

/**
 * The captain's rule for part 3 of the switches plan (#341): "runs first
 * mate can only be active on one machine", and the computer that runs it
 * has Can run and Can control on, after any switch, move, take over or
 * return. A bounded check: every state three computers reach from the
 * start, by any number of clicks on any switch, moves, a takeover while
 * the runner is out of reach and its return, through the real rules.
 */

type Kind = "mac" | "work" | "view";
type Computer = {
  id: string;
  kind: Kind;
  phone: boolean;
  roles: RoleSwitches;
  /** Out of the others' reach: the runner gone quiet, or an old home not yet back. */
  away: boolean;
};
type World = Computer[];

const ROLES: readonly FirstMateRole[] = ["control", "work", "run", "runs"];

/**
 * The computer the first mate arrives on, as the window shows it: part 1
 * fixes Can control and Can take work on there (`fixedFor`), and Can run
 * reads "It holds your first mate's record". The check takes that as given;
 * it does not drive a real arrival.
 */
const RUNNER_ROLES: RoleSwitches = { control: true, work: true, run: true, runs: true };

function key(world: World): string {
  return JSON.stringify(world);
}

function deviceOf(computer: Computer) {
  return {
    id: computer.id,
    kind: computer.kind,
    system: computer.phone ? ("ios" as const) : ("macos" as const),
    onThisMac: false,
    ssh: undefined,
  };
}

function runner(world: World): Computer | undefined {
  return world.find((each) => each.roles.runs);
}

function move(world: World, from: string, to: string, leave: MoveLeave): World {
  return world.map((each) =>
    each.id === to
      ? // A computer that runs the first mate has its window, as the app there opens it.
        { ...each, kind: "mac", roles: { ...RUNNER_ROLES } }
      : each.id === from
        ? // The computer a move leaves joins the new home as a Mac (`addMovedHome`).
          { ...each, kind: "mac", roles: leftBehind(leave) }
        : each,
  );
}

/** Every world one action reaches: a click on any switch of any computer in reach, and the moves and takeovers a person can start. */
function next(
  world: World,
): { action: string; world: World; changed?: { id: string; role: FirstMateRole } }[] {
  const out: { action: string; world: World; changed?: { id: string; role: FirstMateRole } }[] = [];
  const home = runner(world);
  for (const computer of world) {
    if (computer.away) continue;
    for (const role of ROLES)
      for (const on of [true, false]) {
        const action = `${computer.id} ${role} ${on ? "on" : "off"}`;
        const step = switchStep({ id: computer.id, runs: computer.roles.runs }, role, on);
        if (step.kind === "none") continue;
        if (step.kind === "turn") {
          if (step.role === "run") {
            if (on && runFixedFor(deviceOf(computer)) !== undefined) continue;
            // Turning off the last one asks to remove the computer instead.
            if (!on && lastSwitch(computer.roles, "run")) continue;
          } else if (
            abilityChange(
              computer.kind,
              { control: computer.roles.control, work: computer.roles.work },
              step.role,
              on,
              computer.roles.run,
            ) !== null
          )
            continue;
          const turned = world.map((each) =>
            each.id === computer.id ? { ...each, roles: { ...each.roles, [step.role]: on } } : each,
          );
          out.push({ action, world: turned, changed: { id: computer.id, role: step.role } });
          continue;
        }
        if (!home || home.away) continue;
        const candidates = moveCandidates(
          world.filter((each) => !each.roles.runs && !each.away).map(deviceOf),
        );
        if (step.kind === "move") {
          if (!candidates.some((each) => each.id === step.to)) continue;
          out.push({ action, world: move(world, home.id, step.to, step.leave) });
          continue;
        }
        for (const candidate of candidates)
          out.push({
            action: `${action} -> ${candidate.id}`,
            world: move(world, home.id, candidate.id, step.leave),
          });
      }
  }
  if (home && !home.away)
    out.push({
      action: `${home.id} out of reach`,
      world: world.map((each) => (each.id === home.id ? { ...each, away: true } : each)),
    });
  if (home?.away) {
    for (const computer of world)
      if (!computer.away && offersTakeOver(computer.roles, false))
        out.push({
          action: `${computer.id} takes over`,
          // The old home is not told yet; the list the new home keeps names it as it was, not running.
          world: world.map((each) =>
            each.id === computer.id
              ? { ...each, kind: "mac", roles: { ...RUNNER_ROLES } }
              : each.id === home.id
                ? { ...each, roles: { ...each.roles, runs: false } }
                : each,
          ),
        });
    out.push({
      action: `${home.id} back in reach`,
      world: world.map((each) => (each.id === home.id ? { ...each, away: false } : each)),
    });
  }
  for (const computer of world)
    if (computer.away && !computer.roles.runs)
      out.push({
        action: `${computer.id} returns and steps down`,
        world: world.map((each) =>
          each.id === computer.id
            ? { ...each, kind: "mac", away: false, roles: leftBehind(KEEP_BOTH) }
            : each,
        ),
      });
  return out;
}

const KINDS: readonly { kind: Kind; phone: boolean }[] = [
  { kind: "mac", phone: false },
  { kind: "work", phone: false },
  { kind: "view", phone: false },
  { kind: "view", phone: true },
];

function starts(): World[] {
  const worlds: World[] = [];
  for (const a of KINDS)
    for (const b of KINDS)
      worlds.push([
        { id: "home", kind: "mac", phone: false, roles: { ...RUNNER_ROLES }, away: false },
        ...[a, b].map(
          (each, index): Computer => ({
            id: `c${index + 1}`,
            ...each,
            // Every way of adding a computer turns on each part it has, and keeps no copy yet.
            roles: {
              control: each.kind !== "work",
              work: each.kind !== "view",
              run: false,
              runs: false,
            },
            away: false,
          }),
        ),
      ]);
  return worlds;
}

function problem(world: World): string | null {
  const runners = world.filter((each) => each.roles.runs);
  if (runners.length !== 1) return `${runners.length} computers run the first mate`;
  const [one] = runners;
  if (!one?.roles.run) return `${one?.id} runs the first mate with Can run off`;
  if (!one.roles.control) return `${one.id} runs the first mate with Can control off`;
  // A listed computer keeps at least one of Can control, Can take work and Can run.
  const idle = world.find((each) => !each.roles.control && !each.roles.work && !each.roles.run);
  if (idle) return `${idle.id} is listed with nothing left to do`;
  return null;
}

describe("Runs your first mate is on for exactly one computer", () => {
  it("holds in every state three computers reach, with Can run and Can control on there", () => {
    const seen = new Map<string, string[]>();
    const queue: { world: World; path: string[] }[] = starts().map((world) => ({
      world,
      path: [],
    }));
    const reached = new Set<string>();
    while (queue.length > 0) {
      const { world, path } = queue.shift() as { world: World; path: string[] };
      const at = key(world);
      if (seen.has(at)) continue;
      seen.set(at, path);
      const broken = problem(world);
      if (broken) throw new Error(`${broken} after: ${path.join(", ") || "the start"}`);
      for (const step of next(world)) {
        reached.add(step.action.replace(/^\S+ /, "").replace(/ -> \S+$/, " -> another"));
        // No switch waits on another: a switch that turns in place turns alone.
        if (step.changed) {
          const before = world.find((each) => each.id === step.changed?.id);
          const after = step.world.find((each) => each.id === step.changed?.id);
          for (const role of ROLES)
            if (role !== step.changed.role && before?.roles[role] !== after?.roles[role])
              throw new Error(`${step.action} also turned ${role}`);
        }
        queue.push({ world: step.world, path: [...path, step.action] });
      }
    }
    // Every kind of event was reached at least once, so no part of the rule went unchecked.
    for (const event of [
      "runs on",
      "runs off -> another",
      "control off -> another",
      "run off -> another",
      "control off",
      "run on",
      "run off",
      "out of reach",
      "takes over",
      "returns and steps down",
      "back in reach",
    ])
      expect(reached).toContain(event);
  });

  it("leaves Can run and Can control on where Runs turned on elsewhere, and only the turned one off where the runner asked", () => {
    expect(switchStep({ id: "c1", runs: false }, "runs", true)).toEqual({
      kind: "move",
      to: "c1",
      leave: { control: true, run: true },
    });
    expect(leftBehind(KEEP_BOTH)).toEqual({ control: true, work: true, run: true, runs: false });
    expect(switchStep({ id: "home", runs: true }, "control", false)).toEqual({
      kind: "ask-where",
      leave: { control: false, run: true },
    });
    expect(switchStep({ id: "home", runs: true }, "run", false)).toEqual({
      kind: "ask-where",
      leave: { control: true, run: false },
    });
    expect(switchStep({ id: "home", runs: true }, "runs", false)).toEqual({
      kind: "ask-where",
      leave: { control: true, run: true },
    });
  });

  it("offers Take over on a computer that can run the first mate and cannot control it", () => {
    expect(offersTakeOver({ run: true, runs: false }, false)).toBe(true);
    expect(offersTakeOver({ run: true, runs: false }, true)).toBe(false);
    expect(offersTakeOver({ run: false, runs: false }, false)).toBe(false);
  });
});
