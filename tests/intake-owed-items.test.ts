/**
 * The list step's closed-check scripts (docs/outside-intake.md, "The list", "What a round lists"
 * and "The rule"): owed-items.mjs, which decides from metadata alone which outside items a round
 * owes a look and splits them into batches, and rule-text.mjs, which names the saved prompt's hash.
 * The intent is the maintainer's ask that each round handle every owed item with no cap (INF-11447),
 * and the listing incidents 10, 25 and 30 the reader's replay cases recorded before the list step.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { extractRulePrompt, loadIntakePage } from "../scripts/evals/intakeFixture.ts";
import type { SavedComment, SavedItem } from "../scripts/intake/owed-items.mjs";
import { BATCH_SIZE, loginsToRead, owedItems, readSaved } from "../scripts/intake/owed-items.mjs";
import { ruleText } from "../scripts/intake/rule-text.mjs";

const OWED_CLI = fileURLToPath(new URL("../scripts/intake/owed-items.mjs", import.meta.url));
const RULE_CLI = fileURLToPath(new URL("../scripts/intake/rule-text.mjs", import.meta.url));
const PAGE = fileURLToPath(new URL("../docs/outside-intake.md", import.meta.url));
const REPO = "https://api.github.com/repos/example-org/infinitary";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const MAINTAINER = { login: "maintainer-1", association: "OWNER" };
const PERMISSIONS = { "maintainer-1": "admin" };

function item(
  number: number,
  created: string,
  extra: {
    author?: string;
    association?: string;
    labels?: string[];
    comments?: number;
    pull?: boolean;
    closed?: string;
    type?: string;
  } = {},
): SavedItem {
  return {
    number,
    created_at: created,
    updated_at: created,
    comments: extra.comments ?? 0,
    user: { login: extra.author ?? `reporter-${number}`, type: extra.type ?? "User" },
    author_association: extra.association ?? "NONE",
    labels: (extra.labels ?? ["needs triage", "bug"]).map((name) => ({ name })),
    ...(extra.pull ? { pull_request: { url: `${REPO}/pulls/${number}` } } : {}),
    ...(extra.closed ? { closed_at: extra.closed } : {}),
  };
}

function comment(
  number: number,
  created: string,
  login: string,
  association = "NONE",
  type = "User",
): SavedComment {
  return {
    issue_url: `${REPO}/issues/${number}`,
    created_at: created,
    user: { login, type },
    author_association: association,
  };
}
const crew = (number: number, created: string) =>
  comment(number, created, MAINTAINER.login, MAINTAINER.association);

describe("owed-items.mjs, what a round lists", () => {
  it("lists an item its reporter commented on after the crew's reply, and not one the crew answered last (incident 10)", () => {
    const result = owedItems({
      since: "2026-12-04T17:00:00Z",
      open: [
        item(115, "2026-12-03T12:00:00Z", { comments: 1 }),
        item(117, "2026-12-03T14:00:00Z", { comments: 2 }),
      ],
      comments: [
        crew(115, "2026-12-04T17:30:00Z"),
        crew(117, "2026-12-04T17:10:00Z"),
        comment(117, "2026-12-04T19:30:00Z", "reporter-117"),
      ],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[117]]);
    expect(result.skipped.unchanged).toBe(1);
  });

  it("lists every owed item with no cap, no-reply items oldest first, in batches of at most 20 (incident 25)", () => {
    const fresh = Array.from({ length: 30 }, (_, i) =>
      item(298 + i, `2026-12-0${1 + Math.floor(i / 10)}T1${i % 10}:00:00Z`),
    );
    const follow = Array.from({ length: 4 }, (_, i) =>
      item(210 + i, `2026-11-28T1${i}:00:00Z`, { comments: 2, labels: ["needs triage", "idea"] }),
    );
    const comments = follow.flatMap((f, i) => [
      crew(f.number, `2026-11-29T1${i}:00:00Z`),
      comment(f.number, `2026-12-04T2${3 - i}:00:00Z`, `reporter-${f.number}`),
    ]);
    const result = owedItems({
      since: null,
      open: [...follow, ...fresh],
      comments,
      permissions: PERMISSIONS,
    });
    expect(result.listed).toBe(34);
    expect(result.noReply).toBe(30);
    expect(result.batches.map((b) => b.length)).toEqual([20, 14]);
    // The no-reply lane first, oldest filed first; then the item whose reporter acted longest ago.
    expect(result.batches.flat().slice(0, 30)).toEqual(
      Array.from({ length: 30 }, (_, i) => 298 + i),
    );
    expect(result.batches.flat().slice(30)).toEqual([213, 212, 211, 210]);
  });

  it("lists the oldest item with no crew reply on the day's first round, never deferring it (incident 30)", () => {
    const result = owedItems({
      since: null,
      open: [item(340, "2026-12-05T08:00:00Z"), item(173, "2026-12-01T08:00:00Z", { comments: 1 })],
      comments: [comment(173, "2026-12-01T09:00:00Z", "reporter-173")],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[173, 340]]);
  });

  it("leaves an earlier item with comments but nothing new for the day's first round", () => {
    const result = owedItems({
      since: "2026-12-05T17:00:00Z",
      open: [item(173, "2026-12-01T08:00:00Z", { comments: 3 })],
      permissions: PERMISSIONS,
    });
    expect(result.listed).toBe(0);
    expect(result.skipped.unchanged).toBe(1);
  });

  it("never lists what waits on its author, what a writer or an automation opened, or what is in flight", () => {
    const result = owedItems({
      since: null,
      open: [
        item(1, "2026-12-01T08:00:00Z", { labels: ["bug", "waiting on author"] }),
        item(2, "2026-12-01T08:00:00Z", {
          author: "maintainer-1",
          association: "OWNER",
          labels: ["bug"],
        }),
        item(3, "2026-12-01T08:00:00Z", {
          author: "maintainer-1",
          association: "OWNER",
          labels: ["bug", "from-app"],
        }),
        item(4, "2026-12-01T08:00:00Z", { author: "dependabot[bot]", type: "Bot", pull: true }),
        item(5, "2026-12-01T08:00:00Z"),
        item(6, "2026-12-01T09:00:00Z"),
      ],
      permissions: PERMISSIONS,
      inFlight: [5],
    });
    expect(result.batches).toEqual([[3, 6]]);
    expect(result.skipped).toEqual({
      waitingOnAuthor: 1,
      canWrite: 1,
      automation: 1,
      inFlight: 1,
      unchanged: 0,
    });
  });

  it("counts a member without write permission as an outside account", () => {
    const result = owedItems({
      since: "2026-12-04T00:00:00Z",
      open: [item(8, "2026-12-01T08:00:00Z", { comments: 2 })],
      comments: [
        crew(8, "2026-12-04T01:00:00Z"),
        comment(8, "2026-12-04T02:00:00Z", "member-2", "MEMBER"),
      ],
      permissions: { ...PERMISSIONS, "member-2": "read" },
    });
    expect(result.batches).toEqual([[8]]);
  });

  it("lists a pull request its author pushed to after the crew's reply, and every open accepted one", () => {
    const result = owedItems({
      since: "2026-12-04T00:00:00Z",
      open: [
        item(20, "2026-12-01T08:00:00Z", { pull: true, comments: 1, labels: ["needs triage"] }),
        item(21, "2026-12-01T09:00:00Z", { pull: true, comments: 1, labels: ["accepted"] }),
        item(22, "2026-12-01T10:00:00Z", { pull: true, comments: 1, labels: ["needs triage"] }),
      ],
      comments: [
        crew(20, "2026-12-04T01:00:00Z"),
        crew(21, "2026-12-04T01:00:00Z"),
        crew(22, "2026-12-04T03:00:00Z"),
      ],
      pulls: [
        { number: 20, head: { sha: "a".repeat(40) } },
        { number: 22, head: { sha: "b".repeat(40) } },
      ],
      pushes: [
        { head_sha: "a".repeat(40), created_at: "2026-12-04T02:00:00Z" },
        { head_sha: "b".repeat(40), created_at: "2026-12-04T02:00:00Z" },
      ],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[21, 20]]);
  });

  it("lists a closed item only when an outside account commented after it closed", () => {
    const result = owedItems({
      since: "2026-12-04T00:00:00Z",
      closed: [
        item(30, "2026-11-20T08:00:00Z", { closed: "2026-12-04T01:00:00Z", comments: 2 }),
        item(31, "2026-11-20T08:00:00Z", { closed: "2026-12-04T05:00:00Z", comments: 2 }),
      ],
      comments: [
        comment(30, "2026-12-04T03:00:00Z", "reporter-30"),
        comment(31, "2026-12-04T03:00:00Z", "reporter-31"),
      ],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[30]]);
  });

  it("refuses until each account that may write has its permission saved, and names them", () => {
    const saved = {
      open: [item(9, "2026-12-01T08:00:00Z", { comments: 1 })],
      comments: [crew(9, "2026-12-04T01:00:00Z")],
    };
    expect(loginsToRead(saved)).toEqual(["maintainer-1"]);
    expect(() => owedItems({ ...saved, since: null })).toThrow(/maintainer-1/);
  });

  it("reads the answers infinitary-forge-axi read saves, and prints batches from the command line", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-"));
    dirs.push(dir);
    // The shape infinitary-forge-axi read prints, with fields picked: status lines, the items, the next page.
    writeFileSync(
      join(dir, "open-1"),
      [
        "status: 200",
        "ok: true",
        "nextPath: /repositories/1/issues?state=open&page=2",
        "count: 2",
        "items[2]:",
        "  - number: 97",
        "    user:",
        "      login: reporter-97",
        "      type: User",
        "    labels[2]{name}:",
        "      bug",
        "      needs triage",
        "    comments: 1",
        '    created_at: "2026-11-25T17:17:33Z"',
        "    author_association: NONE",
        "  - number: 99",
        "    user:",
        "      login: reporter-99",
        "      type: User",
        "    labels[1]{name}:",
        "      bug",
        "    comments: 0",
        '    created_at: "2026-11-25T18:25:53Z"',
        "    author_association: CONTRIBUTOR",
        'help[1]: "Run `infinitary-forge-axi read` for the next page"',
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "comments-1"),
      [
        "status: 200",
        "ok: true",
        "count: 1",
        "items[1]:",
        `  - issue_url: "${REPO}/issues/97"`,
        "    user:",
        "      login: maintainer-1",
        "      type: User",
        '    created_at: "2026-11-26T10:00:00Z"',
        "    author_association: OWNER",
      ].join("\n"),
    );
    const logins = execFileSync(process.execPath, [OWED_CLI, "logins", "--dir", dir], {
      encoding: "utf8",
    });
    expect(logins.trim()).toBe("maintainer-1");
    const refused = spawnSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(refused.status).toBe(2);
    writeFileSync(
      join(dir, "permission-maintainer-1"),
      "status: 200\nok: true\npermission: admin\n",
    );
    expect(readSaved(dir).permissions).toEqual({ "maintainer-1": "admin" });
    const out = execFileSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(out).toContain("Listed 1 (1 with no crew reply) in 1 batches");
    expect(out).toContain("Batch 1: 99");
    writeFileSync(join(dir, "pulls-1"), "status: 403\nok: false\nerror: rate limited\n");
    const failed = spawnSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(failed.status).toBe(2);
    expect(failed.stderr).toContain("pulls-1 holds a refused read");
  });

  // A live list run saved the runs read with fields head_sha and created_at, which match nothing
  // under a runs answer's workflow_runs, and the script crashed instead of naming the read.
  it("reads a saved workflow runs answer's nested list, and refuses one whose fields matched nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-runs-"));
    dirs.push(dir);
    // As infinitary-forge-axi read printed check-file-flag.yml's runs with workflow_runs.head_sha and .created_at.
    writeFileSync(
      join(dir, "pushes-1"),
      [
        "status: 200",
        "ok: true",
        "nextPath: /repositories/1/actions/workflows/check-file-flag.yml/runs?per_page=2&page=2",
        "count: 2",
        "body:",
        "  workflow_runs[2]{head_sha,created_at}:",
        '    9061ba679644714d69e7089496ccbdcdf53215c8,"2026-12-10T09:56:12Z"',
        '    222a2278a3bf7e77f5024fe64eb44a60aeb200d9,"2026-12-10T09:49:51Z"',
      ].join("\n"),
    );
    expect(readSaved(dir).pushes).toEqual([
      { head_sha: "9061ba679644714d69e7089496ccbdcdf53215c8", created_at: "2026-12-10T09:56:12Z" },
      { head_sha: "222a2278a3bf7e77f5024fe64eb44a60aeb200d9", created_at: "2026-12-10T09:49:51Z" },
    ]);
    // The same read with fields head_sha and created_at, as it printed.
    writeFileSync(
      join(dir, "pushes-1"),
      [
        "status: 200",
        "ok: true",
        "nextPath: /repositories/1/actions/workflows/check-file-flag.yml/runs?per_page=2&page=2",
        'note: "Nothing in the answer matched head_sha, created_at."',
        "body:",
      ].join("\n"),
    );
    expect(() => readSaved(dir)).toThrow(
      /pushes-1 holds no list \(Nothing in the answer matched head_sha, created_at\.\)/,
    );
  });
});

describe("owed-items.mjs property (fixed seed): every owed item lands in exactly one batch, and nothing else", () => {
  // Rule, from docs/outside-intake.md, "What a round lists": on the day's first round, an open item
  // is listed exactly when it is not waiting on its author, not opened by an automation account or
  // (outside `from-app`) by an account that can write, not in flight, and it has no crew reply, its
  // newest outside act is newer than the crew's newest reply, or it is an accepted pull request; each
  // listed item sits in exactly one batch of at most 20, the no-reply ones before the rest.
  function mulberry32(seed: string) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    let a = h >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const SEED = "inf-11460-owed-items-v1";
  const ROUNDS = 400;

  it(`holds over ${ROUNDS} generated rounds (seed ${SEED})`, () => {
    const rand = mulberry32(SEED);
    const chance = (p: number) => rand() < p;
    const base = Date.parse("2026-11-20T00:00:00Z");
    const iso = (hours: number) => new Date(base + hours * 3_600_000).toISOString();
    const writers = ["maintainer-1", "maintainer-2"];
    let listedTotal = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const count = Math.floor(rand() * 70);
      const open: SavedItem[] = [];
      const comments: SavedComment[] = [];
      const pulls: { number: number; head: { sha: string } }[] = [];
      const pushes: { head_sha: string; created_at: string }[] = [];
      const inFlight: number[] = [];
      const expected = new Map<number, "fresh" | "follow">();
      for (let n = 1; n <= count; n++) {
        const created = Math.floor(rand() * 400);
        const byWriter = chance(0.1);
        const bot = !byWriter && chance(0.05);
        const labels = [chance(0.5) ? "bug" : "idea"];
        if (chance(0.1)) labels.push("waiting on author");
        if (chance(0.15)) labels.push("from-app");
        const pull = chance(0.3);
        if (pull && chance(0.3)) labels.push("accepted");
        const acts: { at: number; crew: boolean }[] = [];
        for (let c = Math.floor(rand() * 5); c > 0; c--) {
          const at = created + 1 + Math.floor(rand() * 100);
          const isCrew = chance(0.5);
          const who = isCrew
            ? writers[Math.floor(rand() * 2)]!
            : chance(0.2)
              ? "dependabot[bot]"
              : `reporter-${n}-${c}`;
          const botComment = who.endsWith("[bot]");
          comments.push(
            comment(n, iso(at), who, isCrew ? "MEMBER" : "NONE", botComment ? "Bot" : "User"),
          );
          if (!botComment) acts.push({ at, crew: isCrew });
        }
        const author = byWriter ? "maintainer-2" : bot ? "renovate[bot]" : `reporter-${n}`;
        open.push(
          item(n, iso(created), {
            author,
            association: byWriter ? "MEMBER" : "NONE",
            type: bot ? "Bot" : "User",
            labels,
            pull,
            comments: comments.filter((c) => c.issue_url!.endsWith(`/issues/${n}`)).length,
          }),
        );
        if (pull) {
          const sha = n.toString(16).padStart(40, "0");
          pulls.push({ number: n, head: { sha } });
          if (chance(0.4)) {
            const at = created + Math.floor(rand() * 100);
            pushes.push({ head_sha: sha, created_at: iso(at) });
            acts.push({ at, crew: false });
          }
        }
        const flying = chance(0.1);
        if (flying) inFlight.push(n);
        // The expected answer, worked out from the rule's words over what was generated.
        if (
          labels.includes("waiting on author") ||
          bot ||
          (byWriter && !labels.includes("from-app")) ||
          flying
        )
          continue;
        const crewTimes = acts.filter((a) => a.crew).map((a) => a.at);
        const outsideTimes = acts.filter((a) => !a.crew).map((a) => a.at);
        const newestCrew = crewTimes.length ? Math.max(...crewTimes) : null;
        const newestOutside = outsideTimes.length ? Math.max(...outsideTimes) : null;
        if (newestCrew === null) expected.set(n, "fresh");
        else if (
          (newestOutside !== null && newestOutside > newestCrew) ||
          (pull && labels.includes("accepted"))
        )
          expected.set(n, "follow");
      }
      const result = owedItems({
        since: null,
        open,
        comments,
        pulls,
        pushes,
        inFlight,
        permissions: { "maintainer-1": "admin", "maintainer-2": "write" },
      });
      const flat = result.batches.flat();
      expect(new Set(flat).size, `round ${round}: an item sits in two batches`).toBe(flat.length);
      expect(
        result.batches.every((b) => b.length > 0 && b.length <= BATCH_SIZE),
        `round ${round}: batch size`,
      ).toBe(true);
      expect(
        [...flat].sort((a, b) => a - b),
        `round ${round}: listed set`,
      ).toEqual([...expected.keys()].sort((a, b) => a - b));
      const firstFollow = flat.findIndex((n) => expected.get(n) === "follow");
      if (firstFollow >= 0)
        expect(
          flat.slice(firstFollow).every((n) => expected.get(n) === "follow"),
          `round ${round}: lane order`,
        ).toBe(true);
      listedTotal += flat.length;
    }
    // The generator reaches the interesting cases: many rounds list several batches.
    expect(listedTotal).toBeGreaterThan(ROUNDS * 10);
  });
});

describe("rule-text.mjs, the saved prompt's hash", () => {
  it("names the hash of the prompt the page quotes, which the evaluations serve as the rule", () => {
    const page = readFileSync(PAGE, "utf8");
    const { text, named, hash } = ruleText(page);
    expect(named).toBe(hash);
    expect(text).toBe(extractRulePrompt(loadIntakePage()));
    expect(execFileSync(process.execPath, [RULE_CLI], { encoding: "utf8" }).trim()).toBe(text);
  });

  it("fails a page whose prompt changed without its hash line, and a saved prompt that is not main's", () => {
    const dir = mkdtempSync(join(tmpdir(), "rule-text-"));
    dirs.push(dir);
    const page = readFileSync(PAGE, "utf8");
    const edited = join(dir, "page.md");
    writeFileSync(
      edited,
      page.replace(
        "> Every other follow-up waits in the backlog for the captain.",
        "> Every other follow-up waits.",
      ),
    );
    const stale = spawnSync(process.execPath, [RULE_CLI, "--check", "--page", edited], {
      encoding: "utf8",
    });
    expect(stale.status).toBe(1);
    expect(stale.stdout).toContain("Page mismatch");
    const { hash } = ruleText(page);
    const saved = spawnSync(
      process.execPath,
      [RULE_CLI, "--check", "--saved", "Rule text 0123456789ab"],
      { encoding: "utf8" },
    );
    expect(saved.status).toBe(1);
    expect(saved.stdout).toContain(`main's is ${hash}`);
    const same = spawnSync(
      process.execPath,
      [RULE_CLI, "--check", "--saved", `Rule text ${hash}`],
      { encoding: "utf8" },
    );
    expect(same.status).toBe(0);
  });
});
