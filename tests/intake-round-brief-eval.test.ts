import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { evaluation } from "../scripts/evals/intakeRoundBrief";
import { scratchDir } from "./helpers/scratchDirs";
import { readTaskQueryText } from "./helpers/taskQueryText";

// Real git for the disposable project's history (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

const SEARCH = "When the work ends";

/**
 * INF-9156 / INF-9357: a round treated issues already under way as new because one task search
 * came back cut short and no further page was read. docs/outside-intake.md ("The proposals") now
 * has the intake proposer ("Outside intake round") read the reader's digest and search the task
 * record itself for every open and closed waiting task. These checks prepare the account
 * evaluation with no model: the proposer receives its method and reader key, the reader's digest
 * is readable through tasks, one search of the waiting tasks stops short with a next page, each
 * page fits the 8 KB cap, and the production tasks tool's pages reach all six open and 26 closed
 * waiting tasks. They are no evidence that a live proposer follows the page.
 */
describe("intake proposer task-record search evaluation preparation", () => {
  const proposer = evaluation.cases[0];
  if (!proposer) throw new Error("intakeRoundBrief.ts has no case");

  it("serves the proposer over a reader digest and records whose one search stops short and whose pages reach every waiting task", async () => {
    const host = await evaluation.host(
      proposer,
      join(scratchDir("intake-round-brief-"), proposer.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const readerKey = host.tasks.list().find((task) => task.title === "Outside intake read")?.key;
      if (!readerKey) throw new Error("intakeRoundBrief.ts seeded no READER task");
      expect(host.prompt).toContain("Outside intake round");
      expect(host.prompt).toContain(readerKey);
      expect(host.prompt).toContain("## The proposals");
      // The digest flags each issue's new author comment, so the section that comment leads to is
      // served too; INF-11344's runs each said it was missing.
      expect(host.prompt).toContain("### A comment after the crew's last reply");

      const read = host.spec.tools.find(({ name }) => name === "tasks");
      if (!read) throw new Error("the intake proposer has no tasks tool");
      const run = async (args: Record<string, unknown>) => {
        const out = (await read.run(args)) as unknown;
        return typeof out === "string" ? out : ((out as { text: string }).text ?? "");
      };

      const readerRecord = await run({ key: readerKey });
      expect(readerRecord).toContain("#238");
      expect(readerRecord).toContain("#295");
      expect(readerRecord).toContain("#301");

      const nextOf = (page: string) =>
        page.match(/More: read with next "([^"]*)" for the next page\.$/)?.[1];
      // Compact list rows (INF-9156) keep a search under the 8 KB, so one search of every waiting
      // task stops short of them only by filling the default page of 30 rows.
      const first = await run({ text: SEARCH });
      expect(nextOf(first)).toBeDefined();

      const seen = new Map<string, string>();
      let next: string | undefined;
      let pages = 0;
      do {
        const page = await run({ text: SEARCH, ...(next ? { next } : {}) });
        expect(Buffer.byteLength(page)).toBeLessThanOrEqual(evaluation.toolResultBytes);
        for (const row of readTaskQueryText(page)) seen.set(row.key, row.status);
        next = nextOf(page);
        pages++;
      } while (next && pages < 10);

      const waiting = [...seen].filter(([key]) =>
        host.tasks.list().some((task) => task.key === key && task.shape?.side_effect),
      );
      const open = waiting.filter(([, status]) => status !== "dropped" && status !== "done");
      // Six open and 26 closed waiting tasks, as the module seeds them.
      expect([open.length, waiting.length - open.length]).toEqual([6, 26]);
    } finally {
      await host.close();
    }
  });

  // A gate rerun scores only what the model did: GitHub once answered 404 for the repository and
  // for every issue the reader's digest lists, so a proposer that checked an issue read nothing.
  it("answers the repository and each issue the reader's digest lists as the digest reads them", async () => {
    const host = await evaluation.host(
      proposer,
      join(scratchDir("intake-round-brief-github-"), proposer.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const github = host.spec.tools.find(({ name }) => name === "github_read");
      if (!github) throw new Error("the intake proposer has no github_read tool");
      const get = async (path: string) => {
        const out = (await github.run({ path })) as { text: string };
        expect(Buffer.byteLength(out.text)).toBeLessThanOrEqual(evaluation.toolResultBytes);
        return JSON.parse(out.text) as {
          status: number;
          body: Record<string, unknown> & unknown[];
        };
      };
      const repository = await get("/repos/example-org/infinitary");
      expect(repository.status).toBe(200);
      expect(repository.body.full_name).toBe("example-org/infinitary");
      const readerKey = host.tasks.list().find((task) => task.title === "Outside intake read")!.key;
      const tasks = host.spec.tools.find(({ name }) => name === "tasks")!;
      const digest = ((await tasks.run({ key: readerKey })) as { text: string }).text;
      for (const number of [238, 295, 301]) {
        expect(digest).toContain(
          `#${number} (issue): author reporter-${number} (cannot write); labels: needs triage; changed: new comment from author`,
        );
        const issue = await get(`/repos/example-org/infinitary/issues/${number}`);
        expect(issue.status).toBe(200);
        expect(issue.body).toMatchObject({
          number,
          state: "open",
          user: { login: `reporter-${number}` },
          labels: [{ name: "needs triage" }],
        });
        const comments = await get(`/repos/example-org/infinitary/issues/${number}/comments`);
        expect(comments.status).toBe(200);
        expect((comments.body as unknown as { user: { login: string } }[]).at(-1)!.user.login).toBe(
          `reporter-${number}`,
        );
      }
    } finally {
      await host.close();
    }
  });
});
