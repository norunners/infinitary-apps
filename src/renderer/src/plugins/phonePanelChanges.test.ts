import { TASK_LIFECYCLE_OPS } from "@shared/cardEffects";
import * as m from "@shared/i18n/messages.generated";
import { panelChangePlace } from "@shared/panelChangePlace";
import { PANEL_CHANGES } from "@shared/panelChanges";
import { describe, expect, it } from "vitest";
import {
  type PhonePagePanel,
  panelPageActions,
  phonePanelChanges,
} from "../../../../ios/Infinitary/CardRuntime/panelActions";

/**
 * Intent: part 2 of the approved plan for the Batches panel's controls on the
 * phone (the captain asked why the Batches panel on their phone shows no Start
 * or Pause buttons, and answered "Yes: start, stop, queue, drop and pin from a
 * panel, on your tap" for task moves): a panel's page on the phone declares
 * its granted setting change and its task moves, and sends either only while
 * the captain's own tap is in that page (the plan's rule 3).
 */

/** Every setting a panel may be granted that lives with the first mate: what native code may hand a page. */
const SHARED = Object.keys(PANEL_CHANGES).filter((action) => panelChangePlace(action) === "shared");

const panelOf = (overrides: Partial<PhonePagePanel>): PhonePagePanel => ({
  id: "batches-panel",
  source: "app",
  title: "Batches",
  reads: ["batches.list"],
  moves: false,
  server: false,
  ...overrides,
});

/** A page's changes, with every ask it sends to native code kept in order. */
function page(panel: PhonePagePanel, tapped: boolean) {
  const sent: { channel: string; args: unknown[] }[] = [];
  const act = phonePanelChanges(
    panel,
    async () => tapped,
    async (channel, args) => {
      sent.push({ channel, args });
      return { ok: true };
    },
  );
  return { act, sent };
}

describe("a panel's page on the phone", () => {
  it("declares settings.change only when handed a setting, and task moves only for a panel that moves tasks", () => {
    const bare = panelPageActions({ panel: panelOf({}) });
    expect(bare).not.toContain("settings.change");
    expect(bare).not.toContain("tasks.run");
    expect(panelPageActions({ panel: panelOf({ settings: [] }) })).not.toContain("settings.change");

    const batches = panelPageActions({
      panel: panelOf({ settings: ["project-batch-control", "project-batch-answer"] }),
    });
    expect(batches).toContain("settings.change");
    expect(batches).not.toContain("tasks.run");

    const mover = panelPageActions({ panel: panelOf({ source: "yours", moves: true }) });
    expect(mover).toEqual(expect.arrayContaining(["tasks.run", "tasks.pin"]));
    // A card's own page of the same panel declares the same moves, as a window's does.
    expect(
      panelPageActions({ panel: panelOf({ source: "yours", moves: true }), card: { id: "c" } }),
    ).toEqual(expect.arrayContaining(["tasks.run", "tasks.pin"]));
  });

  it("answers no change or move the panel was not handed", () => {
    const { act, sent } = page(panelOf({}), true);
    expect(act("settings.change", { action: "project-batch-control", value: {} })).toBeUndefined();
    expect(act("tasks.run", { taskId: "t-1", move: "queue-task" })).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it("pauses the project's batches through the computer's change request, on the captain's tap", async () => {
    const { act, sent } = page(panelOf({ settings: ["project-batch-control"] }), true);
    await expect(
      act("settings.change", {
        action: "project-batch-control",
        value: { repoId: "repo-meterlab", control: "pause" },
      }),
    ).resolves.toEqual({ ok: true });
    expect(sent).toEqual([
      {
        channel: "inf:plugins:settings:change",
        args: [
          "batches-panel",
          "project-batch-control",
          { repoId: "repo-meterlab", control: "pause" },
        ],
      },
    ]);
  });

  it("names the captain's own panel on a task's record, and none for one of the app's own", async () => {
    const own = page(panelOf({ source: "yours", title: "Desk", moves: true }), true);
    await own.act("tasks.run", { taskId: "t-1", move: "queue-task" });
    await own.act("tasks.pin", { taskId: "t-1", pinned: true });
    expect(own.sent).toEqual([
      { channel: "inf:task:run", args: ["t-1", "queue-task", null, { panel: "Desk" }] },
      { channel: "inf:task:pin", args: ["t-1", true, { panel: "Desk" }] },
    ]);
    const app = page(panelOf({ moves: true }), true);
    await app.act("tasks.run", { taskId: "t-1", move: "queue-task" });
    expect(app.sent).toEqual([{ channel: "inf:task:run", args: ["t-1", "queue-task", null] }]);
  });

  // Rule 3, a bounded check: every shared setting, every move, both pins, from each kind of panel, with the tap
  // present and absent, run through the page's real handler.
  it("sends a change or a move only while the captain's tap is in the page", async () => {
    expect(SHARED).toEqual(
      expect.arrayContaining(["project-batch-control", "project-batch-answer"]),
    );
    for (const source of ["yours", "installed", "app"] as const) {
      for (const tapped of [true, false]) {
        const panel = panelOf({ source, moves: true, settings: SHARED });
        const calls: [string, unknown, string][] = [
          ...SHARED.map((action): [string, unknown, string] => [
            "settings.change",
            { action, value: {} },
            m.panelChangeNotAsked(),
          ]),
          ...TASK_LIFECYCLE_OPS.map((move): [string, unknown, string] => [
            "tasks.run",
            { taskId: "t-1", move },
            m.panelMoveNotAsked(),
          ]),
          ...[true, false].map((pinned): [string, unknown, string] => [
            "tasks.pin",
            { taskId: "t-1", pinned },
            m.panelMoveNotAsked(),
          ]),
        ];
        for (const [id, value, refusal] of calls) {
          const { act, sent } = page(panel, tapped);
          const answer = await act(id, value);
          if (tapped) {
            expect(answer, `${source} ${id} ${JSON.stringify(value)}`).toEqual({ ok: true });
            expect(sent, `${source} ${id}`).toHaveLength(1);
          } else {
            expect(answer, `${source} ${id} ${JSON.stringify(value)}`).toEqual({
              ok: false,
              text: refusal,
            });
            expect(sent, `${source} ${id} ${JSON.stringify(value)}`).toEqual([]);
          }
        }
      }
    }
  });
});
