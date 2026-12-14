import type { Card, CardProject } from "@shared/cards";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardList, listKeyWidth } from "../app/stage/CardList";
import { CardProjectParts } from "./TaskKey";

/**
 * #311, part first-mate-card-project of the approved plan: a first mate
 * card's head names each project before "first mate" - one, `INF · first
 * mate`; two, `INF · DOP · first mate`; three or more, the first two then
 * `+1` - and the Cards list's first mate rows read the same.
 */
const APP: CardProject = { projectId: "proj-desktop", key: "APP", taskId: "release" };
const WEB: CardProject = { projectId: "proj-website", key: "WEB", taskId: "copy" };
const DOC: CardProject = { projectId: "proj-docs", key: "DOC", taskId: "freeze" };
const PAD: CardProject = { projectId: "proj-pad", key: "PAD", taskId: "pad" };

const head = (projects: CardProject[]) =>
  renderToStaticMarkup(<CardProjectParts projects={projects} cardId="fm-1" />);

/** The words markup reads as, its tags left out and its entities read. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");

/** Each project part's key, the words it is named by, and whether it is a Tab stop. */
const parts = (html: string) =>
  [...html.matchAll(/<a [^>]*data-project-key-part="([^"]+)"[^>]*>/g)].map((match) => [
    match[1],
    /aria-label="([^"]*)"/.exec(match[0])?.[1],
    /tabindex="([^"]*)"/i.exec(match[0])?.[1],
  ]);

const more = (html: string) => /<span [^>]*data-card-projects-more=""[^>]*>([^<]*)</.exec(html);

describe("a first mate card's project parts", () => {
  it("draws one project as one link", () => {
    const at = head([APP]);
    expect(parts(at)).toEqual([["APP", "Project APP", "0"]]);
    expect(words(at)).toBe("APP");
  });

  it("draws two projects as two links with a dot between", () => {
    const at = head([APP, WEB]);
    expect(parts(at)).toEqual([
      ["APP", "Project APP", "0"],
      ["WEB", "Project WEB", "0"],
    ]);
    expect(words(at)).toBe("APP·WEB");
  });

  it("draws the first two of three or more, then how many more", () => {
    const three = head([APP, WEB, DOC]);
    expect(parts(three).map(([key]) => key)).toEqual(["APP", "WEB"]);
    expect(more(three)?.[1]).toBe("+1");
    expect(more(three)?.[0]).toContain('aria-label="1 more project"');
    expect(more(head([APP, WEB, DOC, PAD]))?.[1]).toBe("+2");
  });
});

describe("a first mate card's row in the Cards list", () => {
  const card = (id: string, projects?: CardProject[]): Card => ({
    id,
    title: `Answer ${id}`,
    body: "<p>An answer.</p>",
    author: "firstmate",
    meta: "firstmate",
    priority: 20,
    status: "ready",
    actions: [],
    createdAt: Date.UTC(2026, 11, 5, 12, 0),
    ...(projects ? { projects } : {}),
  });

  it("reads its projects before First mate, as its head does", () => {
    const html = renderToStaticMarkup(
      <CardList
        entries={[card("fm-two", [APP, WEB]), card("fm-three", [APP, WEB, DOC]), card("fm-none")]}
        aside={[]}
        lit={0}
        unreadIds={[]}
        workingIds={[]}
        width={800}
        resting
        onLight={() => {}}
        onOpen={() => {}}
        onPutAside={() => {}}
        onPutAllAside={() => {}}
        onDone={() => {}}
        onBringBack={() => {}}
      />,
    );
    // Each row's key cell, up to the title's cell after it.
    const key = (id: string) => {
      const row = html.slice(html.indexOf(`data-list-row-id="${id}"`));
      const cell = row.slice(row.indexOf("data-list-row-key"));
      return words(cell.slice(cell.indexOf(">") + 1, cell.indexOf("data-list-row-title")))
        .replace(/<span[\s\S]*$/, "")
        .trim();
    };
    expect(key("fm-two")).toBe("APP · WEB · First mate");
    expect(key("fm-three")).toBe("APP · WEB · +1 · First mate");
    expect(key("fm-none")).toBe("First mate");
  });

  it("widens the key column so the longest first mate row keeps First mate whole", () => {
    // "APP · WEB · +1 · First mate" is 27 characters of mono.
    expect(listKeyWidth([{ projects: [APP, WEB, DOC] }, { projects: [APP] }, {}])).toBe(
      "max(72px, 27ch)",
    );
    expect(listKeyWidth([{}])).toBe("72px");
  });
});
