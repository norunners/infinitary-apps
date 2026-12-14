import type { PanelBatchRepo, PanelProps, PanelTaskRow } from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import BatchesDetails from "../../resources/runbooks/batches/panel/cards/details";

vi.mock("../../resources/runbooks/batches/panel/panel.css", () => ({ default: "" }));

/**
 * The Batches panel's details card keeps naming a held batch's early run with its fix once that
 * run has a failure, and says how it stands (the captain's ask after INF-10855: "Keep the
 * checking-fix state visible even if the early run has a failure"). Before, the card dropped the
 * line at the run's first failed check, as `checkingFix` does.
 *
 * Layer: the card component itself in a page, with `batches.list` and the board as stand-ins;
 * the journey `tests/e2e/batch-panel.spec.ts` reads the running line through the real app.
 */

const NOW = Date.now();
const ago = (minutes: number) => NOW - minutes * 60_000;
const HELD = "f".repeat(40);
const RUN = "9".repeat(40);
const fix = { taskId: "t-rep", key: "INF-10806", title: "Repair" };

/** Batch #895 held, its early run with INF-10806's fix standing as `outcome` with these counts. */
function held(
  outcome: "running" | "failed" | "passed",
  checks: { passed: number; failed: number; running: number },
): PanelBatchRepo {
  return {
    repoId: "repo-1",
    name: "meterlab",
    projectId: null,
    place: "GitHub",
    gap: 180,
    nextBatchAt: null,
    paused: null,
    line: [],
    open: {
      number: 895,
      url: "https://github.com/o/meterlab/pull/895",
      head: HELD,
      since: ago(140),
      members: [{ taskId: "task-parser", key: "MTR-parser", title: "Change parser" }],
      hold: { reason: "checks", at: ago(97), checks: ["Browser tests (Linux)"], detail: null },
      queued: false,
      stale: false,
      fixKeys: ["INF-10806"],
      checks: { head: RUN, at: NOW, ...checks, failedNames: [] },
      repair: { ...fix, own: false, fixing: true },
      awaitsFix: false,
      passed: false,
      fixJoins: false,
      checkingFix: outcome === "running" ? fix : null,
      fixRun: { ...fix, since: ago(31), outcome },
    },
    leftOut: [],
    finished: [],
  };
}

let mounted: { host: HTMLElement; root: Root } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted = null;
});

function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, root };
  let send: ((value: { repos: PanelBatchRepo[] }) => void) | null = null;
  let sendTasks: ((value: { tasks: PanelTaskRow[] }) => void) | null = null;
  const props = {
    id: "batches",
    reads: {
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function");
        if (name === "batches.list") send = listener as typeof send;
        if (name === "tasks.board") sendTasks = listener as typeof sendTasks;
        return () => {};
      },
    },
    point: {
      openTask: async () => true,
      showCard: async () => true,
      openSettings: async () => true,
    },
    view: { focusedProjectId: null, openTaskIds: [], shownTaskId: null },
  } as unknown as PanelProps;
  flushSync(() => root.render(<BatchesDetails {...props} />));
  flushSync(() =>
    sendTasks?.({
      tasks: [
        { id: "t-rep", status: "active", activity: "running", waitingCardId: null } as PanelTaskRow,
      ],
    }),
  );
  return (repo: PanelBatchRepo) => {
    flushSync(() => send?.({ repos: [repo] }));
    return host.querySelector("[data-batches-details-trial]")?.textContent ?? null;
  };
}

test("the details card names the early run with a fix while it runs, after a failure and once it ends", () => {
  const draw = mount();
  expect(draw(held("running", { passed: 61, failed: 0, running: 22 }))).toBe(
    "checks run with fix INF-10806 before its approval",
  );
  expect(draw(held("failed", { passed: 72, failed: 2, running: 9 }))).toBe(
    "checks running with fix INF-10806 before its approval, some already failed",
  );
  expect(draw(held("failed", { passed: 81, failed: 2, running: 0 }))).toBe(
    "checks with fix INF-10806 failed before its approval",
  );
  expect(draw(held("passed", { passed: 83, failed: 0, running: 0 }))).toBe(
    "checks with fix INF-10806 passed before its approval",
  );
});
