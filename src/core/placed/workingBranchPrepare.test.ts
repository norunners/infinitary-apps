import { describe, expect, it } from "vitest";
import { ComputerBehindError } from "../connection/contractChanges";
import { PlacedCopies, PreparationFailed } from "./placedCopies";

// Intent: the working-branch setting. A computer that lists the prepare
// change is sent the branch. An older computer is asked to update and is
// not sent the field.
describe("a placed start from the working branch", () => {
  function copies(
    changes: string[],
    branch: string | null = "staging",
    answer: unknown = { dir: "/copies/t-staged", branch: "fm/task-staged", cloned: false },
  ) {
    const sent: unknown[] = [];
    const placed = new PlacedCopies({
      tasks: { get: () => ({ repoId: "repo-meter" }) },
      devices: {
        version: () => ({ changes }),
        ask: async (_deviceId: string, _channel: string, args: unknown) => {
          sent.push(args);
          return answer;
        },
        takesCurrentWork: () => true,
      },
      paths: {},
      homeRepo: async () => undefined,
      projectOrigin: () => "https://github.com/examples/meter.git",
      workingBranch: () => branch ?? undefined,
      projects: () => ["repo-meter"],
      deviceName: () => "the other computer",
      projectName: () => "meter",
      broadcastEvent: () => {},
      now: () => 1,
      log: () => {},
      closeThere: async () => {},
      copyRecordThere: async () => {},
    } as never);
    return { placed, sent };
  }

  it("sends staging to a computer that lists the prepare change", async () => {
    const { placed, sent } = copies(["working-branch-prepare"]);
    const made = await placed.prepare("device-1", "t-staged", "repo-meter");
    expect(made).toMatchObject({ cwd: "/copies/t-staged", branch: "fm/task-staged" });
    expect(sent).toEqual([
      [
        expect.objectContaining({
          task: "t-staged",
          workingBranch: "staging",
          project: { origin: "https://github.com/examples/meter.git" },
        }),
      ],
    ]);
  });

  it("asks an older computer to update and does not send the field", async () => {
    const { placed, sent } = copies([]);
    await expect(placed.prepare("device-1", "t-staged", "repo-meter")).rejects.toThrow(
      PreparationFailed,
    );
    await expect(placed.prepare("device-1", "t-staged", "repo-meter")).rejects.toThrow(
      /the other computer must be updated before new work can start from staging/i,
    );
    expect(sent).toEqual([]);
  });

  it("sends no field and does not refuse an older computer when no working branch is set", async () => {
    const { placed, sent } = copies([], null);
    const made = await placed.prepare("device-1", "t-staged", "repo-meter");
    expect(made).toMatchObject({ cwd: "/copies/t-staged", branch: "fm/task-staged" });
    expect(sent).toEqual([[expect.not.objectContaining({ workingBranch: expect.anything() })]]);
  });

  // The captain's choice on the review of a project's working branch: a
  // review on that computer measures from the working branch, so the
  // revision order names it, and an older computer is asked to update.
  const head = "a".repeat(40);
  const reading = { headSha: head, changedFiles: ["FOOTER.md"] };

  it("names staging on a review's revision order to a computer that lists the change", async () => {
    const { placed, sent } = copies(["working-branch-prepare"], "staging", reading);
    await placed.revision("device-1", "t-staged", head);
    expect(sent).toEqual([[{ task: "t-staged", headSha: head, workingBranch: "staging" }]]);
  });

  it("asks an older computer to update before it reads a review in a working-branch project", async () => {
    const { placed, sent } = copies([], "staging", reading);
    await expect(placed.revision("device-1", "t-staged", head)).rejects.toThrow(
      ComputerBehindError,
    );
    expect(sent).toEqual([]);
  });

  it("sends no working branch on a revision order when none is set", async () => {
    const { placed, sent } = copies([], null, reading);
    await placed.revision("device-1", "t-staged", head);
    expect(sent).toEqual([[{ task: "t-staged", headSha: head }]]);
  });
});
