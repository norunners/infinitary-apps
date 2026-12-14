import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { fakeBinding } from "../../../tests/helpers/fakeSession";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { seatSessionSpec } from "../orchestrator/seat";
import { appPathsFor } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import type { SessionSpec } from "../session/session";
import { TaskService } from "../tasks/taskService";
import { PlacedSessions } from "./placedSessions";
import { WorkDevices } from "./workDevices";

/**
 * What a computer's factories refuse before anything is asked there
 * (`PlacedOpens.open`). Guardrails for the split that moved the opens out of
 * placedSessions.ts: before it, no test reached these two refusals.
 */

const THERE = "work-computer";
const MODEL = { provider: "openai-codex", id: "gpt-5.5" };

function factoryThere() {
  const paths = appPathsFor("/nowhere/infinitary-placed-opens");
  const devices = new WorkDevices();
  const asked: string[] = [];
  devices.attach({
    ask: async (_deviceId, channel) => {
      asked.push(channel);
      return new Promise(() => {});
    },
    onWorkDevice: () => () => {},
    onViewDevice: () => () => {},
  });
  const accountSelectors = computerSelectors(() => null);
  const placed = new PlacedSessions({
    selectors: () => accountSelectors,
    tasks: new TaskService({ db: freshDatabase(), now: () => Date.now() }),
    paths,
    devices,
    profiles: { pi: PI_CONTROL_PROFILE },
    deviceName: () => "Work computer",
    projectName: () => undefined,
    broadcastEvent: () => {},
    now: () => Date.now(),
    log: () => {},
  });
  const factory = placed.factories(THERE)?.pi;
  if (!factory) throw new Error("no Pi factory for that computer");
  return { paths, asked, open: (spec: SessionSpec) => factory.open(spec) };
}

describe("a computer's factory", () => {
  // docs/helper.md, "The home's side", "Factories": each refuses anything but
  // a crewmate's rolling coding conversation.
  it("refuses the first mate's seat, a rolling conversation without the coding set, asking that computer nothing", async () => {
    const there = factoryThere();
    const seat = {
      ...seatSessionSpec({ paths: there.paths, binding: fakeBinding(), model: MODEL, tools: [] }),
      machine: THERE,
    };
    await expect(there.open(seat)).rejects.toThrow(
      "A Pi session held on another computer holds a crewmate's conversation only.",
    );
    expect(there.asked).toEqual([]);
  });

  // docs/agents-reach.md, "An unsafe data reader": another computer's host
  // rebuilds a session with the whole coding set, so a placed session
  // refuses a fenced spec.
  it("refuses a fenced crewmate, asking that computer nothing", async () => {
    const there = factoryThere();
    const fenced = crewmateSessionSpec(
      there.paths,
      { taskId: "t-reader", machineId: THERE, cwd: "/there/t-reader", model: MODEL, fenced: true },
      fakeBinding(),
    );
    await expect(there.open(fenced)).rejects.toThrow(
      "A Pi session held on another computer cannot hold a fenced session.",
    );
    expect(there.asked).toEqual([]);
  });
});
