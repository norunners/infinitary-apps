import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  createLinuxFreshAuthentication,
  POLKIT_ACTION,
  type PolkitPrograms,
  trustedProgram,
} from "./linuxFreshAuthentication";

// Intent: INF-1105 - fresh system authentication for a human Allow on Linux
// (docs/secrets.md, "Trusted approvals"): only polkit's own yes confirms, and
// nothing the person's agents can write - a program on the search path, a
// bus address in the environment - answers in its place.

/**
 * Records the request, rejects polkit's privileged-only details, prints
 * `stdout`, then answers with `code`.
 */
function standIn(dir: string, name: string, code: number, stdout = ""): string {
  const path = join(dir, name);
  writeFileSync(
    path,
    // INF-1109's real non-root probe returned 127 before any prompt when the
    // app supplied --detail. Keep that observed refusal in this command fixture.
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${path}.args"\nenv > "${path}.env"\nfor arg in "$@"; do [ "$arg" != --detail ] || exit 127; done\nprintf '%s' '${stdout}'\nexit ${code}\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

/**
 * `pkaction --action-id` as real polkit answers it, measured by INF-8342 with
 * the package's policy installed: polkitd 124 (Ubuntu 24.04) prints the
 * action's id and exits 0, polkitd 0.105 (Ubuntu 22.04) prints it and exits 1,
 * and both print nothing on standard output and exit 1 for an action they do
 * not have.
 */
const PKACTION = {
  polkit124: { code: 0, stdout: `${POLKIT_ACTION}\n` },
  polkit0105: { code: 1, stdout: `${POLKIT_ACTION}\n` },
  missing: { code: 1, stdout: "" },
} as const;
type PkactionAnswer = (typeof PKACTION)[keyof typeof PKACTION];

function polkit(
  check: number,
  action: PkactionAnswer = PKACTION.polkit124,
): { dir: string; programs: PolkitPrograms } {
  const dir = scratchDir("secrets-polkit-");
  return {
    dir,
    programs: {
      pkcheck: standIn(dir, "pkcheck", check),
      pkaction: standIn(dir, "pkaction", action.code, action.stdout),
    },
  };
}

/** polkitd's refusal, as busctl prints it, when the session already has an agent. */
const AGENT_EXISTS_WORDS =
  "Call failed: An authentication agent already exists for the given subject";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("polkit commands the app trusts", () => {
  it("trusts root's system program and refuses one this user could change", async () => {
    expect(await trustedProgram("/bin/sh")).toBeDefined();
    const { programs } = polkit(0);
    expect(await trustedProgram(programs.pkcheck)).toBeUndefined();
    expect(await trustedProgram(join(scratchDir("secrets-polkit-"), "missing"))).toBeUndefined();
  });
});

describe.skipIf(process.platform !== "linux")("Linux fresh authentication", () => {
  it("confirms only on polkit's yes, for this one process, with an environment of its own", async () => {
    vi.stubEnv("DBUS_SYSTEM_BUS_ADDRESS", "unix:path=/tmp/an-agents-bus");
    const { programs } = polkit(0);
    const system = createLinuxFreshAuthentication(programs);
    expect(await system?.confirm("Use Staging deploy token for deploy.sh")).toBe(true);
    const args = readFileSync(`${programs.pkcheck}.args`, "utf8").trim().split("\n");
    expect(args).toEqual([
      "--action-id",
      POLKIT_ACTION,
      "--process",
      expect.stringMatching(new RegExp(`^${process.pid},\\d+,${process.getuid?.()}$`)),
      "--allow-user-interaction",
    ]);
    const env = readFileSync(`${programs.pkcheck}.env`, "utf8");
    expect(env).not.toContain("DBUS_SYSTEM_BUS_ADDRESS");
    expect(env).toContain("PATH=/usr/bin:/bin\n");
  });

  // pkcheck's answers: not authorized, no agent to ask, dismissed, and an error.
  it.each([1, 2, 3, 127])("approves nothing when pkcheck answers %i", async (code) => {
    const { programs } = polkit(code);
    expect(await createLinuxFreshAuthentication(programs)?.confirm("Use a secret")).toBe(false);
  });

  // Intent: INF-8342 - a package install on polkit 0.105 (Ubuntu 22.04),
  // whose pkaction exits 1 even for an installed action, reads the action as
  // installed, while a missing action still reads as unable to confirm.
  it.each([
    { polkit: "polkitd 124, the action installed", action: PKACTION.polkit124, can: true },
    { polkit: "polkitd 0.105, the action installed", action: PKACTION.polkit0105, can: true },
    { polkit: "the action missing", action: PKACTION.missing, can: false },
  ])("is available only where polkit knows the app's action: $polkit", async ({ action, can }) => {
    const { programs } = polkit(2, action);
    expect(await createLinuxFreshAuthentication(programs)?.available()).toBe(can);
    expect(readFileSync(`${programs.pkaction}.args`, "utf8").trim().split("\n")).toEqual([
      "--action-id",
      POLKIT_ACTION,
    ]);
  });

  // Intent: INF-7920 - a package install whose session polkit will not ask (a
  // remote desktop, an SSH start, an inactive session) cannot confirm, so it
  // offers no allow that comes back unconfirmed. The exits are real polkit's
  // dialog-less answers measured by INF-8328 on Debian 12 and Ubuntu 22.04: 2
  // ("requires authentication and -u wasn't passed") in the local session or
  // a user service under it, 1 ("Not authorized") over SSH, in a remote
  // session or outside every session.
  it.each([
    [2, true],
    [0, true],
    [1, false],
    [127, false],
  ])(
    "asks polkit without a dialog whether this session could confirm: exit %i is %s",
    async (code, can) => {
      const { programs } = polkit(code);
      expect(await createLinuxFreshAuthentication(programs)?.available()).toBe(can);
      const args = readFileSync(`${programs.pkcheck}.args`, "utf8").trim().split("\n");
      expect(args).toEqual([
        "--action-id",
        POLKIT_ACTION,
        "--process",
        expect.stringMatching(new RegExp(`^${process.pid},\\d+,${process.getuid?.()}$`)),
      ]);
    },
  );

  // Intent: INF-8536 - a local session polkit would ask but that has no
  // authentication agent (a console, or a desktop that runs none) cannot
  // confirm either: polkit answers a press there with exit 2, unconfirmed, so
  // it offers no allow. The busctl answers are real polkitd 122's on Debian 12
  // in a tty1 session with and without a session agent registered.
  describe("a session polkit would ask", () => {
    /** Answers logind's session id, then polkit's registration with `exit` and `stderr`. */
    function busctl(dir: string, exit: number, stderr = ""): string {
      const path = join(dir, "busctl");
      writeFileSync(
        path,
        `#!/bin/sh\nprintf '%s\\n' "$@" >> "${path}.args"\nenv > "${path}.env"\n` +
          `[ "$2" = get-property ] && { echo 's "7"'; exit 0; }\n` +
          `printf '%s\\n' '${stderr}' >&2\nexit ${exit}\n`,
      );
      chmodSync(path, 0o755);
      return path;
    }

    it.each([
      {
        session: "with an agent, polkit refuses a second one",
        exit: 1,
        stderr: AGENT_EXISTS_WORDS,
        can: true,
      },
      {
        session: "with no agent, polkit takes the check's own",
        exit: 0,
        stderr: "",
        can: false,
      },
      {
        session: "when polkit refuses for another reason",
        exit: 1,
        stderr: "Call failed: Cannot determine session the caller is in",
        can: true,
      },
    ])("$session: can confirm is $can", async ({ exit, stderr, can }) => {
      vi.stubEnv("DBUS_SYSTEM_BUS_ADDRESS", "unix:path=/tmp/an-agents-bus");
      const { dir, programs } = polkit(2);
      const withBus = { ...programs, busctl: busctl(dir, exit, stderr) };
      expect(await createLinuxFreshAuthentication(withBus)?.available()).toBe(can);
      const args = readFileSync(`${withBus.busctl}.args`, "utf8").trim().split("\n");
      expect(args).toEqual([
        "--system",
        "get-property",
        "org.freedesktop.login1",
        "/org/freedesktop/login1/session/auto",
        "org.freedesktop.login1.Session",
        "Id",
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
        "7",
        "C",
        "/app/infinitary/AgentProbe",
      ]);
      expect(readFileSync(`${withBus.busctl}.env`, "utf8")).not.toContain(
        "DBUS_SYSTEM_BUS_ADDRESS",
      );
    });

    it("needs no agent where a local rule already allows it", async () => {
      const { dir, programs } = polkit(0);
      const withBus = { ...programs, busctl: busctl(dir, 0) };
      expect(await createLinuxFreshAuthentication(withBus)?.available()).toBe(true);
      expect(existsSync(`${withBus.busctl}.args`)).toBe(false);
    });
  });

  it("never runs a polkit command from the person's search path", async () => {
    const { dir, programs } = polkit(0);
    vi.stubEnv("PATH", `${dir}:${process.env.PATH ?? ""}`);
    const system = createLinuxFreshAuthentication();
    // The runner has no policy for the app's action, so the real polkit, where present, says no.
    expect(await system?.confirm("Use a secret")).toBe(false);
    expect(await system?.available()).toBe(false);
    expect(existsSync(`${programs.pkcheck}.args`)).toBe(false);
    expect(existsSync(`${programs.pkaction}.args`)).toBe(false);
  });
});
