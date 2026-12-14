import { cardBodyMarkup } from "@shared/cardBodyMarkup";
import { setCurrentLanguage } from "@shared/i18n/current";
import type { WorkShape } from "@shared/routingPolicy";
import { DomUtils, parseDocument } from "htmlparser2";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { KnowledgeService } from "../knowledge/knowledgeService";
import { ActivityStore } from "../storage/activityStore";
import { DecisionStore } from "../storage/decisionStore";
import { FIRSTMATE_RECIPIENT, INBOX_DEDUPE_WINDOW_MS } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { recentFeed } from "../tasks/taskFeed";
import { CorrectionCases } from "./correctionCases";
import { CORRECTION_CASES, CORRECTION_QUESTIONS, CorrectionConsumer } from "./correctionConsumer";
import { CORRECTION_QUESTION, correctionState } from "./correctionQuestion";
import { CORRECTION_EXCERPT_BYTE_LIMIT, CorrectionSources } from "./correctionSources";

/** Intent: the approved independent offer must save only via the existing
 * direction owner, remain pending on failure, recover by typed identity and
 * preserve source gates. Real card actions/SQLite/knowledge writes exercise
 * those effects; the disposable model receipt does not prove recognition. */
fakeCrewTimersEachTest();
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});
async function fixture() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  const projects = [{ id: "sample-project", name: "Sample project", path: "/projects/sample" }];
  const knowledge = new KnowledgeService({
    projects: { get: (id) => projects.find((p) => p.id === id), list: () => projects },
  });
  const consumer = new CorrectionConsumer({
    inbox: h.inbox,
    ledger: new DecisionStore(h.db),
    now: () => 1_000,
    exists: () => true,
    models: {
      allowsUse: () => true,
      decide: async () => ({
        correction: { value: "review", outcome: "answered", version: CORRECTION_QUESTION.version },
      }),
    },
  });
  cleanup.push(() => {
    consumer.dispose();
    knowledge.close();
  });
  const options = {
    consumer,
    inbox: h.inbox,
    cards: h.cardStore,
    tasks: h.tasks,
    supervisor: h.supervisor,
    now: () => 1_000,
    project: (id: string) => projects.find((p) => p.id === id),
    newDirectionId: () => knowledge.directions.newId(),
    direction: (id: string) => {
      const read = knowledge.directions.read({ id: id.replace(/^d:/, "") });
      return read.state === "ready" ? read.direction : undefined;
    },
    keptDirections: (projectId: string | undefined) =>
      projectId
        ? knowledge.directions.applying(projectId)
        : knowledge.directions.standing({ kind: "firstmate", origin: "agent", canCreate: false }),
  };
  const cases = new CorrectionCases(options);
  h.supervisor.cards.setDirectionRetention((...args) => cases.retains(...args));
  seedTask(h.tasks, {
    id: "original-work",
    title: "Review the current work",
    status: "running",
    repoId: projects[0]?.id,
  });
  const originalCard = h.supervisor.cards.addFirstmateCard({
    id: "original-approval",
    taskId: "original-work",
    title: "Review the current work",
    body: "<p>The original work has its own choice.</p>",
    actions: [{ id: "approve", label: "Approve", default: true }],
  });
  h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  const before = h.tasks.get("original-work");
  const text = "For the next 3 reviews, keep the proposed scope unchanged.";
  const state = correctionState(
    { latestReply: text, preceding: [], unavailableContext: false },
    CORRECTION_EXCERPT_BYTE_LIMIT,
  );
  if (!state) throw new Error("The source fixture must fit.");
  consumer.enqueue(
    {
      key: "card:source-input",
      kind: "card",
      cardId: originalCard,
      taskId: "original-work",
      at: 1_000,
    },
    state,
  );
  await consumer.drain();
  const inputId = h.inbox.allFor(CORRECTION_CASES)[0]?.id;
  if (inputId === undefined) throw new Error("The fixture has no flagged case.");
  await cases.handle({ op: "offer", inputId, projectId: projects[0]?.id, text });
  h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  const offer = consumer.input(inputId)?.offer;
  if (!offer) throw new Error("The fixture has no proposed offer.");
  return {
    ...h,
    crewmate,
    cases,
    options,
    consumer,
    knowledge,
    projects,
    text,
    inputId,
    offer,
    originalCard,
    before,
  };
}

describe("independent correction offers", () => {
  // INF-9366 finding 3: the offer made 36-character ids, which agents named
  // by their first 8 characters and then could not find.
  it("offers a short direction id, as the first mate's own directions have", async () => {
    const h = await fixture();
    expect(h.offer.directionId).toMatch(/^d:d-[a-z0-9]{6}$/);
  });

  it("keeps only its own task pending until an exact saved readback, and recovers once", async () => {
    const h = await fixture();
    const own = h.tasks.capture.openCardTaskFor(h.offer.cardId);
    expect(own).toBeDefined();
    expect(h.tasks.get("original-work")?.gate).toEqual(h.before?.gate);
    const sourceActions = h.cardStore.get(h.originalCard)?.actions;
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    expect(h.supervisor.cards.has(h.offer.cardId)).toBe(false);
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)?.id).toBe(own?.id);
    expect(h.tasks.get("original-work")?.gate).toEqual(h.before?.gate);
    expect(h.cardStore.get(h.originalCard)?.actions).toEqual(sourceActions);
    const selected = () =>
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "correction-review" && row.facts.selected === true);
    expect(selected()).toHaveLength(1);
    expect(selected()[0]?.facts).toMatchObject({ inputId: h.inputId });
    new CorrectionCases(h.options).sweep();
    expect(selected()).toHaveLength(1);
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "not-kept",
    });
    expect(h.cardStore.messages(h.originalCard)).toEqual([]);
    h.knowledge.directions.change({
      op: "add",
      id: h.offer.directionId,
      text: h.offer.text,
      scope: h.offer.projectId,
      reason: "The captain chose the exact project offer.",
      heard: { from: "card", card: h.offer.cardId },
    });
    // A quit after storage but before the success callback uses the same typed case.
    const recovered = new CorrectionCases(h.options);
    expect(await recovered.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
    });
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeUndefined();
    const receipt = h.cardStore.messages(h.originalCard);
    expect(receipt).toHaveLength(1);
    expect(receipt[0]?.text).toContain(h.offer.text);
    await recovered.handle({ op: "recover", inputId: h.inputId });
    expect(h.cardStore.messages(h.originalCard)).toEqual(receipt);
    const saved = h.knowledge.directions.read({ id: h.offer.directionId.replace(/^d:/, "") });
    expect(saved.state === "ready" && saved.direction).toMatchObject({
      text: h.text,
      scope: h.offer.projectId,
      revision: 1,
    });
  });

  // The Dec 9 session audit's finding 1, which the captain started: a rule
  // the captain wants now while its build is pending is offered until a task
  // is done - the build's merge, or, as the captain's reply on the change
  // asked ("it needs to be released right?"), a waiting task assigned to the
  // first mate - and kept only as the offer names it.
  async function offeredUntilBuild(
    shape?: WorkShape,
    title = "Keep the proposed scope unchanged in review",
  ) {
    const h = await fixture();
    const build = seedTask(h.tasks, {
      id: "build-the-rule",
      title,
      status: "running",
      repoId: h.projects[0]?.id,
      ...(shape ? { shape } : {}),
    });
    const offered = await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.projects[0]?.id,
      text: h.text,
      untilTask: build.key,
    });
    const offer = h.consumer.input(h.inputId)?.offer;
    if (!offer) throw new Error("The offer was not kept.");
    h.supervisor.cardActions.act(offer.cardId, offer.keepActionId, "chrome");
    const save = (until?: { task: string; key: string }) =>
      h.knowledge.directions.change({
        op: "add",
        id: offer.directionId,
        text: offer.text,
        scope: offer.projectId,
        ...(until ? { until } : {}),
        reason: "The captain chose the exact project offer.",
        heard: { from: "card", card: offer.cardId },
      });
    return { h, build, offered, offer, save };
  }

  it("offers a rule until its build merges, naming the build on the card", async () => {
    const { h, build, offered, offer } = await offeredUntilBuild();
    expect(offered).toMatchObject({ direction: { until: { task: build.key } } });
    expect(offer.until).toEqual({ taskId: build.id, key: build.key });
    expect(h.cardStore.get(offer.cardId)?.body).toContain(
      `is kept until <a href="#" data-inf-task="${build.key}">${build.key}</a> merges, when the app retires it.`,
    );
  });

  it("offers a rule until a release, naming the waiting task and what it waits for on the card", async () => {
    const { h, build } = await offeredUntilBuild(
      { kind: "chore", side_effect: true, side_effect_moment: "tag", doer: "firstmate" },
      "Wait for a release holding the scope rule",
    );
    const offer = h.consumer.input(h.inputId)?.offer;
    expect(h.cardStore.get(offer?.cardId ?? "")?.body).toContain(
      `is kept until <a href="#" data-inf-task="${build.key}">${build.key}</a> is done (Wait for a release holding the scope rule), when the app retires it.`,
    );
  });

  it("confirms a save naming the offer's build as kept", async () => {
    const { h, build, save } = await offeredUntilBuild();
    save({ task: build.id, key: build.key });
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
      direction: { until: { taskId: build.id, key: build.key } },
    });
  });

  it("does not confirm a save that drops the offer's build, then confirms the revise that names it", async () => {
    const { h, build, offer, save } = await offeredUntilBuild();
    save();
    const answer = await h.cases.handle({ op: "recover", inputId: h.inputId });
    expect(answer).toMatchObject({
      status: "not-kept",
      expectedRevision: 1,
      until: { task: build.key },
    });
    h.knowledge.directions.change({
      op: "revise",
      id: offer.directionId,
      text: offer.text,
      until: { task: build.id, key: build.key },
      expectedRevision: 1,
      reason: "The captain chose the exact project offer, until its build.",
      heard: { from: "card", card: offer.cardId },
    });
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
      direction: { revision: 2, until: { taskId: build.id, key: build.key } },
    });
  });

  // A replacement offer that names no task keeps no end, so a save that
  // carries the old direction's task over is repaired, never a stuck Keep.
  it("repairs a replacement save that keeps the old direction's task, then confirms it cleared", async () => {
    const h = await fixture();
    const build = seedTask(h.tasks, {
      id: "build-the-rule",
      title: "Keep the proposed scope unchanged in review",
      status: "running",
      repoId: h.projects[0]?.id,
    });
    const existing = h.knowledge.directions.change({
      op: "add",
      scope: h.offer.projectId,
      text: "Review the original scope.",
      until: { task: build.id, key: build.key },
      reason: "An existing project instruction, kept until its build.",
    });
    const offered = await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.offer.projectId,
      directionId: existing.direction.id,
      expectedRevision: existing.direction.revision,
      text: h.text,
    });
    expect(offered).toMatchObject({ direction: { until: null } });
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    const revise = (expectedRevision: number, until?: null) =>
      h.knowledge.directions.change({
        op: "revise",
        id: existing.direction.id,
        expectedRevision,
        text: h.text,
        ...(until === null ? { until } : {}),
        reason: "The captain kept the replacement wording.",
        heard: { from: "card", card: h.offer.cardId },
      });
    revise(1);
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "not-kept",
      expectedRevision: 2,
      until: null,
    });
    revise(2, null);
    const kept = await h.cases.handle({ op: "recover", inputId: h.inputId });
    expect(kept).toMatchObject({ status: "kept", direction: { revision: 3 } });
    expect(kept).not.toHaveProperty("direction.until");
  });

  it("refuses an offer until a task that is closed or unknown", async () => {
    const h = await fixture();
    await expect(
      h.cases.handle({
        op: "offer",
        inputId: h.inputId,
        projectId: h.projects[0]?.id,
        text: h.text,
        untilTask: "NOPE-1",
      }),
    ).rejects.toThrow("No task NOPE-1");
    const done = seedTask(h.tasks, { id: "done-build", title: "Done", status: "cancelled" });
    await expect(
      h.cases.handle({
        op: "offer",
        inputId: h.inputId,
        projectId: h.projects[0]?.id,
        text: h.text,
        untilTask: done.key,
      }),
    ).rejects.toThrow(`${done.key} is closed`);
  });

  it("declines without writing a direction or changing the source gate", async () => {
    const h = await fixture();
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.declineActionId, "chrome");
    expect(h.consumer.input(h.inputId)).toBeUndefined();
    expect(
      h.knowledge.directions.read({ id: h.offer.directionId.replace(/^d:/, "") }),
    ).toMatchObject({ state: "missing" });
    expect(h.tasks.get("original-work")?.gate).toEqual(h.before?.gate);
  });

  it("honors an explicit written keep through the existing writer without a second choice", async () => {
    const h = await fixture();
    h.supervisor.cardActions.replyToCard(
      h.offer.cardId,
      "Keep that exact wording for this project.",
    );
    const written = h.cardStore
      .observations(h.offer.cardId)
      .findLast((row) => h.cardStore.captainInput(row.id) !== undefined);
    if (!written) throw new Error("The actual written request was not captured.");
    expect(
      await h.cases.handle({ op: "recover", inputId: h.inputId, explicitSourceId: written.id }),
    ).toMatchObject({ status: "not-kept" });
    h.knowledge.directions.change({
      op: "add",
      id: h.offer.directionId,
      scope: h.offer.projectId,
      text: h.offer.text,
      reason: "The captain explicitly asked to keep the offered instruction.",
      heard: { from: "card", card: h.offer.cardId },
    });
    h.cases.saved(h.offer.directionId);
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeUndefined();
    expect(h.supervisor.cards.has(h.offer.cardId)).toBe(false);
    expect(h.cardStore.messages(h.originalCard)).toHaveLength(1);
  });

  it("does not carry an earlier written keep onto newly proposed wording", async () => {
    const h = await fixture();
    h.supervisor.cardActions.replyToCard(h.offer.cardId, "Keep this exact project instruction.");
    const observed = h.cardStore
      .observations(h.offer.cardId)
      .findLast((entry) => h.cardStore.captainInput(entry.id) !== undefined);
    if (!observed) throw new Error("The actual written request was not recorded.");
    await h.cases.handle({ op: "recover", inputId: h.inputId, explicitSourceId: observed.id });
    await expect(h.cases.handle({ op: "ignore", inputId: h.inputId })).rejects.toThrow(
      "pending saving",
    );
    const messageId = h.supervisor.cards.thread(h.offer.cardId).messages.at(-1)?.id;
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.offer.projectId,
      text: "Ask before changing scope in every review.",
      reply: "This different wording needs its own choice.",
      answersMessage: messageId,
    });
    expect(h.consumer.input(h.inputId)?.explicitSourceId).toBeUndefined();
    expect(h.consumer.input(h.inputId)?.choiceOfferId).toBeUndefined();
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "choice-pending",
    });
    expect(h.cardStore.messages(h.originalCard)).toEqual([]);
  });

  it("answers a wording reply on the same offer and retains the replacement revision", async () => {
    const h = await fixture();
    const existing = h.knowledge.directions.change({
      op: "add",
      scope: h.offer.projectId,
      text: "Review the original scope.",
      reason: "An existing project instruction.",
    });
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.offer.projectId,
      directionId: existing.direction.id,
      expectedRevision: existing.direction.revision,
      text: h.text,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const revised =
      "For the next 3 reviews, keep the proposed scope unchanged; ask before adding scope.";
    h.supervisor.cardActions.replyToCard(h.offer.cardId, `Use this wording instead: ${revised}`);
    const messageId = h.supervisor.cards.thread(h.offer.cardId).messages.at(-1)?.id;
    if (messageId === undefined) throw new Error("The actual wording reply is missing.");
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.offer.projectId,
      text: revised,
      reply: "I changed the proposed wording.",
      answersMessage: messageId,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const offer = h.consumer.input(h.inputId)?.offer;
    expect(offer).toMatchObject({
      cardId: h.offer.cardId,
      directionId: existing.direction.id,
      expectedRevision: existing.direction.revision,
      text: revised,
    });
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    const saved = h.knowledge.directions.change({
      op: "revise",
      id: existing.direction.id,
      expectedRevision: existing.direction.revision,
      text: revised,
      reason: "The captain kept the revised wording.",
      heard: { from: "card", card: h.offer.cardId },
    });
    h.cases.saved(existing.direction.id);
    expect(h.consumer.input(h.inputId)?.offer?.savedRevision).toBe(saved.direction.revision);
    expect(h.cardStore.messages(h.originalCard).at(-1)?.text).toContain(revised);
  });

  // INF-11387's plan, part 2 (outside request #406): a replacement shows the
  // current and proposed wording side by side on a wide card, with what the new
  // wording adds marked, and the card's own words in the captain's language.
  // Part any-card-wording: the card writes them in the old and new wording
  // figure, which every reader draws with its labels and marks.
  it("draws a replacement's two wordings marked on a wide card in the captain's language", async () => {
    const h = await fixture();
    const current = "For the next 3 reviews, keep the scope unchanged.";
    const existing = h.knowledge.directions.change({
      op: "add",
      scope: h.offer.projectId,
      text: current,
      reason: "An existing project instruction.",
    });
    setCurrentLanguage("ja");
    cleanup.push(() => setCurrentLanguage("en"));
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.offer.projectId,
      directionId: existing.direction.id,
      expectedRevision: existing.direction.revision,
      text: h.text,
    });
    const card = h.cardStore.get(h.offer.cardId);
    expect(card?.width).toBe("wide");
    expect(card?.title).toBe("今後の作業のために保存しますか？");
    expect(card?.actions.map((action) => action.label)).toEqual(["今回だけ", "新しい文言にする"]);
    const written = parseDocument(card?.body ?? "", { decodeEntities: true });
    const { findAll, findOne, textContent } = DomUtils;
    const figure = findOne(
      (element) => element.attribs["data-inf-wording"] !== undefined,
      written.children,
    );
    expect(
      findAll((element) => element.name === "blockquote", figure ? [figure] : []).map((quote) => [
        Object.keys(quote.attribs),
        textContent(quote),
      ]),
    ).toEqual([
      [["data-inf-before"], current],
      [["data-inf-after"], h.text],
    ]);
    const body = parseDocument(cardBodyMarkup(card?.body ?? "").html, { decodeEntities: true });
    const side = (key: string) => {
      const found = findOne(
        (element) => element.attribs["data-inf-wording-side"] === key,
        body.children,
      );
      if (!found) throw new Error(`The ${key} side is missing.`);
      return found;
    };
    expect(textContent(findAll((e) => e.name === "p", side("before").children))).toBe("現在の文言");
    expect(textContent(findAll((e) => e.name === "p", side("after").children))).toBe(
      "提案する文言",
    );
    const quote = (key: string) =>
      findOne((element) => element.name === "blockquote", side(key).children);
    expect(textContent(quote("before") ?? [])).toBe(current);
    expect(textContent(quote("after") ?? [])).toBe(h.text);
    expect(findAll((e) => e.name === "del", body.children)).toEqual([]);
    expect(
      findAll((e) => e.name === "ins", body.children).map((e) => textContent(e).trim()),
    ).toEqual(["proposed"]);
  });

  // Review of INF-11387's part 2: a project's name is drawn as written, even
  // with the dollar patterns a replacement string would expand.
  it("draws the project's name as written in the catalog's question", async () => {
    const h = await fixture();
    const project = h.projects[0];
    if (!project) throw new Error("The fixture has no project.");
    project.name = "Money$$ & A$'s";
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.offer.projectId,
      text: h.text,
    });
    const body = parseDocument(h.cardStore.get(h.offer.cardId)?.body ?? "", {
      decodeEntities: true,
    });
    const strong = DomUtils.findOne((element) => element.name === "strong", body.children);
    expect(DomUtils.textContent(strong ?? [])).toBe("Money$$ & A$'s");
  });

  // Review of INF-11387's part 2: the reason an ended Keep card shows is in
  // the captain's language, like the rest of the card.
  it("ends a withdrawn offer with its reason in the captain's language", async () => {
    const h = await fixture();
    setCurrentLanguage("ja");
    cleanup.push(() => setCurrentLanguage("en"));
    h.projects.splice(0);
    h.cases.sweep();
    expect(h.cardStore.chosenAction(h.offer.cardId)).toBe(
      "指定されたプロジェクトはもう利用できません。",
    );
  });

  // INF-11502 finding 2: a correction to a First mate only rule was offered
  // as a second rule beside it, because inspect named no kept rule and an
  // offer could not replace one outside a project.
  it("lists the case project's kept directions on inspect, never another project's", async () => {
    const h = await fixture();
    const project = h.knowledge.directions.change({
      op: "add",
      scope: h.offer.projectId,
      text: "Ask before adding scope to a review.",
      reason: "A kept project instruction.",
    });
    const firstmateOnly = h.knowledge.directions.change({
      op: "add",
      scope: "captain",
      text: "Every crewmate that ships code changes, reviews included, runs on the build computer.",
      reason: "A kept First mate only instruction.",
    });
    h.projects.push({ id: "another-project", name: "Another project", path: "/projects/other" });
    h.knowledge.directions.change({
      op: "add",
      scope: "another-project",
      text: "Another project's own rule.",
      reason: "A kept instruction for another project.",
    });
    const inspected = (await h.cases.handle({ op: "inspect", inputId: h.inputId })) as {
      keptDirections: unknown[];
    };
    expect(inspected.keptDirections).toEqual(
      expect.arrayContaining([
        {
          directionId: `d:${project.direction.id}`,
          revision: 1,
          reach: "Sample project",
          text: "Ask before adding scope to a review.",
        },
        {
          directionId: `d:${firstmateOnly.direction.id}`,
          revision: 1,
          reach: "First mate only",
          text: "Every crewmate that ships code changes, reviews included, runs on the build computer.",
        },
      ]),
    );
    expect(inspected.keptDirections).toHaveLength(2);
  });

  it("offers new wording for a First mate only rule on the same card and keeps its reach", async () => {
    const h = await fixture();
    const kept = h.knowledge.directions.change({
      op: "add",
      scope: "captain",
      text: "Every crewmate that ships code changes, reviews included, runs on the build computer.",
      reason: "A kept First mate only instruction.",
    });
    const reworded =
      "Every crewmate that ships code changes runs on the build computer; reviews do not.";
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      directionId: `d:${kept.direction.id}`,
      expectedRevision: kept.direction.revision,
      text: reworded,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const offer = h.consumer.input(h.inputId)?.offer;
    expect(offer).toMatchObject({
      cardId: h.offer.cardId,
      directionId: `d:${kept.direction.id}`,
      projectId: "captain",
      expectedRevision: 1,
      text: reworded,
    });
    const card = h.cardStore.get(h.offer.cardId);
    expect(card?.body).toContain("Keep this instruction for your first mate only?");
    expect(card?.body).toContain(`<blockquote data-inf-before>${kept.direction.text}</blockquote>`);
    expect(card?.actions?.find((action) => action.id === h.offer.keepActionId)?.label).toBe(
      "Keep new wording",
    );
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    h.knowledge.directions.change({
      op: "revise",
      id: kept.direction.id,
      expectedRevision: kept.direction.revision,
      text: reworded,
      reason: "The captain kept the new wording.",
      heard: { from: "card", card: h.offer.cardId },
    });
    h.cases.saved(kept.direction.id);
    expect(h.consumer.input(h.inputId)?.offer?.savedRevision).toBe(2);
    expect(h.cardStore.messages(h.originalCard).at(-1)?.text).toBe(
      `Kept for your first mate only: ${reworded}`,
    );
    const live = h.knowledge.directions
      .standing({ kind: "firstmate", origin: "agent", canCreate: false })
      .map(({ scope, text }) => ({ scope, text }));
    expect(live).toEqual([{ scope: "captain", text: reworded }]);
  });

  it("never confirms a newer revision against an older replacement choice", async () => {
    const h = await fixture();
    const original = h.knowledge.directions.change({
      op: "add",
      text: "Review the original scope.",
      scope: h.offer.projectId,
      reason: "An existing project instruction.",
    });
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      projectId: h.offer.projectId,
      directionId: original.direction.id,
      expectedRevision: original.direction.revision,
      text: h.text,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const offer = h.consumer.input(h.inputId)?.offer;
    if (!offer) throw new Error("The replacement proposal was not recorded.");
    h.supervisor.cardActions.act(offer.cardId, offer.keepActionId, "chrome");
    h.knowledge.directions.change({
      op: "revise",
      id: original.direction.id,
      expectedRevision: original.direction.revision,
      text: "A separately chosen newer instruction.",
      reason: "Another explicit change.",
    });
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "not-kept",
    });
    expect(h.tasks.capture.openCardTaskFor(offer.cardId)).toBeDefined();
    expect(() =>
      h.knowledge.directions.change({
        op: "revise",
        id: original.direction.id,
        expectedRevision: original.direction.revision,
        text: h.text,
        reason: "Retry the old choice.",
      }),
    ).toThrow();
    expect(h.cardStore.messages(h.originalCard)).toEqual([]);
  });

  it("queues saved wording once only for declared active workers in that project", async () => {
    const h = await fixture();
    const project = h.repos.ensurePersonal(h.paths.fleetDir);
    h.projects.push({ id: project.id, name: project.name, path: h.paths.fleetDir });
    const worker = await h.supervisor.intake.commission({
      title: "An active review",
      intent: intentOf("Review the current project scope."),
      repoId: project.id,
    });
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(1));
    await h.cases.handle({ op: "offer", inputId: h.inputId, projectId: project.id, text: h.text });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const offer = h.consumer.input(h.inputId)?.offer;
    if (!offer) throw new Error("The live worker's project offer was not recorded.");
    seedTask(h.tasks, {
      id: "other-project-work",
      title: "Review another project",
      status: "running",
      repoId: "another-project",
    });
    seedTask(h.tasks, {
      id: "unstarted-project-work",
      title: "An unstarted review",
      status: "queued",
      startPolicy: "on-request",
      repoId: offer.projectId,
    });
    h.supervisor.cardActions.act(offer.cardId, offer.keepActionId, "chrome");
    const saved = h.knowledge.directions.change({
      op: "add",
      id: offer.directionId,
      scope: offer.projectId,
      text: offer.text,
      reason: "The captain kept the displayed project instruction.",
      heard: { from: "card", card: offer.cardId },
    });
    h.cases.saved(offer.directionId);
    expect(
      await h.cases.handle({
        op: "guide",
        inputId: h.inputId,
        affectedTaskIds: [
          worker.taskId,
          worker.taskId,
          "other-project-work",
          "unstarted-project-work",
        ],
      }),
    ).toEqual({ status: "complete", told: [worker.taskId] });
    await vi.waitFor(() => expect(h.crewmate.steers).toHaveLength(1));
    expect(h.crewmate.steers[0]?.text).toContain(h.text);
    expect(
      h.inbox.woken(
        worker.taskId,
        `kept-direction:${offer.directionId}:${saved.direction.revision}`,
      ),
    ).toBe(true);
    expect(h.inbox.allFor("other-project-work")).toEqual([]);
    expect(h.inbox.allFor("unstarted-project-work")).toEqual([]);
    expect(
      await h.cases.handle({ op: "guide", inputId: h.inputId, affectedTaskIds: [worker.taskId] }),
    ).toMatchObject({ status: "handled" });
    expect(h.crewmate.steers).toHaveLength(1);
  });

  it("requires an affected-work declaration and refuses stale saved wording", async () => {
    const h = await fixture();
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    const saved = h.knowledge.directions.change({
      op: "add",
      id: h.offer.directionId,
      scope: h.offer.projectId,
      text: h.offer.text,
      reason: "The captain kept this exact wording.",
      heard: { from: "card", card: h.offer.cardId },
    });
    h.cases.saved(h.offer.directionId);
    await expect(h.cases.handle({ op: "guide", inputId: h.inputId })).rejects.toThrow(
      "Declare affected",
    );
    h.knowledge.directions.change({
      op: "revise",
      id: h.offer.directionId,
      expectedRevision: saved.direction.revision,
      text: "A separately approved instruction.",
      reason: "The captain changed this instruction.",
    });
    await expect(
      h.cases.handle({ op: "guide", inputId: h.inputId, affectedTaskIds: ["original-work"] }),
    ).rejects.toThrow("changed after saving");
    expect(
      h.inbox.allFor("original-work").filter((row) => row.facts?.kind === "kept-project-direction"),
    ).toEqual([]);
    expect(h.consumer.input(h.inputId)).toBeDefined();
    expect(await h.cases.handle({ op: "ignore", inputId: h.inputId })).toEqual({
      status: "ignored",
    });
    expect(h.consumer.input(h.inputId)).toBeUndefined();
  });

  it("withdraws an unchosen offer when its target project is removed, without changing the original work", async () => {
    const h = await fixture();
    h.projects.splice(0);
    h.cases.sweep();
    expect(h.supervisor.cards.has(h.offer.cardId)).toBe(false);
    expect(h.consumer.input(h.inputId)).toBeUndefined();
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeUndefined();
    expect(h.tasks.get("original-work")).toMatchObject({
      status: h.before?.status,
      gate: h.before?.gate,
    });
    expect(h.cardStore.messages(h.originalCard)).toEqual([]);
  });

  it("does not claim saving after the target project disappears", async () => {
    const h = await fixture();
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    h.projects.splice(0);
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "not-kept",
    });
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeDefined();
    expect(h.cardStore.messages(h.originalCard)).toEqual([]);
  });
  it("asks once more after a turn ends without the save, then lets the first mate say why", async () => {
    // Intent: review findings - a failed save after Keep was never asked about
    // again, and then a retry on a clock had no end; the captain is told why.
    const h = await fixture();
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    const selected = () =>
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "correction-review" && row.facts.selected === true);
    const first = selected();
    expect(first).toHaveLength(1);
    expect(first[0]?.facts).not.toHaveProperty("retry");
    h.cases.sweep();
    expect(selected()).toEqual(first);
    // The first mate's turn handled the ask, and its save did not land.
    h.inbox.ack(first.map((row) => row.id));
    h.cases.sweep();
    h.cases.sweep();
    const retry = selected();
    expect(retry).toHaveLength(1);
    expect(retry[0]?.facts).toMatchObject({ inputId: h.inputId, selected: true, retry: true });
    // Its turn ended without the save too: the app asks no more, however long it waits.
    h.inbox.ack(retry.map((row) => row.id));
    vi.setSystemTime(Date.now() + INBOX_DEDUPE_WINDOW_MS + 1);
    h.cases.sweep();
    expect(selected()).toEqual([]);
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeDefined();
    await expect(h.cases.handle({ op: "ignore", inputId: h.inputId })).rejects.toThrow(
      "pending saving",
    );
    const why = "I could not save this instruction: the project's directions were unavailable.";
    const operation = h.tasks.capture.openCardTaskFor(h.offer.cardId);
    expect(await h.cases.handle({ op: "ignore", inputId: h.inputId, reply: why })).toEqual({
      status: "ignored",
    });
    // The captain's Keep took the offer card off the stack, so they read the
    // reason on the card they replied on, which is still shown, and in the feed.
    expect(h.supervisor.cards.has(h.offer.cardId)).toBe(false);
    expect(h.supervisor.cards.has(h.originalCard)).toBe(true);
    expect(h.cardStore.messages(h.originalCard).at(-1)?.text).toBe(why);
    expect(
      recentFeed(h.tasks, new ActivityStore(h.db), 200).filter(
        (line) => line.taskKey === operation?.key,
      ),
    ).toEqual([expect.objectContaining({ text: why })]);
    expect(h.consumer.input(h.inputId)).toBeUndefined();
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeUndefined();
  });

  it("does not ask again when a different revision landed after the Keep", async () => {
    // Intent: review finding - only a save that has not landed is asked about
    // again; another wording needs the first mate's new offer instead.
    const h = await fixture();
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    const selected = () =>
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "correction-review" && row.facts.selected === true);
    h.inbox.ack(selected().map((row) => row.id));
    h.knowledge.directions.change({
      op: "add",
      id: h.offer.directionId,
      scope: h.offer.projectId,
      text: "A different instruction someone saved meanwhile.",
      reason: "Another explicit change.",
    });
    h.cases.sweep();
    expect(selected()).toEqual([]);
  });

  it("ends the case when Keep is chosen on wording no offer recorded", async () => {
    // Intent: review finding - a Keep on a card the first mate revised outside
    // the offer was retained with nothing queued, pending forever.
    const h = await fixture();
    const shown = h.supervisor.cards.shown(h.offer.cardId);
    if (!shown) throw new Error("The offer is not shown.");
    h.supervisor.cards.addFirstmateCard({
      id: h.offer.cardId,
      title: shown.title,
      body: "<p>Keep a reworded instruction that no offer recorded?</p>",
      actions: shown.actions,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    expect(h.supervisor.cards.shown(h.offer.cardId)?.offerId).not.toBe(
      h.consumer.input(h.inputId)?.offer?.cardOfferId,
    );
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    expect(h.consumer.input(h.inputId)).toBeUndefined();
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeUndefined();
    expect(
      h.inbox.allFor(FIRSTMATE_RECIPIENT).filter((row) => row.facts?.kind === "correction-review"),
    ).toEqual([]);
    expect(h.tasks.get("original-work")?.gate).toEqual(h.before?.gate);
  });

  it("does not check a reply on the open offer's own card as a new correction", async () => {
    // Intent: review finding - wording replies on the offer card were sent to
    // a paid reply check and could open a second offer for the same instruction.
    const h = await fixture();
    const enqueue = vi.fn();
    const sources = new CorrectionSources({
      cards: h.cardStore,
      consumer: { enqueue },
      allowed: () => true,
      offerCard: (id) => h.cases.offering(id),
      task: (id) => h.tasks.get(id),
      project: () => undefined,
    });
    const stop = h.cardStore.onCaptainInteraction((id) => {
      const input = h.cardStore.captainInput(id);
      if (input) sources.card(input);
    });
    cleanup.push(stop);
    h.supervisor.cardActions.replyToCard(
      h.offer.cardId,
      "Use this wording instead: ask before adding scope in every review.",
    );
    expect(enqueue).not.toHaveBeenCalled();
    h.supervisor.cardActions.replyToCard(
      h.originalCard,
      "From now on, ask before changing the plan.",
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it("purges every pending check, case and ask with the captain's words", async () => {
    // Intent: review finding - the Settings purge left reply-check cases,
    // keyed by their source rather than a task, holding the captain's words.
    const h = await fixture();
    h.supervisor.cardActions.replyToCard(h.offer.cardId, "Keep it, but for this project only.");
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    expect(h.cardStore.observations(h.offer.cardId)).not.toEqual([]);
    const state = correctionState(
      { latestReply: "Always ask first.", preceding: [], unavailableContext: false },
      CORRECTION_EXCERPT_BYTE_LIMIT,
    );
    if (!state) throw new Error("The second source must fit.");
    h.consumer.enqueue(
      { key: "card:second-input", kind: "card", cardId: h.originalCard, at: 1_000 },
      state,
    );
    h.cases.purge();
    expect(h.inbox.allFor(CORRECTION_QUESTIONS)).toEqual([]);
    expect(h.inbox.allFor(CORRECTION_CASES)).toEqual([]);
    expect(
      h.inbox.allFor(FIRSTMATE_RECIPIENT).filter((row) => row.facts?.kind === "correction-review"),
    ).toEqual([]);
    expect(h.cardStore.observations(h.offer.cardId)).toEqual([]);
    h.cases.sweep();
    await h.consumer.drain();
    expect(h.inbox.allFor(CORRECTION_CASES)).toEqual([]);
  });

  it("does not tell the captain Kept for an unheard revision, and confirms once revised with heard", async () => {
    // Intent: issue #612 / INF-9628 gap (c) - recover must not post Kept for an
    // unheard revision, and must let the first mate re-cite the offer card.
    const h = await fixture();
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    h.knowledge.directions.change({
      op: "add",
      id: h.offer.directionId,
      scope: h.offer.projectId,
      text: h.offer.text,
      reason: "Saved without citing the offer card.",
    });
    const first = await h.cases.handle({ op: "recover", inputId: h.inputId });
    expect(first).toMatchObject({
      status: "not-kept",
      directionId: h.offer.directionId,
      expectedRevision: 1,
      cardId: h.offer.cardId,
    });
    expect((first as { message: string }).message).toContain(`from "${h.offer.cardId}"`);
    expect(h.cardStore.messages(h.originalCard)).toEqual([]);
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeDefined();
    // Calling recover again while still unheard keeps the same actionable message.
    const again = await h.cases.handle({ op: "recover", inputId: h.inputId });
    expect(again).toMatchObject({
      status: "not-kept",
      expectedRevision: 1,
      cardId: h.offer.cardId,
    });
    expect((again as { message: string }).message).toContain(`from "${h.offer.cardId}"`);
    // Revising with heard from the offer card completes recovery and posts Kept once.
    h.knowledge.directions.change({
      op: "revise",
      id: h.offer.directionId,
      expectedRevision: 1,
      text: h.offer.text,
      reason: "Re-cited the offer card.",
      heard: { from: "card", card: h.offer.cardId },
    });
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
      direction: { revision: 2, heard: { from: "card", card: h.offer.cardId } },
    });
    expect(h.cardStore.messages(h.originalCard)).toHaveLength(1);
    expect(h.cardStore.messages(h.originalCard)[0]?.text).toContain(h.offer.text);
    expect(h.tasks.capture.openCardTaskFor(h.offer.cardId)).toBeUndefined();
  });

  it("keeps a pre-existing confirmed case kept without reopening or queuing a retry", async () => {
    // Intent: INF-9679 finding f-recover-reopens-kept-cases - a case confirmed
    // before heard readback existed already has savedRevision and must stay kept
    // through recover, sweep and guide.
    const h = await fixture();
    h.supervisor.cardActions.act(h.offer.cardId, h.offer.keepActionId, "chrome");
    h.knowledge.directions.change({
      op: "add",
      id: h.offer.directionId,
      scope: h.offer.projectId,
      text: h.offer.text,
      reason: "Saved before heard readback existed.",
    });
    const current = h.consumer.input(h.inputId);
    if (!current?.offer) throw new Error("Missing offer.");
    h.inbox.revise(h.inputId, {
      facts: { ...current, offer: { ...current.offer, savedRevision: 1 } },
    });
    h.inbox.ack(
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "correction-review")
        .map((row) => row.id),
    );
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
      direction: { revision: 1 },
    });
    h.cases.sweep();
    expect(
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "correction-review" && row.facts.selected === true),
    ).toEqual([]);
    expect(await h.cases.handle({ op: "guide", inputId: h.inputId, affectedTaskIds: [] })).toEqual({
      status: "complete",
      told: [],
    });
  });
});

// INF-11646's approved plan, part keep-reach (the captain's pick: "Two Keep
// buttons: the proposed reach and one other, such as everywhere"): the card
// names where a kept rule applies, and Keep saves at the pressed button's reach.
describe("where a kept correction applies", () => {
  const actionsOf = (h: Awaited<ReturnType<typeof fixture>>) =>
    h.cardStore
      .get(h.offer.cardId)
      ?.actions?.map(({ id, label, default: chosen }) => ({ id, label, default: chosen }));
  const save = (h: Awaited<ReturnType<typeof fixture>>, scope: string) =>
    h.knowledge.directions.change({
      op: "add",
      id: h.offer.directionId,
      text: h.text,
      scope,
      reason: "The captain pressed a Keep on the offer.",
      heard: { from: "card", card: h.offer.cardId },
    });

  it("names the proposed reach on the question and default Keep, and the other on a second Keep", async () => {
    const h = await fixture();
    const offered = await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      reach: "sample-project",
      secondReach: "everywhere",
      text: h.text,
    });
    expect(offered).toMatchObject({
      direction: { scope: "sample-project", secondScope: "everywhere" },
    });
    expect(h.cardStore.get(h.offer.cardId)?.body).toContain(
      "<p>Keep this instruction for <strong>Sample project</strong>?</p>",
    );
    expect(actionsOf(h)).toEqual([
      { id: "just-this-time", label: "Just this time", default: undefined },
      { id: "keep-other", label: "Keep everywhere", default: undefined },
      { id: "keep", label: "Keep for Sample project", default: true },
    ]);
  });

  it("binds the case to the second Keep's reach once pressed, and confirms no save at the first", async () => {
    const h = await fixture();
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      reach: "sample-project",
      secondReach: "everywhere",
      text: h.text,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    h.supervisor.cardActions.act(h.offer.cardId, "keep-other", "chrome");
    expect(h.consumer.input(h.inputId)?.offer).toMatchObject({
      projectId: "everywhere",
      keepActionId: "keep-other",
    });
    expect(h.cases.keepReach(h.offer.cardId, "keep-other")).toBe("everywhere");
    expect(h.cases.keepReach(h.offer.cardId, "keep")).toBeNull();
    expect(h.cases.keepReach("another-card", "keep-other")).toBeUndefined();
    save(h, "sample-project");
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "not-kept",
    });
    expect(h.cardStore.messages(h.originalCard)).toEqual([]);
  });

  it("confirms a second Keep saved at its own reach, in the words of that reach", async () => {
    const h = await fixture();
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      reach: "sample-project",
      secondReach: "everywhere",
      text: h.text,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    h.supervisor.cardActions.act(h.offer.cardId, "keep-other", "chrome");
    save(h, "everywhere");
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
      direction: { scope: "everywhere", text: h.text },
    });
    expect(h.cardStore.messages(h.originalCard).at(-1)?.text).toBe(`Kept everywhere: ${h.text}`);
  });

  it("offers a correction for the first mate only, without a project, and guides no crewmate", async () => {
    const h = await fixture();
    await h.cases.handle({ op: "offer", inputId: h.inputId, reach: "captain", text: h.text });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    expect(h.cardStore.get(h.offer.cardId)?.body).toContain(
      "<p>Keep this instruction for your first mate only?</p>",
    );
    expect(actionsOf(h)).toEqual([
      { id: "just-this-time", label: "Just this time", default: undefined },
      { id: "keep", label: "Keep for your first mate only", default: true },
    ]);
    h.supervisor.cardActions.act(h.offer.cardId, "keep", "chrome");
    save(h, "captain");
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
    });
    expect(h.cardStore.messages(h.originalCard).at(-1)?.text).toBe(
      `Kept for your first mate only: ${h.text}`,
    );
    expect(
      await h.cases.handle({
        op: "guide",
        inputId: h.inputId,
        affectedTaskIds: ["original-work"],
      }),
    ).toEqual({ status: "complete", told: [] });
  });

  it("moves a replacement to another reach, keeping its id and history", async () => {
    const h = await fixture();
    const kept = h.knowledge.directions.change({
      op: "add",
      scope: "sample-project",
      text: "Ask before adding scope to a review.",
      reason: "A kept project instruction.",
    });
    await h.cases.handle({
      op: "offer",
      inputId: h.inputId,
      directionId: `d:${kept.direction.id}`,
      expectedRevision: 1,
      reach: "everywhere",
      text: h.text,
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    expect(actionsOf(h)?.at(-1)).toEqual({ id: "keep", label: "Keep everywhere", default: true });
    h.supervisor.cardActions.act(h.offer.cardId, "keep", "chrome");
    h.knowledge.directions.change({
      op: "revise",
      id: kept.direction.id,
      expectedRevision: 1,
      text: h.text,
      scope: "everywhere",
      reason: "The captain kept the new wording everywhere.",
      heard: { from: "card", card: h.offer.cardId },
    });
    expect(await h.cases.handle({ op: "recover", inputId: h.inputId })).toMatchObject({
      status: "kept",
    });
    const read = h.knowledge.directions.read({ id: kept.direction.id });
    expect(read.state === "ready" && read.direction).toMatchObject({
      id: kept.direction.id,
      scope: "everywhere",
      revision: 2,
      history: [
        { revision: 2, scope: "everywhere" },
        { revision: 1, scope: "sample-project" },
      ],
    });
  });

  it("guides running work in every project, and work with none, for an everywhere keep", async () => {
    const h = await fixture();
    const project = h.repos.ensurePersonal(h.paths.fleetDir);
    h.projects.push({ id: project.id, name: project.name, path: h.paths.fleetDir });
    const worker = await h.supervisor.intake.commission({
      title: "An active review",
      intent: intentOf("Review the current project scope."),
      repoId: project.id,
    });
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(1));
    await h.cases.handle({ op: "offer", inputId: h.inputId, reach: "everywhere", text: h.text });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    h.supervisor.cardActions.act(h.offer.cardId, "keep", "chrome");
    save(h, "everywhere");
    h.cases.saved(h.offer.directionId);
    expect(
      await h.cases.handle({ op: "guide", inputId: h.inputId, affectedTaskIds: [worker.taskId] }),
    ).toEqual({ status: "complete", told: [worker.taskId] });
    await vi.waitFor(() => expect(h.crewmate.steers).toHaveLength(1));
    expect(h.crewmate.steers[0]?.text).toContain(
      "The captain kept this instruction everywhere, for every project's work",
    );
  });

  // Formal verification, bounded check of the rule "a Keep saves at exactly the
  // reach its button names" (outside request #454): every reach, every second
  // reach or none, every button, and every scope the save could land at.
  it("saves a pressed Keep at exactly the reach its button names, for every offer and press", async () => {
    const REACHES = ["sample-project", "everywhere", "captain"] as const;
    const NAMED: Record<string, string | null> = {
      "Keep for Sample project": "sample-project",
      "Keep everywhere": "everywhere",
      "Keep for your first mate only": "captain",
      "Just this time": null,
    };
    let cases = 0;
    for (const reach of REACHES) {
      for (const second of [undefined, ...REACHES.filter((r) => r !== reach)]) {
        const offered = await fixture();
        await offered.cases.handle({
          op: "offer",
          inputId: offered.inputId,
          reach,
          ...(second ? { secondReach: second } : {}),
          text: offered.text,
        });
        const buttons = actionsOf(offered) ?? [];
        expect(buttons).toHaveLength(second ? 3 : 2);
        for (const button of buttons) {
          const named = NAMED[button.label ?? ""];
          expect(named, `"${button.label}" names a reach this check knows`).not.toBeUndefined();
          for (const landed of REACHES) {
            if (named === null && landed !== reach) continue;
            const h = await fixture();
            await h.cases.handle({
              op: "offer",
              inputId: h.inputId,
              reach,
              ...(second ? { secondReach: second } : {}),
              text: h.text,
            });
            h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
            h.supervisor.cardActions.act(h.offer.cardId, button.id, "chrome");
            const where = `${reach}/${second ?? "-"} pressed "${button.label}", saved at ${landed}`;
            if (named === null) {
              // Just this time ends the case at once, so no reach is left to save at.
              expect(h.cases.keepReach(h.offer.cardId, button.id), where).toBeUndefined();
              expect(h.consumer.input(h.inputId), where).toBeUndefined();
              continue;
            }
            expect(h.cases.keepReach(h.offer.cardId, button.id), where).toBe(named);
            save(h, landed);
            const recovered = (await h.cases.handle({ op: "recover", inputId: h.inputId })) as {
              status: string;
            };
            expect(recovered.status, where).toBe(landed === named ? "kept" : "not-kept");
            cases += 1;
          }
        }
      }
    }
    // 3 reaches x (no second Keep: 1 Keep, or 2 second reaches: 2 Keeps) x 3 landing scopes.
    expect(cases).toBe(3 * (1 + 2 * 2) * 3);
  });

  it("refuses a second reach that repeats the first, or names no reach", async () => {
    const h = await fixture();
    await expect(
      h.cases.handle({
        op: "offer",
        inputId: h.inputId,
        reach: "everywhere",
        secondReach: "everywhere",
        text: h.text,
      }),
    ).rejects.toThrow("secondReach names the offer's own reach");
    await expect(
      h.cases.handle({
        op: "offer",
        inputId: h.inputId,
        reach: "sample-project",
        secondReach: "removed-project",
        text: h.text,
      }),
    ).rejects.toThrow('secondReach "removed-project" is not');
    await expect(
      h.cases.handle({ op: "offer", inputId: h.inputId, reach: "removed-project", text: h.text }),
    ).rejects.toThrow("Name reach");
  });
});
