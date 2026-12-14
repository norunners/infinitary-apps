import { type RepoView, repoViewSchema } from "@shared/repos";
import { rigorSchema } from "@shared/rigor";
import { workOrders } from "@shared/work";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";
import { revisionFor } from "./projectFileCompatibility";

// The working branch from a repository's own settings file
// (`project-file-working-branch`, the plan for outside request #336): a side
// from before it reads a file's settings and a setting's key as closed sets,
// so it is handed what it can read and nothing it would refuse.

const commit = "c".repeat(40);
/** A repository whose settings.json applied staging, over the app's own release, with a change to develop waiting. */
const harbour: RepoView = repoViewSchema.parse({
  id: "repo-harbour",
  name: "harbour",
  path: "/projects/harbour",
  setupKind: "clone",
  kind: "project",
  origin: "https://github.com/o/harbour.git",
  host: { kind: "github", name: null },
  delivery: "direct-pr",
  autonomy: false,
  rigor: "reviewed",
  runsOn: null,
  workingBranch: "staging",
  fileSettings: {
    commit,
    settings: { rigor: "reviewed", workingBranch: "staging" },
    saved: { scope: null, rigor: "quick", requireChecks: true, workingBranch: "release" },
    pending: { commit: "d".repeat(40), settings: { rigor: "reviewed", workingBranch: "develop" } },
  },
});

/** A file's settings as a side from before the change reads them: three keys, nothing more. */
const olderSettings = z.strictObject({
  scope: z.string().optional(),
  rigor: rigorSchema.optional(),
  requireChecks: z.boolean().optional(),
});
const olderRepo = z.looseObject({
  workingBranch: z.string().optional(),
  fileSettings: z
    .looseObject({
      settings: olderSettings,
      pending: z.looseObject({ commit: z.string(), settings: olderSettings }).optional(),
    })
    .optional(),
});

function setup() {
  return home({
    dispatch: (async (channel) => {
      if (channel === "inf:repos:list") return [harbour];
      if (channel === "inf:repos:configure") return harbour;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
}

it("hands a view without the change a repository it reads, and one with it the whole repository", async () => {
  const grant = await (await setup()).join();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["project-file-working-branch"] });
  expect(olderRepo.safeParse(harbour).success).toBe(false);
  const [listed] = (await older.invoke("inf:repos:list", [])) as unknown[];
  expect(olderRepo.safeParse(listed).success).toBe(true);
  // The branch in effect stays, so the older view's own field shows staging.
  expect(listed).toMatchObject({
    workingBranch: "staging",
    fileSettings: { commit, settings: { rigor: "reviewed" } },
  });
  // The waiting change moves the branch, which that view could not show before its Apply.
  expect((listed as RepoView).fileSettings?.pending).toBeUndefined();
  const configured = await older.invoke("inf:repos:configure", ["repo-harbour", {}]);
  expect(olderRepo.safeParse(configured).success).toBe(true);
  expect(await current.invoke("inf:repos:list", [])).toEqual([harbour]);
  await older.close();
  await current.close();
});

// A placed task's revision answer, with a change setting all four keys as
// docs/project-files.md's own example file does.
const revision = {
  headSha: "e".repeat(40),
  changedFiles: [".infinitary/settings.json"],
  changeLines: {
    base: "f".repeat(40),
    added: 6,
    deleted: 0,
    projectFiles: [{ path: ".infinitary/settings.json", change: "add" }],
    projectSettings: [
      { key: "scope", change: "set", to: "The harbour tide tables and their website." },
      { key: "rigor", change: "set", to: "reviewed" },
      { key: "requireChecks", change: "set", to: true },
      { key: "workingBranch", change: "set", to: "staging" },
    ],
  },
};
/** A setting's change as a home from before the change reads it. */
const olderLines = z.looseObject({
  projectSettings: z
    .array(z.looseObject({ key: z.enum(["scope", "rigor", "requireChecks"]) }))
    .max(3),
});

it("reads a revision that sets every key, and hands a home without the change the lines it reads", () => {
  const answer = workOrders["inf:working-copy:revision"].response;
  const kept = revisionFor(revision, ["project-file-working-branch"]);
  expect(kept).toEqual(revision);
  expect(answer.safeParse({ ...revision, changedFiles: revision.changedFiles }).success).toBe(true);
  const older = revisionFor(revision, []);
  expect(olderLines.safeParse(older.changeLines).success).toBe(true);
  expect(older.changeLines.projectSettings.map((one) => one.key)).toEqual([
    "scope",
    "rigor",
    "requireChecks",
  ]);
});
