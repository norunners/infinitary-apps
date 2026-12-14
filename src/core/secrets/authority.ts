import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { RemoteApprovals, type RemoteDecision } from "./approvals";
import {
  type CustodyRead,
  canonical,
  type RootKeys,
  type SecretCustody,
  sha256,
  writePrivateFile,
} from "./custody";
import { validRef } from "./vault";

export type RuleEffect = "never" | "ask" | "allow";

/**
 * One saved rule. `operation` is the operation key of a prepared recipient
 * (`recipient.ts`): the bound program, its snapshot digests, arguments, working
 * folder, variable mapping and delivery. Never and Ask may name no operation
 * (every use of that secret); Allow always names one - there is no wildcard Allow.
 */
export type Rule = {
  id: string;
  effect: RuleEffect;
  secret: string;
  operation?: string;
  /** The run in words, as its approval card named it (`runWords`); the page shows it, and it is never parsed. */
  note?: string;
};

/**
 * A device enrolled to approve from elsewhere (docs/secrets.md, "Remote
 * decisions"): a public key held for this purpose alone (P-256, or
 * the RSA-2048 key Windows Hello holds on a Windows PC), not the
 * device's paired-view identity. `generation` rises on every re-enrollment so
 * a decision signed under an older enrollment is refused.
 */
export type ApprovalDevice = {
  device: string;
  label: string;
  generation: number;
  /** SPKI DER, base64. */
  publicKey: string;
  /**
   * The paired device whose request offered this key, so Settings -> Devices
   * shows its switch and signed removals require that authenticated caller.
   * Pairing alone grants nothing without the enrolled key; older keys omit it.
   */
  paired?: string;
  /**
   * The paired computer that controls the home whose system confirmed this
   * device's setting up, while the home could not confirm the person
   * (docs/secrets.md, "Setting up from a computer that controls it"); absent
   * when the home confirmed it itself.
   */
  confirmedOn?: string;
};

/** The protected record that produces authority: rules, approval devices and the home they bind to. */
export type Authority = {
  /** This enforcing home. A remote decision names it, so it cannot be replayed at another. */
  home: string;
  revision: number;
  rules: Rule[];
  devices: ApprovalDevice[];
};

export type Evaluation = { effect: RuleEffect; matched: string[] };

type Head = { revision: number; digest: string };
type Stored = { authority: Authority; mac: string };

// Only this process can still finish its native writes. Reopening an owner
// is not restarting that writer; keep its candidate until the head confirms it.
const pendingWrites = new Set<string>();

/**
 * The authority record (docs/secrets.md, "Protected rules"). Its check is
 * keyed by custody and its head - revision and digest - lives in custody too,
 * so an agent-written file, an edited one or an older valid one is refused:
 * rules then answer `tampered` and every use is unavailable until the captain
 * restores a backup or starts over, each under fresh authentication (owned by
 * ProtectedSecrets). Saving writes the next record, moves the head, then
 * renames, so an interruption leaves one record that matches the head.
 */
export class ProtectedAuthority {
  /** A lost reply or failed rename needs reopening, never another save over the pending record. */
  private uncertain = false;
  private constructor(
    private readonly dir: string,
    private readonly keys: RootKeys,
    private readonly custody: SecretCustody,
    private current: Authority,
  ) {}

  static async load(
    dir: string,
    keys: RootKeys,
    custody: SecretCustody,
  ): Promise<ProtectedAuthority | "tampered" | "locked" | "unavailable"> {
    let head: CustodyRead;
    try {
      head = await custody.read("authority-head");
    } catch {
      return "unavailable";
    }
    if (head.kind === "locked" || head.kind === "unavailable") return head.kind;
    const file = join(dir, "authority.json");
    const next = join(dir, "authority.next.json");
    const stored = await readStored(file);
    if (head.kind === "absent") {
      // A first open: no head was ever stored. A record without a head was not
      // written here. A pending record may still acquire its native head
      // after a lost response; absence now is not a definite write refusal.
      if (stored !== undefined || (await exists(file))) return "tampered";
      if (await exists(next)) {
        if (pendingWrites.has(await realpath(dir))) return "unavailable";
        // A prior process stopped before committing the first authority.
        // Do not replay that candidate; initialize a new, empty authority.
        await rm(next);
      }
      const fresh: Authority = { home: randomUUID(), revision: 0, rules: [], devices: [] };
      const authority = new ProtectedAuthority(dir, keys, custody, fresh);
      return (await authority.write(fresh)) === "stored" ? authority : "unavailable";
    }
    let expected: Head;
    try {
      expected = JSON.parse(head.bytes.toString("utf8")) as Head;
    } catch {
      return "tampered";
    }
    const matches = (candidate: Stored | undefined) =>
      candidate !== undefined &&
      keys.verify("authority", canonical(candidate.authority), candidate.mac) &&
      candidate.authority.revision === expected.revision &&
      sha256(canonical(candidate.authority)) === expected.digest &&
      validAuthority(candidate.authority);
    const pending = await readStored(next);
    if (matches(stored)) {
      if (await exists(next)) {
        if (pendingWrites.has(await realpath(dir))) return "unavailable";
        // The prior writer has stopped and the readable head still commits
        // this record. Drop its unconfirmed successor, never retry its save.
        await rm(next);
      }
      return new ProtectedAuthority(dir, keys, custody, (stored as Stored).authority);
    }
    if (matches(pending)) {
      await rename(next, file);
      pendingWrites.delete(await realpath(dir));
      return new ProtectedAuthority(dir, keys, custody, (pending as Stored).authority);
    }
    return "tampered";
  }

  get authority(): Authority {
    return structuredClone(this.current);
  }

  /** What the captain approves before a save: the digest of the next revision. */
  proposal(next: Pick<Authority, "rules" | "devices">): { authority: Authority; digest: string } {
    const authority: Authority = {
      home: this.current.home,
      revision: this.current.revision + 1,
      rules: next.rules,
      devices: next.devices,
    };
    return { authority, digest: sha256(canonical(authority)) };
  }

  /** The challenge is held by its Settings question, separately from use approvals. */
  removal(
    next: Pick<Authority, "rules" | "devices">,
    paired: string,
    expires: number,
    now: () => number,
  ) {
    const current = this.current;
    if (!paired || !current.devices.some((device) => device.paired === paired)) return undefined;
    if (
      next.rules.length + next.devices.length !==
        current.rules.length + current.devices.length - 1 ||
      !isSubsequence(current.rules, next.rules) ||
      !isSubsequence(current.devices, next.devices)
    )
      return undefined;
    const { authority, digest } = this.proposal(structuredClone(next));
    const request = `authority:${randomUUID()}`;
    const remote = new RemoteApprovals(now);
    const challenge = remote.challenge(request, digest, expires);
    if (!challenge) return undefined;
    return {
      authority,
      challenge: { ...challenge, request, home: current.home, digest },
      consume: (proof: RemoteDecision | undefined) => {
        if (this.current !== current) return false;
        const devices = this.current.devices.filter((device) => device.paired === paired);
        return !!remote.consume(proof, { home: current.home, request, digest, devices });
      },
    };
  }

  /**
   * A setup a computer that controls the home confirmed (`controller`): the
   * next revision keeps every rule and every other device as they are and
   * adds, or replaces at a higher generation, exactly one device recorded as
   * confirmed on that computer. Undefined for any other change, so this way
   * never removes a device or touches a decision.
   */
  enrollment(
    next: Pick<Authority, "rules" | "devices">,
    controller: string,
  ): { authority: Authority; digest: string } | undefined {
    const current = this.current;
    const added = next.devices.filter(
      (device) => !current.devices.some((kept) => canonical(kept) === canonical(device)),
    );
    const [device] = added;
    if (!controller || added.length !== 1 || !device || device.confirmedOn !== controller)
      return undefined;
    const before = current.devices.find((kept) => kept.device === device.device);
    const others = (devices: readonly ApprovalDevice[]) =>
      devices.filter((one) => one.device !== device.device);
    if (
      canonical(next.rules) !== canonical(current.rules) ||
      canonical(others(next.devices)) !== canonical(others(current.devices)) ||
      device.generation !== (before?.generation ?? 0) + 1
    )
      return undefined;
    return this.proposal(structuredClone(next));
  }

  /** Save a revision the caller has already checked fresh authentication for. */
  async save(authority: Authority): Promise<"stored" | "invalid" | "locked" | "unavailable"> {
    if (authority.home !== this.current.home || authority.revision !== this.current.revision + 1)
      return "invalid";
    if (!validAuthority(authority)) return "invalid";
    const written = await this.write(authority);
    if (written === "stored") this.current = structuredClone(authority);
    return written;
  }

  /**
   * Never precedes Ask, then Allow; every required secret must pass; no match
   * asks. A run may answer to more than one key (`PreparedRecipient.operations`):
   * a rule naming any of them meets it.
   */
  evaluate(secrets: string[], operation: string | readonly string[]): Evaluation {
    return evaluateRules(this.current.rules, secrets, operation);
  }

  private async write(authority: Authority): Promise<"stored" | "locked" | "unavailable"> {
    if (this.uncertain) throw new Error("Reopen Secrets to reconcile the pending authority write.");
    const text = canonical(authority);
    const stored: Stored = { authority, mac: this.keys.mac("authority", text) };
    const next = join(this.dir, "authority.next.json");
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const home = await realpath(this.dir);
    if (pendingWrites.has(home))
      throw new Error("Reopen Secrets to reconcile the pending authority write.");
    pendingWrites.add(home);
    let attempted = false;
    try {
      await writePrivateFile(next, JSON.stringify(stored));
      attempted = true;
      const moved = await this.custody.write(
        "authority-head",
        Buffer.from(JSON.stringify({ revision: authority.revision, digest: sha256(text) })),
      );
      if (moved !== "stored") {
        await rm(next, { force: true });
        pendingWrites.delete(home);
        return moved;
      }
      await rename(next, join(this.dir, "authority.json"));
      pendingWrites.delete(home);
      return "stored";
    } catch (error) {
      this.uncertain = attempted;
      if (!attempted) pendingWrites.delete(home);
      throw error;
    }
  }
}

/** Metadata-only rehearsal and the live check share this one evaluation. */
export function evaluateRules(
  rules: Rule[],
  secrets: string[],
  operation: string | readonly string[],
): Evaluation {
  const keys: readonly string[] = typeof operation === "string" ? [operation] : operation;
  const matched: string[] = [];
  const effects = secrets.map((secret) => {
    const applies = rules.filter(
      (rule) =>
        rule.secret === secret && (rule.operation === undefined || keys.includes(rule.operation)),
    );
    for (const effect of ["never", "ask", "allow"] as const) {
      const hits = applies.filter((rule) => rule.effect === effect);
      if (hits.length > 0) {
        matched.push(...hits.map((rule) => rule.id));
        return effect;
      }
    }
    return "ask" as const;
  });
  const effect: RuleEffect =
    secrets.length === 0
      ? "ask"
      : effects.includes("never")
        ? "never"
        : effects.every((one) => one === "allow")
          ? "allow"
          : "ask";
  return { effect, matched: [...new Set(matched)] };
}

function validAuthority(authority: Authority): boolean {
  const ids = new Set<string>();
  const devices = new Set<string>();
  return (
    typeof authority.home === "string" &&
    authority.home.length > 0 &&
    Number.isInteger(authority.revision) &&
    authority.revision >= 0 &&
    Array.isArray(authority.rules) &&
    authority.rules.every((rule) => {
      const fresh = typeof rule.id === "string" && rule.id.length > 0 && !ids.has(rule.id);
      ids.add(rule.id);
      return (
        fresh &&
        ["never", "ask", "allow"].includes(rule.effect) &&
        validRef(rule.secret) &&
        (rule.operation === undefined || /^[0-9a-f]{64}$/.test(rule.operation)) &&
        (rule.effect !== "allow" || rule.operation !== undefined) &&
        (rule.note === undefined || typeof rule.note === "string")
      );
    }) &&
    Array.isArray(authority.devices) &&
    authority.devices.every((device) => {
      const fresh = typeof device.device === "string" && !devices.has(device.device);
      devices.add(device.device);
      return (
        fresh &&
        device.device.length > 0 &&
        typeof device.label === "string" &&
        Number.isInteger(device.generation) &&
        device.generation > 0 &&
        typeof device.publicKey === "string" &&
        device.publicKey.length > 0 &&
        (device.paired === undefined ||
          (typeof device.paired === "string" && device.paired.length > 0)) &&
        (device.confirmedOn === undefined ||
          (typeof device.confirmedOn === "string" && device.confirmedOn.length > 0))
      );
    })
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readStored(path: string): Promise<Stored | undefined> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as Stored;
    return parsed && typeof parsed === "object" && parsed.authority ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Unchanged members must keep their order and multiplicity as well as their fields. */
function isSubsequence<T>(current: readonly T[], next: readonly T[]): boolean {
  let at = 0;
  for (const member of current) {
    if (at < next.length && canonical(member) === canonical(next[at])) at += 1;
  }
  return at === next.length;
}
