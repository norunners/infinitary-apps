import { mkdirSync, rmSync } from "node:fs";
import { ACP_AUTH_REQUIRED, AcpConnection, AcpError, isRecord } from "./acpConnection";
import { modelChoiceOf, type OfferedModel } from "./acpReading";
import {
  buildAgyFolderLaunch,
  dropAgyOwnSignInLink,
  hasAntigravityTokenFile,
  linkAgyOwnSignIn,
} from "./antigravityFolder";

/**
 * Whether the installed Antigravity is already signed in, asked of the
 * program itself over its own protocol (INF-8539's approved plan,
 * docs/antigravity-client.md "Signing in"): `initialize`, then
 * `session/new` with no tool servers, then `session/close`, and the program
 * is stopped. No prompt is sent, so nothing of the plan is spent, and the
 * program runs in a folder the app owns (`--gemini-dir`), never the
 * person's own Antigravity folder, so their rules, hooks and servers stay
 * out.
 *
 * Only an opened session counts as signed in. The program answers a
 * missing, expired or revoked sign-in with the protocol's `auth_required`
 * (-32000); that, the time limit, an exit or any other answer is not signed
 * in, and the caller runs the program's own sign-in instead.
 */

/** How long the whole check may take, the program's start included. */
export const SIGN_IN_CHECK_MS = 20_000;

export type SignInCheck =
  | {
      signedIn: true;
      /** The plan tier the program named (`_meta.antigravity.tier.name`), when it named one. */
      tier?: string;
      /** The models the opened session offered. */
      offered: OfferedModel[];
    }
  | { signedIn: false; why: "signed-out" | "timed-out" | "stopped" | "other" };

export type SignInCheckOptions = {
  /** The program and its leading arguments; the check adds `acp --gemini-dir <folder>`. */
  program: { command: string; args: readonly string[] };
  env: NodeJS.ProcessEnv;
  /** The app-owned folder the program reads as its home; removed after the check unless `keepFolder`. */
  folder: string;
  /** When true, runs against an account's own folder with file-token storage forced and checks the token file first. */
  ownFolder?: boolean;
  /**
   * When true, runs on agy's own sign-in while Antigravity keeps one
   * account: the folder's token path links to agy's own token file when agy
   * keeps one (`linkAgyOwnSignIn`), and no file-token switch is passed.
   */
  agyOwnSignIn?: boolean;
  /** Which folder launcher kind is running (`sign-in-check` by default). */
  launcherKind?: "sign-in-check" | "offer-check";
  /** When true, keeps `folder` in place after the check instead of removing it. */
  keepFolder?: boolean;
  clientVersion: string;
  waitMs?: number;
  signal?: AbortSignal;
};

/** The protocol version the app speaks, as `antigravitySession.ts` does. */
const ACP_PROTOCOL_VERSION = 1;

export async function checkSignIn(options: SignInCheckOptions): Promise<SignInCheck> {
  const { folder } = options;
  if (options.ownFolder && !hasAntigravityTokenFile(folder)) {
    return { signedIn: false, why: "signed-out" };
  }
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (options.agyOwnSignIn && !options.ownFolder) linkAgyOwnSignIn(folder, options.env);
  } catch {
    return { signedIn: false, why: "other" };
  }
  const launch = options.ownFolder
    ? buildAgyFolderLaunch({
        kind: options.launcherKind ?? "sign-in-check",
        baseArgs: options.program.args,
        geminiDir: folder,
        env: options.env,
      })
    : {
        args: [...options.program.args, "acp", "--gemini-dir", folder],
        env: options.env,
      };
  const acp = new AcpConnection(
    {
      command: options.program.command,
      args: launch.args,
      cwd: folder,
      env: launch.env,
    },
    // The check answers no question the program asks: it runs nothing.
    async () => {
      throw new AcpError(-32601, "Infinitary only checks the sign-in here.");
    },
  );
  let timedOut = false;
  const stop = () => void acp.close(500);
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, options.waitMs ?? SIGN_IN_CHECK_MS);
  timer.unref?.();
  options.signal?.addEventListener("abort", stop, { once: true });
  try {
    await acp.request("initialize", {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "infinitary", title: "Infinitary", version: options.clientVersion },
    });
    const opened = await acp.request("session/new", { cwd: folder, mcpServers: [] });
    if (!isRecord(opened) || typeof opened.sessionId !== "string" || !opened.sessionId) {
      return { signedIn: false, why: "other" };
    }
    // The session opened: that is the answer. Closing it is good manners,
    // and a program that refuses or never answers the close changes nothing.
    await acp.request("session/close", { sessionId: opened.sessionId }, 2_000).catch(() => {});
    const tier = tierOf(opened);
    return {
      signedIn: true,
      ...(tier ? { tier } : {}),
      offered: modelChoiceOf(opened).offered,
    };
  } catch (caught) {
    if (timedOut) return { signedIn: false, why: "timed-out" };
    if (caught instanceof AcpError && caught.code === ACP_AUTH_REQUIRED) {
      return { signedIn: false, why: "signed-out" };
    }
    return { signedIn: false, why: acp.alive ? "other" : "stopped" };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
    await acp.close(500);
    if (options.agyOwnSignIn && !options.ownFolder) dropAgyOwnSignInLink(folder);
    if (!options.keepFolder) {
      // Only the program's answer decides. A folder something still holds,
      // such as a helper the stopped program started or, on Windows, a
      // process working in it, stays for the next check to reuse.
      try {
        rmSync(folder, { recursive: true, force: true });
      } catch {}
    }
  }
}

/** The plan tier a `session/new` answer names, as the program 1.5.20 names it. */
function tierOf(opened: Record<string, unknown>): string | undefined {
  const meta = isRecord(opened._meta) ? opened._meta : undefined;
  const antigravity = isRecord(meta?.antigravity) ? meta.antigravity : undefined;
  const tier = isRecord(antigravity?.tier) ? antigravity.tier : undefined;
  const name = typeof tier?.name === "string" ? tier.name.trim() : "";
  return name || undefined;
}
