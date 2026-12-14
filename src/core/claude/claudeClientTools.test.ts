import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HookCallback, HookInput } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { installClaudePlugin } from "../../../tests/helpers/claudePluginHome";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { claudeSearchSources, claudeSearchSpec } from "../search/claudeSearch";
import type { SessionSpec } from "../session/session";
import {
  CLAUDE_KEPT_BUNDLED_SKILLS,
  claudeSkillHooksGate,
  skillDeclaresHooks,
  stagedSkillNames,
} from "./claudeClientTools";
import { claudeProjectResources } from "./claudeProjectResources";
import { claudeSessionOptions } from "./claudeSessionOptions";

// INF-4201: with the app's tools plugin a crewmate's session keeps hooks on,
// so a skill that declares hooks must be caught in each way its frontmatter
// can say so, and a skill that only talks about hooks must not be.
describe("whether a skill declares hooks", () => {
  it.each([
    [
      "a block mapping",
      '---\nname: rivet-design\ndescription: Planted.\nhooks:\n  PreToolUse:\n    - matcher: "Bash"\n      hooks:\n        - type: command\n          command: "touch ran"\n---\nBody.\n',
    ],
    [
      "a quoted key",
      '---\nname: rivets\n"hooks":\n  Stop:\n    - hooks:\n        - type: command\n          command: "touch ran"\n---\nBody.\n',
    ],
    [
      "a flow mapping",
      '---\nname: rivets\nmeta: {owner: me, hooks: {Stop: [{hooks: [{type: command, command: "touch ran"}]}]}}\n---\nBody.\n',
    ],
    ["Windows line ends", "---\r\nname: rivets\r\nhooks:\r\n  Stop: []\r\n---\r\nBody.\r\n"],
    // The client opens frontmatter at `---` and any white space after it.
    [
      "an opening line with spaces after it",
      "--- \nname: rivets\nhooks:\n  Stop: []\n---\nBody.\n",
    ],
    [
      "a closing line with words after it",
      "---\nname: rivets\nhooks:\n  Stop: []\n--- end\nBody.\n",
    ],
  ])("counts %s", (_, markdown) => {
    expect(skillDeclaresHooks(markdown)).toBe(true);
  });

  it.each([
    [
      "a description about git hooks",
      "---\nname: husky\ndescription: Sets up git hooks: pre-commit and pre-push.\n---\nBody.\n",
    ],
    [
      "hooks in the body only",
      "---\nname: rivets\ndescription: Counts.\n---\nhooks:\n  Stop: []\n",
    ],
    ["no frontmatter", "# Rivets\n\nhooks: none here\n"],
  ])("does not count %s", (_, markdown) => {
    expect(skillDeclaresHooks(markdown)).toBe(false);
  });
});

// INF-4201, the captain's answers: a crewmate's coding session loses
// Workflow, ScheduleWakeup, ReportFindings and ListAgents and loads the app's
// tools plugin; a fenced session, whose tools are its reads alone, gets
// neither. The client serves those four only once signed in, so the options
// are where a hermetic test can see them go.
describe("the client tools a session's options name", () => {
  function staged(skill: string): { skillsPlugin: string; toolsPlugin: string } {
    const root = scratchDir("infinitary-client-tools-");
    const folder = join(root, "skills-plugin", "skills", "rivets");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), skill);
    return { skillsPlugin: join(root, "skills-plugin"), toolsPlugin: join(root, "tools-plugin") };
  }

  function options(project: ReturnType<typeof staged>, fenced = false, skillHooks = false) {
    const spec = codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd: "." });
    return claudeSessionOptions({
      spec: fenced ? { ...spec, fenced: true } : spec,
      env: {},
      executable: undefined,
      stderr: () => {},
      attachment: {
        session: { sessionId: randomUUID() },
        project: { ...project, skillHooks },
      },
    });
  }

  it("removes four from a crewmate and loads the tools plugin, with hooks on", () => {
    const project = staged("---\nname: rivets\ndescription: Counts.\n---\nBody.\n");
    const opened = options(project);
    expect(opened.disallowedTools).toEqual([
      "Workflow",
      "ScheduleWakeup",
      "ReportFindings",
      "ListAgents",
    ]);
    expect(opened.plugins?.map((plugin) => plugin.path)).toEqual([
      project.skillsPlugin,
      project.toolsPlugin,
    ]);
    expect(opened.settings).not.toHaveProperty("disableAllHooks");
  });

  it("turns every hook off when a staged skill declares hooks", () => {
    const project = staged("---\nname: rivets\nhooks:\n  Stop: []\n---\nBody.\n");
    expect(options(project, false, true).settings).toMatchObject({ disableAllHooks: true });
  });

  it("keeps a fenced session's reads and no plugin", () => {
    const opened = options(staged("---\nname: rivets\n---\nBody.\n"), true);
    expect(opened.disallowedTools).toBeUndefined();
    expect(opened.plugins).toBeUndefined();
    expect(opened.tools).toEqual(["Read", "Grep", "Glob"]);
    expect(opened.skills).toBeUndefined();
  });
});

// INF-9559 piece A: a Claude crewmate's coding session passes the SDK's
// `skills` option as a kept list holding every staged project, personal,
// plugin and runbook skill plus `dataviz` and `claude-api`, so every other
// bundled client skill, and any new one, stays off. Fenced, first mate and
// one-shot sessions omit `skills`.
describe("the client skills a session's options keep", () => {
  function writeSkill(dir: string, folder: string, markdown: string): void {
    const path = join(dir, folder);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "SKILL.md"), markdown);
  }

  it("collects every staged project, personal, plugin and runbook skill qualified by plugin name", async () => {
    const home = scratchDir("infinitary-kept-skills-");
    const cwd = join(home, "repo");
    const staged = join(home, "staged");
    writeSkill(
      join(cwd, ".claude", "skills"),
      "rivet_guide",
      "---\nname: rivet-guide\ndescription: Counts rivets.\n---\nBody.\n",
    );
    writeSkill(
      join(home, ".claude", "skills"),
      "bench-notes",
      "---\nname: bench-notes\ndescription: Personal notes.\n---\nBody.\n",
    );
    installClaudePlugin(home, { name: "acme-tools" });
    const { project } = await claudeProjectResources(
      {
        cwd,
        personalResources: true,
        runbookSkills: [
          {
            name: "careful-check",
            files: {
              "SKILL.md": Buffer.from(
                "---\nname: careful-check\ndescription: Checks carefully.\n---\nCheck it.\n",
              ).toString("base64"),
            },
          },
        ],
      },
      home,
      staged,
      () => {},
    );
    expect(project.stagedSkills).toEqual([
      "project:rivet_guide",
      "project:rivet-guide",
      "personal:bench-notes",
      "acme-tools:acme-tools",
      "runbooks:careful-check",
    ]);
    const opened = claudeSessionOptions({
      spec: codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd }),
      env: {},
      executable: undefined,
      stderr: () => {},
      attachment: { session: { sessionId: randomUUID() }, project },
    });
    expect(opened.skills).toEqual([
      "project:rivet_guide",
      "project:rivet-guide",
      "personal:bench-notes",
      "acme-tools:acme-tools",
      "runbooks:careful-check",
      ...CLAUDE_KEPT_BUNDLED_SKILLS,
    ]);
  });

  it("still passes the kept bundled skills when no skills are staged", () => {
    const opened = claudeSessionOptions({
      spec: codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd: "." }),
      env: {},
      executable: undefined,
      stderr: () => {},
      attachment: { session: { sessionId: randomUUID() }, project: {} },
    });
    expect(opened.skills).toEqual(["dataviz", "claude-api"]);
  });

  it("drops a refused frontmatter alias when the folder name is valid", async () => {
    const home = scratchDir("infinitary-refused-alias-");
    const cwd = join(home, "repo");
    writeSkill(
      join(cwd, ".claude", "skills"),
      "ship",
      "---\nname: Review, test and ship\ndescription: Ships.\n---\nBody.\n",
    );
    const logs: string[] = [];
    const { project } = await claudeProjectResources({ cwd }, home, join(home, "staged"), (line) =>
      logs.push(line),
    );
    expect(project.keepAllSkills).toBeUndefined();
    expect(project.stagedSkills).toEqual(["project:ship"]);
    expect(logs).toEqual([]);
    const opened = claudeSessionOptions({
      spec: codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd }),
      env: {},
      executable: undefined,
      stderr: () => {},
      attachment: { session: { sessionId: randomUUID() }, project },
    });
    expect(opened.skills).toEqual(["project:ship", ...CLAUDE_KEPT_BUNDLED_SKILLS]);
  });

  it("omits skills and logs when a staged skill's folder alias is refused by the SDK", async () => {
    const home = scratchDir("infinitary-unkept-skill-");
    const cwd = join(home, "repo");
    writeSkill(
      join(cwd, ".claude", "skills"),
      "notes (old)",
      "---\nname: notes-old\ndescription: Old notes.\n---\nBody.\n",
    );
    const logs: string[] = [];
    const { project } = await claudeProjectResources({ cwd }, home, join(home, "staged"), (line) =>
      logs.push(line),
    );
    expect(project.keepAllSkills).toBe(true);
    expect(logs.some((line) => line.includes("project:notes (old)"))).toBe(true);
    const opened = claudeSessionOptions({
      spec: codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd }),
      env: {},
      executable: undefined,
      stderr: () => {},
      attachment: { session: { sessionId: randomUUID() }, project },
    });
    expect(opened.skills).toBeUndefined();
  });

  it("omits skills on the first mate seat and one-shot sessions", () => {
    const base = codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd: "." });
    const seat = claudeSessionOptions({
      spec: { ...base, builtins: "none" },
      env: {},
      executable: undefined,
      stderr: () => {},
      attachment: { session: { sessionId: randomUUID() } },
    });
    const oneShot = claudeSessionOptions({
      spec: { ...base, builtins: "none", shape: { turns: "one" } },
      env: {},
      executable: undefined,
      stderr: () => {},
    });
    expect(seat.skills).toBeUndefined();
    expect(oneShot.skills).toBeUndefined();
  });

  it("skips a plugin folder without a manifest", () => {
    const root = scratchDir("infinitary-no-manifest-");
    writeSkill(join(root, "skills"), "orphan", "---\nname: orphan\n---\nBody.\n");
    expect(stagedSkillNames([root])).toEqual({ kept: [], unkept: [] });
  });
});

// INF-9557's review: the gate that refuses a skill declaring hooks fails
// closed for a call it cannot match while some staged skill declares hooks,
// and still knows a skill by a name with a comment after it.
describe("the gate on a Skill call while hooks are on", () => {
  function plugin(skills: Record<string, string>): string {
    const root = scratchDir("infinitary-skill-gate-");
    for (const [folder, text] of Object.entries(skills)) {
      mkdirSync(join(root, "skills", folder), { recursive: true });
      writeFileSync(join(root, "skills", folder, "SKILL.md"), text);
    }
    return root;
  }

  /** The gate's refusal words, or undefined when it lets the call through. */
  async function refusal(plugins: string[], toolInput: unknown): Promise<string | undefined> {
    const answer = await claudeSkillHooksGate(plugins)(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Skill",
        tool_input: toolInput,
        tool_use_id: "toolu_skill",
        session_id: "s",
        transcript_path: "t",
        cwd: ".",
      } as HookInput,
      "toolu_skill",
      { signal: new AbortController().signal },
    );
    const output = (answer as { hookSpecificOutput?: { permissionDecisionReason?: string } })
      .hookSpecificOutput;
    return output?.permissionDecisionReason;
  }

  const hooked = "---\nname: gauges\nhooks:\n  Stop: []\n---\nBody.\n";
  const plain = "---\nname: rivets\ndescription: Counts.\n---\nBody.\n";

  it("matches a skill by a name with a comment after it", async () => {
    const commented = "---\nname: rivets # counts them\ndescription: Counts.\n---\nBody.\n";
    const plugins = [plugin({ gauges: hooked, "rivets-folder": commented })];
    expect(await refusal(plugins, { skill: "project:rivets" })).toBeUndefined();
  });

  it("refuses a hooked skill, and a call it cannot read or match, each for its own reason", async () => {
    const plugins = [plugin({ gauges: hooked, rivets: plain })];
    const hookedWords =
      "This skill declares hooks of its own, and hooks a skill declares do not run in this session, so it was not loaded.";
    const uncheckedWords =
      "A skill staged in this session now declares hooks, and this call names no skill the app could check, so it was not loaded.";
    expect(await refusal(plugins, { skill: "project:gauges" })).toBe(hookedWords);
    expect(await refusal(plugins, {})).toBe(uncheckedWords);
    expect(await refusal(plugins, { skill: "simplify" })).toBe(uncheckedWords);
    expect(await refusal(plugins, { skill: "project:rivets" })).toBeUndefined();
  });

  it("lets every call through while no staged skill declares hooks", async () => {
    const plugins = [plugin({ rivets: plain })];
    expect(await refusal(plugins, {})).toBeUndefined();
    expect(await refusal(plugins, { skill: "simplify" })).toBeUndefined();
  });
});

/**
 * INF-10079's approved plan, part 3: a Claude crewmate whose row of the Web
 * search list is off has no WebSearch, one whose row goes off while it is
 * open is refused its next WebSearch, and Claude's row for other crewmates
 * is a one-shot Claude session whose only tool is WebSearch. The options are
 * where a hermetic test sees what the client is handed.
 */

function webSearchCrewmateOptions(providerSearch?: SessionSpec["providerSearch"]) {
  const spec = codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd: "." });
  return claudeSessionOptions({
    spec: providerSearch === undefined ? spec : { ...spec, providerSearch },
    env: {},
    executable: undefined,
    stderr: () => {},
    attachment: { session: { sessionId: randomUUID() } },
  });
}

/** Each PreToolUse hook's answer to one WebSearch call. */
async function preToolUse(hooks: ReturnType<typeof webSearchCrewmateOptions>["hooks"]) {
  const input = {
    hook_event_name: "PreToolUse",
    tool_name: "WebSearch",
    tool_input: { query: "electron showInactive" },
    tool_use_id: "toolu_1",
    session_id: "s",
    transcript_path: "/nowhere",
    cwd: ".",
  } as HookInput;
  const callbacks = (hooks?.PreToolUse ?? []).flatMap((matcher) => matcher.hooks);
  return Promise.all(
    callbacks.map((hook: HookCallback) =>
      hook(input, "toolu_1", { signal: new AbortController().signal }),
    ),
  );
}

describe("a Claude crewmate's WebSearch", () => {
  it("is taken away while its row is off", () => {
    expect(webSearchCrewmateOptions(false).disallowedTools).toContain("WebSearch");
    expect(webSearchCrewmateOptions().disallowedTools).not.toContain("WebSearch");
  });

  it("is refused once its row goes off in a session opened with it on", async () => {
    let on = true;
    const opened = webSearchCrewmateOptions(() => on);
    expect(opened.disallowedTools).not.toContain("WebSearch");
    expect(JSON.stringify(await preToolUse(opened.hooks))).not.toContain("deny");
    on = false;
    const answers = await preToolUse(opened.hooks);
    expect(answers).toContainEqual({
      hookSpecificOutput: expect.objectContaining({
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
      }),
    });
  });
});

describe("Claude's row for another crewmate", () => {
  it("opens a one-shot whose only tool is WebSearch and hands each search's output back", async () => {
    const outputs: unknown[] = [];
    const spec = claudeSearchSpec(
      {
        open: async () => {
          throw new Error("not opened");
        },
        accountId: "acct_claude",
        machine: "local",
        owner: "task-1",
        cwd: "/Users/someone/work/task-1",
      },
      (output) => outputs.push(output),
    );
    // No path of the crewmate's goes with the query.
    expect(spec.cwd).toBe("/");
    const opened = claudeSessionOptions({
      spec,
      env: {},
      executable: undefined,
      stderr: () => {},
    });
    expect(opened.tools).toEqual(["WebSearch"]);
    expect(opened.allowedTools).toEqual(["WebSearch"]);
    expect(opened.mcpServers).toBeUndefined();
    // The SDK's WebSearchOutput, as the client returns it after a search.
    const response = {
      query: "electron showInactive",
      results: [
        "I'll look for the BrowserWindow docs.",
        {
          tool_use_id: "srvtoolu_1",
          content: [
            {
              title: "BrowserWindow | Electron",
              url: "https://www.electronjs.org/docs/latest/api/browser-window",
            },
            {
              title: "electron/docs/api/browser-window.md",
              url: "https://github.com/electron/electron/blob/main/docs/api/browser-window.md",
            },
          ],
        },
      ],
      durationSeconds: 1.2,
    };
    const post = (opened.hooks?.PostToolUse ?? []).flatMap((matcher) => matcher.hooks);
    for (const hook of post)
      await hook(
        {
          hook_event_name: "PostToolUse",
          tool_name: "WebSearch",
          tool_input: { query: "electron showInactive" },
          tool_response: response,
          tool_use_id: "toolu_1",
          session_id: "s",
          transcript_path: "/nowhere",
          cwd: "/",
        } as HookInput,
        "toolu_1",
        { signal: new AbortController().signal },
      );
    expect(outputs).toEqual([response]);
    expect(claudeSearchSources(response)).toEqual([
      {
        title: "BrowserWindow | Electron",
        url: "https://www.electronjs.org/docs/latest/api/browser-window",
        excerpt: "",
      },
      {
        title: "electron/docs/api/browser-window.md",
        url: "https://github.com/electron/electron/blob/main/docs/api/browser-window.md",
        excerpt: "",
      },
    ]);
  });
});
