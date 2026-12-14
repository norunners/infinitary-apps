import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isBridgedAppTool } from "../src/core/axi/appToolRegistry";
import { DISTINCTIVE_BRIDGED_APP_TOOLS, withAppToolWords } from "../src/core/axi/appToolWords";
import { browserCommands, browserRules } from "../src/core/axi/browserCommands";
import { claudeCrewmateTools } from "../src/core/claude/claudeTaskTools";
import { mergeWriteRefusal } from "../src/core/forge/apiWriteGuard";
import { renderBriefKnowledge } from "../src/core/knowledge/context";
import { crewmateAnswerAsk } from "../src/core/orchestrator/answerDelivery";
import { threadSteerPreamble } from "../src/core/orchestrator/captainWakes";
import { standingWithoutWrite } from "../src/core/orchestrator/cardYeses";
import { foldRecoveryText } from "../src/core/orchestrator/crewFolds";
import { crewmateRestartText } from "../src/core/orchestrator/crewSession";
import { BATCH_SENT_BACK_WORDS } from "../src/core/orchestrator/deliveryWakes";
import { idleNoteNudgeText, idleThreadNudgeText } from "../src/core/orchestrator/idleWakes";
import {
  renderAnswerBasisSection,
  renderAnswerShapeSection,
  renderBasisSection,
  renderIntentBrief,
  renderProgramPartSection,
  renderResultShapeSection,
  renderReviewBrief,
  renderReviewedPlanSection,
  renderRigorSection,
} from "../src/core/orchestrator/intentBrief";
import {
  coveredBatchStep,
  coveredOutsideLeftOutStep,
} from "../src/core/orchestrator/mergeAuthorization";
import { mergeCardAnswer } from "../src/core/orchestrator/mergeCardSteps";
import { reviewCardRules } from "../src/core/orchestrator/reportWakes";
import { renderSideEffectSection } from "../src/core/orchestrator/sideEffectBrief";
import { guidanceMarkWords, renderWake, type WakeFacts } from "../src/core/orchestrator/wakes";
import { seedWorkspaceSkills } from "../src/core/personal/workspaceSkills";
import { crewmateToolsFor } from "../src/core/pi/crewmateTaskTools";
import { createCrewmateTools } from "../src/core/pi/crewmateTools";
import { renderCaptureText, renderPlaceText } from "../src/core/pi/panelTools";
import {
  buildCrewmateSystemPrompt,
  buildFirstmateSystemPrompt,
  type CrewmateBackend,
  type CrewmateComputers,
  type CrewmateProcedureFacts,
} from "../src/core/pi/piResources";
import { rigorSafety } from "../src/core/prompts/validationResources";
import { BUILTIN_RUNBOOK_ORDER, Runbooks } from "../src/core/runbooks/runbooks";
import { CHANGE_RECOVERY, changeRecoveryCheck } from "../src/core/session/workRecovery";
import type { WorkInvokeChannel } from "../src/shared/ipc";
import { emptyValidation } from "../src/shared/liveValidation";
import { crewmateToolDelegate } from "./helpers/crewmateToolDelegate";

/**
 * INF-9584 part 3 (`served-words`): every served mention of a bridged crewmate
 * app tool goes through one words helper (`src/core/axi/appToolWords.ts`).
 *
 * When rendered in `"commands"` mode, no bare bridged snake_case tool name may
 * appear in any crewmate served surface (prompts, tool descriptions/parameters,
 * runbooks, skills, briefs, wakes, or refusals). When rendered in `"tools"`
 * mode, the helper names the tools as today, and first mate text stays on tools.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RUNBOOKS_DIR = join(ROOT, "resources", "runbooks");

const BARE_TOOL_RE = new RegExp(`\\b(${DISTINCTIVE_BRIDGED_APP_TOOLS.join("|")})\\b`, "g");
const PLAIN_TOOL_MENTION_RE =
  /`(report|tasks|reply|knowledge)`|\bthe (report|tasks|reply|knowledge) (?:tool|query)\b|(?<!-axi )\b([Rr]eport)(?:'s\s+(?:waits_on|validation|responses|check_back|waiting_on_captain|needs_firstmate|finished)|\.(?:validation|responses|waits_on|check_back|waiting_on_captain|needs_firstmate)|\s+(?:to the first mate\s+)?(?:with\s+)?(?:finished(?!\s+work\b)|waiting_on_captain|needs_firstmate|check_back|waits_on))|(?<!-axi )\bwith (tasks|reply)\b/g;

const RUNTIMES: (CrewmateBackend | undefined)[] = [undefined, "pi", "claude", "antigravity"];
const KINDS: (CrewmateProcedureFacts | undefined)[] = [
  undefined,
  { delivery: "direct-pr", rigor: "standard" },
  { delivery: "direct-pr", rigor: "reviewed" },
  { delivery: "direct-pr", rigor: "quick" },
  { delivery: "queue-pr", rigor: "reviewed" },
  { delivery: "local-only", rigor: "standard" },
  { delivery: "local-only", rigor: "reviewed" },
  { delivery: "local-only", rigor: "quick" },
  { delivery: "none", rigor: "none" },
];

const COMPUTERS: CrewmateComputers = {
  here: "Work Mac",
  workers: [{ name: "Work Mac", ssh: true }],
  files: true,
};

const CREWMATE_WAKES: WakeFacts[] = [
  {
    kind: "program-bound",
    to: "crewmate",
    key: "INF-99",
    task: { id: "t1", title: "Audit files" },
    calls: 10,
    bound: 10,
  },
  {
    kind: "batch-sent-back",
    head: "0123456789abcdef0123456789abcdef01234567",
    reason: "breaks test",
    notRun: ["linux"],
    earlier: [],
  },
  {
    kind: "checks-settled",
    change: "PR #12",
    head: "0123456789abcdef",
    outcome: "observed",
    checks: [{ name: "unit", state: "fail" }],
  },
  {
    kind: "run-watch",
    name: "CI",
    runId: 42,
    outcome: "failed",
    state: "failed",
    jobs: [{ id: 1, name: "unit", failedAt: null }],
  },
  {
    kind: "pull-comments",
    change: "PR #12",
    comments: [{ id: 1, kind: "comment", author: "alice", relation: "can-write" }],
  },
  {
    kind: "response-request",
    requestId: "req-1",
    guidance: "Answer the first mate's question.",
  },
  {
    kind: "idle-nudge",
    thread: false,
    answer: true,
  },
  {
    kind: "dependency-closed",
    dependency: { key: "INF-7", title: "Audit files", program: true },
    closed: "done",
    wait: "blocks",
  },
  {
    kind: "dependency-closed",
    dependency: { key: "INF-7", title: "Audit files", program: true },
    closed: "dropped",
    wait: "blocks",
  },
  {
    kind: "base-closed-unmerged",
    base: { key: "INF-8", title: "Base work", head: "0123456789abcdef" },
    closed: "dropped",
  },
];

/** Every branch of the held-batch repair's refusal: a fix or a member, whose approval ended or whose combine failed, yours or another task's. */
const BATCH_REPAIR_REFUSED: WakeFacts[] = [
  ...[undefined, "INF-42"].map(
    (other): WakeFacts => ({
      kind: "batch-repair-refused",
      role: "fix",
      ...(other ? { other } : {}),
      head: "1111111111111111111111111111111111111111",
      held: "2222222222222222222222222222222222222222",
      reason: "conflicts with the held batch",
    }),
  ),
  ...(["approval", "combine"] as const).flatMap((cause) =>
    [undefined, "INF-42"].map(
      (other): WakeFacts => ({
        kind: "batch-repair-refused",
        role: "member",
        cause,
        ...(other ? { other } : {}),
        head: "3333333333333333333333333333333333333333",
        held: "2222222222222222222222222222222222222222",
        reason: "the batch could not carry it",
      }),
    ),
  ),
];

type Surface = { name: string; text: string };

async function collectCrewmateSurfaces(): Promise<Surface[]> {
  const surfaces: Surface[] = [];

  for (const runtime of RUNTIMES) {
    for (const kind of KINDS) {
      surfaces.push({
        name: `crewmate prompt (${runtime ?? "unplaced"}, ${kind ? `${kind.delivery}/${kind.rigor}` : "unknown"})`,
        text: buildCrewmateSystemPrompt(
          runtime,
          "/tmp/evidence",
          "/tmp/card-bodies",
          "America/Los_Angeles (UTC-08:00)",
          true,
          kind,
          "/tmp/temp",
          COMPUTERS,
          true,
          true,
          undefined,
          "use",
          true,
          { name: "English (en)" },
        ),
      });
    }
  }

  for (const tool of crewmateToolsFor()) {
    if (!isBridgedAppTool(tool.name)) continue;
    surfaces.push({ name: `crewmate tool ${tool.name} description`, text: tool.description });
    surfaces.push({
      name: `crewmate tool ${tool.name} parameters`,
      text: JSON.stringify(tool.parameters),
    });
  }

  // Also scan the bound Pi and Claude tools that sessions actually serve to models.
  const delegate = crewmateToolDelegate();
  for (const tool of createCrewmateTools(delegate)) {
    if (!isBridgedAppTool(tool.name)) continue;
    surfaces.push({ name: `bound Pi tool ${tool.name} description`, text: tool.description });
    surfaces.push({
      name: `bound Pi tool ${tool.name} parameters`,
      text: JSON.stringify(tool.parameters),
    });
  }
  for (const tool of claudeCrewmateTools(delegate)) {
    if (!isBridgedAppTool(tool.name)) continue;
    surfaces.push({ name: `bound Claude tool ${tool.name} description`, text: tool.description });
    surfaces.push({
      name: `bound Claude tool ${tool.name} parameters`,
      text: JSON.stringify(z.toJSONSchema(z.object(tool.inputSchema))),
    });
  }

  const runbooks = new Runbooks(RUNBOOKS_DIR, {
    getRunbookStates: () => Object.fromEntries(BUILTIN_RUNBOOK_ORDER.map((id) => [id, true])),
    setRunbookStates: () => {},
  });
  const seenSkills = new Set<string>();
  for (const facts of [
    {
      kind: "implement" as const,
      place: "project" as const,
      delivery: "direct-pr" as const,
      care: "reviewed" as const,
      backend: "pi" as const,
    },
    {
      kind: "fix" as const,
      place: "project" as const,
      delivery: "queue-pr" as const,
      care: "reviewed" as const,
      backend: "claude" as const,
    },
    {
      kind: "review" as const,
      place: "project" as const,
      delivery: "direct-pr" as const,
      care: "none" as const,
      backend: "pi" as const,
    },
    {
      kind: "plan" as const,
      place: "personal" as const,
      delivery: "none" as const,
      care: "none" as const,
      backend: "pi" as const,
    },
    {
      kind: "research" as const,
      place: "project" as const,
      delivery: "none" as const,
      care: "none" as const,
      reader: true,
      backend: "pi" as const,
    },
    {
      kind: "unclear" as const,
      place: "project" as const,
      delivery: "none" as const,
      care: "none" as const,
      sideEffect: true,
      backend: "pi" as const,
    },
  ]) {
    const served = runbooks.crew(facts);
    surfaces.push({ name: `runbook crew text (${JSON.stringify(facts)})`, text: served.text });
    for (const skill of served.skills) {
      for (const [file, base64] of Object.entries(skill.files)) {
        if (!file.endsWith(".md")) continue;
        const key = `${skill.name}/${file}`;
        if (seenSkills.has(key)) continue;
        seenSkills.add(key);
        surfaces.push({
          name: `runbook skill ${key}`,
          text: Buffer.from(base64, "base64").toString("utf8"),
        });
      }
    }
  }

  const scratch = mkdtempSync(join(tmpdir(), "served-words-"));
  try {
    await seedWorkspaceSkills({ sourceDir: ROOT, workspaceDir: scratch });
    const panelSkill = join(scratch, ".claude", "skills", "personal-panel", "SKILL.md");
    surfaces.push({
      name: "personal-workspace skill personal-panel/SKILL.md",
      text: readFileSync(panelSkill, "utf8"),
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  const intent = { goal: "Fix the pin", userWords: "make the pin stop moving" };
  for (const delivery of ["direct-pr", "queue-pr", "local-only"] as const) {
    surfaces.push({
      name: `intent brief (${delivery})`,
      text: renderIntentBrief(intent, delivery),
    });
  }
  surfaces.push({
    name: "intent brief (personal workspace)",
    text: renderIntentBrief(intent, undefined, {
      workspaceDir: "/tmp/personal",
      surfaces: [],
      ongoing: true,
    }),
  });
  surfaces.push({
    name: "intent brief (folder)",
    text: renderIntentBrief(intent, undefined, undefined, {
      project: "shop",
      folder: "/tmp/shop",
    }),
  });
  surfaces.push({
    name: "review brief",
    text: renderReviewBrief(intent, "direct-pr", {
      builderTitle: "Fix the pin",
      branch: "inf/fix-pin",
      headSha: "0123456789abcdef0123456789abcdef01234567",
      changedFiles: ["src/pin.ts"],
      builderReport: "Intent: fix pin. What changed: one line. Verified: tests. Risk: low.",
    }),
  });
  surfaces.push({
    name: "review brief (careful, earlier records left out)",
    text: renderReviewBrief(intent, "direct-pr", {
      builderTitle: "Fix the pin",
      branch: "inf/fix-pin",
      headSha: "0123456789abcdef0123456789abcdef01234567",
      changedFiles: ["src/pin.ts"],
      builderReport: "Intent: fix pin. What changed: one line. Verified: tests. Risk: low.",
      validation: {
        ...emptyValidation(),
        scenarioRevision: 2,
        plans: [{ revision: 1, reason: "First plan.", scenarios: [], at: 1 }],
      },
    }),
  });
  const basis = { key: "INF-5", title: "Plan the pin" };
  surfaces.push({
    name: "renderReviewedPlanSection",
    text: renderReviewedPlanSection("INF-6", basis),
  });
  surfaces.push({
    name: "renderAnswerBasisSection",
    text: renderAnswerBasisSection({
      ...basis,
      cardFile: "/tmp/card.html",
      pictures: ["/tmp/pin.png"],
    }),
  });
  for (const source of ["basis", "origin", "replacement"] as const) {
    surfaces.push({
      name: `renderBasisSection(${source}, nothing recorded)`,
      text: renderBasisSection(basis, source),
    });
  }
  for (const tier of ["quick", "standard", "reviewed"] as const) {
    surfaces.push({ name: `rigor section ${tier}`, text: renderRigorSection(tier) });
  }

  for (const facts of CREWMATE_WAKES) {
    surfaces.push({ name: `wake ${facts.kind}`, text: renderWake({ facts }) });
  }
  for (const facts of BATCH_REPAIR_REFUSED) {
    surfaces.push({ name: `wake ${JSON.stringify(facts)}`, text: renderWake({ facts }) });
  }
  surfaces.push({ name: "threadSteerPreamble", text: threadSteerPreamble() });
  surfaces.push({ name: "idleThreadNudgeText", text: idleThreadNudgeText(undefined, true) });
  surfaces.push({
    name: "idleNoteNudgeText",
    text: idleNoteNudgeText({ id: "note-1", title: "Note" }, false, true),
  });
  surfaces.push({
    name: "idleNoteNudgeText(stop)",
    text: idleNoteNudgeText({ id: "note-1", title: "Note" }, false, false, {
      on: "checks",
      head: "a".repeat(40),
      red: ["build"],
    }),
  });
  surfaces.push({
    name: "renderAnswerShapeSection(retrieval)",
    text: renderAnswerShapeSection(false, "retrieval"),
  });
  surfaces.push({
    name: "renderAnswerShapeSection(plan)",
    text: renderAnswerShapeSection(false, "plan"),
  });
  surfaces.push({
    name: "renderProgramPartSection",
    text: renderProgramPartSection({ key: "INF-1", title: "Program" }),
  });
  surfaces.push({
    name: "renderSideEffectSection",
    text: renderSideEffectSection([], "merge"),
  });
  surfaces.push({
    name: "crewmateRestartText",
    text: crewmateRestartText({ restart: { from: "pi", changed: "context" }, taskKey: "INF-1" }),
  });
  surfaces.push({ name: "rigorSafety", text: rigorSafety() });
  surfaces.push({ name: "reviewCardRules", text: reviewCardRules() });
  surfaces.push({ name: "guidanceMarkWords", text: guidanceMarkWords() });
  surfaces.push({
    name: "foldRecoveryText",
    text: foldRecoveryText({
      told: "folded",
      taskKey: "INF-1",
      plan: {
        saved: { items: [{ label: "Step", short: "Step", state: "current", since: 0 }], at: 0 },
        now: 1000,
      },
    }),
  });
  surfaces.push({ name: "BATCH_SENT_BACK_WORDS.reproof", text: BATCH_SENT_BACK_WORDS.reproof });
  surfaces.push({ name: "BATCH_SENT_BACK_WORDS.outside", text: BATCH_SENT_BACK_WORDS.outside });
  surfaces.push({
    name: "renderResultShapeSection",
    text: renderResultShapeSection({ type: "object", properties: { ok: { type: "boolean" } } }),
  });
  const briefKnowledge = renderBriefKnowledge({
    state: "held",
    counts: { personal: 2, findings: 3, sources: 1 },
  });
  if (briefKnowledge) surfaces.push({ name: "renderBriefKnowledge", text: briefKnowledge });
  surfaces.push({ name: "browserRules", text: Object.values(browserRules()).join("\n") });
  for (const [cmdName, cmd] of Object.entries(browserCommands())) {
    surfaces.push({ name: `browserCommands.${cmdName}`, text: cmd.description });
  }
  surfaces.push({ name: "mergeWriteRefusal", text: mergeWriteRefusal() });
  surfaces.push({ name: "crewmateAnswerAsk", text: crewmateAnswerAsk() });
  surfaces.push({ name: "standingWithoutWrite", text: standingWithoutWrite() });
  surfaces.push({ name: "coveredBatchStep", text: coveredBatchStep() });
  surfaces.push({ name: "coveredOutsideLeftOutStep", text: coveredOutsideLeftOutStep() });
  surfaces.push({
    name: "mergeCardAnswer",
    text: mergeCardAnswer({
      did: [],
      stop: { step: "checks", missing: "checks still running", by: "checks" },
    }),
  });
  for (const channel of Object.keys(CHANGE_RECOVERY) as WorkInvokeChannel[]) {
    surfaces.push({
      name: `changeRecoveryCheck(${channel})`,
      text: changeRecoveryCheck(channel),
    });
  }
  surfaces.push({
    name: "renderCaptureText",
    text: renderCaptureText({
      ok: true,
      id: "demo",
      photographed: "draft",
      images: [
        {
          theme: "dark",
          width: 300,
          height: 200,
          data: "",
          mimeType: "image/png",
          path: "/tmp/dark.png",
        },
      ],
    }),
  });
  surfaces.push({
    name: "renderPlaceText",
    text: renderPlaceText({
      ok: true,
      waitedMs: 1000,
      panels: [{ id: "demo", title: "Demo", placed: true, mount: null, last: null }],
    }),
  });

  return surfaces;
}

describe("served crewmate text names app tools through one helper (INF-9584 part 3)", () => {
  it("refuses any bare bridged tool name in crewmate served text when commands mode is active", async () => {
    const surfaces = await withAppToolWords("commands", () => collectCrewmateSurfaces());
    const leaks: string[] = [];
    for (const { name, text } of surfaces) {
      expect(typeof text, `${name} should produce a string`).toBe("string");
      const found = [...new Set([...text.matchAll(BARE_TOOL_RE)].map((match) => match[1]))];
      // personal-panel/SKILL.md documents the panel bridge's own `tasks` method, not the app tool.
      if (name !== "personal-workspace skill personal-panel/SKILL.md") {
        for (const match of text.matchAll(PLAIN_TOOL_MENTION_RE)) {
          const toolName = match[1] ?? match[2] ?? match[3] ?? match[4];
          if (toolName && !found.includes(toolName)) found.push(toolName);
        }
      }
      if (found.length > 0) leaks.push(`${name}: ${found.join(", ")}`);
    }
    expect(
      leaks,
      "crewmate served text contains bare bridged tool names in commands mode instead of using appTool()",
    ).toEqual([]);
  });

  it("preserves tool names in tools mode and leaves first mate prompts on tools", async () => {
    const toolSurfaces = await withAppToolWords("tools", () => collectCrewmateSurfaces());
    const joined = toolSurfaces.map((surface) => surface.text).join("\n");
    expect(joined).toContain("emit_card");
    expect(joined).toContain("check_change");
    expect(joined).toContain("show_merge_card");
    expect(joined).toContain("note_progress");
    expect(joined).toContain("lint_panel");

    // First mate keeps its tools whole even if commands mode is active.
    const fmTools = buildFirstmateSystemPrompt("pi");
    const fmUnderCommands = withAppToolWords("commands", () => buildFirstmateSystemPrompt("pi"));
    expect(fmUnderCommands).toBe(fmTools);
    expect(fmUnderCommands).toContain("emit_card");
  });
});
