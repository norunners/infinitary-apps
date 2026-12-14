import { crewmateEvidenceNote } from "../../../src/core/pi/piResources";
import type { LiveValidationInput } from "../../../src/shared/liveValidation";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * INF-11899 part F: a Careful plan names what observes each scenario, and a
 * scenario no check reaches goes to the captain with the plan, before any
 * run. The crewmate here plans a screen check its journey observes and a
 * device check nothing it can run reaches, asks the device gap at once,
 * records a run that leaves the screen check unobserved with no gap (held
 * from the proof read), a run that observes the screen check with kept
 * evidence, and a run that carries the screen check from that run, then
 * reports the first run's receipt.
 */
export const PLANNED_GAP_MARKER = "planned gap";
export const PLANNED_GAP_TITLE = "The device check cannot run on any check I have";
export const PLANNED_GAP_ACCEPT = { id: "accept-gap", label: "Go on without it" };
export const PLANNED_GAP_HOLD = { id: "keep-held", label: "Keep it held" };
export const RECEIPT_LEAD = "The first run's receipt:";
export const SCREEN = "screen-check";
export const DEVICE = "device-input";
export const SCREEN_EVIDENCE = "The screen's response";
const [evidenceLead = "", evidenceTail = ""] = crewmateEvidenceNote("\u0000").split("\u0000");
const pattern = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EVIDENCE = new RegExp(
  `${pattern(evidenceLead)}(\\/[^\\n"\\\\]+?)${pattern(evidenceTail.slice(0, 15))}`,
);

function steps(head: string, evidence: string): ScriptedCall[] {
  const record = (text: string, validation: LiveValidationInput): ScriptedCall => ({
    name: "report",
    args: { text, validation },
  });
  const scenario = {
    source: "Show the screen and the device both respond.",
    importance: "required" as const,
    expected: "It responds once.",
    adverse: "No response is a failure.",
    environment: "The running app",
    signal: "The response is seen.",
  };
  const untested = (id: string) => ({
    scenario: id,
    result: "untested" as const,
    live: false,
    actual: "Not run yet.",
    evidence: [],
    standIns: [],
    unproven: ["The response"],
    attempted: ["Nothing run yet."],
    missingCapability: "A target device",
    reason: "No check this task can run reaches it.",
  });
  const proof = `${evidence}/screen-check.txt`;
  return [
    {
      name: "bash",
      args: { command: `mkdir -p '${evidence}' && printf 'The screen responded.\\n' > '${proof}'` },
    },
    record("Each scenario names what observes it.", {
      kind: "plan",
      previousRevision: 0,
      reason: "You asked for the screen and the device to respond.",
      scenarios: [
        {
          ...scenario,
          id: SCREEN,
          action: "Press the screen control",
          boundary: "The running app",
          observedBy: "This journey's screen check",
        },
        {
          ...scenario,
          id: DEVICE,
          action: "Press the device control",
          boundary: "A target device",
        },
      ],
    }),
    record("No check I can run reaches the device.", {
      kind: "request",
      request: {
        kind: "gap",
        id: "gap-device",
        head,
        scenario: DEVICE,
        missingCapability: "A target device",
        reason: "No check this task can run reaches it.",
        alternatives: [{ attempted: "The running app", result: "It has no device." }],
        remedies: ["Connect a test device."],
        planned: true,
      },
    }),
    {
      name: "emit_card",
      args: {
        title: PLANNED_GAP_TITLE,
        body: "<p>No check I can run reaches the device, so I am asking now, before I write code.</p>",
        validation_request: { request: "gap-device", action: PLANNED_GAP_ACCEPT.id },
        actions: [{ ...PLANNED_GAP_ACCEPT, default: true }, PLANNED_GAP_HOLD],
      },
    },
    record("Nothing observed yet.", {
      kind: "run",
      id: "first-run",
      head,
      scenarioRevision: 1,
      completion: "complete",
      verdict: "inconclusive",
      reason: "Nothing ran yet.",
      observations: [untested(SCREEN), untested(DEVICE)],
      evidence: [],
    }),
    record("The screen responded.", {
      kind: "run",
      id: "second-run",
      head,
      scenarioRevision: 1,
      completion: "complete",
      verdict: "inconclusive",
      reason: "The device check waits on your answer.",
      observations: [
        {
          scenario: SCREEN,
          result: "pass",
          live: true,
          actual: "The screen responded once.",
          evidence: ["screen"],
          standIns: [],
          unproven: [],
          attempted: [],
        },
        untested(DEVICE),
      ],
      evidence: [{ id: "screen", path: proof, description: SCREEN_EVIDENCE }],
    }),
    record("Nothing changed since; the screen check carries from the second run.", {
      kind: "run",
      id: "third-run",
      head,
      scenarioRevision: 1,
      completion: "complete",
      verdict: "inconclusive",
      reason: "The device check waits on your answer.",
      observations: [{ scenario: SCREEN, carriedFrom: 2 }, untested(DEVICE)],
      evidence: [],
    }),
  ];
}

export const plannedGap: Scenario =
  () =>
  ({ isFirstmate, wantsStream, body }) => {
    if (!wantsStream || isFirstmate) return undefined;
    const turn = sinceLastUser(body);
    if (!turn.user.includes(PLANNED_GAP_MARKER)) return undefined;
    if (!turn.results.length)
      return { calls: [{ name: "bash", args: { command: "git rev-parse HEAD" } }] };
    const head = turn.results[0]?.match(/[0-9a-f]{40}/)?.[0];
    const evidence = JSON.stringify(body).match(EVIDENCE)?.[1];
    if (!head || !evidence)
      throw new Error("The scripted crewmate needs its commit and its evidence folder.");
    const all = steps(head, evidence);
    const next = all[turn.results.length - 1];
    if (next) return { calls: [next] };
    // turn.results[0] answers the head read, so step i's answer is i + 1.
    const first = all.findIndex(
      (step) => (step.args as { validation?: { id?: string } }).validation?.id === "first-run",
    );
    if (turn.results.length === all.length + 1)
      return {
        calls: [
          {
            name: "report",
            args: { text: `${RECEIPT_LEAD} ${turn.results[first + 1] ?? ""}` },
          },
        ],
      };
    return { text: "The device gap waits on your answer." };
  };
