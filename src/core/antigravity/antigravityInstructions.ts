import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ServedInstructions } from "../orchestrator/seat";
import { hostPlatform } from "../platform";
import {
  PERSONAL_RESOURCE_RULES,
  personalInstructionsText,
  personalResources,
} from "../session/personalResources";
import { projectInstructions, projectSkillFolders } from "../session/projectResources";
import type { SessionSpec } from "../session/session";

/** What the instructions read from the session they head. */
export type InstructionsContext = {
  spec: SessionSpec;
  instructions: ServedInstructions | undefined;
  fieldGuide: string;
  platform: NodeJS.Platform | undefined;
  home: string | undefined;
  runbookSkills: readonly { name: string; dir: string }[];
};

/**
 * What an Antigravity crewmate on Windows is told about its shell
 * (docs/antigravity-client.md, "Instructions"): the program runs commands in
 * PowerShell there (PowerShell 7 when installed, else Windows PowerShell 5.1),
 * not bash, and the task commands' Windows launchers run in PowerShell by name.
 */
// i18n-exempt: served to the crewmate's model, never shown
export const ANTIGRAVITY_WINDOWS_SHELL =
  "On Windows, your shell commands run in PowerShell (PowerShell 7 when installed, otherwise Windows PowerShell 5.1), not bash. Infinitary's task commands (such as infinitary-load-axi, infinitary-stops-axi, infinitary-secrets-axi, infinitary-files-axi and infinitary-integrations-axi) run there by name. When calling a task command from PowerShell, pass compact JSON (no spaces outside JSON strings, using \\u0022 for a quote inside a JSON string), use single quotes inside plain words, wrap a spaceless word holding & | < > in double quotes inside single quotes (as '\"R&D\"'), and pass untrusted text through a file where the command takes one (such as infinitary-feedback-axi draft --body-file). If your task has a browser, quote its refs such as '@g1:e5' or write them without @ (g1:e5), because PowerShell reads a bare @ref as splatting.";

/**
 * The app's instructions as the head of a prompt: the role's base, the
 * served text, the working copy's own instruction file, read now, the
 * person's own instructions under the personal opt-in, and the skills -
 * the working copy's, the person's under the opt-in, then the runbook
 * skills none of them names (FI3-789, as Pi and Claude serve them).
 */
export function antigravityInstructionsText(c: InstructionsContext): string | undefined {
  const parts = [c.spec.instructions.base];
  if (c.instructions?.text) parts.push(c.instructions.text);
  if (c.fieldGuide) parts.push(c.fieldGuide);
  if ((c.platform ?? hostPlatform()) === "win32") {
    parts.push(ANTIGRAVITY_WINDOWS_SHELL);
  }
  const project = projectInstructions(c.spec.cwd);
  if (project) {
    parts.push(
      // i18n-exempt: served to the crewmate's model, never shown
      `The working copy's own instructions, from ${project.path}:\n<project_instructions>\n${project.content}\n</project_instructions>`,
    );
  }
  const projectSkills = projectSkillFolders(c.spec);
  const personal = c.spec.personalResources
    ? personalResources(
        c.spec.personalRoot ?? c.home,
        new Set(projectSkills.map((skill) => skill.name)),
        // The program is given no plugin's files, so its skills stay out
        // under the policy as they always have here.
        c.spec.noClaudePluginSkills ? { none: true } : undefined,
      )
    : undefined;
  if (personal) {
    parts.push(
      personal.instructions
        ? personalInstructionsText(personal.instructions)
        : PERSONAL_RESOURCE_RULES,
    );
  }
  const taken = new Set<string>();
  const lines: string[] = [];
  for (const skill of [...projectSkills, ...(personal?.skills ?? []), ...c.runbookSkills]) {
    if (taken.has(skill.name)) continue;
    taken.add(skill.name);
    lines.push(skillLine(skill));
  }
  if (lines.length > 0) {
    parts.push(
      // i18n-exempt: served to the crewmate's model, never shown
      `Your skills: when your work matches a skill's description, read its SKILL.md with your file tool before you go on, and follow it.\n${lines.join("\n")}`,
    );
  }
  // i18n-exempt: served to the crewmate's model, never shown
  return `The task's instructions follow. They hold for every turn until new ones arrive.\n<instructions>\n${parts.join("\n\n")}\n</instructions>`;
}

/** A skill as its model reads it: its name, where its SKILL.md is, and its description. */
function skillLine(skill: { name: string; dir: string }): string {
  const file = join(skill.dir, "SKILL.md");
  let head = "";
  try {
    head = readFileSync(file, "utf8");
  } catch {
    // Unreadable: listed by its name and file alone.
  }
  const description = /^description:\s*(.+)$/m.exec(head)?.[1]?.trim();
  return `- ${skill.name} (${file})${description ? `: ${description}` : ""}`;
}
