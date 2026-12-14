import { MOCK_PANEL_ID, MOCK_PANEL_TITLE, panelCrewmateAnswer } from "../crewScripts";
import type { Scenario } from "../mockProvider";

/**
 * The panel crewmate's build, with its manifest naming the rail it goes on
 * (`placement`, docs/personal-panels.md): a journey that photographs the
 * panel on each rail asks for the right one this way, since the crew
 * script's own manifest names none and lands it on the left.
 */
export function panelOnRail(x: "left" | "right"): Scenario {
  const manifest = `${JSON.stringify(
    { title: MOCK_PANEL_TITLE, reads: ["feed.recent"], placement: { x, y: "top" } },
    null,
    2,
  )}\n`;
  return () => (request) => {
    const answer = panelCrewmateAnswer(request);
    if (!answer || !("calls" in answer)) return undefined;
    const path = `${MOCK_PANEL_ID}/manifest.json`;
    if (!answer.calls.some((call) => call.name === "write" && call.args.path === path))
      return undefined;
    return {
      ...answer,
      calls: answer.calls.map((call) =>
        call.name === "write" && call.args.path === path
          ? { ...call, args: { ...call.args, content: manifest } }
          : call,
      ),
    };
  };
}
