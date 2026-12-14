import { createHash } from "node:crypto";
import { copyFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { beforeAll, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { bundleSetAside } from "../../../tests/helpers/setAsideBundle";
import type { HostChildSpawner } from "../host";
import { forkChildProcess } from "../sql/forkChildProcess";
import { PanelKeptFiles } from "./panelKeptFiles";

/**
 * A panel's keep runs in the app's core, which holds the app's databases:
 * closing any handle to one of their files there would drop the core's
 * locks on it (docs/files.md, "How a copy travels"). So the file a panel
 * names is copied in the process a file is set aside in, here the real
 * entry bundled as the app bundles it, and the core reads only the copy.
 */

let entry: string;

beforeAll(async () => {
  entry = (await bundleSetAside()).setAsideProcess;
}, 60_000);

/** The real set-aside process, counting each one started. */
function counted(): { spawner: HostChildSpawner; started: () => number } {
  const real = forkChildProcess(entry);
  let started = 0;
  return {
    spawner: {
      spawn: () => {
        started += 1;
        return real.spawn();
      },
    },
    started: () => started,
  };
}

describe("keeping a file through the process a file is set aside in", () => {
  it("copies a PDF whole there, and refuses a database it copied there with nothing left", async () => {
    const folder = scratchDir("infinitary-panel-kept-apart-");
    const { spawner, started } = counted();
    const store = new PanelKeptFiles({
      root: join(folder, "panel-files"),
      protectedPlaces: [],
      setAsideProcess: spawner,
    });
    const report = join(folder, "report.pdf");
    copyFileSync("tests/fixtures/pdf/boiler-service-report.pdf", report);
    const kept = await store.keep("reports", report);
    expect(started()).toBe(1);
    const piece = await store.piece("reports", kept.id, 0);
    expect(piece.sha256).toBe(createHash("sha256").update(readFileSync(report)).digest("hex"));

    // The app's own kind of record, open here as the core holds its own.
    const record = join(folder, "firstmate.db");
    const db = new Database(record);
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE notes (body TEXT); INSERT INTO notes VALUES ('kept open')");
    await expect(store.keep("reports", record)).rejects.toThrow(
      "not a kind the app's viewer shows",
    );
    // Its own process read the record, so this one never opened it: the count is the proof.
    expect(started()).toBe(2);
    db.close();
    expect(readdirSync(join(folder, "panel-files", "reports")).sort()).toEqual(
      [`${piece.sha256}.file`, "kept.json"].sort(),
    );
  });
});
