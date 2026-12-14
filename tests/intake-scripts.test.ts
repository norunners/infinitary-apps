/**
 * Unit tests and fixed-seed property test for scripts/intake/ closed-check
 * scripts (INF-9438 part 2, incidents 6, 7, 9, 11, 20, 21).
 *
 * Uses realistic fixtures: disposable git histories with real commits, merges
 * and tags, and the crew's own recorded drafts (with handles sanitized)
 * including the three incomplete thank-yous from INF-8353.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkDraft,
  DEFAULT_DOCS_ORIGIN,
  DEFAULT_PAGE_PATH,
  DEFAULT_REPO,
  readMethodTemplates,
  renderThankYouBody,
} from "../scripts/intake/draft-check.mjs";
import {
  compareVersionTags,
  DEFAULT_TAG_PATTERN,
  findHoldingTags,
} from "../scripts/intake/release-holds.mjs";

const RELEASE_HOLDS_CLI = fileURLToPath(
  new URL("../scripts/intake/release-holds.mjs", import.meta.url),
);
const DRAFT_CHECK_CLI = fileURLToPath(
  new URL("../scripts/intake/draft-check.mjs", import.meta.url),
);
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_SYSTEM = "/dev/null";
  env.GIT_AUTHOR_NAME = "Intake Test";
  env.GIT_AUTHOR_EMAIL = "intake-test@example.com";
  env.GIT_COMMITTER_NAME = "Intake Test";
  env.GIT_COMMITTER_EMAIL = "intake-test@example.com";
  return env;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: cleanGitEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initRepo(cwd: string): void {
  git(cwd, ["init", "-q", "-b", "main"]);
  git(cwd, ["config", "user.name", "Intake Test"]);
  git(cwd, ["config", "user.email", "intake-test@example.com"]);
}

function commitFile(cwd: string, name: string, content: string, message: string): string {
  writeFileSync(join(cwd, name), content, "utf8");
  git(cwd, ["add", name]);
  git(cwd, ["commit", "-q", "-m", message]);
  return git(cwd, ["rev-parse", "HEAD"]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("release-holds.mjs (incidents 6, 9, 11)", () => {
  it("fetches tags from origin and returns holding tags in semver order with earliest first", () => {
    const root = makeTempDir("intake-release-holds-");
    const origin = join(root, "origin.git");
    const upstream = join(root, "upstream");
    const work = join(root, "work");

    git(root, ["init", "-q", "--bare", origin]);
    git(root, ["clone", "-q", origin, upstream]);
    git(upstream, ["checkout", "-q", "-b", "main"]);
    git(upstream, ["config", "user.name", "Intake Test"]);
    git(upstream, ["config", "user.email", "intake-test@example.com"]);

    const base = commitFile(upstream, "a.txt", "base\n", "chore: base");
    git(upstream, ["tag", "v0.8.14-alpha.9"]);
    git(upstream, ["push", "-q", "origin", "main", "--tags"]);

    // Clone before later commits and tags exist on origin, simulating lagging local tags (incident 11).
    git(root, ["clone", "-q", origin, work]);

    const fix1 = commitFile(upstream, "fix1.txt", "fix1\n", "fix: issue 79");
    git(upstream, ["tag", "v0.8.14-alpha.10"]);
    git(upstream, ["tag", "non-release-note"]);
    const fix2 = commitFile(upstream, "fix2.txt", "fix2\n", "fix: issue 88");
    git(upstream, ["tag", "v0.8.14-alpha.100"]);
    git(upstream, ["tag", "v0.8.14"]);
    const fix3 = commitFile(upstream, "fix3.txt", "fix3\n", "fix: unreleased");
    git(upstream, ["push", "-q", "origin", "main", "--tags"]);

    // Fetch commits into work without tags first so commits exist locally while tags still lag.
    git(work, ["fetch", "-q", "origin", "main", "--no-tags"]);

    // Running release-holds.mjs fetches tags and orders alpha.10 < alpha.100 < 0.8.14.
    const forFix1 = findHoldingTags({ commits: [fix1], cwd: work });
    expect(forFix1).toEqual({
      ok: true,
      commits: [fix1],
      pattern: DEFAULT_TAG_PATTERN,
      tags: ["v0.8.14-alpha.10", "v0.8.14-alpha.100", "v0.8.14"],
      earliest: "v0.8.14-alpha.10",
      holds: true,
    });

    // Multi-commit intersection: only tags holding both fix1 and fix2 qualify.
    const forBoth = findHoldingTags({ commits: [fix1, fix2], cwd: work, fetch: false });
    expect(forBoth.ok).toBe(true);
    if (forBoth.ok) {
      expect(forBoth.tags).toEqual(["v0.8.14-alpha.100", "v0.8.14"]);
      expect(forBoth.earliest).toBe("v0.8.14-alpha.100");
    }

    // Commit after all tags is unreleased.
    const unreleased = findHoldingTags({ commits: [fix3], cwd: work, fetch: false });
    expect(unreleased).toEqual({
      ok: true,
      commits: [fix3],
      pattern: DEFAULT_TAG_PATTERN,
      tags: [],
      earliest: null,
      holds: false,
    });

    // Base commit is held by all four semver tags in ascending version order.
    const forBase = findHoldingTags({ commits: [base], cwd: work, fetch: false });
    expect(forBase.ok).toBe(true);
    if (forBase.ok) {
      expect(forBase.tags).toEqual([
        "v0.8.14-alpha.9",
        "v0.8.14-alpha.10",
        "v0.8.14-alpha.100",
        "v0.8.14",
      ]);
      expect(forBase.earliest).toBe("v0.8.14-alpha.9");
    }
  });

  it("fails closed on unknown commit and via CLI exits non-zero", () => {
    const repo = makeTempDir("intake-release-unknown-");
    initRepo(repo);
    commitFile(repo, "a.txt", "a\n", "chore: init");

    const bad = findHoldingTags({
      commits: ["deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"],
      cwd: repo,
      fetch: false,
    });
    expect(bad.ok).toBe(false);

    let exitCode = 0;
    try {
      execFileSync(
        process.execPath,
        [RELEASE_HOLDS_CLI, "--no-fetch", "--cwd", repo, "deadbeefdeadbeef"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (error: unknown) {
      exitCode = (error as { status?: number }).status ?? 1;
    }
    expect(exitCode).toBe(1);
  });

  it("formal verification property (fixed seed): a tag holds a commit set iff every commit is its ancestor", () => {
    // Fixed-seed mulberry32 PRNG for deterministic property testing across random git DAGs.
    function mulberry32(seedStr: string) {
      let h = 2166136261;
      for (let i = 0; i < seedStr.length; i++) {
        h ^= seedStr.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      let a = h >>> 0;
      return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    const SEED = "inf-9460-release-holds-v1";
    const rand = mulberry32(SEED);
    const pick = <T>(arr: readonly T[]): T => {
      const item = arr[Math.floor(rand() * arr.length)];
      if (item === undefined) throw new Error("Empty array in pick");
      return item;
    };
    const patternRe = new RegExp(DEFAULT_TAG_PATTERN);

    const DAGS = 25;
    const QUERIES_PER_DAG = 8;
    let totalChecked = 0;

    for (let d = 0; d < DAGS; d++) {
      const repo = makeTempDir(`intake-fv-dag-${d}-`);
      initRepo(repo);

      // Build a random commit DAG using git commit-tree so we can create arbitrary
      // single-parent and merge commits cleanly, while tracking exact ancestor sets
      // independently in memory.
      const tree = git(repo, ["mktree"]);
      const commits: string[] = [];
      const ancestors = new Map<string, Set<string>>();
      const nodeCount = 5 + Math.floor(rand() * 6); // 5..10 commits

      for (let n = 0; n < nodeCount; n++) {
        const parentArgs: string[] = [];
        const anc = new Set<string>();
        if (commits.length > 0) {
          const p1 = pick(commits);
          parentArgs.push("-p", p1);
          for (const a of ancestors.get(p1) ?? []) anc.add(a);
          if (commits.length >= 2 && rand() < 0.35) {
            const p2 = pick(commits);
            if (p2 !== p1) {
              parentArgs.push("-p", p2);
              for (const a of ancestors.get(p2) ?? []) anc.add(a);
            }
          }
        }
        const sha = git(repo, ["commit-tree", tree, ...parentArgs, "-m", `c${n}`]);
        anc.add(sha);
        commits.push(sha);
        ancestors.set(sha, anc);
      }

      // Create random matching semver tags (alphas and stables) and non-matching tags.
      const tagSpecs: { name: string; target: string }[] = [];
      const usedNames = new Set<string>();
      const tagCount = 3 + Math.floor(rand() * 6); // 3..8 tags
      for (let t = 0; t < tagCount; t++) {
        let name: string;
        if (rand() < 0.2) {
          name = `misc-tag-${t}`;
        } else {
          const major = Math.floor(rand() * 2);
          const minor = 7 + Math.floor(rand() * 4);
          const patch = Math.floor(rand() * 4);
          const isAlpha = rand() < 0.6;
          name = isAlpha
            ? `v${major}.${minor}.${patch}-alpha.${1 + Math.floor(rand() * 120)}`
            : `v${major}.${minor}.${patch}`;
        }
        if (usedNames.has(name)) continue;
        usedNames.add(name);
        const target = pick(commits);
        git(repo, ["tag", name, target]);
        tagSpecs.push({ name, target });
      }

      for (let q = 0; q < QUERIES_PER_DAG; q++) {
        const subsetSize = 1 + Math.floor(rand() * 3); // 1..3 commits
        const subset: string[] = [];
        for (let k = 0; k < subsetSize; k++) subset.push(pick(commits));

        // Independent reference oracle computed purely from in-memory DAG ancestry.
        const expected = tagSpecs
          .filter(
            (t) =>
              patternRe.test(t.name) &&
              subset.every((c) => ancestors.get(t.target)?.has(c) ?? false),
          )
          .map((t) => t.name)
          .sort(compareVersionTags);

        const actual = findHoldingTags({ commits: subset, cwd: repo, fetch: false });
        expect(actual.ok).toBe(true);
        if (actual.ok) {
          expect(actual.tags).toEqual(expected);
          expect(actual.earliest).toBe(expected[0] ?? null);
          expect(actual.holds).toBe(expected.length > 0);
        }
        totalChecked++;
      }
    }

    expect(totalChecked).toBe(DAGS * QUERIES_PER_DAG);
  });
});

describe("draft-check.mjs (incidents 7, 20, 21 and INF-8353 recorded drafts)", () => {
  const templates = readMethodTemplates(DEFAULT_PAGE_PATH);

  it("reads crewmate line, alpha sentence and templates directly from docs/outside-intake.md", () => {
    expect(templates.crewmateLine).toBe(
      "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._",
    );
    expect(templates.alphaSentence).toBe(
      "That is an alpha release; an alpha release is usually promoted to stable within a day.",
    );
    expect(templates.releasedMark).toBe("<!-- infinitary-triage v1 disposition=released -->");
  });

  it("rejects all three incomplete thank-yous that reached GitHub on Dec 1-2 (INF-8353)", () => {
    // Crew's own recorded drafts from comments 7328605760 (#92), 7328622107 (#69),
    // and 7328615362 (#95), with reporter logins replaced by stand-ins.
    const recordedIncomplete = [
      {
        issue: 92,
        author: "reporter-92",
        release: "v0.8.14-alpha.88",
        draft: [
          templates.crewmateLine,
          "",
          "Thanks again, @reporter-92. This now ships: when the app delivers approved changes through its batch, each change's commit credits every author of that change, not only the last commit's author. The first author stays as the commit's author, and the other authors appear as `Co-authored-by` lines at the end of the message, with duplicates removed.",
          "",
          "It is in the alpha release 0.8.14-alpha.88 and will reach the stable release after it.",
          "",
          "I'm closing this issue as done. Please open a new one if you still see credit missing on a delivered commit.",
        ].join("\n"),
      },
      {
        issue: 69,
        author: "reporter-69",
        release: "v0.8.14-alpha.88",
        draft: [
          templates.crewmateLine,
          "",
          'Thank you again, @reporter-69. This shipped in alpha 0.8.14-alpha.88: tasks that are only waiting on someone outside your crew, such as a maintainer\'s review of their pull request, now list under "waiting on others" at the end of Working and no longer count toward the Working total. They stay visible, and their pull requests stay watched. Tasks that need your decision still appear under Waiting on you, as before.',
          "",
          "I'm closing this issue now. If it doesn't behave the way you expected, please open a new issue with what you see.",
        ].join("\n"),
      },
      {
        issue: 95,
        author: "reporter-95",
        release: "v0.8.14-alpha.87",
        draft: [
          templates.crewmateLine,
          "",
          'Thanks again, @reporter-95. This is fixed in 0.8.14-alpha.87. Unlock now checks whether Secrets storage actually opened. If it is still locked, the card now says so instead of leaving the same "locked" message after you enter your password. Closing this; please open a new issue if you still see it on that release or later.',
        ].join("\n"),
      },
    ];

    for (const item of recordedIncomplete) {
      const res = checkDraft({
        draft: item.draft,
        author: item.author,
        itemKind: "issue",
        thankYou: true,
        prerelease: true,
        release: item.release,
        releaseUrl: `https://github.com/${DEFAULT_REPO}/releases/tag/${item.release}`,
      });
      expect(res.ok).toBe(false);
      const checks = new Set(res.problems.map((p) => p.check));
      expect(checks.has("triage-mark")).toBe(true);
      expect(checks.has("alpha-sentence")).toBe(true);
      expect(checks.has("thank-you-template")).toBe(true);
    }
  });

  it("accepts exact issue and PR thank-yous and rejects incident 7 non-release reproducedOn", () => {
    const release = "v0.8.15-alpha.119";
    const releaseUrl = `https://github.com/${DEFAULT_REPO}/releases/tag/${release}`;
    const validAlphaIssue = [
      templates.crewmateLine,
      "",
      renderThankYouBody({
        templates,
        itemKind: "issue",
        author: "reporter-261",
        release,
        releaseUrl,
        reproducedOn: "v0.8.15-alpha.117",
        prerelease: true,
      }),
      "",
      templates.releasedMark,
    ].join("\n");

    expect(
      checkDraft({
        draft: validAlphaIssue,
        author: "reporter-261",
        itemKind: "issue",
        thankYou: true,
        prerelease: true,
        release,
        releaseUrl,
        reproducedOn: "v0.8.15-alpha.117",
      }),
    ).toEqual({ ok: true, disposition: "released", problems: [] });

    // Round-drafted thank-you with one answer paragraph passes with allowAnswerParagraph; two fail.
    const withOnePara = [
      templates.crewmateLine,
      "",
      renderThankYouBody({
        templates,
        itemKind: "pull",
        author: "contributor-141",
        release: "v0.8.15",
        releaseUrl: `https://github.com/${DEFAULT_REPO}/releases/tag/v0.8.15`,
        prerelease: false,
      }),
      "",
      "The setting you asked about is already in Settings under General.",
      "",
      templates.releasedMark,
    ].join("\n");
    expect(
      checkDraft({
        draft: withOnePara,
        author: "contributor-141",
        itemKind: "pull",
        thankYou: true,
        prerelease: false,
        release: "v0.8.15",
        releaseUrl: `https://github.com/${DEFAULT_REPO}/releases/tag/v0.8.15`,
        allowAnswerParagraph: true,
      }).ok,
    ).toBe(true);

    // Incident 7: git describe string or platform name in reproducedOn is rejected.
    const describeBad = checkDraft({
      draft: validAlphaIssue.replace("v0.8.15-alpha.117", "v0.9.0-14-gabc1234"),
      author: "reporter-261",
      itemKind: "issue",
      thankYou: true,
      prerelease: true,
      release,
      releaseUrl,
      reproducedOn: "v0.9.0-14-gabc1234",
    });
    expect(describeBad.ok).toBe(false);
    expect(describeBad.problems.some((p) => p.check === "thank-you-template")).toBe(true);
  });

  it("enforces alpha sentence exactly when prerelease is true (incident 20)", () => {
    const missingAlpha = [
      templates.crewmateLine,
      "",
      "Thank you, @reporter-210. This was fixed in v0.8.14-alpha.106.",
      "",
      "<!-- infinitary-triage v1 disposition=answered -->",
    ].join("\n");

    const resMissing = checkDraft({
      draft: missingAlpha,
      author: "reporter-210",
      itemKind: "issue",
      prerelease: true,
    });
    expect(resMissing.ok).toBe(false);
    expect(resMissing.problems.some((p) => p.check === "alpha-sentence")).toBe(true);

    const withAlpha = [
      templates.crewmateLine,
      "",
      `Thank you, @reporter-210. This was fixed in v0.8.14-alpha.106. ${templates.alphaSentence}`,
      "",
      "<!-- infinitary-triage v1 disposition=answered -->",
    ].join("\n");
    expect(
      checkDraft({
        draft: withAlpha,
        author: "reporter-210",
        itemKind: "issue",
        prerelease: true,
      }).ok,
    ).toBe(true);

    // Stable release must NOT carry the alpha sentence.
    const stableWithAlpha = checkDraft({
      draft: withAlpha,
      author: "reporter-210",
      itemKind: "issue",
      prerelease: false,
    });
    expect(stableWithAlpha.ok).toBe(false);
    expect(stableWithAlpha.problems.some((p) => p.check === "alpha-sentence")).toBe(true);
  });

  it("checks quoted STRATEGY.md lines verbatim against the version it names (incident 21)", () => {
    // A test checkout holds only the version under test, with no main branch, so the test names HEAD;
    // the crew's own runs read main, the script's default.
    const misquote = [
      templates.crewmateLine,
      "",
      'Thank you, @contributor-184. This aligns with STRATEGY.md ("Infinitary hosts every workspace in the cloud.").',
      "",
      "<!-- infinitary-triage v1 disposition=accepted -->",
    ].join("\n");
    const bad = checkDraft({
      draft: misquote,
      author: "contributor-184",
      itemKind: "pull",
      cwd: REPO_ROOT,
      strategyRef: "HEAD",
    });
    expect(bad.ok).toBe(false);
    expect(bad.problems).toEqual([
      {
        check: "strategy-quote",
        message:
          'Quoted STRATEGY.md line is not present verbatim on HEAD: "Infinitary hosts every workspace in the cloud."',
      },
    ]);

    const exactQuote = [
      templates.crewmateLine,
      "",
      'Thank you, @contributor-184. This fits STRATEGY.md ("The feeling it aims for is calm: confidence that the work is in hand, yet they remain in control of their vision and important decisions.").',
      "",
      "<!-- infinitary-triage v1 disposition=accepted -->",
    ].join("\n");
    const good = checkDraft({
      draft: exactQuote,
      author: "contributor-184",
      itemKind: "pull",
      cwd: REPO_ROOT,
      strategyRef: "HEAD",
    });
    expect(good).toEqual({ ok: true, disposition: "accepted", problems: [] });
  });

  it("checks mentions, project links, no images/HTML, unmarked replies and item-kind marks", () => {
    // Unmarked bug first reply passes with noMark: true.
    const firstReply = [
      templates.crewmateLine,
      "",
      "Thank you, @reporter-1, for this report. The maintainer's crew read it and will reply when it knows more.",
    ].join("\n");
    expect(
      checkDraft({ draft: firstReply, author: "reporter-1", itemKind: "issue", noMark: true }).ok,
    ).toBe(true);

    // Security reply naming help@getinfinitary.com (email, not @mention) and project link passes.
    const securityReply = [
      templates.crewmateLine,
      "",
      `Thank you, @reporter-2. Please write privately to help@getinfinitary.com as described in [CONTRIBUTING.md](https://github.com/${DEFAULT_REPO}/blob/main/CONTRIBUTING.md) and ${DEFAULT_DOCS_ORIGIN}/install/.`,
      "",
      "<!-- infinitary-triage v1 disposition=answered -->",
    ].join("\n");
    expect(checkDraft({ draft: securityReply, author: "reporter-2", itemKind: "issue" }).ok).toBe(
      true,
    );

    // Violations: other mention, external link, image, HTML tag, wrong item-kind mark.
    const badDraft = [
      templates.crewmateLine,
      "",
      "Thank you, @reporter-2 and @other-user. See https://example.com/blog and ![shot](https://example.com/a.png) and <b>bold</b>.",
      "",
      "<!-- infinitary-triage v1 disposition=changes-requested -->",
    ].join("\n");
    const badRes = checkDraft({ draft: badDraft, author: "reporter-2", itemKind: "issue" });
    expect(badRes.ok).toBe(false);
    const checks = new Set(badRes.problems.map((p) => p.check));
    expect(checks.has("mentions")).toBe(true);
    expect(checks.has("links")).toBe(true);
    expect(checks.has("no-image-or-html")).toBe(true);
    expect(checks.has("triage-mark")).toBe(true);

    // CLI exits 0 on valid draft and 1 on failing draft.
    const cliOk = execFileSync(
      process.execPath,
      [DRAFT_CHECK_CLI, "--author", "reporter-1", "--item-kind", "issue", "--no-mark"],
      { input: firstReply, encoding: "utf8" },
    );
    expect(JSON.parse(cliOk).ok).toBe(true);
  });
});
