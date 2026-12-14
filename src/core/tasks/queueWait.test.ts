import { taskStatusOf } from "@shared/taskPresentation";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { queueWaitOf } from "./queueWait";
import { TaskProtocol } from "./taskProtocol";
import { queryTasks } from "./taskQuery";
import { TaskService } from "./taskService";

/** Finding 4 of the nightly product audit: a task names its wait and when it began. */
function fixture() {
  const db = openInMemoryDatabase();
  let at = 1_800_000_000_000;
  const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => at });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
  });
  const create = (id: string, startPolicy: "on-request" | "when-ready" = "on-request") =>
    tasks.create({ id, title: id, prompt: "", repoId: null, startPolicy });
  const view = (id: string) => protocol.detail(id);
  const line = (id: string) => {
    const shown = view(id);
    const read = queryTasks(tasks, { key: id }, () => undefined).rows[0];
    expect(read?.waiting).toBe(shown.queueWait?.line);
    if (shown.queueWait) expect(taskStatusOf(shown).reason).toBe(shown.queueWait.line);
    return shown.queueWait;
  };
  return {
    db,
    protocol,
    tasks,
    create,
    view,
    line,
    now: () => at,
    tick: () => {
      at += 60_000;
    },
  };
}

describe("queued task wait facts (nightly audit finding 4)", () => {
  // INF-7341's plan, part 2, and its review: a wait on an answered plan's parts is dated from
  // the answer, or from the wait's own link when it came later ("relationships date their own waits").
  it("dates a wait on an answered plan's parts from the later of the answer and its own link", () => {
    const f = fixture();
    try {
      const plan = f.tasks.create({
        id: "plan",
        title: "Plan the sign-in",
        prompt: "",
        repoId: null,
        startPolicy: "on-request",
        shape: { kind: "research", deliverable: "answer" },
      });
      f.tasks.delivery.declareRequiredActions(plan.id, {
        cardId: "card-plan",
        offerId: "offer-plan",
        actions: [],
        chain: {
          parts: [{ id: "guard", title: "Add the guard", goal: "Guard the sign-in.", needs: [] }],
          stepNeeds: {},
        },
      });
      const early = f.create("early", "when-ready");
      f.tasks.graph.link(plan.id, early.id, "blocks", "firstmate");
      f.tick();
      f.tasks.close(plan.id, { status: "done", reason: "answered", actor: "host" });
      const answeredAt = f.now();
      f.tick();
      const late = f.create("late", "when-ready");
      f.tick();
      f.tasks.graph.link(plan.id, late.id, "blocks", "firstmate");
      const linkedAt = f.now();

      expect(f.line(early.id)).toMatchObject({
        line: expect.stringMatching(/^Waiting for the plan's parts to be filed · since /),
        since: answeredAt,
      });
      expect(f.line(late.id)?.since).toBe(linkedAt);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  // INF-2255: the captain's queueWaitOf/viewOf board freeze. A task waiting
  // on many real prerequisites must not search all their edges for each date.
  it("reads prerequisite dates once while preserving the queue wait and its oldest holding edge", () => {
    const f = fixture();
    try {
      const build = f.create("build", "when-ready");
      for (let index = 0; index < 40; index++) {
        const part = f.create(`prerequisite-${index}`);
        f.tick();
        f.tasks.graph.link(part.id, build.id, "blocks", "firstmate");
      }
      const blockers = f.tasks.graph.blockers(build.id);
      const links = f.tasks.graph.linksTo(build.id);
      let visits = 0;
      const tracked = links.map(
        (link) =>
          new Proxy(link, {
            get(target, key, receiver) {
              if (key === "type") visits += 1;
              return Reflect.get(target, key, receiver);
            },
          }),
      );
      const wait = queueWaitOf(build, blockers, tracked);
      expect(wait?.since).toBe(Math.min(...links.map((link) => link.createdAt)));
      for (const blocker of blockers) expect(wait?.line).toContain(blocker.key);
      expect(f.view(build.id).queueWait).toEqual(wait);
      console.info(
        JSON.stringify({
          intent: "INF-2255 queue wait dates",
          prerequisites: blockers.length,
          edgeVisits: visits,
        }),
      );
      expect(visits).toBe(links.length);
      const first = blockers[0]!;
      f.tasks.close(first.id, { status: "done", reason: "settled", actor: "host" });
      expect(f.view(build.id).queueWait?.since).toBe(
        Math.min(...links.filter((link) => link.fromId !== first.id).map((link) => link.createdAt)),
      );
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("shares the first mate’s go and original time across reads, edits and restart", () => {
    const f = fixture();
    try {
      f.create("plan");
      const original = f.line("plan");
      expect(original).toMatchObject({ since: f.now() });
      expect(original?.line).toContain("Waiting for the first mate’s go");
      f.tick();
      f.tasks.updateFields("plan", { title: "Refined project plan" }, "firstmate");
      expect(f.line("plan")).toEqual(original);
      const restarted = new TaskService({ db: f.db, repos: { get: () => undefined }, now: f.now });
      expect(queryTasks(restarted, { key: "plan" }, () => undefined).rows[0]?.waiting).toBe(
        original?.line,
      );
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("dates placement once per kind, not once per reading, and removes the line after starting", () => {
    const f = fixture();
    try {
      f.create("build", "when-ready");
      f.tick();
      const since = f.now();
      f.tasks.placement.setPlacementWait("build", {
        kind: "room",
        words: "Waiting for a computer with room",
      });
      expect(f.line("build")).toMatchObject({ since });
      f.tick();
      f.tasks.placement.setPlacementWait("build", {
        kind: "room",
        words: "Waiting for room on Studio",
      });
      expect(f.line("build")).toMatchObject({ since });
      expect(f.line("build")?.line).toContain("Studio");
      f.tasks.placement.setPlacementWait("build", {
        kind: "model",
        words: "Waiting for a computer with a model",
      });
      expect(f.line("build")).toMatchObject({ since: f.now() });
      f.tasks.starts.dispatch("build", {
        workspace: { repoDir: "", worktreeDir: "", branch: "" },
        accountId: null,
        assignee: "crewmate",
      });
      expect(f.view("build").queueWait).toBeUndefined();
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("names every prerequisite, dates the relationship, and does not call a dropped prerequisite ready", () => {
    const f = fixture();
    try {
      const plan = f.create("plan");
      const design = f.create("design");
      f.create("build", "when-ready");
      f.tick();
      const since = f.now();
      f.tasks.graph.link("plan", "build", "blocks", "firstmate");
      f.tick();
      f.tasks.graph.link("design", "build", "blocks", "firstmate");
      expect(f.line("build")).toMatchObject({ since });
      expect(f.line("build")?.line).toContain(plan.key);
      expect(f.line("build")?.line).toContain(design.key);
      f.tasks.close("plan", { status: "dropped", reason: "cancelled", actor: "host" });
      expect(f.line("build")?.line).toContain(`${plan.key} (dropped)`);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  // INF-8950 finding 7: a "tell me when" wait sat ten hours on two tasks
  // nobody had started, and its line wrote them like running work.
  it("marks a prerequisite nobody started, and drops the mark once it starts", () => {
    const f = fixture();
    try {
      const fix = f.create("fix");
      f.create("tell", "when-ready");
      f.tasks.graph.link("fix", "tell", "blocks", "firstmate");
      expect(f.line("tell")?.line).toMatch(
        new RegExp(`^Waiting for ${fix.key} \\(not started\\) · `),
      );
      expect(f.view("tell").waits?.map((wait) => wait.label)).toContain(`${fix.key} (not started)`);
      f.tasks.starts.dispatch("fix", {
        workspace: { repoDir: "", worktreeDir: "", branch: "" },
        accountId: null,
        assignee: "crewmate",
      });
      expect(f.line("tell")?.line).toMatch(new RegExp(`^Waiting for ${fix.key} · `));
      expect(f.view("tell").waits?.map((wait) => wait.label)).toContain(fix.key);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("dates only holding parts and dates the next wait when the final part finishes", () => {
    const f = fixture();
    try {
      const parent = f.create("parent");
      f.tick();
      f.tasks.create({
        id: "old-part",
        title: "Earlier part",
        prompt: "",
        repoId: parent.repoId,
        parentId: parent.id,
      });
      f.tasks.close("old-part", { status: "done", reason: "finished", actor: "host" });
      f.tick();
      f.tasks.create({
        id: "next-part",
        title: "Remaining part",
        prompt: "",
        repoId: parent.repoId,
        parentId: parent.id,
      });
      expect(f.line("parent")).toMatchObject({ since: f.now() });
      expect(f.line("parent")?.line).toContain("Waiting for its parts");
      f.tick();
      f.tasks.close("next-part", { status: "done", reason: "finished", actor: "host" });
      expect(f.line("parent")).toMatchObject({ since: f.now() });
      expect(f.line("parent")?.line).toContain("Waiting for the first mate’s go");
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("dates a new gate and its removal without resetting on unrelated changes", () => {
    const f = fixture();
    try {
      f.create("build", "when-ready");
      f.tick();
      const since = f.now();
      f.tasks.placement.setGate("build", { kind: "at-time", until: since + 60_000 });
      expect(f.line("build")).toMatchObject({ since });
      expect(f.line("build")?.line).toContain("Waiting for its start time");
      f.tick();
      f.tasks.updateFields("build", { priority: 0 }, "firstmate");
      expect(f.line("build")?.since).toBe(since);
      f.tasks.placement.setGate("build", {
        kind: "at-time",
        until: since + 60_000,
        reason: "Updated explanation",
      });
      expect(f.line("build")?.since).toBe(since);
      f.tasks.placement.setGate("build", null);
      expect(f.line("build")?.since).toBe(f.now());
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });
  it("dates a released prerequisite and a failed preparation rather than using the filing time", () => {
    const f = fixture();
    try {
      f.create("plan");
      f.create("build");
      f.tasks.graph.link("plan", "build", "blocks", "firstmate");
      f.tick();
      f.tasks.graph.unlink("plan", "build", "blocks", "firstmate");
      expect(f.line("build")?.since).toBe(f.now());
      f.tasks.starts.beginStartAttempt("build");
      expect(f.view("build").queueWait).toBeUndefined();
      expect(
        queryTasks(f.tasks, { key: "build" }, () => undefined).rows[0]?.waiting,
      ).toBeUndefined();
      f.tick();
      f.tasks.starts.returnStart("build", {
        kind: "failed",
        reason: "The project folder could not be prepared",
      });
      expect(f.view("build").queueWait?.since).toBe(f.now());
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });
  // Outside request #690, its approved plan's part backlog-filing-reason: a
  // follow-up a crewmate filed says, wherever its wait is read, whether the
  // first mate has looked at it, and once it has, that it waits for the
  // captain's Start with that verdict beside it.
  describe("a crew filing's wait (#690)", () => {
    const VERDICT =
      "Leave planned: it changes the settings page, so it waits for your call on the old layout.";
    const file = (f: ReturnType<typeof fixture>, id: string) => {
      f.create("origin", "when-ready");
      f.create(id);
      f.tasks.graph.link(id, "origin", "discovered-from", "crewmate");
    };
    const words = (id: string, f: ReturnType<typeof fixture>) => {
      const shown = f.view(id);
      return {
        line: shown.queueWait?.line.split(" · ")[0],
        said: shown.queueWait?.said,
        tile: shown.waits?.find((wait) => wait.kind === "backlog")?.label,
        filing: shown.crewFiling,
      };
    };

    it("reads unread until the first mate's verdict, then waits for the captain's Start", () => {
      const f = fixture();
      try {
        file(f, "filed");
        const unread = f.line("filed");
        expect(words("filed", f)).toEqual({
          line: "Your first mate has not looked at it yet",
          said: { m: "taskQueueWaitFilingUnread" },
          tile: "Your first mate has not looked at it yet",
          filing: { state: "unread" },
        });
        f.tick();
        f.tasks.updateFields("filed", { verdict: VERDICT }, "firstmate");
        expect(words("filed", f)).toEqual({
          line: "Waits for your Start",
          said: { m: "taskQueueWaitFilingYours" },
          tile: "Waits for your Start",
          filing: { state: "yours", verdict: VERDICT },
        });
        // The verdict moves the words, never the time the wait began.
        expect(f.line("filed")?.since).toBe(unread?.since);
        f.tasks.updateFields("filed", { verdict: "" }, "firstmate");
        expect(words("filed", f).filing).toEqual({ state: "unread" });
      } finally {
        f.protocol.dispose();
        f.db.close();
      }
    });

    it("keeps the first mate's go for work the captain asked for, stopped or gave the first mate", () => {
      const f = fixture();
      try {
        f.create("asked");
        f.create("origin", "when-ready");
        f.create("by-first-mate");
        f.tasks.graph.link("by-first-mate", "origin", "discovered-from", "firstmate");
        f.create("stopped", "when-ready");
        f.tasks.graph.link("stopped", "origin", "discovered-from", "crewmate");
        f.tasks.updateFields("stopped", { startPolicy: "on-request" }, "captain");
        f.tasks.create({
          id: "assigned",
          title: "assigned",
          prompt: "",
          repoId: null,
          startPolicy: "on-request",
          shape: { kind: "implement", doer: "firstmate" },
        });
        f.tasks.graph.link("assigned", "origin", "discovered-from", "crewmate");
        for (const id of ["asked", "by-first-mate", "stopped", "assigned"]) {
          expect(f.view(id).crewFiling, id).toBeUndefined();
          expect(words(id, f).said, id).toBeUndefined();
        }
        expect(f.line("asked")?.line).toContain("Waiting for the first mate’s go");
        expect(f.line("stopped")?.line).toContain("Waiting for the first mate’s go");
      } finally {
        f.protocol.dispose();
        f.db.close();
      }
    });
  });
});
