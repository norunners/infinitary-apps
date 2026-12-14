import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckedOut as CheckedOutReading } from "@shared/workCopies";
import { describe, expect, it, vi } from "vitest";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { HEAD, home, REPO, STORY } from "../../../tests/helpers/ownBatchChangeHome";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { ForgeError } from "../forge";
import { BATCH_OPEN_WORDS } from "./changePublication";
import { MERGE_CARD_WORDS } from "./mergeCardSteps";

// Bounded check of the rule INF-11955's fix sets, which the captain started ("Start the fix
// now") after INF-10458 opened a pull request of its own from a new branch in a project that
// merges in batches: in such a project a branch other than the task's own opens a pull request
// of its own only as a stacked change, whose base is a branch other than the one work goes
// into, and is otherwise refused - whichever computer runs the task, whether or not the branch
// is named, and however the base is written. The task's own branch joins its batch unless an
// explicit base sends it to a pull request of its own, as a held batch's fix measured from the
// default branch does (changePublication.test.ts owns that route).
//
// Every case below runs on the real change delivery (`open_change` and `show_merge_card`),
// with a stand-in host that records each pull request it opens; the expected outcome is
// worked out from the rule, never from the code.

// What the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const ID = "cd34ef56";
const OWN = `fm/task-${ID}`;
const OTHER = "inf/managed-remote-access-narrow";
const STACK = "inf/parser-zones";

type Kind = "own" | "renamed" | "fresh";
type Where = "this-mac" | "other-computer";
type Base = "none" | "work" | "padded-work" | "unreadable" | "signed-out" | "stacked";
const KINDS: Kind[] = ["own", "renamed", "fresh"];
const WHERES: Where[] = ["this-mac", "other-computer"];
const BASES: Base[] = ["none", "work", "padded-work", "unreadable", "signed-out", "stacked"];
const BASE_TEXT: Record<Base, string | undefined> = {
  none: undefined,
  work: "main",
  "padded-work": " main ",
  unreadable: "main",
  "signed-out": "main",
  stacked: STACK,
};

// blocked: the host is signed out, which the crewmate reports as a blocker rather than retrying.
type Outcome = "batch" | "opened" | "refused" | "blocked";

/** The rule, as the captain's approved fix states it; naming the branch changes nothing. */
function expected(kind: Kind, base: Base): { outcome: Outcome; words?: string } {
  const branch = kind === "own" ? OWN : OTHER;
  if (kind === "own")
    return base === "none"
      ? { outcome: "batch", words: BATCH_OPEN_WORDS.confirmed(OWN) }
      : { outcome: "opened" };
  if (base === "stacked") return { outcome: "opened" };
  if (base === "unreadable")
    return { outcome: "refused", words: BATCH_OPEN_WORDS.workBranchUnread("main", UNREAD) };
  if (base === "signed-out") return { outcome: "blocked" };
  return {
    outcome: "refused",
    words:
      kind === "renamed"
        ? BATCH_OPEN_WORDS.renamed(OWN, branch)
        : BATCH_OPEN_WORDS.undeclared(OWN, branch),
  };
}

const UNREAD = "The host did not answer.";

/** A real working copy on this Mac with `kind`'s branch checked out. */
function macCopy(kind: Kind) {
  const { dir } = gitRepo("meter");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
      { encoding: "utf8" },
    ).trim();
  git("checkout", "-q", "-b", OWN);
  writeFileSync(join(dir, "parser.ts"), "export const zone = 1;\n");
  git("add", "parser.ts");
  git("commit", "-q", "-m", STORY.title);
  if (kind === "renamed") git("branch", "-m", OTHER);
  if (kind === "fresh") {
    git("switch", "-q", "-c", OTHER, "main");
    writeFileSync(join(dir, "parser.ts"), "export const zone = true;\n");
    git("add", "parser.ts");
    git("commit", "-q", "-m", STORY.title);
  }
  return { dir, head: git("rev-parse", "HEAD") };
}

function world(kind: Kind, where: Where, mac?: { dir: string; head: string }) {
  const branch = kind === "own" ? OWN : OTHER;
  const head = mac?.head ?? HEAD;
  const there: CheckedOutReading = {
    branch,
    head,
    dirty: false,
    ...(kind === "renamed" ? { renamedFrom: [OWN] } : {}),
  };
  const at = where === "other-computer" ? home({ checkedOut: async () => there }) : home({ head });
  insertTask(at.tasks, {
    id: ID,
    repoId: REPO,
    branch: OWN,
    ...(where === "other-computer" ? { deviceId: "mini" } : { worktreeDir: mac?.dir }),
  });
  at.tasks.delivery.updateChangePresentation(
    ID,
    () => ({ revisions: [{ ...STORY, taskId: ID, head }], receipts: [] }),
    branch,
  );
  at.forge.pushed = head;
  // The pushed version is the one checked out; changePublication's tests own reading it with git.
  vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(head);
  return { at, branch, head };
}

const outcomeOf = (
  at: ReturnType<typeof home>,
  branch: string,
  answer: string,
): { outcome: Outcome; words: string } => ({
  outcome: at.forge.calls.some((call) => call.startsWith(`openChange ${branch} `))
    ? "opened"
    : answer.startsWith("Nothing was published")
      ? "refused"
      : answer.includes("Report this as a blocker: the captain signs in")
        ? "blocked"
        : "batch",
  words: answer,
});

describe("in a project that merges in batches, a pull request of its own opens only stacked", () => {
  for (const where of WHERES)
    for (const kind of KINDS)
      it(`${kind} branch on ${where}: every name and base`, async () => {
        const mac = where === "this-mac" ? macCopy(kind) : undefined;
        for (const named of [false, true])
          for (const base of BASES) {
            const { at, branch } = world(kind, where, mac);
            if (base === "unreadable")
              vi.spyOn(at.forge, "defaultBranch").mockRejectedValue(new Error(UNREAD));
            if (base === "signed-out")
              vi.spyOn(at.forge, "defaultBranch").mockRejectedValue(
                new ForgeError("sign-in", "GitHub answered 401 to GET /repos/acme/meter"),
              );
            const answer = await at.service.publication.open(ID, {
              title: STORY.title,
              presentation: 1,
              ...(named ? { branch } : {}),
              ...(BASE_TEXT[base] !== undefined ? { base: BASE_TEXT[base] } : {}),
            });
            const want = expected(kind, base);
            const got = outcomeOf(at, branch, answer);
            expect({ named, base, outcome: got.outcome }).toEqual({
              named,
              base,
              outcome: want.outcome,
            });
            if (want.words) expect(got.words.split("\n\n")[0]).toBe(want.words);
            // Whatever it answered, the task's own branch stays the task's.
            expect(at.tasks.get(ID)?.branch).toBe(OWN);
          }
        // show_merge_card takes no name or base: the own branch joins its batch, any other is refused.
        const { at, branch } = world(kind, where, mac);
        const walked = await at.service.mergeCard.walk(ID);
        const want = expected(kind, "none");
        if (want.outcome === "batch")
          expect(walked).toMatchObject({ did: [MERGE_CARD_WORDS.batchConfirmed(OWN)] });
        else
          expect(walked).toEqual({
            did: [],
            stop: { step: "push", missing: want.words, by: "crewmate" },
          });
        expect(at.forge.calls.filter((call) => call.startsWith(`openChange ${branch} `))).toEqual(
          [],
        );
      });
});
