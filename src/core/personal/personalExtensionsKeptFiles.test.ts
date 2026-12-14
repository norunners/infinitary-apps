import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitAll,
  disposeRuntimes,
  harness,
  PANEL,
  until,
} from "../../../tests/helpers/personalExtensionsHarness";
import { seedTask } from "../tasks/seedTask";
import { PanelKeptFiles } from "./panelKeptFiles";
import { PersonalExtensions } from "./personalExtensions";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

afterEach(disposeRuntimes);

describe("PersonalExtensions and a panel's kept files", () => {
  // Outside issue #623's plan, part 2: a panel's pages show only the files its
  // own server kept, and the copies go with the panel's draft, at start-up for a
  // draft left behind, and with the Settings purge.
  const REPORT = realpathSync("tests/fixtures/pdf/boiler-service-report.pdf");
  const REPORT_SHA = createHash("sha256").update(readFileSync(REPORT)).digest("hex");
  const KEEPER = [
    'import type { ServerContext } from "@infinitary/contracts";',
    "export const actions = {",
    "  keep: (input: unknown, context: ServerContext) => context.files.keep(input as string),",
    "};",
    "",
  ].join("\n");
  const keptRoot = (h: { workspaceDir: string }) => join(h.workspaceDir, "..", "panel-files");
  const keptFiles = (root: string) => new PanelKeptFiles({ root, protectedPlaces: [] });
  const held = (root: string, folder: string) =>
    existsSync(join(root, folder)) ? readdirSync(join(root, folder)).sort() : [];

  it("reads a kept file only through the captain's own panel that kept it, and the purge lets every copy go", async () => {
    const h = await harness();
    const root = keptRoot(h);
    const kept = keptFiles(root);
    const books = join(h.workspaceDir, "..", "runbooks", "desk", "reading");
    mkdirSync(books, { recursive: true });
    writeFileSync(join(books, "manifest.json"), JSON.stringify({ title: "Reading" }));
    writeFileSync(join(books, "panel.tsx"), PANEL);
    const desk = { id: "desk", name: "Reading desk" };
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      keptFiles: kept,
      installed: {
        dir: join(h.workspaceDir, "..", "plugins"),
        cacheRoot: join(h.workspaceDir, "..", "installed-cache"),
        list: () => [],
        runbooks: () => [
          { id: "desk-reading", slice: "desk:reading", dir: books, runbook: desk, grants: "own" },
        ],
      },
    });
    try {
      h.write("reports/panel.tsx", PANEL);
      h.write("reports/server.ts", KEEPER);
      h.write("reports/manifest.json", JSON.stringify({ api: 2, title: "Reports" }));
      commitAll(h.workspaceDir);
      await service.refresh();
      const answer = await service.invoke("reports", "keep", REPORT);
      expect(answer).toMatchObject({ ok: true, result: { kind: "pdf" } });
      const id = REPORT_SHA.slice(0, 32);
      expect((await service.keptFilePiece("reports", id, 0)).sha256).toBe(REPORT_SHA);
      await expect(service.keptFilePiece("nobody", id, 0)).rejects.toThrow(
        "not one this panel kept",
      );
      // A runbook's panel shows no kept file, even one its own slice holds.
      await kept.keep("desk:reading", REPORT);
      expect((await kept.piece("desk:reading", id, 0)).sha256).toBe(REPORT_SHA);
      await expect(service.keptFilePiece("desk-reading", id, 0)).rejects.toThrow(
        "not one this panel kept",
      );

      await service.purge();
      expect(existsSync(root)).toBe(false);
    } finally {
      service.dispose();
    }
  });

  it("lets a draft's copies go when its build ends, and a draft's left behind when the app starts", async () => {
    const h = await harness();
    const root = keptRoot(h);
    const kept = keptFiles(root);
    await kept.keep("left#draft", REPORT);
    await kept.keep("left", REPORT);
    seedTask(h.tasks, { id: "t-live", title: "Keep a report", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false, keptFiles: kept });
    try {
      expect(held(root, "left%23draft")).toEqual([]);
      expect(held(root, "left")).toEqual([`${REPORT_SHA}.file`, "kept.json"]);

      h.write("clock/panel.tsx", PANEL);
      h.write("clock/server.ts", KEEPER);
      h.write("clock/manifest.json", JSON.stringify({ api: 2, title: "Clock" }));
      commitAll(h.workspaceDir);
      await service.refresh();
      service.beginLiveTask("t-live");
      h.write("clock/panel.tsx", `${PANEL}\n// a shelf`);
      await service.refresh();
      expect(await service.invoke("clock", "keep", REPORT, { draft: true })).toMatchObject({
        ok: true,
      });
      expect(held(root, "clock%23draft")).toEqual([`${REPORT_SHA}.file`, "kept.json"]);

      await service.commitTurn("t-live", "The clock keeps a report.");
      await until(() => held(root, "clock%23draft").length === 0);
      expect(held(root, "left")).toEqual([`${REPORT_SHA}.file`, "kept.json"]);
    } finally {
      service.dispose();
    }
  });
});
