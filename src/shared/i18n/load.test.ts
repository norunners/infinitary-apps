import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The approved plan's light-first-paint part: a process loads only the
// language it speaks, and the others when it changes to one (docs/i18n.md,
// "The catalog"). Every test file loads every language before it runs
// (tests/helpers/everyLanguage.ts), so each test here takes fresh copies of
// the modules, as a process that just started holds them.
const german = (name: string): string =>
  JSON.parse(
    readFileSync(
      new URL(`./messages/de/${name.replace(/[A-Z].*/, "")}.json`, import.meta.url),
      "utf8",
    ),
  )[name];

async function freshProcess() {
  vi.resetModules();
  return {
    current: await import("./current.ts"),
    load: await import("./load.ts"),
    m: await import("./messages.generated.ts"),
    translations: await import("./translations.ts"),
  };
}

describe("loading a language", () => {
  let fresh: Awaited<ReturnType<typeof freshProcess>>;
  beforeEach(async () => {
    fresh = await freshProcess();
  });

  it("holds no translation in a process that speaks English", async () => {
    await fresh.load.speakLanguage("en");
    expect(fresh.current.currentLanguage()).toBe("en");
    for (const tag of fresh.m.CATALOG_LANGUAGES)
      expect(fresh.translations.translated(tag), tag).toBeUndefined();
  });

  it("words English until the language's words load, then speaks them", async () => {
    fresh.current.setCurrentLanguage("de");
    expect(fresh.m.accountsAntigravityBusy()).toBe(
      "This conversation is still working on its current turn.",
    );
    fresh.current.setCurrentLanguage("en");
    const speaking = fresh.load.speakLanguage("de");
    expect(fresh.current.currentLanguage()).toBe("en");
    await speaking;
    expect(fresh.current.currentLanguage()).toBe("de");
    expect(fresh.m.accountsAntigravityBusy()).toBe(german("accountsAntigravityBusy"));
    expect(fresh.m.fileCancel({ name: "notes.txt" })).toBe(
      german("fileCancel").replace("{name}", "notes.txt"),
    );
    expect(fresh.translations.translated("fr")).toBeUndefined();
  });

  it("ends on the newest ask when two load at once", async () => {
    const first = fresh.load.speakLanguage("ja");
    const second = fresh.load.speakLanguage("fr");
    await Promise.all([first, second]);
    expect(fresh.current.currentLanguage()).toBe("fr");
    await Promise.all([fresh.load.speakLanguage("ko"), fresh.load.speakLanguage("en")]);
    expect(fresh.current.currentLanguage()).toBe("en");
  });
});
