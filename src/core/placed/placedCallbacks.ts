import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import type { InvokeRequest, WorkInvokeChannel } from "@shared/ipc";
import { withAppToolWords } from "../axi/appToolWords";
import { type FilePiece, writePiece } from "../files/pieces";
import { isIntegrationAnswer } from "../integrations";
import { cardMutationText } from "../orchestrator/cardMutationText";
import { type AppPaths, crewmateCardPicturesDir, crewmateHandoverDir } from "../paths";
import { keepContentFile } from "../pi/cardImages";
import { answersInWords, argumentsOf, isToolChannel, slotOf } from "../session/toolCrossing";
import { CardRefusedError, type DeclaredCardInput } from "../session/tools";
import { sha256OfFile } from "../tasks/handoverFiles";
import type { PlacedBrowserSink, PlacedHost } from "./crewMachines";
import type { CallLine, PlacedLedger } from "./placedLedger";
import type { PlacedSession } from "./placedSession";

/**
 * The callbacks a crewmate's conversation on a computer that runs work asks
 * of the home (docs/helper.md, "Work requests"): each done here exactly as
 * for a crewmate of this Mac, by the callbacks its session was opened with,
 * once its non-repeatable change is marked begun (`PlacedLedger.begin`).
 * What a card shows or a report hands on arrives as files, kept under the
 * task's own folders here.
 */

/** A conversation not open on this Mac, or a computer not caught up: asked again, never kept. */
export class NotHeldHere extends Error {}

/** What answering a callback reads of the home's side (`PlacedSessions`). */
export type CallbackReach = {
  readonly paths: AppPaths;
  /** The supervisor, once it exists. */
  host(): PlacedHost | undefined;
  /** Where a task's browser there is heard, once it exists. */
  browsers(): PlacedBrowserSink | undefined;
  takesSharedCards(deviceId: string): boolean;
  takesCheckDeclarations(deviceId: string): boolean;
};

export type CallingTask = {
  readonly task: string;
  readonly deviceId: string;
  readonly ledger: PlacedLedger;
  /** Its conversation, open on this Mac: opened by the supervisor when nothing holds it. */
  live(): Promise<PlacedSession>;
};

/** Its refusals speak in the words the task's conversation names the app's tools in. */
export function answerCall(
  reach: CallbackReach,
  placed: CallingTask,
  channel: WorkInvokeChannel,
  request: Record<string, unknown>,
): Promise<unknown> {
  const words = reach.host()?.appToolWordsOf?.(placed.task) ?? "tools";
  return withAppToolWords(words, () => answerInWords(reach, placed, channel, request));
}

async function answerInWords(
  reach: CallbackReach,
  placed: CallingTask,
  channel: WorkInvokeChannel,
  request: Record<string, unknown>,
): Promise<unknown> {
  switch (channel) {
    case "inf:work:picture":
      return picture(reach.paths, placed.task, request as InvokeRequest<"inf:work:picture">[0]);
    case "inf:work:media":
      return recordingPiece(
        reach.paths,
        placed.task,
        request as InvokeRequest<"inf:work:media">[0],
      );
    case "inf:work:handover-file":
      return handoverPiece(
        reach.paths,
        placed.task,
        request as InvokeRequest<"inf:work:handover-file">[0],
      );
    case "inf:work:typeface":
      return typeface(reach.paths, placed.task, request as InvokeRequest<"inf:work:typeface">[0]);
    // The task's record is the home's; a task closed or not yet known shows its command alone.
    case "inf:work:task-command-facts": {
      const { command } = request as InvokeRequest<"inf:work:task-command-facts">[0];
      // Still starting, it has no task record to read: the bare command there shows its verbs.
      return { facts: reach.host()?.taskCommandFacts?.(placed.task, command) ?? {} };
    }
    case "inf:work:job-exit": {
      const { exit } = request as InvokeRequest<"inf:work:job-exit">[0];
      const host = reach.host();
      if (!host) throw new NotHeldHere(`${HERE.This} is still starting.`);
      host.jobExit(placed.task, { ...exit, ownerId: placed.task });
      return { ok: true };
    }
    case "inf:work:browser-event": {
      const { event } = request as InvokeRequest<"inf:work:browser-event">[0];
      const browsers = reach.browsers();
      if (!browsers) throw new NotHeldHere(`${HERE.This} is still starting.`);
      placed.ledger.begin(channel, request);
      browsers.heardEvent(placed.deviceId, placed.task, event);
      return { ok: true };
    }
    default:
      break;
  }
  const session = await placed.live();
  placed.ledger.begin(channel, request);
  const callbacks = session.callbacks;
  const missing = (): never => {
    throw new Error("That tool is not this task's.");
  };
  switch (channel) {
    case "inf:work:card": {
      const { card } = request as InvokeRequest<"inf:work:card">[0];
      const onCard = callbacks?.onCard ?? missing();
      try {
        const shown = await onCard(card as DeclaredCardInput);
        if (shown && typeof shown === "object") {
          // The supervisor refuses a computer from before shared cards a
          // write on someone else's card before writing anything
          // (`takesSharedCards`); should one still come back, that
          // computer hears what the host saved in words, never "shown".
          if (!reach.takesSharedCards(placed.deviceId)) {
            const why = cardMutationText(shown);
            return { refused: { message: why, reason: "other", why } };
          }
          return { shown: true, cardId: shown.cardId, mutation: shown };
        }
        return { shown: true, ...(shown ? { cardId: shown } : {}) };
      } catch (caught) {
        if (!(caught instanceof CardRefusedError)) throw caught;
        return { refused: { message: caught.message, reason: caught.reason, why: caught.why } };
      }
    }
    case "inf:work:card-refused": {
      const { refusal } = request as InvokeRequest<"inf:work:card-refused">[0];
      callbacks?.onCardRefused?.(refusal);
      return { ok: true };
    }
    case "inf:work:speed-note": {
      const { model, selection } = request as InvokeRequest<"inf:work:speed-note">[0];
      callbacks?.onSpeed?.(model, selection);
      return { ok: true };
    }
    case "inf:work:speed": {
      const { model } = request as InvokeRequest<"inf:work:speed">[0];
      return (await callbacks?.requestedSpeed?.(model)) ?? "standard";
    }
    // A call nobody here can decide does not run.
    case "inf:work:action-gate": {
      const { action, approval } = request as InvokeRequest<"inf:work:action-gate">[0];
      const gate = callbacks?.actionGate ?? missing();
      return await gate(action, undefined, approval);
    }
    // The list as it stands; a session served no search here hears every row off.
    case "inf:work:web-search-choice":
      return (
        callbacks?.webSearchChoice?.() ?? {
          choice: { codex: false, claude: false, exa: false },
          models: {},
        }
      );
    // The home sends it, since only the home keeps the service's key.
    case "inf:work:web-search-service": {
      const { service, query } = request as InvokeRequest<"inf:work:web-search-service">[0];
      return (
        (await callbacks?.onWebSearchService?.(service, query)) ?? {
          searched: false,
          sources: [],
          // i18n-exempt: served to a crewmate model
          failure: "it is off in Settings",
        }
      );
    }
    case "inf:work:web-search-usage": {
      const { accountId, model, usage } = request as InvokeRequest<"inf:work:web-search-usage">[0];
      callbacks?.onWebSearchUsage?.({
        ...(accountId ? { accountId } : {}),
        ...(model ? { model } : {}),
        usage,
      });
      return { ok: true };
    }
    // The switch as it stands; a session served no picture tool here hears it off.
    case "inf:work:image-choice":
      return callbacks?.imageChoice?.() ?? { choice: { codex: false } };
    case "inf:work:image-usage": {
      const { accountId, model, usage } = request as InvokeRequest<"inf:work:image-usage">[0];
      callbacks?.onImageUsage?.({ accountId, model, usage });
      return { ok: true };
    }
    case "inf:work:check-change": {
      if (!reach.takesCheckDeclarations(placed.deviceId))
        return {
          text: "Update Infinitary on the work computer before it reads check facts and records check or repair declarations. No declaration was recorded.",
        };
      break;
    }
    // The integrations command there, answered by this Mac's own integrations under the task's rules.
    case "inf:work:integrations": {
      const { input } = request as InvokeRequest<"inf:work:integrations">[0];
      const integrations = callbacks?.integrations ?? missing();
      if (input.name === undefined) return { data: { integrations: await integrations.list() } };
      const shown = await integrations.show(input.name);
      return isIntegrationAnswer(shown) ? shown : { data: shown };
    }
    case "inf:work:use-integration": {
      const { input } = request as InvokeRequest<"inf:work:use-integration">[0];
      const integrations = callbacks?.integrations ?? missing();
      return await integrations.call(
        input.name,
        input.action,
        input.input,
        undefined,
        input.reason,
      );
    }
    case "inf:work:ask-integrations-ahead": {
      const { input } = request as InvokeRequest<"inf:work:ask-integrations-ahead">[0];
      const ahead = (callbacks?.integrations ?? missing()).ahead;
      return ahead
        ? await ahead(input.rows)
        : // i18n-exempt: words served to the crew, which stay English
          {
            text: "Refused: asking ahead is not open to this task. Call each action when it is needed.",
            refused: "refused" as const,
          };
    }
    // The Secrets command there lists this Mac's catalog: each field picked, so only metadata leaves.
    case "inf:work:secrets": {
      const catalog = callbacks?.secretsCatalog ?? missing();
      return {
        secrets: (await catalog.list()).map(({ ref, label, version, environment }) => ({
          ref,
          label,
          version,
          ...(environment !== undefined ? { environment } : {}),
        })),
      };
    }
    // The files command there, answered by this Mac as for a crewmate of its own (docs/files.md).
    case "inf:work:files": {
      const { input } = request as InvokeRequest<"inf:work:files">[0];
      const files = callbacks?.files ?? missing();
      return input.op === "computers" ? await files.computers() : await files.list(input.target);
    }
    case "inf:work:copy-file": {
      const { input } = request as InvokeRequest<"inf:work:copy-file">[0];
      return await (callbacks?.files ?? missing()).copy(input.target);
    }
    default:
      break;
  }
  // Every other tool's request, answered by the callback its declaration names.
  if (!isToolChannel(channel)) throw new Error(`${channel} is not a request ${HERE.this} answers.`);
  const answer = await (slotOf(callbacks, channel) ?? missing())(...argumentsOf(channel, request));
  return answersInWords(channel) ? { text: answer } : answer;
}

/** A report a turn gave before this Mac restarted, given to the turn this Mac follows now. */
export async function replayReport(session: PlacedSession, line: CallLine): Promise<void> {
  if (!line.report) return;
  session.followReport();
  const { text, summary, declared } = line.report;
  try {
    await session.callbacks?.onReport?.(
      text,
      summary,
      declared as Parameters<NonNullable<typeof session.callbacks.onReport>>[2],
    );
  } catch {
    // Refused again now: it was refused or answered then, and the crewmate read that.
  }
}

/**
 * Where this Mac's cards show a task's file from - a picture, a project font,
 * a demo recording - refused when its id is not the task's own.
 */
function cardFile(
  paths: AppPaths,
  task: string,
  request: { id: string; extension: string },
  what: string,
): { dir: string; file: string } {
  if (!request.id.startsWith(`${task}-`)) throw new Error(`That ${what} is not this task's.`);
  const dir = crewmateCardPicturesDir(paths, task);
  return { dir, file: join(dir, `${request.id}.${request.extension}`) };
}

function picture(
  paths: AppPaths,
  task: string,
  request: InvokeRequest<"inf:work:picture">[0],
): { ok: true } {
  const { dir, file } = cardFile(paths, task, request, "picture");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, Buffer.from(request.data, "base64"));
  return { ok: true };
}

/**
 * A project font's bytes, kept beside the pictures where this Mac's frames
 * load it from - left alone when that name already holds them, and
 * otherwise replaced whole (`keepContentFile`), since a frame may be
 * reading the name while the same font arrives again.
 */
function typeface(
  paths: AppPaths,
  task: string,
  request: InvokeRequest<"inf:work:typeface">[0],
): { ok: true } {
  const { dir, file } = cardFile(paths, task, request, "font");
  mkdirSync(dir, { recursive: true });
  keepContentFile(file, Buffer.from(request.data, "base64"));
  return { ok: true };
}

/**
 * A piece of a card's demo recording, written at its place in a partial
 * file; the last piece makes it the recording its poster names, so a card
 * never names one this Mac holds only part of.
 */
async function recordingPiece(
  paths: AppPaths,
  task: string,
  request: InvokeRequest<"inf:work:media">[0],
): Promise<{ ok: true }> {
  const { dir, file } = cardFile(paths, task, request, "recording");
  const piece = await receivePiece(dir, file, request, "recording");
  if (piece.last) renameSync(piece.partial, file);
  return { ok: true };
}

/**
 * A piece of a file the task's report hands on (`handover-files.md`),
 * written at its place in a 0600 partial file; the last piece, checked
 * against its sha256, makes it the kept file the report names. Its
 * content is never logged or put in an answer.
 */
async function handoverPiece(
  paths: AppPaths,
  task: string,
  request: InvokeRequest<"inf:work:handover-file">[0],
): Promise<{ ok: true }> {
  const dir = crewmateHandoverDir(paths, task);
  const file = join(dir, request.file);
  const piece = await receivePiece(dir, file, request, "handed file", { dir: 0o700, file: 0o600 });
  if (!piece.last) return { ok: true };
  if (
    statSync(piece.partial).size !== request.size ||
    (await sha256OfFile(piece.partial)) !== request.sha256
  ) {
    rmSync(piece.partial, { force: true });
    throw new Error("The handed file did not arrive unchanged.");
  }
  renameSync(piece.partial, file);
  return { ok: true };
}

/**
 * One piece of a file sent in pieces, written at its offset in the file's
 * `.partial` beside it in `dir` (`writePiece`); the first piece starts the
 * partial over, made with `modes` when given. Answers whether the file is
 * whole, which the caller turns into the file.
 */
async function receivePiece(
  dir: string,
  file: string,
  request: FilePiece,
  what: string,
  modes?: { dir: number; file: number },
): Promise<{ partial: string; last: boolean }> {
  mkdirSync(dir, { recursive: true, ...(modes ? { mode: modes.dir } : {}) });
  const partial = `${file}.partial`;
  if (request.offset === 0) rmSync(partial, { force: true });
  const { complete } = await writePiece(partial, request, what, modes?.file);
  return { partial, last: complete };
}
