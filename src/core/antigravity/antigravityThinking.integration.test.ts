import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatSessionSpec } from "../orchestrator/seat";
import { appPathsFor } from "../paths";
import type { ModelSession, SessionSpec, ThinkingLevel } from "../session/session";
import { boundTool } from "../session/tools";
import { createAntigravitySessionFactory } from "./session";

/**
 * Intent: outside issue #634. A Gemini 4 Carbon task at the default effort
 * (xhigh, the Hard level's default), opened while the program's current
 * model was Gemini 4 Neon, asked for a thinking level Carbon does not offer
 * and failed to start. The reporter's expectation: the effort is clipped to
 * the levels the chosen model offers, and a model that offers none is sent
 * none. The stand-in (`tests/helpers/agyStandIn.ts`) gives each model its
 * own levels and refuses an unoffered one with the words the program used.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts");
const NEON = { id: "gemini-4-neon", name: "Gemini 4 Neon" };
const CARBON = { id: "gemini-4-carbon", name: "Gemini 4 Carbon" };
/** A model whose answer lists no thinking option. */
const FLASH = { id: "gemini-3-flash", name: "Gemini 3 Flash" };
// Neon offers Extra as the recorded Hydrogen answer does; Carbon stops at
// High, as the report's refusal implies. Flash has no entry: it offers none.
const LEVELS = {
  [NEON.id]: ["low", "medium", "high", "xhigh"],
  [CARBON.id]: ["low", "medium", "high"],
};

const open: ModelSession[] = [];
afterEach(async () => {
  for (const session of open.splice(0)) {
    session.dispose();
    await session.closed();
  }
});

/** The program on Neon, as the reporter's was when the task started. */
const onNeon = (): AgyScenario => ({
  version: "1.5.23",
  models: [NEON, CARBON, FLASH],
  currentModel: NEON.id,
  thoughtLevelsByModel: LEVELS,
  turns: [
    [{ say: "One." }, { usage: { inputTokens: 10, outputTokens: 2 } }],
    [{ say: "Two." }, { usage: { inputTokens: 10, outputTokens: 2 } }],
  ],
});

function program(scenario: AgyScenario) {
  const home = scratchDir("infinitary-agy-thinking-");
  const scenarioPath = join(home, "scenario.json");
  const logPath = join(home, "agy-log.jsonl");
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  const launch = () => ({ command: process.execPath, args: [STAND_IN, scenarioPath, logPath] });
  /** Each setting the session sent, as `configId=value`, in order. */
  const settings = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry.method === "session/set_config_option")
      .map((entry) => {
        const params = entry.params as { configId: string; value: string };
        return `${params.configId}=${params.value}`;
      });
  return { home, launch, settings };
}

async function openCoding(scenario: AgyScenario, model: string, thinking: ThinkingLevel) {
  const agy = program(scenario);
  const personHome = join(agy.home, "person");
  const cwd = join(agy.home, "project");
  mkdirSync(personHome);
  mkdirSync(cwd);
  const factory = createAntigravitySessionFactory({
    clientVersion: "9.9.9-test",
    cancelGraceMs: 2_000,
    home: personHome,
    launch: agy.launch,
  });
  const session = await factory.open(
    codingSpec({
      binding: { backend: "antigravity", accountId: "antigravity" },
      cwd,
      model: { provider: "google-antigravity", id: model },
      thinking,
    }),
  );
  open.push(session);
  return { session, settings: agy.settings };
}

describe("an Antigravity conversation switched off the program's model", () => {
  it("clips the default effort to the levels the chosen model offers", async () => {
    const { session, settings } = await openCoding(onNeon(), CARBON.id, "xhigh");
    expect(session.modelRef()).toEqual({ provider: "google-antigravity", id: CARBON.id });
    expect(settings()).toEqual(["model=gemini-4-carbon", "thinking=high"]);
  });

  it("sends no thinking level when the chosen model offers none", async () => {
    const { session, settings } = await openCoding(onNeon(), FLASH.id, "xhigh");
    expect(session.modelRef()).toEqual({ provider: "google-antigravity", id: FLASH.id });
    expect(settings()).toEqual(["model=gemini-3-flash"]);
  });

  it("clips each later turn's level to the chosen model's levels", async () => {
    const agy = program({ ...onNeon(), askTools: true, commands: ["plan", "grill-me", "learn"] });
    const paths = appPathsFor(agy.home);
    mkdirSync(paths.firstmateHomeDir, { recursive: true });
    const factory = createAntigravitySessionFactory({
      clientVersion: "9.9.9-test",
      cancelGraceMs: 2_000,
      seatHome: paths.firstmateAntigravityDir,
      launch: agy.launch,
    });
    const note = boundTool({
      name: "note_progress",
      label: "Note progress",
      description: "Put one line on the task's timeline.",
      parameters: Type.Object({ text: Type.String() }),
      run: ({ text }: { text: string }) => ({ text: `Noted: ${text}` }),
    });
    const spec: SessionSpec = seatSessionSpec({
      paths,
      binding: { backend: "antigravity", accountId: "antigravity" },
      model: { provider: "google-antigravity", id: CARBON.id },
      tools: [note],
      instructions: { text: "Served.", sha: "served-1" },
    });
    const seat = await factory.open(spec);
    open.push(seat);
    await seat.prompt("Operate.");
    seat.setThinkingLevel("xhigh");
    await seat.prompt("The captain asks.");
    expect(agy.settings()).toEqual(["model=gemini-4-carbon", "thinking=low", "thinking=high"]);
  });
});
