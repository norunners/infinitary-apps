import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CutOff } from "@shared/authFailure";
import { describe, expect, it } from "vitest";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { FirstmateAgentOptions } from "../orchestrator/firstmateAgent";
import { FirstmateSeat } from "../orchestrator/firstmateSeat";
import { seatSessionSpec } from "../orchestrator/seat";
import { appPathsFor } from "../paths";
import { AntigravityAuthBackend } from "./antigravityAuth";
import {
  ANTIGRAVITY_READ_HOME,
  antigravityAccountHome,
  antigravityAppDataDir,
  antigravityTokenFile,
  applyAntigravityLink,
  prepareAntigravityReadHome,
  removeAntigravityReadHome,
  unlinkAntigravityToken,
  writeAntigravityFolder,
} from "./antigravityFolder";
import { AntigravitySession } from "./antigravitySession";
import { AntigravityAllowance } from "./antigravityUsage";

/**
 * Intent: INF-9071 part 2 (approved plan, first_account=own-folder, sign_in_sharing=token-file):
 * - Crewmates on a folder account keep their own crew folder and real `antigravity-cli`
 *   directory, linking only `antigravity-oauth-token` to the account folder, and pass
 *   `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`.
 * - The first mate seat keeps its own seatHome (agent.md, mcp_config.json, and its own
 *   `antigravity-cli` conversations) and links only `antigravity-oauth-token` to the
 *   folder account's sign-in.
 * - Missing token file at run start fails closed with signed_out without spawning agy.
 * - Offer check runs on the folder with the file switch and keeps the folder intact.
 */

const ACP_STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts");
const CMD_STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyCommandStandIn.ts");

function acpStandIn(scenario: AgyScenario) {
  const dir = scratchDir("infinitary-agy-folder-acp-");
  const scenarioPath = join(dir, "scenario.json");
  const logPath = join(dir, "log.jsonl");
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  writeFileSync(logPath, "");
  const launch = () => ({
    command: process.execPath,
    args: [ACP_STAND_IN, scenarioPath, logPath],
  });
  const log = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { launch, log };
}

function seedAccountFolder() {
  const accountDir = scratchDir("infinitary-agy-acct-folder-");
  const geminiDir = writeAntigravityFolder(accountDir);
  const appData = antigravityAppDataDir(geminiDir);
  mkdirSync(appData, { recursive: true, mode: 0o700 });
  const tokenFile = antigravityTokenFile(geminiDir);
  writeFileSync(tokenFile, "{}", { mode: 0o600 });
  return { accountDir, geminiDir, appData, tokenFile };
}

describe("Antigravity per-account folder isolation", () => {
  it("keeps the task's own antigravity-cli folder, links only the token file, and fails closed when the token is gone", async () => {
    const { geminiDir, tokenFile } = seedAccountFolder();
    const agy = acpStandIn({
      version: "1.5.25",
      models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }],
      currentModel: "gemini-4-neon",
      turns: [],
    });
    const cwd = scratchDir("infinitary-agy-cwd-");
    const recordDir = scratchDir("infinitary-agy-rec-");
    const crewHome = join(recordDir, "antigravity");
    const cutOffs: [string, CutOff][] = [];

    const spec = codingSpec({
      binding: { backend: "antigravity", accountId: "acct_folder" },
      cwd,
      instructions: "Test crewmate.",
      tools: [],
      recordDir,
      model: { provider: ANTIGRAVITY_PROVIDER_ID, id: "gemini-4-neon" },
    });

    const session = await AntigravitySession.open(spec, {
      clientVersion: "0.0.0",
      launch: agy.launch,
      accountFolder: () => geminiDir,
      onCutOff: (id, cutOff) => cutOffs.push([id, cutOff]),
    });
    session.dispose();
    await session.closed();

    const started = agy.log().find((entry) => entry.started !== undefined);
    expect(started).toMatchObject({
      started: { geminiDir: crewHome },
      fileTokenStorage: "1",
      autoUpdate: "true",
      tokenLink: tokenFile,
    });
    expect(lstatSync(join(crewHome, "antigravity-cli")).isDirectory()).toBe(true);
    expect(lstatSync(join(crewHome, "antigravity-cli")).isSymbolicLink()).toBe(false);
    expect(lstatSync(antigravityTokenFile(crewHome)).isSymbolicLink()).toBe(true);

    // Removing the token file refuses the next run with signed_out without spawning agy.
    const countBefore = agy.log().length;
    rmSync(tokenFile, { force: true });
    await expect(
      AntigravitySession.open(spec, {
        clientVersion: "0.0.0",
        launch: agy.launch,
        accountFolder: () => geminiDir,
        onCutOff: (id, cutOff) => cutOffs.push([id, cutOff]),
      }),
    ).rejects.toThrow(/signed out|sign in/i);
    expect(cutOffs).toEqual([["acct_folder", { class: "signed_out" }]]);
    expect(agy.log()).toHaveLength(countBefore);
  });

  it("links only the seat's token file for a folder account and unlinks it for a legacy account without touching conversations", async () => {
    const { geminiDir, tokenFile } = seedAccountFolder();
    const home = scratchDir("infinitary-agy-seat-");
    const paths = appPathsFor(home);
    mkdirSync(paths.firstmateHomeDir, { recursive: true });
    const seatHome = paths.firstmateAntigravityDir;
    const seatConvDir = join(seatHome, "antigravity-cli", "conversations");
    mkdirSync(seatConvDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(seatConvDir, "seat-1.pb"), "seat-conv");
    const agy = acpStandIn({
      version: "1.5.25",
      commands: ["plan", "grill-me", "learn"],
      models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }],
      currentModel: "gemini-4-neon",
      turns: [],
    });
    const spec = seatSessionSpec({
      paths,
      binding: { backend: "antigravity", accountId: "acct_folder" },
      model: { provider: ANTIGRAVITY_PROVIDER_ID, id: "gemini-4-neon" },
      tools: [],
    });

    const folderSeat = await AntigravitySession.open(spec, {
      clientVersion: "0.0.0",
      launch: agy.launch,
      seatHome,
      accountFolder: () => geminiDir,
    });
    folderSeat.dispose();
    await folderSeat.closed();

    const started = agy.log().find((entry) => entry.started !== undefined);
    expect(started).toMatchObject({
      started: { geminiDir: seatHome, agent: "infinitary-firstmate" },
      fileTokenStorage: "1",
      autoUpdate: "true",
      tokenLink: tokenFile,
    });
    expect(lstatSync(join(seatHome, "antigravity-cli")).isSymbolicLink()).toBe(false);
    expect(lstatSync(antigravityTokenFile(seatHome)).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(seatConvDir, "seat-1.pb"), "utf8")).toBe("seat-conv");

    // Switching the seat to a legacy terminal account removes only the token link, keeping conversations.
    const legacySeat = await AntigravitySession.open(spec, {
      clientVersion: "0.0.0",
      launch: agy.launch,
      seatHome,
      accountFolder: () => undefined,
    });
    legacySeat.dispose();
    await legacySeat.closed();
    expect(existsSync(antigravityTokenFile(seatHome))).toBe(false);
    expect(readFileSync(join(seatConvDir, "seat-1.pb"), "utf8")).toBe("seat-conv");
  });

  it("keeps each host's conversations in place, supports Windows hard links, lets FirstmateSeat.forget remove seat conversations, and wipes Windows hard links on account removal", async () => {
    const { accountDir, geminiDir, appData, tokenFile } = seedAccountFolder();
    writeFileSync(tokenFile, '{"token":"keep-me"}', { mode: 0o600 });

    // POSIX: pre-existing conversations stay in seatHome, not moved to account folder.
    const seatRoot = scratchDir("infinitary-agy-prefolder-seat-");
    const paths = appPathsFor(seatRoot);
    const seatHome = paths.firstmateAntigravityDir;
    const seatAppData = join(seatHome, "antigravity-cli");
    mkdirSync(join(seatAppData, "conversations"), { recursive: true, mode: 0o700 });
    mkdirSync(join(seatAppData, "brain", "conv-1"), { recursive: true, mode: 0o700 });
    writeFileSync(join(seatAppData, "conversations", "conv-1.pb"), "saved-conv");
    writeFileSync(join(seatAppData, "brain", "conv-1", "note.md"), "saved-note");
    writeFileSync(antigravityTokenFile(seatHome), '{"token":"stale"}');

    applyAntigravityLink({ from: antigravityTokenFile(seatHome), to: tokenFile }, "darwin");

    expect(lstatSync(seatAppData).isDirectory()).toBe(true);
    expect(lstatSync(seatAppData).isSymbolicLink()).toBe(false);
    expect(lstatSync(antigravityTokenFile(seatHome)).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(seatAppData, "conversations", "conv-1.pb"), "utf8")).toBe(
      "saved-conv",
    );
    expect(readFileSync(join(seatAppData, "brain", "conv-1", "note.md"), "utf8")).toBe(
      "saved-note",
    );
    expect(existsSync(join(geminiDir, "antigravity-cli", "conversations"))).toBe(false);
    expect(readFileSync(tokenFile, "utf8")).toBe('{"token":"keep-me"}');

    // Real FirstmateSeat.forget() clears the seat id and deletes seatHome (and its conversations)
    // while leaving the account's token file intact.
    let clearedAgySeatId = false;
    const seat = new FirstmateSeat(
      {
        paths,
        settings: {
          setFirstmateSessionFile: () => {},
          setFirstmateClaudeSession: () => {},
          setFirstmateAntigravitySession: (id: string | null) => {
            if (id === null) clearedAgySeatId = true;
          },
          setFirstmateSeatDigest: () => {},
        },
        seats: {},
      } as unknown as FirstmateAgentOptions,
      {
        running: () => false,
        tools: () => [] as never,
        sequences: () => ({ skills: [], summary: "" }) as never,
        contextChanged: () => {},
        onSessionEvent: () => {},
        drain: async () => {},
      },
    );
    await seat.forget();
    expect(clearedAgySeatId).toBe(true);
    expect(existsSync(seatHome)).toBe(false);
    expect(readFileSync(tokenFile, "utf8")).toBe('{"token":"keep-me"}');

    // Leftover directory symlink is replaced with a real directory + token-file link.
    const legacyLinkHost = scratchDir("infinitary-agy-dir-symlink-host-");
    symlinkSync(appData, join(legacyLinkHost, "antigravity-cli"), "dir");
    applyAntigravityLink({ from: antigravityTokenFile(legacyLinkHost), to: tokenFile }, "darwin");
    expect(lstatSync(join(legacyLinkHost, "antigravity-cli")).isSymbolicLink()).toBe(false);
    expect(lstatSync(antigravityTokenFile(legacyLinkHost)).isSymbolicLink()).toBe(true);
    expect(readFileSync(tokenFile, "utf8")).toBe('{"token":"keep-me"}');

    // Windows hard-link path shares the same bigint inode without admin symlinks.
    const winHost = scratchDir("infinitary-agy-win-host-");
    const winAppData = join(winHost, "antigravity-cli");
    mkdirSync(join(winAppData, "conversations"), { recursive: true });
    writeFileSync(join(winAppData, "conversations", "w.pb"), "win-conv");
    applyAntigravityLink({ from: antigravityTokenFile(winHost), to: tokenFile }, "win32");
    expect(statSync(antigravityTokenFile(winHost), { bigint: true }).ino).toBe(
      statSync(tokenFile, { bigint: true }).ino,
    );
    // Making antigravity-cli read-only proves the second call returns early rather than unlinking+relinking.
    chmodSync(winAppData, 0o500);
    try {
      applyAntigravityLink({ from: antigravityTokenFile(winHost), to: tokenFile }, "win32");
    } finally {
      chmodSync(winAppData, 0o700);
    }
    unlinkAntigravityToken(winHost, "win32");
    expect(existsSync(antigravityTokenFile(winHost))).toBe(false);
    expect(readFileSync(tokenFile, "utf8")).toBe('{"token":"keep-me"}');
    expect(readFileSync(join(winAppData, "conversations", "w.pb"), "utf8")).toBe("win-conv");

    // Account removal wipes the shared token inode across any remaining Windows hard links
    // even when ACP logout cannot run, and also when ACP logout succeeds and unlinks the account's path.
    const winRemovedHost = scratchDir("infinitary-agy-win-removed-");
    applyAntigravityLink({ from: antigravityTokenFile(winRemovedHost), to: tokenFile }, "win32");
    expect(readFileSync(antigravityTokenFile(winRemovedHost), "utf8")).toBe('{"token":"keep-me"}');
    const backendNoProg = new AntigravityAuthBackend({ program: () => undefined });
    expect(
      await backendNoProg.logout({
        providerId: ANTIGRAVITY_PROVIDER_ID,
        accountId: "acct_folder",
        dir: accountDir,
      }),
    ).toEqual({ login: "signed-out" });
    expect(existsSync(geminiDir)).toBe(false);
    expect(readFileSync(antigravityTokenFile(winRemovedHost), "utf8")).toBe("");

    // When ACP logout runs and unlinks the account's token file, the held wipe link still empties the Windows hard link.
    const acct2 = seedAccountFolder();
    writeFileSync(acct2.tokenFile, '{"token":"logout-unlinked"}', { mode: 0o600 });
    const winLogoutHost = scratchDir("infinitary-agy-win-logout-");
    applyAntigravityLink(
      { from: antigravityTokenFile(winLogoutHost), to: acct2.tokenFile },
      "win32",
    );
    const agyLogout = acpStandIn({ version: "1.5.25", turns: [] });
    const backendWithProg = new AntigravityAuthBackend({ program: agyLogout.launch });
    expect(
      await backendWithProg.logout({
        providerId: ANTIGRAVITY_PROVIDER_ID,
        accountId: "acct_folder_2",
        dir: acct2.accountDir,
      }),
    ).toEqual({ login: "signed-out" });
    expect(existsSync(acct2.geminiDir)).toBe(false);
    expect(readFileSync(antigravityTokenFile(winLogoutHost), "utf8")).toBe("");
  });

  it("skips usage read and records signed_out when a folder account's token file is missing", async () => {
    const { geminiDir, tokenFile } = seedAccountFolder();
    rmSync(tokenFile, { force: true });
    const signedOutIds: string[] = [];
    let readCalls = 0;
    const allowance = new AntigravityAllowance({
      accounts: () => [{ id: "acct_folder", enabled: true, signedOut: false, geminiDir }],
      record: () => {},
      onSignedOut: (id) => signedOutIds.push(id),
      read: async () => {
        readCalls += 1;
        return { status: "missing" };
      },
    });

    expect(await allowance.onPress()).toBe(false);
    expect(signedOutIds).toEqual(["acct_folder"]);
    expect(readCalls).toBe(0);
  });

  it("runs the default allowance read with HOME and file-token storage for a folder account", async () => {
    const { accountDir, geminiDir } = seedAccountFolder();
    const dir = scratchDir("infinitary-agy-usage-default-");
    const scenarioPath = join(dir, "scenario.json");
    const logPath = join(dir, "log.jsonl");
    const report = readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8");
    writeFileSync(scenarioPath, JSON.stringify({ print: { stdout: report, exit: 0 } }));
    writeFileSync(logPath, "");
    const recorded: unknown[] = [];
    const allowance = new AntigravityAllowance({
      accounts: () => [{ id: "acct_folder", enabled: true, signedOut: false, geminiDir }],
      record: (accountId, window) => recorded.push([accountId, window.windowId]),
      launch: () => ({
        command: process.execPath,
        args: [CMD_STAND_IN, scenarioPath, logPath],
      }),
    });

    expect(await allowance.onPress()).toBe(true);
    expect(recorded).toEqual([["acct_folder", "seven_day"]]);
    const log = readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(log[0]).toMatchObject({
      env: expect.objectContaining({
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
        AGY_CLI_DISABLE_AUTO_UPDATE: "true",
        AGY_CLI_HIDE_ACCOUNT_INFO: "true",
        HOME: antigravityAccountHome(accountDir),
      }),
    });
  });

  it.skipIf(process.platform === "win32")(
    "gives a Terminal sign-in's read home the person's keychains on macOS, and removes it without touching them",
    () => {
      // INF-8119: a Terminal sign-in lives in the login keychain, which macOS
      // finds under the home folder, so the read in a home of the app's own
      // stays signed in only through this link.
      const person = scratchDir("infinitary-agy-person-");
      const keychains = join(person, "Library", "Keychains");
      mkdirSync(keychains, { recursive: true });
      writeFileSync(join(keychains, "login.keychain-db"), "the person's keychain");
      const readHome = join(scratchDir("infinitary-agy-account-"), ANTIGRAVITY_READ_HOME);

      prepareAntigravityReadHome(readHome, person, "darwin");
      expect(
        readFileSync(join(readHome, "Library", "Keychains", "login.keychain-db"), "utf8"),
      ).toBe("the person's keychain");
      expect(existsSync(join(readHome, ".gemini"))).toBe(false);

      removeAntigravityReadHome(readHome);
      expect(existsSync(readHome)).toBe(false);
      expect(readFileSync(join(keychains, "login.keychain-db"), "utf8")).toBe(
        "the person's keychain",
      );

      prepareAntigravityReadHome(readHome, person, "linux");
      expect(existsSync(join(readHome, "Library"))).toBe(false);
    },
  );

  it("checks offers on a folder account with file-token storage and keeps the folder intact", async () => {
    const { accountDir, geminiDir, tokenFile } = seedAccountFolder();
    const dir = scratchDir("infinitary-agy-offer-cmd-");
    const scenarioPath = join(dir, "scenario.json");
    const logPath = join(dir, "log.jsonl");
    writeFileSync(
      scenarioPath,
      JSON.stringify({
        acp: {
          tier: "Google AI Pro",
          models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }],
          turns: [],
        },
      }),
    );
    writeFileSync(logPath, "");
    const backend = new AntigravityAuthBackend({
      program: () => ({
        command: process.execPath,
        args: [CMD_STAND_IN, scenarioPath, logPath],
      }),
    });
    const ref = {
      providerId: ANTIGRAVITY_PROVIDER_ID,
      accountId: "acct_folder",
      dir: accountDir,
    };

    const result = await backend.checkOffers(ref);
    expect(result).toMatchObject({ outcome: "opened", tierChanged: true });
    expect(existsSync(tokenFile)).toBe(true);
    const log = readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(log[0]).toEqual({
      args: ["acp", "--gemini-dir", geminiDir],
      env: expect.objectContaining({
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
        AGY_CLI_DISABLE_AUTO_UPDATE: "true",
        AGY_CLI_HIDE_ACCOUNT_INFO: "true",
      }),
    });

    // Removing the token file fails closed without spawning agy.
    const beforeMissing = log.length;
    rmSync(tokenFile, { force: true });
    expect(await backend.checkOffers(ref)).toEqual({ outcome: "failed", why: "signed-out" });
    const afterLog = readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(afterLog).toHaveLength(beforeMissing);
  });
});
