import { rmSync } from "node:fs";
import type { FmEvent } from "@shared/events";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { createAppTools } from "./pi/appTools";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

// This file is not about the utility-QoS clamp, so what the product spawns
// runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** The doors that bring a closed card or a release note forward, driven through the whole core. */
describe("the doors that bring a card or a release note forward, driven through the core with no Electron in the process", () => {
  let userDataDir: string;
  let core: Core;

  beforeAll(async () => {
    userDataDir = scratchDir("infinitary-core-");
    // The same isolation e2e uses: no pi.dev catalog fetch, quota off files.
    process.env.PI_OFFLINE = "1";
    quotaFixture("infinitary-core-quota-", [
      {
        provider: "codex",
        label: "Codex",
        status: "ok",
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 62 }],
      },
    ]);
    core = await startCore(fakeHost(userDataDir).host);
  }, 60_000);

  afterAll(async () => {
    // Keep userData until the core has shut down and its background writes
    // have landed: removing it under a late write fails with ENOTEMPTY.
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  });

  it("brings a closed card forward through the one show-card door for the captain and Firstmate alike", async () => {
    const events: FmEvent[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      if (channel === "inf:event") events.push(payload as FmEvent);
    });
    let wake: "captain" | "scheduled" | "other" = "captain";
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake }),
    });
    const change = tools.find((t) => t.name === "app_change");
    const state = tools.find((t) => t.name === "app_state");
    if (!change || !state) throw new Error("Missing app tools");
    const ask = (value: unknown) =>
      change.run({ action: "show-card", value, evidence: "captain asked for the earlier plan" });
    const shown = () => events.filter((e) => e.type === "past_card_shown");
    const operations = () => core.services.tasks.list().filter((t) => t.kind === "operation");
    const supervisor = core.services.supervisor;
    try {
      supervisor.cards.hostCards.addSystemNoteCard("card-show-open", "Still open", "On the stage.");
      supervisor.cards.hostCards.addSystemNoteCard(
        "card-show-past",
        "An earlier plan",
        "What it said.",
      );
      supervisor.pressNote("card-show-past");
      const stack = async () => (await core.dispatch("inf:cards:list", [])).map((c) => c.id);
      const stackBefore = await stack();
      const pastBefore = await core.dispatch("inf:cards:past", ["card-show-past"]);
      const operationsBefore = operations().length;
      // Firstmate discovers the door and how to find the id from the catalog.
      const line = JSON.parse((await state.run({ area: "general" })).text).find(
        (l: { action: string }) => l.action === "show-card",
      );
      expect(line).toMatchObject({
        captainAllowed: true,
        firstmateAllowed: true,
        allowedNow: true,
      });
      expect(line.line).toContain("resolution.card.id");
      // Firstmate's pointing: the stage is told, one line is written, no card is made.
      expect(JSON.parse((await ask({ cardId: "card-show-past" })).text).action).toBe("show-card");
      expect(shown()).toEqual([{ type: "past_card_shown", cardId: "card-show-past" }]);
      expect(operations()).toHaveLength(operationsBefore + 1);
      expect(events.filter((e) => e.type === "personalized").map((e) => [e.text, e.actor])).toEqual(
        [['showed the earlier card "An earlier plan"', "firstmate"]],
      );
      expect(await stack()).toEqual(stackBefore);
      // The captain's own gesture takes the same door and writes no line.
      const past = await core.dispatch("inf:cards:show-past", ["card-show-past"]);
      expect(past.id).toBe("card-show-past");
      expect(shown()).toHaveLength(2);
      expect(operations()).toHaveLength(operationsBefore + 1);
      expect(await core.dispatch("inf:cards:past", ["card-show-past"])).toEqual(pastBefore);
      // INF-476: the asked door now restores an open minimized card, without resolving it.
      await core.dispatch("inf:cards:minimize", ["card-show-open", true]);
      expect(
        (await core.dispatch("inf:cards:list", [])).find((card) => card.id === "card-show-open")
          ?.minimized,
      ).toBe(true);
      expect(JSON.parse((await ask({ cardId: "card-show-open" })).text).action).toBe("show-card");
      expect(
        (await core.dispatch("inf:cards:list", [])).find((card) => card.id === "card-show-open"),
      ).toMatchObject({ status: "ready" });
      expect(events).toContainEqual({ type: "open_card_shown", cardId: "card-show-open" });
      // Unknown cards still refuse; the compatible old door still refuses an open card.
      expect((await ask({ cardId: "no-such-card" })).text).toContain("No card");
      await expect(core.dispatch("inf:cards:show-past", ["card-show-open"])).rejects.toThrow(
        /No closed card/,
      );
      expect(shown()).toHaveLength(2);
      // INF-751: his request, relayed in a crewmate's report, takes the same door.
      wake = "other";
      expect(JSON.parse((await ask({ cardId: "card-show-past" })).text).action).toBe("show-card");
      expect(shown()).toHaveLength(3);
      await expect(
        core.dispatch("inf:cards:show-past", ["card-show-past"], {
          kind: "firstmate",
          wake: "captain",
          action: "theme",
          evidence: "asked",
        }),
      ).rejects.toThrow(/outside its action catalog|named/);
    } finally {
      detach();
      supervisor.pressNote("card-show-open");
    }
  });

  it("brings a release note forward through the one What's new door for the captain and Firstmate alike", async () => {
    const events: FmEvent[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      if (channel === "inf:event") events.push(payload as FmEvent);
    });
    let wake: "captain" | "other" = "captain";
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake }),
    });
    const change = tools.find((t) => t.name === "app_change");
    const state = tools.find((t) => t.name === "app_state");
    if (!change || !state) throw new Error("Missing app tools");
    const ask = (value: unknown) =>
      change.run({ action: "show-whats-new", value, evidence: "captain asked what is new" });
    const shown = () =>
      events.filter((e) => e.type === "past_card_shown" || e.type === "open_card_shown");
    const operations = () => core.services.tasks.list().filter((t) => t.kind === "operation");
    const { settings, supervisor } = core.services;
    const saved = settings.getReleaseTracking();
    const delivery = (cardId: string, entryIds: string[], deliveredAt: number) => ({
      boundary: { version: null, source: null },
      entryIds,
      coverage: "complete" as const,
      cardId,
      deliveredAt,
    });
    try {
      settings.setReleaseTracking({ ...saved, deliveries: {} });
      expect((await core.dispatch("inf:release-notes:list", [])).notes).toEqual([]);
      await expect(core.dispatch("inf:release-notes:show", [null])).rejects.toThrow(
        "No release notes yet.",
      );
      expect((await ask({})).text).toContain("No release notes yet.");
      expect(shown()).toEqual([]);

      // An earlier note that listed changes, closed; a newer one that said
      // nothing was new, still open.
      supervisor.cards.hostCards.addSystemNoteCard(
        "card-note-listed",
        "What’s new in stable 0.0.2",
        "Changes.",
      );
      supervisor.pressNote("card-note-listed");
      supervisor.cards.hostCards.addSystemNoteCard(
        "card-note-quiet",
        "Your alpha is now stable",
        "Nothing new.",
      );
      settings.setReleaseTracking({
        ...saved,
        deliveries: {
          "0.0.2": delivery("card-note-listed", ["a"], 1),
          "0.0.3": delivery("card-note-quiet", [], 2),
        },
      });
      const stack = async () => (await core.dispatch("inf:cards:list", [])).map((c) => c.id);
      const stackBefore = await stack();
      const operationsBefore = operations().length;

      // The captain's door: the newest note that listed changes comes back
      // read-only, past the newer one that said nothing was new; no line.
      expect(await core.dispatch("inf:release-notes:show", [null])).toMatchObject({
        version: "0.0.2",
        cardId: "card-note-listed",
        open: false,
      });
      expect(shown()).toEqual([{ type: "past_card_shown", cardId: "card-note-listed" }]);
      expect(await core.dispatch("inf:release-notes:show", ["0.0.3"])).toMatchObject({
        open: true,
      });
      expect(shown().at(-1)).toEqual({ type: "open_card_shown", cardId: "card-note-quiet" });
      expect(operations()).toHaveLength(operationsBefore);

      // Firstmate finds the versions in the catalog and takes the same door,
      // with one line and no card.
      const line = JSON.parse((await state.run({ area: "general" })).text).find(
        (l: { action: string }) => l.action === "show-whats-new",
      );
      expect(line).toMatchObject({
        firstmateAllowed: true,
        allowedNow: true,
        current: {
          notes: [
            { version: "0.0.3", listed: false },
            { version: "0.0.2", listed: true },
          ],
        },
      });
      expect(JSON.parse((await ask({})).text).action).toBe("show-whats-new");
      expect(shown().at(-1)).toEqual({ type: "past_card_shown", cardId: "card-note-listed" });
      expect(operations()).toHaveLength(operationsBefore + 1);
      expect(events.filter((e) => e.type === "personalized").map((e) => [e.text, e.actor])).toEqual(
        [["showed the release note for 0.0.2", "firstmate"]],
      );
      expect(await stack()).toEqual(stackBefore);
      expect((await ask({ version: "0.0.9" })).text).toContain("No release note for 0.0.9");
      expect(shown()).toHaveLength(3);
      // INF-751: his request, relayed in a crewmate's report, takes the same door.
      wake = "other";
      expect(JSON.parse((await ask({})).text).action).toBe("show-whats-new");
      expect(shown()).toHaveLength(4);
    } finally {
      detach();
      settings.setReleaseTracking(saved);
      supervisor.pressNote("card-note-quiet");
    }
  });
});
