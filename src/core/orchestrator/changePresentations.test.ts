import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  type ChangePresentationDraft,
  presentationRecoverySchema,
} from "@shared/changePresentation";
import type { LiveValidation } from "@shared/liveValidation";
import { RISK_DIMENSIONS } from "@shared/risk";
import { describe, expect, it, vi } from "vitest";
import { DEMO_POSTER, DEMO_RECORDING, GIF_DEMO_RECORDING } from "../../../tests/e2e/demoFixtures";
import { MAP_DATA } from "../../../tests/helpers/architectureMap";
import {
  arrange,
  BRANCH,
  HEAD,
  reconcileDescription,
  risk,
  TASK,
} from "../../../tests/helpers/changePresentationsHarness";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import {
  AttachmentUploadError,
  type Forge,
  type ForgeChange,
  ForgeWriteError,
  NO_MISTAKES_ATTESTATION_PREFIX,
  NO_MISTAKES_SIGNATURE,
  presentationLines,
  presentationMarkdown,
  readPresentationRegion,
} from "../forge";
import { presentationMarkdownText } from "../forge/presentation";
import { stageChangePresentation } from "../pi/changePresentation";
import { recordValidation } from "../tasks/liveValidation";
import { GITHUB_STORY_BODY_LIMIT } from "./changePresentations";

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
/** The story texts the app saved as written, by which it finds its story (INF-7476). */
const written = (at: Awaited<ReturnType<typeof arrange>>) => {
  const ledger = at.tasks.delivery.changePresentation(TASK);
  return [ledger?.publication?.region, ledger?.published?.region];
};
/** A person's edit inside the story: the app finds it between the story's first and last lines. */
const editInside = (body: string) =>
  body.replace("Both views show the same evidence", "Both views show a person's evidence");
/** A person's edit of the story's first line: the app still finds the story by its lines in order. */
const editFirstLine = (body: string) => body.replace("## Why", "## Why, as a person put it");

describe("saved change publication", () => {
  // INF-467 submitted answers: short typed parts, with instruction-only version hygiene.
  it("keeps selected item counts typed and prose judgments with the author (INF-467, captain reach ruling)", async () => {
    const at = await arrange();
    const root = { taskId: TASK, worktree: at.worktree, dir: at.media };
    await expect(stageChangePresentation({ ...at.draft, checked: [] }, root)).rejects.toThrow();
    await expect(
      stageChangePresentation({ ...at.draft, checked: Array(7).fill(at.draft.checked[0]) }, root),
    ).rejects.toThrow();
    // The captain's 2026-10-19 reach ruling leaves brevity to the author,
    // not a character threshold the host invented for a sentence.
    const why = [
      "The pull request and its completion card should present the same inspected evidence, without asking the reader to work through repeated command transcripts. The shorter reading should keep the comparison visible while leaving the full verification available for a reader who opens the details.",
    ];
    const staged = await stageChangePresentation(
      { ...at.draft, why, verification: [`The inspected code is ${HEAD}.`] },
      root,
    );
    expect(staged.verification).toEqual([`The inspected code is ${HEAD}.`]);
    await expect(at.service.prepare(TASK, staged, at.forge)).resolves.toBe(1);
    expect(at.tasks.delivery.changePresentation(TASK)?.revisions[0]?.why).toEqual(why);
    await expect(
      at.service.publish(TASK, 1, at.forge, BRANCH, "fix: a different name"),
    ).rejects.toThrow("saved title");
    expect(at.upload).not.toHaveBeenCalled();
  });

  it("INF-125: preserves an approved prerequisite draft through the saved-story publisher", async () => {
    const at = await arrange();
    const revision = await at.prepare();
    const beforePublish = vi.fn((head: string) => {
      expect(head).toBe(HEAD);
      at.order.push("authority");
    });
    const change = await at.service.publish(
      TASK,
      revision,
      at.forge,
      BRANCH,
      "feat: share the change story",
      "pending",
      undefined,
      undefined,
      { draft: true, beforePublish },
    );
    expect(beforePublish).toHaveBeenCalledTimes(1);
    expect(at.order[0]).toBe("authority");
    expect(at.open).toHaveBeenCalledWith(expect.objectContaining({ draft: true }));
    expect(change.draft).toBe(true);
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.revision).toBe(revision);
  });

  it("INF-125: an expired prerequisite permission stops the story before any upload or opening", async () => {
    const at = await arrange();
    const revision = await at.prepare();
    await expect(
      at.service.publish(
        TASK,
        revision,
        at.forge,
        BRANCH,
        "feat: share the change story",
        "pending",
        undefined,
        undefined,
        {
          draft: true,
          beforePublish: () => {
            throw new Error("The prerequisite permission expired.");
          },
        },
      ),
    ).rejects.toThrow("permission expired");
    expect(at.upload).not.toHaveBeenCalled();
    expect(at.open).not.toHaveBeenCalled();
    expect(at.tasks.delivery.changePresentation(TASK)?.publication).toBeUndefined();
  });

  // INF-285 F3: the complete rendered description must fit before any upload.
  it("refuses a valid story whose escaped Markdown exceeds GitHub's body limit before uploading", async () => {
    const at = await arrange();
    const staged = await stageChangePresentation(
      {
        ...at.draft,
        verification: Array.from(
          { length: 12 },
          (_, index) => `${index + 1}. ${"Compare <before> & <after> in [the view]. ".repeat(90)}`,
        ),
      },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    await at.service.prepare(TASK, staged, at.forge);
    await expect(at.publish()).rejects.toThrow(/65,536/);
    expect(at.upload).not.toHaveBeenCalled();
    expect(at.open).not.toHaveBeenCalled();
    expect(at.tasks.delivery.changePresentation(TASK)?.publication).toBeUndefined();
  });

  it.each([false, true])(
    "counts surrounding human text before replacement uploads (edited story: %s)",
    async (editedMarkers) => {
      const at = await arrange();
      await at.prepare();
      const previous = await at.publish();
      const poster = DEMO_POSTER.bytes;
      if (!poster) throw new Error("The fixture needs its inspected poster");
      writeFileSync(join(at.worktree, "next.png"), poster);
      const next = await stageChangePresentation(
        {
          ...at.draft,
          verification: Array.from({ length: 3 }, () =>
            "The next view includes the inspected recording poster. ".repeat(50),
          ),
          views: at.draft.views.map((view) => ({
            ...view,
            after: view.after.map((media) => ({ ...media, path: "next.png" })),
          })),
        },
        { taskId: TASK, worktree: at.worktree, dir: at.media },
      );
      const revision = await at.service.prepare(TASK, next, at.forge);
      const oldBody = previous.body ?? "";
      const note = `Human release notes: ${"Keep this detail. ".repeat(3300)}`;
      const body = `${note}\n${editedMarkers ? editFirstLine(oldBody) : oldBody}`;
      // The already-published description fits; adding the replacement story does not.
      expect(body.length).toBeLessThanOrEqual(GITHUB_STORY_BODY_LIMIT);
      at.change = { ...previous, body };
      at.upload.mockClear();
      await expect(
        at.publish(
          revision,
          editedMarkers
            ? { replaceRegion: readPresentationRegion(body, TASK, written(at)) }
            : undefined,
        ),
      ).rejects.toThrow(/65,536/);
      expect(at.upload).not.toHaveBeenCalled();
      expect(at.update).not.toHaveBeenCalled();
      expect(at.change.body).toBe(body);
      expect(at.tasks.delivery.changePresentation(TASK)?.published?.revision).toBe(1);
    },
  );

  // INF-285 F3: count project text and actual Markdown expansion at the exact host boundary.
  it.each([0, 1])(
    "checks the complete rendered opening at the body limit plus %s characters",
    async (extra) => {
      const at = await arrange();
      const staged = {
        ...at.staged,
        verification: Array.from({ length: 10 }, () =>
          "Compare <before> & <after> in [the view]. ".repeat(90),
        ),
        projectText: "",
      };
      await at.service.prepare(TASK, staged, at.forge);
      const story = at.tasks.delivery.changePresentation(TASK)?.revisions[0];
      if (!story) throw new Error("Missing prepared story");
      const url = "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-f0e5581165b2";
      const region = presentationMarkdown(
        story,
        new Map(story.assets.map((asset) => [asset.id, url])),
        "pending",
      );
      const projectText = "Release notes: ".padEnd(
        GITHUB_STORY_BODY_LIMIT - region.length - 2 + extra,
        ".",
      );
      const revision = await at.service.prepare(TASK, { ...staged, projectText }, at.forge);
      if (extra) {
        await expect(at.publish(revision)).rejects.toThrow(/65,536/);
        expect(at.upload).not.toHaveBeenCalled();
        expect(at.open).not.toHaveBeenCalled();
      } else {
        const published = await at.publish(revision);
        expect(published.body).toHaveLength(GITHUB_STORY_BODY_LIMIT);
        expect(published.body?.startsWith(projectText)).toBe(true);
        for (const upload of at.upload.mock.results) {
          const receipt = await upload.value;
          expect(published.body).toContain(receipt.url);
        }
        expect(at.tasks.delivery.changePresentation(TASK)?.published?.revision).toBe(revision);
      }
    },
  );

  it("rechecks the description when a person adds text during upload (INF-285 F3)", async () => {
    const at = await arrange();
    await at.prepare();
    const previous = await at.publish();
    const poster = DEMO_POSTER.bytes;
    if (!poster) throw new Error("The fixture needs its inspected poster");
    writeFileSync(join(at.worktree, "next.png"), poster);
    const next = await stageChangePresentation(
      {
        ...at.draft,
        views: at.draft.views.map((view) => ({
          ...view,
          after: view.after.map((media) => ({ ...media, path: "next.png" })),
        })),
      },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    const revision = await at.service.prepare(TASK, next, at.forge);
    const send = at.upload.getMockImplementation();
    if (!send) throw new Error("Missing upload implementation");
    at.upload.mockImplementationOnce(async () => {
      at.change = {
        ...previous,
        body: `${"A person's new notes. ".repeat(3300)}\n${previous.body}`,
      };
      return send();
    });
    await expect(at.publish(revision)).rejects.toThrow(/65,536/);
    expect(at.update).not.toHaveBeenCalled();
    expect(at.change?.body).toContain("A person's new notes.");
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.revision).toBe(1);
  });

  it("opens only after every upload and uses the same ordered views, words and risks on the card", async () => {
    const at = await arrange();
    expect(await at.prepare()).toBe(1);
    await expect(at.service.completion(TASK, 1, HEAD)).rejects.toThrow(/must be published/);
    const change = await at.publish();
    expect(at.order).toEqual(["upload", "upload", "open"]);
    const card = await at.service.completion(TASK, 1, HEAD);
    for (const heading of ["Why", "What changed", "Before and after", "Checked"]) {
      expect(change.body).toContain(`## ${heading}`);
      expect(card.body).toContain(`<h3>${heading}</h3>`);
    }
    expect(change.body).not.toContain("Checks are pending");
    expect(change.body).not.toContain("Story 1");
    expect(card.body).not.toContain("Story 1");
    expect(card.riskDeclaration).toEqual(at.draft.risk);
    expect(card.requiredActions).toEqual(at.draft.requiredActions);
    expect(card.pictures.map((picture) => picture.alt)).toEqual(
      at.draft.views.flatMap((view) => [...view.before, ...view.after].map((entry) => entry.alt)),
    );
    expect(change.body).not.toContain(at.root);
    expect(change.body).not.toContain("app-frame:");
    const headings = ["Why", "What changed", "Before and after", "Checked"];
    expect(headings.map((heading) => change.body?.indexOf(`## ${heading}`))).toEqual(
      headings
        .map((heading) => change.body?.indexOf(`## ${heading}`))
        .sort((a, b) => Number(a) - Number(b)),
    );
    expect(headings.map((heading) => card.body.indexOf(`<h3>${heading}</h3>`))).toEqual(
      headings.map((heading) => card.body.indexOf(`<h3>${heading}</h3>`)).sort((a, b) => a - b),
    );
    for (const words of [
      ...at.draft.why,
      ...at.draft.whatChanged,
      ...at.draft.before,
      ...at.draft.after,
      ...at.draft.verification,
    ]) {
      expect(card.body).toContain(words);
      expect(change.body).toContain(words.replaceAll(".", "\\."));
    }
    for (const dimension of RISK_DIMENSIONS) {
      expect(change.body).toContain(at.draft.risk[dimension].why.replaceAll(".", "\\."));
      expect(card.riskDeclaration[dimension]).toEqual(at.draft.risk[dimension]);
    }
  });

  it("carries adjacent New pictures, requirements and unfinished work in both outputs", async () => {
    const at = await arrange();
    const view = at.draft.views[0];
    if (!view) throw new Error("No comparison fixture");
    const requirement = {
      id: "update-computer",
      target: "The work computer",
      title: "Update Infinitary",
      consequence: "The new story needs the matching app version.",
      whyOnlyYou: "The work computer is disconnected and the crew cannot reach its updater.",
      instructions: ["Install the matching app."],
      criterion: "The computer shows the new version.",
      prerequisites: [],
      completion: { kind: "manual" as const, label: "Updated" },
    };
    const staged = await stageChangePresentation(
      {
        ...at.draft,
        views: [
          {
            ...view,
            kind: "new",
            layout: "adjacent",
            before: [],
            after: [...view.before.map((media) => ({ ...media, faults: [] })), ...view.after],
          },
        ],
        requiredActions: [requirement],
        unfinished: ["GitLab follows separately."],
      },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    await at.service.prepare(TASK, staged, at.forge);
    const change = await at.publish();
    const card = await at.service.completion(TASK, 1, HEAD);
    expect(change.body?.match(/<td width="50%">/g)).toHaveLength(2);
    // INF-706: the adjacent new view is one table headed New, its two pictures in one row.
    expect(card.body.match(/<th [^>]*colspan="2">.*?New<\/span><\/th>/g)).toHaveLength(1);
    expect(card.body.match(/<td /g)).toHaveLength(2);
    expect(change.body).toContain("### New: Completion story");
    expect(card.requiredActions).toEqual([requirement]);
    expect(change.body).toContain(requirement.title);
    expect(change.body).toContain(requirement.criterion.replaceAll(".", "\\."));
    expect(change.body).toContain("GitLab follows separately");
    expect(card.body).toContain("GitLab follows separately");
    expect(at.upload).toHaveBeenCalledTimes(2);
  });

  it("keeps successful receipts through a real database reopen after partial failure", async () => {
    const at = await arrange();
    await at.prepare();
    at.upload.mockImplementationOnce(async () => ({
      url: "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-000000000001",
    }));
    at.upload.mockRejectedValueOnce(new AttachmentUploadError("failed", "permission", "No access"));
    await expect(at.publish()).rejects.toThrow("No access");
    expect(at.open).not.toHaveBeenCalled();
    at.restart();
    await at.publish();
    expect(at.upload).toHaveBeenCalledTimes(3);
    expect(
      at.tasks.delivery.changePresentation(TASK)?.receipts.map((receipt) => receipt.state),
    ).toEqual(["confirmed", "confirmed"]);
  });

  it("never resends an uncertain attachment after restart and never opens a partial PR", async () => {
    const at = await arrange();
    await at.prepare();
    at.upload.mockRejectedValueOnce(
      new AttachmentUploadError("uncertain", "refused", "Lost reply"),
    );
    await expect(at.publish()).rejects.toThrow("Lost reply");
    at.restart();
    await expect(at.publish()).rejects.toThrow(/may already exist/);
    expect(at.upload).toHaveBeenCalledTimes(1);
    expect(at.open).not.toHaveBeenCalled();
  });

  it("reconciles a possibly successful PR write by reading it, not by opening another", async () => {
    const at = await arrange();
    await at.prepare();
    const send = at.open.getMockImplementation();
    at.open.mockImplementationOnce(async (input) => {
      await send?.(input);
      throw new Error("Reply lost after opening");
    });
    await expect(at.publish()).rejects.toThrow(/Reply lost/);
    at.restart();
    const found = await at.publish();
    expect(found.number).toBe(1);
    expect(at.open).toHaveBeenCalledTimes(1);
    expect(at.upload).toHaveBeenCalledTimes(2);
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.state).toBe("confirmed");
  });

  it("reconciles an earlier write after a later push without treating its story as current (INF-92)", async () => {
    const at = await arrange();
    await at.prepare();
    const send = at.open.getMockImplementation();
    at.open.mockImplementationOnce(async (input) => {
      await send?.(input);
      throw new Error("Reply lost after opening");
    });
    await expect(at.publish()).rejects.toThrow("Reply lost");
    const nextHead = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
    if (!at.change) throw new Error("The first write did not reach the host");
    at.change = { ...at.change, headSha: nextHead };
    at.setHead(nextHead);
    at.restart();
    await expect(at.publish()).resolves.toMatchObject({ headSha: nextHead, number: 1 });
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.head).toBe(HEAD);
    await expect(at.service.completion(TASK, 1, nextHead)).rejects.toThrow(/must be published/);
    await at.service.prepare(
      TASK,
      {
        ...at.staged,
        head: nextHead,
        views: at.staged.views.map((view) => ({
          ...view,
          after: view.after.map((media) => ({
            ...media,
            applicability: "The captured view is unchanged by this publication-only correction.",
          })),
        })),
      },
      at.forge,
    );
    await at.publish(2);
    expect(at.open).toHaveBeenCalledTimes(1);
    expect(at.upload).toHaveBeenCalledTimes(2);
    expect(at.update).toHaveBeenCalledTimes(1);
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.head).toBe(nextHead);
  });

  it("reuses confirmed uploads after a definite PR refusal without pretending it was an uncertain send", async () => {
    const at = await arrange();
    await at.prepare();
    at.open.mockRejectedValueOnce(
      new ForgeWriteError("failed", "permission", "GitHub refused the opening."),
    );
    await expect(at.publish()).rejects.toThrow(/refused the opening/);
    expect(at.tasks.delivery.changePresentation(TASK)?.publication).toBeUndefined();
    at.restart();
    await at.publish();
    expect(at.open).toHaveBeenCalledTimes(2);
    expect(at.upload).toHaveBeenCalledTimes(2);
  });

  it("does not treat an absent PR as proof that an uncertain write failed", async () => {
    const at = await arrange();
    await at.prepare();
    at.open.mockRejectedValueOnce(new Error("Lost response"));
    await expect(at.publish()).rejects.toThrow();
    at.restart();
    await expect(at.publish()).rejects.toThrow(/absence is not proof/);
    expect(at.open).toHaveBeenCalledTimes(1);
  });

  it("keeps surrounding human text during a whole-story replacement and refuses edits inside it", async () => {
    const at = await arrange();
    await at.prepare();
    await at.publish();
    if (!at.change) throw new Error("Missing opened change");
    at.change = { ...at.change, body: `Human introduction\n\n${at.change.body}\n\nHuman footnote` };
    const next = {
      ...at.staged,
      after: ["The revised description keeps the human introduction and footnote."],
    };
    await at.service.prepare(TASK, next, at.forge);
    await at.publish(2);
    expect(at.change?.body).toMatch(/^Human introduction/);
    expect(at.change?.body).toMatch(/Human footnote$/);
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.revision).toBe(2);
    expect(at.change?.body).not.toContain("Story 1");
    expect(at.upload).toHaveBeenCalledTimes(2);
    if (!at.change) throw new Error("Missing updated change");
    at.change = { ...at.change, body: at.change.body?.replace("## Why", "## My edits") };
    await at.service.prepare(TASK, next, at.forge);
    await expect(at.publish(3)).rejects.toThrow(/Someone edited/);
    expect(at.update).toHaveBeenCalledTimes(1);
  });

  it("keeps the last complete story while replacement evidence is unavailable", async () => {
    const at = await arrange();
    await at.prepare();
    await at.publish();
    const previous = at.change?.body;
    await at.service.prepare(TASK, { ...at.staged, after: ["A revised account."] }, at.forge);
    const asset = at.staged.assets[0];
    if (!asset) throw new Error("No fixture asset");
    rmSync(join(at.media, asset.file));
    await expect(at.publish(2)).rejects.toThrow();
    expect(at.change?.body).toBe(previous);
    await expect(at.service.completion(TASK, 2, HEAD)).rejects.toThrow(/must be published/);
  });

  // INF-3672: a merge card whose story keeps an earlier revision's Before
  // picture failed on a missing file once the app's stored copy was gone.
  it("copies a kept Before picture again when its stored copy is gone, or says what to do (INF-3672)", async () => {
    const at = await arrange();
    await at.prepare();
    await at.publish();
    // The first merge card keeps its own copies of both pictures.
    const first = await at.service.completion(TASK, 1, HEAD);
    const earlier = join(at.media, `${first.pictures[0]?.id}.webp`);
    const revise = async (after: string) =>
      at.service.prepare(
        TASK,
        await stageChangePresentation(
          { ...at.draft, after: [after] },
          { taskId: TASK, worktree: at.worktree, dir: at.media },
        ),
        at.forge,
      );
    await at.publish(await revise("The revised account keeps the original Before picture."));
    const story = at.tasks.delivery.changePresentation(TASK)?.revisions.at(-1);
    const before = story?.assets.find((asset) => asset.id === story.views[0]?.before[0]?.asset);
    if (!story || !before) throw new Error("Missing the kept Before picture");
    expect(story.revision).toBe(2);
    rmSync(join(at.media, before.file));

    const card = await at.service.completion(TASK, 2, HEAD);
    expect(card.body).toContain("The existing dark completion view");
    expect(readFileSync(join(at.media, before.file))).toEqual(readFileSync(earlier));
    expect(sha256(readFileSync(join(at.media, before.file)))).toBe(before.uploadSha256);

    for (const name of readdirSync(at.media))
      if (sha256(readFileSync(join(at.media, name))) === before.uploadSha256)
        rmSync(join(at.media, name));
    await expect(at.service.completion(TASK, 2, HEAD)).rejects.toThrow(
      "The app's stored copy of the Before picture for Completion story is gone, and no identical copy is left. Prepare the story again naming that picture's original file.",
    );
    // The original file still passes the kept Before comparison.
    const revision = await revise("The account prepared again from the original picture.");
    await at.publish(revision);
    await expect(at.service.completion(TASK, revision, HEAD)).resolves.toMatchObject({
      title: at.draft.title,
    });
  });

  it("refuses changed code or audience before publishing, including a change during upload", async () => {
    const at = await arrange();
    await at.prepare();
    at.setVisibility("private");
    await expect(at.publish()).rejects.toThrow(/audience changed/);
    expect(at.upload).not.toHaveBeenCalled();
    at.setVisibility("public");
    at.upload.mockImplementationOnce(async () => {
      at.setHead("c".repeat(40));
      return {
        url: "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-000000000001",
      };
    });
    await expect(at.publish()).rejects.toThrow(/code changed/);
    expect(at.open).not.toHaveBeenCalled();
  });

  it("refuses altered retained bytes even when the path still exists", async () => {
    const at = await arrange();
    await at.prepare();
    const asset = at.staged.assets[0];
    if (!asset) throw new Error("No fixture asset");
    writeFileSync(join(at.media, asset.file), "changed bytes");
    // INF-125: a refused preflight must not consume prerequisite authority.
    const beforePublish = vi.fn();
    await expect(
      at.service.publish(
        TASK,
        1,
        at.forge,
        BRANCH,
        "feat: share the change story",
        "pending",
        undefined,
        undefined,
        { draft: true, beforePublish },
      ),
    ).rejects.toThrow(/changed after inspection/);
    expect(beforePublish).not.toHaveBeenCalled();
    expect(at.upload).not.toHaveBeenCalled();
  });

  it.each(["remote picture", "GIF recording"] as const)(
    "removes only new staging copies after rejecting a %s (INF-228 F3)",
    async (kind) => {
      const at = await arrange();
      const selected = at.draft.views[0]?.after[0];
      if (!selected || !DEMO_POSTER.bytes) throw new Error("Missing fixture media");
      mkdirSync(join(at.worktree, "shots"), { recursive: true });
      writeFileSync(join(at.worktree, GIF_DEMO_RECORDING.path), GIF_DEMO_RECORDING.bytes);
      writeFileSync(join(at.worktree, DEMO_POSTER.path), DEMO_POSTER.bytes);
      const previous = readdirSync(at.media).sort();
      const after =
        kind === "remote picture"
          ? [
              selected,
              {
                ...selected,
                path: "https://github.com/user-attachments/assets/8cd18b3d-4c7d-469b-bf18-0db749213313",
              },
            ]
          : [{ ...selected, path: GIF_DEMO_RECORDING.path, poster: DEMO_POSTER.path }];
      await expect(
        stageChangePresentation(
          {
            ...at.draft,
            views: [
              { id: "refused", caption: "Selected evidence", kind: "new", before: [], after },
            ],
          },
          { taskId: TASK, worktree: at.worktree, dir: at.media },
        ),
      ).rejects.toThrow(kind === "remote picture" ? /contained local files/ : /inspected MP4/);
      expect(readdirSync(at.media).sort()).toEqual(previous);
      expect(readFileSync(join(at.worktree, GIF_DEMO_RECORDING.path))).toEqual(
        GIF_DEMO_RECORDING.bytes,
      );
      expect(readFileSync(join(at.worktree, DEMO_POSTER.path))).toEqual(DEMO_POSTER.bytes);
    },
  );

  // The approved Advanced architecture plan: "A crewmate's merge card in a
  // mapped project draws the live change view, and its pull request shows a
  // picture of it." The data block is this project's own map files with a
  // comparison read from its history, as the skill has a crewmate fill it.
  it("draws a map view's change view live on the merge card and shows its picture in the pull request", async () => {
    const at = await arrange();
    const block = {
      maps: MAP_DATA.maps,
      counts: MAP_DATA.counts,
      compare: [{ ...MAP_DATA.compare[0], label: "This pull request" }],
      open: { at: "src/core", changes: 0 },
    };
    writeFileSync(join(at.worktree, "map-data.json"), JSON.stringify(block, null, 2));
    copyFileSync(
      resolve("release-notes/pictures/advanced-architecture-dark.webp"),
      join(at.worktree, "map.webp"),
    );
    const caption = "What this change moves on the map";
    const alt = "The core's map with the crew box tagged changed";
    const story = {
      ...at.draft,
      views: [],
      noPicture: "The turn's states are internal; nothing on screen changes.",
    };
    const mapView = {
      id: "map",
      caption,
      kind: "changed" as const,
      map: "map-data.json",
      before: [],
      after: [{ path: "map.webp", alt, captureHead: HEAD, inspected: true as const, faults: [] }],
    };
    const root = { taskId: TASK, worktree: at.worktree, dir: at.media };
    await at.service.prepare(
      TASK,
      await stageChangePresentation({ ...story, views: [mapView] }, root),
      at.forge,
    );
    const change = await at.publish();
    const card = await at.service.completion(TASK, 1, HEAD);

    // The pull request, which cannot run the part, shows the picture under the caption.
    expect(at.upload).toHaveBeenCalledTimes(1);
    expect(change.body).toContain(
      `### ${caption}\n\n![${alt}](https://github.com/user-attachments/assets/`,
    );
    expect(change.body).not.toContain("data-map");
    // The card draws the part the app ships, its block the author's map packed as the part reads it.
    const packed = card.body.match(
      /<script type="application\/json" data-map data-packed>\n([A-Za-z0-9+/=]+)\n<\/script>/,
    )?.[1];
    expect(packed && JSON.parse(inflateRawSync(Buffer.from(packed, "base64")).toString())).toEqual(
      block,
    );
    expect(card.body).toContain('<svg role="application"');
    expect(card.body.indexOf(caption)).toBeLessThan(card.body.indexOf("data-map"));
    expect(card.body).toContain("data-inf-no-picture");

    // A single map file is the likely wrong file: the part needs the whole block.
    writeFileSync(join(at.worktree, "one-map.json"), JSON.stringify(MAP_DATA.maps["src/core"]));
    await expect(
      stageChangePresentation({ ...story, views: [{ ...mapView, map: "one-map.json" }] }, root),
    ).rejects.toThrow(/not a single map file/);
  });

  it("permits a no-picture story only with its explicit reason", async () => {
    const at = await arrange();
    await expect(
      stageChangePresentation(
        { ...at.draft, views: [] },
        { taskId: TASK, worktree: at.worktree, dir: at.media },
      ),
    ).rejects.toThrow(
      /needs Before and After pictures of each view a person sees change.*only a change no person sees gives a no-picture reason/,
    );
    const noPicture = await stageChangePresentation(
      {
        ...at.draft,
        views: [],
        noPicture: "This change affects internal upload recovery, not a visible view.",
      },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    await at.service.prepare(TASK, noPicture, at.forge);
    await at.publish();
    expect(at.upload).not.toHaveBeenCalled();
    expect((await at.service.completion(TASK, 1, HEAD)).body).toContain("data-inf-no-picture");
  });
});

// INF-1793: Careful counts as no-mistakes; the app writes the one live attestation.
// INF-7476, the captain's answer A: "Only where the project's checks read it, with no new setting".
describe("no-mistakes' attestation on a Careful story", () => {
  const attested = (body: string | undefined) => {
    const text = body ?? "";
    const start = text.indexOf(NO_MISTAKES_ATTESTATION_PREFIX);
    if (start < 0) return undefined;
    const from = start + NO_MISTAKES_ATTESTATION_PREFIX.length;
    return JSON.parse(text.slice(from, text.indexOf(" -->", from))) as { head_sha: string };
  };
  const publish = (
    at: Awaited<ReturnType<typeof arrange>>,
    revision: number,
    covered: string[],
    checksRead = true,
    record?: true,
  ) => {
    at.forge.checksReadRecord = async () => checksRead;
    return at.service.publish(
      TASK,
      revision,
      at.forge,
      BRANCH,
      "feat: share the change story",
      "pending",
      undefined,
      undefined,
      { attests: (head) => covered.includes(head), ...(record ? { record } : {}) },
    );
  };

  it("makes a quoted attestation in the project's words inert, so the check reads the app's own", async () => {
    const at = await arrange();
    // A contributor template that quotes another PR's attestation, as no-mistakes' own docs do.
    const quoted = `Closes #24\n\n${NO_MISTAKES_ATTESTATION_PREFIX}{"head_sha":"0000000000000000000000000000000000000000","steps":[]} -->`;
    const staged = await stageChangePresentation(
      { ...at.draft, projectText: quoted },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    await at.service.prepare(TASK, staged, at.forge);
    await publish(at, 1, [HEAD]);
    const body = at.change?.body ?? "";
    expect(body).toContain(NO_MISTAKES_SIGNATURE);
    expect(body.split(NO_MISTAKES_ATTESTATION_PREFIX)).toHaveLength(2);
    expect(attested(body)?.head_sha).toBe(HEAD);
    expect(body).toContain("Closes #24");
    expect(readPresentationRegion(body, TASK, written(at))).toBe(
      at.tasks.delivery.changePresentation(TASK)?.published?.region,
    );
  });

  it("writes no record where the project's checks do not read it, and one once a crewmate asks", async () => {
    const at = await arrange();
    await at.prepare();
    await publish(at, 1, [HEAD], false);
    expect(at.change?.body).not.toContain("<!--");
    expect(at.change?.body).not.toContain(NO_MISTAKES_SIGNATURE);
    // A failed check kept outside the project's files asks for it; the ask holds for later rewrites.
    await at.service.prepare(TASK, at.staged, at.forge);
    await publish(at, 2, [HEAD], false, true);
    expect(attested(at.change?.body)?.head_sha).toBe(HEAD);
    await at.service.prepare(TASK, at.staged, at.forge);
    await publish(at, 3, [HEAD], false);
    expect(attested(at.change?.body)?.head_sha).toBe(HEAD);
  });

  it("writes no record on a crewmate's ask while the records do not cover the version", async () => {
    const at = await arrange();
    await at.prepare();
    await publish(at, 1, [], false, true);
    expect(at.change?.body).not.toContain(NO_MISTAKES_SIGNATURE);
  });

  it("leaves both lines off until Careful's records cover a later push, then names that version", async () => {
    const at = await arrange();
    await at.prepare();
    await publish(at, 1, [HEAD]);
    expect(attested(at.change?.body)?.head_sha).toBe(HEAD);
    const pushed = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
    at.setHead(pushed);
    at.change = { ...(at.change as ForgeChange), headSha: pushed };
    const repaired = {
      ...at.staged,
      head: pushed,
      views: at.staged.views.map((view) => ({
        ...view,
        after: view.after.map((media) => ({
          ...media,
          applicability: "The CI repair leaves the captured view unchanged.",
        })),
      })),
    };
    await at.service.prepare(TASK, repaired, at.forge);
    await publish(at, 2, [HEAD]);
    expect(at.change?.body).not.toContain(NO_MISTAKES_SIGNATURE);
    expect(attested(at.change?.body)).toBeUndefined();
    await at.service.prepare(TASK, repaired, at.forge);
    await publish(at, 3, [HEAD, pushed]);
    expect(attested(at.change?.body)?.head_sha).toBe(pushed);
  });
});

// INF-169 F1–F6/F13 and the captain's recovery choices own these regressions.
describe("deliberate publication recovery", () => {
  it("restores a still-published old region after an uncertain replacement, then retries intentionally", async () => {
    const at = await arrange();
    await at.prepare();
    await at.publish();
    await at.service.prepare(TASK, { ...at.staged, after: ["A revised explanation."] }, at.forge);
    at.update.mockRejectedValueOnce(new Error("Lost PATCH response"));
    await expect(at.publish(2)).rejects.toThrow("Lost PATCH");
    at.restart();
    await expect(at.publish(2)).rejects.toThrow("last confirmed story is still");
    expect(at.tasks.delivery.changePresentation(TASK)?.publication).toMatchObject({
      state: "confirmed",
      revision: 1,
    });
    await at.publish(2);
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.revision).toBe(2);
    expect(at.update).toHaveBeenCalledTimes(2);
    expect(at.upload).toHaveBeenCalledTimes(2);
  });

  it("can deliberately retry a missing uncertain opening without re-uploading its confirmed files", async () => {
    const at = await arrange();
    await at.prepare();
    at.open.mockRejectedValueOnce(new Error("Lost POST response"));
    await expect(at.publish()).rejects.toThrow("Lost POST");
    at.restart();
    await expect(at.publish()).rejects.toThrow("retryOpening");
    expect(at.open).toHaveBeenCalledTimes(1);
    await at.publish(1, { retryOpening: true });
    expect(at.open).toHaveBeenCalledTimes(2);
    expect(at.upload).toHaveBeenCalledTimes(2);
  });

  it("requires the exact uncertain digest for an orphan-disclosed upload retry", async () => {
    const at = await arrange();
    await at.prepare();
    at.upload.mockRejectedValueOnce(
      new AttachmentUploadError("uncertain", "refused", "Lost upload reply"),
    );
    await expect(at.publish()).rejects.toThrow("Lost upload");
    at.restart();
    await expect(at.publish()).rejects.toThrow("possible orphan");
    const digest = at.staged.assets[0]?.uploadSha256 as string;
    await at.publish(1, { retryUploads: [digest] });
    expect(at.upload).toHaveBeenCalledTimes(3);
    expect(
      at.tasks.delivery
        .changePresentation(TASK)
        ?.receipts.find((receipt) => receipt.digest === digest),
    ).toMatchObject({ state: "confirmed", possibleOrphan: true });
  });

  it("binds a deliberate republish to the exact human edit shown, preserving surrounding words and CRLF edits", async () => {
    const at = await arrange();
    await at.prepare();
    const published = await at.publish();
    const body = `Human introduction\n\n${published.body}\n\nHuman closing words`.replaceAll(
      "\n",
      "\r\n",
    );
    at.change = { ...published, body };
    await reconcileDescription(at, at.change);
    await expect(at.service.assertPublished(TASK, at.change, at.forge)).resolves.toEqual({
      ...at.change,
      squashMessage: at.draft.whatChanged.join("\n\n"),
    });
    at.change = {
      ...at.change,
      body: body.replace("Both views show the same evidence", "Both views show a person's edit"),
    };
    const observed = readPresentationRegion(at.change.body ?? "", TASK, written(at));
    await expect(at.publish()).rejects.toThrow("Show the captain");
    at.change = { ...at.change, body: at.change.body?.replace("person's edit", "newer edit") };
    await expect(at.publish(1, { replaceRegion: observed })).rejects.toThrow("Show the captain");
    const current = readPresentationRegion(at.change.body ?? "", TASK, written(at));
    const revised = await at.publish(1, { replaceRegion: current });
    expect(revised.body).toMatch(/^Human introduction\n/);
    expect(revised.body).toMatch(/Human closing words$/);
    // Restoring the exact reconciled public text (apart from CRLF) restores its reading.
    await expect(at.service.assertPublished(TASK, revised, at.forge)).resolves.toEqual({
      ...revised,
      squashMessage: at.draft.whatChanged.join("\n\n"),
    });
  });

  it("stops on a closed published PR instead of opening another", async () => {
    const at = await arrange();
    await at.prepare();
    await at.publish();
    at.change = null;
    await expect(at.publish(1, { retryOpening: true })).rejects.toThrow("no longer open");
    expect(at.open).toHaveBeenCalledTimes(1);
  });

  it("checks a published head for merge without consulting a sleeping work computer", async () => {
    const at = await arrange();
    await at.prepare();
    const change = await at.publish();
    at.readHead.mockRejectedValue(new Error("Work computer is asleep"));
    at.readHead.mockClear();
    await at.service.assertPublished(TASK, change, at.forge);
    expect(at.readHead).not.toHaveBeenCalled();
    await expect(
      at.service.assertPublished(
        TASK,
        { ...change, headSha: "c40687d8d4f738056e62db6ab98b90f7f7d17497" },
        at.forge,
      ),
    ).rejects.toThrow("must be published");
  });

  it("refreshes only unchanged story content for an accepted conflict repair without waking the computer", async () => {
    const at = await arrange();
    await at.prepare();
    const change = await at.publish();
    const next = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
    at.change = { ...change, headSha: next };
    at.setHead(next);
    at.readHead.mockRejectedValue(new Error("Work computer is asleep"));
    at.readHead.mockClear();
    await at.service.refreshConflictOnly(
      TASK,
      HEAD,
      next,
      at.forge,
      BRANCH,
      "feat: share the change story",
    );
    const record = at.tasks.delivery.changePresentation(TASK);
    expect(record?.published).toMatchObject({ head: next, revision: 2 });
    expect(record?.revisions[0]).toMatchObject({
      why: at.draft.why,
      whatChanged: at.draft.whatChanged,
      risk: at.draft.risk,
      requiredActions: at.draft.requiredActions,
    });
    expect(at.readHead).not.toHaveBeenCalled();
    expect(at.upload).toHaveBeenCalledTimes(2);
    expect(at.update).toHaveBeenCalledTimes(1);
    await at.service.assertPublished(TASK, at.change as ForgeChange, at.forge);
  });

  // INF-2509, INF-1868's answer 5, the captain: "The host republishes the declared story at the
  // new head itself and refuses nothing; the merge still carries the story you saw."
  it("republishes the published story at a pushed version with its words unchanged (INF-2509)", async () => {
    const at = await arrange();
    await at.prepare();
    const change = await at.publish();
    const approved = at.tasks.delivery.changePresentation(TASK)?.published?.contentHash;
    const squash = (await at.service.assertPublished(TASK, change, at.forge, 1)).squashMessage;
    const pushed = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
    at.change = { ...change, headSha: pushed };
    at.setHead(pushed);
    expect(await at.service.atPushedVersion(TASK, 1, at.change, at.forge)).toBe(2);
    const record = at.tasks.delivery.changePresentation(TASK);
    expect(record?.published).toMatchObject({
      revision: 2,
      head: pushed,
      refreshOf: 1,
      contentHash: approved,
    });
    expect(record?.revisions.at(-1)).toMatchObject({
      revision: 2,
      head: pushed,
      title: at.draft.title,
      why: at.draft.why,
      checked: at.draft.checked,
      verification: at.draft.verification,
    });
    expect(record?.revisions.at(-1)?.views[0]?.after[0]?.applicability).toBe(
      "Captured on an earlier version of this pull request; the story's words did not change.",
    );
    // The confirmed attachments are reused, not sent again.
    expect(at.upload).toHaveBeenCalledTimes(2);
    expect(at.update).toHaveBeenCalledTimes(1);
    expect(
      (await at.service.assertPublished(TASK, at.change as ForgeChange, at.forge, 2)).squashMessage,
    ).toBe(squash);
    // The author's revision still names it, on the card and on open_change, and nothing is sent again.
    expect(await at.service.atPushedVersion(TASK, 1, at.change as ForgeChange, at.forge)).toBe(2);
    await at.publish(1);
    expect(at.update).toHaveBeenCalledTimes(1);

    // A newer story its author prepared is theirs to publish: nothing is republished over it.
    const newer = await stageChangePresentation(
      {
        ...at.draft,
        head: pushed,
        why: ["The pull request tells the newer story."],
        views: at.draft.views.map((view) => ({
          ...view,
          after: view.after.map((media) => ({ ...media, captureHead: pushed })),
        })),
      },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    expect(await at.service.prepare(TASK, newer, at.forge)).toBe(3);
    const later = "9b1f2e3d4c5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c";
    at.change = { ...(at.change as ForgeChange), headSha: later };
    at.setHead(later);
    await at.service.republishMoved(TASK, at.change, at.forge);
    expect(await at.service.atPushedVersion(TASK, 1, at.change, at.forge)).toBe(1);
    expect(at.tasks.delivery.changePresentation(TASK)?.revisions.at(-1)).toMatchObject({
      revision: 3,
      head: pushed,
    });
    expect(at.tasks.delivery.changePresentation(TASK)?.published).toMatchObject({
      revision: 2,
      head: pushed,
    });
    expect(at.update).toHaveBeenCalledTimes(1);
  });

  it("keeps an older Before picture's own version beside the original base once it says why (INF-2660)", async () => {
    const at = await arrange();
    const root = { taskId: TASK, worktree: at.worktree, dir: at.media };
    // The base is the story's comparison; the Before picture was taken on an earlier version.
    const base = "d36b25daf7f2691e67da7734fd9d675ae25c877b";
    const taken = "41163dc192c032c622880d19e1ecc3759cf276ad";
    const because = "Taken before the base; the view it shows did not change before the base.";
    const older = (applicability?: string): ChangePresentationDraft => ({
      ...at.draft,
      base,
      views: at.draft.views.map((view) => ({
        ...view,
        before: view.before.map((media) => ({
          ...media,
          captureHead: taken,
          ...(applicability ? { applicability } : {}),
        })),
      })),
    });
    await expect(stageChangePresentation(older(), root)).rejects.toThrow(
      `Before picture dark.webp in view completion was taken at ${taken}, and the story's base is ${base}. Retake it at ${base}, or set applicability explaining why it still applies.`,
    );

    const staged = await stageChangePresentation(older(because), root);
    expect(await at.service.prepare(TASK, staged, at.forge)).toBe(1);
    const saved = at.tasks.delivery.changePresentation(TASK)?.revisions.at(-1);
    expect(saved?.base).toBe(base);
    expect(saved?.views[0]?.before[0]).toMatchObject({
      captureHead: taken,
      applicability: because,
    });
    const published = await at.publish();
    // Capture versions and applicability stay data; the description names neither.
    expect(published.body).not.toContain(taken);
    expect(published.body).not.toContain(because);

    // A push republishes the story with the picture's version and reason as they were.
    const pushed = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
    at.change = { ...published, headSha: pushed };
    at.setHead(pushed);
    expect(await at.service.atPushedVersion(TASK, 1, at.change, at.forge)).toBe(2);
    const republished = at.tasks.delivery.changePresentation(TASK)?.revisions.at(-1);
    expect(republished?.base).toBe(base);
    expect(republished?.views[0]?.before[0]).toMatchObject({
      captureHead: taken,
      applicability: because,
    });
  });

  it("keeps only the newest and published revisions and removes only their superseded copies", async () => {
    const at = await arrange();
    await at.prepare();
    await at.publish();
    const stage = () =>
      stageChangePresentation(at.draft, { taskId: TASK, worktree: at.worktree, dir: at.media });
    const second = await stage();
    await at.service.prepare(TASK, second, at.forge);
    const third = await stage();
    await at.service.prepare(TASK, third, at.forge);
    expect(
      at.tasks.delivery.changePresentation(TASK)?.revisions.map((story) => story.revision),
    ).toEqual([1, 3]);
    expect(second.assets.every((asset) => !existsSync(join(at.media, asset.file)))).toBe(true);
    expect(at.staged.assets.every((asset) => existsSync(join(at.media, asset.file)))).toBe(true);
    await at.publish(3);
    expect(
      at.tasks.delivery.changePresentation(TASK)?.revisions.map((story) => story.revision),
    ).toEqual([3]);
    expect(at.staged.assets.every((asset) => !existsSync(join(at.media, asset.file)))).toBe(true);
    expect(third.assets.every((asset) => existsSync(join(at.media, asset.file)))).toBe(true);
    expect(existsSync(join(at.worktree, "dark.webp"))).toBe(true);
    expect(at.upload).toHaveBeenCalledTimes(2);
  });
});

// INF-169 F2 also covers a lost opening followed by a human edit and a later push.
it("reconciles an edited uncertain opening before preparing the newer version", async () => {
  const at = await arrange();
  await at.prepare();
  const send = at.open.getMockImplementation();
  at.open.mockImplementationOnce(async (input) => {
    await send?.(input);
    throw new Error("Lost opening reply");
  });
  await expect(at.publish()).rejects.toThrow("Lost opening");
  const next = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
  at.setHead(next);
  if (!at.change) throw new Error("Opening did not reach the stand-in");
  at.change = {
    ...at.change,
    headSha: next,
    body: `Human introduction\n${at.change.body?.replace("## Why", "## A reviewed edit")}`,
  };
  const region = readPresentationRegion(at.change.body ?? "", TASK, written(at));
  await expect(at.publish(1, { replaceRegion: region })).rejects.toThrow("code changed");
  expect(at.tasks.delivery.changePresentation(TASK)?.publication).toBeUndefined();
  const revision = await at.service.prepare(
    TASK,
    {
      ...at.staged,
      head: next,
      views: at.staged.views.map((view) => ({
        ...view,
        after: view.after.map((media) => ({
          ...media,
          applicability: "The reply view is unchanged by the publication correction.",
        })),
      })),
    },
    at.forge,
  );
  const updated = await at.publish(revision);
  expect(updated.body).toMatch(/^Human introduction/);
  expect(at.open).toHaveBeenCalledTimes(1);
  expect(at.update).toHaveBeenCalledTimes(1);
  expect(at.tasks.delivery.changePresentation(TASK)?.reconciled).toBeUndefined();
});

it("discards fresh staging copies when preparation fails, not the source files (INF-169 F13)", async () => {
  const at = await arrange();
  at.setHead("c40687d8d4f738056e62db6ab98b90f7f7d17497");
  await expect(at.prepare()).rejects.toThrow("code changed");
  expect(at.staged.assets.every((asset) => !existsSync(join(at.media, asset.file)))).toBe(true);
  expect(existsSync(join(at.worktree, "dark.webp"))).toBe(true);
});

it("keeps the earlier opening identity through a deliberate retry and a newer prepared version (INF-169 F2)", async () => {
  const at = await arrange();
  await at.prepare();
  at.open.mockRejectedValueOnce(new Error("Lost opening response"));
  await expect(at.publish()).rejects.toThrow("Lost opening");
  const next = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
  at.setHead(next);
  await expect(at.publish(1, { retryOpening: true })).rejects.toThrow("code changed");
  const revision = await at.service.prepare(
    TASK,
    {
      ...at.staged,
      head: next,
      views: at.staged.views.map((view) => ({
        ...view,
        after: view.after.map((media) => ({
          ...media,
          applicability: "The reply view is unchanged by this publication correction.",
        })),
      })),
    },
    at.forge,
  );
  expect(
    at.tasks.delivery.changePresentation(TASK)?.revisions.map((story) => story.revision),
  ).toEqual([1, 2]);
  const earlier = at.tasks.delivery.changePresentation(TASK)?.publication;
  at.change = {
    number: 1,
    branch: BRANCH,
    headSha: next,
    title: "feat: share the change story",
    url: null,
    body: earlier?.region,
  };
  await at.publish(revision);
  expect(at.tasks.delivery.changePresentation(TASK)?.published).toMatchObject({
    revision: 2,
    head: next,
  });
  expect(at.open).toHaveBeenCalledTimes(1);
  expect(at.update).toHaveBeenCalledTimes(1);
});

it("reconciles a late opening after GitHub refuses the deliberate retry as a duplicate (INF-169 F2)", async () => {
  const at = await arrange();
  await at.prepare();
  const send = at.open.getMockImplementation();
  at.open.mockRejectedValueOnce(new Error("Lost response"));
  await expect(at.publish()).rejects.toThrow("Lost response");
  at.open.mockImplementationOnce(async (input) => {
    await send?.(input); // The earlier send becomes visible during the duplicate attempt.
    throw new ForgeWriteError("failed", "refused", "A pull request already exists");
  });
  await expect(at.publish(1, { retryOpening: true })).rejects.toThrow("already exists");
  at.restart();
  expect((await at.publish()).number).toBe(1);
  expect(at.open).toHaveBeenCalledTimes(2);
  expect(at.upload).toHaveBeenCalledTimes(2);
});

// INF-169 R1: a shown card owns media independently of the publication ledger.
it("keeps a closed card's pictures and recording after later publications prune their story copies", async () => {
  const at = await arrange();
  writeFileSync(join(at.worktree, "sample.mp4"), DEMO_RECORDING.bytes);
  const poster = DEMO_POSTER.bytes;
  if (!poster) throw new Error("The recording fixture needs its real poster bytes");
  writeFileSync(join(at.worktree, "poster.png"), poster);
  const stage = () =>
    stageChangePresentation(
      {
        ...at.draft,
        views: [
          ...at.draft.views,
          {
            id: "recording",
            caption: "The recorded interaction",
            kind: "new",
            before: [],
            after: [
              {
                path: "sample.mp4",
                poster: "poster.png",
                alt: DEMO_POSTER.alt,
                inspected: true,
                captureHead: HEAD,
                faults: [],
              },
            ],
          },
        ],
      },
      {
        taskId: TASK,
        worktree: at.worktree,
        dir: at.media,
        probe: async () => {
          const { width, height, durationMs } = DEMO_RECORDING;
          return { ok: true, width, height, durationMs };
        },
      },
    );
  const first = await stage();
  await at.service.prepare(TASK, first, at.forge);
  await at.publish();
  const completion = await at.service.completion(TASK, 1, HEAD);
  const files = [
    ...new Set(
      [...completion.body.matchAll(/app-frame:\/\/(?:images|media)\/([^" ]+)/g)].map(
        (match) => match[1] as string,
      ),
    ),
  ];
  const bytes = files.map((file) => readFileSync(join(at.media, file)));
  expect(bytes.map((value) => createHash("sha256").update(value).digest("hex")).sort()).toEqual(
    first.assets.map((asset) => asset.uploadSha256).sort(),
  );
  expect(files.some((file) => first.assets.some((asset) => asset.file === file))).toBe(false);
  for (const picture of completion.pictures) {
    expect(files.some((file) => file.startsWith(`${picture.id}.`))).toBe(true);
    if (picture.demo) expect(files).toContain(`${picture.demo.id}.mp4`);
  }
  at.cards.upsert({
    id: "shown-story",
    taskId: TASK,
    author: "crewmate",
    meta: "Story",
    priority: 30,
    title: completion.title,
    body: completion.body,
    pictures: completion.pictures,
    actions: [{ id: "read", label: "Read", default: true }],
    status: "ready",
    createdAt: 1,
  });
  at.cards.resolve("shown-story", "read");
  for (const revision of [2, 3]) {
    await at.service.prepare(TASK, await stage(), at.forge);
    await at.publish(revision);
  }
  expect(first.assets.every((asset) => !existsSync(join(at.media, asset.file)))).toBe(true);
  at.restart();
  const saved = at.cards.get("shown-story");
  expect(saved?.body).toBe(completion.body);
  expect(saved?.pictures).toEqual(completion.pictures);
  expect(files.map((file) => readFileSync(join(at.media, file)))).toEqual(bytes);
  expect(readFileSync(join(at.worktree, "sample.mp4"))).toEqual(DEMO_RECORDING.bytes);
});
// INF-169 R3: a story the app cannot find follows the deliberate human-edit path.
// INF-7476: with no hidden lines, the app finds its story by the text it wrote.
describe("edited story boundaries", () => {
  // INF-7479 review, the captain's choice: "Find the story line by line, so any edit keeps it
  // found": an edit at the story's edges is reviewed as the story alone and replaced in place.
  it.each([
    [
      "its first line changed",
      (body: string, story: string) => body.replace(story, editFirstLine(story)),
    ],
    [
      "its end cut short",
      (body: string, story: string) => body.replace(story, story.slice(0, story.lastIndexOf("\n"))),
    ],
  ])("replaces a story with %s in place after reviewing that story alone", async (_name, edit) => {
    const at = await arrange();
    await at.prepare();
    const published = await at.publish();
    const story = at.tasks.delivery.changePresentation(TASK)?.published?.region ?? "";
    const edited = edit(
      `Human introduction\n${published.body}\nHuman closing words`,
      story,
    ).replaceAll("\n", "\r\n");
    at.change = { ...published, body: edited };
    const shown = readPresentationRegion(edited, TASK, written(at));
    expect(shown).toBe(edit(story, story).trimEnd());
    await expect(at.publish()).rejects.toThrow("current region");
    expect(at.update).not.toHaveBeenCalled();
    const replaced = await at.publish(
      1,
      presentationRecoverySchema.parse({ replaceRegion: shown }),
    );
    // The person's words stay where they were, and the story replaces their edited copy.
    expect(replaced.body).toBe(presentationLines(edited).replace(shown, story));
    await reconcileDescription(at, replaced);
    await expect(at.service.assertPublished(TASK, replaced, at.forge)).resolves.toEqual({
      ...replaced,
      squashMessage: at.draft.whatChanged.join("\n\n"),
    });
  });

  it.each([
    [
      "the story copied twice",
      (body: string, story: string) => body.replace(story, `${story}\nA person's words\n${story}`),
      false,
    ],
    ["empty description", (_body: string, _story: string) => "", true],
  ])("restores %s only after reviewing the exact whole description", async (_name, edit, found) => {
    const at = await arrange();
    await at.prepare();
    const published = await at.publish();
    const story = at.tasks.delivery.changePresentation(TASK)?.published?.region ?? "";
    const edited = edit(
      `Human introduction\n${published.body}\nHuman closing words`,
      story,
    ).replaceAll("\n", "\r\n");
    at.change = { ...published, body: edited };
    expect(readPresentationRegion(edited, TASK, written(at))).toBe(edited.replaceAll("\r\n", "\n"));
    await expect(at.publish()).rejects.toThrow("whole description");
    expect(at.update).not.toHaveBeenCalled();
    // A later edit invalidates even the reviewed empty description.
    at.change = { ...at.change, body: `${edited}\r\nA later human addition` };
    await expect(at.publish(1, { replaceRegion: edited })).rejects.toThrow("whole description");
    at.change = { ...at.change, body: edited };
    const replaced = await at.publish(
      1,
      presentationRecoverySchema.parse({ replaceRegion: edited }),
    );
    // Every word a person left stays, and the story follows them again.
    expect(replaced.body?.startsWith(edited.replaceAll("\r\n", "\n"))).toBe(true);
    expect(replaced.body?.endsWith(story)).toBe(true);
    // A story copied twice and appended again appears three times: no copy is told apart as the app's.
    expect(readPresentationRegion(replaced.body ?? "", TASK, written(at)) === story).toBe(found);
    await reconcileDescription(at, replaced);
    await expect(at.service.assertPublished(TASK, replaced, at.forge)).resolves.toEqual({
      ...replaced,
      squashMessage: at.draft.whatChanged.join("\n\n"),
    });
    expect(at.update).toHaveBeenCalledTimes(1);
    expect(at.upload).toHaveBeenCalledTimes(2);
  });
});
it("cleans a busy preparation's fresh staging copies without deleting the active preparation's files (INF-169 R4)", async () => {
  const at = await arrange();
  let signal = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const proceed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const attachments = at.forge.attachments;
  if (!attachments) throw new Error("Missing attachment fixture");
  const destination = attachments.destination;
  attachments.destination = async () => {
    signal();
    await proceed;
    return destination();
  };
  const first = at.prepare();
  await entered;
  try {
    const second = await stageChangePresentation(at.draft, {
      taskId: TASK,
      worktree: at.worktree,
      dir: at.media,
    });
    await expect(at.service.prepare(TASK, second, at.forge)).rejects.toThrow("already in progress");
    expect(second.assets.every((asset) => !existsSync(join(at.media, asset.file)))).toBe(true);
    await expect(at.prepare()).rejects.toThrow("already in progress");
    expect(at.staged.assets.every((asset) => existsSync(join(at.media, asset.file)))).toBe(true);
  } finally {
    release();
    await first;
  }
  expect(at.staged.assets.every((asset) => existsSync(join(at.media, asset.file)))).toBe(true);
});
it("recovers an uncertain replacement with an edited story through the same deliberate path (INF-169 R3)", async () => {
  const at = await arrange();
  await at.prepare();
  const first = await at.publish();
  await at.service.prepare(
    TASK,
    { ...at.staged, after: ["A newly reviewed explanation."] },
    at.forge,
  );
  at.update.mockRejectedValueOnce(new Error("Lost PATCH reply"));
  await expect(at.publish(2)).rejects.toThrow("Lost PATCH");
  const edited = `A person's introduction\n${editFirstLine(first.body ?? "")}\nA person's conclusion`;
  at.change = { ...first, body: edited };
  at.restart();
  await expect(at.publish(2)).rejects.toThrow("current region");
  const shown = readPresentationRegion(edited, TASK, written(at));
  const next = await at.publish(2, { replaceRegion: shown });
  expect(next.body).toContain("A person's introduction");
  expect(next.body).toContain("A person's conclusion");
  expect(at.tasks.delivery.changePresentation(TASK)?.published?.revision).toBe(2);
  await reconcileDescription(at, next, 2);
  await expect(at.service.assertPublished(TASK, next, at.forge)).resolves.toEqual({
    ...next,
    squashMessage: at.draft.whatChanged.join("\n\n"),
  });
});
// INF-1965: the saved story belongs to every destination, not only native-upload hosts.
// Existing inspected photographs and the publisher's host readings own the fixture.
describe("stories without native attachment publication", () => {
  it.each([
    ["github", "github.example.com"],
    ["gitlab", "gitlab.example.com"],
  ] as const)(
    "publishes and reads back %s text while retaining the complete card's pictures",
    async (kind, host) => {
      const at = await arrange();
      const destination = {
        host,
        format: kind,
        projectId: 1422452335,
        fullName: "octo/meterlab",
        visibility: "private" as const,
      };
      const forge: Forge = {
        ...at.forge,
        kind,
        host,
        attachments: undefined,
        storyDestination: async () => destination,
      };
      const revision = await at.service.prepare(TASK, at.staged, forge);
      const change = await at.service.publish(TASK, revision, forge, BRANCH, at.draft.title);
      expect(at.upload).not.toHaveBeenCalled();
      expect(at.order).toEqual(["open"]);
      expect(change.body).toContain(presentationMarkdownText(at.draft.why[0] ?? ""));
      expect(change.body).toContain("this host receives the story's text only");
      expect(change.body).toContain(at.draft.views[0]?.before[0]?.alt);
      expect(change.body).not.toMatch(/app-frame:|user-attachments|\/uploads\/|\.webp/);
      expect(at.tasks.delivery.changePresentation(TASK)?.receipts).toEqual([]);
      const card = await at.service.completion(TASK, revision, HEAD);
      expect(card.body).toContain("app-frame://images/");
      expect(card.pictures).toHaveLength(2);
      expect(card.riskDeclaration).toEqual(risk);
      expect((await at.service.assertPublished(TASK, change, forge)).squashMessage).toBe(
        at.draft.whatChanged.join("\n\n"),
      );
      // The same identity check protects text: visibility/project changes never silently republish.
      forge.storyDestination = async () => ({
        ...destination,
        projectId: destination.projectId + 1,
      });
      await expect(at.service.assertPublished(TASK, change, forge)).rejects.toThrow(
        "destination or audience changed",
      );
    },
  );
  it("binds a plain branch's retained story without inventing a description or pull request", async () => {
    const at = await arrange();
    at.change = { branch: BRANCH, headSha: HEAD, url: null };
    const forge: Forge = {
      ...at.forge,
      kind: "git",
      attachments: undefined,
      storyDestination: async () => ({
        kind: "branch",
        origin: "https://git.example.test/octo/meterlab.git",
      }),
    };
    const revision = await at.service.prepare(TASK, at.staged, forge);
    const change = await at.service.publish(TASK, revision, forge, BRANCH, at.draft.title);
    expect(at.upload).not.toHaveBeenCalled();
    expect(at.open).not.toHaveBeenCalled();
    expect(at.update).not.toHaveBeenCalled();
    expect(change).toEqual({ branch: BRANCH, headSha: HEAD, url: null });
    expect(at.tasks.delivery.changePresentation(TASK)?.published).toBeUndefined();
    expect(at.tasks.delivery.changePresentation(TASK)?.completion).toMatchObject({
      revision,
      head: HEAD,
    });
    expect((await at.service.completion(TASK, revision, HEAD)).pictures).toHaveLength(2);
    await expect(
      at.service.assertPublished(TASK, { ...change, headSha: "b".repeat(40) }, forge),
    ).rejects.toThrow("current committed version");
    forge.storyDestination = async () => ({
      kind: "branch",
      origin: "https://git.example.test/another/project.git",
    });
    await expect(at.service.assertPublished(TASK, change, forge)).rejects.toThrow(
      "destination or audience changed",
    );
  });
  it("prepares and completes local work without a forge, and refuses stale code or missing pictures", async () => {
    const at = await arrange();
    const local = { kind: "local", project: "repo-meterlab" } as const;
    const revision = await at.service.prepare(TASK, at.staged, local);
    expect(at.tasks.delivery.changePresentation(TASK)?.publication).toBeUndefined();
    expect(at.tasks.delivery.changePresentation(TASK)?.receipts).toEqual([]);
    expect(await at.service.assertLocal(TASK, local)).toBe(HEAD);
    const card = await at.service.completion(TASK, revision, HEAD);
    expect(card.pictures).toHaveLength(2);
    expect(card.riskDeclaration).toEqual(risk);
    expect(at.order).toEqual([]);
    await expect(
      at.service.assertLocal(TASK, { ...local, project: "another-project" }),
    ).rejects.toThrow("local project changed");
    at.setHead("b".repeat(40));
    await expect(at.service.assertLocal(TASK, local)).rejects.toThrow("current committed version");
    at.setHead(HEAD);
    const asset = at.tasks.delivery.changePresentation(TASK)?.revisions[0]?.assets[0];
    if (!asset) throw new Error("Missing retained fixture");
    // The card above keeps its own copy, which would stand in for a lost one (INF-3672).
    for (const name of readdirSync(at.media))
      if (sha256(readFileSync(join(at.media, name))) === asset.uploadSha256)
        rmSync(join(at.media, name));
    await expect(at.service.assertLocal(TASK, local)).rejects.toThrow();
  });
  it("never downgrades a native host to text when its upload capability disappears", async () => {
    const at = await arrange();
    await at.prepare();
    const destination = await at.forge.attachments!.destination();
    const forge: Forge = {
      ...at.forge,
      attachments: undefined,
      storyDestination: async () => destination,
    };
    await expect(at.service.publish(TASK, 1, forge, BRANCH, at.draft.title)).rejects.toThrow(
      "Native evidence publication is not available",
    );
    expect(at.open).not.toHaveBeenCalled();
    expect(at.tasks.delivery.changePresentation(TASK)?.published).toBeUndefined();
  });
});
// Accepted live-validation view plan: saved stories bind proof before publication and completion.
it("fills no-surface stories from the record and refuses a stale proof snapshot", async () => {
  const at = await arrange();
  const proof = noSurfaceProof(HEAD);
  seedDelivery(at.tasks, TASK, { liveValidation: proof });
  const revision = await at.prepare();
  const saved = at.tasks.delivery.changePresentation(TASK)!.revisions.at(-1)!;
  expect(saved.liveValidation).toMatchObject({
    label: "No running surface",
    live: 0,
    total: 0,
    verdict: "no-surface",
  });
  await at.publish(revision);
  const completion = await at.service.completion(TASK, revision, HEAD);
  expect(completion.body).toContain("No running surface");
  // INF-3717: unaccepted proof names what is missing; accepted later asks again.
  proof.runs[0]!.revision += 1;
  seedDelivery(at.tasks, TASK, { liveValidation: proof });
  await expect(at.service.completion(TASK, revision, HEAD)).rejects.toThrow(
    "Live validation is not accepted for this version, so preparing the story again changes nothing yet. Missing: No independent review of run 2",
  );
  proof.reviews.push({ ...proof.reviews[0]!, revision: 2 });
  seedDelivery(at.tasks, TASK, { liveValidation: proof });
  await expect(at.service.completion(TASK, revision, HEAD)).rejects.toThrow(
    "Live validation was accepted (run 2, No running surface) after this story was prepared from run 1",
  );
  await expect(at.publish(revision)).rejects.toThrow("Prepare the story again at this version");
});

// INF-3887 (captain: "prevent cards from being too large in the first
// place"): a story whose merge card the window could not open goes back to its
// crewmate with the card's size, the limit and its largest parts, both when it
// is prepared and when its card is shown. The proof is a validation record at
// its limits - a hundred scenarios, each naming the run's thirty-two kept logs -
// so the card's lines naming the logs, and nothing the story wrote, outgrow it.
describe("a story too large for its merge card to open", () => {
  const refused =
    /^Card refused: the window would receive it at [\d,]+ characters, over its limit of [\d,]+, so it could not open\. Its parts by size, in characters: live validation table under "[^"]+": [\d,]+;.+Make the story's largest parts smaller/;
  const ids = Array.from({ length: 100 }, (_, n) => `scenario-${n + 1}`);

  function crowdedProof(named = 32): LiveValidation {
    const logs = Array.from({ length: 32 }, (_, n) => {
      const digest = sha256(Buffer.from(`run ${n + 1}`));
      return {
        id: `log-${n + 1}`,
        description: `The reopened task's record, read after run ${n + 1}`,
        digest,
        bytes: 30_000 + n,
        file: `${TASK}-${digest}.txt`,
      };
    });
    let proof = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "Each scenario reopens the task and reads its record.",
        scenarios: ids.map((id) => ({
          id,
          source: "The record survives a reopened task.",
          importance: "required" as const,
          action: `Reopen the task and read its record (${id}).`,
          expected: "The record reads as it was saved.",
          adverse: "A reading is lost.",
          environment: "The app with a scripted model.",
          signal: "The record's readings.",
          boundary: "The task record",
        })),
      },
      { head: HEAD, deviceId: null, at: 1 },
    );
    proof = recordValidation(
      proof,
      {
        kind: "run",
        id: "reopen",
        head: HEAD,
        scenarioRevision: 1,
        completion: "complete",
        verdict: "go",
        reason: "Every scenario read its record back.",
        observations: ids.map((scenario) => ({
          scenario,
          result: "pass" as const,
          live: true,
          actual: "The record read as saved.",
          evidence: logs.slice(0, named).map((log) => log.id),
          standIns: [],
          unproven: [],
          attempted: [],
        })),
        evidence: logs,
      },
      { head: HEAD, deviceId: null, at: 2 },
    );
    const revision = proof.runs.at(-1)?.revision ?? 0;
    return recordValidation(
      proof,
      {
        kind: "review",
        head: HEAD,
        revision,
        code: "clear",
        coverage: "complete",
        coverageReason: "The scenarios cover the record.",
        effects: [],
        omitted: [],
        verdict: "go",
        reason: "Read the change and the kept logs.",
      },
      {
        head: HEAD,
        deviceId: null,
        at: 3,
        reviewer: "reviewer",
        assignment: { head: HEAD, revision, scenarioRevision: 1, effects: [] },
      },
    );
  }

  const rows = ids.map((id) => ({
    id,
    scenario: `Reopen the task and read its record (${id})`,
    evidence: "The record read as saved.",
  }));

  it("refuses to prepare it and saves no revision", async () => {
    const at = await arrange();
    seedDelivery(at.tasks, TASK, { liveValidation: crowdedProof() });
    const staged = await stageChangePresentation(
      { ...at.draft, validationRows: rows },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    await expect(at.service.prepare(TASK, staged, at.forge)).rejects.toThrow(refused);
    expect(at.tasks.delivery.changePresentation(TASK)?.revisions ?? []).toEqual([]);
  });

  it("refuses to show the card of a story prepared before its logs were counted", async () => {
    const at = await arrange();
    // Prepared while each scenario named one log, as an earlier version measured no log lines at all.
    seedDelivery(at.tasks, TASK, { liveValidation: crowdedProof(1) });
    const staged = await stageChangePresentation(
      { ...at.draft, validationRows: rows },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    const revision = await at.service.prepare(TASK, staged, at.forge);
    await at.publish(revision);
    expect((await at.service.completion(TASK, revision, HEAD)).body).toContain("data-inf-log=");
    seedDelivery(at.tasks, TASK, { liveValidation: crowdedProof() });
    await expect(at.service.completion(TASK, revision, HEAD)).rejects.toThrow(refused);
  });
});
