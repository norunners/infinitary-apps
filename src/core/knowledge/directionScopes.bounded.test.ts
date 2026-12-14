/**
 * Who reads each direction scope, and which directions count as a yes
 * (#395's approved plan, part B; docs/knowledge.md, "Collections and who
 * reads them" and "Heard from the captain"), checked on the real
 * `StandingDirections`, `keptYeses` and `CaptainOverrides.citedDirection`
 * over every case up to the bound below.
 *
 * The rules, from the plan and the captain's answers, never from the code:
 * 1. The first mate reads every direction. A crewmate reads an Everywhere
 *    direction whatever its project, one added after the direction was
 *    kept included, and its own project's; never a First mate only one or
 *    another project's. A crewmate on a task with no project reads the
 *    Everywhere directions alone.
 * 2. A direction is a yes on a task - a kept yes and a cited override alike -
 *    exactly when the task's crewmate reads it and its current revision was
 *    heard from the captain (the captain's pick: "Yes: it is a yes in every
 *    project, like a project direction", and on this change's review for a
 *    task with no project: "count a heard one as yes").
 * 3. A revise may move a direction to any scope, keeping its id and history;
 *    widening it to Everywhere needs the captain's words cited, and without
 *    them nothing is saved.
 *
 * Bound: the scopes Everywhere, First mate only and two projects; heard or
 * not; crewmates of those two projects, of a third registered before or
 * after the directions were kept, and of a task with no project; and every
 * move between the four scopes, cited or not.
 */
import { describe, expect, it } from "vitest";
import { CaptainOverrides } from "../orchestrator/captainOverrides";
import { openInMemoryDatabase } from "../storage/db";
import { keptYeses } from "../tasks/alreadyAllowed";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { EVERYWHERE_SCOPE, PRIVATE_SCOPE } from "./access";
import { type KnowledgeProject, KnowledgeService } from "./knowledgeService";

const HARBOR: KnowledgeProject = { id: "3f9a0c12", name: "harbor", path: "/projects/harbor" };
const DOCK: KnowledgeProject = { id: "b84e77d0", name: "dock", path: "/projects/dock" };
const LIGHTHOUSE: KnowledgeProject = {
  id: "0c5d2e9a",
  name: "lighthouse",
  path: "/projects/lighthouse",
};

/** A task with no project, such as one in the default workspace: its crew is served with no project id. */
const NO_PROJECT = { id: "", name: "no project" };

const SCOPES = [EVERYWHERE_SCOPE, PRIVATE_SCOPE, HARBOR.id, DOCK.id] as const;
type Scope = (typeof SCOPES)[number];

/** Rule 1, as the plan words it. */
function reads(reader: "firstmate" | string, scope: Scope): boolean {
  return reader === "firstmate" || scope === EVERYWHERE_SCOPE || scope === reader;
}

function world(lighthouseFirst: boolean) {
  const projects: KnowledgeProject[] = lighthouseFirst
    ? [HARBOR, DOCK, LIGHTHOUSE]
    : [HARBOR, DOCK];
  const knowledge = new KnowledgeService({
    projects: {
      get: (id) => projects.find((project) => project.id === id),
      list: () => projects,
    },
  });
  return { knowledge, addLighthouse: () => projects.push(LIGHTHOUSE) };
}

const idOf = (scope: Scope, heard: boolean) => `${scope}-${heard ? "heard" : "unheard"}`;

describe("who reads each direction scope, and which count as a yes", () => {
  for (const lighthouseFirst of [true, false])
    it(`holds for every scope, hearing and reader, a project registered ${lighthouseFirst ? "before" : "after"} the directions`, () => {
      const { knowledge, addLighthouse } = world(lighthouseFirst);
      const cases: { scope: Scope; heard: boolean }[] = [];
      for (const scope of SCOPES)
        for (const heard of [true, false]) {
          cases.push({ scope, heard });
          knowledge.directions.change({
            op: "add",
            id: idOf(scope, heard),
            scope,
            text: `A rule kept for ${scope}, ${heard ? "in the captain's words" : "on the first mate's judgment"}.`,
            reason: "The captain set it.",
            ...(heard ? { heard: { from: "turn" as const } } : {}),
          });
        }
      if (!lighthouseFirst) addLighthouse();

      const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
      const overrides = new CaptainOverrides(
        { tasks, knowledge } as unknown as ConstructorParameters<typeof CaptainOverrides>[0],
        {} as ConstructorParameters<typeof CaptainOverrides>[1],
      );

      const firstmate = new Set(
        knowledge.directions
          .standing({ kind: "firstmate", origin: "captain-turn", canCreate: true })
          .map((row) => row.id),
      );
      expect([...firstmate].sort()).toEqual(cases.map((c) => idOf(c.scope, c.heard)).sort());

      for (const project of [HARBOR, DOCK, LIGHTHOUSE, NO_PROJECT]) {
        const taskId = `t-${project.name}`;
        seedTask(tasks, {
          id: taskId,
          title: `Work in ${project.name}`,
          status: "running",
          ...(project.id ? { repoId: project.id } : {}),
        });
        const record = tasks.get(taskId);
        if (!record) throw new Error("No task.");
        const crew = new Set(
          knowledge.directions
            .standing({ kind: "crewmate", taskId, repoId: project.id })
            .map((row) => row.id),
        );
        const yeses = new Set(
          keptYeses(tasks, record, undefined, knowledge.directions).map((yes) => yes.card),
        );
        for (const { scope, heard } of cases) {
          const id = idOf(scope, heard);
          const label = `${id} for a crewmate in ${project.name}`;
          expect(crew.has(id), label).toBe(reads(project.id, scope));
          const yes = reads(project.id, scope) && heard;
          expect(yeses.has(`d:${id}`), label).toBe(yes);
          expect(overrides.citedDirection(taskId, `d:${id}`).ok, label).toBe(yes);
        }
      }
    });

  it("moves a direction between every pair of scopes, keeping its id and history, and widens to Everywhere only on cited words", () => {
    for (const from of SCOPES)
      for (const to of SCOPES)
        for (const cited of [true, false]) {
          const { knowledge } = world(true);
          knowledge.directions.change({
            op: "add",
            id: "moving",
            scope: from,
            text: "Ask me before any release.",
            reason: "The captain set it.",
            heard: { from: "turn" },
          });
          const label = `${from} to ${to}, ${cited ? "cited" : "uncited"}`;
          const move = () =>
            knowledge.directions.change({
              op: "revise",
              id: "d:moving",
              text: "Ask me before any release.",
              scope: to,
              reason: "The captain moved it.",
              ...(cited ? { heard: { from: "turn" as const } } : {}),
            });
          const refused = to === EVERYWHERE_SCOPE && from !== EVERYWHERE_SCOPE && !cited;
          if (refused) expect(move, label).toThrow(/only on the captain's own words or click/);
          else move();
          const read = knowledge.directions.read({ id: "moving" });
          if (read.state !== "ready") throw new Error(`${label}: unreadable`);
          expect(read.direction.id, label).toBe("moving");
          expect(read.direction.scope, label).toBe(refused ? from : to);
          expect(read.direction.history.length, label).toBe(refused ? 1 : 2);
          for (const project of [HARBOR, DOCK, LIGHTHOUSE])
            expect(
              knowledge.directions
                .standing({ kind: "crewmate", taskId: "t", repoId: project.id })
                .some((row) => row.id === "moving"),
              `${label}, read in ${project.name}`,
            ).toBe(reads(project.id, refused ? from : to));
        }
  });
});
