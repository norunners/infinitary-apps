import type { FmUsage } from "@shared/events";
import {
  type ImageAccount,
  type ImageGenerationChoice,
  type ImageGenerationRow,
  type ImageNeeds,
  type ImageRefusal,
  imageAccountDraws,
  imageAccountsToTry,
  imageRefusals,
} from "@shared/imageGeneration";
import { CODEX_PROVIDER_ID, GROK_PROVIDER_ID } from "@shared/providers";
import { answersOnCredits, type QuotaProviderView, type QuotaSnapshotView } from "@shared/quota";
import {
  type ImageBackground,
  type ImageFailure,
  type ImageSize,
  runCodexImage,
} from "../pi/codexImage";
import { usageFromMessage } from "../pi/piEvents";
import { readPicture } from "../pictureFormat";
import { effectiveFromProvider, routingRow } from "../quota/catalog";
import { GROK_CREDITS_WINDOW } from "../quota/providers/grok";
import { LOCAL_MACHINE_ID, type SessionBinding, type SessionFactory } from "../session/session";
import type { ToolOutput } from "../session/tools";
import { GROK_IMAGE_MODEL, runGrokImage } from "./grokImage";
import {
  MAX_REFERENCE_MB,
  MAX_REFERENCES,
  overReferenceBound,
  PATH_WORDS,
  type PictureFormat,
  pictureTarget,
  pngFacts,
  readReference,
  writeNewFile,
} from "./pictureFiles";

/**
 * A crewmate's `generate_image` call (docs/image-generation.md), run on the
 * crewmate's own computer: the switches and the accounts are read at the
 * call, only an account that may draw (`imageAccountDraws`) is ever bound,
 * and the picture is written as a new file in the working copy or task
 * folder.
 */

export type GenerateImageInput = {
  prompt: string;
  path: string;
  references?: string[];
  size?: ImageSize;
  background?: ImageBackground;
};

/** Who asks: the crewmate's task and folders, and its own account when it runs on one that makes pictures. */
export type ImageCaller = {
  taskId: string;
  cwd: string;
  /** The folders a picture may be read from or written to: its working copy and task folder. */
  roots: readonly string[];
  /** The crewmate's own Codex or Grok account, tried first when it may draw. */
  own?: string;
};

export type ImageServiceOptions = {
  /**
   * The home's switches, read at each call (here, or `inf:work:image-choice`
   * there); it throws when the home cannot be asked, and then nothing is sent.
   */
  choice(): ImageGenerationChoice | Promise<ImageGenerationChoice>;
  /** This computer's Codex and Grok accounts as they stand, read at each call. */
  accounts(): readonly ImageAccount[] | Promise<readonly ImageAccount[]>;
  /** The account bound on this computer; undefined when it cannot be. */
  bind(account: ImageAccount): Promise<SessionBinding | undefined>;
  open: SessionFactory["open"] | undefined;
  /** The cheapest Codex model work may use. */
  model():
    | { provider: string; id: string }
    | undefined
    | Promise<{ provider: string; id: string } | undefined>;
  /** Books a picture's usage on the account it ran on, under the task (docs/usage.md). */
  recordUsage(input: {
    taskId: string;
    accountId: string;
    model: { provider: string; id: string };
    usage: FmUsage;
  }): void;
  /** Marks an account whose request met the provider's refusal for its plan (`PlanRefusals`). */
  onPlanRefused?(account: ImageAccount): void;
  run?: typeof runCodexImage;
  runGrok?: typeof runGrokImage;
  /** xAI's API, or a stand-in's. */
  grokUrl?: string;
};

/**
 * The accounts a picture request met the provider's refusal for the plan
 * on, each with its plan reading then: such an account is not tried again
 * until that reading changes (INF-11689's approved plan, item 2). Kept by
 * the computer whose accounts they are, for as long as the app runs. Only
 * the home's own marks also stop serving the tool: the home decides serving
 * for a computer that runs work from that computer's readings, which carry
 * none.
 */
export class PlanRefusals {
  private readonly marks = new Map<string, string | undefined>();

  mark(account: ImageAccount): void {
    this.marks.set(account.id, account.plan);
  }

  /** The accounts with each mark whose plan reading is unchanged; a changed reading drops its mark. */
  apply(accounts: ImageAccount[]): ImageAccount[] {
    return accounts.map((account) => {
      if (!this.marks.has(account.id)) return account;
      if (this.marks.get(account.id) === account.plan) return { ...account, planRefused: true };
      this.marks.delete(account.id);
      return account;
    });
  }
}

/** Each service's name in the words a crewmate reads. */
// i18n-exempt: served to a crewmate model; the services' own names
const SERVICE_NAMES: Record<ImageGenerationRow, string> = { codex: "Codex", grok: "Grok" };

/** The fixed words for why no account of a row drew. */
// i18n-exempt: served to a crewmate model
const REFUSAL_WORDS: Record<ImageGenerationRow, Record<ImageRefusal, string>> = {
  codex: {
    off: "Codex is off under Image generation in Settings > Intelligence",
    none: "no Codex account is connected and on on this computer",
    format: "Codex cannot make this picture",
    free: "the Codex plan here is a Free plan, which makes no pictures",
    plan: "the Codex plan here does not include image generation",
    unread: "the Codex allowance has not been read",
    spent: "the Codex allowance is spent and Keep going on credits is off",
  },
  grok: {
    off: "Grok is off under Image generation in Settings > Intelligence",
    none: "no Grok subscription is connected and on on this computer",
    format:
      "Grok makes only JPEG pictures with no transparent background, so it can make this one only with a .jpg path and no transparent background",
    free: "the Grok subscription here makes no pictures",
    plan: "xAI refused pictures for the Grok subscription here",
    unread:
      "the Grok allowance has not been read yet, and Grok pictures are made only while it shows credits left",
    spent: "the Grok allowance is spent",
  },
};

/** The fixed words for why no account drew: every row's reason, leaving out a row with no account while another says more. */
function refusalWords(
  choice: ImageGenerationChoice,
  accounts: readonly ImageAccount[],
  needs: ImageNeeds,
): string {
  const reasons = imageRefusals(choice, accounts, needs);
  // i18n-exempt: served to a crewmate model
  if (reasons.every(({ reason }) => reason === "off"))
    return "Image generation is off in Settings > Intelligence";
  // i18n-exempt: served to a crewmate model
  if (reasons.every(({ reason }) => reason === "none"))
    return "no Codex account or Grok subscription is connected and on on this computer";
  return reasons
    .filter(({ reason }) => reason !== "none")
    .map(({ row, reason }) => REFUSAL_WORDS[row][reason])
    .join("; ");
}

/** The fixed words for accounts that may draw but none of which could be signed in here. */
// i18n-exempt: served to a crewmate model
const UNBOUND_WORDS = "no account here that makes pictures could be signed in";

/** The fixed words for a home that could not be asked for the switch. */
// i18n-exempt: served to a crewmate model
const UNREACHABLE_WORDS =
  "the computer that holds the Image generation switches could not be asked, so nothing was sent";

/** The fixed words for a failure a picture request met, by the service that met it. */
function failureWords(row: ImageGenerationRow, failure: ImageFailure): string {
  const name = SERVICE_NAMES[row];
  // i18n-exempt: served to a crewmate model
  const company = row === "codex" ? "OpenAI" : "xAI";
  // i18n-exempt: served to a crewmate model
  const words: Record<ImageFailure, string> = {
    refused: `${company} declined this prompt or its reference pictures; change them and try again`,
    limited: `the ${name} plan is limited for now; try again later`,
    unsupported:
      row === "codex"
        ? "the Codex backend did not accept the picture request"
        : "xAI did not accept the picture request; change the prompt or its reference pictures and try again",
    plan:
      row === "codex"
        ? "the Codex plan does not include image generation"
        : "xAI refused pictures for this Grok subscription",
    "no-picture": `${name} answered without making a picture`,
    timeout: "the picture took longer than 5 minutes",
    stopped: "the call was stopped",
    failed: "the picture request failed",
  };
  return words[failure];
}

/** The fixed words for a picture that came back in another format than the one asked. */
function wrongFormatWords(row: ImageGenerationRow, format: PictureFormat): string {
  // i18n-exempt: served to a crewmate model
  return `${SERVICE_NAMES[row]} answered with something that is not a ${format === "png" ? "PNG" : "JPEG"} picture`;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const named = (path: string) => JSON.stringify(oneLine(path));

function failed(text: string): ToolOutput & { isError: true } {
  // i18n-exempt: served to a crewmate model
  return { text: `generate_image made nothing: ${text}.`, isError: true };
}

/** The picture's answer: where it went, with what, its size and transparency, and the picture itself. */
function madeAnswer(
  shown: string,
  row: ImageGenerationRow,
  format: PictureFormat,
  bytes: Buffer,
  picture: string,
): ToolOutput & { isError?: true } {
  const read = readPicture(bytes);
  const facts = format === "png" ? pngFacts(bytes) : undefined;
  // i18n-exempt: served to a crewmate model
  const kind = format === "png" ? "PNG" : "JPEG";
  const size = read ? `${read.size.width} x ${read.size.height} ${kind}` : kind;
  // i18n-exempt: served to a crewmate model
  const alpha = facts
    ? facts.transparent
      ? ", with transparent pixels"
      : ", fully opaque"
    : format === "jpg"
      ? ", fully opaque"
      : "";
  return {
    // i18n-exempt: served to a crewmate model
    text: `generate_image made ${named(shown)} with ${SERVICE_NAMES[row]}: ${size}${alpha}. Look at it before you use it; for a change, call again with it as a reference and a new path.`,
    images: [{ mimeType: format === "png" ? "image/png" : "image/jpeg", data: picture }],
  };
}

/** One call: never throws; nothing is sent when the call is refused. */
export async function generateImage(
  options: ImageServiceOptions,
  caller: ImageCaller,
  input: GenerateImageInput,
  signal?: AbortSignal,
): Promise<ToolOutput & { isError?: true }> {
  const prompt = input.prompt.trim();
  // i18n-exempt: served to a crewmate model
  if (!prompt) return failed("the prompt is empty");
  const references = input.references ?? [];
  if (references.length > MAX_REFERENCES)
    // i18n-exempt: served to a crewmate model
    return failed(`name at most ${MAX_REFERENCES} reference pictures`);
  const background = input.background ?? "auto";
  const target = await pictureTarget(input.path, caller.cwd, caller.roots);
  if ("problem" in target) return failed(`${named(input.path)} ${PATH_WORDS[target.problem]}`);
  if (background === "transparent" && target.format !== "png")
    // i18n-exempt: served to a crewmate model
    return failed("a transparent background needs a .png path");
  const images = [];
  let referenceBytes = 0;
  for (const reference of references) {
    const read = await readReference(reference, caller.cwd, caller.roots);
    if ("problem" in read) return failed(`${named(reference)} ${PATH_WORDS[read.problem]}`);
    referenceBytes += read.bytes;
    images.push(read.image);
  }
  if (overReferenceBound(referenceBytes))
    // i18n-exempt: served to a crewmate model
    return failed(`the reference pictures together are larger than ${MAX_REFERENCE_MB} MB`);
  const needs: ImageNeeds = {
    png: target.format === "png",
    transparent: background === "transparent",
  };
  const readChoice = async () => {
    try {
      return await options.choice();
    } catch {
      return undefined;
    }
  };
  let choice = await readChoice();
  if (!choice) return failed(UNREACHABLE_WORDS);
  let accounts = await options.accounts();
  const order = imageAccountsToTry(choice, accounts, needs, caller.own);
  if (order.length === 0) return failed(refusalWords(choice, accounts, needs));
  let last: { row: ImageGenerationRow; failure: ImageFailure } | undefined;
  // A Codex account with no Codex model in use passes the call to the next
  // account, as one with no session factory does; these words stand only when
  // nothing else drew.
  let noCodexModel = false;
  for (const [index, candidate] of order.entries()) {
    // The switches and the accounts are read again before each later
    // request, so a switch turned off or an allowance spent meanwhile stops it.
    if (index > 0) {
      choice = await readChoice();
      if (!choice) return failed(UNREACHABLE_WORDS);
      accounts = await options.accounts();
    }
    const now = accounts.find((account) => account.id === candidate.id);
    if (!now || !imageAccountDraws(choice, now, needs)) continue;
    const binding = await options.bind(now).catch(() => undefined);
    if (binding?.backend !== "pi") continue;
    let outcome: { picture?: string; failure?: ImageFailure; usage?: FmUsage };
    let model: { provider: string; id: string };
    if (now.row === "grok") {
      model = { provider: GROK_PROVIDER_ID, id: GROK_IMAGE_MODEL };
      outcome = await (options.runGrok ?? runGrokImage)(
        { runtime: binding.runtime, ...(options.grokUrl ? { url: options.grokUrl } : {}) },
        { prompt, references: images, size: input.size ?? "auto" },
        signal,
      );
    } else {
      const open = options.open;
      if (!open) continue;
      const codexModel = await options.model();
      if (!codexModel) {
        noCodexModel = true;
        continue;
      }
      model = codexModel;
      const ran = await (options.run ?? runCodexImage)(
        {
          open,
          runtime: binding.runtime,
          accountId: now.id,
          machine: LOCAL_MACHINE_ID,
          owner: caller.taskId,
          model,
          cwd: caller.cwd,
        },
        {
          prompt,
          references: images,
          size: input.size ?? "auto",
          background,
          format: target.format,
        },
        signal,
      );
      const usage = ran.usage ? usageFromMessage({ usage: ran.usage }) : undefined;
      outcome = {
        ...(ran.picture ? { picture: ran.picture } : {}),
        ...(ran.failure ? { failure: ran.failure } : {}),
        ...(usage ? { usage } : {}),
      };
    }
    if (outcome.usage)
      options.recordUsage({
        taskId: caller.taskId,
        accountId: now.id,
        model,
        usage: outcome.usage,
      });
    if (outcome.picture) {
      const bytes = Buffer.from(outcome.picture, "base64");
      if (readPicture(bytes)?.format.extension !== target.format)
        return failed(wrongFormatWords(now.row, target.format));
      if (!(await writeNewFile(target.path, bytes)))
        return failed(`${named(input.path)} ${PATH_WORDS.exists}`);
      return madeAnswer(input.path, now.row, target.format, bytes, outcome.picture);
    }
    const failure = outcome.failure ?? "no-picture";
    last = { row: now.row, failure };
    if (failure === "plan") options.onPlanRefused?.(now);
    // Only a limit passes the call to the next account; any other failure is the picture's own.
    if (failure !== "limited" || signal?.aborted) break;
  }
  if (last) return failed(failureWords(last.row, last.failure));
  // i18n-exempt: served to a crewmate model
  if (noCodexModel) return failed("no Codex model is in use");
  // No request went out: say why as the switches and accounts last read stand,
  // or, when they would still draw, that none of them could be signed in.
  return failed(
    imageAccountsToTry(choice, accounts, needs).length > 0
      ? UNBOUND_WORDS
      : refusalWords(choice, accounts, needs),
  );
}

/**
 * One computer's accounts as `generate_image` reads them, from the newest
 * allowance reading this computer holds: each Codex account on or off, its
 * plan, whether its allowance is spent and whether it keeps going on
 * credits; and each Grok subscription sign-in on or off, whether its meter's
 * shared credits window was read and whether those credits are spent. A
 * Grok API-key sign-in is left out: xAI bills its pictures in dollars.
 */
export function imageAccountsOf(
  accounts: readonly {
    id: string;
    providerId: string;
    enabled: boolean;
    kind?: "subscription_oauth" | "api_key";
  }[],
  quota: Pick<QuotaSnapshotView, "providers"> | null | undefined,
  now: number,
): ImageAccount[] {
  return accounts.flatMap((account): ImageAccount[] => {
    const row: QuotaProviderView | undefined = quota?.providers.find(
      (each) => each.accountId === account.id,
    );
    if (account.providerId === CODEX_PROVIDER_ID) {
      const remaining = effectiveFromProvider(row, now).effectivePercentRemaining;
      return [
        {
          id: account.id,
          row: "codex",
          enabled: account.enabled,
          ...(row?.plan ? { plan: row.plan } : {}),
          spent: remaining !== undefined && remaining <= 0,
          // Keep going on credits as the reading's stamp gives it, as routing reads
          // it: the stamp drops the switch once the provider refused the account.
          onCredits: answersOnCredits(row),
        },
      ];
    }
    if (account.providerId === GROK_PROVIDER_ID && account.kind === "subscription_oauth") {
      // A held (stale) reading counts as none, as routing reads it: the pool may
      // have run out since, and past it xAI draws prepaid credit.
      const credits = routingRow(row, now)?.windows.find(
        (window) => window.id === GROK_CREDITS_WINDOW,
      );
      const left = credits?.percentRemaining;
      const remaining = effectiveFromProvider(row, now).effectivePercentRemaining;
      return [
        {
          id: account.id,
          row: "grok",
          enabled: account.enabled,
          spent: left === undefined || left <= 0 || (remaining !== undefined && remaining <= 0),
          onCredits: false,
          metered: left !== undefined,
        },
      ];
    }
    return [];
  });
}
