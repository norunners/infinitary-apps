/**
 * A repository's `.infinitary` files as the app parses them (INF-8221's
 * approved plan, the project-file-rules part; docs/project-files.md). The
 * plan's words: an unknown key or a grant makes that file invalid by name,
 * an invalid or unpaired rule file holds back only its own rule, an invalid
 * settings.json holds back only the settings, and any other file is named
 * as unknown.
 */

import {
  ownPlaceCommandsOf,
  type ProjectFileBlob,
  parseProjectFolder,
  projectFileReach,
} from "@shared/projectFiles";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";

const ZONE = "America/Los_Angeles";
const text = (value: string): ProjectFileBlob => ({ text: value });
const folder = (files: Record<string, string>) =>
  parseProjectFolder(new Map(Object.entries(files).map(([path, body]) => [path, text(body)])), {
    zone: ZONE,
  });

const INTAKE_JSON = JSON.stringify({
  name: "Outside intake",
  when: { kind: "daily", times: ["09:00"], timeZone: "America/New_York" },
});
const INTAKE_MD = "Read the new issues from people outside the team and reply to each reporter.\n";

describe("project files", () => {
  it("reads a rule pair as its name, schedule and prompt", () => {
    const parsed = folder({
      ".infinitary/rules/outside-intake.json": INTAKE_JSON,
      ".infinitary/rules/outside-intake.md": INTAKE_MD,
    });
    expect(parsed.faults).toEqual([]);
    expect(parsed.rules.get("outside-intake")).toEqual({
      rule: {
        key: "outside-intake",
        name: "Outside intake",
        spec: { kind: "daily", hour: 9, minute: 0, timeZone: "America/New_York" },
        prompt: "Read the new issues from people outside the team and reply to each reporter.",
        paths: [".infinitary/rules/outside-intake.json", ".infinitary/rules/outside-intake.md"],
      },
    });
  });

  it("names a grant, even nested, and an unknown key in the file that holds it", () => {
    const parsed = folder({
      ".infinitary/rules/a.json": JSON.stringify({
        name: "A",
        when: { kind: "every", minutes: 30, enabled: true },
      }),
      ".infinitary/rules/a.md": "Prompt a",
      ".infinitary/rules/b.json": JSON.stringify({
        name: "B",
        when: { kind: "every", minutes: 30 },
        colour: "red",
      }),
      ".infinitary/rules/b.md": "Prompt b",
      ".infinitary/settings.json": JSON.stringify({ autonomy: "on" }),
    });
    expect(parsed.rules.get("a")).toEqual({
      faults: [{ kind: "grant", path: ".infinitary/rules/a.json", key: "enabled" }],
    });
    expect(parsed.rules.get("b")).toEqual({
      faults: [{ kind: "unknown-key", path: ".infinitary/rules/b.json", key: "colour" }],
    });
    expect(parsed.faults).toEqual([
      { kind: "grant", path: ".infinitary/settings.json", key: "autonomy" },
    ]);
  });

  // INF-11058 fix 4, the captain's pick "wrapping never delays a command placing itself":
  // a project lists the commands that take their own place, which only the load wrapper
  // reads, so the list is no fault and sets none of the settings the app lays over its own.
  it("reads listed self-placing commands for the load wrapper alone, never as a setting", () => {
    const settings = JSON.stringify({
      rigor: "standard",
      ownPlaceCommands: ["pnpm check:changed", "  pnpm   test:repeats ", "pnpm exec vitest run"],
    });
    const parsed = folder({ ".infinitary/settings.json": settings });
    expect(parsed.faults).toEqual([]);
    expect(parsed.settings).toEqual({ rigor: "standard" });
    expect(ownPlaceCommandsOf(settings)).toEqual([
      "pnpm check:changed",
      "pnpm test:repeats",
      "pnpm exec vitest run",
    ]);
    // A file the app holds back lists nothing either.
    expect(
      ownPlaceCommandsOf(JSON.stringify({ autonomy: "on", ownPlaceCommands: ["pnpm build"] })),
    ).toEqual([]);
    expect(ownPlaceCommandsOf(JSON.stringify({ ownPlaceCommands: [""] }))).toEqual([]);
  });

  it("names an unpaired file, a file it does not read, a bad key and the floor", () => {
    const parsed = folder({
      ".infinitary/rules/lonely.md": "No JSON beside me",
      ".infinitary/notes.txt": "hello",
      ".infinitary/rules/Bad_Key.json": "{}",
      ".infinitary/rules/fast.json": JSON.stringify({
        name: "Fast",
        when: { kind: "every", minutes: 5 },
      }),
      ".infinitary/rules/fast.md": "Too often",
    });
    expect(parsed.rules.get("lonely")).toEqual({
      faults: [
        {
          kind: "unpaired",
          path: ".infinitary/rules/lonely.md",
          missing: ".infinitary/rules/lonely.json",
        },
      ],
    });
    expect(parsed.rules.get("fast")).toEqual({
      faults: [{ kind: "too-often", path: ".infinitary/rules/fast.json", minutes: 15 }],
    });
    expect(parsed.faults).toEqual(
      expect.arrayContaining([
        { kind: "unknown-file", path: ".infinitary/notes.txt" },
        { kind: "bad-key", path: ".infinitary/rules/Bad_Key.json" },
      ]),
    );
    expect(parsed.faults).toHaveLength(2);
  });

  // Turning a rule on sends its saved moment back unchanged, so a file's
  // one-time moment is kept to the second it names.
  it("takes a one-time moment exactly as the file names it", () => {
    const once = (at: string) =>
      folder({
        ".infinitary/rules/launch.json": JSON.stringify({
          name: "Launch",
          when: { kind: "once", at },
        }),
        ".infinitary/rules/launch.md": "Announce the launch.",
      }).rules.get("launch");
    expect(once("2026-12-05T09:00:00-08:00")).toMatchObject({
      rule: { spec: { kind: "once", at: Date.parse("2026-12-05T17:00:00Z") } },
    });
    expect(once("2026-12-05T09:00:30-08:00")).toMatchObject({
      rule: { spec: { kind: "once", at: Date.parse("2026-12-05T17:00:30Z") } },
    });
  });

  // The rule: a rule's applied text depends only on its own two files.
  it("judges a rule from its own two files whatever else the folder holds (seeded)", () => {
    const next = seededRandom(8221);
    const others: (() => [string, ProjectFileBlob])[] = [
      () => [".infinitary/rules/other.json", text(INTAKE_JSON)],
      () => [".infinitary/rules/other.md", text("Another prompt")],
      () => [".infinitary/rules/broken.json", text("{ not json")],
      () => [".infinitary/rules/broken.md", text("")],
      () => [
        ".infinitary/rules/grant.json",
        text(JSON.stringify({ name: "G", when: { kind: "every", minutes: 60 }, state: "enabled" })),
      ],
      () => [".infinitary/rules/grant.md", text("Turn me on")],
      () => [".infinitary/rules/half.md", text("Only a prompt")],
      () => [".infinitary/settings.json", text(JSON.stringify({ costLimit: 0 }))],
      () => [".infinitary/settings.json", text("[]")],
      () => [".infinitary/stray.yml", text("key: value")],
      () => [".infinitary/rules/UPPER.md", text("bad key")],
      () => [".infinitary/rules/large.json", { tooLarge: true }],
      () => [".infinitary/rules/large.md", { notText: true }],
    ];
    const pairs: [string, string][] = [
      [INTAKE_JSON, INTAKE_MD],
      [
        JSON.stringify({
          name: "Weekly",
          when: { kind: "weekly", days: ["monday", "friday"], times: ["08:30", "17:00"] },
        }),
        "Sum up the week",
      ],
      [
        JSON.stringify({ name: "Every hour", when: { kind: "every", minutes: 60 } }),
        "Look at the queue",
      ],
      [
        JSON.stringify({
          name: "Wrong zone",
          when: { kind: "daily", times: ["09:00"], timeZone: "Mars/Olympus" },
        }),
        "Never valid",
      ],
      [
        JSON.stringify({ name: "Grant", when: { kind: "every", minutes: 60 }, turnedOn: true }),
        "Never valid",
      ],
      ["{", "Never valid"],
    ];
    for (let round = 0; round < 400; round++) {
      const [json, md] = pickFrom(next, pairs);
      const own = new Map<string, ProjectFileBlob>([
        [".infinitary/rules/mine.json", text(json)],
        [".infinitary/rules/mine.md", text(md)],
      ]);
      const crowded = new Map(own);
      const count = Math.floor(next() * 6);
      for (let at = 0; at < count; at++) {
        const [path, blob] = pickFrom(next, others)();
        crowded.set(path, blob);
      }
      const alone = parseProjectFolder(own, { zone: ZONE }).rules.get("mine");
      const beside = parseProjectFolder(crowded, { zone: ZONE }).rules.get("mine");
      expect(beside, `round ${round}`).toEqual(alone);
    }
  });

  it("says what a change does to each rule for the merge card", () => {
    expect(
      projectFileReach([
        { path: ".infinitary/rules/outside-intake.md", change: "edit" },
        { path: ".infinitary/rules/triage.json", change: "add" },
        { path: ".infinitary/rules/triage.md", change: "add" },
        { path: ".infinitary/rules/weekly.json", change: "edit" },
        { path: ".infinitary/rules/old.json", change: "remove" },
        { path: ".infinitary/rules/old.md", change: "remove" },
        { path: ".infinitary/settings.json", change: "edit" },
        { path: ".infinitary/README.md", change: "add" },
        { path: "src/index.ts", change: "edit" },
      ]),
    ).toEqual([
      { kind: "rule", key: "old", change: "remove", part: "both" },
      { kind: "rule", key: "outside-intake", change: "edit", part: "prompt" },
      { kind: "rule", key: "triage", change: "add", part: "both" },
      { kind: "rule", key: "weekly", change: "edit", part: "times" },
      { kind: "settings" },
      { kind: "other", path: ".infinitary/README.md" },
    ]);
  });
});
