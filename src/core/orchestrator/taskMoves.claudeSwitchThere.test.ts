import * as m from "@shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { accountLimits } from "../placed/accountLimits";
import type { CrewMachines } from "../placed/crewMachines";
import type { SessionSpec } from "../session/session";
import { claudeSwitchCard } from "./hostCards";

fakeCrewTimersEachTest();

// Work on a computer that runs work whose Claude account ran out moves to
// another of that computer's own Claude accounts, on the same model,
// carrying the conversation: on the captain's click on the switch card, and
// by itself when the account actually runs out (INF-8296's approved plan,
// "First mate and crew", built on computers that run work at the
// captain's answer on the review of INF-8491).
async function idleOnTheMinisSpentAccount(
  proUseOn?: string[],
  resumeOn?: string,
  statesNoAccount = false,
) {
  const fable = { provider: CLAUDE_PROVIDER_ID, id: "claude-fable-5-1" };
  const crewmate = fakeCrewmate({ model: fable });
  const h = setup(crewmate, { routeResult: { choice: fable, bucket: "premium", rule: "R0" } });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Skill packs",
    intent: intentOf("build it on fable"),
  });
  await tick();
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();
  h.tasks.placement.setDevice(taskId, "mac-mini");
  const boot = fakeCrewmate({ model: fable });
  const opened: SessionSpec[] = [];
  const factory = {
    backend: "claude" as const,
    controlProfile: PI_CONTROL_PROFILE,
    open: async (spec: SessionSpec) => {
      opened.push(spec);
      return boot;
    },
  };
  const row = (id: string) => ({
    id,
    providerId: CLAUDE_PROVIDER_ID,
    kind: "subscription_oauth" as const,
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    claudeLogin: "own-folder" as const,
  });
  const machines = {
    computers: () => [],
    folders: () => ({ work: "/Users/kun/work/wt", sessions: "/Users/kun/work/sessions" }),
    factories: () => ({ claude: factory, pi: { ...factory, backend: "pi" as const } }),
    ready: () => true,
    nameOf: () => "Kun's Mac mini",
    placeOf: () => ({ where: "on Kun's Mac mini", name: "Kun's Mac mini" }),
    served: async () => ({ accounts: new Map([[CLAUDE_PROVIDER_ID, "max"]]) }),
    signInsOf: async () => ({
      providers: [],
      quota: null,
      accounts: [
        {
          ...row("max"),
          cutOff: { class: "no_headroom", since: Date.now(), resetsAt: Date.now() + 3_600_000 },
        },
        { ...row("pro"), ...(proUseOn ? { useOn: proUseOn } : {}) },
      ],
      served: [
        { accountId: "max", models: [fable] },
        { accountId: "pro", models: [fable] },
      ],
    }),
    servingAccount: () => undefined,
    // The conversation last ran on the spent account there; an older computer's state names none.
    accountOf: () => (statesNoAccount ? undefined : "max@mac-mini"),
    cutOffOf: () => undefined,
    knows: () => false,
  } as unknown as CrewMachines;
  const fresh = reboot(
    h,
    vi.fn(async () => boot),
    {
      ...(h.router ? { router: h.router as unknown as import("../routing/router").Router } : {}),
      machines,
      ...(proUseOn ? { accounts: limitedAccounts(proUseOn, resumeOn) } : {}),
    },
  );
  return { h, fresh, taskId, opened, fable, boot };
}

// The real Use on reader over the computer's own accounts as it said them,
// with the task in the project "skill-packs".
function limitedAccounts(proUseOn: string[], resumeOn?: string) {
  const limits = accountLimits({
    home: () => [],
    there: () => [
      { id: "max", providerId: CLAUDE_PROVIDER_ID, enabled: true },
      { id: "pro", providerId: CLAUDE_PROVIDER_ID, enabled: true, useOn: proUseOn },
    ],
  });
  return {
    selectForSpawn: () => undefined,
    reselectForResume: () =>
      resumeOn ? { accountId: resumeOn, changed: true } : { changed: false },
    labelOf: () => undefined,
    allowsTask: (accountId: string) => limits.allows(accountId, "skill-packs"),
  };
}

describe("the Claude switch card's Move for work on a computer that runs work", () => {
  it("reopens an idle task there on the computer's other account, and keeps no account of this Mac's on it", async () => {
    const { h, fresh, taskId, opened, fable } = await idleOnTheMinisSpentAccount();
    fresh.cards.hostCards.raiseHostCard(
      claudeSwitchCard({
        from: { id: "max@mac-mini", label: "max@example.com" },
        to: { id: "pro@mac-mini", label: "pro@example.com" },
        tasks: [{ id: taskId, title: "Skill packs" }],
        where: "on Kun's Mac mini",
      }),
    );
    await tick();
    fresh.cardActions.act("card-claude-switch-max@mac-mini", "move");
    await vi.waitFor(() =>
      expect(opened.at(-1)?.binding).toMatchObject({ backend: "claude", accountId: "pro" }),
    );
    expect(opened.at(-1)).toMatchObject({ machine: "mac-mini", model: fable });
    expect(h.tasks.get(taskId)).toMatchObject({ status: "active", accountId: null });
    expect(h.tasks.timeline(taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "captain",
      m.crewmateClaudeSwitched({ account: "pro@example.com" }),
    ]);
    await fresh.disposeAll();
  });

  // The captain's ask (docs/subscriptions-tab.md, "Use on"): no click puts a
  // task on an account whose Use on leaves its project out, on a computer
  // that runs work as on this Mac.
  it("leaves the task on its account there when the other account's Use on leaves its project out", async () => {
    const { h, fresh, taskId, opened } = await idleOnTheMinisSpentAccount(["acme-api"]);
    const openedBefore = opened.length;
    fresh.cards.hostCards.raiseHostCard(
      claudeSwitchCard({
        from: { id: "max@mac-mini", label: "max@example.com" },
        to: { id: "pro@mac-mini", label: "pro@example.com" },
        tasks: [{ id: taskId, title: "Skill packs" }],
        where: "on Kun's Mac mini",
      }),
    );
    await tick();
    fresh.cardActions.act("card-claude-switch-max@mac-mini", "move");
    await tick();
    expect(h.tasks.timeline(taskId).map((event) => event.text)).not.toContain(
      m.crewmateClaudeSwitched({ account: "pro@example.com" }),
    );
    expect(opened.slice(openedBefore).map((spec) => spec.binding)).not.toContainEqual(
      expect.objectContaining({ accountId: "pro" }),
    );
    await expect(fresh.moves.switchAccount(taskId, "pro@mac-mini")).resolves.toMatchObject({
      ok: false,
      said: { m: "crewmateSwitchNotForProject" },
    });
    await fresh.disposeAll();
  });
});

describe("the move by itself of work on a spent Claude account on a computer that runs work", () => {
  it("reopens the conversation on the computer's other account and names the run-out on the task's timeline", async () => {
    const { h, fresh, taskId, opened, fable } = await idleOnTheMinisSpentAccount();
    const moved = await fresh.moves.switchAccount(taskId, "pro@mac-mini", {
      fromLabel: "max@example.com",
    });
    expect(moved.ok).toBe(true);
    expect(opened.at(-1)?.binding).toMatchObject({ backend: "claude", accountId: "pro" });
    expect(opened.at(-1)).toMatchObject({ machine: "mac-mini", model: fable });
    expect(h.tasks.get(taskId)).toMatchObject({ status: "active", accountId: null });
    expect(h.tasks.timeline(taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "host",
      m.crewmateClaudeRanOutMoved({ from: "max@example.com", account: "pro@example.com" }),
    ]);
    await fresh.disposeAll();
  });
});

// INF-11370's review: an account a computer that runs work binds is named
// there by its own id, which names none of this Mac's, so a resume there is
// held only where that computer binds it (`accountLeftOut`, `bindHere`).
describe("a resume on a computer that runs work, read by the real Use on reader", () => {
  it("opens on that computer's account whose Use on allows the task's project", async () => {
    const { fresh, taskId, opened } = await idleOnTheMinisSpentAccount(["skill-packs"], "pro");
    await fresh.sessions.resumeTask(taskId);
    expect(opened.at(-1)).toMatchObject({
      machine: "mac-mini",
      binding: { backend: "claude", accountId: "pro" },
    });
    await fresh.disposeAll();
  });

  // A computer whose state names no account (an older one, `PlacedState.accountId`)
  // leaves the task's own id there as what each turn reads.
  it("takes the steer that follows on a computer whose state names no account, never letting the conversation go", async () => {
    const { fresh, taskId, opened, boot } = await idleOnTheMinisSpentAccount(
      ["skill-packs"],
      "pro",
      true,
    );
    await fresh.sessions.resumeTask(taskId);
    const openedAfterResume = opened.length;
    await fresh.steer.steerCrewmate(taskId, "carry on");
    await vi.waitFor(() => expect(boot.promptCalls.length).toBeGreaterThan(0));
    expect(opened.length).toBe(openedAfterResume);
    await fresh.disposeAll();
  });
});
