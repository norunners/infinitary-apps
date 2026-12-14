/**
 * A read-only planner with its plan card up, through the real emit_card
 * path, shared by the plan-chain tests beside the orchestrator.
 */
import type { RequiredAction } from "@shared/requiredActions";
import type { CrewmateSpec } from "../../src/core/orchestrator/crewSession";
import { EMIT_CARD_TOOL } from "../../src/core/pi/cardTool";
import { bindTool } from "../../src/core/session/tools";
import type { StartedPlan } from "../../src/core/tasks/planChain";
import { fakeCrewmate, intentOf, setup, tick } from "./crewHarness";

/** INF-7139's part 2, the captain's own request to Google, as its plan would declare it. */
export const GOOGLE_REQUEST = {
  id: "google-request",
  target: "Google Cloud",
  title: "Ask Google to verify the app's sign-in",
  consequence: "Until Google answers, the Gemini sign-in cannot start.",
  whyOnlyYou: "The provider requires the account owner to make the verification request.",
  instructions: ["Open the Google Cloud console.", "Submit the verification request."],
  criterion: "Google shows the request as submitted.",
  prerequisites: [],
  completion: { kind: "manual", label: "I submitted it" },
} satisfies RequiredAction;

/** The Gemini sign-in plan's parts, paraphrased from a real one, and the request to Google that waits on its privacy page. */
export const PRIVACY = {
  id: "privacy-page",
  title: "Publish the privacy page",
  goal: "Publish the app's privacy page, which Google's verification request names.",
  kind: "implement" as const,
  needs: [],
};
export const GUARD = {
  id: "guard",
  title: "Add the sign-in guard",
  goal: "Never offer a sign-in Google has not verified.",
  kind: "implement" as const,
  needs: [],
};
export const SIGN_IN = {
  id: "sign-in",
  title: "Add the Gemini sign-in",
  goal: "Offer the Gemini sign-in once Google has verified the app.",
  kind: "implement" as const,
  needs: [
    { on: "google-request" },
    { on: "guard", moment: "merged", why: "a release that holds the guard" },
  ],
};
export const PRIVACY_REQUEST = { ...GOOGLE_REQUEST, prerequisites: ["privacy-page"] };
export const CHAIN = { parts: [PRIVACY, GUARD, SIGN_IN], required_actions: [PRIVACY_REQUEST] };

/** The step tasks one start_plan call answered. */
export function stepsOf(started: StartedPlan | { refused: string }) {
  if ("refused" in started) throw new Error(started.refused);
  return started.filed.flatMap((entry) => (entry.kind === "step" ? [entry.task] : []));
}

/** The English of each saved fact in a card body, in order. */
export const lines = (body: string) =>
  [...body.matchAll(/<(?:p|span|div)[^>]*data-inf-said="[^"]*"[^>]*>([^<]*)</g)].map((hit) =>
    (hit[1] ?? "").replaceAll("&quot;", '"'),
  );

/**
 * The app's strip of when each part and step starts in a plan card's body:
 * its lead, then each part's words by its number and each step's after them,
 * as the plan declared them, whichever row the chart draws them on or in the
 * list drawn without a chart; its careful ticks, which one test owns, left out.
 */
export const strip = (body: string) => {
  const start = body.indexOf('<section class="inf-plan-parts"');
  if (start < 0) return "";
  const section = body.slice(start, body.indexOf("</section>", start));
  const lead = section.match(/<div class="inf-plan-parts-k"[^>]*>[^<]*<\/div>/)?.[0] ?? "";
  const rows = [
    ...section.matchAll(
      /<li data-inf-plan-part="[^"]*"[^>]*><span class="inf-plan-part-n">(.*?)<\/span>(<div>.*?<\/div>)(?:<span class="inf-gantt"|<\/li>)/g,
    ),
  ].map((row) => ({
    number: Number(row[1]) || Number.POSITIVE_INFINITY,
    words: (row[2] ?? "").replace(
      /<label class="inf-plan-careful">[\s\S]*?<\/label>(<p class="inf-plan-careful-why">[^<]*<\/p>)?/g,
      "",
    ),
  }));
  return (
    lead +
    rows
      .sort((a, b) => a.number - b.number)
      .map((row) => row.words)
      .join("")
  );
};

/** A read-only planner whose plan card is up, declaring what `first` names. */
export async function plannerWithPlanCard(
  first: Record<string, unknown> = { required_actions: [GOOGLE_REQUEST] },
  /** What the home sets up before the plan card goes up, such as Automation; it may name what the card declares. */
  prepare?: (
    h: ReturnType<typeof setup>,
  ) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>,
) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, {
    classifier: {
      classify: async () =>
        ({ kind: "research", source: "classifier:test", version: "kc1" }) as const,
    },
  });
  const declared = (await prepare?.(h)) ?? first;
  const { taskId } = await h.supervisor.intake.commission({
    title: "Plan the Gemini sign-in",
    intent: {
      ...intentOf("plan a Google sign-in for Gemini plans"),
      constraints: [{ kind: "read-only" }],
    },
  });
  await tick();
  const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
  const planCard = (fields: Record<string, unknown>) =>
    emitCard.run({
      id: "gemini-plan",
      title: "Build the Gemini sign-in in three parts",
      body: "<p>Part 1 adds the guard. Part 2 is your request to Google. Part 3 adds the sign-in once Google answers.</p>",
      actions: [
        { id: "abandon", label: "Abandon" },
        { id: "defer", label: "Save and defer" },
        { id: "build", label: "Approve and build", default: true },
      ],
      ...fields,
    } as never);
  await planCard(declared);
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  const plan = h.cardStore.listOpen().find((card) => card.taskId === taskId);
  if (!plan) throw new Error("the plan card is not up");
  const steps = () => h.tasks.list().filter((row) => row.delivery?.captainAction);
  return { ...h, crewmate, taskId, plan, steps, planCard };
}
