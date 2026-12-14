/**
 * Careful review on a plan card (INF-7994, the captain: "careful review vs
 * not is an orthogonal choice that should not affect the technical
 * decisions"): the app draws a careful review tick on each part's row, a
 * plan card never asks it itself, and filing reads the ticks apart from
 * every answer about the approach (docs/card-authoring.md, "Questions in
 * the body").
 */
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { KeptTaskRecords } from "../storage/keptTaskRecords";
import { stampPlanChainTicks } from "../storage/planChainTicks";

fakeCrewTimersEachTest();

const PRIVACY = {
  id: "privacy-page",
  title: "Publish the privacy page",
  kind: "implement" as const,
  goal: "Publish the app's privacy page, which Google's verification request names.",
  needs: [],
};
const GUARD = {
  id: "guard",
  title: "Add the sign-in guard",
  kind: "implement" as const,
  goal: "Never offer a sign-in Google has not verified.",
  needs: [],
};
const byTitle = (h: { tasks: { list(): { title: string; id: string }[] } }, title: string) =>
  h.tasks.list().find((row) => row.title === title);
const shownBody = (h: Awaited<ReturnType<typeof plannerWithPlanCard>>) =>
  h.cardStore.listOpen().find((card) => card.taskId === h.taskId)?.body ?? "";
/** The app's strip of when each part and step starts, after the plan's own words. */
const section = (body: string) => body.slice(0, body.indexOf("</section>"));
/** The English of each saved fact in a card body, in order. */
const lines = (body: string) =>
  [...body.matchAll(/<(?:p|span|div)[^>]*data-inf-said="[^"]*"[^>]*>([^<]*)</g)].map((hit) =>
    (hit[1] ?? "").replaceAll("&quot;", '"'),
  );

describe("careful review on a plan card's part rows", () => {
  // The captain's pick on INF-7994: careful review sits on each part's row, beside the answer
  // that builds it, apart from every question's options.
  it("draws a careful review tick on each part's row, ticking and marking a part with a review reason", async () => {
    const PHONE = {
      id: "phone",
      title: "Show the chain on the phone",
      kind: "implement" as const,
      goal: "The phone draws the chain.",
      when: { question: "show-chain", values: ["draw"] },
      review: "It changes what every phone draws.",
      needs: [{ on: "guard" }],
    };
    const h = await plannerWithPlanCard({
      body: '<fieldset><legend>Show the chain</legend><label><input type="radio" name="show-chain" value="draw"> Draw it</label><label><input type="radio" name="show-chain" value="list" data-inf-recommended> List it</label><label><input type="radio" name="show-chain" value="other" data-inf-write-in> Something else</label></fieldset>',
      parts: [GUARD, PHONE],
      required_actions: [],
    });
    const rows = [
      ...section(shownBody(h)).matchAll(/<li data-inf-plan-part="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g),
    ];
    expect(rows.map((row) => row[1])).toEqual(["guard", "phone"]);
    // Each row's words, before the chart's track beside them.
    const [guard, phone] = rows.map((row) => (row[2] ?? "").split('<span class="inf-gantt"')[0]);
    expect(guard).toContain('<input type="checkbox" name="careful" value="guard">');
    expect(lines(guard ?? "")).toEqual([
      "Starts when you approve this plan",
      "Build part 1 with a careful review",
    ]);
    expect(phone).toContain(
      '<input type="checkbox" name="careful" value="phone" checked data-inf-recommended>',
    );
    expect(lines(phone ?? "")).toEqual([
      "Starts after part 1 merges",
      "Only if you choose “Draw it”",
      "Build part 2 with a careful review",
    ]);
    expect(phone).toContain(`<p class="inf-plan-careful-why">${PHONE.review}</p>`);
    // The ticks are one question, labelled apart from the body's own questions.
    expect(section(shownBody(h))).toMatch(
      /<span id="inf-plan-careful-prompt" hidden data-inf-said="[^"]*">Careful review<\/span><div role="group" aria-labelledby="inf-plan-careful-prompt">/,
    );
  });

  // INF-9056, the captain: "one part still needs to offer that option, cuz otherwise how would i
  // ask for a careful build?"
  it("draws the careful review tick on a plan of one part, and files the part at Careful when it is ticked", async () => {
    const plan = async () => {
      const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
      return { h, strip: section(shownBody(h)) };
    };
    const { h, strip } = await plan();
    const rows = [...strip.matchAll(/<li[^>]*data-inf-plan-part="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g)];
    expect(rows.map((row) => row[1])).toEqual(["guard"]);
    expect(rows[0]?.[2]).toContain('<input type="checkbox" name="careful" value="guard">');
    expect(lines(rows[0]?.[2] ?? "")).toEqual([
      "Starts when you approve this plan",
      "Build part 1 with a careful review",
    ]);
    const rigorOf = (one: typeof h) =>
      one.tasks.policiesOf(one.tasks.get(byTitle(one, GUARD.title)?.id ?? ""))?.rigor.value;
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [{ name: "careful", values: ["guard"], changed: true }],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.careful).toEqual(["guard"]);
    expect(rigorOf(h)).toBe("reviewed");

    const { h: plain } = await plan();
    plain.supervisor.cardActions.act(plain.plan.id, "build", "chrome", { answers: [] });
    await tick();
    const unticked = plain.supervisor.startPlan(plain.taskId);
    if ("refused" in unticked) throw new Error(unticked.refused);
    expect(unticked.careful).toEqual([]);
    expect(rigorOf(plain)).not.toBe("reviewed");
  });

  // The captain on INF-7994: "careful review vs not is an orthogonal choice that should not affect
  // the technical decisions". The ticks on the part rows ask it for every part, whatever the answer.
  it("files a ticked part its answer builds at Careful, and nothing for a ticked part its answer leaves out", async () => {
    const DRAW = {
      id: "phone",
      title: "Show the chain on the phone",
      kind: "implement" as const,
      goal: "The phone draws the chain.",
      when: { question: "show-chain", values: ["draw"] },
      needs: [{ on: "guard" }],
    };
    const LIST = {
      id: "list",
      title: "List the chain on the phone",
      kind: "implement" as const,
      goal: "The phone lists the chain.",
      when: { question: "show-chain", values: ["list"] },
      needs: [{ on: "guard" }],
    };
    const h = await plannerWithPlanCard({ parts: [GUARD, DRAW, LIST], required_actions: [] });
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [
        { name: "show-chain", values: ["list"], changed: true },
        { name: "careful", values: ["phone", "list"], changed: true },
      ],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["guard", "list"]);
    const rigor = (title: string) =>
      h.tasks.policiesOf(h.tasks.get(byTitle(h, title)?.id ?? ""))?.rigor.value;
    expect(rigor(LIST.title)).toBe("reviewed");
    expect(rigor(GUARD.title)).not.toBe("reviewed");
    expect(byTitle(h, DRAW.title)).toBeUndefined();
  });

  // INF-7994: careful review is a choice apart from the approach, so clearing every tick files
  // nothing at Careful, even when the approach question's values happen to be part ids.
  it("files no part at Careful when the captain clears every tick, whatever the approach answer", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD, PRIVACY], required_actions: [] });
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [
        { name: "first", values: ["guard", "privacy-page"], changed: true },
        { name: "careful", values: [], changed: true },
      ],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["guard", "privacy-page"]);
    for (const title of [GUARD.title, PRIVACY.title])
      expect(h.tasks.policiesOf(h.tasks.get(byTitle(h, title)?.id ?? ""))?.rigor.value).not.toBe(
        "reviewed",
      );
  });

  // A plan card saved between alphas 91 and 98 offered careful review in a part's own question
  // (INF-7784's rule); once its chain took the tick reading (INF-8230's conversion) it still files
  // as its captain answered, though emit_card now refuses it.
  it("files a converted saved card's part at Careful when its own question's answer holds one of its careful values", async () => {
    const PHONE = {
      id: "phone",
      title: "Show the chain on the phone",
      kind: "implement" as const,
      goal: "The phone draws the chain.",
      when: {
        question: "build-phone",
        values: ["build", "build-careful"],
        careful: ["build-careful"],
      },
      needs: [{ on: "guard", moment: "approved" as const }],
    };
    const saved = async () => {
      const h = await plannerWithPlanCard({
        parts: [
          GUARD,
          { ...PHONE, when: { question: "build-phone", values: ["build", "build-careful"] } },
        ],
        required_actions: [],
      });
      const offer = h.tasks.get(h.taskId)?.delivery?.requiredActionOffer;
      if (!offer?.chain) throw new Error("the plan card kept no chain");
      // Kept as those alphas kept it: no row ticks, so its own careful list is read by its part ids.
      const { rowTicks: _drawn, ...kept } = offer.chain;
      h.tasks.delivery.recordPermissionRecords(h.taskId, {
        requiredActionOffer: { ...offer, chain: { ...kept, parts: [GUARD, PHONE] } },
      });
      return h;
    };
    const h = await saved();
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [
        { name: "build-phone", values: ["build-careful"], changed: true },
        { name: "review", values: ["guard"], changed: true },
      ],
    });
    await tick();
    // The migration runs at a start, before anything reads the saved rows it writes.
    stampPlanChainTicks(h.db);
    KeptTaskRecords.of(h.db).forgetAll();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.careful).toEqual(["guard", "phone"]);
    expect(h.tasks.policiesOf(h.tasks.get(byTitle(h, PHONE.title)?.id ?? ""))?.rigor.value).toBe(
      "reviewed",
    );

    const h2 = await saved();
    h2.supervisor.cardActions.act(h2.plan.id, "build", "chrome", {
      answers: [{ name: "build-phone", values: ["build"], changed: true }],
    });
    await tick();
    stampPlanChainTicks(h2.db);
    KeptTaskRecords.of(h2.db).forgetAll();
    const plain = h2.supervisor.startPlan(h2.taskId);
    if ("refused" in plain) throw new Error(plain.refused);
    expect(plain.filed.map((entry) => entry.id)).toEqual(["guard", "phone"]);
    expect(plain.careful).toEqual([]);
  });

  it("refuses a plan card whose part offers careful review as an option of its question", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    await expect(
      h.planCard({
        parts: [
          GUARD,
          {
            id: "phone",
            title: "Show the chain on the phone",
            kind: "implement" as const,
            goal: "The phone draws the chain.",
            when: {
              question: "build-phone",
              values: ["build", "build-careful"],
              careful: ["build-careful"],
            },
            needs: [],
          },
        ],
        required_actions: [],
      }),
    ).rejects.toThrow("part phone declares when.careful");
  });

  it("refuses a plan card that writes its own careful question, one of one part too", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const box = (name: string, value: string, words: string) =>
      `<label><input type="checkbox" name="${name}" value="${value}"> ${words}</label>`;
    const list = (name: string, parts: (typeof GUARD)[]) =>
      `<fieldset data-inf-options-only><legend>Careful review</legend>${parts.map((part) => box(name, part.id, part.title)).join("")}</fieldset>`;
    for (const parts of [[GUARD, PRIVACY], [GUARD]])
      for (const name of ["review", "careful"])
        await expect(
          h.planCard({
            body: `<p>The plan.</p>${list(name, parts)}`,
            parts,
            required_actions: [],
          }),
        ).rejects.toThrow(`the body asks careful review in its own question ${name}`);
  });

  // INF-7994: a careful review tick never decides whether a part is built.
  it("refuses a plan card whose part is built on the careful ticks' answer, one of one part too", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const gated = { ...PRIVACY, when: { question: "careful", values: ["guard"] } };
    for (const parts of [[GUARD, gated], [gated]])
      await expect(h.planCard({ parts, required_actions: [] })).rejects.toThrow(
        "part privacy-page's when names careful",
      );
  });

  // The approved plan keeps every saved answer: a chain kept without ticks, such as one of one part
  // kept before INF-9056 drew its tick, keeps its answers as they were, even one named as the ticks are.
  it("files a part of a chain kept without ticks by its own answer named careful, as before the ticks", async () => {
    const question = (name: string) =>
      `<fieldset data-inf-options-only><legend>Build the guard?</legend><label><input type="radio" name="${name}" value="build" data-inf-recommended> Build it</label><label><input type="radio" name="${name}" value="skip"> Not now</label></fieldset>`;
    const h = await plannerWithPlanCard({
      body: question("build-guard"),
      parts: [{ ...GUARD, when: { question: "build-guard", values: ["build"] } }],
      required_actions: [],
    });
    const offer = h.tasks.get(h.taskId)?.delivery?.requiredActionOffer;
    if (!offer?.chain) throw new Error("the plan card kept no chain");
    // Kept as a card of one part was before INF-9056: no row ticks, its question named careful.
    const { rowTicks: _drawn, ...kept } = offer.chain;
    h.tasks.delivery.recordPermissionRecords(h.taskId, {
      requiredActionOffer: {
        ...offer,
        chain: { ...kept, parts: [{ ...GUARD, when: { question: "careful", values: ["build"] } }] },
      },
    });
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [{ name: "careful", values: ["build"], changed: true }],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["guard"]);
    expect(
      h.tasks.policiesOf(h.tasks.get(byTitle(h, GUARD.title)?.id ?? ""))?.rigor.value,
    ).not.toBe("reviewed");
  });
});
