/**
 * A plan part that finds something out ships nothing (#401; INF-10746's
 * reproduction on stable 0.8.13: approving a plan for read-only answers
 * across three projects started tasks told to open pull requests). A part
 * declares its kind; every answer kind files with the read-only constraint
 * and starts as an answer whatever its project's delivery
 * (docs/task-graph.md, "An approved plan's chain").
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, type setup, tick } from "../../../tests/helpers/crewHarness";
import { GUARD, lines, plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { seedProject } from "../workspace/seedProject";

fakeCrewTimersEachTest();

type Harness = Awaited<ReturnType<typeof plannerWithPlanCard>>;

/** INF-10746's three checks, one in each of three services. */
const CHECKS = [
  { repo: "api", title: "Check API request validation" },
  { repo: "web", title: "Check web session expiry" },
  { repo: "worker", title: "Check worker retry limits" },
].map(({ repo, title }) => ({
  id: `check-${repo}`,
  title,
  goal: `${title}: find where the reported failure starts, without changing anything.`,
  repo,
  kind: "research",
  needs: [],
}));

/**
 * A project of the plan's computer with the delivery it ships by. Its row is
 * seeded rather than set up: setting one up runs git init and a first commit,
 * which took most of each home's time, and the bounded check below builds 42.
 */
function project(
  h: ReturnType<typeof setup>,
  name: string,
  delivery: "direct-pr" | "queue-pr" | "local-only",
) {
  const folder = join(h.paths.fleetDir, name);
  mkdirSync(join(folder, ".git"), { recursive: true });
  const repo = seedProject(h.db, { id: name, name, path: folder, setupKind: "init" });
  return h.repos.configure(repo.id, { origin: `https://github.com/o/${name}.git`, delivery });
}

/** The brief a filed part's crewmate was started with. */
const briefOf = (h: Harness, goal: string) =>
  h.crewmate.promptCalls.find((call) => call.includes(goal)) ?? "";

const shownBody = (h: Harness) =>
  h.cardStore.listOpen().find((card) => card.taskId === h.taskId)?.body ?? "";

/** Approves the plan card and files it, careful naming parts as the approval's words do. */
async function approveAndFile(
  h: Harness,
  input: Parameters<Harness["supervisor"]["startPlan"]>[1] = {},
) {
  h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
  await tick();
  const started = h.supervisor.startPlan(h.taskId, input);
  await tick();
  return started;
}

describe("plan parts that answer", () => {
  // #401, INF-10746: three research parts in three direct-pr projects.
  it("files three research parts in three pull-request projects as three answers with no Delivery line", async () => {
    const h = await plannerWithPlanCard({ parts: CHECKS, required_actions: [] }, (home) => {
      for (const check of CHECKS) project(home, check.repo, "direct-pr");
      return undefined;
    });
    const started = await approveAndFile(h);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(CHECKS.map((check) => check.id));
    for (const check of CHECKS) {
      const task = h.tasks.get(started.filed.find((entry) => entry.id === check.id)?.task.id ?? "");
      expect(h.repos.get(task?.repoId ?? "")?.name).toBe(check.repo);
      expect(task?.intent?.constraints).toContainEqual({ kind: "read-only" });
      expect(task?.shape?.deliverable).toBe("answer");
      expect(task?.shape?.kind).toBe("research");
      expect(task?.startedAt).not.toBeNull();
      const brief = briefOf(h, check.goal);
      expect(brief).toContain("Answer shape:");
      expect(brief).not.toMatch(/^Delivery:/m);
    }
  });

  // #401's rule, checked over every case in its bound: every declarable kind, every delivery a
  // project ships by, and a careful review asked or not. Each case is a test of its own: each
  // builds its own home, and all 42 in one test ran past vitest's 5 s limit on a loaded runner.
  describe("starts a part as an answer exactly when its kind is an answer kind, in every delivery, and a careful tick never refuses", () => {
    // Typed from the approved plan, never read from the code under test.
    const ANSWER_KINDS = ["research", "reproduce", "retrieval", "plan"];
    const KINDS = ["implement", "fix", "chore", ...ANSWER_KINDS];
    const DELIVERIES = ["direct-pr", "queue-pr", "local-only"] as const;
    for (const kind of KINDS)
      for (const delivery of DELIVERIES)
        for (const careful of [false, true])
          it(`${kind} x ${delivery} x careful ${careful}`, async () => {
            const part = {
              id: "only-part",
              title: `A ${kind} part`,
              goal: `Do the ${kind} part in a ${delivery} project${careful ? " carefully" : ""}.`,
              repo: "meter",
              kind,
              needs: [],
            };
            const h = await plannerWithPlanCard({ parts: [part], required_actions: [] }, (home) => {
              project(home, "meter", delivery);
              return undefined;
            });
            const started = await approveAndFile(h, careful ? { careful: [part.id] } : {});
            if ("refused" in started) throw new Error(`refused ${started.refused}`);
            const task = h.tasks.get(started.filed[0]?.task.id ?? "");
            const answer = ANSWER_KINDS.includes(kind);
            const brief = briefOf(h, part.goal);
            expect({
              deliverable: task?.shape?.deliverable,
              readOnly: (task?.intent?.constraints ?? []).some((one) => one.kind === "read-only"),
              delivery: /^Delivery:/m.test(brief),
              started: task?.startedAt !== null,
              careful: h.tasks.policiesOf(task as never)?.rigor.value === "reviewed",
            }).toEqual({
              deliverable: answer ? "answer" : "change",
              readOnly: answer,
              delivery: !answer,
              started: true,
              careful: careful && !answer,
            });
          });
  });

  // The captain's answer on INF-10751's plan card: "Refuse the card until the planner names a kind".
  it("refuses a new plan card whose part names no kind, naming the kinds", async () => {
    const h = await plannerWithPlanCard({ parts: CHECKS, required_actions: [] }, (home) => {
      for (const check of CHECKS) project(home, check.repo, "direct-pr");
      return undefined;
    });
    const { kind: _kind, ...unnamed } = CHECKS[0] as (typeof CHECKS)[number];
    await expect(h.planCard({ parts: [unnamed], required_actions: [] })).rejects.toThrow(
      "part check-api names no kind. Give each part the kind of what it delivers: a change kind (implement, fix, chore)",
    );
  });

  it("refuses a review reason or a merged need on an answer part, since an answer never merges", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const check = {
      id: "check",
      title: "Check the guard's reach",
      goal: "Find what the guard covers.",
      kind: "research",
      needs: [],
    };
    await expect(
      h.planCard({
        parts: [{ ...check, review: "It reads every sign-in." }],
        required_actions: [],
      }),
    ).rejects.toThrow("part check is an answer (research) with a review reason");
    await expect(
      h.planCard({
        parts: [check, { ...GUARD, needs: [{ on: "check", moment: "merged", why: "a release" }] }],
        required_actions: [],
      }),
    ).rejects.toThrow("part guard needs check merged, but check is an answer, which never merges");
  });

  // INF-7994's rule holds on a plan of answers only, which draws no ticks: a careful question in
  // the body would ask something nothing reads.
  it("refuses a careful question written in the body of a plan of answers only", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const check = {
      id: "check",
      title: "Check the guard's reach",
      goal: "Find what the guard covers.",
      kind: "research",
      needs: [],
    };
    await expect(
      h.planCard({
        body: `<p>The plan.</p><fieldset data-inf-options-only><legend>Careful review</legend><label><input type="checkbox" name="review" value="check"> ${check.title}</label></fieldset>`,
        parts: [check],
        required_actions: [],
      }),
    ).rejects.toThrow("the body asks careful review in its own question review");
  });

  // An answer never merges, so a part needing one in another project, which would otherwise wait
  // for that project's merge, starts once the answer closes.
  it("starts a part that needs an answer part in another project once that answer closes, never at a merge", async () => {
    const check = {
      id: "check",
      title: "Check the guard's reach",
      goal: "Find what the guard covers.",
      repo: "api",
      kind: "research",
      needs: [],
    };
    const guard = { ...GUARD, repo: "meter", needs: [{ on: "check" }] };
    const h = await plannerWithPlanCard({ parts: [check, guard], required_actions: [] }, (home) => {
      project(home, "api", "direct-pr");
      project(home, "meter", "direct-pr");
      return undefined;
    });
    const started = await approveAndFile(h);
    if ("refused" in started) throw new Error(started.refused);
    const idOf = (id: string) => started.filed.find((entry) => entry.id === id)?.task.id ?? "";
    const startsNow = (id: string) =>
      h.tasks.graph.listReady().some((row) => row.id === id) ||
      h.tasks.get(id)?.status === "active";
    expect(h.tasks.get(idOf(GUARD.id))?.shape?.needs_merge).toBeUndefined();
    expect(h.tasks.get(idOf(GUARD.id))?.intent?.constraints).toContainEqual({
      kind: "free",
      text: `Part guard of ${h.tasks.get(h.taskId)?.key}'s approved plan, filed as approved. It needs: part check answered.`,
    });
    expect(startsNow(idOf(GUARD.id))).toBe(false);
    h.tasks.close(idOf(check.id), { status: "done", reason: "answered", actor: "host" });
    await h.supervisor.watch.sweepGates(Date.now());
    expect(startsNow(idOf(GUARD.id))).toBe(true);
  });

  // INF-10751's plan: words sent with the approval may change what a part delivers.
  it("files the kind the approval's words give a part", async () => {
    const check = {
      id: "check",
      title: "Check the guard's reach",
      goal: "Find what the guard covers.",
      kind: "research",
      needs: [],
    };
    const h = await plannerWithPlanCard({ parts: [GUARD, check], required_actions: [] });
    const started = await approveAndFile(h, {
      changes: [
        { id: GUARD.id, kind: "research" },
        { id: check.id, kind: "fix" },
      ],
    });
    if ("refused" in started) throw new Error(started.refused);
    const deliverable = (id: string) =>
      h.tasks.get(started.filed.find((entry) => entry.id === id)?.task.id ?? "")?.shape
        ?.deliverable;
    expect(deliverable(GUARD.id)).toBe("answer");
    expect(deliverable(check.id)).toBe("change");
  });

  // A chain kept before kinds were asked for files as it did (docs/saved-data-compatibility.md).
  it("files a saved part with no kind as implement", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const offer = h.tasks.get(h.taskId)?.delivery?.requiredActionOffer;
    if (!offer?.chain) throw new Error("the plan kept no chain");
    const { kind: _kind, ...saved } = offer.chain.parts[0] as (typeof offer.chain.parts)[number];
    h.tasks.delivery.recordPermissionRecords(h.taskId, {
      requiredActionOffer: { ...offer, chain: { ...offer.chain, parts: [saved] } },
    });
    const started = await approveAndFile(h);
    if ("refused" in started) throw new Error(started.refused);
    const task = h.tasks.get(started.filed[0]?.task.id ?? "");
    expect(task?.shape?.kind).toBe("implement");
    expect(task?.shape?.deliverable).toBe("change");
  });

  // INF-10751's plan: an answer part's row says it changes nothing and takes no careful tick.
  it("draws an answer part's row with its answer line and no careful tick, and ticks only on change rows", async () => {
    const check = {
      id: "check",
      title: "Check the guard's reach",
      goal: "Find what the guard covers.",
      kind: "research",
      needs: [],
    };
    const h = await plannerWithPlanCard({ parts: [GUARD, check], required_actions: [] });
    const rows = new Map(
      [...shownBody(h).matchAll(/<li data-inf-plan-part="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g)].map(
        (row) => [row[1], row[2] ?? ""],
      ),
    );
    expect(lines(rows.get("check") ?? "")).toEqual([
      "Starts when you approve this plan",
      "Finds the answer and changes nothing",
    ]);
    expect(rows.get("check")).not.toContain('name="careful"');
    expect(rows.get("guard")).toContain('<input type="checkbox" name="careful" value="guard">');
    const answersOnly = await plannerWithPlanCard({ parts: [check], required_actions: [] });
    expect(shownBody(answersOnly)).not.toContain('name="careful"');
    expect(shownBody(answersOnly)).not.toContain("inf-plan-careful-prompt");
  });
});
