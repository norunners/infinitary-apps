import type { IncomingMessage, ServerResponse } from "node:http";
import {
  FETCH_APP_REFUSAL_STATUS,
  FETCH_APP_SHA256_HEADER,
  FETCH_APP_TYPES,
  type FetchAppRefusal,
  fetchAppRequestSchema,
  PAIR_BODY_MAX_BYTES,
} from "@shared/connection";
import { COMPUTER } from "@shared/deviceNames";
import { copyStream, type FarBuild } from "../devices/farBuilds";
import type { ConnectionOptions, PairedDevices } from "./connectionTypes";
import type { SourceAnswerSeams } from "./homeSource";

/** What each refusal at `FETCH_APP_PATH` says; none echoes the code. */
const FETCH_APP_REASONS: Record<FetchAppRefusal, string> = {
  malformed: "The request for Infinitary is not one this home reads.",
  unknown: "This home has no open link with that code.",
  kind: `This link is for the app on another ${COMPUTER.one}.`,
  used: "This link was used already.",
  expired: "This link has expired.",
  none: `This copy of Infinitary cannot send itself to another ${COMPUTER.one}.`,
};

/** What answering `FETCH_APP_PATH` reaches of the connection. */
export type AppAnswerSeams = Pick<
  SourceAnswerSeams,
  "readBody" | "answerJson" | "tellSent" | "onProblem"
> & {
  devices: Pick<PairedDevices, "opened" | "admit">;
  options: Pick<ConnectionOptions, "app" | "build">;
};

// A command on another Mac gets Firstmate with its link's code
// (docs/devices.md, "Getting Infinitary from this Mac"), and a computer
// its home updates gets it with its own key: pairing says whether the
// code is open, without spending it, or the key is on its list, and the
// app goes as one gzipped tar of its bundle, made as it is sent.
export async function answerApp(
  request: IncomingMessage,
  response: ServerResponse,
  seams: AppAnswerSeams,
): Promise<void> {
  const { devices, options, readBody, answerJson, tellSent, onProblem } = seams;
  const refuseWith = (status: number) => {
    request.resume();
    response.writeHead(status, { Connection: "close" }).end();
  };
  const refused = (why: FetchAppRefusal, reason: string) =>
    answerJson(response, FETCH_APP_REFUSAL_STATUS[why], { refused: why, reason });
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
  const why = devices.opened ? devices.opened(body, request) : "unknown";
  if (why) return refused(why, FETCH_APP_REASONS[why]);
  const want = fetchAppRequestSchema.safeParse(body).data;
  // A command asks first whether its code is open, before it downloads
  // Firstmate elsewhere: nothing is sent, and the code is not spent.
  if (want?.check) return void response.writeHead(204, { Connection: "close" }).end();
  // A computer on the list, proven by its key, is heard as it is sent
  // Firstmate; a command's get names no computer yet.
  let sentTo: string | null = null;
  if (want && want.code === undefined) {
    try {
      sentTo = (await devices.admit(request))?.id ?? null;
    } catch {
      sentTo = null;
    }
  }
  // A computer that names its system gets the Firstmate for it; one that
  // names none is a Mac that asks as Macs always have, and gets this
  // home's own bundle, or nothing from a home that is not a Mac. A home
  // wired with no builds answers its own bundle to every computer.
  const bundle = options.app?.() ?? null;
  const ownBundle: FarBuild | null = bundle?.endsWith(".app")
    ? { form: "bundle", path: bundle }
    : null;
  let build: FarBuild | null = null;
  if (want?.system && options.build) {
    try {
      build = await options.build(want.system, want.chip, want.package);
    } catch (error) {
      onProblem(`could not get Infinitary for another system: ${String(error)}`);
      build = null;
    }
  } else build = ownBundle;
  if (!build) return refused("none", FETCH_APP_REASONS.none);
  if (response.destroyed) return;
  const { stream, ended, stop } = copyStream(build);
  ended.catch((error: unknown) => {
    onProblem(
      `could not send Infinitary: ${error instanceof Error ? error.message : String(error)}`,
    );
    // A copy that fails part way cuts the answer short, so the computer
    // never unpacks half an app.
    response.destroy();
  });
  response.writeHead(200, {
    "Content-Type":
      build.form === "bundle"
        ? FETCH_APP_TYPES.bundle
        : build.form === "zip"
          ? FETCH_APP_TYPES.zip
          : FETCH_APP_TYPES.appImage,
    "Cache-Control": "no-store",
    Connection: "close",
    ...(build.form === "bundle" ? {} : { [FETCH_APP_SHA256_HEADER]: build.sha256 }),
  });
  if (sentTo !== null) {
    const deviceId = sentTo;
    stream.on("data", (piece: Buffer) => tellSent(deviceId, piece.length));
  }
  stream.pipe(response);
  response.once("close", stop);
}
