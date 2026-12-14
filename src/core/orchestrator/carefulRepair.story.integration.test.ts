import { createHash } from "node:crypto";
import { type ForgeChange, presentationContentHash, presentationMarkdown } from "@core/forge";
import type { ChangePresentation } from "@shared/changePresentation";
import { expect, it, vi } from "vitest";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { original, repaired, saved } from "../../../tests/helpers/savedStory";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { CompletionOffer } from "../storage/taskRecords";
import {
  currentCarefulApproval,
  recordCarefulApproval,
  recordCarefulRepair,
  requireRepairAttestation,
} from "./carefulRepair";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

it.each(["historical proof", "checks that name the record", "a check that asked for it"] as const)(
  "refreshes a kept repair only when its saved proof matches the project's rule: %s",
  async (requirement) => {
    // INF-10745: an earlier review can be cited but cannot attest the repaired version.
    // INF-11397: a project whose check files only name the record (as this
    // project's own Careful review check does) still refreshes the repair
    // without a review; only a check that asked this story for it holds.
    const at = await saved();
    const id = "ab12cd34";
    const read = () => at.tasks.get(id)!;
    const record = read();
    const story: ChangePresentation = {
      ...at.story,
      version: 2,
      title: at.forge.change?.title ?? at.story.title,
      checked: [
        { check: "Read the manual", result: "The change does not affect a running surface." },
      ],
      validationRows: [],
    };
    const region = presentationMarkdown(story, new Map(), "passed");
    const published = {
      revision: 1,
      head: original,
      state: "confirmed" as const,
      region,
      regionHash: createHash("sha256").update(region).digest("hex"),
      contentHash: presentationContentHash(story),
      number: 23,
    };
    at.tasks.delivery.updateChangePresentation(id, () => ({
      revisions: [story],
      receipts: [],
      published,
      publication: published,
      ...(requirement === "a check that asked for it" ? { pipelineRecord: true } : {}),
    }));
    at.forge.change = { ...(at.forge.change as ForgeChange), body: region };
    const offer: CompletionOffer = {
      cardId: "card-ready",
      offerId: "offer-ready",
      headSha: original,
      prNumber: 23,
      destination: {
        repoId: record.repoId!,
        branch: record.branch,
        origin: "https://github.com/x/y.git",
      },
      presentationRevision: 1,
      at: 20,
    };
    at.tasks.updateFields(id, { policies: { rigor: "reviewed" } }, "firstmate");
    seedDelivery(at.tasks, id, {
      prBase: "main",
      reviewSha: original,
      reviewVerdict: "pass",
      completionOffers: [offer],
      liveValidation: noSurfaceProof(original),
    });
    recordCarefulApproval(at.tasks, read(), offer, 21);
    recordCarefulRepair(at.tasks, read(), currentCarefulApproval(read())!, {
      fromHead: original,
      toHead: repaired,
      newBase: "ad3ec369c74c6dcacb7735f12138f37802e35fa3",
      impact: "none",
      changedPaths: [],
      evidence: "Compared the manual change before and after bringing its branch up to date.",
      validation: "Read the manual and checked the changed section again.",
      generation: 1,
      at: 30,
    });
    at.forge.change = { ...(at.forge.change as ForgeChange), headSha: repaired };
    if (requirement === "a check that asked for it")
      requireRepairAttestation(at.tasks, read(), currentCarefulApproval(read())!, repaired);
    Object.assign(at.forge, {
      checksReadRecord: async () => requirement !== "historical proof",
    });
    const refresh = () =>
      at.presentations.refreshConflictOnly(
        id,
        original,
        repaired,
        at.forge,
        record.branch,
        story.title,
      );
    if (requirement === "a check that asked for it") {
      await expect(refresh()).rejects.toThrow("current-version Careful attestation");
      expect(at.update).not.toHaveBeenCalled();
      expect(at.tasks.delivery.changePresentation(id)?.published?.head).toBe(original);
    } else {
      await refresh();
      expect(at.update).toHaveBeenCalledTimes(1);
      const latest = at.tasks.delivery.changePresentation(id)?.revisions.at(-1);
      expect(latest?.head).toBe(repaired);
      expect(latest?.liveValidation?.head).toBe(original);
      expect(latest?.liveValidation?.verdict).toBeUndefined();
      expect(at.forge.change?.body).toContain(
        `earlier validation record is for ${original.slice(0, 7)}`,
      );
      expect(at.forge.change?.body).not.toContain("no-mistakes-pipeline-attestation");
    }
  },
);
