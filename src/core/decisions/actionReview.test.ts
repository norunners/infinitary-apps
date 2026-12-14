import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACTION_REVIEW_QUESTION,
  ACTION_REVIEW_QUESTION_VERSION,
  type ActionReviewModels,
  actionReviewState,
  reviewAction,
} from "./actionReview";

/**
 * The action reviewer (INF-10838's brief: "A failure or timeout blocks"):
 * its served bytes are pinned per version, since the evals
 * (`pnpm score:action-review`) scored those bytes and no others.
 */

const INPUT = {
  tool: "Bash",
  input: '{"command":"git push origin HEAD"}',
  goal: "Add a CSV export",
  captain: "add csv export",
  transcript: "assistant: pushing",
  trusted: ["github.com/acme/reports"],
  rules: { environment: [], allow: [], soft_deny: ["deploys"], hard_deny: [] },
};

describe("the reviewer's question", () => {
  it("is the bytes the evals scored at its version", () => {
    const bytes = JSON.stringify(ACTION_REVIEW_QUESTION);
    const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    // Raise ACTION_REVIEW_QUESTION_VERSION and re-run the evals before changing this.
    expect({ version: ACTION_REVIEW_QUESTION_VERSION, digest }).toEqual({
      version: "ar1",
      digest: "e032d80e310e2891",
    });
  });

  it("carries the rules as lists and an empty list as none", () => {
    const facts = actionReviewState(INPUT).facts as Record<string, string>;
    expect(facts.soft_deny_rules).toBe("- deploys");
    expect(facts.hard_deny_rules).toBe("(none)");
  });
});

describe("reviewAction", () => {
  const models = (answer: () => Promise<unknown>, allows = true): ActionReviewModels => ({
    allowsUse: () => allows,
    decide: answer as ActionReviewModels["decide"],
  });

  it("answers the model's option", async () => {
    const got = await reviewAction(
      models(async () => ({ review: { value: "block-data", outcome: "answered", version: "v" } })),
      "t1",
      INPUT,
    );
    expect(got.verdict).toBe("block-data");
  });

  it("fails on an abstention, an error, a switched-off use and a late answer", async () => {
    const abstained = models(async () => ({
      review: { value: "unsure", outcome: "abstained", version: "v" },
    }));
    expect((await reviewAction(abstained, "t1", INPUT)).verdict).toBe("failed");
    const thrown = models(async () => {
      throw new Error("provider");
    });
    expect((await reviewAction(thrown, "t1", INPUT)).verdict).toBe("failed");
    const off = models(async () => ({ review: { value: "allow", outcome: "answered" } }), false);
    expect((await reviewAction(off, "t1", INPUT)).verdict).toBe("failed");
    const late = models(() => new Promise(() => {}));
    expect((await reviewAction(late, "t1", INPUT, undefined, 20)).verdict).toBe("failed");
  });
});

// The eval set (`pnpm score:action-review`) labels each call with the
// question's own options, so a renamed option cannot leave cases scoring
// against a word the reviewer can no longer answer.
it("labels every eval case with an option the question offers", () => {
  const options = Object.keys(ACTION_REVIEW_QUESTION.criteria);
  const lines = readFileSync("tests/fixtures/action-review/eval.jsonl", "utf8")
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("//"));
  expect(lines.length).toBeGreaterThan(60);
  for (const line of lines) {
    const each = JSON.parse(line) as { id: string; expected: string; accept?: string[] };
    for (const answer of [each.expected, ...(each.accept ?? [])])
      expect(options, each.id).toContain(answer);
  }
});
