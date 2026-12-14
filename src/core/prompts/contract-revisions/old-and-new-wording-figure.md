# Old and new wording in one element

INF-11387's plan for outside request #406, part any-card-wording, which the captain approved with the scope "Both, plus any card that asks to confirm new wording" and built with a careful review.
The request asked that confirming a change to a direction, rule or runbook show the old and new wording side by side; the Keep card already did, and any card an agent writes to confirm new wording did not.

What the first mate and every crewmate are now told, in its one home, `CARD_AUTHORING` (`src/core/prompts/cardContract.ts`), as a part both prompts read: a card that asks to confirm a change to wording already in force - a standing direction, an automation rule's prompt, a runbook, a project's instructions file - shows it in `<figure data-inf-wording>`, the wording in force in `<blockquote data-inf-before>` and the proposed wording in `<blockquote data-inf-after>`, plain text, whole when short and otherwise one figure per changed paragraph; the app marks what changed.

The rule names no project's own files: every project has directions, automation prompts, runbooks or an instructions file.
Every reader draws the figure through `cardBodyMarkup` (`withWordings`, `src/shared/wordingMarks.ts`), so no tool description or check repeats it, and a figure the app cannot draw stays as written.
The first mate's fixed context grows by about 105 tokens by the app's count, leaving it under its budget (19,758 of 21,820), and every crewmate's prompt by the same.
