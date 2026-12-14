import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGY_LAUNCHER_KINDS,
  ANTIGRAVITY_FILE_TOKEN_ENV,
  ANTIGRAVITY_FILE_TOKEN_VALUE,
  antigravityGeminiDir,
  antigravityTokenFile,
  buildAgyFolderLaunch,
} from "./antigravityFolder";

/**
 * Formal verification (bounded check, INF-9071 part 2):
 * Rule: "Every agy run the app starts for a folder account carries that account's
 * folder and the file switch."
 *
 * Exhaustively checks every combination of:
 * - all 7 launcher kinds (`crewmate`, `seat`, `login`, `sign-in-check`, `offer-check`, `logout`, `usage`)
 * - all 3 platforms (`darwin`, `linux`, `win32`)
 * - all 4 hostile pre-existing environment states (unset, file switch forced off,
 *   auto-update set to "1", and real user HOME/USERPROFILE)
 * = 84 cases on the real `buildAgyFolderLaunch` builder.
 */
describe("Antigravity folder launch invariant (bounded check)", () => {
  const PLATFORMS = ["darwin", "linux", "win32"] as const;
  const HOSTILE_ENVS: readonly NodeJS.ProcessEnv[] = [
    {},
    { [ANTIGRAVITY_FILE_TOKEN_ENV]: "0" },
    { AGY_CLI_DISABLE_AUTO_UPDATE: "1", AGY_CLI_HIDE_ACCOUNT_INFO: "false" },
    { HOME: "/Users/real-person", USERPROFILE: "C:\\Users\\real-person" },
  ];

  it("holds for every launcher kind, platform, and pre-existing environment (84 cases)", () => {
    const accountDir = "/vault/accounts/google-antigravity/acct_folder_1";
    const geminiDir = antigravityGeminiDir(accountDir);
    const accountHome = dirname(geminiDir);
    const crewHome = "/vault/tasks/task-1/sessions/antigravity";
    const seatHome = "/vault/firstmate/antigravity";
    const seatAgent = "infinitary-firstmate";
    let checked = 0;

    for (const kind of AGY_LAUNCHER_KINDS) {
      for (const platform of PLATFORMS) {
        for (const env of HOSTILE_ENVS) {
          checked += 1;
          const launch =
            kind === "seat"
              ? buildAgyFolderLaunch({
                  kind,
                  baseArgs: ["acp"],
                  geminiDir,
                  seatHome,
                  seatAgent,
                  env,
                  platform,
                })
              : kind === "usage"
                ? buildAgyFolderLaunch({
                    kind,
                    baseArgs: [],
                    geminiDir,
                    env,
                    platform,
                  })
                : kind === "crewmate"
                  ? buildAgyFolderLaunch({
                      kind,
                      baseArgs: ["acp"],
                      geminiDir,
                      crewHome,
                      env,
                      platform,
                    })
                  : buildAgyFolderLaunch({ kind, baseArgs: [], geminiDir, env, platform });

          // Every launcher kind forces file-token storage and disables auto-update.
          expect(launch.env[ANTIGRAVITY_FILE_TOKEN_ENV], `${kind}/${platform}`).toBe(
            ANTIGRAVITY_FILE_TOKEN_VALUE,
          );
          expect(launch.env.AGY_CLI_DISABLE_AUTO_UPDATE, `${kind}/${platform}`).toBe("true");
          expect(launch.env.AGY_CLI_HIDE_ACCOUNT_INFO, `${kind}/${platform}`).toBe("true");

          if (kind === "usage") {
            expect(launch.env.HOME, `${kind}/${platform}`).toBe(accountHome);
            if (platform === "win32") {
              expect(launch.env.USERPROFILE, `${kind}/${platform}`).toBe(accountHome);
            }
          } else if (kind === "seat" || kind === "crewmate") {
            const expectedHost = kind === "seat" ? seatHome : crewHome;
            const flagAt = launch.args.indexOf("--gemini-dir");
            expect(flagAt, `${kind}/${platform}`).toBeGreaterThanOrEqual(0);
            expect(launch.args[flagAt + 1], `${kind}/${platform}`).toBe(expectedHost);
            expect(launch.link, `${kind}/${platform}`).toEqual({
              from: antigravityTokenFile(expectedHost),
              to: antigravityTokenFile(geminiDir),
            });
          } else {
            const flagAt = launch.args.indexOf("--gemini-dir");
            expect(flagAt, `${kind}/${platform}`).toBeGreaterThanOrEqual(0);
            expect(launch.args[flagAt + 1], `${kind}/${platform}`).toBe(geminiDir);
          }
        }
      }
    }

    expect(checked).toBe(AGY_LAUNCHER_KINDS.length * PLATFORMS.length * HOSTILE_ENVS.length);
  });
});
