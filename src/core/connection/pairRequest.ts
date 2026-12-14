import type { IncomingMessage, ServerResponse } from "node:http";
import { PAIR_BODY_MAX_BYTES, PAIR_REFUSAL_STATUS } from "@shared/connection";
import type { PairedDevices, PairOutcome } from "./connectionTypes";
import type { SourceAnswerSeams } from "./homeSource";

/** What answering `PAIR_PATH` reaches of the connection. */
export type PairAnswerSeams = Pick<SourceAnswerSeams, "readBody" | "answerJson" | "onProblem"> & {
  devices: Pick<PairedDevices, "claim">;
};

// A device uses its link (docs/devices.md, "Joining"). Pairing reads the
// body; the connection only bounds it and keeps browsers out.
export async function answerPair(
  request: IncomingMessage,
  response: ServerResponse,
  seams: PairAnswerSeams,
): Promise<void> {
  const { devices, readBody, answerJson, onProblem } = seams;
  const refuseWith = (status: number) => {
    request.resume();
    response.writeHead(status, { Connection: "close" }).end();
  };
  if (request.headers.origin !== undefined) return refuseWith(403);
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return refuseWith(405);
  }
  if (!/^application\/json(;|$)/i.test(request.headers["content-type"] ?? ""))
    return refuseWith(415);
  if (Number(request.headers["content-length"] ?? 0) > PAIR_BODY_MAX_BYTES) return refuseWith(413);
  const text = await readBody(request);
  if (text === undefined) return void response.destroy();
  if (text === null) return refuseWith(413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  let outcome: PairOutcome;
  try {
    outcome = await devices.claim(body, request);
  } catch (error) {
    onProblem(`a device could not join: ${(error as Error).message}`);
    return answerJson(response, 500, { reason: "The home could not save the device." });
  }
  if (outcome.ok) answerJson(response, 201, outcome.grant);
  else
    answerJson(response, PAIR_REFUSAL_STATUS[outcome.refused], {
      refused: outcome.refused,
      reason: outcome.reason,
    });
}
