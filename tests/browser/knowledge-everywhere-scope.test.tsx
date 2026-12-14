import type { PanelKnowledgeDirectionRow, PanelProps } from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import KnowledgeBrowser from "../../src/panels/knowledge/cards/browser";
import KnowledgePanel from "../../src/panels/knowledge/panel";

// The panels' builds read their stylesheets as text (src/panels/stylesheet.d.ts).
vi.mock("../../src/panels/knowledge/panel.css", () => ({ default: "" }));
vi.mock("../../src/panels/knowledge/browser.css", () => ({ default: "" }));

/**
 * #395's approved plan, part B: a direction scope every crewmate in every
 * project reads, named Everywhere. In the Knowledge panel an Everywhere
 * direction carries no tag, since everyone reads it, while First mate only
 * and project directions keep theirs; the Knowledge card's Project filter
 * lists Everywhere, First mate only, then the projects, and names both
 * reserved scopes in the window's language.
 *
 * Layer: the panel and the card component in a page, with their reads as
 * the core answers them.
 */

const ROWS: PanelKnowledgeDirectionRow[] = [
  {
    id: "secrets-storage",
    kind: "direction",
    text: "Keep new secrets in Infinitary's Secrets.",
    scope: "everywhere",
    // What the core names the scope for the first mate and crew, in English.
    scopeName: "Everywhere",
    origin: "captain-turn",
    authority: "instruction",
    revision: 1,
    updatedAt: Date.parse("2026-12-01T11:00:00Z"),
  },
  {
    id: "harbor-release",
    kind: "direction",
    text: "Do not publish a Harbor release until I approve its release card.",
    scope: "3f9a0c12",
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
    scopeName: "First mate only",
    origin: "captain-turn",
    authority: "instruction",
    revision: 1,
    updatedAt: Date.parse("2026-12-01T09:00:00Z"),
  },
];

/** The collections the core lists: the captain's first, then each project by name. */
const COLLECTIONS = [
  { scope: "captain", name: "", private: true, concepts: 0, findings: 0, directions: 1 },
  { scope: "b84e77d0", name: "dock", private: false, concepts: 0, findings: 0, directions: 0 },
  { scope: "3f9a0c12", name: "harbor", private: false, concepts: 0, findings: 0, directions: 1 },
];

let mounted: { host: HTMLElement; root: Root } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted = null;
  document.documentElement.lang = "en";
});

function reads() {
  return {
    subscribe: (name: string, ...rest: unknown[]) => {
      const listener = rest.find((each) => typeof each === "function") as (v: unknown) => void;
      if (name === "knowledge.directions")
        queueMicrotask(() =>
          listener({ state: "ready", scope: "all", rows: ROWS, total: ROWS.length, page: 0 }),
        );
      if (name === "knowledge.collections")
        queueMicrotask(() => listener({ state: "ready", collections: COLLECTIONS }));
      return () => {};
    },
  };
}

function mount(lang: string, node: (props: PanelProps) => React.ReactNode): HTMLElement {
  document.documentElement.lang = lang;
  const host = document.createElement("div");
  host.style.width = "960px";
  host.style.height = "640px";
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, root };
  const props = {
    id: "knowledge",
    reads: reads(),
    rail: { collapsed: false, show: () => {}, summarize: () => {} },
    asks: { subscribe: () => () => {}, onFocus: () => () => {} },
    cards: { emit: async () => "" },
    card: { kept: { tab: "directions" }, keep: async () => {} },
    point: { draft: () => {} },
    view: {},
  } as unknown as PanelProps;
  flushSync(() => root.render(node(props)));
  return host;
}

const tagOf = (host: HTMLElement, id: string) =>
  host.querySelector(`[data-knowledge-direction="${id}"] .fm-knowledge-panel-tag`)?.textContent ??
  null;

test("an Everywhere direction carries no tag in the panel, while the others keep theirs", async () => {
  const host = mount("en", (props) => <KnowledgePanel {...props} />);
  await expect
    .poll(() => host.querySelector('[data-knowledge-direction="secrets-storage"]'))
    .not.toBeNull();
  expect(tagOf(host, "secrets-storage")).toBeNull();
  expect(tagOf(host, "plain-words")).toBe("First mate only");
  expect(tagOf(host, "harbor-release")).toBe("harbor");
  expect(
    host.querySelector('[data-knowledge-direction="secrets-storage"]')?.getAttribute("aria-label"),
  ).toBe("Keep new secrets in Infinitary's Secrets. · Open Knowledge");
});

test("the Project filter lists Everywhere, First mate only, then the projects, in the window's language", async () => {
  const options = async (lang: string) => {
    const host = mount(lang, (props) => <KnowledgeBrowser {...props} />);
    const select = () => host.querySelector<HTMLSelectElement>("[data-knowledge-scope-select]");
    await expect.poll(() => select()?.options.length ?? 0).toBe(5);
    const listed = [...(select()?.options ?? [])].map((option) => [option.value, option.text]);
    mounted?.root.unmount();
    mounted?.host.remove();
    mounted = null;
    return listed;
  };
  expect(await options("en")).toEqual([
    ["all", "All projects"],
    ["everywhere", "Everywhere"],
    ["captain", "First mate only"],
    ["b84e77d0", "dock"],
    ["3f9a0c12", "harbor"],
  ]);
  expect((await options("de")).slice(1, 3)).toEqual([
    ["everywhere", "Überall"],
    ["captain", "Nur erster Offizier"],
  ]);
});
