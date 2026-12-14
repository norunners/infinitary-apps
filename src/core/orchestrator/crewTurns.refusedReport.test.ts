/**
 * A provider's refusal that reaches the app only as a crewmate's report
 * (docs/inbox.md, "A refusal in a crewmate's report"; the captain's pick
 * "Start a task now to build it" on the session audit's finding 1). Each
 * case replays the Antigravity suspension's shape - a crewmate whose turn
 * ends normally with the provider's notice as its whole report - through a
 * real CrewSupervisor and reads the first mate's answer, the account hold,
 * the card and the move.
 */
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewmate, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, settle } from "../../../tests/helpers/idleLadderHarness";
import { crewRefusedArg, crewRefusedCardId } from "./refusedAccounts";

fakeCrewTimersEachTest();

/** Antigravity's words on the suspended account, as the crewmate handed them in. */
const NOTICE =
  "⚠ This service has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product.";

const gemini = { provider: ANTIGRAVITY_PROVIDER_ID, id: "gemini-4-neon" };
const claude = { provider: "anthropic-claude", id: "claude-opus-5-5" };

describe("a provider's refusal in a crewmate's report", () => {
  const { stopped } = idleLadderHarness();

  /**
   * The account's cut-offs as the vault keeps them: the hold records a
   * refused one and Resume clears it, so the card and the lanes read what
   * the hold left (`AccountVault.noteCutOff`, `tryAgain`).
   */
  async function onSuspendedAccount(
    options: { holdsAccounts?: boolean; anotherProvider?: boolean; seatOn?: string } = {},
  ) {
    const holds: [string, boolean][] = [];
    const cutOffs = new Map<string, { class: "refused"; since: number }>();
    const moved = fakeCrewmate({ model: claude });
    const refusals = {
      set: async (key: string, refused: boolean) => {
        holds.push([key, refused]);
        if (refused) cutOffs.set(key, { class: "refused", since: Date.now() });
        else cutOffs.delete(key);
      },
      label: (key: string) => (key === "acct_agy" ? "Work Google account" : undefined),
      seat: (key: string) => key === options.seatOn,
    };
    const harness = await stopped(
      {
        routedModel: gemini,
        crewmates: [moved],
        accounts: {
          selectForSpawn: (_taskId, provider) =>
            provider === claude.provider ? "acct_claude" : "acct_agy",
          reselectForResume: () => ({ changed: false }),
          labelOf: () => undefined,
        },
        movePick: (_shape, pick) =>
          options.anotherProvider !== false && pick.withoutProvider === gemini.provider
            ? claude
            : undefined,
        modelName: (model) => (model.id === claude.id ? "Claude Opus 5.5" : "Gemini 4 Neon"),
        serveability: {
          cutOff: (accountId) => cutOffs.get(accountId),
          providerName: (accountId) => (accountId === "acct_agy" ? "Antigravity" : "Claude"),
        },
        ...(options.holdsAccounts === false ? {} : { refusals }),
      },
      fakeCrewmate({ model: gemini }),
    );
    // The turn answered: no failure, no usage, the notice as its report.
    await endTurn(harness.crewmate, harness.taskId, NOTICE);
    const card = () =>
      harness.supervisor.cards.snapshot().find((each) => each.id === crewRefusedCardId("acct_agy"));
    return { ...harness, holds, moved, cutOffs, card };
  }

  it("is refused as before when the first mate gives no refusal", async () => {
    const { supervisor, taskId, holds, tasks } = await onSuspendedAccount();
    const answer = await supervisor.turns.unstick(taskId, "move");
    expect(answer).toMatchObject({ ok: false });
    expect(answer.text).toContain("is not stuck at its provider, so nothing changed");
    expect(holds).toEqual([]);
    expect(tasks.get(taskId)?.model).toBe(`${ANTIGRAVITY_PROVIDER_ID}/gemini-4-neon`);
  });

  it("holds the account, quotes the provider on one card, and moves the task off it", async () => {
    const { supervisor, taskId, tasks, holds, card } = await onSuspendedAccount();
    const key = tasks.get(taskId)?.key ?? taskId;

    const answer = await supervisor.turns.unstick(taskId, "move", NOTICE);
    await settle();
    await settle();

    expect(answer.ok).toBe(true);
    expect(answer.text).toContain(
      "Held Antigravity account Work Google account for crew work until the captain resumes it",
    );
    expect(holds).toEqual([["acct_agy", true]]);
    const shown = card();
    expect(shown?.title).toBe("Antigravity refused crew work on Work Google account");
    expect(shown?.body).toContain(`<blockquote>${NOTICE}</blockquote>`);
    expect(shown?.body).toContain(
      `read ${key}'s report as Antigravity refusing this account, and moved the task to another provider`,
    );
    expect(shown?.actions?.find((action) => action.id === "resume")?.effect).toEqual({
      kind: "host",
      op: "try-again",
      arg: crewRefusedArg("acct_agy"),
    });
    expect(tasks.get(taskId)?.model).toBe("anthropic-claude/claude-opus-5-5");
  });

  it("ends the hold where the account lives on the card's Resume", async () => {
    const { supervisor, taskId, holds } = await onSuspendedAccount();
    await supervisor.turns.unstick(taskId, "move", NOTICE);
    await settle();

    supervisor.hostOps.runHostOp({
      kind: "host",
      op: "try-again",
      arg: crewRefusedArg("acct_agy"),
    });
    await settle();

    expect(holds).toEqual([
      ["acct_agy", true],
      ["acct_agy", false],
    ]);
  });

  it("refuses a refusal given with restart, which would stay on the refusing account", async () => {
    const { supervisor, taskId, holds } = await onSuspendedAccount();
    const answer = await supervisor.turns.unstick(taskId, "restart", NOTICE);
    expect(answer).toMatchObject({ ok: false });
    expect(answer.text).toContain("goes with unstick move");
    expect(holds).toEqual([]);
  });

  it("keeps the hold and says the task stayed when no other provider can take it", async () => {
    const { supervisor, taskId, tasks, holds, card } = await onSuspendedAccount({
      anotherProvider: false,
    });
    const key = tasks.get(taskId)?.key ?? taskId;

    const answer = await supervisor.turns.unstick(taskId, "move", NOTICE);
    await settle();

    // The hold took effect, so the call answers as done, naming the refused move.
    expect(answer.ok).toBe(true);
    expect(answer.text).toContain("Held Antigravity account Work Google account");
    expect(holds).toEqual([["acct_agy", true]]);
    expect(card()?.body).toContain(
      `read ${key}'s report as Antigravity refusing this account. The task could not move to another provider yet.`,
    );
    expect(card()?.body).not.toContain("and moved the task");
    expect(tasks.get(taskId)?.model).toBe(`${ANTIGRAVITY_PROVIDER_ID}/gemini-4-neon`);
  });

  it("still moves the task, holding nothing, when no account can be held for it", async () => {
    const { supervisor, taskId, tasks, holds, card } = await onSuspendedAccount({
      holdsAccounts: false,
    });

    const answer = await supervisor.turns.unstick(taskId, "move", NOTICE);
    await settle();

    expect(answer.ok).toBe(true);
    expect(answer.text).toContain("names no account it runs on, so nothing was held.");
    expect(answer.text).not.toContain("without refusal");
    expect(holds).toEqual([]);
    expect(card()).toBeUndefined();
    expect(tasks.get(taskId)?.model).toBe("anthropic-claude/claude-opus-5-5");
  });

  it("takes its card down once the refusal ends another way, and keeps it while the refusal stands", async () => {
    const { supervisor, taskId, cutOffs, card } = await onSuspendedAccount();
    await supervisor.turns.unstick(taskId, "move", NOTICE);
    await settle();

    supervisor.reconcileCutOffs();
    expect(card()).toBeDefined();

    // As the seat's own try-again, a new sign-in or removing the account clears it.
    cutOffs.delete("acct_agy");
    supervisor.reconcileCutOffs();
    expect(card()).toBeUndefined();
  });

  // The captain's pick on the review's hold-scope question: "Hold it, but
  // never the account your first mate runs on".
  it("never holds the account the first mate runs on, and still moves the task", async () => {
    const { supervisor, taskId, tasks, holds, card } = await onSuspendedAccount({
      seatOn: "acct_agy",
    });

    const answer = await supervisor.turns.unstick(taskId, "move", NOTICE);
    await settle();

    expect(answer.ok).toBe(true);
    expect(answer.text).toContain("account is the one you run on, so it was not held");
    expect(holds).toEqual([]);
    expect(card()).toBeUndefined();
    expect(tasks.get(taskId)?.model).toBe("anthropic-claude/claude-opus-5-5");
  });
});
