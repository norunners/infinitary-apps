import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { isReplyCheck } from "../../tests/e2e/mockProvider";

/**
 * One model request the stand-in received, as the scoreboard prints it: who
 * asked, on which model, how many tools it offered, and its characters by
 * part. The stand-in answers three wires - chat completions (system or
 * developer messages beside the rest), Anthropic messages (`system` beside
 * `messages`) and Responses (`instructions` beside `input`) - and each part
 * is counted as the JSON text it travelled as.
 */
export type RequestReading = {
  kind: "first mate" | "crewmate" | "reply check" | "other";
  model: string;
  tools: number;
  characters: { system: number; tools: number; messages: number; total: number };
};

type Body = {
  model?: unknown;
  system?: unknown;
  instructions?: unknown;
  messages?: unknown;
  input?: unknown;
  tools?: unknown;
};

const SYSTEM_ROLES = new Set(["system", "developer"]);
const CREWMATE_PERSONA = "You are a crewmate:";

const length = (value: unknown) => (value === undefined ? 0 : JSON.stringify(value).length);

export function requestReading(raw: string): RequestReading {
  const body = JSON.parse(raw) as Body;
  const listed = (Array.isArray(body.messages) ? body.messages : []) as { role?: unknown }[];
  const inSystem = listed.filter((message) => SYSTEM_ROLES.has(String(message.role)));
  const rest = listed.filter((message) => !SYSTEM_ROLES.has(String(message.role)));
  const system = length(body.system) + length(body.instructions) + length(inSystem);
  const messages = (rest.length > 0 ? length(rest) : 0) + length(body.input);
  const tools = length(body.tools);
  return {
    kind: isReplyCheck(raw)
      ? "reply check"
      : raw.includes(FIRSTMATE_PERSONA)
        ? "first mate"
        : raw.includes(CREWMATE_PERSONA)
          ? "crewmate"
          : "other",
    model: typeof body.model === "string" ? body.model : "",
    tools: Array.isArray(body.tools) ? body.tools.length : 0,
    characters: { system, tools, messages, total: system + tools + messages },
  };
}

export function requestsTotal(readings: readonly RequestReading[]) {
  return {
    requests: readings.length,
    characters: readings.reduce((sum, reading) => sum + reading.characters.total, 0),
  };
}
