import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parsePairingLink } from "@shared/devices";
import type { JoinAtOptions, JoinAtRefusal, LinkAtAnswer } from "@shared/joinByAddress";
import {
  COMPUTER_LINK_COMMAND,
  COMPUTER_LINK_NONE,
  type ComputerLinkNone,
  readComputerLinkAnswer,
} from "@shared/phoneLink";
import {
  parseRemoteLoginAddress,
  type RemoteLoginReach,
  type RemoteLoginRefusal,
  type RemoteLoginStage,
  remoteLoginWords,
} from "@shared/remoteLogin";
import { hostPlatform } from "../platform";
import { readStandIns } from "../standIns";
import { readHostKey, resolveDestination, signInUser } from "./hostKey";
import { sameHostKey } from "./hostTrust";
import { writePrivate } from "./identity";
import { PairingHostTrust } from "./pairingHostTrust";
import { runSsh, SSH_FAILED, SSH_OPTIONS, type SshProgram, systemSsh } from "./ssh";
import { type PasswordMethod, passwordMethods, placeOwnKey } from "./sshPassword";
import { sshRefusal } from "./sshRefusal";

/**
 * A refusal, with the two lines the feed said.
 * The message is those lines, one per line, so Settings can show them apart.
 */
export class RemoteLoginRefusedError extends Error {
  constructor(
    readonly refusal: RemoteLoginRefusal,
    readonly lines: readonly [string, string],
    message: string = lines.join("\n"),
    /** The change there may already have happened, so it is not tried again. */
    readonly uncertain = false,
    /** The step an `unreachable` refusal stopped at, when known. */
    readonly reach?: RemoteLoginReach,
  ) {
    super(message);
    this.name = "RemoteLoginRefusedError";
  }
}

/** The yeses and the key Infinitary's own SSH signs in with (`PairingHostTrust`). */
export type SignInTrust = Pick<
  PairingHostTrust,
  | "rememberedHost"
  | "hostTrustCannotBeRead"
  | "rememberHost"
  | "hostTrustOptions"
  | "sshOptions"
  | "ownSshKey"
  | "ownKeyPlacedAt"
>;

/** What a sign-in says of its steps: in the feed for the core, nowhere for a join. */
export type SignInStep = {
  say(stage: RemoteLoginStage, text: string): unknown;
  warn(refusal: RemoteLoginRefusal): void;
  refuse(refusal: RemoteLoginRefusal, at?: { reach?: RemoteLoginReach }): never;
};

const LOOK_TIMEOUT_MS = 90_000;

/**
 * Join by its address on a computer with no first mate of its own
 * (docs/view.md, "Joining by its address"): its yeses and own key in
 * `dataDir`'s `sign-in/`, made the first time a join asks, and a
 * development run's ssh stand-in, so a test never signs in with this
 * computer's own ssh; a packaged app reads none.
 */
export function shellSignIn(
  dataDir: string,
  packaged: boolean,
  remoteAccessSignal?: () => AbortSignal,
): () => AddressSignIn {
  let made: AddressSignIn | null = null;
  return () => {
    const standIn = readStandIns(packaged, process.env).ssh;
    made ??= new AddressSignIn({
      ssh: {
        ...(standIn ? { program: standIn, args: [] } : systemSsh()),
        ...(remoteAccessSignal ? { remoteAccessSignal } : {}),
      },
      trust: shellSignInTrust(join(dataDir, "sign-in"), (text) =>
        console.warn(`[sign-in] ${text}`),
      ),
    });
    return made;
  };
}

/**
 * The yeses and own key of a computer with no first mate of its own, kept
 * in `dir`, which the shell alone writes: the same files a core keeps in
 * its devices folder, read once here.
 */
export function shellSignInTrust(dir: string, onProblem: (text: string) => void): SignInTrust {
  const trust = new PairingHostTrust(
    dir,
    (file, value) => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(dir, 0o700);
      writePrivate(join(dir, file), `${JSON.stringify(value, null, 2)}\n`);
    },
    onProblem,
  );
  trust.load();
  return trust;
}

/**
 * Signing in to a computer by its address with the person's own SSH, or
 * the password asked once to let Infinitary's own key in (docs/devices.md,
 * "Your yes on the check line" and "The password, once"), and asking it for
 * a one-use link (docs/view.md, "Joining by its address"). Whoever builds it
 * hands in the store of yeses and the key it is the one writer of: the
 * core its devices folder's, and a computer with no first mate of its own
 * the shell's sign-in folder.
 */
export class AddressSignIn {
  constructor(
    private readonly options: {
      ssh: SshProgram;
      trust: SignInTrust;
      /** Backstop: a quiet connection already ends within a minute. */
      lookTimeoutMs?: number;
    },
  ) {}

  /**
   * One step of asking the computer at `text` for a link: its check line
   * asked first, then the password where the person's own key is not let
   * in, then the one fixed command (`COMPUTER_LINK_COMMAND`). Nothing is
   * written to the feed, and nothing is installed or started there. It
   * comes with the host the person's SSH resolved the address to, which the
   * join dials first; a link for `self`, this first mate's own pin, is
   * refused.
   */
  async linkAt(text: string, options: JoinAtOptions, self: string | null): Promise<LinkAtAnswer> {
    const address = parseRemoteLoginAddress(text);
    if (!address) return { refused: "not-an-address" };
    // Only a program that reads it hears where it could not reach.
    const refused = (refusal: JoinAtRefusal, reach: RemoteLoginReach | undefined) =>
      options.reach && reach ? { refused: refusal, reach } : { refused: refusal };
    const step = quietStep(address);
    try {
      const gated = await this.confirmHost(address, options.confirm);
      if ("asks" in gated) return gated;
      if ("refusal" in gated) return refused(gated.refusal, gated.reach);
      const signed = await this.withPassword(address, options.password, step, () =>
        this.askLink(address),
      );
      if ("asks" in signed) return signed;
      if ("keyStop" in signed) return { refused: signed.keyStop };
      const asked = signed.ran;
      if ("refusal" in asked) return refused(asked.refusal, asked.reach);
      if ("none" in asked) return { refused: linkNoneRefusal(asked.none) };
      let key: string;
      try {
        key = parsePairingLink(asked.link).key;
      } catch {
        return { refused: "no-link" };
      }
      if (key === self) return { refused: "self" };
      const where = await resolveDestination(this.options.ssh, address);
      return { link: asked.link, host: where?.host ?? null };
    } catch (error) {
      if (error instanceof RemoteLoginRefusedError) return refused(error.refusal, error.reach);
      throw error;
    }
  }

  /**
   * Runs `attempt` signed in with the person's own SSH. Where that computer
   * did not let their key in, the password asked once lets Infinitary's own
   * key in and `attempt` runs again; a Windows PC asks no password yet.
   */
  async withPassword<R extends object>(
    address: string,
    password: string | undefined,
    step: SignInStep,
    attempt: () => Promise<R>,
  ): Promise<
    | { ran: R }
    | { asks: "password"; address: string; user?: string; wrong?: true }
    | { keyStop: "password-off" | "key-refused" | "key-not-taken" }
  > {
    const keyRefused = (ran: R): ran is R & { methods?: PasswordMethod[] | null } =>
      "refusal" in ran && ran.refusal === "key-refused";
    let ran = await attempt();
    if (!keyRefused(ran)) return { ran };
    const methods = ran.methods ?? null;
    if (methods?.length === 0) return { keyStop: "password-off" };
    if (hostPlatform() === "win32") return { keyStop: "key-refused" };
    const user = await signInUser(this.options.ssh, address);
    const question = { asks: "password" as const, address, ...(user ? { user } : {}) };
    if (!password) return question;
    const letIn = await this.letIn(address, methods, password, step);
    if (letIn === "wrong") return { ...question, wrong: true };
    ran = await attempt();
    if (keyRefused(ran)) return { keyStop: "key-not-taken" };
    return { ran };
  }

  /** One run of the fixed command there: its answer, or why SSH did not sign in. */
  async askLink(
    address: string,
  ): Promise<
    | ReturnType<typeof readComputerLinkAnswer>
    | { refusal: RemoteLoginRefusal; methods?: PasswordMethod[] | null; reach?: RemoteLoginReach }
  > {
    const ran = await runSsh({
      ...this.sshFor(address),
      command: COMPUTER_LINK_COMMAND,
      timeoutMs: this.options.lookTimeoutMs ?? LOOK_TIMEOUT_MS,
    });
    if (ran.code === SSH_FAILED) {
      const refusal = sshRefusal(ran.stderr);
      if (refusal === "key-refused") return { refusal, methods: passwordMethods(ran.stderr) };
      return this.refusedOver(address, refusal);
    }
    return readComputerLinkAnswer(ran.stdout);
  }

  /**
   * Lets Firstmate's own key in there with that user's password, typed once,
   * only to the Mac whose check line is remembered (`placeOwnKey`). The
   * password is held as bytes for this one run and zeroed after it, whatever
   * happened. `wrong` is said in the feed and asked again; anything else
   * that stops it is the add's refusal.
   */
  async letIn(
    address: string,
    methods: PasswordMethod[] | null,
    typed: string,
    step: SignInStep,
  ): Promise<"placed" | "wrong"> {
    const password = Buffer.from(typed, "utf8");
    const trust = this.options.trust;
    try {
      const trusted = trust.hostTrustOptions(address);
      if (!trusted || !trust.rememberedHost(address)) return step.refuse("host-unknown");
      let key: Awaited<ReturnType<SignInTrust["ownSshKey"]>>;
      try {
        key = await trust.ownSshKey();
      } catch {
        return step.refuse("failed");
      }
      step.say("reaching", remoteLoginWords.lettingIn(address));
      const outcome = await placeOwnKey({
        ssh: this.options.ssh,
        address,
        trusted,
        methods,
        publicLine: key.publicLine,
        password,
        timeoutMs: this.options.lookTimeoutMs ?? LOOK_TIMEOUT_MS,
      });
      if (outcome === "wrong") {
        step.warn("password-wrong");
        return "wrong";
      }
      if (outcome === "off") return step.refuse("password-off");
      if (outcome === "other-system") return step.refuse("other-system");
      if (outcome !== "placed") {
        const refused = await this.refusedOver(address, outcome.refusal);
        return step.refuse(refused.refusal, refused.reach ? { reach: refused.reach } : {});
      }
      try {
        trust.ownKeyPlacedAt(address);
      } catch {
        return step.refuse("failed");
      }
      return "placed";
    } finally {
      password.fill(0);
    }
  }

  /**
   * An SSH refusal from `address`, with the step it could not reach the
   * computer at: sending once Infinitary began to go there; signing in, at
   * the port the person's SSH settings resolve unless a proxy stands
   * between, when a key read came first, as one does before every sign-in
   * to a computer whose key is remembered; no step otherwise.
   */
  async refusedOver(
    address: string,
    refusal: RemoteLoginRefusal,
    sending = false,
  ): Promise<{ refusal: RemoteLoginRefusal; reach?: RemoteLoginReach }> {
    if (refusal !== "unreachable") return { refusal };
    if (sending) return { refusal, reach: { step: "send" } };
    if (!this.options.trust.rememberedHost(address)) return { refusal };
    const where = await resolveDestination(this.options.ssh, address);
    return {
      refusal,
      reach: where && !where.proxied ? { step: "sign-in", port: where.port } : { step: "sign-in" },
    };
  }

  /**
   * The check line, before any sign-in. A Mac this Mac has not checked is
   * asked; a yes that matches the line just read is remembered; a Mac that
   * answers unlike a remembered yes is refused. Nothing is signed in to
   * either way.
   */
  async confirmHost(
    address: string,
    confirm: string | undefined,
  ): Promise<
    | { ok: true }
    | { asks: "confirm"; address: string; line: string }
    | { refusal: RemoteLoginRefusal; reach?: RemoteLoginReach }
  > {
    const trust = this.options.trust;
    if (trust.hostTrustCannotBeRead()) return { refusal: "failed" };
    const live = await readHostKey(this.options.ssh, address);
    if ("refusal" in live) return live;
    const remembered = trust.rememberedHost(address);
    if (remembered)
      return sameHostKey(remembered, live) ? { ok: true } : { refusal: "host-changed" };
    if (confirm === undefined) return { asks: "confirm", address, line: live.line };
    if (confirm !== live.line) return { refusal: "host-changed" };
    try {
      trust.rememberHost(address, live);
    } catch {
      return { refusal: "failed" };
    }
    return { ok: true };
  }

  /**
   * The ssh to start, checking the remembered key when there is one, and
   * offering Firstmate's own key first where it is let in.
   */
  sshFor(address: string): { ssh: SshProgram; address: string; options?: readonly string[] } {
    const extra = this.options.trust.sshOptions(address);
    return {
      ssh: this.options.ssh,
      address,
      ...(extra ? { options: [...SSH_OPTIONS, ...extra] } : {}),
    };
  }
}

/** A join's steps, which write no feed line: a refusal only stops it. */
function quietStep(address: string): SignInStep {
  return {
    say: () => undefined,
    warn: () => undefined,
    refuse: (refusal, at = {}) => {
      const said = remoteLoginWords.refused(refusal, { address, doing: "add", reach: at.reach });
      throw new RemoteLoginRefusedError(refusal, said, undefined, false, at.reach);
    },
  };
}

function linkNoneRefusal(none: ComputerLinkNone): JoinAtRefusal {
  switch (none) {
    case COMPUTER_LINK_NONE.notOpen:
      return "not-open";
    case COMPUTER_LINK_NONE.tooOld:
      return "too-old";
    case COMPUTER_LINK_NONE.noCurl:
      return "no-curl";
    case COMPUTER_LINK_NONE.controls:
      return "controls";
    default:
      return "no-link";
  }
}
