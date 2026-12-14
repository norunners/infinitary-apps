/**
 * The runbook scan behind the offers and the naming rule is kept
 * (INF-10016's answer, which the captain chose to fix: batch offers and
 * every child's git environment walked each runbook folder synchronously,
 * and a busy disk held a walk for 1.5 s on the core's main thread).
 * Repeated reads walk nothing; an added runbook, a replaced one and an
 * edit to a person's own are each read again.
 */
import * as fs from "node:fs";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { Runbooks } from "./runbooks";

vi.mock("node:fs", { spy: true });

const root = join(__dirname, "../../../resources/runbooks");

/** The real naming built-in, copied under another id as an added or a person's runbook whose rule says `words`. */
function namingBookAt(dir: string, id: string, words: string): string {
  cpSync(join(root, "naming"), dir, { recursive: true });
  const path = join(dir, "runbook.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(
    path,
    JSON.stringify({
      ...manifest,
      id,
      name: words,
      author: "You",
      version: "1.0.0",
      naming: { ...manifest.naming, message: words },
    }),
  );
  return dir;
}

/** Runbooks with the built-in naming rule off, so an added or personal one decides. */
function runbooksWith(installed: () => string[], personal: string, made = true): Runbooks {
  if (made) mkdirSync(personal, { recursive: true });
  const settings = new SettingsStore(openInMemoryDatabase());
  settings.setRunbookStates({ naming: false });
  return new Runbooks(root, settings, installed, personal);
}

function lstatsUnder(folder: string): number {
  return vi.mocked(fs.lstatSync).mock.calls.filter(([path]) => String(path).startsWith(folder))
    .length;
}

/**
 * Waits until a watch is listening: a watch starts a moment after it returns,
 * so each poll changes `touch` and asks whether the kept scan was dropped,
 * which the next naming read shows by walking the folders again.
 */
async function listening(books: Runbooks, home: string, touch: string): Promise<void> {
  let poll = 0;
  await vi.waitFor(
    () => {
      poll += 1;
      writeFileSync(touch, `${poll}\n`);
      // With no personal folder yet, a walk only asks whether it exists.
      const looks = () =>
        lstatsUnder(home) +
        vi.mocked(fs.existsSync).mock.calls.filter(([path]) => String(path).startsWith(home))
          .length;
      const walked = looks();
      books.naming();
      expect(looks()).toBeGreaterThan(walked);
    },
    { timeout: 4_000 },
  );
}

afterEach(() => {
  vi.mocked(fs.lstatSync).mockClear();
});

describe("the kept runbook scan", () => {
  it("walks the runbook folders once for repeated offers and naming reads", () => {
    const home = scratchDir("inf-runbook-reads-");
    const added = namingBookAt(join(home, "plugins", "team-names"), "team-names", "Team names");
    const books = runbooksWith(() => [added], join(home, "runbooks"));
    expect(books.naming()?.message).toBe("Team names");
    const walked = lstatsUnder(home);
    expect(walked).toBeGreaterThan(0);
    for (let read = 0; read < 5; read += 1) {
      books.offers();
      books.naming();
    }
    expect(lstatsUnder(home)).toBe(walked);
  });

  it("reads again when a runbook is added, replaced or edited by hand", async () => {
    const home = scratchDir("inf-runbook-reads-");
    const installed: string[] = [];
    const books = runbooksWith(() => installed, join(home, "runbooks"));
    expect(books.naming()).toBeNull();
    installed.push(namingBookAt(join(home, "plugins", "team-names"), "team-names", "Team names"));
    expect(books.naming()?.message).toBe("Team names");
    // An update replaces the files in the same folder; the installer asks for a reread.
    namingBookAt(join(home, "plugins", "team-names"), "team-names", "Team names two");
    expect(books.naming()?.message).toBe("Team names");
    books.reread();
    expect(books.naming()?.message).toBe("Team names two");
    // A person edits their own folder in place, and the watch hears it.
    const ownRoot = join(home, "own-runbooks");
    const own = runbooksWith(() => [], ownRoot);
    expect(own.naming()).toBeNull();
    await listening(own, home, join(ownRoot, "probe.txt"));
    namingBookAt(join(ownRoot, "my-names"), "my-names", "My names");
    expect(own.naming()).toBeNull();
    // The watch hears the edit after the disk does, which a loaded computer delays past waitFor's default second.
    await vi.waitFor(() => expect(own.naming()?.message).toBe("My names"), { timeout: 4_000 });
  });

  it("hears a person's runbooks folder made by hand when it did not exist yet", async () => {
    const home = scratchDir("inf-runbook-reads-");
    const personal = join(home, "runbooks");
    const books = runbooksWith(() => [], personal, false);
    expect(books.naming()).toBeNull();
    await listening(books, home, join(home, "probe.txt"));
    namingBookAt(join(personal, "my-names"), "my-names", "My names");
    expect(books.naming()).toBeNull();
    // The parent's watch hears the folder made, after the disk does, which a loaded computer delays past waitFor's default second.
    await vi.waitFor(() => expect(books.naming()?.message).toBe("My names"), { timeout: 4_000 });
    // From then on the folder's own watch hears edits inside it. The read that
    // found the folder kept nothing; this one starts the folder's watch, so the
    // wait below polls a watch that already exists.
    books.naming();
    await listening(books, home, join(personal, "probe.txt"));
    namingBookAt(join(personal, "my-names"), "my-names", "My names two");
    await vi.waitFor(() => expect(books.naming()?.message).toBe("My names two"), {
      timeout: 4_000,
    });
  });
});
