import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import {
  type ChangePresentation,
  type PresentationFile,
  presentationCardFiles,
} from "@shared/changePresentation";
import type { RequiredAction } from "@shared/requiredActions";
import { taskFilesOf } from "@shared/taskFiles";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  METER_RISK,
  SETTLE_MERGE,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { homeCardFileReads } from "../files/cardFileReads";
import { presentationCardBody, presentationMarkdown } from "../forge";
import { crewmateCardPicturesDir } from "../paths";
import { keepCardFiles } from "../pi/cardFiles";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { taskCardRowsWithHolds } from "../storage/cardHolds";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

/**
 * Outside issue #1076: after a merge, a required step went up on its own card
 * with none of the files its words named, while they stayed on the merged
 * task's closed merge card. The step's card now carries the files of the
 * merge card version the captain merged (docs/required-actions.md, "The
 * step's own card"), and a Save from it reads their kept copies.
 */

const HEAD = "5ca2d466ee21f9733827383f23df81f3874e0d10";
const PROFILE = "margin_top=12mm\nmargin_left=10mm\n";
const GUIDE =
  "# Printer profile\n\nCopy printer-profile.conf into the printer's settings folder.\n";

const STEP: RequiredAction = {
  id: "install-printer-profile",
  target: "the office printer's Mac",
  title: "Install the new printer profile",
  consequence: "Until then the printer keeps printing with the old margins.",
  instructions: [
    "Save printer-profile.conf and setup-guide.md.",
    "Copy printer-profile.conf into the printer's settings folder, as setup-guide.md says.",
  ],
  criterion: "A test page prints with the new margins.",
  prerequisites: [],
  completion: { kind: "manual", label: "I installed it" },
  whyOnlyYou: "Only you can reach the office printer's Mac.",
};

describe("a merged change's required step", () => {
  it("carries the merge card's files on its own card, and a Save from it reads them", async () => {
    const crewmate = fakeCrewmate();
    let story: ChangePresentation | undefined;
    // As ChangePresentations.completion answers it: the story's files ride the merge card.
    const completionPresentation = vi.fn(async (_taskId: string, revision: number) => {
      if (!story) throw new Error("No story yet");
      const files = presentationCardFiles(story);
      return {
        title: story.title,
        body: presentationCardBody(story),
        riskDeclaration: story.risk,
        requiredActions: story.requiredActions,
        pictures: story.pictures,
        ...(files.length ? { files } : {}),
        revision,
      };
    });
    const at = setup(crewmate, {
      checkCi: async () => "green",
      mergePullRequest: vi.fn(async () => ({ ok: true, text: "Merged #1 on GitHub." })),
      completionPresentation,
    });
    const { supervisor, tasks, specs, cardStore } = at;
    const { taskId } = await supervisor.intake.commission({
      title: "Ship the printer profile",
      intent: intentOf("ship the new printer profile"),
      shape: { rigor_ask: "quick" },
    });
    await tick();
    vi.spyOn(supervisor.facts, "taskDelivery").mockReturnValue("direct-pr");
    vi.spyOn(supervisor.facts, "taskAutonomy").mockReturnValue(false);

    const work = scratchDir("infinitary-step-files-work-");
    mkdirSync(join(work, "printer"));
    writeFileSync(join(work, "printer", "printer-profile.conf"), PROFILE);
    writeFileSync(join(work, "printer", "setup-guide.md"), GUIDE);
    const projectPaths = ["printer/printer-profile.conf", "printer/setup-guide.md"];
    const kept = await keepCardFiles(projectPaths, {
      worktree: work,
      dir: crewmateCardPicturesDir(at.paths, taskId),
      taskId,
      protectedPlaces: [],
    });
    const files: PresentationFile[] = kept.map(({ origin: _origin, ...file }, index) => ({
      ...file,
      project: projectPaths[index] as string,
      from: HEAD,
    }));
    story = {
      version: 1,
      taskId,
      revision: 1,
      destination: {
        host: "github.com",
        projectId: 1,
        fullName: "octo/printer",
        visibility: "private",
      },
      title: "The printer prints with the new margins",
      base: HEAD,
      head: HEAD,
      why: ["Printed pages lost their left edge."],
      whatChanged: ["A new printer profile sets the margins."],
      before: ["Pages lost their left edge."],
      after: ["Pages print whole once the profile is installed."],
      views: [],
      noPicture: "This changes a printer profile, not a view.",
      verification: ["The profile parses."],
      risk: METER_RISK,
      requiredActions: [STEP],
      unfinished: [],
      projectText: "",
      assets: [],
      pictures: [],
      files,
    };
    const region = presentationMarkdown(story, new Map(), "passed");
    const published = {
      revision: 1,
      head: HEAD,
      state: "confirmed" as const,
      region,
      regionHash: createHash("sha256").update(region).digest("hex"),
      number: 1,
    };
    tasks.delivery.updateChangePresentation(taskId, () => ({
      revisions: [story as ChangePresentation],
      receipts: [],
      publication: published,
      published,
    }));
    seedDelivery(tasks, taskId, { headSha: HEAD, prNumber: 1, ci: "green" });

    const emitCard = bindTool(EMIT_CARD_TOOL, specs[0] as CrewmateSpec);
    await emitCard.run({
      id: "printer-story",
      title: "The printer prints with the new margins",
      presentation: 1,
      actions: [{ id: "merge", effect: SETTLE_MERGE }],
      required_actions: [STEP],
    });
    crewmate.finishPrompt();
    await tick();
    const mergeCard = supervisor.cards
      .snapshot()
      .find(
        (card) =>
          card.taskId === taskId && card.actions.some((action) => action.effect?.kind === "merge"),
      ) as Card;
    expect(mergeCard.files?.map((file) => file.name)).toEqual([
      "printer-profile.conf",
      "setup-guide.md",
    ]);

    supervisor.cardActions.act(mergeCard.id, "merge");
    await vi.waitFor(() =>
      expect(tasks.get(taskId)).toMatchObject({ status: "done", closedReason: "merged" }),
    );
    await tick();
    const stepId = tasks.listOpen().find((row) => row.delivery?.captainAction)?.id as string;
    expect(supervisor.cards.presentRequiredAction(stepId)).toBe(true);
    const stepCard = supervisor.cards.snapshot().find((card) => card.taskId === stepId) as Card;

    // The merge card's own references, each once, as the captain saw them there.
    expect(stepCard.files).toEqual(mergeCard.files);
    expect(cardStore.get(stepCard.id)?.files).toEqual(mergeCard.files);
    expect(
      taskFilesOf(taskCardRowsWithHolds(cardStore, stepId)).files.map((row) => row.file.name),
    ).toEqual(["printer-profile.conf", "setup-guide.md"]);

    // A Save on the step's card reads each file's kept copy through that card.
    const reads = homeCardFileReads((id) => cardStore.get(id), at.paths, {
      setAsideThere: () => Promise.reject(new Error("No other computer holds these files.")),
      readThere: () => Promise.reject(new Error("No other computer holds these files.")),
      releaseThere: () => Promise.resolve(),
    });
    const saved = await Promise.all(
      (stepCard.files ?? []).map(async (file) => {
        const piece = await reads.piece(stepCard.id, file.id, 0);
        return Buffer.from(piece.data, "base64").toString("utf8");
      }),
    );
    expect(saved).toEqual([PROFILE, GUIDE]);
    await reads.close();
  });
});
