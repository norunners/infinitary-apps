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
  // bar shows, its failed part red and counted apart, since the host's reading still counts the
  // first attempt (the captain's ask after INF-10855: failed checks red, never lumped with running).
  await draw(
    heldRepo({
      passed: true,
      passedChecks: [fullCheck],
      checks: { head: HEAD, at: NOW, passed: 73, failed: 1, running: 5, failedNames: [fullCheck] },
    }),
  );
  expect(host.querySelector("[data-batches-who]")?.getAttribute("data-batches-who")).toBe("passed");
  expect(host.querySelector("[data-batches-checks]")?.textContent).toBe(
    "73 passed · 1 failed · 5 running",
  );
  expect(host.querySelector(".fm-batches-panel-bar-failed")).not.toBeNull();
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
// member chips - and the waiting row no chips; the details card keeps them all. The waiting row's
// counts line came back at the captain's later ask (INF-11002's answer, "Start bringing the line
// back"), so it says how the waiting changes fit while their chips stay off.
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
  // An older home's `checkingFix` names a run with the fix that has not failed: the checks run with it now.
  expect(host.querySelector("[data-batches-who]")?.textContent).toBe(
    "The checks are running again with INF-10144’s fix.",
  );
  expect(host.querySelector("[data-batches-open]")?.textContent).toContain("repairing 14m");
  expect(host.querySelector("[data-batches-checks]")).toBeNull();
  for (const name of failed) expect(said).not.toContain(name);
  expect(said).not.toContain("checks run with fix");
  expect(said).not.toContain("fix INF-10144");
  for (const member of members) expect(said).not.toContain(member.key);
  expect(said).not.toContain("more");
  // The waiting row keeps its title and controls and counts its changes, with no chip for any.
  expect(host.querySelector("[data-batches-line]")?.textContent).toContain("3 changes waiting");
  expect(host.querySelector("[data-batches-line-practice]")?.textContent).toBe(
    "2 fit · 1 rebuilding · on held snapshot",
  );
  expect(said).not.toContain(change("rebuild", 0).key);

  // A rerun of the failed jobs runs: the bar and its counts come back, the failed part red.
  await draw(held(4));
  expect(host.querySelector("[data-batches-checks]")?.textContent).toBe(
    "75 passed · 9 failed · 4 running",
  );
  expect(host.querySelector(".fm-batches-panel-bar-failed")).not.toBeNull();
});

// Intent: the captain's ask "why is the panel not showing that information any more? i need to
// see" and their answer on INF-11002's card: bring back the waiting row's counts line, "adding
// “not checked yet” so it sums to the total". The 20 changes are the captain's Dec 7 picture
// that read 12 fit · 5 rebuilding (INF-10191): the 3 with no practice result count as not checked
// yet. A held batch's declared fix in line is never practiced, so it is named by its key.
test("the waiting row counts every change once, so its parts add up to the changes waiting", async () => {
  const { host, draw } = mount();
  const many = (count: number, name: string, practice?: Change["practice"]): Change[] =>
    Array.from({ length: count }, (_, at) => ({
      ...change(`${name}-${at}`, ago(60 - at)),
      ...(practice ? { practice } : {}),
    }));
  const counts = () => host.querySelector("[data-batches-line-practice]")?.textContent;

  await draw({
    ...stopped(ago(30)),
    line: [...many(12, "fits", "fits"), ...many(5, "rebuild", "rebuilding"), ...many(3, "new")],
  });
  expect(host.querySelector("[data-batches-line]")?.textContent).toContain("20 changes waiting");
  expect(counts()).toBe("12 fit · 5 rebuilding · 3 not checked yet");
  // No chips: no waiting change's key shows in the panel.
  expect(host.textContent).not.toContain("MTR-rebuild-0");

  // After a restart nothing is practiced yet: every change reads not checked yet.
  await draw({ ...stopped(ago(30)), line: many(4, "new") });
  expect(counts()).toBe("4 not checked yet");

  // One waits on an earlier repair and one is the held batch's declared fix.
  await draw({
    ...stopped(ago(30)),
    line: [
      ...many(1, "fits", "fits"),
      ...many(1, "after", "waiting-repair"),
      { ...change("fix", ago(5)), fix: true },
    ],
  });
  expect(counts()).toBe("1 fits · 1 waiting on repair · fix MTR-fix");

  // The captain's Dec 9 picture read 9 fit · 1 not checked yet: the tenth was a part practice
  // skipped because the change it is built on was out of line, then not yet brought onto that
  // change's new version (INF-11415). It names that change instead.
  await draw({
    ...stopped(ago(30)),
    line: [
      ...many(9, "fits", "fits"),
      { ...change("audit", ago(5)), afterKey: "MTR-pages", practiceWaitsKey: "MTR-pages" },
    ],
  });
  expect(counts()).toBe("9 fit · 1 waits for MTR-pages");

  // Nothing waiting while paused: the row stays for Resume and shows no counts.
  await draw({ ...stopped(ago(30)), line: [] });
  expect(host.querySelector("[data-batches-line]")).not.toBeNull();
  expect(host.querySelector("[data-batches-line-practice]")).toBeNull();
});

// Intent: the captain's ask "usually the waiting batch should show how many fits" (INF-11973),
// on held batch #1142 marked stale after its repair sent changes back, whose row read 24 changes
// waiting · 23 not checked yet · fix INF-11925. With the early run with that fix standing, the
// row counts the line on the run's commit; with none, it names the batch the line waits for.
test("the line behind a stale held batch counts on its early run, or names the batch it waits for", async () => {
  const { host, draw } = mount();
  const counts = () => host.querySelector("[data-batches-line-practice]")?.textContent;
  const base = checking(NOW, null);
  const open = base.open;
  if (!open) throw new Error("a checking project has an open batch");
  const stale = {
    ...open,
    number: 1142,
    stale: true,
    hold: { reason: "checks" as const, at: ago(200), checks: ["android"], detail: null },
  };
  const many = (count: number, extra: Partial<Change>): Change[] =>
    Array.from({ length: count }, (_, at) => ({ ...change(`w-${at}`, ago(60 - at)), ...extra }));
  const fix = { ...change("fix", ago(5)), fix: true };

  await draw({
    ...base,
    open: stale,
    practiceOnTrial: true,
    line: [...many(22, { practice: "fits" }), ...many(1, { practiceClashes: true }), fix].map(
      (each, at) => ({ ...each, taskId: `task-${at}`, key: `MTR-${at}` }),
    ),
  });
  expect(host.querySelector("[data-batches-line]")?.textContent).toContain("24 changes waiting");
  expect(counts()).toBe("22 fit · 1 clashes · fix MTR-23 · on early run");

  await draw({
    ...base,
    open: stale,
    line: [...many(23, { practiceWaitsBatch: true }), fix],
  });
  expect(counts()).toBe("23 wait for #1142’s repair · fix MTR-fix");
});

// Intent: the captain's ask on INF-10855's picture of batch #895 - "did the checks already start
// running again, and the 72 of 83 is the progress? or is 72 of 83 the previous failed state" -
// and the fix it asked for: once the early run with a declared fix runs, the panel says the
// checks are running with that fix now, its header counts from the run's push, the bar's caption
// counts failed checks apart in red, and a failure keeps the run named instead of dropping it.
// The counts are #895's at the time of the picture: 72 passed, 2 failed, 9 running of 83.
test("a held batch's early run with its fix says the checks run with it now, failed counted apart", async () => {
  const { host, draw, drawTasks } = mount();
  const trialHead = "9".repeat(40);
  const repair = { taskId: "t-rep", key: "INF-10806", title: "Repair", own: false, fixing: true };
  const fix = { taskId: "t-rep", key: "INF-10806", title: "Repair" };
  const base = checking(NOW, null);
  const held = (
    checks: { passed: number; failed: number; running: number },
    run: { outcome: "running" | "failed" | "passed" } | null,
  ): PanelBatchRepo => ({
    ...base,
    line: [],
    open: {
      ...(base.open as NonNullable<PanelBatchRepo["open"]>),
      number: 895,
      hold: { reason: "checks", at: ago(97), checks: ["Browser tests (Linux)"], detail: null },
      fixKeys: ["INF-10806"],
      checks: { head: run ? trialHead : HEAD, at: NOW, ...checks, failedNames: [] },
      repair,
      checkingFix: run?.outcome === "running" ? fix : null,
      fixRun: run ? { ...fix, since: ago(31), ...run } : null,
    },
  });
  const who = () => host.querySelector("[data-batches-who]")?.textContent;
  const header = () => host.querySelector("[data-batches-open]")?.textContent ?? "";
  const caption = () => host.querySelector("[data-batches-checks]")?.textContent ?? null;
  const failedCount = () =>
    host.querySelector('[data-batches-count="failed"] .fm-batches-panel-count-failed');

  // Before the run: the fix is declared, the held version's checks ended.
  await draw(held({ passed: 81, failed: 2, running: 0 }, null));
  await drawTasks([
    { id: "t-rep", status: "active", activity: "running", waitingCardId: null } as PanelTaskRow,
  ]);
  expect(who()).toBe("INF-10806 made a fix. It joins this batch and the checks run again.");
  expect(header()).toContain("repairing 1h 37m");
  expect(caption()).toBeNull();

  // The run with the fix: running now, its clock from the push, no failure counted.
  await draw(held({ passed: 61, failed: 0, running: 22 }, { outcome: "running" }));
  expect(who()).toBe("The checks are running again with INF-10806’s fix.");
  expect(header()).toContain("checking fix 31m");
  expect(header()).not.toContain("repairing");
  expect(caption()).toBe("61 passed · 22 running");
  expect(host.querySelector(".fm-batches-panel-bar-failed")).toBeNull();

  // #895 as pictured: two failed while nine still run. The run stays named and active, and the
  // failed checks are counted apart and drawn red, at least 3 pixels of the 72-pixel bar.
  await draw(held({ passed: 72, failed: 2, running: 9 }, { outcome: "failed" }));
  expect(who()).toBe("The checks are running again with INF-10806’s fix, and some already failed.");
  expect(header()).toContain("checking fix 31m");
  expect(caption()).toBe("72 passed · 2 failed · 9 running");
  expect(failedCount()?.textContent).toBe("2 failed");
  const bar = host.querySelector<HTMLElement>(".fm-batches-panel-bar-failed");
  expect(bar).not.toBeNull();
  expect(bar?.getBoundingClientRect().width).toBeGreaterThanOrEqual(3);
  const danger = getComputedStyle(host).getPropertyValue("--danger").trim();
  expect(danger).not.toBe("");
  const probe = document.createElement("span");
  probe.style.color = danger;
  host.append(probe);
  expect(getComputedStyle(failedCount() as Element).color).toBe(getComputedStyle(probe).color);
  expect(getComputedStyle(bar as Element).backgroundColor).toBe(getComputedStyle(probe).color);
  probe.remove();

  // Every check ended with those failures: the run says it failed, the clock is the hold's again.
  await draw(held({ passed: 81, failed: 2, running: 0 }, { outcome: "failed" }));
  expect(who()).toBe("The checks with INF-10806’s fix failed.");
  expect(header()).toContain("repairing 1h 37m");
  expect(caption()).toBeNull();

  // A run that passed says so.
  await draw(held({ passed: 83, failed: 0, running: 0 }, { outcome: "passed" }));
  expect(who()).toBe("The checks passed with INF-10806’s fix.");
  expect(header()).toContain("repairing 1h 37m");
});
