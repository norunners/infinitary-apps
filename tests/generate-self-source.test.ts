import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CARD_PRESENTATIONS } from "@shared/cards";
import { fmEventSchema } from "@shared/events";
import { invokeContract, pushContract } from "@shared/ipc";
import { afterEach, describe, expect, it } from "vitest";
import { panelMessagesPath, RUNBOOK_PANEL_DIRS } from "../scripts/generate-messages";
import { claudeCrewmateTools, claudeToolsOf } from "../src/core/claude/claudeTaskTools";
import { createCrewmateTools } from "../src/core/pi/crewmateTools";
import { buildCrewmateSystemPrompt, buildFirstmateSystemPrompt } from "../src/core/pi/piResources";
import { piToolsOf } from "../src/core/pi/toolSpec";
import { SOURCE_INDEX_COMPARING_BUILDS } from "../src/core/selfSource/resolve";
import { FIRSTMATE_TOOLS } from "../src/core/session/tools";
import { crewmateToolDelegate } from "./helpers/crewmateToolDelegate";
import { firstmateTools } from "./helpers/firstmateTools";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * The self-source generator is the packaging contract for P1: run the real
 * script, then assert the archive and self-map against live app modules -
 * not against the script's source text.
 */

const repoRoot = join(__dirname, "..");
const scriptPath = join(repoRoot, "scripts", "generate-self-source.mjs");

describe("generate-self-source", () => {
  let outDir: string;

  afterEach(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it("archives source without test data, draft terms or README pictures and indexes live behavior", async () => {
    outDir = scratchDir("infinitary-self-source-");
    const result = spawnSync(process.execPath, [scriptPath, "--out", "."], {
      cwd: outDir,
      encoding: "utf8",
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    // The archive is temporary. Only the installer resources remain.
    expect(readdirSync(outDir).sort()).toEqual(["self-map.json", "self-source"]);
    const selfSource = join(outDir, "self-source");
    expect(existsSync(join(selfSource, "tests/fixtures"))).toBe(false);
    expect(existsSync(join(selfSource, "DATA-TERMS.md"))).toBe(false);
    expect(existsSync(join(selfSource, ".github/readme"))).toBe(false);
    expect(existsSync(join(selfSource, "LICENSE"))).toBe(true);
    expect(existsSync(join(selfSource, "NOTICE"))).toBe(true);
    expect(existsSync(join(selfSource, "AGENTS.md"))).toBe(true);
    expect(existsSync(join(selfSource, "package.json"))).toBe(true);
    expect(existsSync(join(selfSource, "src/main/index.ts"))).toBe(true);
    expect(existsSync(join(selfSource, "src/core/orchestrator/firstmateAgent.ts"))).toBe(true);
    expect(existsSync(join(selfSource, "docs/architecture.md"))).toBe(true);
    expect(existsSync(join(selfSource, "tests/release-contract.test.ts"))).toBe(true);
    expect(existsSync(join(selfSource, "electron-builder.yml"))).toBe(true);
    expect(existsSync(join(selfSource, ".github/workflows/release.yml"))).toBe(true);
    expect(existsSync(join(selfSource, ".claude/skills/infinitary-design/SKILL.md"))).toBe(true);
    expect(existsSync(join(selfSource, "node_modules"))).toBe(false);
    // docs/runbooks.md, "Built-in panels": a copy of a built-in runbook carries its
    // panel's compiled words, which the repository never commits.
    for (const panel of Object.keys(RUNBOOK_PANEL_DIRS))
      expect(readFileSync(join(selfSource, panelMessagesPath(panel)), "utf8")).toMatch(
        /export function \w+\(/,
      );

    const map = JSON.parse(readFileSync(join(outDir, "self-map.json"), "utf8")) as {
      comparingBuilds: string;
      version: string;
      commit: string;
      modules: Record<string, string | string[]>;
      ipc: { invoke: string[]; push: string[] };
      tools: { name: string; module: string }[];
      crewmateTools: { name: string; module: string }[];
      prompts: Record<string, { builder: string; module: string }>;
      cardPresentations: string[];
      events: string[];
    };
    expect(readFileSync(join(selfSource, "self-map.json"), "utf8")).toBe(
      readFileSync(join(outDir, "self-map.json"), "utf8"),
    );
    // INF-9559 piece E (captain approved): build-comparison steps live at the top of self-map.json.
    expect(Object.keys(map)[0]).toBe("comparingBuilds");
    expect(map.comparingBuilds).toBe(SOURCE_INDEX_COMPARING_BUILDS);

    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      version: string;
    };
    expect(map.version).toBe(pkg.version);
    expect(map.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(map.modules["src/main/index.ts"]).toBe("out/main");
    expect(map.modules["src/preload/index.ts"]).toBe("out/preload");
    expect(map.modules["src/renderer/src/app/store.ts"]).toBe("out/renderer");
    expect(map.modules["src/shared/ipc.ts"]).toEqual(["out/main", "out/preload", "out/renderer"]);
    expect(map.ipc.invoke).toEqual(Object.keys(invokeContract));
    expect(map.ipc.push).toEqual(Object.keys(pushContract));
    expect(map.cardPresentations).toEqual([...CARD_PRESENTATIONS]);
    expect(map.events).toEqual(
      fmEventSchema.def.options.map((schema) => {
        const type = (schema as { shape: { type: { value: string } } }).shape.type.value;
        return type;
      }),
    );

    // The Firstmate's tools, read off the live agent (the one spec list
    // both seats serve). The map indexes every one; the canonical
    // inventory owns the count.
    const bound = await firstmateTools();
    const firstmate = bound.map((tool) => tool.name);
    expect(map.tools).toHaveLength(FIRSTMATE_TOOLS.length);
    expect(map.tools.map((tool) => tool.name)).toEqual(firstmate);
    // Both runtimes generate that same set, in order, on the Pi seat and
    // the Claude seat alike.
    expect(piToolsOf(bound).map((tool) => tool.name)).toEqual(firstmate);
    expect(claudeToolsOf(bound).map((tool) => tool.name)).toEqual(firstmate);
    for (const tool of map.tools) {
      expect(existsSync(join(repoRoot, tool.module)), tool.module).toBe(true);
    }

    // The crewmate tool set is the spec both runtimes generate from (P7):
    // the map lists what a crewmate with every callback is served, on Pi
    // and on Claude alike.
    const everyCallback = crewmateToolDelegate();
    const crewmateNames = map.crewmateTools.map((tool) => tool.name);
    expect(crewmateNames).toEqual(createCrewmateTools(everyCallback).map((tool) => tool.name));
    expect(crewmateNames).toEqual(claudeCrewmateTools(everyCallback).map((tool) => tool.name));
    for (const tool of map.crewmateTools) {
      expect(existsSync(join(repoRoot, tool.module)), tool.module).toBe(true);
    }

    expect(map.prompts.firstmate?.builder).toBe("buildFirstmateSystemPrompt");
    expect(map.prompts.crewmate?.builder).toBe("buildCrewmateSystemPrompt");
    expect(map.prompts.runbooks?.builder).toBe("Runbooks");
    expect(existsSync(join(repoRoot, map.prompts.runbooks?.module as string))).toBe(true);
    expect(typeof buildFirstmateSystemPrompt()).toBe("string");
    expect(typeof buildCrewmateSystemPrompt()).toBe("string");
    expect(existsSync(join(repoRoot, map.prompts.firstmate?.module as string))).toBe(true);
    // The real script archives the source tree and can exceed the default timeout.
  }, 60_000);

  // SCR-527: an installed 0.5.1-alpha.14 shipped a self-map saying 0.1.30,
  // the repository's frozen version, while the app reported its logical one.
  // The release build names that version, and both copies of the map carry it.
  it("names the release's logical version when the release build passes one", () => {
    outDir = scratchDir("infinitary-self-source-");
    const staging = join(outDir, "self-source");
    mkdirSync(join(staging, "tests/fixtures/replay"), { recursive: true });
    writeFileSync(join(staging, "tests/fixtures/replay/stale.jsonl"), "{}\n");
    writeFileSync(join(staging, "DATA-TERMS.md"), "Draft from an older build.\n");
    const releaseVersion = "0.5.1-alpha.14";
    const result = spawnSync(process.execPath, [scriptPath, "--out", "."], {
      cwd: outDir,
      encoding: "utf8",
      env: { ...process.env, INFINITARY_RELEASE_VERSION: releaseVersion },
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    for (const mapPath of ["self-map.json", "self-source/self-map.json"]) {
      const map = JSON.parse(readFileSync(join(outDir, mapPath), "utf8")) as { version: string };
      expect(map.version, mapPath).toBe(releaseVersion);
    }
    expect(existsSync(join(staging, "tests/fixtures"))).toBe(false);
    expect(existsSync(join(staging, "DATA-TERMS.md"))).toBe(false);
    // The archived tree stays the commit's own: its package.json is untouched.
    expect(readFileSync(join(outDir, "self-source/package.json"), "utf8")).toBe(
      readFileSync(join(repoRoot, "package.json"), "utf8"),
    );
  }, 60_000);
});
