import { describe, expect, it } from "vitest";
import { ACTIONS } from "./actions";
import type { DeviceView } from "./devices";
import type { IntegrationsView } from "./integrations";
import type { TagCheckView } from "./tagCheck";

/** The Activity line a catalog act leaves: its trail's value worded by `done`, or none. */
function lineOf(
  name: "integration-check" | "device-ability" | "project-tag-check" | "allowance-reader-offer",
  args: unknown[],
  result: unknown,
  before: unknown,
): string | null {
  const said = ACTIONS[name].trailOf?.(args, result, before);
  return said ? ACTIONS[name].done(said) : null;
}

/** A local MCP server's row as Settings -> Integrations lists it. */
function notesView(health: "ok" | "unavailable"): IntegrationsView {
  return {
    integrations: [
      {
        id: "mcp-notes",
        kind: "mcp",
        name: "Kitchen notes",
        account: null,
        health,
        paused: false,
        actions: [],
      },
    ],
  } as unknown as IntegrationsView;
}

/** A Linux PC paired to this Mac, with both its switches. */
function linuxPc(work: boolean): DeviceView[] {
  return [
    {
      id: "dev-linux",
      kind: "linux",
      name: "Studio PC",
      abilities: { control: { on: true }, work: { on: work } },
    },
  ] as unknown as DeviceView[];
}

function tagCheck(running: boolean): TagCheckView {
  return {
    projectId: "p-site",
    auto: false,
    answerer: null,
    reaches: { open: 12, week: 15, all: 40 },
    ...(running ? { running: { reach: "open", total: 12, done: 0 } } : {}),
  };
}

// #1325 and the four leads INF-13119's sweep found: each of these lines once read keys the
// generic trail tail never gave it, so its Activity line said undefined or the wrong act.
describe("the Activity line a catalog act leaves", () => {
  it("names the integration a check changed, and writes none when the check changed nothing", () => {
    expect(
      lineOf("integration-check", ["mcp-notes"], notesView("unavailable"), notesView("ok")),
    ).toBe("Checked integration Kitchen notes");
    expect(lineOf("integration-check", ["mcp-notes"], notesView("ok"), notesView("ok"))).toBeNull();
  });

  it("says which switch the captain turned, and writes none for a refused or unchanged one", () => {
    expect(
      lineOf("device-ability", ["dev-linux", "work", false], { ok: true }, linuxPc(true)),
    ).toBe("turned off Can take work");
    expect(lineOf("device-ability", ["dev-linux", "work", true], { ok: true }, linuxPc(true))).toBe(
      null,
    );
    expect(
      lineOf(
        "device-ability",
        ["dev-linux", "work", false],
        { ok: false, refused: "last" },
        linuxPc(true),
      ),
    ).toBeNull();
    expect(
      ACTIONS["device-ability"].settlesAs?.({
        deviceId: "dev-linux",
        ability: "work",
        on: false,
        was: true,
      }),
    ).toEqual({ target: "dev-linux/work", from: true, to: false });
  });

  it("says a stop stopped a project's tag check, and writes none when nothing was running", () => {
    const stop = [{ op: "stop", projectId: "p-site" }];
    expect(lineOf("project-tag-check", stop, tagCheck(false), [tagCheck(true)])).toBe(
      "Stopped checking a project's tasks for tags",
    );
    expect(lineOf("project-tag-check", stop, tagCheck(false), [tagCheck(false)])).toBeNull();
    expect(
      lineOf(
        "project-tag-check",
        [{ op: "start", projectId: "p-site", reach: "open" }],
        tagCheck(true),
        [tagCheck(false)],
      ),
    ).toBe("Started checking a project's tasks for tags");
  });

  it("names the account and state of an allowance reader offer the first mate kept", () => {
    expect(lineOf("allowance-reader-offer", ["claude/work", "declined"], { ok: true }, {})).toBe(
      "kept the allowance reader offer for claude/work as declined",
    );
  });
});
