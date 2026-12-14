import { X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  accountRow,
  leftComputer,
  listing,
  MOVE,
  writeJson,
} from "../../../tests/helpers/leftComputer";
import { createKeyIdentity, keyPin } from "../devices/identity";
import { ARRIVING_FILE, HOME_ARRIVING_DIR } from "./arriving";
import { LEFT_HERE_DIR, SIGN_INS_LEFT_FILE, takeSignInsLeftHere } from "./leavingSignIns";
import { MOVED_AWAY_DIR } from "./record";

/**
 * INF-13044 (INF-13035's approved plan, part 3, the captain's "they should
 * share the same subscriptions and same github sign-ins"): a computer the
 * first mate leaves keeps its sign-ins, which become its work half's,
 * keeping account ids, at the work run's start, for a move made now or one
 * an earlier version made alike.
 */

const CLAUDE = "anthropic-claude";
const CODEX = "openai-codex";
const PARTITION = join("Partitions", "task-browser-kept");

/**
 * The first mate's stores as it left them: a Claude login the work half
 * holds too under its own id, a Codex account only it holds, GitHub (which
 * the work half signed in to again) and GitLab, its kept profile and one
 * signed-in site. The work half holds Claude and GitHub.
 */
function leftWithSignIns() {
  const at = leftComputer();
  const { homeData, workDir } = at;
  writeJson(join(homeData, "accounts", "registry.json"), {
    version: 1,
    accounts: [
      accountRow("acct-home-claude", CLAUDE, "builder@example.com"),
      accountRow("acct-home-codex", CODEX, "builder@example.com"),
    ],
    pins: { [CODEX]: "acct-home-codex" },
  });
  writeJson(join(homeData, "accounts", CLAUDE, "acct-home-claude", "claude-folder.json"), {});
  writeJson(join(homeData, "accounts", CODEX, "acct-home-codex", "auth.json"), {});
  writeJson(join(homeData, "forges", "github.com", "sign-in.json"), { from: "first mate" });
  writeJson(join(homeData, "forges", "gitlab.com", "sign-in.json"), { from: "first mate" });
  writeJson(join(homeData, PARTITION, "Cookies.json"), { from: "first mate" });
  writeJson(join(homeData, "web-sign-ins", "docs.example.com.json"), {});
  writeJson(join(workDir, "accounts", "registry.json"), {
    version: 1,
    accounts: [accountRow("acct-work-claude", CLAUDE, "builder@example.com")],
    pins: {},
  });
  writeJson(join(workDir, "accounts", CLAUDE, "acct-work-claude", "claude-folder.json"), {});
  writeJson(join(workDir, "forges", "github.com", "sign-in.json"), { from: "work" });
  return at;
}

const quiet = () => {};

describe("the sign-ins a first mate left on its computer", () => {
  it("become the work half's, keeping ids, with one kept where both held one", () => {
    const { homeData, workDir, homeKey } = leftWithSignIns();

    const taken = takeSignInsLeftHere({ workDir, homeKey, log: quiet });

    expect(taken).toEqual({
      kind: "taken",
      move: MOVE,
      accounts: { "acct-home-claude": "acct-work-claude", "acct-home-codex": "acct-home-codex" },
      forges: { moved: ["gitlab.com"], kept: ["github.com"] },
      web: { profiles: [PARTITION], sites: ["docs.example.com.json"] },
    });
    const registry = JSON.parse(readFileSync(join(workDir, "accounts", "registry.json"), "utf8"));
    expect(registry.accounts.map((row: { id: string }) => row.id)).toEqual([
      "acct-work-claude",
      "acct-home-codex",
    ]);
    expect(registry.pins).toEqual({ [CODEX]: "acct-home-codex" });
    expect(existsSync(join(workDir, "accounts", CODEX, "acct-home-codex", "auth.json"))).toBe(true);
    expect(readFileSync(join(workDir, "forges", "github.com", "sign-in.json"), "utf8")).toContain(
      '"work"',
    );
    expect(existsSync(join(workDir, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
    expect(existsSync(join(workDir, "chromium", PARTITION, "Cookies.json"))).toBe(true);
    expect(existsSync(join(workDir, "web-sign-ins", "docs.example.com.json"))).toBe(true);
    // The main folder keeps no half a store; what the work half did not take is aside, deleted nowhere.
    for (const name of ["accounts", "forges", "web-sign-ins", PARTITION])
      expect([name, existsSync(join(homeData, name))]).toEqual([name, false]);
    const aside = join(homeData, MOVED_AWAY_DIR, MOVE, LEFT_HERE_DIR);
    expect(existsSync(join(aside, "accounts", CLAUDE, "acct-home-claude"))).toBe(true);
    expect(readFileSync(join(aside, "forges", "github.com", "sign-in.json"), "utf8")).toContain(
      '"first mate"',
    );
    expect(existsSync(join(workDir, SIGN_INS_LEFT_FILE))).toBe(false);
  });

  it("are taken once: a later start of the work run changes nothing", () => {
    const { homeData, workDir, homeKey } = leftWithSignIns();
    takeSignInsLeftHere({ workDir, homeKey, log: quiet });
    const after = listing(homeData);

    expect(takeSignInsLeftHere({ workDir, homeKey, log: quiet })).toEqual({ kind: "none" });
    expect(listing(homeData)).toEqual(after);
  });

  it("stay where they are when the work runs for another home", () => {
    const { homeData, workDir } = leftWithSignIns();
    const before = listing(homeData);
    const other = keyPin(new X509Certificate(createKeyIdentity("Other").cert).publicKey);

    expect(takeSignInsLeftHere({ workDir, homeKey: other, log: quiet })).toEqual({ kind: "none" });
    expect(listing(homeData)).toEqual(before);
  });

  it("stay where they are while a first mate lives here or is arriving", () => {
    for (const lay of [
      (homeData: string) => writeFileSync(join(homeData, "firstmate.db"), ""),
      (_: string, workDir: string) =>
        writeJson(join(workDir, HOME_ARRIVING_DIR, "move-2", ARRIVING_FILE), { steps: [] }),
    ]) {
      const { homeData, workDir, homeKey } = leftWithSignIns();
      lay(homeData, workDir);
      const before = listing(homeData);

      expect(takeSignInsLeftHere({ workDir, homeKey, log: quiet })).toEqual({ kind: "none" });
      expect(listing(homeData)).toEqual(before);
    }
  });

  it("are taken back whole when a step fails, and the work half keeps its own", () => {
    const { homeData, workDir, homeKey } = leftWithSignIns();
    const before = listing(homeData);
    let steps = 0;

    const taken = takeSignInsLeftHere({
      workDir,
      homeKey,
      log: quiet,
      beforeStep: () => {
        if (++steps === 6) throw new Error("The disk refused a rename.");
      },
    });

    expect(taken).toEqual({ kind: "undone", error: "Error: The disk refused a rename." });
    expect(listing(homeData)).toEqual(before);
  });

  it("stay where they are when the account list left does not read, and the work still starts", () => {
    const { homeData, workDir, homeKey } = leftWithSignIns();
    writeFileSync(join(homeData, "accounts", "registry.json"), "{not json");
    const before = listing(homeData);

    const taken = takeSignInsLeftHere({ workDir, homeKey, log: quiet });

    expect(taken.kind).toBe("undone");
    expect(listing(homeData)).toEqual(before);
  });

  it("stay where they are while an earlier start's journal does not read", () => {
    const { homeData, workDir, homeKey } = leftWithSignIns();
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(workDir, SIGN_INS_LEFT_FILE), "{not json");
    const before = listing(homeData);

    expect(takeSignInsLeftHere({ workDir, homeKey, log: quiet })).toEqual({ kind: "held" });
    expect(listing(homeData)).toEqual(before);
  });
});
