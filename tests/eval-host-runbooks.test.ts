import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff";
import { approvalHost } from "../scripts/evals/host";
import { readerOfferCases } from "../scripts/evals/readerOffer";
import { crewmateProcedureFor } from "../src/core/pi/piResources";
import { FIRSTMATE_PLANS_GUIDE } from "../src/core/prompts/cardContract";
import { GUIDE_READ } from "../src/core/prompts/firstmateGuides";
import { crewRunbookText, Runbooks } from "../src/core/runbooks/runbooks";
import { openInMemoryDatabase } from "../src/core/storage/db";
import { SettingsStore } from "../src/core/storage/settingsStore";
import { effectiveTaskPolicies } from "../src/shared/taskPolicies";
import { scratchDir } from "./helpers/scratchDirs";

// INF-1862: a live evaluation measures the guidance the app serves, read from the
// bundle's runbooks with a fresh app's switches, never the retired built-in copy
// a first mate or crew without runbooks falls back to. Replay shares this wiring.
describe("evaluation host guidance", () => {
  const app = () =>
    new Runbooks(
      join(process.cwd(), "resources/runbooks"),
      new SettingsStore(openInMemoryDatabase()),
    );
  const model = { provider: "openai-codex", id: "fixture" };

  it("serves the first mate the app's runbook guidance", async () => {
    const test = approvalCases.find(({ role }) => role === "firstmate");
    if (!test) throw new Error("Missing first mate case");
    const host = await approvalHost(test, scratchDir("eval-runbooks-firstmate-"), model, []);
    try {
      expect(host.spec.instructions.served).toMatchObject(app().firstmate());
    } finally {
      await host.close();
    }
  });

  it("serves a builder the runbook crew section and skills its task's facts select", async () => {
    const test = approvalCases.find(({ role }) => role === "builder");
    if (!test) throw new Error("Missing builder case");
    const host = await approvalHost(test, scratchDir("eval-runbooks-builder-"), model, []);
    try {
      const build = host.tasks.get(host.ids.BUILD ?? "");
      if (!build) throw new Error("Missing builder task");
      const procedure = crewmateProcedureFor(effectiveTaskPolicies(build));
      const served = app().crew({
        kind: build.shape?.kind ?? "unclear",
        place: "project",
        delivery: procedure.delivery,
        care: procedure.rigor,
        backend: "pi",
      });
      expect(host.spec.instructions.base).toContain(crewRunbookText(served));
      expect(host.spec.runbookSkills).toEqual(served.skills);
    } finally {
      await host.close();
    }
  });

  // INF-10098: the first mate's situational guides are read on demand through
  // app_state, so an evaluated first mate must reach that read as it does in the
  // app, whether or not its case connects other reads or actions.
  it.each([
    ["no reads or actions", approvalCases.find(({ role }) => role === "firstmate")],
    ["app actions connected", readerOfferCases[0]],
  ])("answers a first mate's guide read with %s", async (_label, test) => {
    if (!test) throw new Error("Missing first mate case");
    const host = await approvalHost(test, scratchDir("eval-guide-read-"), model, []);
    try {
      const appState = host.spec.tools.find((tool) => tool.name === "app_state");
      if (!appState) throw new Error("The evaluated first mate has no app_state");
      const answer = await appState.run({ read: GUIDE_READ, args: { name: "plans" } });
      expect(JSON.parse(answer.text).value.text).toBe(FIRSTMATE_PLANS_GUIDE);
    } finally {
      await host.close();
    }
  });
});
