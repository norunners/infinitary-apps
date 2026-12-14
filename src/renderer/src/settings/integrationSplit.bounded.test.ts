import type { IntegrationView } from "@shared/integrations";
import { describe, expect, it } from "vitest";
import { splitIntegrations } from "./integrationSplit";

/**
 * The rule (the approved Settings -> Integrations redesign: "each sign-in
 * draws once"; docs/integrations.md, "Settings -> Integrations"): every
 * connection Settings lists draws in exactly one place - a code host's
 * sign-in (GitHub, or a server sign-in that names its host) in the first
 * mate's computer's group, any other connection in Connections, and the
 * first inbox in its own box - and each place keeps the list's order.
 *
 * A bounded check: every list of up to four rows over the shapes below,
 * repeats included. The expected place is worked out from each shape's
 * written kind and host, never from the split itself.
 */

type Row = Pick<IntegrationView, "id" | "kind" | "host">;
type Place = "codeHost" | "connection" | "inbox" | "none";

/** One row of each shape Settings lists, with where it belongs, written out. */
const SHAPES: readonly { row: Omit<Row, "id">; place: Place }[] = [
  { row: { kind: "github" }, place: "codeHost" },
  { row: { kind: "github-enterprise", host: "ghe.example.com" }, place: "codeHost" },
  { row: { kind: "gitlab", host: "gitlab.com" }, place: "codeHost" },
  { row: { kind: "bitbucket", host: "bitbucket.org" }, place: "codeHost" },
  { row: { kind: "google" }, place: "connection" },
  { row: { kind: "stand-in" }, place: "connection" },
  { row: { kind: "mcp" }, place: "connection" },
  { row: { kind: "inbox" }, place: "inbox" },
];

const MAX_ROWS = 4;

function* lists(length: number): Generator<number[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of lists(length - 1))
    for (let shape = 0; shape < SHAPES.length; shape += 1) yield [...rest, shape];
}

describe("where each connection draws in Settings -> Integrations", () => {
  it("draws every listed connection in exactly one place, in the list's order", () => {
    let checked = 0;
    for (let length = 0; length <= MAX_ROWS; length += 1) {
      for (const picks of lists(length)) {
        const rows: Row[] = picks.map((shape, at) => ({
          id: `row-${at}`,
          ...(SHAPES[shape]?.row as Omit<Row, "id">),
        }));
        const firstInbox = picks.findIndex((shape) => SHAPES[shape]?.place === "inbox");
        // A second inbox has no place: Settings keeps one inbox box.
        const expected: Place[] = picks.map((shape, at) => {
          const place = SHAPES[shape]?.place ?? "none";
          return place === "inbox" && at !== firstInbox ? "none" : place;
        });
        const split = splitIntegrations(rows);
        const drawn = [
          ...split.codeHosts.map((row) => ({ id: row.id, place: "codeHost" as const })),
          ...split.connections.map((row) => ({ id: row.id, place: "connection" as const })),
          ...(split.inbox ? [{ id: split.inbox.id, place: "inbox" as const }] : []),
        ];
        const want = rows
          .map((row, at) => ({ id: row.id, place: expected[at] }))
          .filter((entry) => entry.place !== "none");
        expect(new Set(drawn.map((entry) => entry.id)).size, picks.join(",")).toBe(drawn.length);
        expect(
          [...drawn].sort((a, b) => a.id.localeCompare(b.id)),
          picks.join(","),
        ).toEqual([...want].sort((a, b) => a.id.localeCompare(b.id)));
        expect(split.codeHosts.map((row) => row.id)).toEqual(
          want.filter((entry) => entry.place === "codeHost").map((entry) => entry.id),
        );
        expect(split.connections.map((row) => row.id)).toEqual(
          want.filter((entry) => entry.place === "connection").map((entry) => entry.id),
        );
        checked += 1;
      }
    }
    // 1 + 8 + 64 + 512 + 4096 lists.
    expect(checked).toBe(4681);
  });
});
