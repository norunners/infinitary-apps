import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { githubIntegration, IntegrationSettingsStore, IntegrationsService } from ".";
import type { IntegrationActionSpec } from "./binding";
import { IntegrationYeses } from "./yeses";

/**
 * Always allow here (INF-7339 piece 2, the captain's pick "The same place
 * only; the whole action stays a Settings choice"): a lasting yes for one
 * connection, action and place, which any task, the first mate and a panel
 * then run inside without a card.
 */
function fixture() {
  const dir = scratchDir("infinitary-place-allow-");
  const store = new IntegrationSettingsStore(dir);
  const signIns = new Map([["github.com", { state: "ok" as const, login: "octo" }]]);
  const writes: string[] = [];
  const binding = githubIntegration({
    signIns: {
      stateOf: (host) => signIns.get(host)?.state,
      loginOf: (host) => signIns.get(host)?.login ?? null,
      checkNow: async () => {},
      signOut: (host) => {
        signIns.delete(host);
      },
    },
    gateway: {
      read: async (taskId, input) => {
        writes.push(`${taskId} ${input.method ?? "GET"} ${input.path}`);
        return "[]";
      },
      readAsSeat: async (input) => {
        writes.push(`seat ${input.method ?? "GET"} ${input.path}`);
        return "[]";
      },
      write: async (taskId, input) => {
        writes.push(`${taskId} ${input.method} ${input.path}`);
        return '{"number":7}';
      },
      writeAsSeat: async (input) => {
        writes.push(`seat ${input.method} ${input.path}`);
        return '{"number":8}';
      },
      readAsPanel: async (panel, input) => {
        writes.push(`${panel} ${input.method ?? "GET"} ${input.path}`);
        return "[]";
      },
      writeAsPanel: async (panel, input) => {
        writes.push(`${panel} ${input.method} ${input.path}`);
        return '{"number":9}';
      },
    },
  });
  const kept = new Map<string, IntegrationAsk>();
  const allowances = new Map<string, IntegrationAllowance[]>();
  const service = new IntegrationsService({
    bindings: [binding],
    store,
    asks: {
      keep: (_taskId, ask) => {
        kept.set(ask.id, ask);
      },
      keepForFirstmate: (ask) => {
        kept.set(ask.id, ask);
        return `integration-ask-${ask.id}`;
      },
      keepForPanel: (ask) => {
        kept.set(ask.id, ask);
        return { card: `integration-ask-${ask.id}` };
      },
      present: () => {},
      take: (_taskId, id) => {
        const ask = kept.get(id);
        if (!ask || ask.sentAt !== undefined) return { refused: "already taken or absent" };
        ask.sentAt = Date.now();
        return { ask };
      },
      record: () => {},
      allow: (taskId, allowance) => {
        allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
      },
      allowances: (taskId) => allowances.get(taskId) ?? [],
    },
    openAllowances: () =>
      [...allowances].map(([task, held]) => ({
        task,
        key: `INF-${task.slice(-1)}`,
        title: "Publish the meter readings",
        allowances: held,
      })),
  });
  const reason = "Publish the meter readings the task asks for.";
  const write = (taskId: string, method: string, path: string) =>
    service
      .forTask(taskId)
      .call("GitHub", "write", { method, path, body: "{}" }, undefined, reason);
  const firstmate = (method: string, path: string) =>
    service.call({ kind: "firstmate" }, "GitHub", "write", { method, path, body: "{}" }, reason);
  const panel = service.forPanel({
    key: "workspace:meter-board",
    title: "Meter board",
    uses: [{ integration: "GitHub", actions: ["read", "write"], why: "Files the readings." }],
  });
  const latest = () => {
    const ask = [...kept.values()].at(-1);
    if (!ask) throw new Error("no ask was kept");
    return ask;
  };
  return {
    dir,
    store,
    service,
    signIns,
    writes,
    kept,
    allowances,
    write,
    firstmate,
    panel,
    latest,
  };
}

const PLACE = "changes /repos/octo/meterlab";

describe("Always allow here (INF-7339 piece 2)", () => {
  it("runs later adds and changes in the same project from any task, the first mate and a panel", async () => {
    const f = fixture();
    expect((await f.write("task-1", "PUT", "/repos/octo/meterlab/contents/a.csv")).refused).toBe(
      "refused",
    );
    const ask = f.latest();
    expect(ask).toMatchObject({ always: "place", scope: { key: PLACE } });
    const sent = await f.service.sendAsk("task-1", ask.id, "always");
    expect(sent.outcome).toEqual({ kind: "ran" });
    const asksBefore = f.kept.size;
    expect(await f.write("task-2", "POST", "/repos/octo/meterlab/pulls")).not.toHaveProperty(
      "refused",
    );
    expect(await f.firstmate("PATCH", "/repos/octo/meterlab/issues/1")).not.toHaveProperty(
      "refused",
    );
    expect(
      await f.panel.call("GitHub", "write", {
        method: "POST",
        path: "/repos/octo/meterlab/issues",
        body: "{}",
      }),
    ).not.toHaveProperty("refused");
    expect(f.kept.size).toBe(asksBefore);
    expect(f.writes).toEqual([
      "task-1 PUT /repos/octo/meterlab/contents/a.csv",
      "task-2 POST /repos/octo/meterlab/pulls",
      "seat PATCH /repos/octo/meterlab/issues/1",
      "workspace:meter-board POST /repos/octo/meterlab/issues",
    ]);
    // The whole action stays a Settings choice: its rule still asks.
    expect(f.service.view().integrations[0]?.actions.map((a) => a.rule)).toEqual(["ask", "ask"]);
    expect(f.service.places().places).toEqual([
      {
        integration: "github",
        action: "write",
        scope: PLACE,
        words: "adds and changes in octo/meterlab",
        forge: {
          size: "changes",
          project: "octo/meterlab",
          path: "contents/a.csv",
          removes: false,
        },
        at: expect.any(Number),
      },
    ]);
  });

  it("asks for another project, a removal, the project itself and a path outside a project", async () => {
    const f = fixture();
    await f.write("task-1", "PUT", "/repos/octo/meterlab/contents/a.csv");
    await f.service.sendAsk("task-1", f.latest().id, "always");
    for (const [method, path] of [
      ["PUT", "/repos/octo/meter/contents/a.csv"],
      ["DELETE", "/repos/octo/meterlab/contents/a.csv"],
      ["PATCH", "/repos/octo/meterlab"],
      ["POST", "/repos/octo/meterlab/../../meter/pulls"],
      ["POST", "/user/repos"],
    ] as const)
      expect((await f.write("task-2", method, path)).refused).toBe("refused");
    expect(f.writes).toEqual(["task-1 PUT /repos/octo/meterlab/contents/a.csv"]);
  });

  it("offers no lasting yes on a removal, the project itself or a removal outside one, and refuses a choice of always there", async () => {
    const f = fixture();
    for (const [method, path] of [
      ["DELETE", "/repos/octo/meterlab/contents/a.csv"],
      ["PATCH", "/repos/octo/meterlab"],
      ["DELETE", "/user/keys/42"],
    ] as const) {
      await f.write("task-1", method, path);
      const ask = f.latest();
      expect(ask.always).toBe("none");
      const sent = await f.service.sendAsk("task-1", ask.id, "always");
      expect(sent.outcome).toEqual({
        kind: "refused",
        why: "The captain's card offered no lasting yes for this call. Nothing ran.",
      });
    }
    expect(f.writes).toEqual([]);
    expect(f.service.places().places).toEqual([]);
    expect(f.service.view().integrations[0]?.actions.map((a) => a.rule)).toEqual(["ask", "ask"]);
  });

  // The captain's answer to INF-7455's F1, "Let Always allow here cover that
  // exact account request": outside a project the place is the request itself.
  it("keeps a request outside a project as that exact method and path", async () => {
    const f = fixture();
    await f.write("task-1", "POST", "/user/repos");
    const ask = f.latest();
    expect(ask).toMatchObject({ always: "place", scope: { key: "POST /user/repos" } });
    await f.service.sendAsk("task-1", ask.id, "always");
    expect(await f.write("task-2", "POST", "/user/repos")).not.toHaveProperty("refused");
    for (const [method, path] of [
      ["POST", "/user/keys"],
      ["PATCH", "/user/repos"],
      ["POST", "/user/repos/extra"],
    ] as const)
      expect((await f.write("task-2", method, path)).refused).toBe("refused");
    expect(f.writes).toEqual(["task-1 POST /user/repos", "task-2 POST /user/repos"]);
    expect(f.service.places().places.map((place) => place.scope)).toEqual(["POST /user/repos"]);
  });

  it("offers the first mate's and a panel's change the same place, and keeps it from their answer", async () => {
    const f = fixture();
    await f.firstmate("PUT", "/repos/octo/meterlab/contents/a.csv");
    expect(f.latest()).toMatchObject({ by: "firstmate", always: "place", scope: { key: PLACE } });
    await f.panel.call("GitHub", "write", {
      method: "DELETE",
      path: "/repos/octo/meterlab/contents/a.csv",
      body: "{}",
    });
    expect(f.latest()).toMatchObject({ by: "panel", always: "none" });
    const firstmateAsk = [...f.kept.values()].find((ask) => ask.by === "firstmate");
    if (!firstmateAsk) throw new Error("the first mate's call kept no ask");
    await f.service.sendAsk("firstmate", firstmateAsk.id, "always");
    expect(
      await f.write("task-9", "PUT", "/repos/octo/meterlab/contents/b.csv"),
    ).not.toHaveProperty("refused");
  });

  it("keeps a read's Always allow for the whole action", async () => {
    const f = fixture();
    const read = (path: string) =>
      f.service.forTask("task-1").call("GitHub", "read", { path }, undefined, "Read the readings.");
    expect((await read("/repos/octo/meterlab/contents")).refused).toBe("refused");
    const ask = f.latest();
    expect(ask).not.toHaveProperty("always");
    await f.service.sendAsk("task-1", ask.id, "always");
    expect(f.service.view().integrations[0]?.actions.map((a) => a.rule)).toEqual(["allow", "ask"]);
    expect(await read("/repos/octo/meter/contents")).not.toHaveProperty("refused");
    expect(f.service.places().places).toEqual([]);
  });

  it("ends on Remove, Off, a rule change, a new account and a changed action description", async () => {
    const f = fixture();
    const later = () => f.write("task-2", "POST", "/repos/octo/meterlab/issues");
    const ends = async (change: () => void) => {
      await f.write("task-1", "PUT", "/repos/octo/meterlab/contents/a.csv");
      await f.service.sendAsk("task-1", f.latest().id, "always");
      expect((await later()).refused).toBeUndefined();
      change();
      expect((await later()).refused).toBe("refused");
      expect(f.service.places().places).toEqual([]);
    };
    await ends(() => {
      expect(f.service.forgetPlace("github", "write", PLACE).places).toEqual([]);
    });
    await ends(() => {
      f.service.configure("github", { actions: { write: false } });
      f.service.configure("github", { actions: { write: true } });
    });
    await ends(() => {
      f.service.setRule("github", "write", true);
      f.service.setRule("github", "write", false);
    });
    await ends(() => {
      f.signIns.set("github.com", { state: "ok", login: "another-login" });
    });
    await ends(() => {
      const file = join(f.dir, "place-approvals.json");
      const saved = JSON.parse(readFileSync(file, "utf8")) as Record<
        string,
        Record<string, { signature: string }[]>
      >;
      for (const actions of Object.values(saved))
        for (const grant of actions.write ?? [])
          grant.signature = '["an older description","changes"]';
      writeFileSync(file, JSON.stringify(saved));
    });
  });

  // INF-13018 Fix 3: a moved first mate's GitHub is signed out until the captain signs in
  // there again, and the panel's Always allow must not ask once more when it is back.
  it("stays while the connection is only signed out, and ends once it is removed", async () => {
    const f = fixture();
    const reason = "Read the readings.";
    const later = () => f.write("task-2", "POST", "/repos/octo/meterlab/issues");
    const read = () =>
      f.service
        .forTask("task-2")
        .call("GitHub", "read", { path: "/repos/octo/meterlab/contents" }, undefined, reason);
    await f.write("task-1", "PUT", "/repos/octo/meterlab/contents/a.csv");
    await f.service.sendAsk("task-1", f.latest().id, "always");
    await f.service.forTask("task-1").call("GitHub", "read", { path: "/x" }, undefined, reason);
    await f.service.sendAsk("task-1", f.latest().id, "always");

    f.signIns.delete("github.com");
    expect(f.service.view().integrations).toEqual([]);
    f.signIns.set("github.com", { state: "ok", login: "octo" });
    expect((await later()).refused).toBeUndefined();
    expect((await read()).refused).toBeUndefined();
    expect(f.service.places().places).toHaveLength(1);

    await f.service.remove("github");
    f.signIns.set("github.com", { state: "ok", login: "octo" });
    expect((await later()).refused).toBe("refused");
    expect((await read()).refused).toBe("refused");
  });

  // INF-13018 Fix 3, as one rule over every order: a yes outlives signing out and back in as the
  // same account, and ends for good once the connection is removed or answers for another account.
  it("holds the rule for every sequence of up to three sign-outs, sign-ins and removals", async () => {
    type Step = "out" | "same" | "other" | "remove";
    const steps: Step[] = ["out", "same", "other", "remove"];
    const sequences: Step[][] = [[]];
    for (let length = 1; length <= 3; length++)
      for (const prefix of sequences.filter((each) => each.length === length - 1))
        for (const step of steps) sequences.push([...prefix, step]);
    const reason = "Read the readings.";
    for (const sequence of sequences) {
      const f = fixture();
      await f.write("task-1", "PUT", "/repos/octo/meterlab/contents/a.csv");
      await f.service.sendAsk("task-1", f.latest().id, "always");
      await f.service.forTask("task-1").call("GitHub", "read", { path: "/x" }, undefined, reason);
      await f.service.sendAsk("task-1", f.latest().id, "always");
      let holds = true;
      for (const step of sequence) {
        const signedIn = f.signIns.has("github.com");
        if (step === "out") f.signIns.delete("github.com");
        if (step === "same") f.signIns.set("github.com", { state: "ok", login: "octo" });
        if (step === "other") {
          f.signIns.set("github.com", { state: "ok", login: "another-login" });
          holds = false;
        }
        // Settings removes only a connection it lists, which a signed-out GitHub is not.
        if (step === "remove" && signedIn) {
          await f.service.remove("github");
          holds = false;
        }
        f.service.view();
      }
      f.signIns.set("github.com", { state: "ok", login: "octo" });
      const place = await f.write("task-2", "POST", "/repos/octo/meterlab/issues");
      const read = await f.service
        .forTask("task-2")
        .call("GitHub", "read", { path: "/repos/octo/meterlab/contents" }, undefined, reason);
      const expected = holds ? undefined : "refused";
      expect([place.refused, read.refused], sequence.join(" ")).toEqual([expected, expected]);
    }
  });

  it("lists each open task's Allow for this task by task", async () => {
    const f = fixture();
    await f.write("task-1", "DELETE", "/repos/octo/meterlab/contents/a.csv");
    await f.service.sendAsk("task-1", f.latest().id, "task");
    expect(f.service.places().tasks).toEqual([
      {
        task: "task-1",
        key: "INF-1",
        title: "Publish the meter readings",
        yeses: [
          {
            integration: "github",
            action: "write",
            words: "removals in octo/meterlab",
            forge: {
              size: "removals",
              project: "octo/meterlab",
              path: "contents/a.csv",
              removes: true,
            },
          },
        ],
      },
    ]);
    f.service.setRule("github", "write", true);
    f.service.setRule("github", "write", false);
    expect(f.service.places().tasks).toEqual([]);
  });
});

// INF-7455 review: a place's words have no bound of their own (a Gmail place
// names every recipient), so one too long to read back must cost only itself.
describe("a saved place too long to read back", () => {
  it("loses only itself, and Always allow here keeps no such place", async () => {
    const f = fixture();
    await f.write("task-1", "PUT", "/repos/octo/meterlab/contents/a.csv");
    await f.service.sendAsk("task-1", f.latest().id, "always");
    const file = join(f.dir, "place-approvals.json");
    const saved = JSON.parse(readFileSync(file, "utf8")) as Record<
      string,
      Record<string, { words: string; scope: string }[]>
    >;
    for (const actions of Object.values(saved)) {
      const [kept] = actions.write ?? [];
      if (!kept) throw new Error("no place was kept");
      actions.write = [
        kept,
        { ...kept, scope: "changes /repos/octo/meterbox", words: "a".repeat(70_000) },
      ];
    }
    writeFileSync(file, JSON.stringify(saved));
    expect(await f.write("task-2", "POST", "/repos/octo/meterlab/issues")).not.toHaveProperty(
      "refused",
    );
    expect(f.service.places().places.map((place) => place.scope)).toEqual([PLACE]);

    // GitHub caps a path, so the keeper meets a too-long place only from an
    // action without such a cap, as a mail send naming every recipient.
    const [ref] = Object.keys(saved);
    if (!ref) throw new Error("no connection kept a place");
    const send: IntegrationActionSpec = {
      name: "send",
      label: "Send mail",
      effect: "changes",
      description: "Send one message.",
      input: z.object({ to: z.array(z.string()) }),
      scope: () => ({ key: "send", words: "send" }),
    };
    const recipients = Array.from({ length: 4_000 }, (_, n) => `reader${n}@example.com`).join(", ");
    const yeses = new IntegrationYeses(f.store, undefined, Date.now);
    expect(
      yeses.keepPlace(ref, send, { key: `send to ${recipients}`, words: `To ${recipients}` }, "c"),
    ).toBe(false);
    expect(f.service.places().places.map((place) => place.scope)).toEqual([PLACE]);
  });
});
