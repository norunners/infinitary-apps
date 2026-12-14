import { writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { BuildIdentity } from "@shared/buildIdentity";
import { runLabelOf } from "@shared/codeNames";
import { settingFrom } from "@shared/envSettings";
import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { localYesAsksTo, UNKNOWN_VERSION } from "@shared/localYes";
import { REMOTE_ACCESS_DISABLED_REASON } from "@shared/managedPolicy";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { someRemoteAllowed } from "@shared/remoteAccess";
import { remotePolicyLine } from "@shared/remoteAccessWords";
import { type WorkOutcome, workOutcomeLine } from "@shared/remoteLogin";
import {
  type ExpectedHome,
  expectedHomeSchema,
  readSshMessage,
  type SshJoin,
  sshJoinSchema,
} from "@shared/sshConnection";
import { browserLookup } from "../browser/connectionGuard";
import { ClaudeAuthBackend } from "../claude/claudeAuth";
import { defaultClaudeConfigDir } from "../claude/claudeQuota";
import { ownComputerName } from "../devices/computerName";
import { thisDeviceUser } from "../devices/deviceUser";
import { homeFinder } from "../devices/findHome";
import { JoinedHome } from "../devices/joinedHome";
import { shellWord } from "../devices/shellWord";
import type { HostCapabilities, HostChildSpawner, HostTaskBrowser } from "../host";
import { hostPlatform } from "../platform";
import { readLocalYes } from "../policy/localYes";
import { askDoor } from "../policy/localYesDoor";
import { createManagedPolicy, type ManagedPolicyOwner } from "../policy/managedPolicy";
import { POLICY_ADDRESS_FOLDER, policyUserAgent } from "../policy/policyAddress";
import type { StandbyLockHost } from "../standby/lock";
import { readStandIns } from "../standIns";
import { createClientTailscaleDialer, isTailscaleEnabledInDir } from "../tailscale/clientDialer";
import { createOrgTelemetry } from "../usageReport/createOrgTelemetry";
import { adoptBundledGit, type BundledGitApp } from "../workspace/bundledGit";
import {
  agentProbe,
  type BackgroundContext,
  linuxReadiness,
  pauseInBackground,
  pauseNewerWork,
  RUN_AGENT_ENV,
  readInstalled,
  resumeInBackground,
  type ServiceManager,
  startInBackground,
  stopUnjoinedTask,
} from "./background";
import { cleanUp } from "./cleanUp";
import { connectFromHome } from "./connect";
import { findTools } from "./found";
import {
  askUpdateFromHome,
  removeFromHome,
  restartFromHome,
  restartInstalled,
  updateFromHome,
} from "./fromHome";
import { linkWorkKinds, workKindsOf } from "./homePlace";
import { fetchedLauncher, type HelperIO, joinHome } from "./join";
import { moveWork } from "./moveWork";
import type { HelperPlace } from "./place";
import { finishRemoval, helperStatus, startHelper, workLog } from "./run";
import { startRunAgent } from "./runAgent";
import { type Launcher, userUnitsDir } from "./serviceLifecycle";
import { runsSourceBuild } from "./sourceBuild";
import { markLegacyWorkTask } from "./windowsTask";
import { helperWords } from "./words";

/**
 * The commands of the app's windowless mode (docs/helper.md), as one
 * function from the words after `work` to an exit code: 0 done, 1 refused
 * or failed, 2 not understood. The main process runs it when the app is
 * started as `<app> work <command>` (src/main/work.ts).
 */

/**
 * What the command reads of this computer: the capabilities it shares with
 * the app's window (`HostCapabilities`), where its keychain is read only on
 * a Mac, and what only the command reads.
 */
export type CliContext = Pick<
  HostCapabilities,
  "mediaProbe" | "typefaceProbe" | "resourceMemory" | "diskDiscovery" | "setAsideProcess"
> &
  Partial<Pick<HostCapabilities, "keychain" | "processesGone">> & {
    /** The desktop notification that asks for the yes at this computer (docs/managed-policy.md, "A yes on this computer"). */
    notifications?: Pick<HostCapabilities["notifications"], "ask">;
    source?: import("../selfSource/resolve").SelfSourceReader;
    version: string;
    /** Which build it runs (`buildIdentityOf`), which its hello tells the home. */
    build?: BuildIdentity;
    /** The folder its app was loaded from: a build of its home's source in its work folder runs from there. */
    appDir?: string;
    /** Where its data lives, and whether it runs from a packaged app. */
    place: HelperPlace;
    /** The app's own git helper, which every git it starts answers a host's sign-in with. */
    gitAskpass?: string;
    /** The app's own automatic fseventsd restart program, on a Mac (`placed/fseventsdAutoRestart.ts`). */
    fseventsdHelper?: string;
    /**
     * Where this build keeps the app's own git (`workspace/bundledGit.ts`),
     * which every git it starts runs, as the app's own does; absent, every
     * git is the one the search path finds.
     */
    appGit?: BundledGitApp;
    /** This computer's own lock for the secrets kept with its copy (`HelperOptions.standbyLock`). */
    standbyLock?: StandbyLockHost;
    /**
     * This computer's browser engine, the process a task's command runs in
     * and the launcher's folder: its tasks' own browsers run here
     * (docs/task-browser.md, "On another computer"). Absent, it keeps none.
     */
    browser?: { host: HostTaskBrowser; spawner: HostChildSpawner; binDir: string };
    /** How this app starts itself, which the background starts again at each login. */
    launcher: Launcher;
    /**
     * The system's service manager - launchctl on a Mac, this user's systemd on
     * Linux - or a development run's stand-in (`INFINITARY_LAUNCHCTL`,
     * `INFINITARY_SYSTEMCTL`); null for a development run whose data a test
     * isolated, or a computer with neither, which sets up nothing in the
     * background.
     */
    serviceManager: ServiceManager | null;
    /**
     * What the background carries of this process's environment: a
     * development run's stand-ins alone, never anything of an installed app's.
     */
    backgroundEnv: Readonly<Record<string, string>>;
    env: NodeJS.ProcessEnv;
    stdin: NodeJS.ReadableStream;
    stdout: NodeJS.WritableStream;
    /** Resolves when the person asks the running process to stop (Ctrl-C, or a service stopping it). */
    stopSignal: () => Promise<void>;
    /**
     * Told the folder the run works from once the one-time move brought the
     * work into this app's own (`moveWork`), so the notes go there.
     */
    workingIn?: (dataDir: string) => void;
  };

function terminalIO(context: CliContext, signal?: AbortSignal): HelperIO {
  const write = (lines: readonly string[]) => {
    for (const line of lines) context.stdout.write(`${line}\n`);
  };
  return {
    say: write,
    ask: (lines, prompt) =>
      new Promise((resolve) => {
        write(lines);
        const reader = createInterface({ input: context.stdin, output: context.stdout });
        const stop = () => reader.close();
        signal?.addEventListener("abort", stop, { once: true });
        // A terminal shows what was typed; piped in, the answer is shown
        // here, so a transcript reads the same either way.
        const echo = (answer: string) => {
          if (!(context.stdin as { isTTY?: boolean }).isTTY) context.stdout.write(`${answer}\n`);
        };
        let answered = false;
        reader.question(prompt, (answer) => {
          answered = true;
          reader.close();
          echo(answer);
          resolve(answer);
        });
        reader.once("close", () => {
          signal?.removeEventListener("abort", stop);
          if (answered) return;
          echo("");
          resolve("");
        });
        if (signal?.aborted) stop();
      }),
  };
}

/**
 * Where this user's background agent lives and how its service manager is
 * asked about it; null when nothing is. Its label follows the folder the
 * work is in (`HelperPlace.folderSpelling`).
 */
function backgroundOf(
  context: CliContext,
  uid: number,
  at: { dataDir: string; spelling: HelperPlace["spelling"] } = {
    dataDir: context.place.dataDir,
    spelling: context.place.folderSpelling,
  },
): BackgroundContext | null {
  if (!context.serviceManager) return null;
  return {
    flavor: context.place.flavor,
    dataDir: at.dataDir,
    spelling: at.spelling,
    homeDir: homedir(),
    uid,
    ...context.serviceManager,
  };
}

/**
 * The words after a command: `--fetched <app>`, the copy of Firstmate the
 * home sent; `--from-home`, started by the home over Remote Login;
 * `--home <pin> --device <id>`, the home and computer the home expects this
 * folder to run work for (`expectedHomeSchema`), both public;
 * `--on-home-mac true|false`, whether this computer runs on the home's own
 * Mac, as the home's list found it; `--ask <version>`, an update's question
 * to the person here before the home installs that version; `--agreed`, the command for another
 * computer asked before it installed this program, or the home's captain
 * did before the home installed it over Remote Login; `--background <file>`,
 * where a joined command learns how its work runs in the background
 * (`InBackground`); and the rest. Null when a flag names nothing, or something it does not take.
 */
function readFlags(rest: readonly string[]): {
  fetched?: string;
  ask?: string;
  background?: string;
  fromHome: boolean;
  agreed: boolean;
  expected?: ExpectedHome;
  onHomeMac?: boolean;
  words: string[];
} | null {
  const words: string[] = [];
  let fetched: string | undefined;
  let ask: string | undefined;
  let background: string | undefined;
  let homeKey: string | undefined;
  let deviceId: string | undefined;
  let onHomeMac: boolean | undefined;
  let fromHome = false;
  let agreed = false;
  for (let index = 0; index < rest.length; index += 1) {
    const word = rest[index] as string;
    if (
      word === "--fetched" ||
      word === "--ask" ||
      word === "--background" ||
      word === "--home" ||
      word === "--device"
    ) {
      const value = rest[index + 1];
      if (!value) return null;
      if (word === "--fetched") fetched = value;
      else if (word === "--ask") ask = value;
      else if (word === "--background") background = value;
      else if (word === "--home") homeKey = value;
      else deviceId = value;
      index += 1;
    } else if (word === "--on-home-mac") {
      const value = rest[index + 1];
      if (value !== "true" && value !== "false") return null;
      onHomeMac = value === "true";
      index += 1;
    } else if (word === "--from-home") fromHome = true;
    else if (word === "--agreed") agreed = true;
    else words.push(word);
  }
  const expected =
    homeKey !== undefined || deviceId !== undefined
      ? expectedHomeSchema.safeParse({ homeKey, deviceId })
      : null;
  if (expected && !expected.success) return null;
  return {
    ...(fetched ? { fetched } : {}),
    ...(ask ? { ask } : {}),
    ...(background ? { background } : {}),
    fromHome,
    agreed,
    ...(expected?.success ? { expected: expected.data } : {}),
    ...(onHomeMac === undefined ? {} : { onHomeMac }),
    words,
  };
}

/**
 * What the home sent on the input's first line over Remote Login, never in
 * an argument: the link, and the private socket its SSH session forwards
 * here for this join (`sshJoinSchema`).
 */
async function readJoin(
  stdin: NodeJS.ReadableStream,
  signal?: AbortSignal,
): Promise<SshJoin | null> {
  return readSshMessage(sshJoinSchema, await readLine(stdin, signal));
}

function readLine(stdin: NodeJS.ReadableStream, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    const reader = createInterface({ input: stdin });
    const stop = () => reader.close();
    signal?.addEventListener("abort", stop, { once: true });
    let answered = false;
    reader.once("line", (line) => {
      answered = true;
      reader.close();
      resolve(line.trim());
    });
    reader.once("close", () => {
      signal?.removeEventListener("abort", stop);
      if (!answered) resolve("");
    });
    if (signal?.aborted) stop();
  });
}

/** The commands that open the work folder. */
const FOLDER_COMMANDS: ReadonlySet<string> = new Set([
  "status",
  "allow",
  "end",
  "join",
  "update",
  "remove",
  "restart",
  "connect",
  "run",
]);

/** The code a run its home restarted ends with: "try again" (`EX_TEMPFAIL`), as an updated command run's. */
const RESTARTED_EXIT = 75;

/** Silence for a person: the home reads only the outcome line. */
const SILENT: HelperIO = { say: () => {}, ask: async () => "" };

export async function runCli(args: readonly string[], context: CliContext): Promise<number> {
  const [command, ...rest] = args;
  if (
    command !== "run" &&
    command !== "join" &&
    !(
      command &&
      ["connect", "update", "restart", "remove"].includes(command) &&
      rest.includes("--from-home")
    )
  )
    return runCommand(args, context);
  const owner = await createManagedPolicy({
    env: context.env,
    standIns: readStandIns(context.place.packaged, context.env),
    address: {
      folder: join(context.place.dataDir, POLICY_ADDRESS_FOLDER),
      userAgent: policyUserAgent(context.version),
      loadOnly: true,
    },
  });
  const service = command === "run" ? readInstalled(context.place.dataDir).service : null;
  const manager = context.serviceManager;
  // Read at each look: a home move or a new join changes which kind this work is.
  const workKinds = () =>
    workKindsOf(new JoinedHome(context.place.dataDir, () => {}).read()?.grant);
  try {
    let installed = command === "run" && rest.length === 1 && rest[0] === "--background";
    if (service && rest.length === 0) {
      installed =
        context.env[RUN_AGENT_ENV] === service.label ||
        context.env.XPC_SERVICE_NAME === service.label;
      if (!installed && manager && "systemctl" in manager && context.env.INVOCATION_ID) {
        const pid = await manager.systemctl([
          "--user",
          "show",
          "--property=MainPID",
          "--value",
          service.label,
        ]);
        installed = pid.ok && pid.output.trim() === String(process.pid);
      }
      if (
        !installed &&
        manager &&
        "schtasks" in manager &&
        !someRemoteAllowed(owner.current().effective, workKinds())
      ) {
        await markLegacyWorkTask(manager.schtasks, service);
      }
    }
    if (!installed) return await runCommand(args, context, owner);
    const stop = context.stopSignal().then(() => true);
    const wrapped = { ...context, stopSignal: () => stop.then(() => {}) };
    let code = 0;
    for (;;) {
      if (!someRemoteAllowed(owner.current().effective, workKinds())) {
        let unwatch: (() => void) | undefined;
        const lifted = new Promise<false>((resolve) => {
          unwatch = owner.subscribe((policy) => {
            if (someRemoteAllowed(policy.effective, workKinds())) resolve(false);
          });
        });
        const stopped = await Promise.race([stop, lifted]);
        unwatch?.();
        if (stopped) return code;
      }
      const runPolicy = owner.remoteAccessSignal(workKinds());
      code = await runCommand(["run"], wrapped, owner);
      if (!runPolicy.aborted) return code;
    }
  } finally {
    owner.stop();
  }
}

async function runCommand(
  args: readonly string[],
  context: CliContext,
  owner?: ManagedPolicyOwner,
): Promise<number> {
  // Before any command looks for git or runs it: a clone, a crewmate's
  // shell, a removal's look at a working copy (docs/helper.md, "Running").
  if (context.appGit) adoptBundledGit(context.appGit, context.env);
  const signal = owner?.remoteAccessSignal(
    workKindsOf(new JoinedHome(context.place.dataDir, () => {}).read()?.grant),
  );
  const io = terminalIO(context, signal);
  const answerHome = (outcome: WorkOutcome): number => {
    context.stdout.write(`${workOutcomeLine(outcome)}\n`);
    return outcome.firstmate === "refused" ? 1 : 0;
  };
  const [command, ...rest] = args;
  const { place } = context;
  // This app's own folder moved to another app's: its work is that app's
  // now, and nothing here opens the copy left behind (docs/helper.md,
  // "Under the other name").
  if (place.retired && command && FOLDER_COMMANDS.has(command)) {
    if (rest.includes("--from-home"))
      return answerHome({ firstmate: "refused", reason: "not-joined" });
    io.say(helperWords.notJoined);
    return 1;
  }
  const refused = () => {
    if (rest.includes("--from-home"))
      return answerHome({ firstmate: "refused", reason: REMOTE_ACCESS_DISABLED_REASON });
    io.say([remotePolicyLine(owner?.current().effective ?? { disableRemoteAccess: true })]);
    return 1;
  };
  if (signal?.aborted) return refused();
  switch (command) {
    case "--version":
    case "version":
      io.say([`Infinitary ${context.version} · contract ${PROTOCOL_VERSION}`]);
      return 0;
    case "status":
      if (rest.length > 0) break;
      io.say([...helperStatus(place.dataDir), ...localYesStatus(place.dataDir)]);
      return 0;
    // The person here answers the yes this computer's policy asks for
    // (docs/managed-policy.md, "A yes on this computer"), through the
    // running work's door, which refuses a program the crew started.
    case "allow":
    case "end": {
      const update = command === "allow" && rest[0] === "--update";
      const named = (update ? rest.slice(1) : rest).join(" ").trim();
      const lines = await answerLocalYes(place.dataDir, command, named, update);
      io.say(lines.words);
      return lines.ok ? 0 : 1;
    }
    case "join": {
      // `--fetched <app>`: a command on another Mac asked first, then got
      // this copy of Firstmate from the home (docs/helper.md, "Joining").
      // `--from-home`: the home sent the copy over Remote Login and the link
      // on the input, on its captain's click; the outcome is for the home.
      const flags = readFlags(rest);
      if (!flags) break;
      const { fetched, fromHome } = flags;
      // Over SSH, an Ubuntu package joins from the program already installed,
      // with no fetched copy. A command still names one word, the link.
      if (fromHome ? flags.words.length !== 0 : flags.words.length !== 1) break;
      const sent = fromHome ? await readJoin(context.stdin, signal) : null;
      if (signal?.aborted) return refused();
      const text = fromHome ? (sent?.link ?? "") : (flags.words[0] ?? "");
      // The link's own address says which kind this work would be, before any dial.
      const linkKinds = linkWorkKinds(text);
      if (owner && linkKinds && !someRemoteAllowed(owner.current().effective, linkKinds))
        return refused();
      const user = userInfo();
      const uid = process.getuid?.() ?? user.uid;
      const background = backgroundOf(context, uid);
      // Windows gives a user no number, so a PC says its identifier instead.
      const joinsAs = await thisDeviceUser({ platform: hostPlatform(), getuid: process.getuid });
      if (!joinsAs) {
        io.say(["Windows did not say which user this is, so it could not join. Try again."]);
        return 1;
      }
      const outcome = await joinHome({
        text,
        platform: hostPlatform(),
        dataDir: place.dataDir,
        io: fromHome ? SILENT : io,
        device: {
          name: await ownComputerName({ packaged: place.packaged, env: context.env }),
          user: joinsAs,
        },
        ...(fetched ? { fetched: { app: fetched } } : {}),
        ...(flags.agreed ? { agreed: true } : {}),
        // The home's captain agreed to leave a home this user runs work for that does not answer.
        ...(sent?.leave ? { leave: true } : {}),
        // Over the home's SSH, every dial with the link goes through the socket it forwards here.
        dial: {
          ...(sent?.socket ? { target: { socket: sent.socket } } : {}),
          ...(signal ? { signal } : {}),
        },
        found: findTools,
        ...(background
          ? {
              background: ({ launcher, app }) =>
                startInBackground(background, {
                  launcher: launcher ?? context.launcher,
                  env: context.backgroundEnv,
                  app,
                }),
              // Finding its home again stops the run the background started first.
              pauseBackground: async () => {
                const { service } = readInstalled(place.dataDir);
                if (!service) return null;
                await pauseInBackground(background, service);
                return () => resumeInBackground(background, service);
              },
            }
          : {}),
        cleanUp: () => cleanUp({ dataDir: place.dataDir, background }),
      });
      if (signal?.aborted) return refused();
      if (fromHome)
        return answerHome(
          outcome.ok
            ? {
                firstmate: "joined",
                background: outcome.background,
                ...(outcome.left ? { left: outcome.left } : {}),
              }
            : { firstmate: "refused", reason: outcome.reason },
        );
      // The command reads this to say what keeps the work on after logout
      // (docs/devices.md, "Joining by a command"); unwritten, it says nothing.
      if (outcome.ok && flags.background) {
        try {
          writeFileSync(flags.background, outcome.background);
        } catch {}
      }
      if (
        outcome.ok &&
        (outcome.background === "unavailable" || outcome.background === "unknown")
      ) {
        const launcher = fetchedLauncher(readInstalled(place.dataDir).app) ?? context.launcher;
        const command = [launcher.executable, ...launcher.args, "work", "run"]
          .map(shellWord)
          .join(" ");
        io.say([`To run work here, start ${command} as ${user.username} and keep it running.`]);
      }
      return outcome.ok ? 0 : 1;
    }
    // The home's own, over Remote Login (docs/helper.md, "Started by the home").
    case "update":
    case "remove":
    case "restart": {
      const flags = readFlags(rest);
      if (!flags?.fromHome || !flags.expected || flags.words.length !== 0) break;
      const uid = process.getuid?.() ?? userInfo().uid;
      const fromHomeContext = {
        dataDir: place.dataDir,
        expected: flags.expected,
        ...(flags.onHomeMac === undefined ? {} : { onHomeMac: flags.onHomeMac }),
        background: backgroundOf(context, uid),
        backgroundEnv: context.backgroundEnv,
        version: context.version,
        ...(owner
          ? { keepsStable: async () => owner.current().effective.updateChannel === "stable" }
          : {}),
        // The running work here asks its person, naming both versions; with none
        // running, nothing here can ask them, and the update waits for a run.
        ...(owner?.current().effective.requireLocalApproval === true
          ? {
              askYes: async () => {
                const asked = await askDoor(place.dataDir, {
                  verb: "update",
                  to: flags.ask ?? context.version ?? UNKNOWN_VERSION,
                });
                if (!asked) return "no-run" as const;
                if (!asked.ok) return "waiting" as const;
                return asked.refusal?.state ?? ("allowed" as const);
              },
            }
          : {}),
      };
      if (command !== "update" && flags.ask !== undefined) break;
      if (command === "restart") {
        if (flags.fetched || flags.onHomeMac !== undefined) break;
        return answerHome(await restartFromHome(fromHomeContext));
      }
      if (command === "update" && flags.ask !== undefined) {
        if (flags.fetched) break;
        return answerHome(await askUpdateFromHome(fromHomeContext));
      }
      if (command === "update" && !flags.fetched)
        return answerHome(await restartInstalled(fromHomeContext, context.launcher));
      return answerHome(
        command === "update" && flags.fetched
          ? await updateFromHome(fromHomeContext, flags.fetched)
          : await removeFromHome(fromHomeContext),
      );
    }
    // The far end of the home's own SSH connection, for as long as it lasts
    // (docs/helper.md, "Through the home's SSH"): it speaks only to the home.
    case "connect": {
      const flags = readFlags(rest);
      if (!flags?.fromHome || !flags.expected || flags.fetched || flags.words.length !== 0) break;
      const uid = process.getuid?.() ?? userInfo().uid;
      const background = backgroundOf(context, uid);
      const ended = await connectFromHome({
        dataDir: place.dataDir,
        expected: flags.expected,
        input: context.stdin,
        output: context.stdout,
        ...(signal ? { signal } : {}),
        agent: (() => {
          const { service } = readInstalled(place.dataDir);
          const probe = background && service ? agentProbe(background, service) : null;
          return async () =>
            probe
              ? probe()
              : background && "systemctl" in background
                ? (await linuxReadiness(background)) === "unavailable"
                  ? "unavailable"
                  : "unknown"
                : "unknown";
        })(),
      });
      return typeof ended === "object" ? 1 : 0;
    }
    case "run": {
      if (rest.length > 0) break;
      const uid = process.getuid?.() ?? userInfo().uid;
      // Work still in an older spelling's folder comes into this app's own
      // first, and the background moves to this app's label with it.
      let dataDir = place.dataDir;
      let folderSpelling = place.folderSpelling;
      if (place.move) {
        const moved = await moveWork({
          place,
          background: (dir, spelling) => backgroundOf(context, uid, { dataDir: dir, spelling }),
          launcher: context.launcher,
          env: context.backgroundEnv,
          deps: {
            platform: hostPlatform(),
            claudeConfigDir: defaultClaudeConfigDir(),
            hostname: hostname(),
          },
          log: workLog(place.dataDir),
        });
        if (moved.kind === "handed-over") return 0;
        if (moved.kind === "later") return 1;
        if (moved.kind === "here") {
          dataDir = moved.dataDir;
          folderSpelling = place.spelling;
          context.workingIn?.(dataDir);
        }
      }
      // The run is where the Claude logins Firstmate made here are signed
      // out: the service manager starts it in this user's login session,
      // where Claude's client keeps them (docs/helper.md, "Removed").
      const claude = new ClaudeAuthBackend({
        ...(context.keychain ? { keychain: context.keychain } : {}),
        pasteCode: true,
      });
      const signOutClaude = async (accountDir: string) =>
        (
          await claude.logout({
            providerId: CLAUDE_PROVIDER_ID,
            accountId: basename(accountDir),
            dir: accountDir,
          })
        ).login;
      const inBackground = backgroundOf(context, uid, { dataDir, spelling: folderSpelling });
      const removing = () => cleanUp({ dataDir, background: inBackground, signOutClaude });
      // A removal an earlier run could not finish comes first: its home is gone.
      const finished = await finishRemoval({
        dataDir,
        say: io.say,
        cleanUp: removing,
      });
      if (finished === "busy") return 1;
      if (finished) return finished.unremoved ? 1 : 0;
      // A local move or recovery may have completed under a different remote policy.
      if (signal?.aborted) return refused();
      // A development run may stand in the publisher check a download here
      // runs, for a stand-in release a test serves; an installed app never does.
      const verifier = place.packaged ? undefined : settingFrom(context.env, "CODESIGN")?.trim();
      // Where this computer listens for its home's announcement once no
      // address it keeps answers: this computer's own Bonjour, or a
      // development run's dns-sd stand-in (docs/helper.md, "Finding the home again").
      const findHome = homeFinder(
        place.packaged ? undefined : settingFrom(context.env, "DNS_SD")?.trim() || undefined,
      );
      // Share this computer's single built-in Tailscale state folder beside the
      // work folder (`dirname(dataDir)/tailscale`), reusing the controlling
      // window's running helper via `dial-proxy.json` when open.
      const workTailscale = createClientTailscaleDialer({
        userDataDir: dirname(dataDir),
        binaryLocation: { packaged: place.packaged, resourcesDir: process.resourcesPath },
        computerName: () => hostname(),
        isEnabled: () => isTailscaleEnabledInDir(dirname(dataDir)),
        preferExistingProxy: true,
        remoteAccessDisabled: () =>
          owner !== undefined && !someRemoteAllowed(owner.current().effective, ["work-computers"]),
      });
      const { serviceManager } = context;
      const started = startHelper({
        ...(owner && dataDir === place.dataDir ? { managedPolicy: owner } : {}),
        dataDir,
        say: io.say,
        packaged: place.packaged,
        ...(findHome ? { findHome } : {}),
        dialTailscale: workTailscale.dial,
        tailscale: workTailscale,
        appVersion: context.version,
        ...(context.processesGone ? { processesGone: context.processesGone } : {}),
        ...(context.notifications ? { notifications: context.notifications } : {}),
        orgTelemetry: createOrgTelemetry,
        ...(context.build ? { build: context.build } : {}),
        ...(context.appDir && runsSourceBuild(dataDir, context.appDir, place.packaged)
          ? { sourceRun: context.appDir }
          : {}),
        ...(context.source ? { source: context.source } : {}),
        ...(verifier ? { verifier } : {}),
        background: inBackground ? { context: inBackground, env: context.backgroundEnv } : null,
        ...(context.gitAskpass ? { gitAskpass: context.gitAskpass } : {}),
        ...(context.fseventsdHelper ? { fseventsdHelper: context.fseventsdHelper } : {}),
        ...(context.keychain ? { keychain: context.keychain } : {}),
        ...(context.standbyLock ? { standbyLock: context.standbyLock } : {}),
        ...(context.mediaProbe ? { mediaProbe: context.mediaProbe } : {}),
        ...(context.typefaceProbe ? { typefaceProbe: context.typefaceProbe } : {}),
        ...(context.resourceMemory ? { resourceMemory: context.resourceMemory } : {}),
        ...(context.browser
          ? { browser: { ...context.browser, ...browserLookup(place.packaged) } }
          : {}),
        diskDiscovery: context.diskDiscovery,
        ...(context.setAsideProcess ? { setAsideProcess: context.setAsideProcess } : {}),
        signOutClaude,
        cleanUp: removing,
        // The first mate, when its home moves here (docs/devices.md, "Moving
        // the first mate"): the app's own run starts on the data folder beside
        // this work folder, in the background, as the window's would.
        ...(serviceManager
          ? {
              startHome: async () =>
                (await startRunAgent({
                  label: runLabelOf(place.flavor),
                  dataDir: dirname(dataDir),
                  homeDir: homedir(),
                  uid,
                  unitsDir: userUnitsDir(context.env, homedir()),
                  launcher: fetchedLauncher(readInstalled(dataDir).app) ?? context.launcher,
                  env: context.backgroundEnv,
                  ...serviceManager,
                })) === "running",
            }
          : {}),
      });
      if (!started.ok) {
        // Task Scheduler starts this run every minute, joined or not.
        if (started.reason === "not-joined" && inBackground) await stopUnjoinedTask(inBackground);
        // Work a newer Infinitary saved is not started on again and again.
        if (started.reason === "newer" && inBackground) await pauseNewerWork(inBackground);
        return 1;
      }
      // Updated by its home, the run ends and the background starts the
      // version kept here again (docs/helper.md, "Updated by its home").
      const how = await Promise.race([started.run.ended, context.stopSignal()]);
      // Restarted by its home: its end may be the part that hung, so it is
      // not waited for again, and the run exits with "try again"
      // (`EX_TEMPFAIL`), which every service manager here starts again on
      // (docs/helper.md, "Restarted by its home").
      if (how === "restarted") {
        await workTailscale.close();
        return RESTARTED_EXIT;
      }
      await started.run.stop();
      await workTailscale.close();
      return 0;
    }
    case undefined:
    case "--help":
    case "help":
      io.say(helperWords.usage);
      return command === undefined ? 2 : 0;
  }
  io.say(helperWords.usage);
  return 2;
}

/** The asks waiting here and the yeses standing, as `status` says them under what this user joined. */
function localYesStatus(dataDir: string): string[] {
  const state = readLocalYes(dataDir);
  if (!state?.required) return [];
  return [
    ...state.asks.map((ask) => helperWords.localYesAsks(ask.device, localYesAsksTo(ask))),
    // The file keeps a yes until the running work next writes it; one already run out stands no more.
    ...state.yeses
      .filter((yes) => yes.until > Date.now())
      .map((yes) => helperWords.localYesStanding(yes.device, formatDateTime(yes.until))),
  ];
}

/**
 * `allow [name]` and `end [name]`: one device's asks or yes, by the name its
 * ask says, or the only device asking, or every yes standing. An update asks
 * every time, naming both versions, so a plain `allow` leaves it waiting and
 * names it; `allow --update [name]` allows that one update.
 */
async function answerLocalYes(
  dataDir: string,
  command: "allow" | "end",
  named: string,
  update = false,
): Promise<{ ok: boolean; words: readonly string[] }> {
  const read = await askDoor(dataDir, { verb: "state" });
  if (!read) return { ok: false, words: helperWords.localYesNoRun };
  if (!read.ok) return { ok: false, words: [read.refused] };
  if (command === "end") {
    const ended = await askDoor(dataDir, { verb: "end", ...(named ? { device: named } : {}) });
    if (!ended) return { ok: false, words: helperWords.localYesNoRun };
    if (!ended.ok) return { ok: false, words: [ended.refused] };
    return ended.answered > 0
      ? { ok: true, words: [helperWords.localYesEnded(ended.answered)] }
      : { ok: false, words: helperWords.localYesNoneStanding };
  }
  const asks = read.state.asks.filter((ask) => (ask.kind === "update") === update);
  // The updates still waiting, each naming both versions, which a plain allow leaves for --update.
  const updates = update
    ? []
    : read.state.asks
        .filter((ask) => ask.kind === "update" && (!named || ask.device === named))
        .map((ask) => helperWords.localYesAsks(ask.device, localYesAsksTo(ask)));
  const devices = [...new Set(asks.map((ask) => ask.device))];
  const device = named || (devices.length === 1 ? devices[0] : undefined);
  if (devices.length === 0 || (named && !devices.includes(named)))
    return {
      ok: false,
      words:
        updates.length > 0
          ? [...updates, helperWords.localYesUpdateHow]
          : helperWords.localYesNothingAsks,
    };
  if (!device) return { ok: false, words: helperWords.localYesWhich(devices) };
  // One ask by its id: a device's Allow by name would answer its update too.
  const ask = asks.find((each) => each.device === device);
  if (!ask) return { ok: false, words: helperWords.localYesNothingAsks };
  const allowed = await askDoor(dataDir, { verb: "answer", ask: ask.id, answer: "allow" });
  if (!allowed) return { ok: false, words: helperWords.localYesNoRun };
  if (!allowed.ok) return { ok: false, words: [allowed.refused] };
  if (allowed.answered === 0) return { ok: false, words: helperWords.localYesNothingAsks };
  if (update && ask.versions)
    return { ok: true, words: [helperWords.localYesUpdateAllowed(device, ask.versions)] };
  return {
    ok: true,
    words: [
      helperWords.localYesAllowed([device]),
      ...(updates.length > 0 ? [...updates, helperWords.localYesUpdateHow] : []),
    ],
  };
}
