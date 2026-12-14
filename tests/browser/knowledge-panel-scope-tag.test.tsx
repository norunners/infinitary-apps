import type { PanelKnowledgeDirectionRow, PanelProps } from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import KnowledgePanel from "../../src/panels/knowledge/panel";
import panelCss from "../../src/panels/knowledge/panel.css?raw";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../src/panels/knowledge/panel.css", () => ({ default: "" }));

/**
 * The captain's rename of the captain scope: "i would consider renaming the
 * current \"everywhere\" to \"first mate only\" to clarify". In the rail's
 * Knowledge panel a First mate only direction carries a quiet tag naming its
 * scope, as a project direction carries its project's name, and the tag
 * speaks the window's language, never the core's English `scopeName`.
 *
 * Layer: the panel component in a page with its `knowledge.directions` read
 * as the core answers it; the docs site's Knowledge page shows the same rail.
 */

const ROWS: PanelKnowledgeDirectionRow[] = [
  {
    id: "harbor-release",
    kind: "direction",
    text: "Do not publish a Harbor release until I approve its release card.",
    scope: "repo-harbor",
    scopeName: "harbor",
    origin: "captain-turn",
    authority: "instruction",
    revision: 1,
    updatedAt: Date.parse("2026-12-01T10:00:00Z"),
  },
  {
    id: "plain-words",
    kind: "direction",
    text: "Write every card in plain words, with no technical terms.",
    scope: "captain",
    // What the core names the captain scope for the first mate, in English.
    scopeName: "First mate only",
    origin: "captain-turn",
    authority: "instruction",
    revision: 1,
    updatedAt: Date.parse("2026-12-01T09:00:00Z"),
  },
];

let mounted: { host: HTMLElement; style: HTMLStyleElement; root: Root } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
  document.documentElement.lang = "en";
});

function mount(lang: string): HTMLElement {
  document.documentElement.lang = lang;
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet()}\n${panelCss}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.width = "320px";
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, style, root };
  const props = {
    id: "knowledge",
    reads: {
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function") as (v: unknown) => void;
        if (name === "knowledge.directions")
          queueMicrotask(() =>
            listener({ state: "ready", scope: "all", rows: ROWS, total: 2, page: 0 }),
          );
        if (name === "knowledge.collections")
          queueMicrotask(() => listener({ state: "ready", collections: [] }));
        return () => {};
      },
    },
    rail: { collapsed: false, show: () => {}, summarize: () => {} },
    asks: { subscribe: () => () => {}, onFocus: () => () => {} },
    cards: { emit: async () => "" },
  } as unknown as PanelProps;
  flushSync(() => root.render(<KnowledgePanel {...props} />));
  return host;
}

function tagOf(host: HTMLElement, id: string): string | null | undefined {
  return host.querySelector(`[data-knowledge-direction="${id}"] .fm-knowledge-panel-tag`)
    ?.textContent;
}

test("a First mate only direction carries its tag, as a project direction carries its project", async () => {
  const host = mount("en");
  await expect.poll(() => tagOf(host, "plain-words")).toBe("First mate only");
  expect(tagOf(host, "harbor-release")).toBe("harbor");
  expect(
    host.querySelector('[data-knowledge-direction="plain-words"]')?.getAttribute("aria-label"),
  ).toBe(
    "Write every card in plain words, with no technical terms. · First mate only · Open Knowledge",
  );
});

test("the First mate only tag speaks the window's language, whole", async () => {
  // Spanish words the scope longest of the catalog's languages.
  const host = mount("es");
  await expect.poll(() => tagOf(host, "plain-words")).toBe("Solo el primer oficial");
  expect(tagOf(host, "harbor-release")).toBe("harbor");
  const tag = host.querySelector<HTMLElement>(
    '[data-knowledge-direction="plain-words"] .fm-knowledge-panel-tag',
  );
  expect(tag && tag.scrollWidth - tag.clientWidth).toBe(0);
});
