import { copyFile, mkdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { folderLinkType } from "../platform";
import { stageRunbookSkills } from "../runbooks/runbooks";
import {
  PERSONAL_RESOURCE_RULES,
  type PersonalResourceDigests,
  personalInstructionsText,
  personalPluginSource,
  personalResources,
} from "../session/personalResources";
import {
  type ProjectInstructions,
  projectInstructions,
  projectSkillFolders,
  type SkillPlace,
} from "../session/projectResources";
import type { SessionSpec } from "../session/session";
import { stagePluginTrees } from "../session/stagedPlugins";
import {
  CLAUDE_TOOLS_PLUGIN,
  CLAUDE_TOOLS_PLUGIN_DIR,
  stageClaudeToolsPlugin,
  stagedSkillNames,
  stagedSkillsDeclareHooks,
} from "./claudeClientTools";
import { type ClaudePlugin, carriedPluginEntries } from "./claudePlugins";

/**
 * A Claude crewmate's share of its working copy's own instructions and
 * skills (FI3-789, `projectResources.ts`). The client loads a project's
 * CLAUDE.md, AGENTS.md and `.claude/skills` only through its project
 * settings source, and that source also brings the project's
 * `.claude/settings.json` - its hooks, permission rules, environment,
 * credential helpers and output style - and every instruction file in the
 * folders above the working copy, the person's own Claude folder among them
 * when the working copy sits under their home. So a coding session keeps
 * every settings source off (`settingSources: []`) and is handed the two
 * parts itself: the instruction file as a section of its prompt, framed the
 * way Pi frames its own, and the skills as a local plugin the client lists
 * natively and loads with its Skill tool, under `project:<skill>`.
 */

/** The plugin name the client lists a working copy's skills under. */
export const CLAUDE_PROJECT_PLUGIN = "project";

/** What a coding session is handed of its working copy at an attach. */
export type ClaudeProjectResources = {
  instructions?: ProjectInstructions;
  personalInstructions?: string;
  personalSkillsPlugin?: string;
  /** One staged plugin per turned-on Claude Code plugin with a skill to serve. */
  pluginSkillsPlugins?: string[];
  runbookSkillsPlugin?: string;
  /** The staged plugin's folder, when the working copy has a skill. */
  skillsPlugin?: string;
  /** The app's own tools plugin (`claudeClientTools.ts`), when it could be staged. */
  toolsPlugin?: string;
  /** Every staged skill as `<plugin>:<skill>`, for the client SDK's `skills` kept list. */
  stagedSkills?: string[];
  /** True when a staged skill has no SDK-acceptable alias, so the attach omits `skills`. */
  keepAllSkills?: boolean;
  /** Whether a staged skill declared hooks at this attach: such a session keeps every hook off. */
  skillHooks?: boolean;
};

/** Every staged plugin folder that holds skills. */
export function stagedSkillPlugins(project: ClaudeProjectResources | undefined): string[] {
  return [
    project?.skillsPlugin,
    project?.personalSkillsPlugin,
    ...(project?.pluginSkillsPlugins ?? []),
    project?.runbookSkillsPlugin,
  ].flatMap((path) => (path ? [path] : []));
}

export function claudeProjectInstructionsText(instructions: ProjectInstructions): string {
  return [
    "Project-specific instructions and guidelines:",
    `<project_instructions path="${instructions.path}">\n${instructions.content}\n</project_instructions>`,
  ].join("\n\n");
}

/**
 * Stage the working copy's skills as a local plugin in `dir`, a folder the
 * app owns outside the working copy: a manifest and one link per skill
 * folder, and nothing else, so no hook, agent or command comes with them.
 * Rebuilt from nothing at each attach, so the client lists the skills the
 * working copy has now. Undefined when it has none.
 */
export async function stageClaudeProjectSkills(
  place: SkillPlace,
  dir: string,
): Promise<string | undefined> {
  return stageClaudeSkills(projectSkillFolders(place), dir, CLAUDE_PROJECT_PLUGIN);
}

/** Stage explicit skill folders only; never copy configuration or load hooks. */
export async function stageClaudeSkills(
  skills: { name: string; dir: string }[],
  dir: string,
  name: string,
): Promise<string | undefined> {
  // The links are removed, never followed: the skills stay where they are.
  await rm(dir, { recursive: true, force: true });
  if (skills.length === 0) return undefined;
  await mkdir(join(dir, ".claude-plugin"), { recursive: true });
  await mkdir(join(dir, "skills"));
  await writeFile(
    join(dir, ".claude-plugin", "plugin.json"),
    JSON.stringify({
      name,
      description: "Explicitly supplied skills for this crewmate.",
    }),
  );
  // A junction on Windows, which a standard account may make (`folderLinkType`).
  await Promise.all(
    skills.map((skill) => symlink(skill.dir, join(dir, "skills", skill.name), folderLinkType())),
  );
  return dir;
}

/** The names the app's own staged plugins take, which no person's plugin may. */
const STAGED_NAMES = [CLAUDE_PROJECT_PLUGIN, "personal", "runbooks", CLAUDE_TOOLS_PLUGIN];

/**
 * Stage each of the person's Claude Code plugins as a local plugin in its
 * own folder under `dir`: a manifest the app writes (its name alone), links
 * to the skill folders the reader picked, and links to (or, for a file, a
 * copy of) the plugin's other own entries, so `${CLAUDE_PLUGIN_ROOT}` in a
 * skill reaches the scripts and references it names; never its hooks,
 * agents, commands, MCP or any other part Claude Code would load
 * (`carriedPluginEntries`). The client lists each skill as `<plugin>:<skill>`.
 */
export async function stageClaudePlugins(
  plugins: readonly ClaudePlugin[],
  dir: string,
  note: (line: string) => void,
): Promise<string[]> {
  await rm(dir, { recursive: true, force: true });
  const taken = new Set(STAGED_NAMES);
  const staged: string[] = [];
  for (const plugin of plugins) {
    if (taken.has(plugin.name)) {
      // i18n-exempt: a line in the session's own log, for a developer.
      note(`the plugin ${plugin.id} was not staged: another staged plugin is named ${plugin.name}`);
      continue;
    }
    taken.add(plugin.name);
    const into = join(dir, plugin.id);
    await mkdir(join(into, ".claude-plugin"), { recursive: true });
    await mkdir(join(into, "skills"));
    await writeFile(
      join(into, ".claude-plugin", "plugin.json"),
      // i18n-exempt: the client reads it, never a person.
      JSON.stringify({ name: plugin.name, description: "Skills of a Claude Code plugin." }),
    );
    for (const entry of carriedPluginEntries(plugin.root)) {
      if (entry === "skills") continue;
      const from = join(plugin.root, entry);
      // An entry that cannot be read, such as a dangling link, is left out
      // alone, as the personal set leaves it out, never the plugin's skills.
      try {
        if ((await stat(from)).isDirectory())
          await symlink(from, join(into, entry), folderLinkType());
        else await copyFile(from, join(into, entry));
      } catch {
        // i18n-exempt: a line in the session's own log, for a developer.
        note(`the plugin ${plugin.id}'s ${entry} was not staged: it could not be read`);
      }
    }
    await Promise.all(
      plugin.skills.map((skill) =>
        symlink(skill.dir, join(into, "skills", skill.name), folderLinkType()),
      ),
    );
    staged.push(into);
  }
  return staged;
}

/** Where a coding session stages its working copy's skills, inside its staging folder. */
export const CLAUDE_PROJECT_SKILLS_DIR = "project-skills";

/**
 * A coding session's working copy as one attach hands it to the client: its
 * instruction file, read now, and its skills, staged in the session's own
 * folder `staged` beside its record (INF-2054); with the personal opt-in, the
 * person's instructions and skills too, whose digests the served stamp keeps;
 * and the runbook skills no other skill already names. A stage that fails
 * costs those skills, never the attach.
 */
export async function claudeProjectResources(
  spec: Pick<
    SessionSpec,
    | "cwd"
    | "personalResources"
    | "personalRoot"
    | "runbookSkills"
    | "noClaudePluginSkills"
    | "noRepositorySkills"
  >,
  home: string | undefined,
  staged: string,
  note: (line: string) => void,
): Promise<{ project: ClaudeProjectResources; personalDigests?: PersonalResourceDigests }> {
  let project: ClaudeProjectResources;
  try {
    const instructions = projectInstructions(spec.cwd);
    const skillsPlugin = await stageClaudeProjectSkills(
      spec,
      join(staged, CLAUDE_PROJECT_SKILLS_DIR),
    );
    project = {
      ...(instructions ? { instructions } : {}),
      ...(skillsPlugin ? { skillsPlugin } : {}),
    };
  } catch (error) {
    note(`the working copy's skills were not staged: ${String(error)}`);
    const instructions = projectInstructions(spec.cwd);
    project = instructions ? { instructions } : {};
  }
  const names = new Set(projectSkillFolders(spec).map((skill) => skill.name));
  const personal = spec.personalResources
    ? personalResources(home, names, await personalPluginSource(spec))
    : undefined;
  if (personal) {
    project.personalInstructions = personal.instructions
      ? personalInstructionsText(personal.instructions)
      : PERSONAL_RESOURCE_RULES;
    try {
      project.personalSkillsPlugin = await stageClaudeSkills(
        personal.skills,
        join(staged, "personal-skills"),
        "personal",
      );
    } catch (error) {
      note(`the personal skills were not staged: ${String(error)}`);
    }
    try {
      // The plugins' own files alone, then the plugins the client loads from them.
      const trees = await stagePluginTrees(personal.plugins, join(staged, "plugin-files"), note);
      const plugins = await stageClaudePlugins(trees, join(staged, "plugin-skills"), note);
      if (plugins.length > 0) project.pluginSkillsPlugins = plugins;
    } catch (error) {
      // i18n-exempt: a line in the session's own log, for a developer.
      note(`the plugin skills were not staged: ${String(error)}`);
    }
  }
  if (spec.runbookSkills) {
    const taken = new Set([
      ...names,
      ...(personal?.skills ?? []).map((skill) => skill.name),
      ...(personal?.plugins ?? []).flatMap((plugin) => plugin.skills.map((skill) => skill.name)),
    ]);
    try {
      const folders = await stageRunbookSkills(
        spec.runbookSkills.filter((skill) => !taken.has(skill.name)),
        join(staged, "runbook-files"),
      );
      project.runbookSkillsPlugin = await stageClaudeSkills(
        folders,
        join(staged, "runbook-skills"),
        "runbooks",
      );
    } catch (error) {
      note(`the runbook skills were not staged: ${String(error)}`);
    }
  }
  const skillPlugins = stagedSkillPlugins(project);
  const { kept, unkept } = stagedSkillNames(skillPlugins);
  if (unkept.length > 0) {
    project.keepAllSkills = true;
    // i18n-exempt: a line in the session's own log, for a developer.
    note(
      `the skill kept list was omitted because the client SDK refuses staged skill name(s): ${unkept.join(", ")}`,
    );
  } else if (kept.length > 0) {
    project.stagedSkills = kept;
  }
  try {
    project.toolsPlugin = await stageClaudeToolsPlugin(join(staged, CLAUDE_TOOLS_PLUGIN_DIR));
    project.skillHooks = stagedSkillsDeclareHooks(skillPlugins);
  } catch (error) {
    // i18n-exempt: a line in the session's own log, for a developer.
    note(`the tools plugin was not staged, so every client tool is sent whole: ${String(error)}`);
  }
  return { project, ...(personal ? { personalDigests: personal.digests } : {}) };
}
