import type {
  PanelBatchRepo,
  PanelMoveResult,
  PanelProps,
  PanelTaskRow,
} from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import BatchesPanel from "../../resources/runbooks/batches/panel/panel";
import panelCss from "../../resources/runbooks/batches/panel/panel.css?raw";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../resources/runbooks/batches/panel/panel.css", () => ({ default: "" }));

/**
 * The Batches panel hands the keyboard to the control that replaces the one
 * pressed (docs/keyboard.md: every feature works from the keyboard; the
 * approved plan for batch controls: Pause and Resume swap, Stop lands on the
 * line its changes went back to, Start now on the batch it formed).
 *
 * Bug being fixed: a batch's Linux journey run saw Resume's focus land on the
 * open batch's row. `batches.list` carries its checks' read time, so any
 * event pushes a fresh value, and one read before the control took can draw
 * between the press and the control's own value, before or after its answer.
 * Each case here draws such a stale value in a fixed order, which the app's
 * timing only sometimes produces.
 *
 * Layer: the panel component itself in a page, with the app's reads and the
 * control's answer as stand-ins the test orders; the journey
 * `tests/e2e/batch-panel.spec.ts` drives the same keys through the real app.
 */

const REPO = "repo-1";
const HEAD = "b".repeat(40);
// Drawn times read as minutes ago, as the app's own would.
const NOW = Date.now();
const ago = (minutes: number) => NOW - minutes * 60_000;

type Change = PanelBatchRepo["line"][number];

const change = (name: string, at: number): Change => ({
  taskId: `task-${name}`,
  key: `MTR-${name}`,
  title: `Change ${name}`,
  at,
  afterKey: null,
  fix: false,
});

/**
 * A project with batch #31 checking at `HEAD` and one change waiting; `read` is its checks' read
 * time, the one thing a stale value changes from the value drawn at the press.
 */
function checking(read: number, paused: number | null): PanelBatchRepo {
  return {
    repoId: REPO,
    name: "meterlab",
    projectId: null,
    place: "GitHub",
    gap: 180,
    nextBatchAt: null,
    paused,
    line: [change("legend", ago(12))],
    open: {
      number: 31,
      url: "https://github.com/o/meterlab/pull/31",
      head: HEAD,
      since: ago(41),
      members: [
        { taskId: "task-parser", key: "MTR-parser", title: "Change parser" },
        { taskId: "task-export", key: "MTR-export", title: "Change export" },
      ],
      hold: null,
      queued: false,
      stale: false,
      fixKeys: [],
      checks: { head: HEAD, at: read, passed: 1, failed: 0, running: 2, failedNames: [] },
      repair: null,
      awaitsFix: false,
      passed: false,
      fixJoins: false,
      checkingFix: null,
    },
    leftOut: [],
    finished: [],
  };
}

/** The project after Stop: no batch open, its changes back in line, paused. */
function stopped(paused: number): PanelBatchRepo {
  return {
    ...checking(NOW, paused),
    open: null,
    line: [change("parser", ago(50)), change("export", ago(45)), change("legend", ago(12))],
  };
}

/** The project after Start now: batch #32 formed from the line. */
function formed(read: number): PanelBatchRepo {
  const open = checking(read, null).open;
  if (!open) throw new Error("a checking project has an open batch");
  return { ...checking(read, null), line: [], open: { ...open, number: 32 } };
}

type Asked = {
  action: string;
  value: Record<string, unknown>;
  answer: (result: PanelMoveResult) => void;
};

let mounted: { host: HTMLElement; style: HTMLStyleElement; root: Root } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
});

/** Mounts the panel and returns how the test draws each `batches.list` value and answers each control. */
function mount() {
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet()}\n${panelCss}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.width = "404px";
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, style, root };

  let send: ((value: { repos: PanelBatchRepo[] }) => void) | null = null;
  let sendTasks: ((value: { tasks: PanelTaskRow[] }) => void) | null = null;
  const shownCards: string[] = [];
  const asked: Asked[] = [];
  const props = {
    id: "batches",
    reads: {
      // `subscribe(name, listener)` or `subscribe(name, args, listener)`.
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function");
        if (name === "batches.list") send = listener as typeof send;
        if (name === "tasks.board") sendTasks = listener as typeof sendTasks;
        return () => {};
      },
    },
    rail: { collapsed: false, show: () => {}, summarize: () => {} },
    asks: { subscribe: () => () => {}, onFocus: () => () => {} },
    point: {
      openTask: async () => true,
      showCard: async (cardId: string) => {
        shownCards.push(cardId);
        return true;
      },
      peekTask: () => {},
    },
    cards: { emit: async () => "" },
    view: { focusedProjectId: null, openTaskIds: [], shownTaskId: null },
    settings: {
      change: (action: string, value: Record<string, unknown>) =>
        new Promise<PanelMoveResult>((answer) => asked.push({ action, value, answer })),
    },
  } as unknown as PanelProps;
  flushSync(() => root.render(<BatchesPanel {...props} />));

  const draw = async (repo: PanelBatchRepo) => {
    if (!send) throw new Error("the panel did not subscribe to batches.list");
    const deliver = send;
    flushSync(() => deliver({ repos: [repo] }));
    await nextFrames();
  };
  /** Waits for the panel to ask for `control`, then gives its answer. */
  const answer = async (control: string, result: PanelMoveResult) => {
    await expect.poll(() => asked.length).toBe(1);
    const [ask] = asked.splice(0);
    expect(ask?.value).toMatchObject({ repoId: REPO, control });
    ask?.answer(result);
    await nextFrames();
  };
  const drawTasks = async (tasks: PanelTaskRow[]) => {
    if (!sendTasks) throw new Error("the panel did not subscribe to tasks.board");
    const deliver = sendTasks;
    flushSync(() => deliver({ tasks }));
    await nextFrames();
  };
  return { host, draw, drawTasks, answer, shownCards };
}

const nextFrames = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

const stopOf = (id: string) =>
  mounted?.host.querySelector<HTMLElement>(`[data-batches-stop="${id}:${REPO}"]`) ?? null;

/** The roving stop the keyboard is on, such as `pause`, or null outside the panel. */
const focused = () =>
  document.activeElement
    ?.closest("[data-batches-stop]")
    ?.getAttribute("data-batches-stop")
    ?.replace(`:${REPO}`, "") ?? null;

async function press(id: string) {
  const target = stopOf(id);
  if (!target) throw new Error(`the panel draws no ${id}`);
  target.focus();
  expect(focused()).toBe(id);
  await userEvent.keyboard("{Enter}");
}

test("Resume hands the keyboard to Pause when a value still paused draws after its answer", async () => {
  const { draw, answer } = mount();
  await draw(checking(ago(2), ago(5)));
  await press("resume");
  await answer("resume", { ok: true });
  await draw(checking(ago(1), ago(5)));
  await draw(checking(NOW, null));
  await expect.poll(focused).toBe("pause");
});

test("Resume hands the keyboard to Pause when a value still paused draws before its answer", async () => {
  const { draw, answer } = mount();
  await draw(checking(ago(2), ago(5)));
  await press("resume");
  await draw(checking(ago(1), ago(5)));
  await answer("resume", { ok: true });
  await draw(checking(NOW, null));
  await expect.poll(focused).toBe("pause");
});

test("Pause hands the keyboard to Resume when a value not yet paused draws first", async () => {
  const { draw, answer } = mount();
  await draw(checking(ago(2), null));
  await press("pause");
  await answer("pause", { ok: true });
  await draw(checking(ago(1), null));
  await draw(checking(NOW, NOW));
  await expect.poll(focused).toBe("resume");
});

test("Stop hands the keyboard to the line its changes went back to when the batch still draws first", async () => {
  const { draw, answer } = mount();
  await draw(checking(ago(2), null));
  await press("stop");
  await expect.poll(focused).toBe("confirm");
  await userEvent.keyboard("{Enter}");
  await answer("stop", { ok: true });
  await draw(checking(ago(1), null));
  await draw(stopped(NOW));
  await expect.poll(focused).toBe("line");
});

test("Start now hands the keyboard to the batch it formed when the line still draws first", async () => {
  const { draw, answer } = mount();
  await draw(stopped(NOW));
  await press("start-now");
  await answer("start-now", { ok: true });
  await draw({ ...stopped(NOW), nextBatchAt: ago(-60) });
  await draw(formed(NOW));
  await expect.poll(focused).toBe("open");
});

test("a refused Resume keeps the keyboard on Resume and says why", async () => {
  const { host, draw, answer } = mount();
  await draw(checking(ago(2), ago(5)));
  await press("resume");
  await answer("resume", { ok: false, text: "Only your own click or key press changes this." });
  await expect.poll(focused).toBe("resume");
  expect(host.querySelector("[data-batches-refused]")?.textContent).toBe(
    "Only your own click or key press changes this.",
  );
});

test("a person who moves the keyboard while Resume's result is on its way keeps it there", async () => {
  const { draw, answer } = mount();
  await draw(checking(ago(2), ago(5)));
  await press("resume");
  await answer("resume", { ok: true });
  await draw(checking(ago(1), ago(5)));
  // The keyboard waits on Resume until its result draws; the person moves it to the first row.
  await expect.poll(focused).toBe("resume");
  await userEvent.keyboard("{Home}");
  await expect.poll(focused).toBe("open");
  await draw(checking(NOW, null));
  await nextFrames();
  expect(focused()).toBe("open");
});

// Intent: INF-9564 approved plan part 1 (try_again_place = settings): held states draw by who has
// the step — a busy dot with no Try again while the crew repairs, Review the fix / Open its card
// bringing the repair's card forward, and Try again leading with its effect line only when no one
// or a setting has the hold. Part 2: a repair with nothing moving the batch, or a rerun
// declaration that misses a held check, reads stalled, drawn as no one. The approved plan for a
// calmer Batches panel ("way too much information displayed in the batches panel. the failed
// line is not even that useful"): the row says what is happening, and the bar shows only while a
// check runs, its failed part grey while the crew has the step.
test("held batch states draw by who has the step and Review the fix brings its card forward", async () => {
  const { host, draw, drawTasks, shownCards } = mount();
  const dotTone = () =>
    host.querySelector("[data-batches-open] [data-tone]")?.getAttribute("data-tone");
  const baseOpen = checking(NOW, null).open;
  if (!baseOpen) throw new Error("a checking project has an open batch");
  const fullCheck = "Batch checks / Integration tests (Linux; group 2/2)";
  const heldRepo = (over: Partial<typeof baseOpen>): PanelBatchRepo => ({
    ...checking(NOW, null),
    line: [],
    open: {
      ...baseOpen,
      hold: { reason: "checks", at: ago(52), checks: [fullCheck], detail: null },
      checks: { head: HEAD, at: NOW, passed: 77, failed: 1, running: 0, failedNames: [fullCheck] },
      ...over,
    },
  });

  // 1. Repair working: a busy dot, what is happening and for how long, no Try again or fold.
  await draw(
    heldRepo({
      repair: { taskId: "t-rep", key: "MTR-9", title: "Repair", own: false, fixing: false },
    }),
  );
  await drawTasks([
    {
      id: "t-rep",
      status: "active",
      activity: "running",
      waitingCardId: null,
      outcomeSummary: null,
    } as PanelTaskRow,
  ]);
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe(
    "repairing",
  );
  expect(dotTone()).toBe("busy");
  expect(host.querySelector('[data-batches-control="try-again"]')).toBeNull();
  expect(host.querySelector("[data-batches-answer-fold]")).toBeNull();
  expect(host.querySelector("[data-batches-open]")?.textContent).toContain("repairing 52m");

  // 2. A rerun declaration naming every check the hold names, with the rerun still running: the
  // bar shows, its failed part grey since the host's reading still counts the first attempt.
  await draw(
    heldRepo({
      passed: true,
      passedChecks: [fullCheck],
      checks: { head: HEAD, at: NOW, passed: 73, failed: 1, running: 5, failedNames: [fullCheck] },
    }),
  );
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe("passed");
  expect(host.querySelector("[data-batches-checks]")?.textContent).toBe("73 of 79 checks passed");
  expect(host.querySelector(".fm-batches-panel-bar-failed")).toBeNull();
  expect(host.querySelector(".fm-batches-panel-bar-failed-quiet")).not.toBeNull();
  expect(host.querySelector('[data-batches-control="try-again"]')).toBeNull();

  // 3. Fix waits for approval: Review the fix leads and brings its card forward by keys.
  await draw(
    heldRepo({
      passed: false,
      passedChecks: undefined,
      repair: { taskId: "t-rep", key: "MTR-9", title: "Repair", own: false, fixing: true },
    }),
  );
  await drawTasks([
    {
      id: "t-rep",
      status: "active",
      waitingCardId: "card-fix-1",
      waitingCardMerges: true,
      outcomeSummary: null,
    } as PanelTaskRow,
  ]);
  expect(host.querySelector('[data-batches-card="card-fix-1"]')?.textContent).toBe(
    "Review the fix",
  );
  expect(host.querySelector('[data-batches-control="try-again"]')).toBeNull();
  await press("card");
  expect(shownCards).toEqual(["card-fix-1"]);

  // 4. No repair: danger tone, Try again leads with its effect line.
  await draw(heldRepo({ repair: null, passed: false, passedChecks: undefined }));
  expect(dotTone()).toBe("danger");
  expect(host.querySelector('[data-batches-control="try-again"]')).not.toBeNull();
  expect(host.querySelector("[data-batches-try-again-effect]")?.textContent).toBe(
    "Try again combines the batch again and runs every check over.",
  );

  // 5. Batch #611's shape: the repair went idle with nothing watched, no check runs, no fix joins,
  // and its rerun declaration names another check than the one the hold names now.
  const idle = { id: "t-rep", status: "active", activity: "idle", waitingCardId: null };
  await draw(
    heldRepo({
      passed: true,
      passedChecks: ["Batch checks / Desktop journeys (Mac; group 2/2)"],
      repair: { taskId: "t-rep", key: "MTR-9", title: "Repair", own: false, fixing: false },
    }),
  );
  await drawTasks([{ ...idle, outcomeSummary: null } as PanelTaskRow]);
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe(
    "stalled",
  );
  expect(host.querySelector("[data-batches-who]")?.textContent).toBe(
    "Nothing is moving this batch: MTR-9 stopped and no checks are running.",
  );
  expect(dotTone()).toBe("danger");
  expect(host.querySelector('[data-batches-control="try-again"]')).not.toBeNull();
  expect(host.querySelector("[data-batches-try-again-effect]")).not.toBeNull();

  // 6. The same idle repair waiting on a rerun the app watches is the crew's again.
  await drawTasks([
    {
      ...idle,
      outcomeSummary: null,
      waits: [{ id: "run:51:2", kind: "run", label: "unit-tests" }],
    } as PanelTaskRow,
  ]);
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe(
    "repairing",
  );
  expect(host.querySelector('[data-batches-control="try-again"]')).toBeNull();

  // 7. The same idle repair with nothing watched, while its review runs, is the crew's: the
  // repair waits on that review.
  const review = { taskId: "t-review", key: "MTR-10", title: "Review the repair" };
  const reviewRow = { id: "t-review", status: "active", waitingCardId: null, outcomeSummary: null };
  await draw(
    heldRepo({
      repair: { taskId: "t-rep", key: "MTR-9", title: "Repair", own: false, fixing: false, review },
    }),
  );
  await drawTasks([
    { ...idle, outcomeSummary: null } as PanelTaskRow,
    { ...reviewRow, activity: "running" } as PanelTaskRow,
  ]);
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe(
    "repairing",
  );
  expect(dotTone()).toBe("busy");
  expect(host.querySelector('[data-batches-control="try-again"]')).toBeNull();

  // 8. The review handed its findings back and went idle with no card, and the repair stopped:
  // nothing moves the batch, so it reads stuck in red with Try again leading.
  await drawTasks([
    { ...idle, outcomeSummary: null } as PanelTaskRow,
    { ...reviewRow, activity: "idle" } as PanelTaskRow,
  ]);
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe(
    "stalled",
  );
  expect(dotTone()).toBe("danger");
  expect(host.querySelector('[data-batches-control="try-again"]')).not.toBeNull();

  // 10. The idle review waiting on its model's allowance reset is waiting, not stopped: the
  // batch stays the crew's, grey, with no Try again.
  await drawTasks([
    { ...idle, outcomeSummary: null } as PanelTaskRow,
    {
      ...reviewRow,
      activity: "idle",
      waits: [{ id: "allowance:claude", kind: "allowance", label: "Claude" }],
    } as PanelTaskRow,
  ]);
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe(
    "repairing",
  );
  expect(dotTone()).toBe("busy");
  expect(host.querySelector('[data-batches-control="try-again"]')).toBeNull();

  // 9. The idle review with a card up waits on its reader: the batch is not read as stuck.
  await drawTasks([
    { ...idle, outcomeSummary: null } as PanelTaskRow,
    { ...reviewRow, activity: "idle", waitingCardId: "card-review-1" } as PanelTaskRow,
  ]);
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe(
    "repairing",
  );
  expect(host.querySelector('[data-batches-control="try-again"]')).toBeNull();
});

// Intent: the captain's ask "this is way too much information displayed in the batches panel. the
// failed line is not even that useful", and the approved plan it became: a held batch whose checks
// all ended shows who has it and nothing else - no bar, no failed check names, no fix lines and no
// member chips - and the waiting row no practice line or chips; the details card keeps them all.
// The data is batch #752 from the captain's picture: 17 changes, nine failed checks, a repair at
// work and three changes waiting, two that fit and one rebuilding on the held snapshot.
test("a held batch whose checks ended draws no bar, failed names, fix lines or chips", async () => {
  const { host, draw, drawTasks } = mount();
  const failed = [
    "Merge batch · Batch stopped because a confirm failed again",
    "Merge batch · Install and run the Windows app (fresh Windows 11)",
    "Merge batch · App journeys (Linux; serial group 5/6)",
    "Merge batch · Unit tests (Linux; group 1/3)",
    "Merge batch · Confirm failed Unit tests (Linux; group 1/3)",
    "Merge batch · Desktop journeys (Mac; group 1/2)",
    "Merge batch · Desktop journeys (Mac; group 2/2)",
    "Merge batch · Parallel journeys (Mac)",
    "Merge batch · Native tests, replay and package (Mac)",
  ];
  const members = Array.from({ length: 17 }, (_, at) => ({
    taskId: `task-${at}`,
    key: `INF-${9700 + at}`,
    title: `Change ${at}`,
  }));
  const repair = { taskId: "t-rep", key: "INF-10144", title: "Repair", own: false, fixing: true };
  const base = checking(NOW, null);
  const held = (running: number): PanelBatchRepo => ({
    ...base,
    practiceOnHeld: true,
    line: [
      { ...change("rebuild", ago(20)), practice: "rebuilding" },
      { ...change("fits-a", ago(18)), practice: "fits" },
      { ...change("fits-b", ago(16)), practice: "fits" },
    ],
    open: {
      ...(base.open as NonNullable<PanelBatchRepo["open"]>),
      number: 752,
      members,
      hold: { reason: "checks", at: ago(14), checks: failed, detail: null },
      fixKeys: ["INF-10144"],
      checkingFix: { taskId: "t-rep", key: "INF-10144", title: "Repair" },
      checks: { head: HEAD, at: NOW, passed: 75, failed: 9, running, failedNames: failed },
      repair,
    },
  });
  await draw(held(0));
  await drawTasks([
    {
      id: "t-rep",
      status: "active",
      activity: "running",
      waitingCardId: null,
      outcomeSummary: null,
    } as PanelTaskRow,
  ]);

  const said = host.textContent ?? "";
  expect(host.querySelector("[data-batches-who]")?.textContent).toBe(
    "INF-10144 made a fix. It joins this batch and the checks run again.",
  );
  expect(host.querySelector("[data-batches-open]")?.textContent).toContain("repairing 14m");
  expect(host.querySelector("[data-batches-checks]")).toBeNull();
  for (const name of failed) expect(said).not.toContain(name);
  expect(said).not.toContain("checks run with fix");
  expect(said).not.toContain("fix INF-10144");
  for (const member of members) expect(said).not.toContain(member.key);
  expect(said).not.toContain("more");
  // The waiting row keeps its title and controls, and says nothing of how each change fits.
  expect(host.querySelector("[data-batches-line]")?.textContent).toContain("3 changes waiting");
  expect(said).not.toContain("fit");
  expect(said).not.toContain("rebuilding");
  expect(said).not.toContain(change("rebuild", 0).key);

  // A rerun of the failed jobs runs: the bar and its count come back, the failed part grey.
  await draw(held(4));
  expect(host.querySelector("[data-batches-checks]")?.textContent).toBe("75 of 88 checks passed");
  expect(host.querySelector(".fm-batches-panel-bar-failed-quiet")).not.toBeNull();
  expect(host.querySelector(".fm-batches-panel-bar-failed")).toBeNull();
});
