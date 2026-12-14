# A plan's step for the captain takes the same when as a part

INF-10718's nightly audit (finding 1, which the captain chose to start) found an Android plan whose device-lab part was left out when the captain chose emulators, while the Firebase billing step that part needed was still filed; the captain asked "wait didn't i choose to NOT do this in the plan?" and declined the step.
A part could carry `when`; a step could not, so a step only one answer needed reached the captain whatever they answered.

What the crew and the first mate are now told:

- The card contract's plan declaration (answer crewmates): a part or step filed only for some answers carries when.
- `emit_card`'s `required_actions` description: on a plan card's step only, `when? {question, values}` as a part's.
- The first mate's start_plan rule: words sent with the approval that file a part or step its when left out go in its changes.
- `update_task`'s `start_plan` description: `include?: true` is for a part or step whose when the answers missed.
- `start_plan`'s answer (a tool answer, not a description): on a plan that declared parts, one line for each filed step no filed part needs, saying to drop its task with `update_task drop` if it was for work the approval left out.

The host holds the rest: `resolvePlan` leaves out a step whose `when` the answers miss and names it, and the parts that needed it take on what it waited on; `include` files it; the filed step's task keeps no `when`; `checkPlanDeclaration` refuses a step's `when` on a card that is no plan's, and `carefulAskRefusal` refuses a step's `when` that names the careful ticks' answer; the plan card's strip reads a step's condition in the option's own words, as a part's.

Homes: the field's shape is the `required_actions` description's, the plan-card rule is the card contract's, the change's shape is `start_plan`'s description, and the refusal answers the call that breaks it.
The words cost about 20 more tokens on the `required_actions` description, which every role's emit_card carries, and about 2 more each on the card contract, the first mate's start_plan rule and the `start_plan` description.

Served sentences altered (`node scripts/served-sentences.ts`, plus the answer-only card contract the budget reading does not serve):

1. card contract, plan declaration: "A step's prerequisites name the parts it needs done first, a part filed only for some answers carries when, …" now reads "a part or step filed only for some answers carries when". Mark: kept, widened to steps.
2. tool emit_card · required_actions: "… completion (manual with label, or device-version with deviceId and minVersion)." now ends "…, and on a plan card's step only, when? {question, values} as a part's." Mark: kept, one clause added.
3. first mate, start_plan rule: "Words or notes sent with the approval that drop a part or step, file a part its when left out, …" now reads "file a part or step its when left out". Mark: kept, widened to steps.
4. tool update_task · start_plan: "include?: true for a part whose when the answers missed" now reads "include?: true for a part or step whose when the answers missed". Mark: kept, widened to steps.
