/**
 * When each part and step of a plan starts, as the host draws it on the plan
 * card (`planPartsStrip`; docs/task-graph.md, "An approved plan's chain"),
 * checked against the moments the graph starts what start_plan files.
 */
import { inLanguage } from "@shared/i18n/current";
import { wordSaidMarks } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, intentOf, tick } from "../../../tests/helpers/crewHarness";
import {
  CHAIN,
  GOOGLE_REQUEST,
  GUARD,
  lines,
  PRIVACY_REQUEST,
  plannerWithPlanCard,
  SIGN_IN,
  stepsOf,
  strip,
} from "../../../tests/helpers/planCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { seedTask } from "../tasks/seedTask";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

/** The chart's key: the words naming each mark it draws, in order. */
const chartKey = (body: string) =>
  lines(body.match(/<p class="inf-gantt-key">.*?<\/p>/)?.[0] ?? "");

// INF-7341's approved plan, part 3, the captain's pick "Yes, the app draws it from what the
// card declares": the plan card shows when each part and step starts, worded where it is
// drawn, by the rule the graph starts the filed parts by (docs/task-graph.md, "A part that
// starts at approval").
describe("the plan card's strip of when each part and step starts", () => {
  const shownBody = (h: Awaited<ReturnType<typeof plannerWithPlanCard>>) =>
    h.cardStore.listOpen().find((card) => card.taskId === h.taskId)?.body ?? "";
  const batchedProject = async (h: Awaited<ReturnType<typeof plannerWithPlanCard>>) => {
    const { repo } = await h.repos.setup({ kind: "init", name: "meter" });
    return h.repos.configure(repo.id, {
      origin: "https://github.com/o/meter.git",
      delivery: "queue-pr",
    });
  };
  type Harness = Awaited<ReturnType<typeof plannerWithPlanCard>>;
  // The captain approves the plan and the first mate's start_plan files it: each part's task by
  // its declared id.
  const fileChain = async (h: Harness) => {
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    return new Map(started.filed.map((entry) => [entry.id, entry.task.id]));
  };
  // Which filed parts the graph's ready query would start now, or a gate sweep already started.
  const startsNow = (h: Harness, filed: Map<string, string>) => {
    const ready = new Set(h.tasks.graph.listReady().map((row) => row.id));
    return [...filed]
      .filter(([, id]) => ready.has(id) || h.tasks.get(id)?.status === "active")
      .map(([part]) => part);
  };
  const approveMerge = (h: Harness, id: string) =>
    seedDelivery(h.tasks, id, {
      mergeAuthorization: {
        version: 1,
        id: `approval-${id}`,
        generation: 1,
        issuer: "captain",
        at: 1,
        card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
        target: {
          repoId: h.tasks.get(id)?.repoId ?? "",
          host: "github.com",
          owner: "o",
          name: "meter",
          branch: `inf/${id}`,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a",
        proceedWithOpen: false,
        status: "standing",
        lineage: [],
      },
    });
  const merge = (h: Harness, id: string) =>
    h.tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  // A part the ready query lists starts on its approved base, as the start path records it.
  const startOnApproval = (h: Harness, id: string) => {
    const base = h.tasks.graph.approvedBase(h.tasks.get(id) as never);
    if (!base) throw new Error("the part has no approved base to start on");
    h.tasks.placement.setBuiltOn(id, {
      task: base.task.key,
      branch: base.branch,
      head: base.head,
    });
  };

  it("draws each part's and step's start after the plan's words, by the rule the graph starts them by", async () => {
    const h = await plannerWithPlanCard(CHAIN);
    const body = shownBody(h);
    // INF-7986's plan, the captain's pick "After the plan's questions, before its folded
    // sections": a body with nothing folded at its end gets the strip after its last words,
    // and the captain's steps beside it.
    expect(body.startsWith("<p>Part 1 adds the guard.")).toBe(true);
    expect(body).toContain('once Google answers.</p><section class="inf-plan-parts"');
    expect(body).toContain('</section><section class="inf-plan-steps" data-inf-plan-steps>');
    // INF-8102 words why only the captain can do a step beside it; the steps drawn in the
    // body keep that line, in each language the views word it in.
    const steps = body.slice(body.indexOf('<section class="inf-plan-steps"'));
    expect(steps).toContain(
      ">Why only you: The provider requires the account owner to make the verification request.</p>",
    );
    expect(inLanguage("de", () => wordSaidMarks(steps))).toContain(
      ">Warum nur du: The provider requires the account owner to make the verification request.</p>",
    );
    expect(lines(strip(body))).toEqual([
      "When each part and step starts",
      "Starts when you approve this plan",
      "Starts when you approve this plan",
      "Starts after all of these:",
      "you finish “Ask Google to verify the app's sign-in”",
      // The merged need words what must see the merge, from its why (INF-8804).
      "part 2 merges, for a release that holds the guard",
      "Asks you after part 1 merges",
    ]);
    expect(strip(body)).toContain(`<strong>${SIGN_IN.title}</strong>`);
    expect(strip(body)).toContain(`<strong>${PRIVACY_REQUEST.title}</strong>`);
    // INF-7986's plan asks the chart's legend words: this chart draws only waits.
    expect(chartKey(body)).toEqual(["Waits for"]);
    // The same facts in another language, as the Mac and the phone word them.
    expect(lines(inLanguage("de", () => wordSaidMarks(strip(body)))).slice(3)).toEqual([
      "Startet, sobald all das erledigt ist:",
      "du „Ask Google to verify the app's sign-in“ erledigt hast",
      "Teil 2 zusammengeführt ist (für a release that holds the guard)",
      "Fragt dich, sobald Teil 1 zusammengeführt ist",
    ]);
    // INF-7986's plan, the captain's pick "A Gantt chart, each part a bar across moments": each
    // row's bar, all one length, starts where its last wait clears. The privacy page and the
    // guard start at once, the step when the privacy page merges, and the sign-in when the step
    // is done, so the chart is three bars long and the rows run in that order.
    const bars = [
      ...body.matchAll(
        /<li data-inf-plan-part="([^"]*)".*?<i class="inf-gantt-bar[^"]*" style="inset-inline-start: ([^;]*);/g,
      ),
    ].map((row) => [row[1], row[2]]);
    expect(bars).toEqual([
      ["privacy-page", "0%"],
      ["guard", "0%"],
      ["google-request", "33.33%"],
      ["sign-in", "66.67%"],
    ]);

    // What start_plan files starts at exactly those moments.
    const filed = await fileChain(h);
    const step = h.steps()[0];
    if (!step) throw new Error("the plan's step filed no task");
    const stepCard = () => h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    await h.supervisor.watch.sweepGates(Date.now());
    expect(startsNow(h, filed)).toEqual(["privacy-page", "guard"]);
    expect(stepCard()).toBeUndefined();
    merge(h, filed.get("privacy-page") as string);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()?.title).toBe(PRIVACY_REQUEST.title);
    approveMerge(h, filed.get("guard") as string);
    expect(startsNow(h, filed)).not.toContain("sign-in");
    merge(h, filed.get("guard") as string);
    expect(startsNow(h, filed)).not.toContain("sign-in");
    expect(h.tasks.graph.waitingOn(filed.get("sign-in") as string).map((row) => row.id)).toEqual([
      step.id,
    ]);
  });

  it("reads every need as its merge on a project that does not merge in batches, and a part's condition by its option's words", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const site = h.repos.ensurePersonal(scratchDir("plan-strip-site-"));
    await h.planCard({
      body: '<p>Two parts.</p><fieldset data-inf-options-only><legend>Show it on the phone?</legend><label><input type="radio" name="show-chain" value="draw" data-inf-recommended> Yes, the phone draws it</label><label><input type="radio" name="show-chain" value="list"> No</label></fieldset>',
      parts: [
        GUARD,
        {
          id: "site",
          title: "Link the sign-in from the site",
          kind: "implement",
          goal: "The site links it.",
          repo: site.name,
          needs: [{ on: "guard" }],
        },
        {
          id: "phone",
          title: "Show the chain on the phone",
          kind: "implement",
          goal: "The phone draws the chain.",
          when: { question: "show-chain", values: ["draw"] },
          needs: [{ on: "guard" }],
        },
      ],
      required_actions: [],
    });
    expect(lines(strip(shownBody(h))).slice(1)).toEqual([
      "Starts when you approve this plan",
      "Starts after part 1 merges",
      "Starts after part 1 merges",
      "Only if you choose “Yes, the phone draws it”",
    ]);

    // Off batched pull requests the graph holds both until the guard merges, approved or not.
    const filed = await fileChain(h);
    expect(startsNow(h, filed)).toEqual(["guard"]);
    approveMerge(h, filed.get("guard") as string);
    expect(startsNow(h, filed)).toEqual(["guard"]);
    merge(h, filed.get("guard") as string);
    // The phone part is filed only for its answer, and the captain chose none.
    expect(startsNow(h, filed)).toEqual(["site"]);
  });

  it("on batched pull requests starts a part at one approval only when that need's chain carries the others", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const meter = await batchedProject(h);
    const part = (id: string, needs: { on: string; moment?: "merged" }[]) => ({
      id,
      title: `Build the ${id} piece`,
      kind: "implement" as const,
      goal: `The ${id} piece works.`,
      repo: meter.name,
      needs,
    });
    await h.planCard({
      parts: [
        part("store", []),
        part("sync", []),
        part("screen", [{ on: "store" }, { on: "sync" }]),
        part("export", [{ on: "screen" }]),
        part("share", [{ on: "store" }, { on: "export" }]),
      ],
      required_actions: [],
    });
    expect(lines(strip(shownBody(h))).slice(1)).toEqual([
      "Starts when you approve this plan",
      "Starts when you approve this plan",
      "Starts after all of these, once all but one of those approved to merge have merged:",
      "part 1 is approved to merge",
      "part 2 is approved to merge",
      "Starts after part 3 is approved to merge",
      "Starts after all of these:",
      "part 1 is approved to merge",
      "part 4 is approved to merge",
    ]);
    // The screen's bar starts where one of its needs is approved and the other merged, never at
    // both approvals, which the graph refuses: store and sync at 0, the screen at 1, the export
    // at its approval 1.6 and the share at 2.2, on a chart 3.2 long.
    const bars = [
      ...shownBody(h).matchAll(
        /<li data-inf-plan-part="([^"]*)".*?<i class="inf-gantt-bar[^"]*" style="inset-inline-start: ([^;]*);/g,
      ),
    ].map((row) => [row[1], row[2]]);
    expect(bars).toEqual([
      ["store", "0%"],
      ["sync", "0%"],
      ["screen", "31.25%"],
      ["export", "50%"],
      ["share", "68.75%"],
    ]);
    expect(chartKey(shownBody(h))).toEqual(["Waits for", "Approved to merge"]);

    const filed = await fileChain(h);
    const id = (part: string) => filed.get(part) as string;
    expect(startsNow(h, filed)).toEqual(["store", "sync"]);
    approveMerge(h, id("store"));
    approveMerge(h, id("sync"));
    // Both approved, neither merged: the screen still waits, as its all-but-one lead says.
    expect(startsNow(h, filed)).toEqual(["store", "sync"]);
    merge(h, id("sync"));
    expect(startsNow(h, filed)).toEqual(["store", "screen"]);
    startOnApproval(h, id("screen"));
    approveMerge(h, id("screen"));
    expect(startsNow(h, filed)).toEqual(["store", "screen", "export"]);
    startOnApproval(h, id("export"));
    expect(startsNow(h, filed)).not.toContain("share");
    approveMerge(h, id("export"));
    // The export's branch carries the store's through the screen, so the share starts at the
    // export's approval while the store is still approved and unmerged.
    expect(h.tasks.get(id("store"))?.status).toBe("open");
    expect(startsNow(h, filed)).toEqual(["store", "screen", "export", "share"]);
  });

  it("on batched pull requests carries an existing task's approved work through what is built on it", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const meter = await batchedProject(h);
    const existing = (id: string, title: string) =>
      seedTask(h.tasks, {
        id,
        title,
        status: "queued",
        repoId: meter.id,
        shape: { kind: "implement" },
      });
    const api = existing("api", "Add the export API");
    const docs = existing("docs", "Document the export API");
    const audit = existing("audit", "Audit the export API");
    approveMerge(h, api.id);
    approveMerge(h, docs.id);
    approveMerge(h, audit.id);
    h.tasks.placement.setBuiltOn(docs.id, {
      task: api.key,
      branch: "inf/api",
      head: "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a",
    });
    const part = (id: string, needs: { on: string }[]) => ({
      id,
      title: `Build the ${id} piece`,
      kind: "implement" as const,
      goal: `The ${id} piece works.`,
      repo: meter.name,
      needs,
    });
    await h.planCard({
      parts: [
        part("client", [{ on: api.key }]),
        part("panel", [{ on: api.key }, { on: "client" }]),
        part("guide", [{ on: api.key }, { on: docs.key }]),
        part("summary", [{ on: api.key }, { on: audit.key }]),
      ],
      required_actions: [],
    });
    expect(lines(strip(shownBody(h))).slice(1)).toEqual([
      `Starts after ${api.key} “Add the export API” is approved to merge`,
      "Starts after all of these:",
      `${api.key} “Add the export API” is approved to merge`,
      "part 1 is approved to merge",
      "Starts after all of these:",
      `${api.key} “Add the export API” is approved to merge`,
      `${docs.key} “Document the export API” is approved to merge`,
      "Starts after all of these, once all but one of those approved to merge have merged:",
      `${api.key} “Add the export API” is approved to merge`,
      `${audit.key} “Audit the export API” is approved to merge`,
    ]);
    // Nothing carries the audit's work, so the chart draws the summary where the API is approved
    // and the audit merged, the audit's row saying it merges: at 1 on a chart 2.2 long, the
    // panel's bar ending it.
    const body = shownBody(h);
    expect(body).toContain(`>${audit.key} “Audit the export API” merges</span></div>`);
    expect(body).toMatch(
      /<li data-inf-plan-part="summary".*?<i class="inf-gantt-bar[^"]*" style="inset-inline-start: 45.45%;/,
    );

    const filed = await fileChain(h);
    const id = (piece: string) => filed.get(piece) as string;
    // The guide starts at the docs' approval, whose branch carries the API's.
    expect(startsNow(h, filed)).toEqual(["client", "guide"]);
    startOnApproval(h, id("client"));
    approveMerge(h, id("client"));
    // The client's branch carries the API's, so the panel starts at the client's approval.
    expect(startsNow(h, filed)).toEqual(["client", "panel", "guide"]);
  });

  // The second review of INF-7986's chart: lines from two parts that clear at one place step
  // apart, and each still reaches the bar it starts, from its own lane to the bar's start.
  it("joins each of several waits that clear together to the bar they start", async () => {
    const piece = (id: string, needs: { on: string }[]) => ({
      id,
      title: `Build the ${id} piece`,
      kind: "implement" as const,
      goal: `The ${id} piece works.`,
      needs,
    });
    const h = await plannerWithPlanCard({
      parts: [
        piece("store", []),
        piece("sync", []),
        piece("screen", [{ on: "store" }, { on: "sync" }]),
      ],
      required_actions: [],
    });
    // The row's track, after its words.
    const row =
      shownBody(h).split('<li data-inf-plan-part="screen"')[1]?.split("</li></ol>")[0] ?? "";
    const lanes = [
      ...row.matchAll(/class="inf-gantt-v inf-gantt-to" style="inset-inline-start: ([^"]+)"/g),
    ].map((hit) => hit[1]);
    // Both waits clear where the two parts end, at 1 on a chart 2 long.
    expect(lanes).toEqual([
      "max(calc(0% + 2px), calc(50% + -2px))",
      "max(calc(0% + 2px), calc(50% + -6px))",
    ]);
    for (const lane of lanes)
      expect(row).toContain(
        `<i class="inf-gantt-h" style="inset-inline-start: ${lane}; inline-size: calc(50% - ${lane})"></i>`,
      );
    expect(row).toMatch(/<i class="inf-gantt-bar" style="inset-inline-start: 50%;/);
  });

  // The second review of INF-7986's chart: the graph clears a finished task's wait before it
  // files the part, so neither a part nor a step waiting on one starts later than approval. A
  // third part waits on the first's approval, so the plan still draws its chart.
  it("starts a part and a step that wait on a finished task where the captain approves", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const meter = await batchedProject(h);
    const api = seedTask(h.tasks, {
      id: "api",
      title: "Add the export API",
      status: "queued",
      repoId: meter.id,
      shape: { kind: "implement" },
    });
    const docs = seedTask(h.tasks, {
      id: "docs",
      title: "Document the export API",
      status: "queued",
      repoId: meter.id,
      shape: { kind: "implement" },
    });
    merge(h, api.id);
    merge(h, docs.id);
    await h.planCard({
      parts: [
        {
          id: "client",
          title: "Build the client",
          kind: "implement",
          goal: "The client works.",
          repo: meter.name,
          needs: [{ on: api.key }, { on: docs.key }],
        },
        {
          id: "panel",
          title: "Build the panel",
          kind: "implement",
          goal: "The panel works.",
          repo: meter.name,
          needs: [{ on: "client" }],
        },
      ],
      required_actions: [{ ...GOOGLE_REQUEST, prerequisites: [api.key] }],
    });
    const body = shownBody(h);
    // The third review: the part and the step share the one row of their wait on the same task.
    const outsideRows = [...body.matchAll(/<li data-inf-plan-outside>.*?<\/li>/g)].map(
      (hit) => hit[0],
    );
    expect(outsideRows).toHaveLength(2);
    expect(outsideRows.filter((row) => row.includes(api.key))).toHaveLength(1);
    expect(outsideRows.filter((row) => row.includes(docs.key))).toHaveLength(1);
    // A part's or step's row, from its opening tag up to the next row.
    const rowOf = (opening: string) =>
      (body.split(opening)[1] ?? "").split(/<li data-inf-plan-|<\/ol>/)[0] ?? "";
    const lanes = (row: string, end: "from" | "to") =>
      [
        ...row.matchAll(
          new RegExp(
            `class="inf-gantt-v inf-gantt-${end}" style="inset-inline-start: ([^"]+)"`,
            "g",
          ),
        ),
      ].map((hit) => hit[1]);
    // Both waits clear at approval, so each line leaves its own mark there, two from the API's
    // and one from the docs', and reaches the part and the step there, on the track.
    expect(outsideRows.flatMap((row) => lanes(row, "from"))).toEqual(["0%", "0%", "0%"]);
    expect(lanes(rowOf('<li data-inf-plan-part="client"'), "to")).toEqual(["0%", "0%"]);
    expect(lanes(rowOf(`<li data-inf-plan-part="${GOOGLE_REQUEST.id}"`), "to")).toEqual(["0%"]);
    expect(body).toContain(`>${api.key} “Add the export API” merges</span></div>`);
    expect(body).toMatch(
      /<li data-inf-plan-part="client".*?<i class="inf-gantt-bar[^"]*" style="inset-inline-start: 0%;/,
    );
    expect(body).toMatch(
      new RegExp(
        `<li data-inf-plan-part="${GOOGLE_REQUEST.id}" data-inf-plan-step>.*?<i class="inf-gantt-bar[^"]*" style="inset-inline-start: 0%;`,
      ),
    );
    const filed = await fileChain(h);
    expect(startsNow(h, filed)).toEqual(["client"]);
  });

  it("reads a need on an earlier plan's step as the captain finishing it", async () => {
    const h = await plannerWithPlanCard();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const [step] = stepsOf(h.supervisor.startPlan(h.taskId));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Plan the Gemini models list",
      intent: {
        ...intentOf("plan the Gemini models list"),
        constraints: [{ kind: "read-only" }],
      },
    });
    await tick();
    await bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec).run({
      id: "models-plan",
      title: "List the Gemini models once the sign-in is verified",
      body: "<p>One part, after your request to Google.</p>",
      actions: [
        { id: "abandon", label: "Abandon" },
        { id: "build", label: "Approve and build", default: true },
      ],
      parts: [
        {
          id: "models",
          title: "List the Gemini models",
          kind: "implement",
          goal: "List them.",
          needs: [{ on: step?.key ?? "" }],
        },
      ],
    } as never);
    const body = h.cardStore.listOpen().find((card) => card.taskId === taskId)?.body ?? "";
    expect(lines(strip(body)).slice(1)).toEqual([
      "Starts after you finish “Ask Google to verify the app's sign-in”",
    ]);
  });

  // A chart whose every bar starts at approval says nothing the rows do not (docs/task-graph.md,
  // "An approved plan's chain"): such a plan lists its rows with their words, conditions and
  // careful ticks, and one row starting later brings the chart back.
  it("leaves out the chart when every part and step starts as the captain approves, keeping each row's words and tick", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const meter = await batchedProject(h);
    const api = seedTask(h.tasks, {
      id: "api",
      title: "Add the export API",
      status: "queued",
      repoId: meter.id,
      shape: { kind: "implement" },
    });
    merge(h, api.id);
    const PHONE = {
      id: "phone",
      title: "Show the chain on the phone",
      kind: "implement",
      goal: "The phone draws the chain.",
      when: { question: "show-chain", values: ["draw"] },
      review: "It changes what every phone draws.",
      needs: [{ on: api.key }],
    };
    const declared = {
      body: '<p>Two parts.</p><fieldset data-inf-options-only><legend>Show it on the phone?</legend><label><input type="radio" name="show-chain" value="draw" data-inf-recommended> Yes, the phone draws it</label><label><input type="radio" name="show-chain" value="list"> No</label></fieldset>',
      parts: [GUARD, PHONE],
    };
    const sectionOf = (body: string) =>
      body.slice(body.indexOf('<section class="inf-plan-parts"'), body.indexOf("</section>"));

    // The step waits on the guard's merge, so it starts later than approval: the chart.
    await h.planCard({
      ...declared,
      required_actions: [{ ...GOOGLE_REQUEST, prerequisites: ["guard"] }],
    });
    const charted = sectionOf(shownBody(h));
    expect(charted).toContain('<ol class="inf-gantt-rows">');
    expect(charted).toContain('class="inf-gantt-note"');
    expect(lines(strip(shownBody(h))).at(-1)).toBe("Asks you after part 1 merges");

    // Every part and step starts at approval, the phone part's one wait on a task already
    // merged included: no chart, no outside row, and each row's words and tick as before.
    await h.planCard({ ...declared, required_actions: [GOOGLE_REQUEST] });
    const listed = sectionOf(shownBody(h));
    expect(listed).not.toContain("inf-gantt");
    expect(listed).not.toContain("data-inf-plan-outside");
    expect([...listed.matchAll(/<li data-inf-plan-part="([^"]+)"/g)].map((row) => row[1])).toEqual([
      "guard",
      "phone",
      GOOGLE_REQUEST.id,
    ]);
    expect(lines(strip(shownBody(h)))).toEqual([
      "When each part and step starts",
      "Starts when you approve this plan",
      `Starts after ${api.key} “Add the export API” merges`,
      "Only if you choose “Yes, the phone draws it”",
      "Asks you when you approve this plan",
    ]);
    expect(listed).toContain('<input type="checkbox" name="careful" value="guard">');
    expect(listed).toContain(
      '<input type="checkbox" name="careful" value="phone" checked data-inf-recommended>',
    );
    expect(listed).toContain(`<p class="inf-plan-careful-why">${PHONE.review}</p>`);

    // What start_plan files for that answer starts at once, both parts together.
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [{ name: "show-chain", values: ["draw"], changed: true }],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    const filed = new Map(started.filed.map((entry) => [entry.id, entry.task.id]));
    expect(startsNow(h, filed)).toEqual(["guard", "phone"]);
  });

  it("draws nothing on a plan card that declares no parts", async () => {
    const h = await plannerWithPlanCard();
    expect(shownBody(h)).not.toContain("inf-plan-parts");
  });
});
