import { expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { kept, REPAIRED, repair, repairTurn } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { APP_TOOL_COMMANDS } from "../axi/appToolRegistry";
import {
  type AppToolWordsMode,
  DISTINCTIVE_BRIDGED_APP_TOOLS,
  withAppToolWords,
} from "../axi/appToolWords";
import { seedProject } from "../workspace/seedProject";

// Intent: the captain's answer on INF-9705's review (fix-here), "write each
// brief in its reader's words": a brief one task files for another reaches
// its reader in the reader's words, whoever filed it. A bounded check of
// every case: brief kind (review, repair assessment, escalation) x the
// filer's words (tools, commands) x the reader's switch (off, on) = 12
// cases, each filed and minted through the real supervisor. A repair
// assessment's brief names no app tool of its own today, so its cases hold
// only that the sections minted around it name none the reader lacks.

// Integration budget (docs/test-cohorts.md): the repair assessment's cases
// drive real git; the whole check's fastest of three runs on an Apple
// silicon Mac was 2.26 s.
vi.setConfig({ testTimeout: 15_000 });

fakeCrewTimersEachTest();

type Kind = "review" | "assessment" | "escalation";
const KINDS: Kind[] = ["review", "assessment", "escalation"];
const FILERS: AppToolWordsMode[] = ["tools", "commands"];
const COMMANDS = APP_TOOL_COMMANDS.map((def) => `${def.command} `);
const grants = {
  grant: () => ({ env: {}, path: [] }),
  grantAppTools: () => ({ env: {}, path: [] }),
};

/** The reader's first brief, its task filed in `filer`'s words. */
async function readerBrief(kind: Kind, filer: AppToolWordsMode, on: boolean): Promise<string> {
  if (kind === "assessment") {
    const h = await kept({ appToolCommands: () => on, taskCommands: grants });
    await repairTurn(h, async () => {
      h.forge.headSha = REPAIRED;
      await withAppToolWords(filer, () => h.declare(repair("unknown")));
    });
    await vi.waitFor(() => expect(h.reviewer.promptCalls).toHaveLength(1));
    return h.reviewer.promptCalls[0] ?? "";
  }
  const builder = fakeCrewmate();
  const reader = fakeCrewmate();
  const h = setup(builder, {
    crewmates: [reader],
    appToolCommands: () => on,
    taskCommands: grants,
  });
  seedProject(h.db, {
    id: "meterlab",
    name: "Meterlab",
    path: scratchDir("inf-brief-words-"),
    origin: "https://github.com/octo/meterlab.git",
    delivery: "queue-pr",
  });
  const first = await h.supervisor.intake.commission({
    title: "Load saved readings whole",
    intent: intentOf("a saved meter reading loses its unit"),
    repoId: "meterlab",
  });
  await vi.waitFor(() => expect(builder.promptCalls).toHaveLength(1));
  await endTurn(builder, first.taskId);
  vi.mocked(h.workspace.branchHead).mockResolvedValue("a".repeat(40));
  const key = h.tasks.get(first.taskId)?.key ?? first.taskId;
  await withAppToolWords(filer, () =>
    kind === "review"
      ? h.supervisor.intake.commissionReview(
          { title: "Review: Load saved readings whole", intent: intentOf("review it") },
          first.taskId,
        )
      : h.supervisor.intake.commission({
          title: "Load saved readings whole again",
          intent: intentOf("a saved meter reading loses its unit"),
          shape: { escalate_from: key },
        }),
  );
  await vi.waitFor(() => expect(reader.promptCalls).toHaveLength(1));
  return reader.promptCalls[0] ?? "";
}

it("briefs every reader in its own words, whoever filed it, across every bounded case", async () => {
  let cases = 0;
  for (const kind of KINDS)
    for (const filer of FILERS)
      for (const on of [false, true]) {
        cases++;
        const at = `${kind} filed in ${filer}, reader switch ${on ? "on" : "off"}`;
        const brief = await readerBrief(kind, filer, on);
        const named = DISTINCTIVE_BRIDGED_APP_TOOLS.filter((name) =>
          new RegExp(`\\b${name}\\b`).test(brief),
        );
        const commands = COMMANDS.filter((command) => brief.includes(command));
        expect(brief, at).not.toContain("{{tool:");
        expect(on ? named : commands, at).toEqual([]);
        // A repair assessment's own brief names no app tool, so only the
        // other two show which words their mentions took.
        if (kind !== "assessment") expect((on ? commands : named).length, at).toBeGreaterThan(0);
      }
  expect(cases).toBe(12);
});
