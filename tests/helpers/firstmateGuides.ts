import type { Runbooks } from "../../src/core/runbooks/runbooks";

/** The runbook ids the first mate's guide index names, in the order it names them. */
export function runbookGuideNames(books: Pick<Runbooks, "firstmate">): string[] {
  return [...books.firstmate().text.matchAll(/^- ([^ ]+) \(/gm)].map((match) => match[1] ?? "");
}

/**
 * Every runbook guide the first mate can read, joined in index order: what
 * its prompt carried whole before guides moved behind `firstmate.guide`
 * (INF-10098), read the way it reads them now, through the index.
 */
export function runbookGuidesRead(books: Pick<Runbooks, "firstmate" | "firstmateGuide">): string {
  return runbookGuideNames(books)
    .map((name) => books.firstmateGuide(name).text)
    .join("\n\n");
}
