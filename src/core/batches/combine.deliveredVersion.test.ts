import { expect, it, vi } from "vitest";
import { AT, change, host, PARSER, run, write } from "../../../tests/helpers/combineHost";
import { combine, landedCommits, missingCredit, pushBatch } from "./combine";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Intent: the approved receipt repair forbids guessing rewritten member commits
// from a later default-branch tip when the host supplied no delivery endpoint.
it("does not assign a later same-title commit without the host's merge endpoint", async () => {
  const at = host();
  const combined = await combine({
    repoDir: at.home,
    defaultBranch: "main",
    changes: [change(at, PARSER)],
    at: AT,
  });
  await pushBatch({
    repoDir: at.home,
    branch: "infinitary-batch/receipt",
    head: combined.head,
    expected: null,
  });
  run(at.work, "fetch", "--quiet", "origin");
  run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
  write(at.work, "README.md", "# Meter\n");
  run(at.work, "add", "-A");
  run(at.work, "commit", "-m", "docs: add a readme");
  run(at.work, "checkout", "--quiet", "-B", "rebased", "origin/infinitary-batch/receipt");
  run(at.work, "rebase", "--quiet", "main");
  const delivered = run(at.work, "rev-parse", "HEAD");
  write(at.work, "README.md", "# Meter\n\nDate parsing guide.\n");
  run(at.work, "add", "-A");
  run(at.work, "commit", "-m", PARSER.title);
  const later = run(at.work, "rev-parse", "HEAD");
  run(at.work, "push", "origin", "HEAD:refs/heads/main");

  const bounded = await landedCommits({
    repoDir: at.home,
    defaultBranch: "main",
    members: combined.members,
    merged: delivered,
  });
  expect(bounded.get(PARSER.taskId)).toBe(delivered);
  expect(bounded.get(PARSER.taskId)).not.toBe(later);
  const unknown = await landedCommits({
    repoDir: at.home,
    defaultBranch: "main",
    members: combined.members,
  });
  expect([...unknown]).toEqual([[PARSER.taskId, undefined]]);
});

// Intent: a supplied delivery endpoint, not later history, determines whether
// the merge retained original member commits or wrote new ones.
it("keeps rewritten receipts when a later merge also introduces the original commits", async () => {
  const at = host();
  const combined = await combine({
    repoDir: at.home,
    defaultBranch: "main",
    changes: [change(at, PARSER)],
    at: AT,
  });
  await pushBatch({
    repoDir: at.home,
    branch: "infinitary-batch/receipt",
    head: combined.head,
    expected: null,
  });
  run(at.work, "fetch", "--quiet", "origin");
  run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
  write(at.work, "README.md", "# Meter\n");
  run(at.work, "add", "-A");
  run(at.work, "commit", "-m", "docs: add a readme");
  run(at.work, "checkout", "--quiet", "-B", "rebased", "origin/infinitary-batch/receipt");
  run(at.work, "rebase", "--quiet", "main");
  const delivered = run(at.work, "rev-parse", "HEAD");
  run(
    at.work,
    "merge",
    "--no-ff",
    "-m",
    "chore: retain the original batch history",
    "origin/infinitary-batch/receipt",
  );
  run(at.work, "push", "origin", "HEAD:refs/heads/main");
  const member = combined.members[0];
  if (!member) throw new Error("The approved change must be carried");
  const original = member.commit;
  expect(delivered).not.toBe(original);
  expect(run(at.work, "merge-base", "--is-ancestor", original, "HEAD")).toBe("");
  const found = await landedCommits({
    repoDir: at.home,
    defaultBranch: "main",
    members: combined.members,
    merged: delivered,
  });
  expect([...found]).toEqual([[PARSER.taskId, delivered]]);
});

// Intent: the receipt repair's verified endpoint also bounds the credit fallback;
// a locally readable commit outside the default branch cannot report missing credit.
it("does not report missing credit from an endpoint outside the default branch", async () => {
  const at = host();
  run(at.work, "config", "user.email", "ada@meter.dev");
  const combined = await combine({
    repoDir: at.home,
    defaultBranch: "main",
    changes: [change(at, PARSER)],
    at: AT,
  });
  const member = combined.members[0];
  if (!member?.credit) throw new Error("The approved change must carry its contributor credit");
  run(at.work, "checkout", "--quiet", "-B", "other-delivery", "origin/main");
  write(at.work, "README.md", "# Meter reports\n");
  run(at.work, "add", "-A");
  run(
    at.work,
    "-c",
    "user.name=Rowan Ortiz",
    "-c",
    "user.email=rowan@meter.dev",
    "commit",
    "-m",
    "feat(reports): summarize dates",
  );
  const outside = run(at.work, "rev-parse", "HEAD");
  run(at.work, "push", "origin", "HEAD:refs/heads/other-delivery");
  run(at.home, "fetch", "--quiet", "origin");
  const lost = await missingCredit({
    repoDir: at.home,
    defaultBranch: "main",
    members: combined.members,
    landed: new Map([[PARSER.taskId, undefined]]),
    merged: outside,
  });
  expect([...lost]).toEqual([]);
});

// Intent: the receipt boundary uses the sent order to distinguish same-title members.
it("matches both same-title rewritten members in sent order at the endpoint", async () => {
  const at = host();
  const second = {
    ...PARSER,
    taskId: "date-reports",
    files: { "src/report.ts": "export const rows = ['date', 'zone', 'total'];\n" },
    approvedAt: PARSER.approvedAt + 1,
  };
  const combined = await combine({
    repoDir: at.home,
    defaultBranch: "main",
    changes: [change(at, PARSER), change(at, second)],
    at: AT,
  });
  await pushBatch({
    repoDir: at.home,
    branch: "infinitary-batch/ordered-receipts",
    head: combined.head,
    expected: null,
  });
  run(at.work, "fetch", "--quiet", "origin");
  run(at.work, "checkout", "--quiet", "-B", "delivered", "origin/main");
  const delivered: string[] = [];
  for (const member of combined.members) {
    run(at.work, "cherry-pick", "--no-commit", member.commit);
    run(at.work, "commit", "-m", member.title);
    const sha = run(at.work, "rev-parse", "HEAD");
    expect(sha).not.toBe(member.commit);
    delivered.push(sha);
  }
  run(at.work, "push", "origin", "HEAD:refs/heads/main");
  const receipts = await landedCommits({
    repoDir: at.home,
    defaultBranch: "main",
    members: combined.members,
    merged: delivered[1],
  });
  expect([...receipts]).toEqual([
    [PARSER.taskId, delivered[0]],
    [second.taskId, delivered[1]],
  ]);
});
