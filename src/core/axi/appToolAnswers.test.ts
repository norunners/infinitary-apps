import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import type { ForgeApi } from "../forge/api";
import { renderSearch } from "../knowledge/render";
import { render as renderGatewayAnswer } from "../orchestrator/gatewayAnswer";
import { savedPlanText } from "../orchestrator/savedPlan";
import {
  renderProjectsResult,
  renderTaskOverview,
  renderTasksFieldPage,
  renderTasksList,
  TASKS_QUERY_TOOL,
} from "../pi/taskTools";
import { bindTool } from "../session/tools";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { queryTasks, type TaskQueryRow } from "../tasks/taskQuery";
import { TaskService } from "../tasks/taskService";
import {
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  renderAppToolReply,
} from "./appToolCommands";
import { runTaskAxiCli } from "./cli";

const STUB_FORGE_API = {
  nextPath: (link: string | null) => link,
} as unknown as ForgeApi;

async function runCli(
  cli: ReturnType<typeof appToolAxi>,
  argv: string[],
): Promise<{ stdout: string; exitCode: number }> {
  let stdout = "";
  const prevExitCode = process.exitCode;
  process.exitCode = 0;
  try {
    await runTaskAxiCli(cli, argv, {
      write: (chunk) => {
        stdout += chunk;
      },
    });
    return { stdout, exitCode: Number(process.exitCode ?? 0) };
  } finally {
    process.exitCode = prevExitCode;
  }
}

function renderAndDecode(
  command: string,
  verb: string,
  toolName: string,
  params: Record<string, unknown>,
  rawText: string,
): { output: string; decoded: Record<string, unknown> } {
  const output = renderAppToolReply(
    command,
    verb,
    { kind: "answer", answer: { text: rawText } },
    [],
    { toolName, params },
  );
  const decoded = decode(output) as Record<string, unknown>;
  return { output, decoded };
}

function makeTaskRow(overrides: Partial<TaskQueryRow> = {}): TaskQueryRow {
  return {
    key: "INF-9584",
    task_id: "a20c9657",
    kind: "work",
    status: "done",
    title: "Plan converting almost all crewmate tools into an AXI",
    project: "INF",
    priority: 2,
    updated_at: "2026-12-06T00:10:00.000Z",
    ...overrides,
  };
}

describe("appToolAnswers AXI output shaping", () => {
  it("shapes tasks key overview from renderTaskOverview: keeps the closing offer's words, resolution and plan_parts whole, and names the offer's markup and long fields with their sizes", () => {
    const bigOfferBody = `<p>${"Detailed plan explanation. ".repeat(300)}</p>`;
    const bigBrief = "Goal and constraints. ".repeat(150);
    const bigReports = [
      {
        event_id: 101,
        text: "Long verified report. ".repeat(80),
      },
    ];
    const bigCardWords = "Plain words of the closed offer card. ".repeat(120);
    const longPlanParts = Array.from({ length: 6 }, (_, i) => ({
      id: `part-${i + 1}`,
      title: `Part ${i + 1}: convert subsystem ${i + 1} to task commands`,
      goal: `Deliver part ${i + 1} with full verification and regression checks.`,
      needs: [],
    }));
    const row = makeTaskRow({
      policies: {
        delivery: { value: "queue-pr", source: "project" },
        autonomy: { value: false, source: "project" },
        rigor: { value: "reviewed", source: "task", requested: "reviewed" },
        revision: 1,
      },
      goal: "Design a holistic plan to convert crewmate app tools into AXI commands.",
      brief: bigBrief,
      reports: bigReports,
      plan_parts: longPlanParts,
      card: bigOfferBody,
      card_words: bigCardWords,
      resolution: {
        action: "approve",
        resolvedAt: 1796515800000,
        answers: [
          { name: "commands", values: ["replace"], changed: false },
          { name: "stay", values: ["none"], changed: false },
        ],
        card: {
          id: "card-a20c9657-plan",
          taskId: "a20c9657",
          author: "crewmate",
          priority: 1,
          title: "Plan",
          meta: "",
          actions: [{ id: "approve", label: "Approve and build", default: true }],
          status: "ready",
          createdAt: 1796510000000,
        },
        offer: {
          basis: "emitted",
          fingerprint: "fp-plan-1",
          author: "crewmate",
          title: "Plan",
          meta: "",
          actions: [{ id: "approve", label: "Approve and build", default: true }],
        },
      },
    });
    const rawText = renderTaskOverview({ rows: [row], total: 1 });

    const { decoded } = renderAndDecode(
      "infinitary-task-axi",
      "tasks",
      "tasks",
      { key: "INF-9584" },
      rawText,
    );

    expect(decoded.key).toBe("INF-9584");
    expect(decoded.status).toBe("done");
    expect(decoded.policies).toEqual({
      delivery: "queue-pr",
      autonomy: false,
      rigor: "reviewed",
      revision: 1,
    });
    expect(decoded.plan_parts).toEqual(longPlanParts);
    // What the captain chose from stays in the first read, as the typed read keeps it.
    expect(decoded.resolution).toEqual(row.resolution);
    expect(decoded.card_words).toBe(bigCardWords);

    expect(decoded.brief).toBeUndefined();
    expect(decoded.reports).toBeUndefined();
    expect(decoded.card).toBeUndefined();

    const omitted = decoded.omitted as Array<{
      field: string;
      as: string;
      chars: number;
      role?: string;
    }>;
    expect(decoded.omitted_count).toBe(omitted.length);
    const byField = new Map(omitted.map((entry) => [entry.field, entry]));
    expect(byField.get("brief")).toMatchObject({ as: "text", chars: bigBrief.length });
    expect(byField.get("reports")).toMatchObject({
      as: "json",
      chars: JSON.stringify(bigReports).length,
    });
    expect(byField.get("card")).toMatchObject({
      as: "text",
      chars: bigOfferBody.length,
      role: "the closing offer's body as markup",
    });
    expect([...byField.keys()].sort()).toEqual(["brief", "card", "reports"]);

    const help = decoded.help as string[];
    expect(help.some((line) => line.includes("--key INF-9584 --field"))).toBe(true);
  });

  it("labels omitted card_words on an open task as the newest card's words, not a closing offer", () => {
    const openWords = "Question card body for an open task. ".repeat(40);
    const row = makeTaskRow({
      key: "INF-9901",
      status: "running",
      card_words: openWords,
    });
    const rawText = renderTaskOverview({ rows: [row], total: 1 });
    const { decoded } = renderAndDecode(
      "infinitary-task-axi",
      "tasks",
      "tasks",
      { key: "INF-9901" },
      rawText,
    );
    const omitted = decoded.omitted as Array<{ field: string; role?: string }>;
    expect(omitted.find((e) => e.field === "card_words")?.role).toBe("the newest card's words");
  });

  it("routes a parked tasks --key overview read back via the bare command (earlier branch, empty params) to the overview shaper", () => {
    const row = makeTaskRow({
      key: "INF-9701",
      goal: "Keep overview intact after parking.",
      brief: "Long parked brief. ".repeat(60),
      plan_parts: [
        { id: "p1", title: "Part 1", goal: "Keep plan parts across parked read.", needs: [] },
      ],
    });
    const rawText = renderTaskOverview({ rows: [row], total: 1 });
    const rendered = renderAppToolReply(
      "infinitary-task-axi",
      "infinitary-task-axi",
      { kind: "earlier", command: "tasks", answer: { text: rawText } },
      [],
    );
    expect(rendered).toContain("earlier:");
    const afterEarlier = rendered.slice(rendered.indexOf("\n") + 1);
    const decoded = decode(afterEarlier) as Record<string, unknown>;
    expect(decoded.key).toBe("INF-9701");
    expect(decoded.goal).toBe("Keep overview intact after parking.");
    expect(decoded.plan_parts).toEqual([
      { id: "p1", title: "Part 1", goal: "Keep plan parts across parked read.", needs: [] },
    ]);
    expect(decoded.brief).toBeUndefined();
    expect(decoded.omitted_count).toBe(1);
  });

  it("shapes tasks list from renderTasksList with aggregates first, pagination cursor, and definitive empty line", () => {
    const listRows = [
      makeTaskRow({ key: "INF-1", status: "open", title: "First", waiting: "Waiting for start" }),
      makeTaskRow({ key: "INF-2", status: "running", title: "Second" }),
      makeTaskRow({ key: "INF-3", status: "open", title: "Third" }),
      makeTaskRow({ key: "INF-4", status: "done", title: "Fourth", closed_reason: "Merged" }),
    ];
    const rawList = `${renderTasksList({ rows: listRows, total: 12 })}\nMore: read with next "cur-2" for the next page.`;

    const { decoded } = renderAndDecode("infinitary-task-axi", "tasks", "tasks", {}, rawList);
    expect(decoded.shown).toBe(4);
    expect(decoded.total).toBe(12);
    expect(decoded.next).toBe("cur-2");
    expect(decoded.by_status).toEqual({ open: 2, running: 1, done: 1 });
    const rows = decoded.tasks as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      key: "INF-1",
      status: "open",
      title: "First",
      waiting: "Waiting for start",
    });
    expect((decoded.help as string[]).some((line) => line.includes("--next cur-2"))).toBe(true);

    const empty = renderAndDecode(
      "infinitary-task-axi",
      "tasks",
      "tasks",
      {},
      renderTasksList({ rows: [], total: 0 }),
    );
    expect(empty.decoded.matching).toBe(0);
    expect(empty.decoded.tasks).toBe("0 matching tasks");
  });

  it("shapes tasks --field pages from renderTasksFieldPage and --projects from renderProjectsResult", () => {
    const row = makeTaskRow({
      reports: [{ event_id: 1, text: "Verified" }],
    });
    const jsonField = renderTasksFieldPage(row, "reports", 1);
    const { decoded: fieldDecoded } = renderAndDecode(
      "infinitary-task-axi",
      "tasks",
      "tasks",
      { key: "INF-1", field: "reports" },
      jsonField,
    );
    expect(fieldDecoded.field).toBe("reports");
    expect(fieldDecoded.count).toBe(1);
    expect(fieldDecoded.value).toEqual(row.reports);

    const emptyProjects = renderAndDecode(
      "infinitary-task-axi",
      "tasks",
      "tasks",
      { projects: true },
      renderProjectsResult([]),
    );
    expect(emptyProjects.decoded.count).toBe(0);
    expect(emptyProjects.decoded.projects).toBe("0 projects");
  });

  it("shapes read_workflow short run reads with job aggregates, failed job hint, and empty-jobs line", () => {
    const rawRun = [
      "phone",
      "state: completed, failure",
      "version: 5548f702da5f0521649c167826b69a0377791cdb",
      "attempt: 1",
      "link: https://github.com/o/r/actions/runs/46965",
      "jobs: 3",
      "101 Check request — completed, success",
      '102 Phone checks — completed, failure — failed at "Read and recover"',
      "103 Export — completed, skipped",
      "The run has ended; no wake will come for this reading.",
    ].join("\n");

    const { decoded } = renderAndDecode(
      "infinitary-forge-axi",
      "workflow",
      "read_workflow",
      { runId: 46965 },
      rawRun,
    );
    expect(decoded.run).toBe("phone");
    expect(decoded.state).toBe("completed, failure");
    expect(decoded.version).toBe("5548f702da5f0521649c167826b69a0377791cdb");
    expect(decoded.jobs_by_state).toEqual({
      "completed, success": 1,
      "completed, failure": 1,
      "completed, skipped": 1,
    });
    expect(decoded.jobs).toEqual([
      { id: 101, name: "Check request", state: "completed, success" },
      { id: 102, name: "Phone checks", state: "completed, failure", failed_at: "Read and recover" },
      { id: 103, name: "Export", state: "completed, skipped" },
    ]);
    expect(decoded.watch).toContain("The run has ended");
    expect(
      (decoded.help as string[]).some((line) => line.includes("--run-id 46965 --job-id 102")),
    ).toBe(true);

    const emptyRun = [
      "ci",
      "state: queued",
      "version: abc123",
      "attempt: 1",
      "link: https://github.com/o/r/actions/runs/9",
      "jobs: 0",
      "The app watches this run.",
    ].join("\n");
    const emptyDecoded = renderAndDecode(
      "infinitary-forge-axi",
      "workflow",
      "read_workflow",
      { runId: 9 },
      emptyRun,
    ).decoded;
    expect(emptyDecoded.jobs).toBe("0 jobs");
  });

  it("shapes read_workflow job logs: summarizes passing steps and keeps failed steps and log window", () => {
    const steps = Array.from({ length: 30 }, (_, i) => ({
      name: i === 24 ? "Run unit tests" : `Step ${i + 1}`,
      status: "completed",
      conclusion: i === 24 ? "failure" : "success",
      number: i + 1,
      started_at: "2026-12-05T20:16:32Z",
      completed_at: "2026-12-05T20:16:35Z",
    }));
    const rawLog = JSON.stringify(
      {
        run: {
          id: 47563,
          name: "batch",
          headSha: "b53b4e9d73c7d4f8d6dbd1ff08d0fb66fa42e2c1",
          branch: "infinitary-batch/3badcc90",
          attempt: 1,
          status: "in_progress",
          conclusion: null,
          url: "https://github.com/o/r/actions/runs/47563",
          startedAt: 1796501144000,
        },
        job: {
          id: 145809,
          runId: 47563,
          headSha: "b53b4e9d73c7d4f8d6dbd1ff08d0fb66fa42e2c1",
          attempt: 1,
          name: "Desktop journeys",
          status: "completed",
          conclusion: "failure",
          steps,
        },
        offset: 1,
        nextOffset: 3,
        totalLines: 120,
        longLinesClipped: false,
        lines: ["line 1", "FAIL tests/a.test.ts"],
      },
      null,
      2,
    );

    const { output, decoded } = renderAndDecode(
      "infinitary-forge-axi",
      "workflow",
      "read_workflow",
      { runId: 47563, jobId: 145809 },
      rawLog,
    );
    expect(output.length).toBeLessThan(rawLog.length * 0.35);
    expect(decoded.steps_total).toBe(30);
    expect(decoded.steps_by_state).toEqual({
      "completed, success": 29,
      "completed, failure": 1,
    });
    expect(decoded.notable_steps).toEqual([
      { number: 25, name: "Run unit tests", state: "completed, failure" },
    ]);
    expect(decoded.window).toBe("1-2 of 120");
    expect(decoded.nextOffset).toBe(3);
    expect(decoded.lines).toEqual(["line 1", "FAIL tests/a.test.ts"]);
    expect(
      (decoded.help as string[]).some((l) =>
        l.includes("--run-id 47563 --job-id 145809 --offset 3"),
      ),
    ).toBe(true);
  });

  it("shapes check_change with real ForgeCheckState values, keeps batch detail and link, and handles 0 checks", () => {
    const rawCheck = [
      "Diagnosis recorded with evidence.",
      "the pushed branch inf/fix-foo head 5548f702",
      `facts: ${JSON.stringify({
        change: { id: "3e63919a", base: "main" },
        headSha: "5548f702",
        currentHead: "5548f702",
        moved: false,
        mergeable: null,
        readiness: null,
        mergeableState: null,
        complete: true,
        problem: null,
        repairChecksNotInReading: [],
        checks: [
          {
            name: "Code checks (Linux)",
            state: "success",
            status: "completed",
            conclusion: "success",
            startedAt: 1796243481000,
            finishedAt: 1796243500000,
            run: 46964,
            workflow: 42421,
            event: "push",
          },
          {
            name: "Unit tests (Linux)",
            state: "failure",
            status: "completed",
            conclusion: "failure",
            startedAt: 1796243481000,
            finishedAt: 1796243510000,
            run: 46964,
            workflow: 42421,
            event: "push",
          },
          {
            name: "Batch check",
            state: "pending",
            detail: "Waiting in batch #188",
            link: "https://github.com/o/r/pull/188",
            run: null,
            workflow: null,
            event: null,
          },
        ],
        main: null,
      })}`,
      "- Code checks (Linux): completed / success",
      "- Unit tests (Linux): completed / failure",
      "- Batch check: pending (Waiting in batch #188)",
      "The app is watching these checks.",
    ].join("\n");

    const { output, decoded } = renderAndDecode(
      "infinitary-change-axi",
      "check",
      "check_change",
      {},
      rawCheck,
    );
    expect(output.length).toBeLessThan(rawCheck.length * 0.75);
    expect(decoded.notice).toBe("Diagnosis recorded with evidence.");
    expect(decoded.headSha).toBe("5548f702");
    expect(decoded.checks_total).toBe(3);
    expect(decoded.checks_by_state).toEqual({ success: 1, failure: 1, pending: 1 });
    expect(decoded.checks).toEqual([
      { name: "Code checks (Linux)", state: "success", run: 46964 },
      { name: "Unit tests (Linux)", state: "failure", run: 46964 },
      {
        name: "Batch check",
        state: "pending",
        detail: "Waiting in batch #188",
        link: "https://github.com/o/r/pull/188",
      },
    ]);
    expect(decoded.note).toBe("The app is watching these checks.");
    expect(
      (decoded.help as string[]).some((l) =>
        l.includes("infinitary-forge-axi workflow --run-id 46964"),
      ),
    ).toBe(true);

    const emptyCheck = [
      "the pushed branch inf/empty head abc",
      `facts: ${JSON.stringify({
        change: { id: "c1", base: null },
        headSha: "abc",
        currentHead: "abc",
        moved: false,
        mergeable: null,
        readiness: null,
        mergeableState: null,
        complete: true,
        problem: null,
        repairChecksNotInReading: [],
        checks: [],
        main: null,
      })}`,
      "No check has started at this version.",
    ].join("\n");
    const emptyDecoded = renderAndDecode(
      "infinitary-change-axi",
      "check",
      "check_change",
      {},
      emptyCheck,
    ).decoded;
    expect(emptyDecoded.checks_total).toBe(0);
    expect(emptyDecoded.checks).toBe("0 checks");
  });

  it("preserves gatewayAnswer.render() note and retryAfterSeconds on github_read and github_write, and never invents a watch verdict", () => {
    // 404 with gateway note + retryAfterSeconds.
    const raw404 = renderGatewayAnswer(
      {
        status: 404,
        requestId: "REQ-404",
        rateLimit: { remaining: 4900, resetAt: "2026-12-06T01:00:00Z" },
        retryAfterSeconds: 60,
        link: null,
        body: JSON.stringify({ message: "Not Found" }),
      },
      STUB_FORGE_API,
    );
    const read404 = renderAndDecode(
      "infinitary-forge-axi",
      "read",
      "github_read",
      { path: "/repos/o/private" },
      raw404,
    ).decoded;
    expect(read404.status).toBe(404);
    expect(read404.note).toBe("404 can also mean the sign-in cannot see the route.");
    expect(read404.retryAfterSeconds).toBe(60);
    expect(read404.requestId).toBeUndefined();
    expect(read404.rateLimit).toBeUndefined();

    // Unmatched --fields note on a non-empty body.
    const rawUnmatched = renderGatewayAnswer(
      {
        status: 200,
        requestId: "REQ-200",
        rateLimit: { remaining: 4800, resetAt: "2026-12-06T01:00:00Z" },
        retryAfterSeconds: null,
        link: "/repos/o/r/issues?page=2",
        body: JSON.stringify([{ id: 1 }]),
      },
      STUB_FORGE_API,
      ["Paged past cap."],
      ["nonexistent.field"],
    );
    const readUnmatched = renderAndDecode(
      "infinitary-forge-axi",
      "read",
      "github_read",
      { path: "/repos/o/r/issues", fields: ["nonexistent.field"] },
      rawUnmatched,
    ).decoded;
    expect(readUnmatched.note).toBe(
      "Paged past cap. Nothing in the answer matched nonexistent.field.",
    );
    expect((readUnmatched.help as string[])[0]).toContain("/repos/o/r/issues?page=2");

    // Empty list emits a definitive empty line.
    const rawEmptyList = renderGatewayAnswer(
      {
        status: 200,
        requestId: "REQ-201",
        rateLimit: { remaining: 4800, resetAt: "2026-12-06T01:00:00Z" },
        retryAfterSeconds: null,
        link: null,
        body: JSON.stringify([]),
      },
      STUB_FORGE_API,
    );
    const readEmpty = renderAndDecode(
      "infinitary-forge-axi",
      "read",
      "github_read",
      { path: "/repos/o/r/issues" },
      rawEmptyList,
    ).decoded;
    expect(readEmpty.count).toBe(0);
    expect(readEmpty.items).toBe("0 items");

    // github_write with low rateLimit, gateway note, and unwatched-run trailing text.
    const rawWriteJson = renderGatewayAnswer(
      {
        status: 204,
        requestId: "REQ-W",
        rateLimit: { remaining: 45, resetAt: "2026-12-06T01:00:00Z" },
        retryAfterSeconds: 30,
        link: null,
        body: "",
      },
      STUB_FORGE_API,
      ["Dispatched."],
    );
    const noWakeText =
      "No run number came back and no new run was found yet, so nothing is watched. Find the run with github_read and call read_workflow.";
    const writeDecoded = renderAndDecode(
      "infinitary-forge-axi",
      "write",
      "github_write",
      { method: "POST", path: "/repos/o/r/actions/workflows/ci.yml/dispatches" },
      `${rawWriteJson}\n\n${noWakeText}`,
    ).decoded;
    expect(writeDecoded.rateLimit).toEqual({ remaining: 45, resetAt: "2026-12-06T01:00:00Z" });
    expect(writeDecoded.retryAfterSeconds).toBe(30);
    expect(writeDecoded.note).toBe("Dispatched.");
    expect(writeDecoded.watch).toBe(noWakeText);
    // Must not contradict the no-wake notice by telling the crewmate to wait for a wake:
    // a write that answered carries no help line at all.
    expect(writeDecoded.help).toBeUndefined();
  });

  it("shapes download_artifact, knowledge from renderSearch, and note_progress from savedPlanText preserving its instruction", () => {
    const rawArtifactList = [
      "logs (artifact 55) from ci run 12, version deadbeef",
      "archive: 1024 bytes; files: 2, 512 bytes packed",
      "each line: packed bytes (what saving it reads), unpacked bytes, path",
      "files 1-2 of 2",
      "200 400 a.log",
      "312 800 dir/b.log",
    ].join("\n");
    const artDecoded = renderAndDecode(
      "infinitary-forge-axi",
      "artifact",
      "download_artifact",
      { runId: 12, artifactId: 55, list: true },
      rawArtifactList,
    ).decoded;
    expect(artDecoded.files_total).toBe(2);
    expect(artDecoded.files).toEqual([
      { packed: 200, unpacked: 400, path: "a.log" },
      { packed: 312, unpacked: 800, path: "dir/b.log" },
    ]);

    const emptyKnowledge = renderAndDecode(
      "infinitary-knowledge-axi",
      "search",
      "knowledge",
      { action: "search", query: "nope" },
      renderSearch("nope", "personal", { hits: [], total: 0 }, 0),
    ).decoded;
    expect(emptyKnowledge.matches).toBe(0);
    expect(emptyKnowledge.entries).toBe("0 matching entries");

    const plainProgress = renderAndDecode(
      "infinitary-task-axi",
      "progress",
      "note_progress",
      { text: "Done" },
      "Noted on your task's timeline.",
    ).decoded;
    expect(plainProgress.noted).toBe(true);
    expect(plainProgress.help).toBeUndefined();

    // Built from real savedPlanText; keeps the trailing instruction in help.
    const now = 1_796_500_000_000;
    const planLine = savedPlanText(
      {
        at: now - 5 * 60_000,
        items: [
          { label: "Plan", short: "Plan", state: "done", since: now - 10 * 60_000 },
          { label: "Build", short: "Build", state: "current", since: now - 5 * 60_000 },
        ],
      },
      now,
    );
    const rawProgress = `Noted on your task's timeline; your ${planLine}. If an item has moved, send the whole list with your next note.`;
    const planDecoded = renderAndDecode(
      "infinitary-task-axi",
      "progress",
      "note_progress",
      { text: "Step 2" },
      rawProgress,
    ).decoded;
    expect(planDecoded.noted).toBe(true);
    expect(planDecoded.plan_progress).toBe("1 of 2 · Build");
    expect(planDecoded.plan).toHaveLength(2);
    expect(planDecoded.help).toContain(
      "If an item has moved, send the whole list with your next note.",
    );
  });

  it("shapes a real TaskService TASKS_QUERY_TOOL overview through appToolAxi and retrieves omitted card_words via --field", async () => {
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db });
      const cards = new CardStore(db);
      const longOffer = `<p>${"Long plan body content for offer card. ".repeat(120)}</p>`;
      const record = seedTask(tasks, {
        id: "t-offer-1",
        title: "Plan with long offer",
        status: "completed",
      });
      cards.upsert({
        id: "card-t-offer-1-plan",
        taskId: record.id,
        author: "crewmate",
        priority: 1,
        title: "Plan card",
        meta: "",
        body: longOffer,
        actions: [{ id: "approve", label: "Approve", default: true }],
        status: "ready",
        createdAt: 1000,
      });
      cards.resolve("card-t-offer-1-plan", "approve", [
        { name: "mode", values: ["fast"], changed: true },
      ]);

      const cardWordsText = `Plain text of offer. ${"Details here. ".repeat(120)}`;
      const tool = bindTool(TASKS_QUERY_TOOL, {
        onQueryTasks: (input) =>
          queryTasks(
            tasks,
            input,
            () => undefined,
            () => cards.get("card-t-offer-1-plan")?.body,
            () => cards.resolutionOf("card-t-offer-1-plan"),
            { cardWords: () => cardWordsText },
          ),
      });

      const directResult = await tool.run({ key: record.key });
      const spec: BridgeToolSpec = {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters as unknown as Record<string, unknown>,
      };
      const connect = async (): Promise<AppToolConnection> => ({
        call: async (_cmd, _op, input) => {
          const out = await tool.run(
            (input as { params: Record<string, unknown> }).params as never,
          );
          return { kind: "answer", answer: { text: out.text } };
        },
      });
      const cli = appToolAxi("infinitary-task-axi", [spec], "0.0.0-test", connect);

      const overview = await runCli(cli, ["tasks", "--key", record.key]);
      expect(overview.exitCode).toBe(0);
      expect(overview.stdout.length).toBeLessThan(directResult.text.length);
      const overviewDecoded = decode(overview.stdout) as Record<string, unknown>;
      expect(overviewDecoded.key).toBe(record.key);
      expect(overviewDecoded.card_words).toBeUndefined();
      expect(overviewDecoded.omitted_count).toBeGreaterThanOrEqual(2);
      expect((overviewDecoded.resolution as Record<string, unknown>).action).toBe("approve");
      expect((overviewDecoded.resolution as Record<string, unknown>).answers).toEqual([
        { name: "mode", values: ["fast"], changed: true },
      ]);

      // Omitted card_words is one --field read away and returns the full content.
      const fieldRead = await runCli(cli, ["tasks", "--key", record.key, "--field", "card_words"]);
      expect(fieldRead.exitCode).toBe(0);
      const fieldDecoded = decode(fieldRead.stdout) as Record<string, unknown>;
      expect(fieldDecoded.field).toBe("card_words");
      expect(fieldDecoded.value).toBe(cardWordsText);
    } finally {
      db.close();
    }
  });
});
