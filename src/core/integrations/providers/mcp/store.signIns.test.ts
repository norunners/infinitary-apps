import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { type McpSavedSignIn, McpSignInStore } from "./store";

/**
 * #748, as INF-12076 reproduced it: a scope longer than 2,048 characters must
 * not make the sign-ins file unreadable, and one record that does not fit
 * costs only its server. The lengths and the damaged shapes are the cases
 * of those rules, not a sample.
 */

const CAP = 2048;
const LENGTHS = [...Array.from({ length: CAP + 2 }, (_, length) => length), 5807, 100_000];

function record(id: string, scope?: string): McpSavedSignIn {
  return {
    id,
    issuer: "http://127.0.0.1:9",
    token: "http://127.0.0.1:9/token",
    clientId: "client-1",
    clientAuth: "none",
    signedInAt: 1,
    ...(scope !== undefined ? { scope } : {}),
  };
}

function plant(root: string, body: string): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "mcp-sign-ins.json"), body, { mode: 0o600 });
}

function fileOf(root: string): { signIns: { id?: string; scope?: string }[] } {
  return JSON.parse(readFileSync(join(root, "mcp-sign-ins.json"), "utf8")) as {
    signIns: { id?: string; scope?: string }[];
  };
}

describe("mcp-sign-ins.json", () => {
  it("keeps every other sign-in for every scope length from 0 through 2049, and for 5807 and 100000", () => {
    const root = scratchDir("mcp-sign-in-scope-");
    for (const length of LENGTHS) {
      const scope = "s".repeat(length);
      plant(
        root,
        `${JSON.stringify({ signIns: [record("mcp-wide", scope), record("mcp-notes", "notes:read")] })}\n`,
      );
      const read = new McpSignInStore(root).read();
      expect(
        read?.map((entry) => entry.id),
        `planted length ${length}`,
      ).toEqual(["mcp-wide", "mcp-notes"]);
      expect(read?.find((entry) => entry.id === "mcp-notes")?.scope, `planted ${length}`).toBe(
        "notes:read",
      );
      const wide = read?.find((entry) => entry.id === "mcp-wide");
      if (length <= CAP) expect(wide?.scope, `planted ${length}`).toBe(scope);
      else expect(wide?.scope, `planted ${length}`).toBeUndefined();

      const store = new McpSignInStore(root);
      store.write([record("mcp-wide", scope), record("mcp-notes", "notes:read")]);
      const saved = fileOf(root);
      expect(
        saved.signIns.map((entry) => entry.id),
        `written length ${length}`,
      ).toEqual(["mcp-wide", "mcp-notes"]);
      if (length <= CAP) expect(saved.signIns[0]?.scope, `written ${length}`).toBe(scope);
      else expect(saved.signIns[0]?.scope, `written ${length}`).toBeUndefined();
      expect(
        new McpSignInStore(root).read()?.map((entry) => entry.id),
        `reread ${length}`,
      ).toEqual(["mcp-wide", "mcp-notes"]);
    }
  });

  it("drops only the record that does not fit, in every position of a list of up to 4", () => {
    const root = scratchDir("mcp-sign-in-record-");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const damages = [
      (id: string) => ({ ...record(id), token: 1 }),
      (id: string) => ({ ...record(id), id: "" }),
      () => "not a record",
    ];
    try {
      for (const size of [1, 2, 3, 4]) {
        for (let at = 0; at < size; at += 1) {
          for (const damage of damages) {
            const ids = Array.from({ length: size }, (_, index) => `mcp-${index}`);
            const signIns = ids.map((id, index) =>
              index === at ? damage(id) : record(id, "notes"),
            );
            plant(root, `${JSON.stringify({ signIns })}\n`);
            const read = new McpSignInStore(root).read();
            const kept = ids.filter((_, index) => index !== at);
            expect(
              read?.map((entry) => entry.id),
              `${size} at ${at}`,
            ).toEqual(kept);
          }
        }
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("leaves a record with a key this build does not know, and does not read a file of only those as empty", () => {
    const root = scratchDir("mcp-sign-in-unknown-");
    const unknown = { ...record("mcp-wide", "notes:read"), later: true };
    plant(root, `${JSON.stringify({ signIns: [record("mcp-notes", "notes:read"), unknown] })}\n`);
    const store = new McpSignInStore(root);
    expect(store.read()?.map((entry) => entry.id)).toEqual(["mcp-notes"]);
    store.write([record("mcp-notes", "notes:read")]);
    expect(fileOf(root).signIns).toEqual([
      expect.objectContaining({ id: "mcp-notes", scope: "notes:read" }),
      unknown,
    ]);

    const only = `${JSON.stringify({ signIns: [unknown] })}\n`;
    plant(root, only);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(new McpSignInStore(root).read()).toBeUndefined();
    } finally {
      warn.mockRestore();
    }
    expect(readFileSync(join(root, "mcp-sign-ins.json"), "utf8")).toBe(only);
  });

  it("reads none of a file that is not a list of sign-ins", () => {
    const root = scratchDir("mcp-sign-in-unreadable-");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bodies = ["not json", "[]", '{"signIns":"no"}\n', '{"signIns":[],"extra":1}\n'];
    try {
      for (const body of bodies) {
        plant(root, body);
        expect(new McpSignInStore(root).read(), body).toBeUndefined();
        expect(readFileSync(join(root, "mcp-sign-ins.json"), "utf8"), body).toBe(body);
      }
    } finally {
      warn.mockRestore();
    }
  });
});
