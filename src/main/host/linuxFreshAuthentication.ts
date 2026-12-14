import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { SecretsDesktop } from "@shared/secrets";
import { hostPlatform } from "../../core/platform";
import type { FreshAuthentication } from "../../core/secrets/approvals";
import { changeable } from "../../core/secrets/recipient";

/**
 * Fresh system authentication on Linux (docs/secrets.md, "Trusted
 * approvals"): polkit asks the person, through their desktop's own
 * authentication agent, to confirm with their password for the action
 * `app.infinitary.secrets.approve`, whose policy keeps no confirmation
 * (`auth_self`, never `auth_self_keep`). Only polkit's yes - pkcheck's exit 0 -
 * confirms; no agent, a dismissed dialog, a policy that is not installed, or
 * any failure approves nothing. The computer counts as able to confirm only
 * where polkit would ask this process's session at all, and where that
 * session has an authentication agent to ask through.
 *
 * pkcheck, pkaction and busctl run only from a system folder this user cannot
 * change, with an environment of their own, so neither a program on the
 * person's search path nor a system bus address in their shell's startup
 * files can answer in polkit's place.
 */
export const POLKIT_ACTION = "app.infinitary.secrets.approve";

/** Where distributions install polkit's commands: most in /usr/bin, NixOS in its system profile. */
const SYSTEM_FOLDERS = ["/usr/bin", "/run/current-system/sw/bin"];
/** No search path of the person's and no bus address: pkcheck finds the system bus itself. */
const POLKIT_ENV: NodeJS.ProcessEnv = {
  PATH: "/usr/bin:/bin",
  LANG: "C.UTF-8",
};

/** Where a probe's registration points; nothing serves it, and polkit drops it when busctl exits. */
// i18n-exempt: a D-Bus object path, never shown
const PROBE_PATH = "/app/infinitary/AgentProbe";
/** polkit's own fixed words when a session already has an agent; it gives this refusal no other code. */
// i18n-exempt: polkit's error text, matched and never shown
const AGENT_EXISTS = "An authentication agent already exists for the given subject";

/** busctl is optional: without it the agent check cannot run, and the session counts as it did before the check. */
export type PolkitPrograms = {
  pkcheck: string;
  pkaction: string;
  busctl?: string;
};

/**
 * `programs` names the commands outright - for the composition root that
 * already resolved them, or a test's stand-ins; otherwise they are looked up
 * in the system folders and trusted only as root's, unchangeable by this user.
 */
export function createLinuxFreshAuthentication(
  programs?: PolkitPrograms,
): FreshAuthentication | undefined {
  if (hostPlatform() !== "linux") return undefined;
  let resolved: Promise<PolkitPrograms | undefined> | undefined;
  const polkit = () => {
    resolved ??= programs ? Promise.resolve(programs) : trustedPolkit();
    return resolved;
  };
  return {
    available: async () => {
      const found = await polkit();
      const subject = await thisProcess();
      if (!found || !subject) return false;
      // pkaction prints the action's id when polkit has it and nothing on
      // standard output when not. Its exit code cannot tell: before polkit
      // 0.111, such as Ubuntu 22.04's 0.105, it exits 1 after printing it.
      const listed = await run(found.pkaction, ["--action-id", POLKIT_ACTION]);
      if (!listed.stdout.split("\n").includes(POLKIT_ACTION)) return false;
      // Without --allow-user-interaction pkcheck shows no dialog: exit 2 says
      // a password would confirm this process (a local active session, where
      // the policy says auth_self), exit 0 that a local rule already allows
      // it. A remote desktop, an SSH start, an inactive session or a process
      // outside every session gets exit 1 - the policy's "no" - and a press
      // there could only come back unconfirmed.
      const code = await exitCode(found.pkcheck, [
        "--action-id",
        POLKIT_ACTION,
        "--process",
        subject,
      ]);
      if (code === 0) return true;
      if (code !== 2) return false;
      // Exit 2 says a password would confirm, but polkit asks for it only
      // through an authentication agent registered for the session; a console
      // or a desktop with none answers a press with exit 2 again, unconfirmed.
      return (await sessionAgent(found.busctl)) !== "none";
    },
    confirm: async () => {
      const found = await polkit();
      const subject = await thisProcess();
      if (!found || !subject) return false;
      const code = await exitCode(found.pkcheck, [
        "--action-id",
        POLKIT_ACTION,
        "--process",
        subject,
        // Ordinary app processes cannot supply polkit details. The trusted app
        // card names the exact use; the installed policy supplies the native message.
        "--allow-user-interaction",
      ]);
      return code === 0;
    },
  };
}

async function trustedPolkit(): Promise<PolkitPrograms | undefined> {
  for (const folder of SYSTEM_FOLDERS) {
    const pkcheck = await trustedProgram(join(folder, "pkcheck"));
    const pkaction = await trustedProgram(join(folder, "pkaction"));
    if (pkcheck && pkaction) return { pkcheck, pkaction, busctl: await trustedBusctl() };
  }
  return undefined;
}

async function trustedBusctl(): Promise<string | undefined> {
  for (const folder of SYSTEM_FOLDERS) {
    const busctl = await trustedProgram(join(folder, "busctl"));
    if (busctl) return busctl;
  }
  return undefined;
}

/**
 * Whether the session polkit would ask for this process has an authentication
 * agent. polkit offers no way to read that, but it refuses to register a
 * second agent for a session with its own fixed words, so the check asks it
 * to register one: refused with those words, an agent is there; accepted,
 * there is none, and the registration ends when busctl exits a moment later,
 * having served nothing. The session is logind's `auto`, the caller's own or
 * else the user's display session, which is how polkit finds a process's
 * session, and polkit refuses a session that is not the caller's. Anything
 * else - no busctl, no logind, another refusal - is `unknown`.
 *
 * A desktop agent that starts in that moment is refused, as it would be beside
 * any other agent; polkit's request in that moment finds no agent to ask,
 * which is the case the check found.
 */
async function sessionAgent(busctl: string | undefined): Promise<"agent" | "none" | "unknown"> {
  if (!busctl) return "unknown";
  const session = await run(busctl, [
    "--system",
    "get-property",
    "org.freedesktop.login1",
    "/org/freedesktop/login1/session/auto",
    "org.freedesktop.login1.Session",
    // i18n-exempt: a D-Bus property name
    "Id",
  ]);
  const id = /^s "([A-Za-z0-9_-]+)"$/.exec(session.stdout.trim())?.[1];
  if (session.code !== 0 || !id) return "unknown";
  const registered = await run(busctl, [
    "--system",
    "call",
    "org.freedesktop.PolicyKit1",
    "/org/freedesktop/PolicyKit1/Authority",
    "org.freedesktop.PolicyKit1.Authority",
    "RegisterAuthenticationAgent",
    "(sa{sv})ss",
    "unix-session",
    "1",
    "session-id",
    "s",
    id,
    "C",
    PROBE_PATH,
  ]);
  if (registered.code === 0) return "none";
  return registered.stderr.includes(AGENT_EXISTS) ? "agent" : "unknown";
}

// i18n-exempt: logind's D-Bus names, never shown
const LOGIND = "org.freedesktop.login1";

/**
 * Why the person's own desktop at this computer is out of polkit's reach,
 * read from logind without a prompt (docs/secrets.md, "On a computer that
 * cannot confirm you"): `none` where logind lists no seat that can show a
 * desktop, as on a computer with no screen or only a text console, and
 * `remote` where the session polkit asks for this process - logind's `auto`,
 * as `sessionAgent` reads it - is remote, as an SSH login or a remote
 * desktop is. A seat that shows a desktop with a local session, or any
 * reading logind does not answer, is undefined. `busctl` names the command
 * outright for a test's stand-in; otherwise it is found as `available` finds it.
 */
export function linuxDesktop(busctl?: string): () => Promise<SecretsDesktop | undefined> {
  let resolved: Promise<string | undefined> | undefined;
  return async () => {
    resolved ??= busctl ? Promise.resolve(busctl) : trustedBusctl();
    const program = await resolved;
    if (!program) return undefined;
    const listed = await run(program, [
      "--system",
      "call",
      LOGIND,
      "/org/freedesktop/login1",
      "org.freedesktop.login1.Manager",
      "ListSeats",
    ]);
    const seats = listed.code === 0 ? seatPaths(listed.stdout) : undefined;
    if (!seats) return undefined;
    let graphical = false;
    for (const seat of seats) {
      const can = await busBoolean(program, seat, "org.freedesktop.login1.Seat", "CanGraphical");
      if (can === undefined) return undefined;
      if (can) {
        graphical = true;
        break;
      }
    }
    if (!graphical) return "none";
    const remote = await busBoolean(
      program,
      "/org/freedesktop/login1/session/auto",
      "org.freedesktop.login1.Session",
      // i18n-exempt: logind's property name, never shown
      "Remote",
    );
    return remote ? "remote" : undefined;
  };
}

/**
 * The seats' object paths from busctl's answer to `ListSeats`, as
 * `a(so) 1 "seat0" "/org/freedesktop/login1/seat/seat0"`: its count, then
 * each seat's id and path. Undefined when the pairs do not add up to it.
 */
function seatPaths(answer: string): string[] | undefined {
  const head = /^a\(so\) (\d+)/.exec(answer.trim());
  if (!head) return undefined;
  const paths = [...answer.matchAll(/"[^"]*" "(\/org\/freedesktop\/login1\/seat\/[^"]+)"/g)].map(
    (pair) => pair[1] ?? "",
  );
  return paths.length === Number(head[1]) ? paths : undefined;
}

/** A logind boolean property as busctl prints it (`b true`), undefined when it does not answer one. */
async function busBoolean(
  busctl: string,
  path: string,
  face: string,
  property: string,
): Promise<boolean | undefined> {
  const read = await run(busctl, ["--system", "get-property", LOGIND, path, face, property]);
  const value = /^b (true|false)$/.exec(read.stdout.trim())?.[1];
  return read.code !== 0 || !value ? undefined : value === "true";
}

/** The program's real path when root owns it and this user can change neither it nor a folder above it. */
export async function trustedProgram(path: string): Promise<string | undefined> {
  try {
    const real = await realpath(path);
    const facts = await stat(real);
    if (!facts.isFile() || facts.uid !== 0 || (facts.mode & 0o111) === 0) return undefined;
    return (await changeable(real)) ? undefined : real;
  } catch {
    return undefined;
  }
}

/**
 * polkit's subject: this process by id, start time and user, so the answer
 * cannot be meant for another process that later takes the same id.
 */
async function thisProcess(): Promise<string | undefined> {
  try {
    const stat = await readFile(`/proc/${process.pid}/stat`, "utf8");
    // The command name sits in parentheses and may hold spaces; the fields after it start at field 3.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const startTime = fields[22 - 3];
    const uid = process.getuid?.();
    if (!startTime || !/^\d+$/.test(startTime) || uid === undefined) return undefined;
    return `${process.pid},${startTime},${uid}`;
  } catch {
    return undefined;
  }
}

/** The command's exit code; a command that could not start, or ended by a signal, answers -1. */
async function exitCode(program: string, args: string[]): Promise<number> {
  return (await run(program, args)).code;
}

function run(
  program: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(program, args, { env: POLKIT_ENV }, (error, stdout, stderr) => {
      const code = !error ? 0 : typeof error.code === "number" ? error.code : -1;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}
