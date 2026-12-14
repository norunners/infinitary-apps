/**
 * Where an approved plan files its parts (the Dec 9 product audit's finding 5,
 * which the captain started with the words "doesn't the plan itself usually
 * have a parent that's suited for this? we should avoid fragmenting the task
 * graph, but yes also avoid creating a lot of orphan nodes";
 * docs/task-graph.md, "An approved plan's chain"): under the plan's parent,
 * or, when the plan has none and files two or more parts, under the plan
 * itself, which keeps its answered close.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  fakeCrewTimersEachTest,
  intentOf,
  type setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { CHAIN, GUARD, plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { seedProject } from "../workspace/seedProject";

fakeCrewTimersEachTest();

type Harness = Awaited<ReturnType<typeof plannerWithPlanCard>>;

async function approveAndFile(h: Harness) {
  h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
  await tick();
  const started = h.supervisor.startPlan(h.taskId);
  if ("refused" in started) throw new Error(started.refused);
  await tick();
  return started.filed.flatMap((entry) =>
    entry.kind === "part" ? [h.tasks.get(entry.task.id) ?? entry.task] : [],
  );
}

/** A project of its own, as a plan part may name one. */
function project(h: ReturnType<typeof setup>, name: string) {
  const folder = join(h.paths.fleetDir, name);
  mkdirSync(join(folder, ".git"), { recursive: true });
  const repo = seedProject(h.db, { id: name, name, path: folder, setupKind: "init" });
  return h.repos.configure(repo.id, {
    origin: `https://github.com/o/${name}.git`,
    delivery: "queue-pr",
  });
}

describe("an approved plan's parts", () => {
  it("file under a parentless plan of three parts, which stays closed as answered through the container sweep", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    const parts = await approveAndFile(h);
    expect(parts.map((part) => part.title)).toEqual(
      expect.arrayContaining(CHAIN.parts.map((part) => part.title)),
    );
    expect(parts.map((part) => part.parentId)).toEqual(CHAIN.parts.map(() => h.taskId));
    h.supervisor.intake.completeContainers();
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "done", closedReason: "answered" });
    expect(h.tasks.graph.openChildren(h.taskId)).toHaveLength(CHAIN.parts.length);
  });

  it("files a plan's one part with no parent, adding no head for one task", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const [part] = await approveAndFile(h);
    expect(part?.parentId).toBeNull();
  });

  it("file under the plan's own parent when it has one", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    const stream = h.supervisor.intake.plan({
      title: "Offer a Gemini sign-in",
      intent: intentOf("offer a Gemini sign-in"),
    });
    h.tasks.setParent(h.taskId, stream.id, "firstmate");
    const parts = await approveAndFile(h);
    expect(parts.map((part) => part.parentId)).toEqual(CHAIN.parts.map(() => stream.id));
  });

  it("leave a part in another project out of the plan's tree, in its own project", async () => {
    let api = "";
    const h = await plannerWithPlanCard(
      {
        parts: [GUARD, { ...CHAIN.parts[0], repo: "api" }],
        required_actions: [],
      },
      (home) => {
        api = project(home, "api").id;
        return undefined;
      },
    );
    const parts = await approveAndFile(h);
    const plan = h.tasks.get(h.taskId);
    const guard = parts.find((part) => part.title === GUARD.title);
    const other = parts.find((part) => part.repoId === api);
    expect(guard).toMatchObject({ parentId: h.taskId, projectId: plan?.projectId });
    expect(other?.parentId).toBeNull();
    expect(other?.projectId).toBe(h.tasks.projects.forRepo(api)?.id);
    expect(other?.projectId).not.toBe(plan?.projectId);
  });
});
