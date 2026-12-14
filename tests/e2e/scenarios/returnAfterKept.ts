import { BROWSER_RETURNED_OPENING } from "../../../src/core/orchestrator/captainWakes";
import { BROWSER_SIGN_IN_STEP } from "../../../src/core/pi/cardTool";
import { browser, browserShellMessages, MOCK_LEAVE_WAITING } from "../browserScript";
import type { Scenario } from "../mockProvider";
import { providerMessages } from "../providerRequest";

/**
 * A crewmate whose browser command waits behind the captain's Take control
 * (outside issue #743, task-browser-return-kept journey): it opens a page,
 * asks the captain to sign in there, and runs `snapshot` only when the spec
 * lets it go, which the spec does as it presses Take control. After the wake
 * that control came back it runs the bare command, as the wake says, and
 * reports.
 */
export const RETURN_KEPT_MARKER = "return kept: sign in at ";
export const RETURN_KEPT_CARD = "Sign in to the kept-answer page";
export const RETURN_KEPT_ASKED = "Asked for the sign-in.";
export const RETURN_KEPT_BACK = "Looked after Return control.";

/** A command that ran past the shell's limit said so; its answer is kept. */
export function keptRunning(text: string): boolean {
  return /^running: /m.test(text) || /code: BUSY/.test(text);
}

export const returnAfterKept: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream) return undefined;
    const ask = body.match(/return kept: sign in at (http:\/\/127\.0\.0\.1:\d+\/)/);
    if (!ask) return undefined;
    const url = ask[1] as string;
    const { readings } = browserShellMessages(providerMessages(body));
    const wake = readings.findIndex(
      (message) => message.role === "user" && message.text.includes(BROWSER_RETURNED_OPENING),
    );
    const answers = readings
      .slice(wake === -1 ? 0 : wake)
      .filter((message) => message.role === "tool")
      .map((message) => message.text);
    if (answers.some((text) => text.startsWith("Reported."))) return { text: "done" };
    if (wake !== -1) {
      if (answers.length === 0) return { calls: [browser()] };
      return { calls: [{ name: "report", args: { text: RETURN_KEPT_BACK } }] };
    }
    // Steps: 1 open, 2 card, 3 the probe, 4 report. A look that reads a kept
    // answer is no step of its own, except after the probe, which is left kept.
    let step = 0;
    let lookNext = false;
    for (const answer of answers) {
      if (!lookNext) step += 1;
      lookNext = keptRunning(answer) && step !== 3;
    }
    if (lookNext) return { calls: [browser()] };
    switch (step) {
      case 0:
        return { calls: [browser("open", url)] };
      case 1:
        return {
          calls: [
            {
              name: "emit_card",
              args: {
                id: "return-kept-sign-in",
                title: RETURN_KEPT_CARD,
                body: "<p>The page needs your sign-in, so I paused the browser on it.</p>",
                browser_handoff: {
                  site: new URL(url).host,
                  reason: "The page needs your sign-in",
                  after: "read the page and report what it says",
                },
                browser_sign_in: true,
                actions: [
                  { id: "leave", label: MOCK_LEAVE_WAITING },
                  {
                    id: "sign-in",
                    label: BROWSER_SIGN_IN_STEP,
                    default: true,
                    effect: { kind: "open", target: "browser" },
                  },
                ],
              },
            },
          ],
        };
      case 2:
        return { threadHeld: [browser("snapshot")] };
      default:
        return { calls: [{ name: "report", args: { text: RETURN_KEPT_ASKED } }] };
    }
  };
