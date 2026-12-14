import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { splitSentences } from "../scripts/served-sentences.ts";
import { collectFieldDescriptions, type JsonSchema } from "../src/core/axi/appToolCommands";
import { APP_TOOL_COMMANDS } from "../src/core/axi/appToolRegistry";
import { CREWMATE_TOOLS } from "../src/core/pi/crewmateTaskTools";
import { renderCommandHelp } from "./helpers/appToolCommandHelp";

/**
 * Intent: INF-9584 part 4 (`replay-and-checks`).
 * One test per bridged task command proving that each `<verb> --help --full`
 * carries every sentence of each underlying tool's description and field
 * descriptions verbatim, including the protected and ledger rules homed on
 * those tools (INF-13056's approved plan moved every word there from
 * `<command> --help`).
 */

const TOOL_BY_NAME = new Map<string, (typeof CREWMATE_TOOLS)[number]>(
  CREWMATE_TOOLS.map((tool) => [tool.name, tool]),
);

/** Key protected and ledger rules homed on bridged tools, keyed by command. */
const COMMAND_KEY_RULES: Record<string, { verb: string; says: string }[]> = {
  "infinitary-task-axi": [
    {
      verb: "followup",
      says: "Work needing your merge first goes in your story's afterMerge instead.",
    },
  ],
  "infinitary-card-axi": [
    {
      verb: "emit",
      says: "No merge or settle effects on intermediate questions; reuse an open merge card's id.",
    },
    {
      verb: "emit",
      says: "settle discard drops the worktree unmerged; confirm true only when the body already says there are unmerged commits or uncommitted edits",
    },
  ],
  "infinitary-change-axi": [
    {
      verb: "check",
      says: "Judge readiness, flakes, settlement and when to stop from your delivery guidance, not a host count.",
    },
  ],
  "infinitary-forge-axi": [
    {
      verb: "write",
      says: "Only for a write your task would keep, on your own project or through the github.com sign-in: a yes still standing whose words cover it - a heard direction's d: id, an Already allowed card, or standing.",
    },
  ],
};

describe("each bridged task command's help carries the rules its tools' descriptions carried (INF-9584 part 4)", () => {
  for (const def of APP_TOOL_COMMANDS) {
    it(`${def.command} help carries every rule from its tools' descriptions`, async () => {
      const rendered = await renderCommandHelp(def.command);
      const topDecoded = decode(rendered.topLevel) as { tool?: string };
      expect(topDecoded.tool).toBe(def.command);
      expect(rendered.verbs).toHaveLength(def.verbs.length);

      for (const { verb, tool: toolName } of def.verbs) {
        const tool = TOOL_BY_NAME.get(toolName);
        expect(tool, `${def.command} ${verb} -> ${toolName}`).toBeDefined();
        if (!tool) continue;

        const verbEntry = rendered.verbs.find((entry) => entry.verb === verb);
        expect(verbEntry, `${def.command} ${verb} --help`).toBeDefined();
        if (!verbEntry) continue;

        const verbDecoded = decode(verbEntry.full) as {
          description?: string;
          required?: { description?: string }[];
          optional?: { description?: string }[];
          fields?: { path: string; description: string }[];
        };

        const descriptionSentences = splitSentences(tool.description);
        expect(descriptionSentences.length, `${toolName} description sentences`).toBeGreaterThan(0);
        for (const sentence of descriptionSentences) {
          expect(verbDecoded.description, `${def.command} ${verb} missing: ${sentence}`).toContain(
            sentence,
          );
        }

        const fieldDescriptions = collectFieldDescriptions(
          tool.parameters as unknown as JsonSchema,
        );
        const flagText = [...(verbDecoded.required ?? []), ...(verbDecoded.optional ?? [])]
          .map((entry) => entry.description ?? "")
          .join("\n");
        const nestedText = (verbDecoded.fields ?? []).map((entry) => entry.description).join("\n");
        const allFieldHelp = `${flagText}\n${nestedText}`;

        for (const { path, description } of fieldDescriptions) {
          for (const sentence of splitSentences(description)) {
            expect(
              allFieldHelp,
              `${def.command} ${verb} (${toolName}.${path}) missing: ${sentence}`,
            ).toContain(sentence);
          }
        }
      }

      for (const rule of COMMAND_KEY_RULES[def.command] ?? []) {
        const verbEntry = rendered.verbs.find((entry) => entry.verb === rule.verb);
        expect(verbEntry?.full, `${def.command} ${rule.verb} key rule`).toContain(rule.says);
      }
    });
  }
});
