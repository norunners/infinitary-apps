import { createHash, type KeyObject, verify } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { request } from "node:https";
import { join } from "node:path";
import {
  POLICY_KEY_RULES,
  type PolicyAddressProblem,
  type PolicyAddressSourceOf,
  type PolicyRules,
} from "@shared/managedPolicy";
import { z } from "zod";
import { computerRoots } from "../trustedRoots";
import { type PolicyAddressConfig, sourceOf } from "./readPolicy";

/**
 * A policy address (docs/managed-policy.md, "A policy address"): an HTTPS
 * address a source on the computer names, serving a policy signed with one
 * of the Ed25519 keys that source pins. Each computer reads it at its start
 * and every `policyRefreshMinutes`, keeps the last copy it accepted in the
 * app's data, and applies that copy as one more source in the strictest
 * merge, or the address as an unreadable source when it has no good copy.
 */

/** The longest a read may take, from its connection to its last byte. */
export const POLICY_ADDRESS_TIMEOUT_MS = 10_000;
/** The largest answer read; a longer one is not a policy. */
export const POLICY_ANSWER_BYTES_MAX = 1024 * 1024;
/** How soon a read is tried again while the address has no good copy and gave no answer. */
export const POLICY_ADDRESS_RETRY_MS = 60_000;
/** The folder under the app's data where each address's last good copy is kept. */
export const POLICY_ADDRESS_FOLDER = "policy-address";
/** Node's timers hold at most this many milliseconds. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** The User-Agent a read sends: the app and its version, and nothing about the computer or person. */
export function policyUserAgent(version: string | undefined): string {
  return version ? `Infinitary/${version}` : "Infinitary";
}

/** What one read of the address brought. */
export type AddressAnswer =
  | { kind: "copy"; body: string }
  | { kind: "redirect" }
  | { kind: "too-large" }
  | { kind: "no-answer" };

export type AddressFetch = (
  address: string,
  options: { userAgent: string },
) => Promise<AddressAnswer>;

/**
 * One GET of the address: no cookie or identity of any kind, the app's
 * version as its User-Agent, certificates checked against this computer's
 * trusted list, redirects refused, and the whole read held to ten seconds.
 * It sends no conditional header such as If-None-Match: an ETag is a token
 * the server chooses, so echoing it back could tell computers apart.
 * A status other than 200 or a redirect, and any failure to connect, is no
 * answer.
 */
export const fetchPolicyAddress: AddressFetch = (address, { userAgent }) =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (answer: AddressAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outgoing.destroy();
      resolve(answer);
    };
    const outgoing = request(
      new URL(address),
      {
        method: "GET",
        agent: false,
        ca: computerRoots(),
        headers: {
          accept: "application/json",
          "user-agent": userAgent,
        },
      },
      (incoming) => {
        const status = incoming.statusCode ?? 0;
        if (status >= 300 && status < 400) return finish({ kind: "redirect" });
        if (status !== 200) return finish({ kind: "no-answer" });
        const chunks: Buffer[] = [];
        let length = 0;
        incoming.on("data", (chunk: Buffer) => {
          length += chunk.length;
          if (length > POLICY_ANSWER_BYTES_MAX) return finish({ kind: "too-large" });
          chunks.push(chunk);
        });
        incoming.on("end", () =>
          finish({ kind: "copy", body: Buffer.concat(chunks).toString("utf8") }),
        );
        incoming.on("error", () => finish({ kind: "no-answer" }));
      },
    );
    const timer = setTimeout(() => finish({ kind: "no-answer" }), POLICY_ADDRESS_TIMEOUT_MS);
    timer.unref();
    outgoing.on("error", () => finish({ kind: "no-answer" }));
    outgoing.end();
  });

/** The address's answer: the policy's bytes in base64, and an Ed25519 signature over them. */
const signedCopySchema = z.object({ policy: z.string(), signature: z.string() });
export type SignedCopy = z.infer<typeof signedCopySchema>;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** A policy copy that was accepted: its keys, its serial and when it stops holding. */
export type AcceptedCopy = {
  copy: SignedCopy;
  values: Record<string, unknown>;
  serial: number;
  /** Milliseconds since the epoch, or null for a copy with no `expires`. */
  expires: number | null;
};

/**
 * Whether a copy may be applied: one of the pinned keys signed exactly its
 * policy bytes, those bytes are a JSON object with a whole `serial` of 0 or
 * more and an optional ISO `expires`, the serial is not below the last one
 * accepted (`floor`), and it has not expired. Every other key is the
 * policy's.
 */
export function acceptCopy(
  text: string,
  keys: readonly KeyObject[],
  floor: number | null,
  now: number,
): AcceptedCopy | { problem: PolicyAddressProblem } {
  let copy: SignedCopy;
  try {
    copy = signedCopySchema.parse(JSON.parse(text));
  } catch {
    return { problem: "not-policy" };
  }
  if (!BASE64.test(copy.policy) || !BASE64.test(copy.signature)) return { problem: "not-policy" };
  const bytes = Buffer.from(copy.policy, "base64");
  const signature = Buffer.from(copy.signature, "base64");
  const signed =
    signature.length === 64 &&
    keys.some((key) => {
      try {
        return verify(null, bytes, key, signature);
      } catch {
        return false;
      }
    });
  if (!signed) return { problem: "signature" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { problem: "not-policy" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return { problem: "not-policy" };
  const { serial, expires, ...values } = parsed as Record<string, unknown>;
  if (typeof serial !== "number" || !Number.isSafeInteger(serial) || serial < 0)
    return { problem: "not-policy" };
  let ends: number | null = null;
  if (expires !== undefined) {
    ends = typeof expires === "string" ? Date.parse(expires) : Number.NaN;
    if (!Number.isFinite(ends)) return { problem: "not-policy" };
  }
  if (floor !== null && serial < floor) return { problem: "older-serial" };
  if (ends !== null && ends <= now) return { problem: "expired" };
  return { copy, values, serial, expires: ends };
}

/** The last good copy as kept in the app's data, with when the address last answered. */
const keptSchema = z.object({
  address: z.string(),
  policy: z.string(),
  signature: z.string(),
  answeredAt: z.string().nullable(),
});

/** Where an address's last good copy is kept: a file named for the address. */
export function keptCopyPath(folder: string, address: string): string {
  return join(folder, `${createHash("sha256").update(address).digest("hex").slice(0, 32)}.json`);
}

export type PolicyAddressReaderOptions = {
  config: PolicyAddressConfig;
  /** The app data folder each address's last good copy is kept in; none keeps nothing. */
  folder?: string;
  /** The owning process can refuse or drain a write before releasing its folder. */
  keepWith?: (write: () => Promise<void>) => Promise<void>;
  userAgent: string;
  fetch?: AddressFetch;
  now?: () => number;
  /** Told when what the address comes to changes. */
  changed: () => void;
};

/**
 * One policy address: its last good copy, the last answer, and the reads
 * that keep it current. The one writer of its kept copy.
 */
export class PolicyAddressReader<T extends PolicyRules = typeof POLICY_KEY_RULES> {
  private held: AcceptedCopy | null = null;
  private answeredAt: string | null = null;
  private refused: PolicyAddressProblem | null = null;
  private answered = false;
  private reading: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  private expiry: NodeJS.Timeout | undefined;
  private stopped = false;
  private readonly fetch: AddressFetch;
  private readonly now: () => number;

  constructor(
    private readonly options: PolicyAddressReaderOptions,
    private readonly rules: T = POLICY_KEY_RULES as unknown as T,
  ) {
    this.fetch = options.fetch ?? fetchPolicyAddress;
    this.now = options.now ?? Date.now;
  }

  get config(): PolicyAddressConfig {
    return this.options.config;
  }

  /** Whether a copy applies now: accepted, not refused since and not expired. */
  holdsGoodCopy(): boolean {
    return (
      this.refused === null &&
      this.held !== null &&
      (this.held.expires === null || this.held.expires > this.now())
    );
  }

  /**
   * The kept copy, if one is there and a key pinned now signed it: a copy
   * no pinned key signed is not held, and its serial is not trusted as the
   * floor either. A signed copy past its expiry is held but not applied, so
   * the address reads as expired rather than as having no copy, and its
   * serial stays the floor.
   */
  async load(): Promise<void> {
    const folder = this.options.folder;
    if (!folder) return;
    let kept: z.infer<typeof keptSchema>;
    try {
      kept = keptSchema.parse(
        JSON.parse(await readFile(keptCopyPath(folder, this.config.address), "utf8")),
      );
    } catch {
      return;
    }
    if (kept.address !== this.config.address) return;
    this.answeredAt = kept.answeredAt;
    const accepted = acceptCopy(
      JSON.stringify({ policy: kept.policy, signature: kept.signature }),
      this.config.keys,
      null,
      Number.NEGATIVE_INFINITY,
    );
    if ("problem" in accepted) return;
    this.held = accepted;
    this.armExpiry();
  }

  /** Reads the address once; reads never overlap. */
  read(): Promise<void> {
    if (this.reading) return this.reading;
    this.reading = this.readOnce().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  /**
   * Reads now, and again every `refreshMinutes`; while the address has no
   * good copy and gave no answer, a read is tried each minute instead.
   */
  start(): void {
    void this.read();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.expiry) clearTimeout(this.expiry);
  }

  /** The address as a source: its applied copy's keys, or unreadable with why. */
  source(): PolicyAddressSourceOf<T> {
    const base = {
      kind: "address" as const,
      location: this.config.address,
      serial: this.held?.serial ?? null,
      answeredAt: this.answeredAt,
    };
    const unreadable = (problem: PolicyAddressProblem): PolicyAddressSourceOf<T> => ({
      ...base,
      state: "unreadable",
      values: {},
      unknownKeys: [],
      unknownValues: [],
      problem,
    });
    if (this.refused) return unreadable(this.refused);
    if (!this.held) return unreadable("no-copy");
    if (this.held.expires !== null && this.held.expires <= this.now()) return unreadable("expired");
    const read = sourceOf("file", this.config.address, this.held.values, this.rules, false);
    // A signed key of the wrong kind is refused as any source's would be.
    if (read.state === "unreadable") return unreadable("not-policy");
    return {
      ...base,
      state: "read",
      values: read.values,
      unknownKeys: read.unknownKeys,
      unknownValues: read.unknownValues,
    };
  }

  private async readOnce(): Promise<void> {
    const answer = await this.fetch(this.config.address, { userAgent: this.options.userAgent });
    if (this.stopped) return;
    const before = JSON.stringify(this.source());
    this.answered = answer.kind !== "no-answer";
    if (this.answered) this.answeredAt = new Date(this.now()).toISOString();
    if (answer.kind === "redirect") this.refused = "redirect";
    else if (answer.kind === "too-large") this.refused = "not-policy";
    else if (answer.kind === "copy") {
      const accepted = acceptCopy(
        answer.body,
        this.config.keys,
        this.held?.serial ?? null,
        this.now(),
      );
      if ("problem" in accepted) this.refused = accepted.problem;
      else {
        this.refused = null;
        this.held = accepted;
        this.armExpiry();
      }
    }
    if (this.answered) await this.keep();
    if (this.stopped) return;
    this.schedule();
    if (JSON.stringify(this.source()) !== before) this.options.changed();
  }

  /** Writes the last good copy, and when the address last answered, beside the app's data. */
  private async keep(): Promise<void> {
    const folder = this.options.folder;
    if (!folder || !this.held) return;
    const path = keptCopyPath(folder, this.config.address);
    const kept: z.infer<typeof keptSchema> = {
      address: this.config.address,
      policy: this.held.copy.policy,
      signature: this.held.copy.signature,
      answeredAt: this.answeredAt,
    };
    const write = async () => {
      try {
        await mkdir(folder, { recursive: true });
        await writeFile(`${path}.next`, JSON.stringify(kept), { mode: 0o600 });
        await rename(`${path}.next`, path);
      } catch (error) {
        console.warn(`[policy] could not keep the copy of a policy address: ${String(error)}`);
      }
    };
    await (this.options.keepWith ? this.options.keepWith(write) : write());
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    const ms =
      !this.answered && !this.holdsGoodCopy()
        ? POLICY_ADDRESS_RETRY_MS
        : this.config.refreshMinutes * 60_000;
    this.timer = setTimeout(() => void this.read(), ms);
    this.timer.unref();
  }

  /** At the held copy's expiry, the address becomes unreadable without waiting for a read. */
  private armExpiry(): void {
    if (this.expiry) clearTimeout(this.expiry);
    const ends = this.held?.expires;
    if (ends === null || ends === undefined) return;
    const wait = ends - this.now();
    if (wait <= 0) return;
    this.expiry = setTimeout(
      () => {
        if (this.stopped) return;
        if (ends - this.now() > 0) return this.armExpiry();
        this.options.changed();
      },
      Math.min(wait + 1, LONGEST_TIMER_MS),
    );
    this.expiry.unref();
  }
}

/** Whether two configurations name the same address with the same keys and refresh. */
export function sameConfig(a: PolicyAddressConfig, b: PolicyAddressConfig): boolean {
  return (
    a.address === b.address &&
    a.refreshMinutes === b.refreshMinutes &&
    a.keys.length === b.keys.length &&
    a.keys.every((key) => b.keys.some((other) => other.equals(key)))
  );
}
