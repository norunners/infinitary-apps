import type { PanelBatchRepo, PanelCardEmit, PanelProps, StoreValue } from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import BatchesDetails from "../../resources/runbooks/batches/panel/cards/details";
import BatchesPanel from "../../resources/runbooks/batches/panel/panel";
import panelCss from "../../resources/runbooks/batches/panel/panel.css?raw";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../resources/runbooks/batches/panel/panel.css", () => ({ default: "" }));

/**
 * A batch's row in the Batches panel opens the details card on that batch:
 * in view, marked and focused (outside report #819: with one batch running
 * and one finished, choosing the finished batch under Last day opened the
 * card on the running batch, the chosen one off screen at the card's foot).
 *
 * Layer: the panel and its card view in one page, with the app's reads as
 * stand-ins; the panel's `cards.emit` hands the card its data, as the host
 * does, and the card draws in a box as tall as a card's visible area.
 */

const REPO = "repo-1";
const NOW = Date.now();
const ago = (minutes: number) => NOW - minutes * 60_000;

/** Batch #32 checking with two changes, and sixteen batches, #31 down to #16, ended in the last day. */
function project(): PanelBatchRepo {
  return {
    repoId: REPO,
    name: "meterlab",
    projectId: null,
    place: "GitHub",
    gap: 180,
    nextBatchAt: null,
    paused: null,
    line: [],
    open: {
      number: 32,
      url: "https://github.com/o/meterlab/pull/32",
      head: "9f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6",
      since: ago(12),
      members: [
        { taskId: "t-m0", key: "MTR-40", title: "fix(m0): change m0" },
        { taskId: "t-m1", key: "MTR-41", title: "fix(m1): change m1" },
      ],
      hold: null,
      queued: false,
      stale: false,
      fixKeys: [],
      checks: {
        head: "9f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6",
        at: NOW,
        passed: 1,
        failed: 0,
        running: 1,
        failedNames: [],
      },
      repair: null,
      awaitsFix: false,
      passed: false,
      fixJoins: false,
      checkingFix: null,
    },
    leftOut: [],
    finished: Array.from({ length: 16 }, (_, i) => ({
      number: 31 - i,
      url: `https://github.com/o/meterlab/pull/${31 - i}`,
      formed: ago((2 + i) * 60),
      ended: ago((1 + i) * 60),
      outcome: "merged" as const,
      holds: 0,
      members: [{ taskId: `t-old${i}`, key: `MTR-${i + 1}`, title: `an earlier change ${i}` }],
    })),
  };
}

const roots: { root: Root; host: HTMLElement }[] = [];
let style: HTMLStyleElement | null = null;

afterEach(() => {
  for (const { root, host } of roots.splice(0)) {
    root.unmount();
    host.remove();
  }
  style?.remove();
  style = null;
});

const nextFrames = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

function place(width: number, height?: number): { host: HTMLElement; root: Root } {
  if (!style) {
    style = document.createElement("style");
    style.textContent = `${panelStylesheet()}\n${panelCss}`;
    document.head.append(style);
  }
  const host = document.createElement("div");
  host.style.width = `${width}px`;
  if (height) {
    host.style.height = `${height}px`;
    host.style.overflow = "auto";
  }
  document.body.append(host);
  const root = createRoot(host);
  roots.push({ root, host });
  return { host, root };
}

function readsOf(repo: PanelBatchRepo) {
  return {
    subscribe: (name: string, ...rest: unknown[]) => {
      const listener = rest.find((each) => typeof each === "function") as (value: unknown) => void;
      // The app answers a subscription on its own turn, after the view mounts.
      queueMicrotask(() => listener(name === "batches.list" ? { repos: [repo] } : { tasks: [] }));
      return () => {};
    },
  };
}

const view = { focusedProjectId: null, openTaskIds: [], shownTaskId: null };

/** Mounts the panel; returns the cards it puts up. */
async function mountPanel() {
  const { host, root } = place(404);
  const emitted: PanelCardEmit[] = [];
  const props = {
    id: "batches",
    reads: readsOf(project()),
    rail: { collapsed: false, show: () => {}, summarize: () => {} },
    asks: { subscribe: () => () => {}, onFocus: () => () => {} },
    point: { openTask: async () => true, showCard: async () => true, peekTask: () => {} },
    cards: {
      emit: async (card: PanelCardEmit) => {
        emitted.push(card);
        return card.id ?? "";
      },
    },
    view,
  } as unknown as PanelProps;
  flushSync(() => root.render(<BatchesPanel {...props} />));
  await nextFrames();
  // The card draws in a frame of its own, sized to its page, never beside the panel.
  const close = () => {
    roots.splice(
      roots.findIndex((each) => each.root === root),
      1,
    );
    root.unmount();
    host.remove();
  };
  return { host, emitted, close };
}

/** Mounts the details card as the host puts it up: its data, revision and kept place. */
async function mountCard(data: StoreValue | undefined, revision: number, kept: StoreValue) {
  // A card's visible area on a 1280 × 800 window ends about 400 px below its top.
  const { host, root } = place(760, 400);
  const keeps: StoreValue[] = [];
  const card = {
    id: "details",
    data: data ?? null,
    revision,
    kept,
    keep: async (value: StoreValue) => {
      keeps.push(value);
    },
  };
  const props = {
    id: "batches",
    reads: readsOf(project()),
    point: {
      openTask: async () => true,
      showCard: async () => true,
      openSettings: async () => true,
    },
    view,
    card,
  } as unknown as PanelProps;
  flushSync(() => root.render(<BatchesDetails {...props} />));
  // The read answers after the card mounts, and React draws that answer in a
  // task of its own that frames do not order: on a loaded machine two frames
  // can pass before the batches are drawn, so this waits for the draw itself.
  await expect
    .poll(() => host.querySelector(`section[aria-label="${CSS.escape(project().name)}"]`))
    .not.toBeNull();
  return { host, keeps };
}

const inView = (host: HTMLElement, element: Element | null) => {
  if (!element) return false;
  const box = element.getBoundingClientRect();
  const area = host.getBoundingClientRect();
  return box.top >= area.top - 1 && box.bottom <= area.bottom + 1;
};

// Intent: outside report #819 - the finished batch chosen under Last day opens, not the running one.
test("Enter on a Last day row opens the details card on that batch, in view, marked and focused", async () => {
  const { host: panel, emitted, close } = await mountPanel();
  const lastDay = [...panel.querySelectorAll("button")].find((each) =>
    each.textContent?.includes("Last day"),
  );
  if (!lastDay) throw new Error("the panel draws no Last day toggle");
  await userEvent.click(lastDay);
  const row = panel.querySelector<HTMLElement>('[data-batches-finished="16"] button');
  if (!row) throw new Error("Last day draws no row for batch #16");
  row.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => emitted.length).toBe(1);
  expect(emitted[0]).toMatchObject({
    id: "details",
    view: "details",
    data: { repoId: REPO, batch: 16 },
  });

  close();
  const { host, keeps } = await mountCard(emitted[0]?.data, 1, null);
  const chosen = host.querySelector(`[data-batches-finished-row="16"]`);
  await expect.poll(() => document.activeElement === chosen).toBe(true);
  expect(chosen?.getAttribute("aria-current")).toBe("true");
  expect(host.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
  expect(inView(host, chosen)).toBe(true);
  expect(keeps).toEqual([{ answered: 1, marked: `done:${REPO}:16` }]);
});

// Intent: outside report #819 - the running batch's row still opens the card on the running batch.
test("a press on the open batch's row opens the card on it with its first change focused", async () => {
  const { host: panel, emitted, close } = await mountPanel();
  const row = panel.querySelector<HTMLElement>(`[data-batches-stop="open:${REPO}"] button`);
  if (!row) throw new Error("the panel draws no open batch row");
  await userEvent.click(row);
  await expect.poll(() => emitted.length).toBe(1);
  expect(emitted[0]?.data).toEqual({ repoId: REPO, batch: "open" });

  close();
  const { host } = await mountCard(emitted[0]?.data, 1, null);
  const open = host.querySelector("[data-batches-details-open]");
  // The card marks the batch in a render and moves focus in an effect after it,
  // so the mark can show before the focus lands.
  await expect
    .poll(() => document.activeElement?.getAttribute("data-batches-stop"))
    .toBe("member:t-m0");
  expect(open?.getAttribute("aria-current")).toBe("true");
  expect(host.querySelector('[data-batches-finished-row="31"]')?.getAttribute("aria-current")).toBe(
    null,
  );
});

// Intent: the panel card contract (`PanelCard.revision`): a page born again does not act twice;
// and every feature works from the keyboard (docs/keyboard.md): F6 into the card reaches the batch.
test("a card page born again keeps its mark without moving focus, and F6 lands on the batch", async () => {
  const { host, keeps } = await mountCard({ repoId: REPO, batch: 16 }, 1, {
    answered: 1,
    marked: `done:${REPO}:16`,
  });
  const chosen = host.querySelector(`[data-batches-finished-row="16"]`);
  await expect.poll(() => chosen?.getAttribute("aria-current")).toBe("true");
  await nextFrames();
  expect(document.activeElement).toBe(document.body);
  expect(keeps).toEqual([]);

  // F6 gives the card's page the keyboard with nothing focused in it: the marked batch takes it.
  window.dispatchEvent(new FocusEvent("focus"));
  expect(document.activeElement).toBe(chosen);
});
