import type { Card } from "@shared/cards";
import type { FeedLine } from "@shared/feed";
import { macBookResourcesView } from "@shared/macBookResourceReading";
import type { QuotaSnapshotView } from "@shared/quota";
import { panelComputerResources } from "@shared/resources";
import type { ProjectView, TaskBoard, TaskBoardDelta, TaskPlace, TaskView } from "@shared/tasks";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The app's read executor over a stand-in `window.infinitary`: however many
 * surfaces read the task board, a push crosses the bridge once, as text,
 * and every one of them gets the same parsed board (character-jank scout).
 */

function board(seq: number): TaskBoard {
  return { seq, at: seq, projects: [], tasks: [], links: [] } as unknown as TaskBoard;
}

function fakeWindow() {
  const json = new Set<(board: string) => void>();
  const deltas = new Set<(delta: TaskBoardDelta) => void>();
  let jsonSubscriptions = 0;
  const firstmate = {
    tasks: {
      onBoard: vi.fn(() => () => {}),
      onBoardJson: (listener: (board: string) => void) => {
        jsonSubscriptions += 1;
        json.add(listener);
        return () => json.delete(listener);
      },
      onBoardDelta: (listener: (delta: TaskBoardDelta) => void) => {
        deltas.add(listener);
        return () => deltas.delete(listener);
      },
    },
    plugins: { read: vi.fn(async () => board(1)) },
    events: { on: () => () => {} },
  };
  (globalThis as unknown as { window: unknown }).window = { infinitary: firstmate };
  return {
    firstmate,
    pushBoard: (next: TaskBoard) => {
      const text = JSON.stringify(next);
      for (const listener of json) listener(text);
    },
    attached: () => json.size,
    jsonSubscriptions: () => jsonSubscriptions,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as unknown as { window?: unknown }).window;
  vi.resetModules();
});

describe("the app read executor's task board", () => {
  it("takes one bridge subscription for every tasks.board reader and shares each push", async () => {
    const fake = fakeWindow();
    const { appReadExecutor } = await import("./appExecutor");
    const executor = appReadExecutor();
    const seen: TaskBoard[][] = [[], [], []];
    const stops = seen.map((list) =>
      executor.subscribe(
        "tasks.board",
        {},
        { onValue: (value) => list.push(value as TaskBoard), onError: () => {} },
      ),
    );
    await vi.waitFor(() => expect(seen.every((list) => list.length === 1)).toBe(true));

    fake.pushBoard(board(2));
    fake.pushBoard(board(3));

    expect(fake.jsonSubscriptions()).toBe(1);
    expect(fake.attached()).toBe(1);
    expect(fake.firstmate.tasks.onBoard).not.toHaveBeenCalled();
    expect(seen.map((list) => list.map((value) => value.seq))).toEqual([
      [1, 2, 3],
      [1, 2, 3],
      [1, 2, 3],
    ]);
    expect(seen[2]?.[2]).toBe(seen[0]?.[2]);

    for (const stop of stops) stop();
    expect(fake.attached()).toBe(0);
  });
});

describe("the shell's shared task projection", () => {
  it("does not revive waiting from a project read captured before a newer board arrived", async () => {
    const { useShellStore } = await import("../../app/store");
    useShellStore.setState({
      cards: [
        {
          id: "old-choice",
          taskId: "t",
          status: "ready",
          actions: [{ id: "go", label: "Go" }],
        } as Card,
      ],
    });
    const project = {
      id: "p",
      counts: { needsYou: 0, waitingOnYou: 0, open: 0, active: 0, doneRecent: 0 },
    } as ProjectView;
    const older = {
      seq: 2,
      projects: [project],
      tasks: [
        { id: "t", projectId: "p", status: "active", waitingCardId: "old-choice" } as TaskView,
      ],
    } as TaskBoard;
    const latest = { ...older, seq: 3, tasks: [] };
    let finish: ((value: TaskBoard) => void) | undefined;
    vi.stubGlobal("window", {
      infinitary: {
        plugins: { read: async () => [project] },
        tasks: {
          board: () =>
            new Promise<TaskBoard>((resolve) => {
              finish = resolve;
            }),
          onBoardJson: () => () => {},
          onBoardDelta: () => () => {},
        },
      },
    });
    const { firstmateReadApi } = await import("./appExecutor");
    const api = firstmateReadApi();
    const pending = api.read("projects.list", {}, {});
    await Promise.resolve();
    api.present?.("tasks.board", latest);
    finish?.(older);
    const projects = api.present?.("projects.list", await pending) as ProjectView[];
    expect(projects[0]?.counts.waitingOnYou).toBe(0);
    expect(projects[0]?.counts.needsYou).toBe(0);
    expect(api.present?.("tasks.board", older)).toMatchObject({ seq: 3, tasks: [] });
  });
});

// Intent: INF-6917's goal - where a task runs reads in the reader's language
// on the Tasks row, the Now panel and the crew summary, which read this board.
// A language change draws the window again, and the board it reads must be
// worded again too, not the one presented before the change.
describe("the board's places after a language change", () => {
  it("presents the same board again in the new language", async () => {
    fakeWindow();
    const { setCurrentLanguage } = await import("@shared/i18n/current");
    // This file resets its modules after each case, which drops the words the setup loaded.
    await (await import("@shared/i18n/load")).loadLanguage("de");
    const { firstmateReadApi } = await import("./appExecutor");
    const api = firstmateReadApi();
    const place: TaskPlace = {
      name: "Running as Builder",
      where: "as Builder",
      said: {
        name: { m: "placeRunningAs", a: { user: "Builder" } },
        where: { m: "placeAs", a: { user: "Builder" } },
      },
    };
    const raw = { ...board(4), tasks: [{ id: "t", status: "active", place } as TaskView] };
    const where = () =>
      (api.present?.("tasks.board", raw) as TaskBoard | undefined)?.tasks[0]?.place?.where;
    try {
      expect(where()).toBe("as Builder");
      setCurrentLanguage("de");
      expect(where()).toBe("als Builder");
    } finally {
      setCurrentLanguage("en");
    }
  });
});

/**
 * #356: a view on a slow link read the whole board again after every
 * project re-run, and the project list re-runs on every board push.
 */
describe("the project list's board", () => {
  const project = {
    id: "p",
    counts: { needsYou: 0, waitingOnYou: 0, open: 1, active: 0, doneRecent: 0 },
  } as ProjectView;
  const row = (waitingCardId: string | null) =>
    ({ id: "t", projectId: "p", status: "active", waitingCardId }) as TaskView;
  const held = (seq: number, waitingCardId: string | null) =>
    ({ seq, at: seq, projects: [project], tasks: [row(waitingCardId)], links: [] }) as TaskBoard;
  const change = (baseSeq: number, seq: number, waitingCardId: string | null) =>
    ({
      baseSeq,
      seq,
      at: seq,
      upserts: [row(waitingCardId)],
      removed: [],
      projects: [project],
      links: { added: [], removed: [] },
    }) as TaskBoardDelta;

  async function viewWithBoard({ boardReader }: { boardReader: boolean }) {
    const { useShellStore } = await import("../../app/store");
    useShellStore.setState({
      cards: [
        {
          id: "card-route",
          taskId: "t",
          status: "ready",
          actions: [{ id: "go", label: "Go" }],
        } as Card,
      ],
    });
    const deltas = new Set<(delta: TaskBoardDelta) => void>();
    let home = held(1, null);
    const boardReads = vi.fn(async () => home);
    vi.stubGlobal("window", {
      infinitary: {
        plugins: {
          read: async (name: string) => (name === "projects.list" ? [project] : home),
        },
        tasks: {
          board: boardReads,
          onBoardJson: () => () => {},
          onBoardDelta: (listener: (delta: TaskBoardDelta) => void) => {
            deltas.add(listener);
            return () => deltas.delete(listener);
          },
        },
        events: { on: () => () => {} },
      },
    });
    const { appReadExecutor } = await import("./appExecutor");
    const executor = appReadExecutor();
    const boards: TaskBoard[] = [];
    const lists: ProjectView[][] = [];
    if (boardReader) {
      executor.subscribe(
        "tasks.board",
        {},
        { onValue: (value) => boards.push(value as TaskBoard), onError: () => {} },
      );
      await vi.waitFor(() => expect(boards).toHaveLength(1));
    }
    executor.subscribe(
      "projects.list",
      {},
      { onValue: (value) => lists.push(value as ProjectView[]), onError: () => {} },
    );
    await vi.waitFor(() => expect(lists).toHaveLength(1));
    const push = (delta: TaskBoardDelta) => {
      home = held(delta.seq, delta.upserts[0]?.waitingCardId ?? null);
      for (const listener of deltas) listener(delta);
    };
    const miss = (seq: number, waitingCardId: string | null) => {
      home = held(seq, waitingCardId);
    };
    return { boardReads, lists, push, miss };
  }

  it("counts a pushed change on the board the window holds, reading no board", async () => {
    const view = await viewWithBoard({ boardReader: true });
    view.push(change(1, 2, "card-route"));
    await vi.waitFor(() => expect(view.lists).toHaveLength(2));
    expect(view.lists[1]?.[0]?.counts.waitingOnYou).toBe(1);
    view.push(change(2, 3, null));
    await vi.waitFor(() => expect(view.lists).toHaveLength(3));
    expect(view.lists[2]?.[0]?.counts.waitingOnYou).toBe(0);
    expect(view.boardReads).not.toHaveBeenCalled();
  });

  it("with no board reader, follows pushed changes and reads the board again only after a gap", async () => {
    const view = await viewWithBoard({ boardReader: false });
    expect(view.boardReads).toHaveBeenCalledTimes(1);
    view.push(change(1, 2, "card-route"));
    await vi.waitFor(() => expect(view.lists).toHaveLength(2));
    expect(view.lists[1]?.[0]?.counts.waitingOnYou).toBe(1);
    expect(view.boardReads).toHaveBeenCalledTimes(1);
    view.push(change(4, 5, null));
    await vi.waitFor(() => expect(view.lists).toHaveLength(3));
    expect(view.boardReads).toHaveBeenCalledTimes(2);
    expect(view.lists[2]?.[0]?.counts.waitingOnYou).toBe(0);
  });

  it("reads the board again on a resync, when the other computer could not replay what this window missed", async () => {
    const view = await viewWithBoard({ boardReader: false });
    expect(view.boardReads).toHaveBeenCalledTimes(1);
    view.miss(7, "card-route");
    const { resyncReads } = await import("./resync");
    resyncReads();
    await vi.waitFor(() => expect(view.lists).toHaveLength(2));
    expect(view.boardReads).toHaveBeenCalledTimes(2);
    expect(view.lists[1]?.[0]?.counts.waitingOnYou).toBe(1);
  });
});

/** INF-396: the read executor is what hands a panel the narrowed memory reading. */
describe("the app read executor's computer readings", () => {
  it("hands panels the figure projection of the 11:32:53 PM MacBook reading", async () => {
    vi.stubGlobal("window", { infinitary: {} });
    const { firstmateReadApi } = await import("./appExecutor");
    expect(firstmateReadApi().present?.("computers.resources", macBookResourcesView)).toEqual(
      panelComputerResources(macBookResourcesView),
    );
  });
});

/** What a panel or a card reading `quota.snapshot` through the window's executor is handed. */
describe("the app read executor's quota reading", () => {
  it("hands a reader the panel contract's fields, never the account's id or provider identity", async () => {
    const reading: QuotaSnapshotView = {
      generatedAt: "2026-11-26T00:00:00.000Z",
      fetchedAt: 1_795_000_000_000,
      providers: [
        {
          provider: "claude",
          label: "Claude",
          accountId: "acct-claude-7f3e",
          accountLabel: "someone@example.com",
          panelAccountLabel: "Account 1",
          account: "someone@example.com",
          status: "ok",
          stale: false,
          credits: { state: "available", usedPercent: 12 },
          windows: [{ id: "session", label: "session", percentRemaining: 62, startsAtMs: 1 }],
        },
      ],
    };
    vi.stubGlobal("window", {
      infinitary: {
        plugins: { read: vi.fn(async () => reading) },
        events: { on: () => () => {} },
        quota: { onSnapshot: () => () => {} },
      },
    });
    const { appReadExecutor } = await import("./appExecutor");
    const seen: unknown[] = [];
    const stop = appReadExecutor().subscribe(
      "quota.snapshot",
      {},
      { onValue: (value) => seen.push(value), onError: () => {} },
    );
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toStrictEqual({
      fetchedAt: 1_795_000_000_000,
      providers: [
        {
          provider: "claude",
          label: "Claude",
          accountLabel: "Account 1",
          status: "ok",
          stale: false,
          windows: [{ id: "session", label: "session", percentRemaining: 62 }],
        },
      ],
    });
    stop();
  });
});

/**
 * INF-11605: a panel's feed names each Claude account without its sign-in
 * email while the app's own Activity keeps it, and a panel's peek at a line
 * is checked against the lines the window presented. A line the panel was
 * handed stays there to peek after the Activity presents its own.
 */
describe("the feed lines a peek is checked against", () => {
  it("holds the lines a panel was handed beside the Activity's", async () => {
    vi.stubGlobal("window", { infinitary: { events: { on: () => () => {} } } });
    const line = (account: string): FeedLine => ({
      kind: "info",
      text: `Your first mate is answering again on ${account}.`,
      at: 1_796_950_000_000,
    });
    const { feedOnScreen, firstmateReadApi } = await import("./appExecutor");
    const api = firstmateReadApi();
    api.present?.("feed.recent", [line("Account 2")], { panel: true });
    api.present?.("feed.recent", [line("sam@work.example.org")], {});
    expect(feedOnScreen()).toEqual(
      expect.arrayContaining([line("Account 2"), line("sam@work.example.org")]),
    );
  });
});
