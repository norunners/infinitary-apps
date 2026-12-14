import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copiesThere, THERE } from "../../../tests/helpers/copiesThere";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { WorkingCopies } from "../helper/workingCopies";
import { KnowledgeStore } from "../storage/knowledgeStore";
import { KnowledgeService } from "./knowledgeService";
import { knowledgeBinding } from "./knowledgeTools";
import { sha256 } from "./sources";

/**
 * A kept source naming a file, read by a crewmate whose task runs on a
 * computer that runs work (docs/knowledge.md, "Reading"; INF-11366's plan,
 * part copy-shape): the file is checked in that task's working copy there,
 * never in the home's checkout of the project.
 */

const ALPHA = { id: "repo-alpha", name: "alpha" };
const KEPT = "export const retries = 3;\n";

function world(options: { changes?: readonly string[] } = {}) {
  const checkout = scratchDir("fm-knowledge-there-checkout-");
  // The home's checkout still holds the file as it was kept.
  writeFileSync(join(checkout, "retry.ts"), KEPT);
  const store = KnowledgeStore.inMemory();
  store.insertSource({
    id: "s-file01",
    scope: "captain",
    kind: "file",
    origin: {
      kind: "file",
      project: ALPHA.id,
      path: "retry.ts",
      startLine: 1,
      endLine: 1,
      commit: "a1b2c3d4e5f6a7b8c9d0",
      dirty: false,
      fileDigest: sha256(KEPT),
    },
    text: "export const retries = 3;",
    digest: sha256("export const retries = 3;"),
    actor: "task:task-a",
    capturedAt: 1_700_000_000_000,
  });
  const service = new KnowledgeService({
    store,
    projects: {
      get: (id) => (id === ALPHA.id ? { ...ALPHA, path: checkout } : undefined),
      list: () => [{ ...ALPHA, path: checkout }],
    },
    tasks: { resolve: () => undefined, reports: () => [] },
    now: () => 1_792_000_000_000,
    newId: (prefix) => `${prefix}-pin001`,
  });
  // The task's working copy on that computer, where its crewmate changed the file.
  const dataDir = scratchDir("fm-knowledge-there-computer-");
  const copies = new WorkingCopies(dataDir, { pool: false });
  mkdirSync(join(copies.worktreesDir, "task-a"), { recursive: true });
  writeFileSync(join(copies.worktreesDir, "task-a", "retry.ts"), "export const retries = 5;\n");
  const placed = copiesThere({
    dataDir,
    copies,
    ...(options.changes ? { changes: options.changes } : {}),
  });
  const binding = knowledgeBinding(
    service,
    () => ({ kind: "crewmate", taskId: "task-a", repoId: ALPHA.id }),
    undefined,
    (files) => placed.checkFiles(THERE, "task-a", files),
  );
  return { binding };
}

describe("a file source read by a crewmate on a computer that runs work", () => {
  it("is checked in the task's working copy there, not in the home's checkout", async () => {
    const { binding } = world();

    const read = await binding.read({ action: "get", ids: ["s-file01"] });

    expect(read).toContain(
      "retry.ts has changed since it was kept (kept at commit a1b2c3d4e5); recheck before relying on it",
    );
    expect(read).not.toContain("unchanged since it was kept");
  });

  it("reads as unknown when that computer is too old to check it, never as the home's checkout", async () => {
    const { binding } = world({ changes: [] });

    const read = await binding.read({ action: "get", ids: ["s-file01"] });

    expect(read).toContain(
      "retry.ts could not be read in the working copy on the computer this task runs on",
    );
    expect(read).not.toContain("unchanged since it was kept");
  });
});
