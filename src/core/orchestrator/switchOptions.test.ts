/**
 * What the record's model menu lists for a started task (docs/task-record.md,
 * "The model menu"). The task's goal: each Difficulty level opens Auto,
 * naming the app's pick there now, then each model placed at that level; a
 * model that cannot take the task stays listed with why, and a brief with
 * pictures dims models that cannot read them; a check marks the current
 * choice. Each case drives the supervisor's public doors over a real router.
 */

import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  catalogLessRouter,
  fakeCrewmate,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { pngImage } from "../../../tests/helpers/images";
import { keepImages } from "../attachments";

const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };
const TEXT_ONLY = { provider: "openrouter", id: "deepseek/deepseek-v4-pro" };
const GROK = { provider: "xai", id: "grok-4.7" };
const UNSERVED = { provider: "openai-codex", id: "gpt-6.1-terra" };
const NAMES: Record<string, string> = {
  "openai-codex/gpt-6.1-sol": "GPT-6.1 Sol",
  "openrouter/deepseek/deepseek-v4-pro": "DeepSeek V4 Pro",
  "xai/grok-4.7": "Grok 4.7",
};
const key = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

/**
 * A task at Hard whose brief carries a screenshot, working on Codex with its
 * turn still running. Codex and a model that takes text only are placed at
 * Hard, Grok at Normal; each def is as its catalog lists it.
 */
async function pictureTask(
  router: Pick<Parameters<typeof catalogLessRouter>[2] & {}, "unserved" | "servesProject"> = {},
) {
  vi.useRealTimers();
  const defs = new Map([
    [CODEX.id, { reasoning: true, input: ["text", "image"], contextWindow: 500_000 }],
    [TEXT_ONLY.id, { reasoning: true, input: ["text"], contextWindow: 1_048_576 }],
    [GROK.id, { reasoning: true, input: ["text", "image"], contextWindow: 500_000 }],
  ]);
  const crewmate = fakeCrewmate({ model: CODEX });
  const h = setup(crewmate, {
    realRouter: (db) =>
      catalogLessRouter(db, [CODEX, TEXT_ONLY, GROK], {
        capabilityFor: (ref) => defs.get(ref.id),
        slotsFor: (model) => (model.id === GROK.id ? ["medium"] : ["high"]),
        ...router,
      }),
    modelName: (model) => NAMES[key(model)] ?? model.id,
  });
  const attachments = keepImages(randomUUID(), [{ ...pngImage, name: "dialog.png" }]);
  const words = "fix the dialog in this picture";
  const { taskId } = await h.supervisor.intake.commission({
    title: "Fix the dialog",
    intent: intentOf(words),
    attachments,
    shape: { intelligence: "high" },
  });
  h.tasks.capture.openAsk({ id: "dialog", text: words, attachments });
  h.tasks.capture.attachAsk("dialog", taskId, "tool:create_task");
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  return { ...h, taskId, crewmate };
}

describe("the record's model menu", () => {
  it("lists every level with its pick and placed models, dimming one that cannot read the brief's pictures", async () => {
    const h = await pictureTask();
    const options = await h.supervisor.moves.switchOptions(h.taskId);
    expect(options).toEqual({
      ok: true,
      running: key(CODEX),
      chosen: {},
      levels: [
        // Nothing is placed at Premium or Simple: the app's pick there is
        // the nearest level's, as routing falls back.
        { level: "premium", auto: { key: key(CODEX), name: "GPT-6.1 Sol" }, models: [] },
        {
          level: "high",
          auto: { key: key(CODEX), name: "GPT-6.1 Sol" },
          models: [
            { key: key(CODEX), name: "GPT-6.1 Sol", provider: expect.any(String) },
            {
              key: key(TEXT_ONLY),
              name: "DeepSeek V4 Pro",
              provider: expect.any(String),
              miss: "pictures",
            },
          ],
        },
        {
          level: "medium",
          auto: { key: key(GROK), name: "Grok 4.7" },
          models: [{ key: key(GROK), name: "Grok 4.7", provider: expect.any(String) }],
        },
        { level: "low", auto: { key: key(GROK), name: "Grok 4.7" }, models: [] },
      ],
    });
    expect(h.supervisor.moves.modelSwitchFacts(h.tasks.get(h.taskId) as never)).toEqual({
      modelSwitchable: true,
    });
  });

  it("checks a waiting level, and a waiting model at the strongest level it is placed at", async () => {
    const h = await pictureTask();
    const level = await h.supervisor.moves.switchModel(h.taskId, { level: "medium" });
    expect(level.ok).toBe(true);
    expect(await h.supervisor.moves.switchOptions(h.taskId)).toMatchObject({
      chosen: { level: "medium" },
    });
    expect(h.supervisor.moves.modelSwitchFacts(h.tasks.get(h.taskId) as never)).toMatchObject({
      modelSwitch: { state: "waiting", level: "medium", to: "Grok 4.7" },
    });

    const named = await h.supervisor.moves.switchModel(h.taskId, { model: key(GROK) });
    expect(named.ok).toBe(true);
    expect(await h.supervisor.moves.switchOptions(h.taskId)).toMatchObject({
      chosen: { model: key(GROK), level: "medium" },
    });
    expect(h.supervisor.moves.modelSwitchFacts(h.tasks.get(h.taskId) as never)).toMatchObject({
      modelSwitch: { state: "waiting", level: "medium" },
    });
  });

  // Review finding placed-unserved-hidden: the menu lists the person's own
  // placements, so a model this computer cannot serve, or one Use on keeps
  // off the task, still shows with why instead of vanishing.
  it("lists a placed model this computer does not serve, and one the person's settings keep off", async () => {
    const h = await pictureTask({
      unserved: [UNSERVED],
      servesProject: (provider) => provider !== GROK.provider,
    });
    const options = await h.supervisor.moves.switchOptions(h.taskId);
    if (!options.ok) throw new Error("no options");
    const level = (slot: string) => options.levels.find((entry) => entry.level === slot)?.models;
    expect(level("high")).toContainEqual(
      expect.objectContaining({ key: key(UNSERVED), miss: "unserved" }),
    );
    expect(level("medium")).toEqual([expect.objectContaining({ key: key(GROK), miss: "kept" })]);
  });

  // Review finding pick-lands-on-running-model: a captain's choice that
  // routes to the running model needs no switch; the shape keeps it so the
  // menu checks it, and a waiting switch ends with one Activity line.
  it("keeps a captain's choice that lands on the running model, ending a waiting switch", async () => {
    const h = await pictureTask();
    expect((await h.supervisor.moves.switchModel(h.taskId, { level: "medium" })).ok).toBe(true);
    const before = h.tasks.timeline(h.taskId).length;

    const kept = await h.supervisor.moves.switchModel(h.taskId, { model: key(CODEX) });
    expect(kept.ok).toBe(true);
    const shape = h.tasks.get(h.taskId)?.shape;
    expect(shape?.model_switch).toBeUndefined();
    expect(shape?.override_model_id).toBe(key(CODEX));
    expect(shape?.level_ask).toBeUndefined();
    expect(h.tasks.get(h.taskId)?.model).toBe(key(CODEX));
    expect(await h.supervisor.moves.switchOptions(h.taskId)).toMatchObject({
      chosen: { model: key(CODEX) },
    });
    const lines = h.tasks.timeline(h.taskId).slice(before);
    expect(lines.map((line) => line.text)).toEqual([
      "you chose GPT-6.1 Sol, which keeps it on GPT-6.1 Sol; the switch to Grok 4.7 ended",
    ]);

    // The same choice again changes nothing and adds no line.
    expect((await h.supervisor.moves.switchModel(h.taskId, { model: key(CODEX) })).ok).toBe(false);
    expect(h.tasks.timeline(h.taskId).slice(before)).toHaveLength(1);
  });
});
