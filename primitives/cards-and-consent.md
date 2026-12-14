# Cards and consent

A card shows the captain an answer, gathers a decision, or requests one exact effect for the captain to run by clicking host chrome.
Screen approval requests is a bounded exception for an integration request within a job the captain already allowed (see Authority).

## Intended use

Raise a card only when work cannot move forward without a captain decision, or the captain cannot move forward without seeing that fact.
A card with actions is a decision: 2 or 3 declared actions with exactly one `default`, the step its author would take.
A card with no actions is a note: one fact, never a progress update.
A card authored by the host itself reads as attention (the agent-down set, sign-ins, refusals, a stuck crewmate).
Nothing declares a kind; the chrome is derived from what the card carries (`cardPresentation` in `src/shared/cards.ts`).
Every card is the head of a thread between the captain and the card's author (`docs/card-threads.md`).
Any first mate or crewmate may write on a card it did not author, as itself and with no grant (`docs/card-threads.md`, "Shared cards").

## When to use it, and when not

Use a card for a decision the work waits on, a finished outcome, a plan or preview to approve, a host-held effect such as a merge, or a captain-only step after merging (required actions).
Never raise a progress, CI-wait or status card: those are feed lines.
The host raises four cards about work: the run card that lists the questions of the crew's own work an automation rule's runs led to, one per rule (`docs/automation.md`, "A run's card"), the idle ladder's stall card, after two ignored wakes (captain, 2026-09-26; `docs/report-sort.md`), the next-move check's card about a part of begun work that still waits for a start after the first mate was told (`docs/report-sort.md`, "The next-move check"), and the first mate's closing note on started work it closed without the captain's click (INF-547; `docs/card-authoring.md`).
Every other host moment (a refused settle, a dead gate, a quiet crewmate) is a feed line plus one wake, not a card.
Do not build a feature-specific button kind, card kind, stamp or runner: a new feature declares actions and, where the host must act, one of the existing effects.
Do not build a second path for granting consent (a confirm dialog in a panel, a frame-side button that settles, an agent tool that merges): consent is a click on a card's host chrome.
Screen approval requests uses a prior click, not a new grant.
A deferral is an action the author offers; there is no automatic Later or park.
An author's Not until choice names a task's close, a time, an Automation event or the captain's word in its `until` field, and the host keeps the card when the captain clicks it and an Automation rule raises the same card again then ([card-authoring.md](../docs/card-authoring.md), "Not until").
Any other reminder is `schedule_prompt` (see [automation.md](automation.md)).
A question that needs a structured answer uses the questions in the body ([decision-questions.md](decision-questions.md)), not a new form surface.

## Owner and entry points

- [`CardService`](../src/core/orchestrator/cardService.ts) is the one writer of the card stack and its threads, with [`CardStore`](../src/core/storage/cardStore.ts) beneath it (`card_revisions`, `card_messages`, `card_contributions`, `card_observations`).
  It composes its owners: [`cardEmit.ts`](../src/core/orchestrator/cardEmit.ts) (an emitted card's add or revision), [`cardThreads.ts`](../src/core/orchestrator/cardThreads.ts) (threads, contributions and who owes an answer), [`cardEvidence.ts`](../src/core/orchestrator/cardEvidence.ts) (lifecycles, offers and `card_observations`), [`hostCards.ts`](../src/core/orchestrator/hostCards.ts) (the cards the host builds itself) and [`settleCardFacts.ts`](../src/core/orchestrator/settleCardFacts.ts) (a settle card's facts from the record).
  A thread line keeps who wrote it when that is not the card's answerer, the captain message it answers, whether it was written after the card closed, and the response it carries (`card_messages.contributor_json`, `answers_message`, `clarification`, `response_id`); `card_contributions` keeps each write on someone else's card with its operation id, writer, task, reason, time and typed result.
- The wire shape, actions and effects: `cardSchema`, `cardActionSchema`, `cardPresentation` and `isPreviewBody` in [`src/shared/cards.ts`](../src/shared/cards.ts).
- Agent entry: `emit_card` ([`src/core/pi/cardTool.ts`](../src/core/pi/cardTool.ts)), the crewmate's `reply(card_id, text)`, and `close_card` for an author's own card.
- A write on someone else's card: `tasks card` reads it first (`CardService.cardRead`); `emit_card` with `expected_revision` revises it and without it writes its `reply` alone (`CardService.contribute`); a crewmate's `reply` writes a line (`CardService.replyAs`); `answers_message` names the captain message a line ends, and `operation_id` returns the first result when sent again.
- A required action's words: the first mate's `update_task revise_required_action` and the crewmate's `revise_required_action`, through `CardService.reviseRequiredAction` to `TaskService.delivery.reviseRequiredAction` (`docs/required-actions.md`, "Correcting the words").
- The shape lint at both emit boundaries: [`src/core/pi/cardLint.ts`](../src/core/pi/cardLint.ts).
- Card pictures: `verifyCardImages` in [`src/core/pi/cardImages.ts`](../src/core/pi/cardImages.ts).
- An open card's unsent draft - picks, the field's words and queued notes, kept for every window until the card closes - has its own writer, [`CardDrafts`](../src/core/orchestrator/cardDrafts.ts) (`card_drafts`), and is never read by an agent (`docs/card-authoring.md`, "Unsent picks follow you").
- A click: `CardActions.act` in [`src/core/orchestrator/cardActions.ts`](../src/core/orchestrator/cardActions.ts) dispatches on the action's `effect`, never on its id.
- The card contract has one home per kind in [`src/core/prompts/cardContract.ts`](../src/core/prompts/cardContract.ts) (`CARD_AUTHORING`, `CARD_MECHANICS`, `CARD_REPLY`, and `HANDOFF` for what a choice authorizes); no persona prompt repeats it.

## Operations and lifecycle

- Emit: one card shape on the wire, a title, an HTML body and the declared actions.
- Revise: `emit_card` with the same stable, namespaced kebab-case id replaces the open card in place; the replaced version is kept in `card_revisions` (`CardStore.history`) and the host marks what changed since the captain looked.
  A note the captain closed stays closed: an emit under its id is refused, and the host does not raise it again when its task closes (INF-2718).
- A distinct finding is a new card; there is no one-card-per-topic cap.
- Release: a crewmate's card reaches the stage at its author's close-out (its next report or its idle); a card already shown waits for its author's idle (`docs/card-threads.md` "When a card reaches the stage"); the story note of a task that merges on its own waits for the merge's result (INF-2533), and its merge line follows the change's receipt (INF-2678).
  Someone else's write the stage holds, a revision or an answer it named, reaches it at that writer's own close-out; the author's close-out still ends what its own turn held.
- Reply: the captain's words under a card go to its answerer (its author, or the first mate for its own cards and for a crewmate's card whose task closed) as a steer stamped `via: "thread"`; the answerer answers once, revising with `reply` or answering with `reply(card_id, text)` (`CARD_REPLY`), naming the message in `answers_message`.
- Choose: every declared action closes its card; an action with no effect returns to its author as the captain's choice, and an action with an effect is run by the host.
- Put away: the one minimize corner preserves decisions and consent, reads notes, or hides the window’s own panel; it never ends work.
  Reading an ordinary completed note acknowledges its message and notifies its live crewmate author through the existing durable turn path; decisions, pending notes and marked saved answers send no such read steer, and neither does a crewmate that already declared its work finished, unless words rode the press, whose close the first mate is woken for instead (INF-2718).
- Done: the host receipts a saved marked answer note from the note or its record, closing its task answered; time alone never does.
- Contribute: a write on someone else's card keeps its author, task, lifecycle, source offer and answerer; a revision names the revision it read, and a closed card takes a dated clarification alone.
  Any writer's line, the answerer's own included, ends a captain question only when `answers_message` names the one the card waits on; a handoff stays open.
- Withdraw: only a card's own author withdraws it (`CardService.close` refuses the first mate closing someone else's card).
- App-raised offer answers: an offer the app raises on its own declares its own `declines` choice and is not raised again for the same subject with the same choices after the person says no, across restarts; a new subject or a new choice asks again (`OfferAnswers` in [`src/core/orchestrator/offerAnswers.ts`](../src/core/orchestrator/offerAnswers.ts), written only by `SettingsStore`).
- Every card with actions places the `captain` gate on its task, and a reviewer's question card on the builder it asks about too (`IdleLadder.syncCaptainGate`); a task-less host card files an `operation` row (`TaskService.capture.fileHostCardTask`); a choice or explicit ending releases the gate; putting a card away preserves it (`docs/card-authoring.md` "A card places the gate").
- Evidence: every offer, availability change, admitted action, thread line, exit and stage sighting is appended to `card_observations` by `CardStore.observe`, inside the same transaction as the write it describes (`docs/card-evidence.md`).

## Authority

- A card effect runs through the host, normally on the captain's click on host chrome.
- **Screen approval requests** is off by default.
  While the captain has it on, a decision model may pass one otherwise held crewmate request for an ordinary forge add or change in a single project.
  The task must already hold a live **Allow for this task** for adds and changes in one project, granted by the captain’s click on the same connection and action.
  The model must find that the request belongs to the job covered by that yes.
  The host rechecks the switch, the request and the prior yes before sending it once.
  The model does not click the card, grant a new yes, or pass a removal, merge or declined request.
  Requests that do not pass screening still ask ([Inside a job you allowed](../docs/integrations.md#inside-a-job-you-allowed)).
- Writing on someone else's card needs no grant and moves no responsibility: it never hands the work to the writer, files the card on the writer's task, withdraws or reopens it, or runs, approves, completes or settles anything.
  Another writer's revision is refused on a choice that carries an effect, a saved change story, a closed card's words, a required action's words and the app's own cards, each of which changes only through its own owner.
- An action carrying an effect is never declared to the body's frame (`bridgeActionIds` in [`src/renderer/src/cards/bridgeActions.ts`](../src/renderer/src/cards/bridgeActions.ts)), so a body's own script cannot settle a task.
- Effects an agent may declare: `merge` (with `after: close` or `after: continue`, a stored `review` for any pull request but the task's current change, and `asksFirst`), `settle discard` (always danger; `confirm` only when the body says work is unlanded), `open` a Settings section or the task browser, and `request_write` of a kept forge write.
  Cards saved with the older `settle merge` and `request_merge` effects read as `merge` (`mergeEffectOf`, migration `migrateOneMergeEffect`).
- The `host` effect kind belongs only to cards the app authors; every emit boundary refuses it from an agent.
- A merge click keeps its exact target through a refused merge and an accepted unchanged repair, through one merge-authorization owner; rule-skipping clicks remain one-shot (`docs/forge.md`, "A requested merge").
- Every pull request merge is asked on the merge card (INF-2744): the crewmate declares one `merge` and the host writes its buttons for the task's posture - Discard beside a merge that closes the task and drops its own working copy, Not now beside any other (`CrewmateCards.withCompletionActions`, captain lock 3).
  With autonomy on, the app authorizes the merge from the card itself unless the crewmate declared `asksFirst`; `SettleService.mergeRefusal` is the one reader of autonomy.
  A first-mate merge card on a task with a saved story binds that story once it is published, and is refused before display until then (INF-2490).
  Every merge offer names the change it was shown for, and its click refuses once another change is current.
  A merge leaves a task open while a question or another of its pull requests is open, and the crewmate judges what comes next (INF-2525; `docs/forge.md`, "A requested merge").
  First-mate cards, including older restored merge cards, never count as replacement merge cards that end a kept approval.
- What a choice authorizes (`HANDOFF`, contract v4.41): Approve and build authorizes implementation, not merging; Save and defer keeps the plan and authorizes no build; Abandon files nothing.
- Explicit build words in a reply authorize implementation, not merging; settings, selection, praise, dismissal, script-triggered actions and a preview's controls authorize neither.
- Merge, discard, a stronger model and unrelated work asked for under a crewmate's card are not the crewmate's to run: it closes its card and reports the captain's words verbatim with `needs_firstmate`.
- Cards are threads (`docs/card-threads.md`): a reply goes to the card's author and resolves nothing but its author's signed-off line, and putting it away resolves nothing; nothing in the host reads the captain’s words.
- Required actions on a merge card are display-only: they grant no execution permission, and a confirmation runs nothing (`docs/required-actions.md`).
- A Careful validation question binds its approval to one ordinary action with `emit_card.validation_request` (`docs/delivery-rigor.md`, "Careful live validation").
  A check approval is kept on the check by id while it declares the same resources and cost per run.
  It rests on its own card or on the current consent named in `allowance`: a captain-origin direction of the task's project or everywhere heard from the captain by `d:` id, `standing` for the task's recorded reply, or a kept yes's card.
  An effect others can see starts only once; a named allowance replaces the card only while its consent is current and independent review has cleared that exact effect.
  Prerequisite draft publication still uses its own exact-action card.
  A version's gaps share one host-drawn checklist whose ticked rows the click accepts, on a card with no script or field of its own.
  An accepted gap lasts until its check fails or leaves the list.
- A crewmate's consent ask marks its yes with `emit_card.allows` (`docs/delivery-rigor.md`, "What the captain already allowed"): only the captain's own click on that ordinary action keeps the yes, and the yes is served as already allowed to the task, its reviewer, a stronger-model retry and a takeover of its work until the captain's words take it back through the first mate.
- Card bodies render verbatim with no sanitizer; never reintroduce a tag/attribute/CSS allowlist.
- Containment is the frame's sandbox, its CSP and the host's bridge validation (`docs/live-prototype-security.md`).
- A crewmate's card reads live app data only through the reads and views its `emit_card` declared (`reads`, `sql`), names a custom panel may use, checked when it is emitted; the window grants them only while the card is open, and the first mate's and the host's cards declare none ([live-reads.md](live-reads.md)).
- The card lint asks for shape, never a banned-phrase list: it refuses only a typed fact, consent for an effect, a physical limit or a product fact the captain ruled.

## Compositions

- A finished change's merge card carries the saved change story and the host's settle facts strip; the merge itself is the delivery path in [projects-and-working-copies.md](projects-and-working-copies.md) and `docs/forge.md`.
- A plan or answer task's card is its deliverable ([tasks.md](tasks.md)); its closing choice and answers are carried into the builder's brief (`docs/sequences.md`).
- Required captain actions become on-request `operation` tasks with a captain gate, owned by `TaskService`, at the merged close.
- A card body's live data comes from the read catalog over the bridge, as a framed panel's does ([live-reads.md](live-reads.md); `docs/ui-plugins.md`, "A card's reads").
- App-action handover and proposal cards are host-written cards whose one button runs or opens the catalog line ([app-actions.md](app-actions.md)).
- A task browser handoff is an ordinary decision with one `open browser` action ([task-browsers.md](task-browsers.md)).
- The whose-turn sort and idle ladder read the gate a card places (`docs/report-sort.md`); thread steers ride the durable inbox (`docs/inbox.md`).

## Failure and recovery

- A refused card is never shown; the refusal names the fix (entity-escaped body, wrong action count, missing `default`, a settle on a closed task).
- A choice the shown offer did not declare, or one on a closed task's card, refuses before any bookkeeping and leaves the card open.
- A refused settle comes back to the first mate as an outcome, which re-settles or raises a decision; it never returns as a steer.
- `emit_card` under a card that awaits the author's answer is refused unless it carries `reply`.
- A write on someone else's card that names an older revision is refused with the current one, an unknown `card-` id is refused rather than filed as a new card, and nothing is written.
- A computer without the shared-card change is refused these writes; a desktop view without it gets thread lines without who wrote them (`SHARED_CARDS`).
- Cancellation or terminal session failure retires the task's open cards without releasing them; notes on a task that closes done stay until the captain closes them, as do those of a task whose session failed after its change merged, which closes done as that merge.

## Uses

- Completion merge offer: a crewmate's finished change, with the host's merge and discard pair, settle facts, risk chart and required actions.
- Plan and preview approval: Approve and build, Save and defer and Abandon under `HANDOFF`.
- The idle ladder's stall card (`card-stall-<task>`) with Nudge, Back to backlog and Discard, and a reply row the first mate answers (`Card.answeredBy`).
- The next-move check's card (`card-next-move-<task>`) with Start it and Leave it, and a reply row the first mate answers (`docs/report-sort.md`, "The next-move check").
- The decision on a part the captain stopped that is left as its parent's last open part (`card-last-part-<task>`) with Start now and Keep it waiting, and a reply row the first mate answers (`docs/report-sort.md`, "The last part the captain stopped").
- The first mate's closing note on started work it closed without the captain's click, at most one for each of the captain's messages (`TaskClosing.placeOutcome`, `docs/task-capture.md` "How a message ends"); work no message covers gets one only for a merge or a release.
- An unsafe data reader's approval card, whose offer rows draw the choices a runbook declares while the host keeps the exact-call rows, Only this time and Not now, and runs each picked choice's one effect from a closed set (`docs/runbooks.md`, "Reader offers"; `docs/agents-reach.md`, "A reader's offer rows").
- The run card `card-run-<rule>` with Send my picks and Not now, which answer each row through its own card's click (`docs/automation.md`, "A run's card").
- The cost limit card `card-cost-<task>` with Allow more, No limit for this task and Stop here, a host card the first mate answers (`docs/usage.md`, "The cost limit").
- The answer-delivery notice `card-ask-<message>` (`docs/task-capture.md`) and the project setup card `card-project-setup-<project>` (`docs/fleet.md`).
- Required captain actions after a merge, confirmed by their host button (`docs/required-actions.md`).

## Checks

- [`src/core/pi/piResources.test.ts`](../src/core/pi/piResources.test.ts): each contract constant reaches every persona exactly once and no other text repeats it.
- [`src/core/claude/claudeToolSurface.test.ts`](../src/core/claude/claudeToolSurface.test.ts): `CARD_MECHANICS` is served as written.
- [`src/core/pi/cardLint.test.ts`](../src/core/pi/cardLint.test.ts): the shape rules.
- [`src/core/orchestrator/cardService.test.ts`](../src/core/orchestrator/cardService.test.ts) and [`src/core/storage/cardStore.test.ts`](../src/core/storage/cardStore.test.ts): the stack, its stage and revisions; [`cardEmit.test.ts`](../src/core/orchestrator/cardEmit.test.ts), [`cardThreads.test.ts`](../src/core/orchestrator/cardThreads.test.ts), [`cardEvidence.test.ts`](../src/core/orchestrator/cardEvidence.test.ts) and [`hostCards.test.ts`](../src/core/orchestrator/hostCards.test.ts): each owner's part of the stack.
- [`src/core/orchestrator/cardService.hostCards.test.ts`](../src/core/orchestrator/cardService.hostCards.test.ts): the cards the host puts up itself, each by what it shows, what its click does and what it writes.
- [`src/core/orchestrator/cardService.threads.test.ts`](../src/core/orchestrator/cardService.threads.test.ts): a reply's receipt, every refusal of a line word for word, and who owes a thread its answer.
- [`src/core/orchestrator/cardService.settleFacts.test.ts`](../src/core/orchestrator/cardService.settleFacts.test.ts): a merge card's words and Merge anyway following the record, and a task's open cards as an emitter reads them.
- [`src/core/orchestrator/runCards.test.ts`](../src/core/orchestrator/runCards.test.ts): a rule's run card gathering its runs' questions, its row limit, the cards it leaves on their own, and Send my picks and Not now reaching each row's own card.
- [`src/core/orchestrator/sharedCards.test.ts`](../src/core/orchestrator/sharedCards.test.ts) and [`src/core/tasks/requiredActionCorrection.test.ts`](../src/core/tasks/requiredActionCorrection.test.ts): writes on someone else's card and corrections of a required action's words.
- [`src/renderer/src/cards/bridgeActions.test.ts`](../src/renderer/src/cards/bridgeActions.test.ts): effects never reach the frame.
- [`tests/e2e/card-containment.spec.ts`](../tests/e2e/card-containment.spec.ts), [`tests/e2e/card-threads.spec.ts`](../tests/e2e/card-threads.spec.ts), [`tests/e2e/card-evidence.spec.ts`](../tests/e2e/card-evidence.spec.ts) and [`tests/e2e/required-action-row.spec.ts`](../tests/e2e/required-action-row.spec.ts).
- A PR touching the prompt, the card lint or `src/renderer/src/cards/` runs `pnpm replay:gate` (`docs/replay-harness.md`).

## Where the detail lives

- [`docs/card-authoring.md`](../docs/card-authoring.md): "One card", "Actions and effects", "The shape lint", "Revising a card", "HTML bodies", "A card places the gate", "Work that closed without the captain's click", "The handoff".
- Card pictures: [`docs/card-authoring.md`](../docs/card-authoring.md) "What contains a body".
- [`docs/card-threads.md`](../docs/card-threads.md): the thread record, "When a card reaches the stage", "Shared cards", "The contract both agents read", "The settle hand-off, with no classifier".
- Card evidence and its export: [`docs/card-evidence.md`](../docs/card-evidence.md).
- [`docs/required-actions.md`](../docs/required-actions.md): required captain actions, and "Correcting the words".
- [`docs/live-prototype-security.md`](../docs/live-prototype-security.md): why there is no sanitizer.
