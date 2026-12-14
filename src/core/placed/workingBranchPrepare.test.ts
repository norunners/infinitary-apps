import { describe, expect, it } from "vitest";
import { ComputerBehindError } from "../connection/contractChanges";
import { PlacedCopies } from "./placedCopies";

// Intent: the working-branch setting. A computer that lists the prepare
// change is sent the branch. An older computer is asked to update and is
// not sent the field.
describe("a placed start from the working branch", () => {
  function copies(
    changes: string[],
    branch: string | null | (() => string | undefined) = "staging",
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
      workingBranch: () => (typeof branch === "function" ? branch() : (branch ?? undefined)),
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

  // The start waits for that computer's update on this typed refusal (docs/helper.md, "Waiting for its update").
  it("asks an older computer to update and does not send the field", async () => {
    const { placed, sent } = copies([]);
    await expect(placed.prepare("device-1", "t-staged", "repo-meter")).rejects.toThrow(
      ComputerBehindError,
    );
    await expect(placed.prepare("device-1", "t-staged", "repo-meter")).rejects.toThrow(
      /the other computer must be updated before new work can start from staging/i,
    );
    expect(sent).toEqual([]);
  });

  // Review finding: a working branch cleared while the start waits ends that wait.
  it("needs the update no more once the project's working branch is cleared", async () => {
    const setting = { branch: "staging" as string | undefined };
    const { placed } = copies([], () => setting.branch);
    const refused = await placed.prepare("device-1", "t-staged", "repo-meter").catch((e) => e);
    expect(refused).toBeInstanceOf(ComputerBehindError);
    expect(refused.stillRequired?.()).toBe(true);
    setting.branch = undefined;
    expect(refused.stillRequired?.()).toBe(false);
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

  // INF-11899's plan, part b: a review handoff asks the computer that runs the builder for the
  // commits since the reviewer's last read; one on an older build is not asked, and the
  // handoff names the git commands instead.
  it("sends the version a reviewer last read only to a computer that lists the change", async () => {
    const read = "b".repeat(40);
    const newer = copies(["review-since-read"], null, reading);
    await newer.placed.revision("device-1", "t-staged", head, undefined, undefined, true, read);
    expect(newer.sent).toEqual([
      [{ task: "t-staged", headSha: head, freshReading: true, since: read }],
    ]);
    const older = copies([], null, reading);
    await older.placed.revision("device-1", "t-staged", head, undefined, undefined, true, read);
    expect(older.sent).toEqual([[{ task: "t-staged", headSha: head, freshReading: true }]]);
  });
});
