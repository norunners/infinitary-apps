import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { AT, change, host, PARSER, run } from "../../../tests/helpers/combineHost";
import { combine, LEFT_OUT_WORDS } from "./combine";
import { stackRefsStand } from "./stackReplay";

vi.mock("../utilityQos", async (original) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(original),
);
vi.setConfig({ testTimeout: 40_000 });

// Intent: the approved host-apply plan keeps only the child's work, credit and order across a pure parent replay.
describe("an approved child on an earlier parent", () => {
  it("composes every clean or changed parent with zero or one intervening member, with or without a child clash", async () => {
    const at = host();
    const main = run(at.work, "rev-parse", "origin/main");
    const retired = change(at, {
      taskId: "retired",
      title: "feat: add a legacy report",
      files: { "src/legacy.ts": "export const legacy = true;\n" },
      approvedAt: 1,
    });
    const original = change(at, { ...PARSER, from: retired.head });
    const csv = { "src/csv.ts": "export const csv = true;\n" };
    const own = change(at, {
      taskId: "csv",
      title: "feat: export CSV",
      author: "Grace Crew",
      from: original.head,
      approvedAt: 3000,
      files: csv,
    });
    const child = {
      ...own,
      base: original.branch,
      after: original.taskId,
      admission: { approval: "csv-click", base: original.head },
    };
    const third = change(at, {
      taskId: "download",
      title: "feat: download CSV",
      approvedAt: 4000,
      from: child.head,
      files: { "src/download.ts": "export const download = true;\n" },
    });
    const above = { ...third, base: child.branch, after: child.taskId };
    for (const clean of [false, true]) {
      const parent = change(
        at,
        clean
          ? PARSER
          : { ...PARSER, files: { "src/parser.ts": "export const parse = Date.parse;\n" } },
      );
      for (const between of [false, true])
        for (const clash of [false, true]) {
          const mid = change(at, {
            taskId: "report",
            title: "feat: export the report",
            approvedAt: 2000,
            files: clash
              ? { "src/csv.ts": "export const csv = false;\n" }
              : { "src/json.ts": "export const json = true;\n" },
          });
          const members = [parent, ...(between ? [mid] : [])];
          const combined = await combine({
            repoDir: at.home,
            defaultBranch: "main",
            at: AT,
            changes: [...members, child, above],
            stackReplay: () => ({
              original: { head: original.head, base: retired.head },
              steps: [{ head: parent.head, base: main }],
            }),
          });
          const accepted = clean && !(between && clash);
          expect(combined.members.map((m) => m.head)).toEqual(
            [...members, ...(accepted ? [child, above] : [])].map((c) => c.head),
          );
          const names = [
            "src/parser.ts",
            "src/report.ts",
            ...(between ? [clash ? "src/csv.ts" : "src/json.ts"] : []),
            ...(accepted ? ["src/csv.ts", "src/download.ts"] : []),
          ].sort();
          expect(run(at.home, "ls-tree", "-r", "--name-only", combined.head).split("\n")).toEqual(
            names,
          );
          if (clean && !between && !clash) {
            // A blob id and an unrelated commit are real objects but neither is the parent's admitted base.
            const unavailable = run(at.home, "rev-parse", `${child.head}:src/csv.ts`);
            for (const wrong of [unavailable, child.head]) {
              const refused = await combine({
                repoDir: at.home,
                defaultBranch: "main",
                at: AT,
                changes: [parent, child],
                stackReplay: () => ({
                  original: { head: original.head, base: wrong },
                  steps: [{ head: parent.head, base: main }],
                }),
              });
              expect(refused.members.map((c) => c.head)).toEqual([parent.head]);
            }
          }
          if (accepted) {
            const commit = combined.members.find((m) => m.head === child.head)?.commit ?? "";
            expect(run(at.home, "show", "--format=%an", "--name-only", commit)).toBe(
              "Grace Crew\n\nsrc/csv.ts",
            );
            expect(run(at.home, "show", `${commit}:src/csv.ts`)).toBe(csv["src/csv.ts"].trim());
            expect(run(at.home, "rev-parse", `${commit}^`)).toBe(
              combined.members[members.length - 1]?.commit,
            );
          } else {
            expect(combined.waiting?.map((c) => c.head)).toEqual([above.head]);
            expect(combined.leftOut.map((l) => l.ahead)).toEqual([clean ? mid.taskId : undefined]);
          }
          expect(run(at.bare, "rev-parse", child.branch)).toBe(own.head);
        }
    }
  });
});

// A child may already contain both approved versions; it needs no host-side parent substitution.
it("uses the contained parent rather than replaying from a stale admission", async () => {
  const at = host();
  const old = change(at, PARSER);
  const parent = change(at, {
    ...PARSER,
    from: old.head,
    files: { "src/zone.ts": "export const zone = 'UTC';\n" },
  });
  const csv = change(at, {
    taskId: "csv",
    title: "feat: export CSV",
    from: parent.head,
    files: { "src/csv.ts": "export const csv = true;\n" },
    approvedAt: 3000,
  });
  const child = {
    ...csv,
    after: parent.taskId,
    base: parent.branch,
    admission: { approval: "csv-click", base: old.head },
  };
  const result = await combine({
    repoDir: at.home,
    defaultBranch: "main",
    at: AT,
    changes: [parent, child],
  });
  expect(result.members.map((m) => m.head)).toEqual([parent.head, child.head]);
  expect(run(at.home, "diff", "--name-only", `${result.head}^`, result.head)).toBe("src/csv.ts");
});

// A silent carrier advertisement says nothing about whether the approved ref moved.
it("aborts an interrupted carrier read instead of reporting a changed ref", async () => {
  const at = host();
  const parent = change(at, PARSER);
  run(at.home, "config", "protocol.ext.allow", "always");
  await expect(stackRefsStand(at.home, "ext::sleep 60", [parent], 500)).rejects.toMatchObject({
    killed: true,
  });
});

// Intent: INF-9159's approved plan (positions 2, 4 and 24/29 of PR #545): separate a mixed-base
// child's own authored range from its older-batch carrier constraints, verifying both in Git.
describe("mixed-base child descending from an older batch and its approved parent", () => {
  it("reproduces 0 -> 1 -> 10 conflicts across parent, kept-files and translation positions, keeping own credit", async () => {
    const at = host();
    const locales = ["ar", "de", "en", "es", "fr", "ja", "ko", "pt-BR", "zh-Hans"];
    const baseFiles: Record<string, string> = {
      "src/core/placed/placedSessions.ts": "export const placed = ['base'];\n",
      "src/p1.ts": "export const p1 = 0;\n",
      "src/p2.ts": "export const p2 = 0;\n",
      "src/p3.ts": "export const p3 = 0;\n",
      "src/p4.ts": "export const p4 = 0;\n",
    };
    for (const loc of locales) baseFiles[`i18n/${loc}.json`] = `{"sub":"base-${loc}"}\n`;
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    for (const [file, text] of Object.entries(baseFiles)) {
      const full = `${at.work}/${file}`;
      run(at.work, "rev-parse", "--git-dir");
      const { mkdirSync, writeFileSync } = await import("node:fs");
      const { dirname } = await import("node:path");
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
    run(at.work, "add", ".");
    run(at.work, "commit", "-qm", "chore: seed shared files");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");

    // Older batch (#521-like) carrying m0; parent builds on it, then child builds on parent.
    const m0 = change(at, {
      taskId: "old-member",
      title: "feat: old batch member",
      files: { "src/old.ts": "export const old = 1;\n" },
      approvedAt: 100,
    });
    const oldBatch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [m0],
      at: AT,
    });
    run(at.home, "push", "--quiet", "origin", `${oldBatch.head}:refs/heads/infinitary-batch/521`);
    run(at.work, "fetch", "--quiet", "origin", "infinitary-batch/521");
    // m0's batch merged onto main, and another change touched p1..p4 on main before parent rebased.
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(`${at.work}/src/old.ts`, "export const old = 1;\n");
    writeFileSync(`${at.work}/src/p1.ts`, "export const p1 = 'main';\n");
    writeFileSync(`${at.work}/src/p2.ts`, "export const p2 = 'main';\n");
    writeFileSync(`${at.work}/src/p3.ts`, "export const p3 = 'main';\n");
    writeFileSync(`${at.work}/src/p4.ts`, "export const p4 = 'main';\n");
    run(at.work, "add", ".");
    run(at.work, "commit", "-qm", "feat: merged old batch and main updates");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");

    // Parent built on oldBatch.head modifying p1..p4 to match main + its own extra file.
    const cleanParent = change(at, {
      taskId: "parent-8739",
      title: "feat: parent change",
      author: "Parent Author",
      from: oldBatch.head,
      approvedAt: 200,
      files: {
        "src/p1.ts": "export const p1 = 'main';\n",
        "src/p2.ts": "export const p2 = 'main';\n",
        "src/p3.ts": "export const p3 = 'main';\n",
        "src/p4.ts": "export const p4 = 'main';\n",
        "src/parentExtra.ts": "export const parentExtra = true;\n",
      },
    });
    // Child built on parent.head (so oldBatch.head -> parent.head -> child.head), marked onBatch.
    const childFiles: Record<string, string> = {
      "src/core/placed/placedSessions.ts": "export const placed = ['base', 'antigravity'];\n",
      "src/childOnly.ts": "export const childOnly = true;\n",
    };
    for (const loc of locales) childFiles[`i18n/${loc}.json`] = `{"sub":"child-${loc}"}\n`;
    const childOnCleanParent = {
      ...change(at, {
        taskId: "child-8756",
        title: "feat: antigravity child",
        author: "Grace Crew",
        from: cleanParent.head,
        approvedAt: 300,
        files: childFiles,
      }),
      after: cleanParent.taskId,
      base: cleanParent.branch,
      onBatch: { head: oldBatch.head, members: [{ taskId: m0.taskId, head: m0.head }] },
    };

    const mergedWith = (taskId: string) => (taskId === m0.taskId ? m0.head : undefined);

    // An intervening change moves p1..p4 from main -> main-v2 after parent, so replaying child
    // from oldBatch (where p1..p4 were 0) clashes in all 4 files, while replaying from parent
    // (where p1..p4 already match main) combines with 0 conflicts.
    const pos2Move = change(at, {
      taskId: "pos2-move",
      title: "feat: move p1..p4 on top of main",
      approvedAt: 220,
      files: {
        "src/p1.ts": "export const p1 = 'main-v2';\n",
        "src/p2.ts": "export const p2 = 'main-v2';\n",
        "src/p3.ts": "export const p3 = 'main-v2';\n",
        "src/p4.ts": "export const p4 = 'main-v2';\n",
      },
    });
    const conflictsAt = (ontoHead: string, mergeBase: string) => {
      try {
        run(
          at.home,
          "merge-tree",
          "--write-tree",
          "--name-only",
          "--no-messages",
          `--merge-base=${mergeBase}`,
          ontoHead,
          childOnCleanParent.head,
        );
        return [];
      } catch (caught) {
        return String((caught as { stdout?: unknown }).stdout ?? "")
          .trim()
          .split("\n")
          .slice(1)
          .filter(Boolean);
      }
    };

    // Position 2 (after parent + non-overlapping p1..p4 update): 0 conflicts through combine
    // (fixture check confirms oldBatch boundary would falsely clash on 4 files).
    const pos2 = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      at: AT,
      changes: [cleanParent, pos2Move, childOnCleanParent],
      mergedWith,
    });
    expect(pos2.leftOut).toEqual([]);
    expect(pos2.members.map((m) => m.taskId)).toEqual([
      cleanParent.taskId,
      pos2Move.taskId,
      childOnCleanParent.taskId,
    ]);
    const childCommit = pos2.members[2]?.commit ?? "";
    expect(run(at.home, "show", "--format=%an", "--no-patch", childCommit)).toBe("Grace Crew");
    const changedAtPos2 = run(at.home, "diff", "--name-only", `${childCommit}^`, childCommit).split(
      "\n",
    );
    expect(changedAtPos2).not.toContain("src/parentExtra.ts");
    expect(changedAtPos2).toContain("src/childOnly.ts");
    // Fixture confirmation: replaying from oldBatch onto pos2Move would falsely clash in 4 files.
    expect(conflictsAt(pos2.members[1]?.commit ?? "", oldBatch.head)).toHaveLength(4);

    // Position 4 (kept-files member edits placedSessions.ts): combine leaves child out naming keptFiles.
    const keptFiles = change(at, {
      taskId: "pos4-kept-files",
      title: "feat: kept files",
      approvedAt: 250,
      files: { "src/core/placed/placedSessions.ts": "export const placed = ['base', 'kept'];\n" },
    });
    const pos4 = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      at: AT,
      changes: [cleanParent, keptFiles, childOnCleanParent],
      mergedWith,
    });
    expect(pos4.members.map((m) => m.taskId)).toEqual([cleanParent.taskId, keptFiles.taskId]);
    expect(pos4.leftOut).toHaveLength(1);
    expect(pos4.leftOut[0]).toMatchObject({
      change: { taskId: childOnCleanParent.taskId },
      ahead: keptFiles.taskId,
      stackFrom: cleanParent.head,
      clash: true,
    });
    // Fixture confirmation: exactly 1 conflicting path from cleanParent.head at position 4.
    expect(conflictsAt(pos4.head, cleanParent.head)).toEqual(["src/core/placed/placedSessions.ts"]);

    // Position 24/29 (translation member edits all 9 locale files): combine leaves child out;
    // fixture merge-tree from cleanParent.head confirms 10 conflicting paths (1 + 9).
    const transFiles: Record<string, string> = {};
    for (const loc of locales) transFiles[`i18n/${loc}.json`] = `{"sub":"reasoning-${loc}"}\n`;
    const pos24Member = change(at, {
      taskId: "pos24-translations",
      title: "feat: custom reasoning levels",
      approvedAt: 260,
      files: transFiles,
    });
    const pos24 = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      at: AT,
      changes: [cleanParent, keptFiles, pos24Member, childOnCleanParent],
      mergedWith,
    });
    expect(pos24.leftOut).toHaveLength(1);
    expect(pos24.leftOut[0]).toMatchObject({
      change: { taskId: childOnCleanParent.taskId },
      ahead: keptFiles.taskId,
      stackFrom: cleanParent.head,
      clash: true,
    });
    expect(conflictsAt(pos24.head, cleanParent.head)).toHaveLength(10);

    // An unmet carrier constraint (m0 neither ahead nor merged) no longer refuses the child when
    // its own difference from the parent still combines (INF-10199): it goes as that difference
    // alone, carrying nothing of m0's.
    const missingCarrier = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      at: AT,
      changes: [cleanParent, childOnCleanParent],
    });
    expect(missingCarrier.leftOut).toEqual([]);
    expect(missingCarrier.members.map((member) => member.taskId)).toEqual([
      cleanParent.taskId,
      childOnCleanParent.taskId,
    ]);
    const carriedChild = missingCarrier.members[1]?.commit as string;
    expect(
      run(at.home, "diff", "--name-only", `${carriedChild}^`, carriedChild).split("\n").sort(),
    ).toEqual(Object.keys(childFiles).sort());
  });

  it("refuses the narrower parent range when oldBatch and parent are incomparable", async () => {
    const at = host();
    const m0 = change(at, {
      taskId: "old-member",
      title: "feat: old batch member",
      files: { "src/old.ts": "export const old = 1;\n" },
      approvedAt: 100,
    });
    const oldBatch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [m0],
      at: AT,
    });
    run(at.home, "push", "--quiet", "origin", `${oldBatch.head}:refs/heads/infinitary-batch/522`);
    run(at.work, "fetch", "--quiet", "origin", "infinitary-batch/522");
    // Parent branches directly from main (does NOT contain oldBatch.head).
    const parent = change(at, {
      taskId: "parent-side",
      title: "feat: parent on main",
      files: { "src/parent.ts": "export const parent = 1;\n" },
      approvedAt: 200,
    });
    // An intervening member edits src/parent.ts differently after parent.
    const intervening = {
      ...change(at, {
        taskId: "intervening",
        title: "feat: update parent file",
        from: parent.head,
        files: { "src/parent.ts": "export const parent = 2;\n" },
        approvedAt: 250,
      }),
      after: parent.taskId,
      base: parent.branch,
    };
    // Child merges parent and oldBatch (incomparable bases), plus adds its own file.
    run(at.work, "checkout", "--quiet", "-B", "fm/incomparable", oldBatch.head);
    run(at.work, "merge", "--quiet", "--no-ff", parent.head, "-m", "merge parent");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(`${at.work}/src/child.ts`, "export const child = 1;\n");
    run(at.work, "add", "src/child.ts");
    run(at.work, "commit", "-qm", "feat: child work");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/fm/incomparable");
    const childHead = run(at.work, "rev-parse", "HEAD");
    const child = {
      taskId: "child-incomp",
      branch: "fm/incomparable",
      head: childHead,
      title: "feat: child on incomparable bases",
      body: "",
      at: 300,
      after: parent.taskId,
      base: parent.branch,
      onBatch: { head: oldBatch.head, members: [{ taskId: m0.taskId, head: m0.head }] },
    };
    // Because oldBatch.head is not an ancestor of parent.head, combine refuses the narrower
    // parent range and measures from oldBatch.head, which clashes on src/parent.ts (whereas
    // wrongly narrowing to parent.head would silently accept it).
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      at: AT,
      changes: [m0, parent, intervening, child],
    });
    expect(result.members.map((m) => m.taskId)).toEqual([
      m0.taskId,
      parent.taskId,
      intervening.taskId,
    ]);
    expect(result.leftOut).toHaveLength(1);
    expect(result.leftOut[0]?.reason).toContain(oldBatch.head);
  });
});

// Intent: docs/forge.md, "a batch carries it only once that base is already in", and
// BatchChange.base: a stacked pull request never goes without its stacked branch's work, whether
// or not it was rebuilt on a batch version (INF-10927's review of INF-10875's fix A).
describe("a stacked pull request in a batch", () => {
  it("goes only while the batch holds its stacked branch, for every base place and rebuilt or not", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const zones = { "src/zones.ts": "export const zone = 'UTC';\n" };
    const stacked: BatchChange = {
      ...change(at, {
        taskId: "task-zones",
        title: "feat(parser): name the time zone in errors",
        files: zones,
        from: parser.head,
        approvedAt: 3_000,
      }),
      base: parser.branch,
    };
    // A batch version that carried the stacked branch, and the change rebuilt on it.
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });
    run(at.home, "push", "--quiet", "origin", `${batch.head}:refs/heads/infinitary-batch/40`);
    const rebuiltOn = change(at, {
      taskId: "task-zones-rebuilt",
      title: stacked.title,
      files: { "src/zones.ts": "export const zone = 'Etc/UTC';\n" },
      from: "origin/infinitary-batch/40",
      approvedAt: 3_000,
    });
    const rebuilt: BatchChange = {
      ...stacked,
      branch: rebuiltOn.branch,
      head: rebuiltOn.head,
      onBatch: { head: batch.head, members: [{ taskId: parser.taskId, head: parser.head }] },
    };

    let cases = 0;
    for (const place of ["absent", "ahead", "merged"] as const) {
      if (place === "merged") {
        // The stacked branch merged as one rewritten commit.
        run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
        run(at.work, "checkout", parser.head, "--", "src/parser.ts");
        run(at.work, "commit", "-qm", "fix(parser): read dates with a time zone (#31)");
        run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
      }
      for (const version of [stacked, rebuilt]) {
        const result = await combine({
          repoDir: at.home,
          defaultBranch: "main",
          changes: place === "ahead" ? [parser, version] : [version],
          at: AT,
        });
        const label = `${place}, ${version.onBatch ? "rebuilt" : "as approved"}`;
        if (place === "absent") {
          expect(result.members, label).toEqual([]);
          expect(result.leftOut, label).toEqual([
            { change: version, reason: LEFT_OUT_WORDS.stacked(parser.branch) },
          ]);
        } else {
          expect(result.leftOut, label).toEqual([]);
          expect(result.members.at(-1)?.head, label).toBe(version.head);
          expect(run(at.home, "show", `${result.head}:src/parser.ts`), label).toBe(
            PARSER.files["src/parser.ts"].trim(),
          );
        }
        cases++;
      }
    }
    expect(cases).toBe(6);
  });
});
