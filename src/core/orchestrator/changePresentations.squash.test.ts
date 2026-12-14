import { describe, expect, it } from "vitest";
import { arrange, squashToken, TASK } from "../../../tests/helpers/changePresentationsHarness";
import type { ForgeChange } from "../forge";
import { publishedSquash } from "./storySquash";

// Issue #755: the agent reconciles the exact later PR text or an old story, not a style rule.
describe("the agent’s squash message", () => {
  it("checks complete receipts, retained evidence and audience again before completion, past human edits", async () => {
    const at = await arrange();
    await at.prepare();
    const change = await at.publish();
    await expect(at.service.assertPublished(TASK, change, at.forge)).resolves.toEqual({
      ...change,
      squashMessage: at.draft.whatChanged.join("\n\n"),
    });
    const footer =
      "BREAKING CHANGE: update the work computer.\nOlder computers cannot prepare this story.";
    const changed = { ...change, body: `${change.body}\n\n${footer}` };
    const reading = await squashToken(at, changed);
    at.change = {
      ...changed,
      body: changed.body.replace(
        "Both views show the same evidence",
        "Both views show edited evidence",
      ),
    };
    const squash = {
      reading,
      subject: "APP-42 Update the work computer",
      body: `Update the work computer.\n\n${footer}`,
    };
    await expect(at.publish(1, { squash })).rejects.toThrow("request or story changed");
    await at.publish(1, { squash: { ...squash, reading: await squashToken(at, at.change) } });
    at.restart();
    await expect(
      at.service.assertPublished(TASK, at.change as ForgeChange, at.forge),
    ).resolves.toMatchObject({
      squashSubject: squash.subject,
      squashMessage: squash.body,
      body: at.change?.body,
    });
    expect(at.update).not.toHaveBeenCalled();
    at.setVisibility("private");
    await expect(at.service.assertPublished(TASK, change, at.forge)).rejects.toThrow(
      /audience changed/,
    );
    at.setVisibility("public");
    at.tasks.delivery.updateChangePresentation(TASK, (record) => {
      if (!record) throw new Error("Missing ledger");
      return { ...record, receipts: [] };
    });
    await expect(at.service.assertPublished(TASK, change, at.forge)).rejects.toThrow(
      /missing a confirmed attachment/,
    );
  });

  it("requires a fresh reconciliation after just the public request title changes", async () => {
    const at = await arrange();
    await at.prepare();
    const original = await at.publish();
    at.change = { ...original, title: "APP-42 Document the review" };
    const squash = {
      reading: await squashToken(at, at.change),
      subject: "Document reviewed code",
      body: "Refs: APP-42",
    };
    await at.publish(1, { squash });
    await expect(at.service.assertPublished(TASK, at.change, at.forge)).resolves.toMatchObject({
      title: at.change.title,
      squashSubject: squash.subject,
      squashMessage: squash.body,
    });
    at.change = { ...original, title: "APP-42 Document review evidence" };
    await expect(at.publish(1, { squash })).rejects.toThrow("request or story changed");
    expect(at.update).not.toHaveBeenCalled();
  });

  it("only uses reconciled words for the same request, code, title, description and story revision", async () => {
    const at = await arrange();
    await at.prepare();
    const original = await at.publish();
    const edited = { ...original, body: `${original.body}\n\nRefs: APP-42` };
    at.change = edited;
    const subject = "APP-42 Restore login";
    const squash = { reading: await squashToken(at, edited), subject, body: "Refs: APP-42" };
    await at.publish(1, { squash });
    const record = at.tasks.delivery.changePresentation(TASK);
    const story = record?.revisions.at(-1);
    if (!story || !record?.published) throw new Error("Missing published story");
    const { region } = record.published;
    for (let mask = 0; mask < 32; mask++) {
      const change = {
        ...edited,
        ...(mask & 1 ? { number: 2 } : {}),
        ...(mask & 2 ? { headSha: "bead".repeat(10) } : {}),
        ...(mask & 4 ? { title: "Restore the callback" } : {}),
        ...(mask & 8 ? { body: `${edited.body}\n\nReviewed the callback.` } : {}),
      };
      const selected = mask & 16 ? { ...story, revision: story.revision + 1 } : story;
      const read = () => publishedSquash(selected, record, region, change, false);
      if (mask === 0)
        expect(read()).toMatchObject({ squashSubject: subject, squashMessage: squash.body });
      else expect(read, `changed fields ${mask}`).toThrow("Reconcile the squash");
    }
  });

  it("reconciles an older story without guessing from its project text", async () => {
    const at = await arrange();
    const { squash: _absent, ...legacy } = at.staged;
    await at.service.prepare(TASK, legacy, at.forge);
    const change = await at.publish();
    const reading = await squashToken(at, change);
    const squash = { subject: "APP-42 Restore login", body: "Refs: APP-42" };
    await at.publish(1, { squash: { reading, ...squash } });
    expect(await at.service.assertPublished(TASK, change, at.forge)).toMatchObject({
      title: change.title,
      squashSubject: squash.subject,
      squashMessage: squash.body,
    });
    expect(at.update).not.toHaveBeenCalled();
  });
});
