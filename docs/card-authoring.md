# Card body authoring contract

The contract between agents and the card surface (decision D-9).
Each kind lives in `src/core/prompts/cardContract.ts`:

- **`CARD_AUTHORING`** - what a card IS and how it should look.
  Every persona renders its reader’s text exactly once (`buildCrewmateSystemPrompt` on Pi and Claude; `buildFirstmateSystemPrompt`) and no descriptor repeats a sentence of it.
  A crewmate's prompt carries `CREWMATE_CARD_AUTHORING`, the full text but for a playable preview's two passages, which an answer task reads once in its brief's answer-shape section as `ANSWER_CARD_AUTHORING`, since only an answer draws a preview (INF-6570's budget card, the captain's choice); the first mate’s `FIRSTMATE_CARD_AUTHORING` omits playable previews, moving-figure rules, demos, working-copy pictures and preview styles, because its cards are static SVG (FI3-566, the captain’s approved cut).
  The system prompt is the only channel that arrives whole on every backend, and it is where the deliverable is already defined.
- **`CARD_MECHANICS`** - how to CALL the tool.
  It stays in the `emit_card` description, under the 2,048-character cap the Claude client silently truncates at; `claudeToolSurface.test.ts` is the guard that what the transport serves equals the source.
- **`HANDOFF`** - what a choice on a plan or investigation authorizes, who builds it, and what the builder starts from (contract v4.41; "The handoff" below).
  Every persona renders its reader’s text exactly once beside `CARD_REPLY`, and no other text an agent reads repeats a sentence of it.
- What THIS task's answer should look like is none of these: the host renders it into the brief (`renderAnswerShapeSection`).

`piResources.test.ts` pins both directions of the split.
The persona prompts otherwise carry only policy: when a card is allowed at all.
This document explains the same rules for people and names the host mechanisms behind them; where it and the constants disagree, the constants are what the model was told, so fix this file.

## One card

Via the `emit_card` tool (`src/core/pi/cardTool.ts`).
There is one card shape on the wire (cards/tasks/agents P1, captain ruling D1 a): a title, a body, and the actions the author declares.
Nothing declares a kind.
What a card *is* follows from what it carries, and the host derives the chrome from that (`cardPresentation` in `src/shared/cards.ts`):

| what the card carries | how it reads | body |
|---|---|---|
| actions | a **decision** (the "Decision" chip) | one-sentence answer, then evidence - or a working preview |
| no actions | a **note** (the "Note" chip) | a semantic HTML fragment: one fact |
| actions, authored by the app itself | **attention** (the agent-down set: sign in, out of quota, a refusal, a paused or moved seat, a failed turn; and a crewmate stuck past the idle ladder) | the host's own copy |

One general rule decides between the first two (contract v4.1): a card whose answer implies any potential next step for the captain, even an optional one, is a decision with the step the emitter would take marked `default`; only a pure fact with no next step is a note.
A decision offers 2-3 declared options and marks exactly one `default`, and the shape lint refuses any other count.
The app adds one more action, Decline, to every decision by the first mate or a crewmate whose author declared no way to say no (INF-3108, `appDeclineOf` in `src/shared/cardDecline.ts`).
An author marks its own way to say no, such as Not now or Abandon, with `declines: true`, and then the card carries exactly what its author declared, from a crewmate on a computer that runs work too (`placedCardSchema` in `src/shared/work.ts` carries the mark home).
A merge card and the app's own cards never take Decline.
The core adds Decline to the card it shows and the saved card never holds it, so the window, the phone and the change marks all read one card.
Decline is drawn quiet, first in the footer to the left of the choices, is reached with Tab, and `cards.decline` presses it from command search.
When the footer's count, Decline and the choices would not fit one row, the count and Decline stand beside the card's field instead, keeping their keys, while the field keeps 280 px (`useFooterLift`, `src/renderer/src/cards/footerLift.ts`; the design skill's ResponseCard footer).
Pressing it records the captain's answer "none of these choices" through the choice path under the reserved id `app-decline` (`DECLINE_ACTION_ID` in `src/shared/cardLeave.ts`), and its author gets the one card-choice message (`DECLINE_WORDS`) saying the captain's typed words, if any, say why: settled elsewhere (read that work and go on from it without redoing or undoing it), no longer applies (drop the question), or otherwise go on without these choices.
On an answer task Decline closes the task as answered, as any choice does, unless the card is marked `continues`.
On a card for a step only the captain can do, Decline drops that step's task and closes the card, and the first mate hears it with the steps still waiting on it (`docs/required-actions.md`, "Confirmation and deferral"), moving each waiting step's wait onto the task the captain's words name when they name the task doing the step.
An available crewmate shows its own findings and decisions on its own card, rather than reporting only for the first mate to relay them.
A note is never a progress update; routine progress belongs in the quiet feed, and emitting zero cards is correct when nothing needs them.

Every card has one minimize corner that only puts it away and never ends a task (INF-1879); named buttons make decisions and Done receipts an answer.
Putting a decision or pending note away sends no choice, refusal or close steer to its author (`docs/card-threads.md`), and a decision carrying the app's Decline says on Put aside that it still waits on the captain and that Decline ends it (merge cards, app cards, notes and decisions with their own marked no keep the shared Put aside words).
So a card never offers a "Keep" or "Dismiss" button of its own; a decision's way out without a pick is a choice, its author's own marked one or the app's Decline.

### The preview is the decision

A decision's body may be a working preview: an interactive HTML mock of the thing being chosen, which is what the retired `live-prototype` kind used to be.
It is not a separate kind.
**When a card shows options, the options are that card's actions.**

Such a card is a decision because it has actions: the same chrome, exactly the declared actions, one `default`.
Two things read the body's shape instead (`isPreviewBody` in `src/shared/cards.ts`: the body carries a `<style>` sheet, a `<canvas>`, or a `<script>` outside every `<figure>`) - the change bars leave a preview alone, and the first mate's on-screen-card line quotes no excerpt from it.
A body without one of those is prose, and is held to the prose rules however it is laid out.
A named control is a question on every card, whatever its shape (INF-8777's approved plan): on a preview it arrives unpicked, a skippable one marks the option a skip sends and is tagged Default, it ends with a Something else row, it is a step for the keys and the footer, and the footer counts it in a decision's words.
A preview's own settings are unnamed controls that stage their values with `inf.stage`, or a hidden field: those are no questions, take no tag and are never stepped, and a staged setting counts as picked.
Only whether a preview's drawings open from a press follows a narrower test (`isPlayableBody`: a `<canvas>`, or a `<script>` outside every `<figure>`; "Pictures" below).
A script inside a figure only moves that figure (FI3-796, the captain's yes), so its card keeps the shape lint, the change bars, the excerpt and the width rule; it still runs on the mount path, as every scripted body does.

## Actions and effects

An `emit_card` action is `{ id, label }` plus optional flags (`cardActionSchema` in `src/shared/cards.ts`):

- `default: true` marks the step the emitter would take.
  The host renders it as the primary button - never whichever option happened to be listed last.
  A decision marks exactly one.
- Every declared action closes its card.
  The captain asks for a revision by replying under the card ("Replying to a card" below), never by a button, so no decision offers a Revise or Explain more button.
  `keeps_open` is retired (contract 4.65): `emit_card` does not offer it, and it refuses a call that still passes it, because dropping the flag silently would turn a revise button into a closing choice.
  Migration 73 removes each saved keep-open action from cards still open and returns a streaming card to ready.
- `effect` says what the host does on the click (captain ruling D2).
  The host dispatches on the effect and on nothing else - an action id is a name, and no id has semantics of its own.
  An action with no effect is a reply: the click returns to its author as the user's choice.
- `danger: true` renders the destructive variant.
  A `settle discard` is always danger; danger outranks the default's primary.

The effects an agent may declare:

| effect | what the host does |
|---|---|
| `{ kind: "settle", mode: "merge" }` | Settles the card's task by the repository's delivery posture: on a direct-pr repository it re-checks every check on the proposed change's head, puts the change in where the project lives - merges the pull request on GitHub, fast-forwards the default branch onto the sent-up working copy on a plain Git host, never forced (`docs/forge.md`) - and only then removes the task worktree; on a local-only repository it merges the task branch into the current checkout and removes the worktree. The agent never learns which - one effect, one button, labelled "Merge the pull request" or "Merge the branch" by the posture the brief named ("Merge in the next batch" on batched pull requests, whose click puts the change in line for its next batch), and, where a click keeps the captain's approval (`docs/delivery-rigor.md`, "A kept merge approval"), "Merge when checks pass" while checks are pending or unreadable, and "Merge after fixing errors" when checks fail, unless the captain's override passes the checks at the card's version. |
| `{ kind: "settle", mode: "discard" }` | Removes the worktree without merging. Unlanded work is refused unless `confirm: true` is set, which an author sets only when the body already says the branch holds unlanded commits or uncommitted edits. |
| `{ kind: "open", target: "settings" \| "subscriptions" \| "projects", sign_in?, section?, item? }` | The shell opens Settings on that section. `sign_in` names the host whose sign-in Settings -> Projects starts on arrival (github.com's lands on Settings -> Integrations, which owns it, `docs/integrations.md`), exactly as a "Not signed in to <host>" refusal's way names it (contract v4.9), so the code is already on screen. `section` and `item`, with target `settings`, name one row from the shared list of places (`src/shared/settingsPlaces.ts`), such as `integrations` and `inbox` for the Infinitary command switch: the button's label on rest and focus names it ("Settings › Integrations › Infinitary command"), and its press opens that section with the row in view, its control focused with the ring and the row marked until focus or a press leaves it. The host refuses a section or row the list lacks and names the ones it holds; a listed row this window does not draw, such as Show in dock away from a Mac, opens its section with one line saying this computer has no such setting. |

A settle effect needs the card's `task_id`.
A crewmate whose task has its own browser may also give the card one door to it, `browser_button`, which is not an action: the host draws it as chrome between the body and the buttons, and its click opens the task's browser view without answering the card (`docs/task-browser.md`, "From a card").
With `browser_page` the same button opens an HTML page from the task's project in that browser instead, with the captain in control, and needs no browser open (`docs/task-browser.md`, "A page from the project").
The same crewmate may ask the captain to take that browser over with `browser_handoff` - the site, why, and what it does after - on an ordinary decision whose one `{ kind: "open", target: "browser" }` action opens the view with the captain in control; the host pauses the browser before the card goes up (`docs/task-browser.md`, "Asking for help").
A third effect kind, `host`, carries the app's own operations (re-run an account's sign-in, move the flagship, retry the failed first mate turn) and belongs only to the cards the app authors; every emit boundary refuses it from an agent.

Completed captain-requested work gets an outcome card before the final report.
Without a change of the task's own to put in, it is a factual note naming what happened and how it was verified, with no settle action; the first mate can then close or continue the task.
Answer tasks already deliver their card, and internal reviews and hand-off steps deliver their report; a personal-workspace build ends with the factual note like any other work with nothing to merge (INF-1677).
Every merge of a pull request or branch is asked on one card, the merge card (INF-2744): the crewmate declares one action carrying the `merge` effect, with `after: close` or `after: continue`, and a `review` for any pull request but its current change.
The host writes that card's buttons (captain lock 3, `CrewmateCards.withCompletionActions`): the merge labelled for the task's posture; the discard (`danger`, `settle discard`) beside it only when the merge closes the task and drops its own working copy; Not now beside any other merge; and Review carefully below Careful.
With autonomy on, the app authorizes the merge from the card as it goes up and the card shows the merging line instead of buttons, unless the crewmate declared `asksFirst`, a standing direction's reason for the captain to decide (`docs/forge.md`, "A requested merge").
Every merge card's strip ends with the host's line on whether its click closes the task: "Merging closes this task" for `after: close`, "The task continues after this merge" for `after: continue` (`withMergeClosesLine`, INF-2490).
The stage draws that line at the left end of the card's buttons row, beside the buttons it describes ("The host's settle facts" below).
A closing merge says the task continues too while a question or another pull request on the task is open, and changes back when that clears (INF-2525; `docs/forge.md`, "A requested merge").
A crewmate's card rule tells it to settle its open questions before it raises the merge card; nothing refuses the card, and the line above catches a miss (the captain's answer "words" on INF-2525).
A review that skips the branch rules labels it Merge, skipping the rules, and after the lint the host adds what the click does at the end of the body (`.inf-call`): the version, every rule it may skip and every failed check (`docs/forge.md`, "A merge past the branch rules").
A `request_write` action is a crewmate's ask to send a write it kept: the host labels it Send it to GitHub, after the host's own name, or Submit feedback for a `/feedback` draft, leaves the crewmate's Not now, and after the lint adds the exact call at the end of the body (`docs/forge.md`, "A write that asks").
It does this before the lint, so the lint reads the card the captain will actually get: a merge card that declares only the merge gives the two actions a decision needs, and one more of the crewmate's own still fits.
The crewmate is told to declare no labels, so its `emit_card` schema asks for none on either backend; every other action the host keeps needs a label of its own, and one without words refuses the card (`labeledActions`).
The first mate's schema still asks every action for a label, because no host words its buttons.

Two things the host deliberately does not take over.
`confirm` on the discard is a claim about what the BODY says, not a fact the host holds, and setting it would destroy unlanded work without the captain choosing; left off, a destructive discard returns the structured `unlanded-work` refusal and its ways out, which is the captain's confirmation.
And a non-settle action the author declared - its own deferral, a question it wants answered alongside - survives untouched: a card carries exactly the actions its author declares beside the completion pair.

There is still no keep button; putting this merge card aside starts no author turn and keeps the task, working copy and any PR open.
Clicking a settle action never comes back as a steer: the host runs it and reports the outcome to the first mate, which re-settles or raises a decision when the outcome is a refusal.
Do not put settle effects on intermediate questions, and if a merge card is already open reuse its `emit_card` id so it updates in place.

Cards minted before P1 carried these semantics as reserved action ids (`keep`, `merge-pr`, `land`, `discard`, `open-settings`, ...).
Migration 29 rewrote every open card's actions into effects (`legacyActionEffect`, logged in `card_effect_backfill`; closed cards are history and untouched), and the replay harness applies the same translation to the cards its recorded sessions emit.
The old close controls (`later`, `keep` and `dismiss`, `LEGACY_CLOSE_CONTROL_IDS`) map to no effect and stay ordinary replies: the 0.6.4 upgrade dropped them, which left some open cards with no way out (INF-3108).
A later migration (`restoreCloseControls`) gives them back on open cards still unchanged since that upgrade, and logs each card's actions before the restore in `card_close_control_restore`, so the restore can be undone.
The replay keeps its recorded reading and still drops them.

### Not until

A card can offer a choice that puts the question off until a moment the app can see come true (INF-3846 piece 3, direction a, "Begun work always has a next move").
The author declares it as an action with no effect and an `until` field: `close` with a task key (back when that task closes, merged or not), `date` with a time (back at that time), `event` with an integration, its event and filter as an Automation event rule names them (back when that event arrives), or `word` (back when the captain asks for it).
The card still carries only its author's choices; `until` adds no button of the host's own.
`emit_card` refuses an `until` beside an effect, a time that is not a time or has passed, a task that is unknown or already closed, an event nothing connected tells, and a task-close event naming no task, so a put-off never waits on a moment that cannot come.
A work computer sends it home with the card, as every home it takes work from reads it.

The captain's click closes the card like any choice, and its author hears it as usual: a crewmate as a steer, the first mate as a card-choice wake.
In the same transaction the host keeps the put-off on the closed card's row (`cards.put_off_json`, `PutOffs` in `src/core/orchestrator/putOffs.ts`) and saves an Automation rule that waits for its moment (`docs/automation.md`, "A rule that shows a card").
A time is a one-time rule, a task's close is an event rule on the app's own "A task closes" event, and any other event is an event rule on that event; the captain's word saves no rule.
The rule is turned on at once, since the click that saved it was the captain's, lists in Automation like any rule, and its making and its deletion each write the feed line any rule's do.
A put-off never closes an answer task and never closes the decision row its click left open.
The task counts as stopped by the captain until it moves on its own: the whose-turn sort, the idle ladder and the Heartbeat's standing list read the `putOff` witness, so it raises no nudge, wake, stall card or idle row (`docs/report-sort.md`).
The witness ends once, after the click, the task's crewmate reports a check-back, a steer that carried no put-off card's choice or reply reaches the task (the first mate's, the captain's on a card not put off, a check-back's time coming, the host's after a turn that ended with its job still running), or another lane row reaches the task, such as a job's end or a batch's or pull request's news, which the put-off keeps as `moved` (`PutOffs.witness`, `PutOffs.noteRowsOut` from `CrewTurns.deliverRows`); a standing notice (`isStandingNotice`), a row carrying on an earlier turn or conversation, and the turn that only hears a put-off card's choice or a thread reply under one move nothing.
From then the task is read as if nothing were put off, so a job that fails or a look-again that passes is noticed as for any task, and the card still comes back at its moment.
The next-move check counts the task and every part under it as held by the captain, so no standing-still wake or card follows a put-off (`docs/report-sort.md`, "The next-move check").
While it holds the task, its posture reads what the put-off waits for (`PutOffs.postureOf`): a task's close or an app event of its own reads as waiting on another task's work (`dependency`), a time as a timed wait, an outside integration's event as waiting on that integration, and one only the captain's word brings back as waiting on the captain.
While the put-off holds the task, a close put-off's awaited task counts among the task's waits: while nobody has started it, the task waits on unstarted work, which wakes the first mate to start it as any wait on unstarted work does.
The next-move check reads that awaited task as begun work through the task that waits, from the moment the put-off was kept, so it is not left on request unseen.

When the rule runs, it raises the card instead of waking the first mate: the same card, under its own id, with its body and actions, back on top of the stack and placing the captain gate again; the rule then finishes and leaves Automation.
The put-off has no timer or sweep of its own: the moment is whatever Automation can wait for, the captain's ruling that Automation's events are the moments.
A task's close is awaited whatever closed it, because a close is how a dependency between tasks is said everywhere else; a merge closes its task, and a dropped task brings the question back to the captain just the same.
A put-off whose rule the captain deletes in Automation waits for their word instead.
A word put-off comes back only when the captain asks: the first mate's `update_task` with `raise_put_off` raises the task's put-off cards on their words.
A put-off whose own task closed is let go with its rule, and nothing is raised.
Authors set no reminder of their own for a put-off.

## The host's settle facts

On any card carrying a `settle` effect, and on the story note of a task that merges on its own (INF-1219, "Work that closed without the captain's click"), the host appends its own fact strip (`SettleFacts.strip`, captain ruling D4 of the v2.0 audit; the fact strip of v2.7, rebuilt as a status line by INF-3709's plan after the captain found its eleven equal cells too much, with no arrangement).
The strip is at most two parts, each the card's full width: the status line, and under it what needs the captain.
- The status line holds one state per fact the task has: its checks (`checks`), each requested run the app watches (`run`), the batch check (`batch`), a review (`review`), the review the pull request's host requires (`approval`, `docs/forge.md`, "A review the host requires"), the captain's override (`override`) and each section of the offered change's story whose runbook gives it a foot state, a runbook's section drawn from a host record included (`section`, `docs/forge.md`, "A section").
  Each state is a `StatusDot`-language mark and its words on one line.
  The line sorts them failing, warning, running or waiting, passed (`SETTLE_LEVELS`, `src/shared/cards.ts`, each state's `data-level`), and a failing or warning state reads in the primary text color.
  The Checks state says one word for the reading (`running`, `passed`, `failed`; `checkSnapshotState`), with how long running checks have run and how long ago finished ones finished (`running for 15m`, `passed · 5m ago`), or "not read yet" on a direct-pr task no check has read yet.
  Words that say the whole state stand without the Checks label, their first letter drawn as a capital: `No checks`, `Cannot read all checks`, a change merged elsewhere.
  A state keeps its detail for rest: the checks' counts, how long they took, when they started and when they were last read (`3 skipped · 1 passed in 7m · started 9:01 PM · read 9:13 PM`, `docs/forge.md` "The checks cell's time"); a review's version, risk and risk note; a batch check's own words while nothing is wrong; the captain's words behind an override and how long they stand; the plain words a section's runbook draws for rest.
  Words on rest ride the state's `title` for the pointer.
  For the keyboard a state with such words is a Tab stop, by itself or through the link its words hold, and while it holds focus the same words show on a line under the states (`data-rest`), which never moves the reference.
  At the line's far end stands the reference, in quiet mono: the project (or "Default workspace"), the PR number as a link for the change the card offers (its completion offer or merge review, else the task's current change), the lines the offered change adds and deletes (`+128 −42`, with `+128 added · −42 deleted` on rest, INF-820; omitted for a card whose target is not the task's current change so it never shows another change's counts), and the task's effective care only when it is not Default (`Quick care`, `Careful care`, including a per-task ask).
  The reference wraps under the states as a whole when they do not fit one line together, so no state is cut while the reference could move under it; only a state or a reference wider than the card is cut by an ellipsis, never widening the card.
  The strip names no model and no computer, because the card's top line shows both; the branch is deliberately not shown.
  The host reads the lines from git at the offered version: the head the last check reading saw, else the task's branch.
  It counts from the recorded batch version the change builds on, the approved version a stacked part still builds on, or the merge base with the branch work goes into, the project's working branch when set (`WorkspaceService.changeLines`).
  Git uses histogram alignment for repetitive text, detects renames, and counts no text lines for binary files.
  Files the offered version's `.gitattributes` marks `linguist-generated` are counted apart and named after the written lines (`+128 −42 · +9,310 −8 generated`, with `+9,310 added · −8 deleted in generated files` on rest), so a regenerated file neither swells the count nor hides; a change that touches no generated file shows the written lines alone.
  The task keeps the count with both versions.
  For work on another computer, the computer holding the Git history measures the count with its revision read; an older build may still use the old count.
  The lines show only while that reading is of the version on offer and are read again when that version or its base moves; an unread change shows nothing, never a zero.
  A reading that finishes after the offered version or placement changes is discarded.
  An Override state names the holds the captain's recorded words pass, and says the merge goes without live proof when they pass it (`docs/delivery-rigor.md`, "The holds").
- What needs the captain stands under the status line, in the open (`inf-foot-needs`), and only under a state that is not passing.
  A batch check that failed or paused says its batch's own words there, wrapped whole, followed by the link to the batch's pull request (`data-why="batch"`, `docs/forge.md` "Batches of your own").
  Checks the app could not read say why there (`data-why="checks"`).
  A failed reading adds one row per failed check at the offered version (`checkVerdicts`, `src/core/orchestrator/checkVerdicts.ts`; nightly session audit finding 3).
  The row leads with the crewmate's recorded `check_change` classification - Caused by this change, Broken on main too, Suspected intermittent failure, or Cause not established - then the check's name in mono, on one line, the name cut by an ellipsis where the card is too narrow, so no verdict breaks inside a word.
  A check without a diagnosis says Not diagnosed yet; the host never infers a verdict from a report or the logs, and a suspected flake is not presented as a proven intermittent failure.
  Opening the row by click or keyboard shows the whole name and the crewmate's evidence as text.
  Its `data-inf-disclosure` identity keeps the reader's open state through live time refreshes and resets it when the version, check or diagnosis changes.
  Earlier-version diagnoses and non-failing readings show no verdicts.
  A check recorded failed at this version that the newest reading no longer shows failing - it passed, or runs again - is left out (`stillFails`, the captain's answer on INF-3709's plan); for a job of a requested run the newest reading is that run's newest attempt.
  A failed check whose newest run on the default branch failed too (`TaskDelivery.mainChecks`, INF-1915 fix 1) reads Fails on main too when the crewmate has not diagnosed it, and under its line the host writes, in the open, that main's newest run of this check failed as well, at which version and when it was read, so the captain sees what failed and why it is outside the change without opening anything; a diagnosed check keeps the crewmate's verdict as its row and gets the same host line under it.
- A Review finding card, one naming a review with no merge or settle of its own, carries the reference alone: no state and nothing under the line (`taskFactsPartOf`, "Review finding attribution" below).
  A card already up with the whole strip takes the reference alone at its next refresh.
- The strip is rendered from the task record every time the card is emitted or revised, scoped to the change the card's completion offer or merge review names (or the task's current change when neither is set); a card whose target is not the task's current change reads its link, checks and review from that pull request's own `ChangeRecord` and omits line counts.
  The host refreshes open strips on task changes and their running times on the shared tick.
  Host fact refreshes update both the shown and staged card without an author revision or thread message, so the card, record and paired view read the same delivery facts.
  Each refresh shares a fact strip across those revisions inside the task-read projection, keyed by strip part and target so two open merge cards targeting different pull requests on one task do not share a cached strip; a task write invalidates it, and the next refresh reads again so time wording stays current.
  The shown strip takes a refresh in place: its frame keeps the one document it was born with and the bridge rewrites only what changed (`markup`, `docs/ui-plugins.md` "Bridge v2"), so a press on its pull request link that the minute's refresh lands in still opens the pull request (FI3-1093).
  Each state and each part of the reference names its fact in `data-fact` (one of `SETTLE_FACTS`, `src/shared/cards.ts`), so a test finds a fact by what it is (`factsStrip` in `tests/e2e/stack.ts`), never by its label's words.
  The stage lifts the strip out of the body (`splitSettleFacts`, `src/shared/cards.ts`) and shows it in a sandboxed frame of its own across the card's foot, above the buttons, so a long body never scrolls it out of view.
  It takes the merge line out of that strip (`splitMergeClosesLine`) and draws it at the left end of the buttons row, on a line above the buttons when the row is too narrow.
  A past card shows the body whole, strip last, and the phone draws the same strip with the merge line above its own buttons.
  The frame's styles still draw the labelled cells of a strip saved on a card that closed before the status line, and the cells of the app's other cards (`.inf-fact`).
  A finished code-work merge card or note opens at **Why**, then **What changed**, **Before**, **After** (contract v4.37, FI3-253); the title alone carries the answer, with no answer line before Why.
  This is a loose outline, not a recipe for each section: Why gives the ask or defect, preferring the captain's original intent, wording or framing when available (contract v4.38).
  Paraphrase faithfully and quote only exact words; otherwise use factual motivation.
  What changed gives the change, Before one sentence on how it stood then a picture of each changed view as it stood, and After each result picture beside the sentence it describes, and what was checked (contract v4.69).
  A card asks for as many pictures as the change needs, never one: a view in both sections keeps the same order and caption.
  Something new sits in a figure marked `data-inf-new`, which the card stylesheet draws with a New tag and which needs no Before picture.
  The mark goes on the figure, never on the picture inside it: the stylesheet draws the tag as `::before`, which an `img` cannot carry.
  A change nobody can see carries one sentence in an element marked `data-inf-no-picture`.
  The crewmate takes the Before pictures before its first edit (`docs/delivery-rigor.md`, `docs/testing.md` "Capturing pictures").
  Out of scope for the host's picture checks: a side-by-side layout, a capture command, recordings and any check that a picture is blank or framed alike.
  Every crewmate is instructed to open each picture and demo poster with its image-reading tool before attaching it, and to write alt text from what the file shows rather than the capture script's intent.
  It looks twice (INF-3814's direction B).
  First as the author: it retakes a mostly blank, half-drawn or cut-off capture unless that is the intended subject, which its alt text then names.
  Then as a person who uses the view and has never seen the change: it names what that person would call wrong, such as covered words, clipped text, crowded spacing or something out of line.
  It fixes every fault its change caused, takes the picture again and looks at the new take the same way before showing it; when it doubts whether something its change drew is a fault, it fixes it.
  A fault that was there before the change is not fixed in passing, and a choice the captain's words or an approved plan made is not a fault.
  A change story holds it to that look: each After picture carries the crewmate's answer for its final take (`faults`, "Saved change stories" in `docs/forge.md`).
  When it cannot inspect a file, it leaves it off the card and reports the gap.
  This is agent judgment, not a pixel threshold or a host refusal.
  What is left folds in `<details>`, not a fifth heading.
  Answer cards, previews included, keep their own shape.
  The report keeps its five evidence headings; every new branch-based change and its merge card share the saved story (`docs/forge.md`, "Saved change stories"), while an existing PR that predates stories keeps its five-heading description.
  The card never copies the host's strip.

## The risk chart

A merge card shows its crewmate's assessment of the change's risk as a radar at the card's top right (FI3-1127's plan, built in FI3-1128).
So does the story note of a task that merges on its own, from the same saved story (INF-1219).
It has seven dimensions, clockwise from the top, each at three levels in words: Blast radius, Behavior, Undo, Evidence, Sensitivity, Novelty and Dependencies (`RISK_WORDS`, `src/shared/risk.ts`).
There is no overall level anywhere - not on the chart, the strip, the task record or the feed - so nothing sums the seven up: the shape and the dots are the reading.

**The declaration.**
A crewmate's merge card passes `risk`, a top-level `emit_card` parameter whose own description carries every rule, so it reaches a Claude crewmate whole (`docs/claude-client.md`).
It rates every dimension `low`, `medium` or `high`, with `why`, one line of at most 100 characters.
The card tool refuses a merge card with no risk, a risk with a dimension left out or a level off the scale, and a risk on any other card, each in words that name the fix (`RISK_MISSING_REFUSAL`, `src/core/pi/cardTool.ts`), at every rigor level.
The refusal is recorded like any other ("A refused merge card").
The first mate's schema has no risk, so its cards carry none.

The app validates the declaration and adds no measurements of the change.
The assessment rides the card (`Card.risk`, `cards.risk_json`) and the task's delivery facts (`delivery.risk`), and a revision replaces both.
A self-merging task's story note keeps them the same way; it is the one card with a risk and no actions, which is how the host and the stage know it takes the fact strip (`takesTaskFacts`, `src/shared/cards.ts`).

**The chart.**
The card's chrome draws it (`RiskChart` in `src/renderer/src/design/cards/`), never the body: 128 px tall, level with the headline's top and flush with the card's content edge, as wide as its labels need (216 px for the seven names), with rings 80 px across (`riskRadarGeometry`).
Three faint rings and the axes are in the line tokens, the shape of the levels is in the accent, and each dot is in its level's color from the checks: low `--ok`, medium `--warn`, high `--danger`.
The headline and the revised line give way by the chart's width.
The body carries the app's spacer at its start (`INSET_SPACER`), floated right and as big as the chart's box over the body, which the stage measures and sends the frame (the bridge's `inset`, as `--inf-inset-width` and `--inf-inset-height`), so Why and What changed flow around the chart.
From the third heading on - Before, After and every section below - each heading clears the spacer (`CARD_INSET_STYLE`), so those take the body's whole width.
A body the stage prepares before its chrome joins keeps clear of the box a one-line headline leaves (`riskBodyInset`), so the body keeps one document when the chrome arrives.
The chart scrolls away with the top of the body, clipped at the headline's top.

**Reading it.**
Each dot is a target and a Tab stop of its own, in the radar's order, right after the card's close.
Resting on it, or the keyboard's focus, lights its label on the outer ring and opens its note to the left of the chart, level with the dot: the dimension and its level in words, the crewmate's line.
Leaving it, Esc - which closes nothing else - or a scroll of the body lets the note go, and a dot the keyboard reaches scrolls the body back to its top.
A past card keeps the chart of the version the captain saw.
`tests/browser/risk-chart.test.tsx` reads the chart, and a journey through `riskChart` in `tests/e2e/stack.ts`: each dot's `data-risk-dot` and `data-risk-level`, and its note's `data-risk-note`.

## Files for the captain

A file the captain is to open, edit, attach or send rides the crewmate's card, never a path in its words (INF-3757, direction C).
A path names a file on one computer, and the captain may be at another.
The crewmate names each file in emit_card's `files`: an absolute path, or one relative to its working copy, to a regular, non-empty file of at most 1 GB (`CARD_FILES_PARAM`, `src/core/pi/cardTool.ts`).
The host keeps one checked copy at 0600 in the task's `cards` folder on the computer the crewmate runs on, named by the file's id, `<taskId>-<the first 32 hex of its sha256>.file` (`keepCardFiles`, `src/core/pi/cardFiles.ts`).
That copy outlives the temporary folder the file came from and goes with the task's other card copies.
Two files of one name, the same file twice, a folder and an empty file are refused, and a refusal names the path, never the content.
The app's own sign-ins and keys on that computer are refused by place, as the files command refuses them, links and other names followed (`isProtectedFile`, `protectedPlaces`, `src/core/files/fileReach.ts`).
The card carries only the reference (`cardFileSchema`, `src/shared/cardFiles.ts`): the name, size, sha256 and where the copy is, and the home stamps `computer` with the computer the task runs on, never what the crewmate claimed.
The bytes never ride the card: they move only when the captain clicks Save or View on a computer or presses Open on the iPhone or iPad.

Each file draws one row of host chrome between the body and the buttons (`CardFiles`, `src/renderer/src/cards/CardFiles.tsx`; the design skill's ResponseCard, "Files for the captain"): its name, its size, View for a file the viewer shows (below) and Save, and on a merge card where the file came from.
Save is never a card action: it answers nothing, runs no effect, and the body's frame never sees it.
The click asks the window's own process (`inf:cards:save-file`, a host channel), which asks the home for the file a piece of 1 MB at a time (`inf:cards:file`, a `views` read) and saves it into Downloads on the computer whose window was clicked (`saveIntoDownloads`, `src/core/files/downloadsSave.ts`).
The pieces land in a hidden part file, checked against the card's size and sha256, and only then take a name.
A save never writes over a file: a file of the same content already under the name is the saved file, and one with other content keeps its name while the save takes `name (2).ext` and on.
The home reads its own copy from the file's id alone, never from the recorded path, and a copy on a computer that runs work through the file orders (`CardFileReads`, `src/core/files/cardFileReads.ts`; `docs/files.md`, "Files on a card").
The row reads "saved in Downloads as" the name it took, and the same focused button becomes Open.
A failed Save shows why in the words of the refusal without the window's transport wrapping (`readableRequest`, `src/preload/readableRequest.ts`).
The window's host records destinations on this computer and remembers them across restarts; Open passes only the card and file IDs (`inf:cards:open-saved-file`).
Open uses the system's opener on the recorded path, not the kept copy, so edits open too.
If the file is gone, Open forgets it and the row says to save again; if the system cannot open the file, the host asks it to select the file in its folder instead.
A download is marked with macOS quarantine or Windows Mark of the Web before the host records it; Linux has no equivalent mark.

A file whose own bytes say it is a PDF, a recording (MP4, MOV, M4V or WebM), a picture (PNG, JPEG, WebP or GIF) or a sound (MP3, M4A or WAV) also offers View before Save, on an open card, a past card and the task's Files tab.
The host records what the bytes say when it keeps the file (`kind`, `card-file-kind.md`), and a file kept before that offers View by its name, the bytes still deciding when it is pressed; a PDF past 256 MB keeps Save alone.
View opens the app's own file viewer over the whole window (the design skill's FileViewer): the name, the page or the time, zoom for a PDF, Save to Downloads, which is the row's own Save, and Close.
Its pages turn with the arrows, Page Up and Page Down, Home and End, and zoom with + and -; a recording or a sound plays only on Play or Space, never looping, and the arrows seek; Esc closes it and hands focus back to the row.
A file that will not draw says so and keeps Save.
The file draws in a frame of its own whose bytes come through `inf:cards:file`, as Save's do, so a window on another computer views as it saves (`docs/live-prototype-security.md`, "The file viewer's frame").

A card with one to four files draws a row for each; one with five or more folds (INF-4427): the first three in the crewmate's order, then one counting row reading how many more files there are and their total size, with Show all and Save all, so the folded strip is never taller than four rows.
Show all opens every row in a list that scrolls after six rows, and the counting row stays below it, counting every file, with Show fewer and Save all; the toggle keeps the focus.
In a card whose body would scroll with those rows whole, two or more files fold further, to the counting row alone (#627): it reads every file's count and total size, then the files' names in mono as one list in the app's language, cut with an ellipsis and whole on hover, with Show all and Save all; Show all opens every row as above and Show fewer folds back to the one row, and one file keeps its own row.
The card decides from what the middle's title, asked line and body content need against the room the middle would have with the rows whole and the card grown to its cap (`useBodyWouldScroll`, `CardFiles.tsx`); folded, that room leaves out what the whole rows took, so folding never gives back the room that would unfold it, and the layout cannot loop.
It decides again when the window, the body or its revision changes, and a list the captain opened stays open until they fold it.
The fold is display only: a crewmate may still hand any number of files, and a revision's new list folds again from its own count.
Save all asks the window's own process (`inf:cards:save-files`, a host channel) to save every file into one new folder in Downloads named for the task's title, or `title (2)` and on when a folder or file of that name is there, so it never writes into an existing folder (`saveAllIntoDownloads`, `src/core/files/downloadsSave.ts`).
Each file is read and checked as a single Save is; one that cannot be saved is named on the counting row with why, while the rest still land.
Saved rows then offer Open and name the folder, while the counting row offers Open folder.

A revision passes its files again, and its list replaces the card's; a revision with none draws none.
Files ride only the crewmate's own task's card, never a contribution to someone else's.
A saved-story merge card takes its files only from its story's `files`, never from emit_card's, and each of its rows also says whether the file is in the change, made from this version or made from an earlier one (`docs/forge.md`, "Files on a merge card").
The first mate's cards carry none, except a required step's card, which the host builds with the files of the card that declared the step (`docs/required-actions.md`, "The step's own card").
A past card draws the same rows from the card's latest version, matching what `inf:cards:file` serves, and bytes still move only on the click (INF-9315 part 1).
The task record's Files tab gathers every card's files, pictures, recordings and sound clips in one list, each once, with the same rows and a Save all across cards that saves into one folder named for the task (`docs/task-card-tabs.md`, "The Files tab").
A desktop older than major 16 whose hello does not list `card-files` gets the card without them (`legacyCardSnapshot`, `src/core/connection/cardCompatibility.ts`), and a computer that runs work sends a card's files to every home it takes work from.
The crewmate's instructions tell it to hand the captain files on its card only where its computer takes work on the home's own major, and the first mate's sends a file for the captain back to its card only while every computer that runs work does (`computersFor`, `everyComputerTakesCardFiles`, `src/core/orchestrator/taskPlacement.ts`).
On the iPhone and iPad (INF-7850 part 2) each file is a row with Open in place of Save, folding at five as the window's do, with no Save all; Open reads the file a piece at a time through the same `inf:cards:file` read and shows it in the system viewer, whose Share hands it on, keeping its copy only while the viewer shows it (`docs/ios.md`, "Files on a card").

## The picture check

For a crewmate card whose action merges, `lintCrewmateCard` reads only what the body declares, under the Before and After headings (`COMPLETION_PICTURES_REFUSAL`, `src/core/pi/cardLint.ts`): a `data-inf-no-picture` element with words in it passes; otherwise After holds at least one picture, and when any After picture is not inside a `data-inf-new` element Before holds at least one too.
It never counts above one, never matches pictures to views and never reads the change.
A demo counts by its poster, the one `<img>` in its figure, and only once the host verified the recording beside it ("What contains a body", "Demo recordings"), which happens before the check reads the card.
A task at the Quick rigor level (the stamped tier on the task record) is exempt.
Notes, the first mate's own cards and answer cards, previews included, are not checked for pictures.

On every crewmate card, at every rigor level, the check refuses a `data-inf-new` mark on an element that cannot draw the New tag (`untaggedNewMarkRefusal`): `img`, `svg`, `video`, `canvas`, `iframe`, `object`, `embed` and `input` generate no `::before` box in the card frame, so a picture marked itself would show no tag and read as a missing Before picture.
The refusal names the fix, the figure that holds it.

## Proof logs

A merge card's live validation table names each transcript a live validation run kept by one line: its words, a button, and its size beside it (the app's Live validation section, `resources/card-sections/live-validation/evidence.card.html`, drawn by `src/core/forge/recordSections.ts`).
The button carries `data-inf-log`, the log's address, `app-frame://logs/` and its kept name (`cardLogUrl`, `src/shared/cardPictures.ts`), and `data-inf-log-bytes`, its size; the log's text never rides the card (INF-3887: a card that pasted 37 transcripts was 1,383,135 characters long and could not open).
A press on the button, by pointer or key, asks the frame bridge to open the log (the `log` message, `src/shared/plugins/frameScript.ts`), and the window opens it only when the card's own body names that address (`logSources`).
The log reader opens over the whole window, the way a picture opens in the picture viewer (`LogReader`, `src/renderer/src/design/cards/LogReader.tsx`; the design skill's `components/cards/PictureViewer.prompt.md`, "A proof log"): the line's words and the size in its header, the log's text below in the mono face, Esc or its close button to leave.
The address is a name, not a place any frame loads: the frame scheme serves nothing there, and the window's policy lets nothing connect to it.
The reader asks the core for the log by its kept name, `<taskId>-<its sha256>.txt` (or `.log`, `.json`), which the core reads from that task's `cards` folder and answers as base64 (`inf:cards:log`, `src/core/dispatcher/cardMedia.ts`); a name of any other shape is refused.
A paired view's reader asks the home the same read (`docs/view.md`), and the phone asks it too and shows the text in a sheet of its own (`CardLogView`, `ios/Infinitary/InfinitaryApp/CardLogView.swift`).
Pictures and recordings in the table keep their disclosure and open in the picture viewer, as before.

## The size check

The window refuses a card frame whose markup is longer than `FRAME_TEMPLATE_MAX_BYTES` (524,288 characters, `src/shared/plugins/frameDocument.ts`), so the host measures every card against that limit before it is shown (`cardSizeRefusal`, `src/shared/cardSize.ts`).
The measure reads the same markup the window receives (`cardBodyMarkup`, `src/shared/cardBodyMarkup.ts`) with every change bar the card could carry, so a later revision that marks its new parts cannot pass the check and then fail to open.
A card past the limit is refused to its author with its size, the limit and its largest top-level parts by size, named by the host's mark (the live validation table, the architecture map) or by their first words and the heading above them.
`emit_card` measures an agent's own body after its 65,536-character check too: a body within 65,536 characters still passes the window's limit when it holds thousands of small parts, since the markup the window receives grows with each part.
A saved story's merge card is measured when the story is prepared and again when the card is built, since a story's card carries parts the host adds: the live validation table and the map part ("Saved change stories", `docs/forge.md`).
A card that still reaches the window over the limit, such as one whose strips the host adds after the check carry it past, opens with its words only (`cardBodyVehicle`, below).

## The reader check

While the `card-reader` decision use is on (Settings → Intelligence → Decisions, "Reader check on cards"; `docs/decision-models.md`, "The uses"), a crewmate's own card is read once it is up (`cardReader`, `src/core/decisions/cardReader.ts`; `CrewmateCards.readerChecked`).
The decision model reads the card's title and open text - scripts, styles and everything under `<details>` left out - and answers two closed readings: clear sentences and effect stated, each `passes`, `fails` or `unclear`.
Each reading that answered `fails` is named after the card's id in the emit_card answer, as facts: the author decides whether to revise the card once under the same id or leave it.
The card is never held and never refused for it: it goes up first, and a reading that is unclear, failed or timed out says nothing.
A refused card is never read, and a contribution to someone else's card or a merge card built from a saved story is not read.
It does not replace the replay gate, which stays the measure of card words (`docs/replay-harness.md`); it gives the author a reading in the same turn.

## The shape lint

Both boundaries - the crewmate's `emit_card` (Pi or Claude) and the first mate's - run the shape rules in `src/core/pi/cardLint.ts`, reading the body with htmlparser2.
It asks about SHAPE, never about safety: the frame is what contains a body (below), so nothing here is load-bearing for containment.
A rule refuses only what the host may hard-code (`docs/principles.md`, "Build the agent's reach, never its verdicts"): a typed fact it holds, consent for an effect, a physical limit, or a product fact the captain ruled.
How a card is worded, how long it runs, how it opens, where its evidence sits and what its buttons are called are its author's verdicts, which the card contract states as goals and no rule refuses (INF-484 move 5).
A refused card is never shown, and the refusal text names the fix:

- a typed fact: a body that arrived entity-escaped (`&lt;p&gt;` where `<p>` was meant, with no real element in it) is refused as exactly that, asking for raw tags - the Sep 15 Claude crewmates sent such bodies and were told about sentence counts four times running;
- a product fact (D-9): a card with actions is a decision: it gives 2 or 3 actions (`CARD_MECHANICS`) and has exactly one `default`.
  The count reads the card the captain gets, so a crewmate's merge card counts the host's merge and discard pair (never the host's Review carefully beside them, `docs/delivery-rigor.md`), and the host's signed-in site on a request card is added after the lint (`docs/task-browser.md`, "Signed-in sites"), because the crewmate never learns that a site is listed.
  The refusal names the rule, the actions it counted and the fix: one action needs the other choice beside it, or a note with no actions when nothing is asked; four or more keep the two or three that matter.
- consent: a decision, a preview included, asks a `required` radio, checkbox or select question unpicked (contract 4.56): one that arrives `checked` or `selected` is refused, with the question's name and the fix - leave it unpicked and mark the recommendation `data-inf-recommended` ("Questions in the body" below);
- consent: a decision, a preview included, marks an option on every radio or select question the captain may skip (INF-4425): one that is not `required`, arrives unanswered and marks no option `data-inf-recommended` is refused, with the question's name and both fixes - mark the option a skip should send, or add `required` ("Questions in the body" below);
- consent: a decision, a preview included, ends every radio group, select and group of two or more checkboxes with a Something else row (FI3-1002): one without the row and without `data-inf-options-only` is refused, with the question's name and the row to add ("Something else" below);
- consent: an action whose id or label reads like a merge or a landing carries a `settle` effect - a "Merge the pull request" button with no effect would run nothing when clicked, which is exactly the Sep 4-5 dogfood failure - and no action from an agent carries the host's own effect;
- consent, at the crewmate boundary only: a declared merge card has **Why**, **What changed**, **Before**, **After** headings in order; `COMPLETION_CARD_HEADINGS` in `src/shared/cardHeadings.ts` is their shared home, and `bodyHeadings` reads the markup, not mentions in prose; each heading may instead be the catalog's words for it in the language the app speaks (`cardHeadingWhy` and its three siblings, read by `languageCompletionHeadings` in `src/core/prompts/captainLanguage.ts`), and the Before and After picture rule reads those sections too, while a saved story keeps the host's English outline; the refusal names the first missing or misplaced heading and its repair; completion notes follow the standing instruction alone because the host cannot distinguish them from other notes;
- a product fact (INF-680): a decision, a preview included, that names a control or stages a setting `anything_else` is refused, because that is the answer the words in the app's own field ride with a click ("The card's one field" below);
- a product fact: measurable figure text that would draw under 11px in the usual 750px column is refused, and the refusal names the repair: a full-width drawing of at most 750 units, or larger type, and a pixel width for a smaller drawing.
  It does not measure the narrow card, and it does not refuse a small drawing stretched to 100 percent.

The five headings are not asked of a merge card's open body.
They remain required in the report, which `scoreRigor` reads through `reportEvidenceHeadings`, and in legacy PR bodies or those on hosts without saved stories.
A saved-story completion names its published revision in `emit_card presentation`, supplies its title field, and omits body, body_file, risk and required_actions.
After a push the card names the same revision, and the host republishes a pull request's published story at the pushed version; a new revision is prepared only when the story's words change, or after a later local-only or plain-branch commit (`docs/forge.md`, "Saved change stories").
A task has one open merge card for its own change: `show_merge_card` revises that card whatever id it is given, and says so in its answer.
Until the card shows the current version the app keeps its Merge off and says why on the card (`docs/delivery-rigor.md`, "A card behind its change").
The saved story's title wins over the title field, and its risk and required actions supply the host's controls.
A breaking marker in a title, such as the built-in naming runbook's `!:`, is metadata, not excited copy; the saved title keeps it.
Version-2 saved stories use Why, What changed, Before and after, and Checked, with commands and unfinished work folded (`docs/forge.md`, "Saved change stories").
A story's free-form part, the crewmate's own picture-first account of what changed, takes the place of the What changed bullets on the merge card (`docs/forge.md`, "A free-form part").
Both surfaces use the same title, chosen by the author under the destination project’s instructions; code versions stay in typed data, never rendered prose, by author instruction rather than a refusal check.
Each view's caption sits above its own table on the card: Before and After head a changed view's columns, a new view's table is headed New, and empty sections disappear.
Version-1 stories keep their existing drawing; the report, legacy descriptions and free-form completion outline stay unchanged.
The host renders its body from the same version as the PR and keeps the risk chart, requirements and merge controls under their existing owners.
The card's table holds recordings too, as their posters; in the pull request picture-only pairs sit side by side and any pair containing a recording stacks to fit GitHub's and GitLab's native players.

The lint asks for shape, never for the absence of words: there is no progress-phrase ban list, and the merge-claim rule is a consistency check on an action, not a ban on what a body may say.
The first mate's boundary adds typed facts - a note's own answer (`task_id` only on a review relay, `related` tasks that resolve, INF-2714), the closed-task choice refusal (a card with actions cannot name a closed task, whose click would refuse every choice; the refusal names the ways out, each keeping the closed task as the `basis` of the work that follows: a follow-up from `create_task`, or no `task_id`) and the settle-needs-task rule - and two ceilings, marked as such in the code because each compensates for a first mate that did not follow its instruction: the carded-task refusal below, and the merge-card refusal while a task's own crewmate still owes its merge card.
There is no CI gate and no PR-link rule at either boundary since v2.0: the crewmate's merge card is the one merge decision and the first mate never authors one for a crewmate's task (ruling D3), and a settle card's facts are the host's line above.

The task's final report needs no tool: its record shows a sandboxed body with plain reports safely wrapped and links preserved.

## A refused merge card

A crewmate's merge card - any card it emits that declares a settle effect - can be refused on its way up: its checks have not passed (`CrewmateCards.pendingCiGate`), the shape lint above, or the card tool's own checks on its size, id, pictures and risk.
A revision of the merge card already on the stack is the one exception to the checks: it goes up while they run, and its merge waits for them (`docs/delivery-rigor.md`, "A kept merge approval").
The crewmate reads the refusal as the tool's error text, and the card never reaches the stage.
FI3-401 is why that is not enough: on PR #549 the gate refused a card a second after the crewmate asked, the crewmate still reported "Merge card emitted", and the first mate relayed the card and later explained its absence with a mechanism that does not exist.

So the host keeps the refusal as a fact.
The card tool hands every refusal of such a card to `CrewmateToolDelegate.onCardRefused`, whichever step made it, and the supervisor records it on the task (`TaskService.delivery.recordCardRefusal`): `delivery.cardRefusal` holds the card's title, when, a typed `reason` (`checks`, `ci-cap`, `review`, `shape` or `other`) and `why`, the host's own words, and the timeline gets a host note.
It stands until a merge card goes up, which clears it.
While it stands, the crewmate's report wake names it after the report - the card, when, why, that it did not reach the captain, and that none of the crewmate's cards is on the screen when none is - and `crew_status` carries it as `cardRefused`.
Nothing reads the report's words; the fact sits beside them.
A task on the personal workspace or an answer task has no merge card, and its settle refusal already says so, so it records nothing.
A merge card a work computer sent to the home whose answer never came is not a refusal either: the home may already show it, so the card tool records nothing, and the crewmate reads that it may already be up and what to check (INF-370 R1; `docs/helper.md`, "Lost contact").
A card whose request never went out is still recorded as refused.

## A decision its author withdrew

Every action closes its card, so a decision its author withdraws with `close_card` holds no action the captain chose.
A reply in its thread is not on that record, so the host says only that no action was chosen.
INF-2828 is why the host says so: a crewmate wrote the captain's approval of its vault consent card itself, reported it, withdrew the card, and the first mate started the session that reads the vault on that report.
`close_card` on a decision answers its author with the record's ending (`WITHDRAWN_UNCHOSEN`): the captain chose none of its actions, and its record ends as the withdrawal.
A crewmate's withdrawals of its decisions are kept for the turn (`TaskRuntime.withdrawnThisTurn`), and the report wake that ends the turn names each one after the report, saying the captain chose none of its actions.
A by-key `tasks` read names who ended each card in `decisions` (`by`), so a later reader tells the captain's choice from its author's withdrawal.
Nothing reads the report's words; the fact sits beside them, and the host refuses no withdrawal, since a question the captain answered elsewhere is still withdrawn this way.

## Revising a card

`emit_card` accepts an optional `id`: kebab-case, namespaced by the emitter (for example `fm-feed-scroll`).
The rule for reusing it is the captain's: when new information or a decision augments or highly overlaps an open card, revise that card by passing its id; when it is a distinct finding or decision, a new card is right.
There is no one-card-per-topic cap - several open decisions on one task are legitimate.

- If a card with that id is still open, title, body, and actions are replaced in place.
  The stack does not grow and the card keeps its position.
  The version it replaced is kept in `card_revisions` (`CardStore.history`), so a revision is one card with history.
  The host marks what is new since the captain last saw the card ("What changed since you looked" below); the author never does.
- If none is open, a new card is created as usual.
  A decision that asks again a question the captain already answered or closed with the app's Decline on a closed card, under the same control name with the same options, is refused unless `asks_again` names that card and why (`docs/card-threads.md`, "A question already answered").
  An author's own declining choice and any put-off still let the question return.
- App-raised singletons (`card-fm-auth`, flagship quota cards) are only overwritten when the id matches that singleton.

Every emitter sees what is on screen: the first mate's context lists every open card, and a crewmate's report wake names its cards.
On a task whose crewmate already has a card open, the first mate's new `emit_card` is refused with "write on that card instead of a second one beside it": it reads that card with `tasks card` and writes on it under its id, never beside it (`docs/card-threads.md`, "Shared cards").
The refusal reads every task the card names, its `task_id` and each task in its `related` list, so a first mate note or decision that only names that task is turned away the same way.
A card declared `answering` in a turn that read a message the captain typed in the main message box is let through, beside the crewmate's card: the captain asked the first mate, and an answer written only in the crewmate's thread went unseen.
In such a turn the refusal says to send the card again with `answering` true when it answers that message; a message typed under a card is still answered in that card's thread.

When the captain says a card repeats an earlier one, the first mate's `flag_duplicate` stamps `duplicate_of`, `duplicate_note`, and `duplicate_at` on the card, closes it, and writes one feed line.
It has no user surface; the label feeds the duplicate metric.

## HTML bodies

Every ready card body renders as HTML inside `<iframe sandbox="allow-scripts">` (never `allow-same-origin`).
It renders VERBATIM: there is no sanitizer, no tag allowlist and no CSS allowlist (captain decision, 2026-09-15).
Card chrome - the derived chip, title, close, pager, and footer actions - remains host-owned React.
Streaming task results stay plain text until complete so incremental updates do not replace the frame document.
The hooks a body writes are Infinitary's (`data-inf-*`, the `inf-*` classes, `inf.action` and `inf.stage`); a body written before the rename with Firstmate 3000's `data-fm-*`, `fm-*` and `fm.*` renders and answers the same (`docs/ui-plugins.md`, the bridge's hooks).

For finished code-work merge cards the title carries the answer and the body opens at Why under the outline above; other cards lead with a brief answer.
Explain visually wherever a picture carries a point better than prose.
Each part of an explanation gets its own figure, never one crowded drawing, and a figure carries its own names and numbers, the deciding one at display size.
The open body is the answer, the figures, one sentence beside each, and any questions.
The rest - reasons, steps, caveats, a plan's spec for its builder, evidence, paths - folds in a `<details>` whose `<summary>` names what is inside, so long text is supporting material a reader opens, never the card's first read.
The served words are `CARD_AUTHORING`'s and the answer brief's (`answerShape`, `src/core/orchestrator/intentBrief.ts`); the replay report counts the open words per card (`docs/replay-harness.md`) and nothing refuses a card for its length.

Figures are free-form: no shape is prescribed, and all of SVG renders.
Give an SVG a `viewBox` and `width="100%"` at 750 units, or a pixel width when it is smaller; use theme tokens so it follows light and dark.
Reserve `--accent` for the single most-current or lit element within each figure - one accent per figure, not one per card - use non-accent tokens for everything else that figure draws, and use `--ok`, `--warn`, or `--danger` only for real state.
A visual needs no caption when its meaning is already clear.
Supporting prose can use semantic paragraphs, short headings (`h1`-`h6`), lists, tables, and code.

### What contains a body

The frame does, and only the frame (`docs/live-prototype-security.md` is the security review):

- **No network.**
  The frame CSP is `default-src 'none'`.
  No external image, font, stylesheet, media, frame, worker, `fetch`, websocket or beacon resolves, whatever the markup says.
  A project's own font reaches a preview only by reference (Fonts by reference, below), and a script's data file only through the bridge (Data by reference, below).
  An `<img src="https://...">` simply never loads.
- **No identity, no parent.**
  The frame has an opaque origin: no storage, no cookies, and the app window and its bridge are unreachable.
- **Only hash-pinned scripts run.**
  A body's own inline `<script>` runs on the mount path (next section), because the host hashes it where the author put it.
  A `<script src>` never loads, a script injected at run time never executes, and `on*` handler attributes never fire - they are not pinned.
- **Pictures by reference.**
  `img-src` admits `data:` and the host's own frame scheme, and nothing else (card pictures, phase 2).
  A picture is markup: `<img src="<path>" alt="<what it proves>">`, where the path is relative to the working copy or absolute inside the task's evidence folder (`userData/crewmates/<taskId>/evidence/`, named in the crewmate's instructions: evidence lives there so it is never committed) wherever it belongs in the body.
  At the `emit_card` boundary the host (`verifyCardImages`, `src/core/pi/cardImages.ts`) walks the body with htmlparser2 and, for every `<img>` whose `src` is a path, refuses an absolute path outside the evidence folder, a working-copy escape (symlinks included), a file that is not a structurally valid PNG, JPEG or WebP, one over 8 MB, missing alt text, or pictures totalling more than 64 MB on one card - there is no count cap.
  It copies each verified file to `userData/crewmates/<taskId>/cards/<taskId>-<32 hex>.<ext>` and rewrites only that tag's `src` (to `app-frame://images/<that name>`), `width` and `height` (from the file's own header); every other byte of the body stays verbatim, and one failure refuses the card.
  The host's own startup note names its hero pictures through the same checks (`keepPictureFile`), kept by content under the reserved owner `release-notes` (`docs/release-notes.md` "Its pictures").
  The frame scheme's `images` host serves exactly those names (`src/main/frames/frameProtocol.ts`), so no picture's bytes ride the body, SQLite or the `inf:cards` push, and the card row records each picture's id, alt, size and group (`cards.pictures`).
  A `data:` picture and any other URL are left as written; the frame loads the first and nothing else.
  A scheme is two characters or more, so a Windows path such as `C:\...\evidence\shot.png` is a path the rules above judge, never a URL left as written, which the frame would show blank with no refusal (INF-9011).
  The first mate has no working copy, so a path in one of its cards is refused.
- **Groups.**
  Several `<img>` inside `<figure class="inf-pictures">` are one group, laid out by the frame stylesheet alone (`FRAME_BASE_STYLE`): the first leads under the plain `img` rule (never past the body's width; over 360 px tall, shrunk to fit 360 px and letterboxed on `--bg-1`, whole), the rest are 88 x 60 thumbnails cropped to their top, five shown and a mono `+N` tile counting the rest, and the author's `<figcaption>` is the group's caption.
  A lone picture is a group of its own; a card holds as many groups as the answer needs.
  Because it is only the stylesheet, a body's own `data:` pictures in the same figure look identical.
- **The viewer.**
  A click on any picture in any body opens it large in the picture viewer, host chrome over the whole window (card pictures, phase 3; the design skill's `components/cards/PictureViewer.prompt.md`).
  The bridge posts one `image` message with the clicked index and every picture of the body a press opens, in reading order (INF-7148) - never one inside a control, a demo's poster or the other theme's copy a `data-inf-theme` mark hides, and past `FRAME_MAX_PICTURES` the window around the pressed one - each with src, alt, natural size and `where`, the words of the header cell above its table column, else of the nearest heading before it, at most 60 characters (`FRAME_PICTURE_WHERE_MAX`).
  The viewer pages that set, so a merge card's Before and After, each alone in its cell, are neighbours; it counts `2 / 4 · After`, captions each picture with its alt, and fits it to the window with a click (or `Z`, `Enter`, `Space`) to 1:1 and a drag or the wheel to move, keeping 1:1 and its place when the next picture is the same size.
  A click on a group's `+N` tile opens the set at the first picture the strip does not show.
  A diagram opens in the same viewer (INF-3107): a click, or `Enter` or `Space` after Tab reaches it, on the outermost inline drawing in a figure, or on one drawn the width of what holds it, posts the same message with one picture - the drawing as it stands, each element's look read off the card and written on it, with the card's faces for the families it uses, at its own size, as an SVG picture with no script or handler.
  The viewer fits it to the window, larger than its own size where there is room, and toggles its own size; a small mark beside words, a drawing in a control or a caption, and a playable preview's drawings open nothing from a press.
  A drag selecting words in a diagram keeps exactly those words selected and opens nothing, even when the mouse ends on the box past the last letter: the bridge keeps the range the drag made over words and puts it back at a release on a shape, where Chromium may have cleared it or moved it to other words in the box.
  A double- or triple-click on a diagram's words selects them and opens nothing, so a mouse click on its words (`text` or a `foreignObject` text box) opens it only after `DIAGRAM_WORDS_WAIT_MS`, half a second, the Mac's double-click time, which a frame cannot read; a press, the frame losing focus or words selected in that time cancel it.
  A click on the rest of the diagram, a keyboard press and a finger's tap open it at once, and every one of them opens it even right after words were selected in it or elsewhere (`frameScript.ts`).
  A body's own script may ask for one of its drawings with `inf.picture(svg)`, which posts the same message marked `asked`; a playable preview's drawing opens then, as the map part's Full screen does where the app opens no part full screen.
  A picture inside a link, a button, a `summary`, a `label` or a `data-inf-action` element is that control's, and a body script that handles the click first (`preventDefault`) keeps it.
  The host shows only its own `images` copies, `data:` raster pictures and the bridge's own diagrams (`isDrawingSource`); any other source opens nothing.
- **A part full screen.**
  An element of the body marked `data-inf-expand`, such as the map part's own box, may ask to open full screen with `inf.expand(element, state)`, its state any JSON of at most 4,096 bytes (`FRAME_EXPAND_STATE_MAX`); the bridge posts one `expand` message with the element's place among the body's `[data-inf-expand]` elements and the state.
  It returns false, posting nothing, when the host offers no full screen there (the `keys` message's `expand`), so the part does what it did before; the map part then opens its still picture with `inf.picture`.
  On a card the captain is in, the card layer opens the same body again, live, on the picture viewer's surface over the whole window (`ExpandedPart`), in a frame of its own with the card's policy, sandbox and no actions, stamped before the body with `<i hidden data-inf-expanded>` holding the part's place and state, which `inf.expanded(element)` returns to that part as its script starts, and null anywhere else.
  When the part reads its state back, the bridge fixes it to the window edge to edge and keeps the rest of the body out of sight and out of the Tab order.
  On a touch screen the part takes every finger, and the bridge hands two fingers to it as a trackpad pinch arrives: Ctrl-scroll at their middle, and their moving together as a plain scroll.
  The part calls `inf.expand` again as it moves; the host keeps the last state.
  Close, Escape on the surface, or an Escape the copy did not use closes it; the host sends the card's frame `expanded` with that state, which the bridge hands the part as an `inf-expanded` event, and focus returns to the frame, where the part's Full screen button takes it.
  A card off the stage, a record and a phone that offers none answer false.
- **Demo recordings.**
  A crewmate may attach a demo to any card - an answer, plan, decision or note, not only a merge card - when behavior over time makes the answer clearer; use a still figure when motion adds nothing.
  A demo shows behavior a still cannot - a drag, a keyboard journey, motion, progress, recovery from an error: `<figure data-inf-demo="<path to the recording>">` holding exactly one `<img>`, its poster (a frame of the recording, the same shape), and a `<figcaption>` naming the action and its result.
  Its paths follow the picture rules - relative to the working copy, or absolute inside the task's evidence folder - and are never a URL.
  The recording is an H.264 MP4 in one video track, 8-bit 4:2:0 (High, Main or Baseline profile), at most 30 seconds, 16 MB, 1920 x 1080 (either way round) and 30 frames a second; the working target is 5 to 15 seconds at about 1280 x 720 and 24 frames a second, and `+faststart` lets it start before it has loaded.
  A demo is silent unless it is about something that needs to be heard, such as a new alert sound or a voice-over (INF-4543's ruling): then its MP4 keeps one AAC sound track beside its pictures; every other demo is encoded without sound (`-an`).
  Whether a demo needs its sound is the crewmate's call, served in its card rules; the host reads only whether the file holds one.
  When no MP4 can be made, the recording may instead be a GIF that plays once, the shorter and smaller fallback: at most 10 seconds, 8 MB, 1280 x 720 (either way round) and 10 frames a second, with no loop instruction (FFmpeg's `-loop -1` writes none).
  At the `emit_card` boundary `verifyCardImages` verifies the recording and its poster as one attachment: the poster as any picture, the recording's own boxes (`readDemoVideo`, `src/core/videoFormat.ts`: an `ftyp` first, every box in bounds, not fragmented, one H.264 video track within the limits and at most one AAC sound track beside it, every sample inside its media data), the poster's shape against the recording's, and then the host's probe (`src/main/mediaProbe.ts`): a hidden window of its own, sandboxed, with no preload and an in-memory session that answers only that one recording and refuses every network request and permission, must decode an opaque picture at the recording's start, middle and end within five seconds, at the size and length the boxes state.
  The player can say it holds a picture a moment before its decoder has handed it over to be drawn, so while the player still says so, the probe draws again until the picture comes, within the same five seconds; a player that reports an error, or no picture, is refused at once.
  A GIF goes through no probe: `readDemoGif` (`src/core/gifFormat.ts`) walks it from its header to its trailer, decodes every frame's picture data to the frame's last pixel, times each frame as Chromium shows it (a delay of 10 ms or less is shown for 100 ms), and refuses a loop instruction (a `NETSCAPE2.0` or `ANIMEXTS1.0` block), a still of one frame, and anything past its limits.
  A GIF named by a plain `<img>` is refused as a picture, with the demo figure as the fix: it moves, so it is never a picture.
  A failure at any step refuses the whole card with what to fix, and nothing is copied.
  Recordings and pictures share the card's 64 MB.
  The host copies the recording to `userData/crewmates/<taskId>/cards/<taskId>-<32 hex>.mp4` (or `.gif`) and rewrites only the figure's `data-inf-demo` (to `app-frame://media/<that name>`) and `data-inf-demo-duration` (its length in milliseconds, from the file), and writes `data-inf-demo-sound="true"` when the MP4 keeps a sound track (an author's own mark on a silent one becomes `false`); the poster's own record on the card carries the recording's id, kind (`mp4` or `gif`), size, length, byte size and SHA-256 (`CardPicture.demo`).
  The frame scheme's `media` host answers those names a byte range at a time (206, or 416 past the end; `src/main/frames/mediaResponse.ts`); a card's own frame still loads no media.
  In the body the bridge draws a Play button with the length under the poster (`Play · 12 s`, and `Play · 12 s · sound` for a demo that keeps its sound); the button opens the picture viewer playing the recording one pass, and the poster opens it resting on the poster.
  An MP4 plays in the viewer's `<video>` with Play, Pause, Replay and a seek slider, with its sound when it keeps one; a demo with sound starting to play stops any card's sound clip, so one sound plays at a time.
  A GIF is drawn only once Play is pressed, as an `<img>` of the served copy laid over its poster, at a fresh address each press so it starts from its first frame; its control reads Play, Stop and Replay, Stop takes the animation away, and once its verified length has played the poster returns with Replay.
  The viewer plays only a recording the card's body names, starts it at once only on the captain's own press (the window's user activation, which a body's script cannot give), pauses an MP4 and stops a GIF when the window is hidden and never loops either; its keys are its controls' own (the design skill's `PictureViewer.prompt.md`, "A demo").
  The first mate has no working copy, so a demo in one of its cards is refused like a picture; an `app-frame://media/` address copied from another card is refused too, since a demo names a file, never a URL.
- **Sound clips.**
  A crewmate may attach sound to any card when what it shows needs to be heard, such as narration a local voice tool made: `<figure data-inf-sound="<path to the clip>">` holding a `<figcaption>` that says what the clip is, and nothing that plays.
  Its path follows the picture rules - relative to the working copy, or absolute inside the task's evidence folder - and is never a URL.
  A clip is an M4A (AAC sound alone, one track, no pictures), an MP3 (MPEG Layer III frames, ID3 tags allowed) or a WAV (PCM), at most 16 MB, with no limit on its length; clips, pictures, recordings and fonts share the card's 64 MB, and a clip several figures name counts once.
  At the `emit_card` boundary `verifyCardImages` reads the clip from its own bytes, never its name (`readSoundClip`, `src/core/soundFormat.ts`: an M4A's boxes in bounds, not fragmented, one AAC sound track and no video track, every sample inside its media data; a WAV's RIFF size, PCM format and one data chunk; an MP3's frames from its tags to its end), and then plays it in the host's probe (`src/main/mediaProbe.ts`) in a muted page of its own, which must read its length and seek to its start, middle and end with sound ready at each within five seconds, at the length its bytes state.
  A sound figure on or inside a demo or another sound figure, and a clip copied from another card's `app-frame://media/` address are refused; a failure refuses the whole card with what to fix, and nothing is copied.
  The host copies the clip to `userData/crewmates/<taskId>/cards/<taskId>-<32 hex>.m4a` (or `.mp3`, `.wav`) and rewrites only the figure's `data-inf-sound` (to `app-frame://media/<that name>`) and `data-inf-sound-duration` (its length in milliseconds, from the file); the card's record carries no field for it.
  On a surface that plays sound - the Mac window's shown card, and on the phone a card that can still be answered (`docs/ios.md`, "Cards on the phone") - the bridge draws a Listen button with the clip's length at the start of the figure (`Listen · 2:10`; `src/shared/plugins/frameSoundScript.ts`); a surface that plays none draws no button and shows the caption alone.
  A press plays the clip in the card's sound strip, host chrome under the body (`CardSound`, `src/renderer/src/cards/CardSound.tsx`; the design skill's `ResponseCard.prompt.md`, "A sound strip"): the caption, Play or Pause, a seek slider and the time, at normal speed.
  The window plays only a clip the card's body names, starts it only on the captain's own press, and plays one sound at a time, so a new press replaces the one before.
  The clip keeps playing while the window is hidden, and stops on Pause, at its end, or when its card leaves the front; `cards.sound` presses the strip's Play or Pause from the keyboard (`docs/keyboard.md`).
  A computer that runs work sends the clip home before the card, and only to a home that keeps clips (`card-sound-clips`, `src/shared/contract-changes/`).
- **Fonts by reference.**
  A preview draws a project's screens in that project's own typeface: an `@font-face` rule in its `<style>` sheet names a font file in its `src` `url()` - a path relative to the working copy, or an absolute path inside the task's evidence folder, where a crewmate saves a font its project links from an address.
  `font-src` admits only the host's own frame scheme, so a font named any other way loads nothing.
  On the srcdoc vehicle it admits only that scheme's `fonts` host, which serves the design system's typefaces (`SRCDOC_FRAME_CSP`, `src/shared/plugins/containment.ts`), so a kept font loads only on the mount vehicle, however a body names it.
  At the `emit_card` boundary `verifyCardImages` reads every `<style>` sheet (`fontFaceUrls`, `src/core/pi/fontFaces.ts`: each `url()` inside an `@font-face` block, comments and strings skipped) and, for each one that names a path, refuses a path outside its homes (symlinks included), a missing file or one that is not a regular file, one over 8 MB, one that is not a WOFF2, WOFF, TrueType or OpenType font by its own signature, a font collection, a WOFF2 or WOFF whose header does not state the file's own size, a table directory or table outside the file (`readFont`, `src/core/fontFormat.ts`), and fonts that with the card's pictures and recordings total more than 64 MB.
  Each real file is read, counted and loaded once, however many rules name it and however its path is spelled.
  It then loads all of the card's fonts together in the host's probe (`src/main/mediaProbe.ts`): one hidden window of the kind demo recordings play in, whose policy admits only those files as fonts, must load each as a web font within five seconds on a clock of its own, through the same sanitizer a card's frame uses (`src/main/typefaceProbePage.ts`).
  A font that does not load or stalls refuses the card by its own name, with the sanitizer's own words when it gave any (`TYPEFACE_UNREAD_WORDS`); a window that answers for none of them within seven seconds refuses the card for all of its fonts.
  One failure refuses the whole card with what to fix, and nothing is copied.
  The host copies each font once to `userData/crewmates/<taskId>/cards/<taskId>-<32 hex>.<woff2|woff|ttf|otf>`, the hex the first 32 of its bytes' own SHA-256 and the kind the one those bytes state, so the same font keeps one name in every version of a card and a revision that leaves it alone does not read as a changed preview; it rewrites only that `url()` token (to `url("app-frame://typefaces/<that name>")`); every other byte of the sheet stays as written, the rule's `format()` hint included.
  Each copy is written whole, through a temporary file renamed over its name, and a copy already holding exactly those bytes is left alone (`keepContentFile`), here and on a home a computer that runs work sends it to.
  The frame scheme's `typefaces` host serves exactly those names to GET alone, typed `font/woff2`, `font/woff`, `font/ttf` or `font/otf`, with `access-control-allow-origin: *` (a frame's origin is opaque and a font load is a CORS fetch) and `nosniff`.
  A body that names a kept font rides the mount vehicle, as a scripted body does, so the font engine reads the file in a renderer process of its own (`cardBodyMounts`, `src/renderer/src/cards/prototypeSrcdoc.ts`).
  A font named by a URL - `data:`, `https:` or another card's `app-frame://typefaces/` address - is left as written; the frame loads only the last, which reaches a font the captain already has.
  The copies never ride the body, SQLite, the `inf:cards` push or the human-supervision export, which copies pictures only; they stay beside the task's pictures until the Settings purge.
  Only a preview carries one, since an `@font-face` needs a `<style>` sheet and a sheet makes a body a preview.
  The first mate has no working copy, so a path in one of its cards is refused.
  A crewmate on a computer that runs work has its fonts checked and loaded there, and each kept copy goes home before the card (`inf:work:typeface`, `docs/helper.md`), to a home on protocol 8.9 or later; a paired view asks the home for one by name (`inf:cards:typeface`, `docs/view.md`).
  A system typeface a project names but does not ship (Apple's rounded face, say) is not a file, so a preview cannot load it.
- **Data by reference.**
  A body's script reads data too large to carry in the body from a file, as the architecture map part reads its maps: `<script type="application/json" src="<path>"></script>` names a JSON file, a path relative to the working copy or absolute inside the task's evidence folder, as a picture is named.
  A JSON block is never run or fetched, so the frame loads nothing by it; the script asks the bridge for the file's text with `inf.data(src)`, passing the block's own `src`.
  At the `emit_card` boundary `verifyCardImages` refuses a path outside its homes (symlinks included), a missing file or one that is not a regular file, one over 8 MB (`MAX_DATA_FILE_BYTES`), one that is not UTF-8 text or not JSON, and data files that with the card's pictures, recordings and fonts total more than 64 MB; one failure refuses the whole card and nothing is copied.
  The host keeps each file once, as fonts are kept, at `userData/crewmates/<taskId>/cards/<taskId>-<32 hex>.json` named by its own bytes (`keepContentFile`), and rewrites only that tag's `src` (to `app-frame://data/<that name>`).
  No host of the frame scheme serves that address: the window answers the bridge's `data` request only for a name the card's own body carries (`FrameMountSpec.data`), reading the home's copy by its name (`inf:cards:data`), and refuses anything else with `capability_not_granted`, or a file the home cannot hand over with `data_failed`.
  A JSON block named by a URL, such as another card's `app-frame://data/` address, is left as written, and the bridge answers it as a name the body carries, as with pictures.
  The copies never ride the body, SQLite or the `inf:cards` push; they stay beside the task's pictures until the Settings purge.
  The first mate has no working copy, so a path in one of its cards is refused.
  A crewmate on a computer that runs work has each file checked there and sent home before the card as a card's media (`inf:work:media`).
  A paired view and the phone read the home's copy by name (`inf:cards:data`, `docs/view.md`, `docs/ios.md`); a view or phone too old to know the verb draws the card with its script unable to read the file.
- **Parts by reference.**
  Code that many cards repeat, such as the architecture map part's, is the app's own: a body names it with an empty `<script data-inf-part="map"></script>`, written exactly so, instead of carrying the code.
  Every reader - the window, a view of another computer and the phone - puts its own build's style and script for that part in its place when it builds the body's markup (`withAppParts`, `src/shared/appParts.ts`), before the body's scripts are hashed, so the part runs as if the body carried it and its code never counts toward the body's size.
  The parts are generated from their readable sources in `src/core/runbooks/parts/` by `node scripts/generate-runbook-parts.ts`, which also writes the part a runbook's skill has a crewmate copy, its last line the reference.
  At the `emit_card` boundary the card checks refuse a reference written in another form or naming a part the app does not ship (`appPartProblem`).
  A computer that runs work sends a card naming a part home as written, as every home it takes work from knows parts.
  A view or phone too old to know parts draws the part's markup with none of its code.
- **The app's own stage.**
  One part, `stage`, is the app's own and only the app's own cards name it (`APP_ONLY_PARTS`): the card checks refuse it in any other card, and it is never offered to a runbook.
  It draws the center's real first mate and crewmates, smaller, with the center's own painters (`src/renderer/src/character/firstmatePainter.ts`, `drawCrewmate`, `CrewOrbit`), so the welcome and the first crewmate's note show the same character as the window (`docs/first-launch.md`).
  `node scripts/generate-runbook-parts.ts` bundles it from `src/renderer/src/character/stage/` into the same generated parts file, so every reader fills it as any part.
  The part draws into each element marked `data-inf-stage` - `firstmate`, `crewmate` or `sendoff`, the first mate sending a crewmate off into its orbit - and hides each element marked `data-inf-stage-still`, the still drawing a reader without the part shows instead; its canvases are hidden from screen readers and from Tab.
  Its motion is calm: the first mate drifts and blinks and the crew orbit and spin, with no greeting, fidget or turn toward the pointer.
  It follows the theme through `inf.onTheme`, draws only what is on screen, and under reduced motion draws one settled frame.
  Its reference sits inside a `<figure>`, so a card that names it stays prose (Scripting, above).
  A drawing opened as a picture shows its stills, since the live drawing beside it does not travel with the copy (`framePictureScript.ts`).
- **The host's own actions stay the host's.**
  A `data-inf-action` button or an `inf.action(id)` call raises one of the card's declared actions - EXCEPT any action carrying an effect (`settle`, `open`, or the app's own `host` op).
  Those are run by the host from the footer button the captain clicks, are never declared to the frame, and are checked again against the current card when dispatched; a body that raises one is refused.

### The tradeoff chart

The tradeoff chart is one block any card's question may carry (INF-5510's plan, piece 2; INF-6293): plan cards, other decision cards, review finding cards and the first mate's own cards alike.
One text in the shared card rules (`CARD_AUTHORING`, `src/core/prompts/cardContract.ts`) tells every author when it fits and how to write it, so no kind of card keeps a copy of its own.
A question carries it when its options differ under two or more qualities of the whole product.
It carries none when the choice is a look, wording or layout, whose drawing or preview is the comparison; when its options differ inside one quality; or for a yes or no, a consent or a plan card's careful-review list.
A review finding's question always carries it (Review finding attribution, below), as does a question about a pull request comment.
The author writes a plain table marked `data-inf-tradeoff` inside the question's fieldset, after its options.
A table written after the question's fieldset instead, outside every fieldset, weighs the nearest fieldset that ends before it, and the whole body only when none does, so a later question offering the same value as an earlier one, such as `as-built`, still draws its chart in its own place (INF-9666).
Its first row is an empty cell, then one cell per heading where the options differ, two or more; a heading names a quality of the whole product the person wants more of, in one or two words that would fit an unrelated change, written as the author chose it.
The rules ask for the fewest headings that show the difference and give user experience, security, privacy, reliability, control, save cost, maintainability and ship fast as examples, never a closed set: the author chooses whatever headings the choice turns on.
With a table, each option's label is a dozen words at most, with one line naming the headings on which the options are level and one naming the pick and what it gives up; the reasons sit in the table, folded under the chart.
Each later row is one option, a `<tr data-inf-option="<value>">` naming the value of the question's own radio or checkbox it stands for, its option's words in a few words in the first cell, then one cell per heading with `data-inf-level` of `high`, `medium` or `low` and a few words for this change.
Each row names a different option, and none names the write-in, so each mark on the chart stands for one option the question offers (INF-9058).
High is always better: high is the most of what the heading names, so a heading is named positively for what the person wants more of: save cost, never cost; easy to undo, never hard to undo; ship fast, never work now.

Every reader - the window, a view of another computer and the phone - draws the table when it builds the body's markup (`withTradeoffCharts`, `src/shared/tradeoffChart.ts`, from `cardBodyMarkup`), so a revision's refresh keeps the drawing and the core measures the drawn size.
Two headings draw one plane, the first heading up and the second across, with each option a mark in the cell its two levels name; three or more draw a small radar on each option, its outer ring high.
Each option shows once, on the chart: when every row's option has a label, the chart stands where the first option's row stood (the label itself, or the element around it such as a `div.inf-row`, so a flex row never narrows the chart), each mark in its label's own words, and the labels and their controls leave view (`data-inf-tradeoff-charted`) while staying in the form.
A write-in or any option without a row keeps its own row, after the chart.
The As built pill sits on the option marked `data-inf-current` and the Recommended pill, or Default on a question the captain may skip, on the one marked `data-inf-recommended`, whose shape takes the accent.
Each mark's ring takes its control's shape: round for a radio, and a box with 3px corners for a checkbox (`data-inf-tradeoff-ring="box"`), which fills with the accent and a check when picked, so a question that lets the captain pick several still reads that way on the chart.
A press on an option's mark picks the question's own option, and the mark shows it picked (`FRAME_TAG_SCRIPT`); the option's own control stays the keyboard's way to reach and pick it, its mark drawing the focus, so the chart adds no stop to the Tab order and is hidden from screen readers, which read the controls and the table.
Under Vim or tmux keys, the card cursor treats a mark's words as its option: `{`, `}` and 1 to 9 land on them, and Space and Enter pick the option (`docs/keyboard.md`, "Selecting words by keys").
The table as written stays where the author put it, folded as The tradeoff as a table.
The radar tiles wrap to one column and the plane's words wrap in a narrow card, so neither scrolls sideways.
In a plane too narrow for a pill, the As built and Recommended tags become small words beside the option's, broken only between words.
There the ring is left out and a picked option shows by its accent border.
The app reads no heading's or option's words: at the `emit_card` boundary the card checks refuse only a table it could not draw (`tradeoffProblem`): fewer than two headings, a row naming no option of its question (a bare or empty `data-inf-option` names none), a row naming the question's write-in, two rows naming one option, a row without a level in every heading's cell, or no row for the option marked `data-inf-current`, or that mark on anything but an option's own input.
A saved card whose table the check now refuses, such as one whose rows name no option, shows its options and its table as written.
A question need not offer what the project does now: a table in a question with no option marked `data-inf-current` is sound, whatever kind of card holds it.
A view or phone too old to know the chart shows the table as written.

### Old and new wording

A card that asks the captain to confirm a change to wording already in force - a standing direction, an automation rule's prompt, a runbook, a project's instructions file - shows that wording in one element any card may carry (INF-11387's plan, outside request #406).
One sentence in the shared card rules (`CARD_AUTHORING`, `src/core/prompts/cardContract.ts`) tells every author when to use it, and the Keep card the core draws for a correction that rewords a direction writes the same element (`docs/decision-models.md`).
The author writes a `<figure data-inf-wording>` holding the wording in force in a `<blockquote data-inf-before>` and the proposed wording in a `<blockquote data-inf-after>`, each plain text: the whole wording when it is short, and each changed paragraph in a figure of its own otherwise.
The app reads no word of it and decides nothing about it: it compares the two quotes word by word and marks what changed.

Every reader - the window, a view of another computer and the phone - draws the figure when it builds the body's markup (`withWordings`, `src/shared/wordingMarks.ts`, from `cardBodyMarkup`, beside `withTradeoffCharts`), so all of them draw the same marks and the core measures the drawn size.
Each quote takes its label from the catalog, Current wording and Proposed wording, in the reader's language, and the edge spaces of each quote are dropped.
Words the proposed wording removes are a `del` struck through on `--danger-dim`, and words it adds an `ins` on `--ok-dim`, both `--fg-1`; punctuation is compared apart from words and an emoji is marked whole (`markWordings`).
Two wordings past 600 pieces on either side, or sharing fewer than a quarter of the longer one's words, show whole and unmarked.
The two sides stand side by side while each keeps 20rem and stack on a narrower card, and a body holding the figure is wide (`src/core/pi/cardWidth.ts`).
A figure the app cannot draw - one missing a quote, holding two of one kind, or left unclosed, or whose quote holds markup or is left unclosed - stays as written, as does the figure in a view or phone too old to know it: the two quotes still read whole, one above the other.

### Style

Prefer the design system, so a card looks like the app: design-token CSS variables (`--fg-1`, `--accent`, `--line-2`, `--font-mono`, ...) and the helper classes `inf-mono`, `inf-muted`, `inf-row`, `inf-grid`, `inf-panel`.
This is a preference, not a filter.
A preview or a drawing of a project's screens takes that project's own look, read from its source: its colors, type, spacing and controls, which for Infinitary's own screens is this design system.
It may bring its own `<style>` sheet, its own classes, ordinary CSS lengths and colors, and `data-*` hooks its script reads, and it restyles every element it draws, since the frame stylesheet dresses whatever it leaves bare.
It loads the project's own font files by reference (Fonts by reference, above).
The card's own answer, explanation and questions keep the app's look.
An answer task's brief says this in its answer-shape section; the first mate's instructions do not, since it never draws a preview.

The vocabulary beyond plain text:

- Disclosure: `<details>` (optionally `open`) with a `<summary>`, for evidence the reader may skip.
- Inline emphasis: `<mark>` for the one thing to notice, `<kbd>` for keys.
- Figures: inline `<svg>`, wrapped in `<figure>` with an `aria-label` and an optional `<figcaption>` when it adds value.
  All of SVG renders - any shape, path, gradient, filter, marker, and wrapped text via `<foreignObject>`.
  Give it a `viewBox` and `width="100%"` at 750 units, or a pixel width when it is smaller, so the card only shrinks it.
  Draw whatever figure the explanation calls for (Figures, below).
- Pictures: an `<img>` naming a file in the crewmate's working copy (PNG, JPEG or WebP, alt saying what it proves), which the host verifies and serves; several in a `<figure class="inf-pictures">` are a group.
  A `data:` picture the body carries itself also renders.
- Fonts: a preview's `@font-face` naming a WOFF2, WOFF, TTF or OTF file in the working copy or the evidence folder, which the host checks, loads and serves (Fonts by reference, above).
  Nothing else loads.
- Data: a `<script type="application/json" src>` naming a JSON file in the working copy or the evidence folder, which the host checks and keeps and the body's script reads through the bridge (Data by reference, above).
- Parts: an empty `<script data-inf-part="map"></script>` naming one of the app's own parts, whose code every reader puts in its place (Parts by reference, above).
- A tradeoff: a `<table data-inf-tradeoff>` under a question's options, which every reader draws as a chart (The tradeoff chart, below).
- Old and new wording: a `<figure data-inf-wording>` holding a `<blockquote data-inf-before>` and a `<blockquote data-inf-after>`, which every reader draws marked (Old and new wording, above).
- Sizing: whatever units the body needs; relative ones follow the card.

Links open through the app's safe external opener: https anywhere, plus http to loopback (`localhost`, `127.0.0.1`, `[::1]`) and to genuine `.localhost` subdomains, single-level or nested (`http://app.localhost:1355`, `http://task-1.soapbox.localhost:1355`).
Public http, lookalikes such as `localhost.example.com` or `evillocalhost`, other schemes and addresses without a scheme are ignored without feedback.
An address written as words in a card's body is a link too (INF-7045): the card frame's bridge wraps each one the opener would take in `<a href data-inf-address>`, at load and whenever the body changes, on the computer and the phone alike (`src/shared/plugins/frameLinkScript.ts`).
The data behind which words count as an address, the trailing punctuation and unmatched closing bracket it leaves outside, and which addresses the opener takes has one owner, `src/shared/linkify.ts`, which the bridge's text splices in and the phone's contract carries; the bridge's own `addressIn`, `unmatched` and `opens`, and the phone's `PhoneLinkedWords` for a thread's messages, mirror its trimming and opener logic, so a change to that logic changes all three.
A card's thread links the addresses in its messages the same way, on the computer and the phone (`docs/card-threads.md`, "The shell").
An address stays words inside a link, button, summary, form field, option, `data-inf-action` or `data-inf-draft` element, `role=button` element, editable area, script, style or drawing; inside a choice's label it links, and a press on it opens it and leaves the choice as it was.
A panel's words are not a card's: its frame links no address.
Write `<a href>` when the link's words should differ from its address.
A link opens only from the captain's own click or Enter on it: a body's script that clicks its own link, or posts the bridge's `link` message, while focus is elsewhere opens nothing (`docs/keyboard.md`, "Cards and frames").

A `<button data-inf-draft="words">` starts the captain's message for the captain: the captain's press puts its words, one line of at most 500 characters, at the start of the message box under the card, with the caret after them and focus in the box, and sends nothing (FI3-1164; the welcome's starters).
Words already typed stay after them, and a second such press replaces the first one's words while the box still starts with them.
The bridge posts the press as its `draft` message, and the window takes it only as it opens a link: from the card on screen, its frame holding the window's focus, so a script that clicks the button or posts the message while focus is elsewhere moves nothing.
While the message box is held - a recording, the dictation key's pick, the first-launch gate - a press does nothing, as Go to the main message does.
A past card keeps its starters working, since talking to the first mate while it is shown is how a person acts on it: its other body buttons are disabled and dim as its footer's do (`docs/renderer.md`, "Solid cards and task-record stack").

### Scripting

A body may carry inline `<script>` elements, in any card.
A script is for behavior - drawing a `<canvas>`, toggling a view, wiring a control to a declared action - never for loading anything: a `<script src>` never runs, and `fetch`, external images, workers, and every other network path fail under the frame policy.

- The body's inline scripts stay where they are written and run in document order, each pinned by its own hash.
  They share the frame's one global scope, so do not declare the same name twice across scripts; a syntax error stops that script alone.
- Scripts run when the card is first shown, after its whole markup is read, as if each were `defer`.
  The app may load a card's page before it is shown and holds its scripts and its CSS and SVG animations until then, so nothing of the card's own plays unseen.
  A `DOMContentLoaded` or `load` listener a script adds still runs once; `document.write` does not work.
- The bridge is `window.inf`: `inf.action(id, value?)` raises a declared action (the same ids as the card's `actions`; anything else is refused, and a value may be 4KB); `inf.theme` is the current theme and `inf.onTheme(listener)` fires when it changes - read token colors from `getComputedStyle(document.body)` again then; `inf.data(src)` answers the text of a data file the body names (Data by reference, above).
  A crewmate's card may also read live app data while it is open: `inf.subscribe(read, args, onValue, onError?)` answers the reads its `emit_card` names in `reads` (a custom panel's list) and the `sql` read over the views it names in `sql`, and nothing else; a closed card stops updating and keeps what it last drew (`docs/ui-plugins.md`, "A card's reads").
  A button that starts the captain's message needs no script: `data-inf-draft` (above) is the bridge's own.
  Height follows the document on its own; there is nothing to call to resize.
  There is no drawing helper: a script that wants a figure writes the SVG itself.
- The card must still read without its script: the frame renders the markup first, and a script that fails leaves only the markup.
- A script that moves a figure sits inside that `<figure>`, one per figure in its own scope (`document.currentScript.closest("figure")` finds it), and the card stays prose; a script anywhere else makes the card a preview (The preview is the decision, above).
  It moves on the captain's press or drag, one pass, never on arrival and never in a loop, and reads `--dur-med` or `--dur-slow`, which the frame zeroes under reduced motion, so every move is then a cut; a duration written into the script is not zeroed (Figures, below).
- A script that never yields (a tight loop, an animation that blocks) is stopped after a few seconds: the body shows "This card stopped responding." with a Retry, and the rest of the app is unaffected.
- When too many cards with scripts are already open, the body says so and offers a Retry, which works once one of them closes.
- Body size, script included, is capped at 64KB; an app part the body names by reference does not count (Parts by reference, above).
  A body the app builds from a saved story can still be larger than the window's mount takes (`FRAME_TEMPLATE_MAX_BYTES`): it then opens with its words, tables, pictures and still drawings, its scripts off, under one line saying its drawings are off, with no Retry (`cardBodyVehicle`).
- A card title longer than a mount takes (`FRAME_TITLE_MAX`) is shortened with an ellipsis for the served page; the card's own heading keeps the whole title.

Mechanism and the security review: `docs/live-prototype-security.md`, "Agent scripts in card bodies".

### Figures

No figure shape is prescribed.
Draw whatever the explanation calls for - a diagram, a chart, a picture of the thing itself - and let the design system make it look like the app.
A drawing of a project's screens is the one exception: it takes that project's own look (Style, above).
Each part of an explanation gets its own figure, never one crowded drawing, and the figure carries its own names and numbers, the deciding one at display size, with one sentence beside it.

The design skill states the whole rule (`.claude/skills/infinitary-design/components/viz/Viz.prompt.md`); in brief:

- **Scaling.**
  A full-width drawing is 750 units wide with `width="100%"`, so one unit is one pixel in the usual card.
  A smaller drawing takes its pixel width, not 100 percent, so the card only shrinks it.
  `role="img"` and an `aria-label` that says what it shows.
- **Color.**
  Every color is a theme token through `style` (`fill:var(--accent)`, `stroke:var(--line-2)`), so the figure follows light and dark.
  Set `fill="none"` on open connector paths, polylines, and lines; give arrowheads and intentionally filled paths an explicit fill.
  The card frame defaults unmarked connectors to no fill, but spelling it out keeps a bent line hollow even outside that frame.
  Do not set fill on the root drawing: it would paint an open bend if the frame rule were absent.
  `--accent` marks the single most-current or lit element within a figure - that figure's one focal point - with `--accent-dim` as the fill under its accent stroke.
  The budget is one accent per figure, not one per card: a card with several figures may light one element in each, and no figure carries two.
  Everything else uses `--fg-1..3` and `--line-1..2` for text, marks, rules, and borders; `--bg-0..3` for fills behind the drawing; and `--ok`, `--warn`, `--danger`, or `--idle` for real state.
  A literal color is fine where no token would say more.
- **State.**
  `--ok`, `--warn`, `--danger`, and `--idle` carry real state, never decoration, in `StatusDot`'s language: `ok` filled `--ok`, `running` an `--accent` ring, `warn` filled `--warn`, `failed` filled `--danger`, `idle` a `--idle` ring.
  Let shape carry the state too - a tick in the passing dot, a cross in the failing one.
- **Type.**
  Labels use the app's own sizes, never larger than body text unless the number is a deliberate display: unsized labels at 12.5px, 14px for the one that matters, 11px mono for micro labels.
  In the usual card those sizes draw as declared.
  In a narrower card they shrink with the drawing, under 11px, which is accepted.
  At emit time the card refuses measurable text that would draw under 11px in the usual 750px column (SVG text, `tspan`, and flowing text in `<foreignObject>`).
  A 1,000-unit drawing turns 11px into 8.3px there; use a drawing of at most 750 units, or larger type.
  Do not shrink the viewBox to pass the check: a 350-unit drawing at 100 percent is capped at its own units.
  Text does not wrap in SVG: keep labels short, cut a long one to its column, or use `<foreignObject>` for real flowing text.
  The size check does not guess whether labels spill or interpret arbitrary scripts.
- **Weight.**
  Thin strokes, generous space, no chart junk.
- **Motion.**
  A figure plays only when a press shows what one still drawing cannot hold - the same thing in two places, as a card moving through a stack or crew arriving on a ring, or more states than panels would fit.
  A figure with one value the reader would vary takes one control that redraws it.
  Every other figure stays still, a timeline, a chart, numbered steps and a flow among them; a cursor or highlight sweeping a drawing that already shows every state adds nothing.
  Previews are exempt: they draw something that does not exist yet.
  It moves on the captain's press or drag, one pass from one state to the next, never on arrival and never in a loop, through a stepper for arrivals, a scrubber for a moment, one pass for a move, or one control for a value.
  Its controls are unnamed buttons and ranges inside the figure, so the footer never sends them as answers.
  The resting markup is the whole explanation without the script, its labels SVG text in the markup where the 11px check reads them; the check does not read what a script draws.
  Its script sits inside the figure and its style in attributes: a `<style>` sheet makes the card a preview.
  `CARD_AUTHORING` carries the rule; the recipe is the design skill's Motion section.

There is no helper to call.
Every mark is ordinary SVG that any body - scripted or not - can carry.

### Card width

Cards default to wide (800 px), per the accepted FI3-479 plan.
A body stays regular (560 px) only when it is text-only and under 600 visible characters: paragraphs, lists, headings, links and folded details, with no drawing, picture, table, code block or question.
Whitespace is collapsed and entities decoded; closed details contribute their summary, not their folded contents.
The rule reads the resolved author's body, not the host facts strip, on every emit and revision, including the first mate and app-authored cards.

Stored `regular` is a short plain note; absent width is default-wide.
Explicit `wide` or `full` preserves content-required room: wide for tables of 4+ columns, code lines over 60 characters, verified pictures 900px or wider, picture groups or previews; full for tables of 6+ columns or pictures 1,600px or wider.
An author's wide/full hint can only widen.
Host notes that carry a 520-unit picture set their own width to regular (`addRecordedFirstmateNote`, such as the first crewmate's note and saved welcome cards from earlier installs; `docs/first-launch.md` "The stage greeting").
Each paged card keeps its own width.

Settings → Appearance → Default card size offers Usual, Wide, Full and Maximized (`appearance.defaultCardSize`, optional for older saved records).
Usual is the initial choice and preserves the content-based rule above.
Wide and Full set a minimum opening width, without narrowing a card that needs more room; the window and thread still bound the space available.
The captain's edge drag wins over either minimum, and resetting the drag returns to the saved opening size.
Maximized opens every newly shown entry in the existing maximized view, including task records, past cards and panel cards.
Restore, Escape and Go to the main message restore the current visit without changing the setting; revisions preserve that override, while paging, reopening Settings and restarting use the saved choice again.
This is a presentation choice of the computer showing the cards, persisted through the existing appearance writer and kept local by `ViewLook` when controlling another first mate.

Settings → Appearance → Keep cards maximized, a switch after Default card size, is off on a fresh install (`appearance.keepCardsMaximized`).
With it on, a maximize or restore of any entry carries to every entry, including cards already in the stack and the prepared next card: after a maximize each one comes forward maximized until one is restored (`appearance.cardsMaximized`).
Restore and Escape count; Go to the main message restores only the current visit, and an edge drag stays on its own card.
After a restore, entries open at Default card size, which still decides the restored width; with Default card size at Maximized, every entry opens maximized whatever the switch says.
The state survives a restart, and turning the switch either way starts from restored.
The host's stored width and the author's width hints do not change.

A maximized card in a wide window keeps the author's measure and scales nothing (`docs/renderer.md`, "Maximized cards").
Prose, questions, panels and folded sections read in a centered 66-character column.
Drawings placed directly in the body, or in a plain section or article directly in it, keep their own width, centered, and tables, code and pictures there take more room, centered, up to 2,400 px; inside a folded section, a panel, a grid, a row, a list item, a table cell or any section with a class or style of its own, each keeps to its box.
A body that holds its own `<style>`, a `<canvas>` or a script outside every figure is a preview: maximized, the whole body is centered at the Full card's 1,040 px, with the layout its author wrote.
The body's document carries `data-inf-maximized`, `reading` or `preview`, while its card is maximized, which a preview's own style sheet may read.

Default-wide cards yield to docked panels, up to 800px, folding panels only when less than 560px remains.
Content-required or dragged widths still fold panels below 720px as before.
Regular cards now fold panels when they cannot retain their requested width (FI3-489); this also applies to a drag of 560px or less.
The fold is temporary and restores the saved panel choices when the card leaves.
A lone card offers Show panels edge tabs only when returning it to regular would unfold the panels, using the same placement rule and measured docked clearance.
At narrower widths, including the minimum window with expanded panels, the tabs are absent rather than offering a click that leaves the panels folded.
Dragging from 480px to full and double-click reset are unchanged.
Full is capped at 1,040px.
The prompt stays 560px.
Reply threads retain their current shared-space ladder and 400px threshold; 750-unit labels can shrink below 11px beside a reply or in a short window.
This change does not introduce a new reply folding rule.

Prose keeps its 66ch measure.
Full-width drawings are authored at 750 units, with the lint's 11px check measured in that wide column; smaller drawings use a pixel width.
The bridge caps drawings at their own units, never enlarging them.
The 750px column is the authoring reference; the stable scrollbar gutter can reduce actual drawing room (735px in the windowless test), so even a nominally wide card can scale a drawing slightly.

### Styling

The app injects its design-token stylesheet (colors, typography, spacing, effects) plus a base layer.
Available hooks:

- CSS variables: the full token set (`--fg-1`, `--fg-2`, `--fg-3`, `--accent`, `--line-1`, `--bg-1`, `--surface-input`, `--font-ui`, `--font-mono`, `--radius-m`, ...).
  Both themes work; the frame follows the app theme via `data-theme`.
- Elements: semantic text, tables, code, buttons, and form controls.
  A `<blockquote>` draws a hairline at its start, as the task record draws the captain's words; the class `inf-lit` lights one quote with the accent, and a `<span class="inf-quote-k">` inside it is its micro label.
- Classes: `inf-mono`, `inf-muted`, `inf-row`, `inf-grid`, and `inf-panel`.
- Inline `style` attributes and a body's own `<style>` sheet both apply; the body's rules come after the design system's, so they win.

### Raising actions

Put `data-inf-action="<action-id>"` on an accessible button and declare the same id in the card's `actions`.
A click posts the action to the app; the app forwards only declared ids to the orchestrator.
Decision footer actions remain canonical; an in-body action is only a visual shortcut to the same declared action.

One exception, and it is a hard one: any action that carries an EFFECT - a settle, an `open`, or the app's own `host` op - is run by the host, so only the host's own footer button raises it.
Such an id is never declared to the frame, and a body that raises it (by button or by `inf.action`) is refused with `action_not_declared`.
A card cannot merge its own PR.

### Task keys

A task key a body writes as text (`FI3-572`, in prose or in `inf-mono`) becomes a link to that task with no markup from the author (FI3-594; the design skill's core rule "Task keys" and ResponseCard, "Task keys in a body").
It links in two parts (#311), as every key does: resting on its number part opens the task's summary beside the card, resting on its project part the project's, and a click or Enter on either opens the task's record in front.
Hide or Esc returns to the card the key was clicked from.
Only a key that is exactly a recorded task's key links: a key-shaped word that names no task stays text, and so does a lowercase key or one inside a link, a button, a toggle's summary, a form control, a drawing, a `role=button` element, a draft button or a `data-inf-action` element.
A key in a choice's label links (INF-3945): a click or Enter on it opens the task and leaves the checkbox or radio as it was, while a click on the label's other words still picks the choice.
The card's own task's key links too, as every other key does, so a card never shows some keys as links and others as text (the captain: "we should make it a link consistently"); a click or Enter on it opens the task's record in front of the card, as the head's key does.
The host finds the keys: `taskKeysIn` (`src/shared/taskKeys.ts`) reads the body's candidates, the window's one store (`taskKeyIndex`, `useTaskLinks` in `src/renderer/src/cards/taskLinks.ts`) keeps those the board or the search of earlier work answers with that exact key, and the bridge wraps them where text writes them (`tasks` and `task` messages, `docs/ui-plugins.md`).
The same store links the keys in the card's title, its action error line and its thread's lines (`KeyedText`, `src/renderer/src/cards/TaskKey.tsx`), the card's own task's key included; only a task's record leaves its own key as text, since opening it there would only bring the same record forward (`docs/task-record.md`).
The phone's reader links the same way: a card body there links the key of every task the phone holds, the card's own task's included (`PhoneCardPane.bodyHost`, `docs/ios.md`).
A key gesture is navigation, never an action: it runs no effect, so it works on a past card too.

The card's own task has one door on the card: its key leads the head's meta line (INF-358; the captain's "on all the decision cards we should figure out how we give the user a way to go to the task from there", and "let's make sure the task key is added to all decision cards about a task, so it's not inconsistent").
`useCardTask` (`src/renderer/src/cards/cardTask.ts`) reads which task a card is about from the board the window holds: the card's `taskId`, which every crewmate card and every host card about a task carries; a card about no task draws none.
The first mate's own card (`firstmateOwnCard` in `src/shared/cards.ts`: written by the first mate, its head first mate) draws no key in its head, even a decision whose buttons act on a task, and names its tasks in its words, where each key links (INF-2714).
Its head names their projects instead (#311): the host stamps `Card.projects` on the stage's snapshot (`firstmateCardProjects`, `src/core/orchestrator/cardProjects.ts`), never on the row - the project of the task its buttons act on (`task_id`), then those of the tasks its newest emit named in `related`, which `emit_card` saves on the card's filing line (`cardRelated`) and a revision replaces, one per project, each with the task that brought it in; a task that no longer resolves drops out.
The record's related links are not read: every card on the same task shares them and a revision never removes one, so an earlier card's named task would head a later card.
The named projects follow the order the card lists its tasks in `related`.
`CardProjectParts` (`src/renderer/src/cards/TaskKey.tsx`) draws the first two as project parts before first mate and the rest as `+N`; a part's rest opens the project's summary, and the captain's click or Enter opens the record of its task in front of the card.
The Cards list's row reads the same as text.
The first mate declares no project of its own: the captain chose "Only from the tasks its buttons act on or it names", so a card about no task heads as before.
`CardTaskKey` draws it in the quiet look and in two parts (#311; the design skill's core rule "Task keys", "Two parts"): the project part at full strength, whose rest opens the project's summary (`ProjectSummary`, `src/renderer/src/plugins/point/`), and the dim number part, whose rest opens the task's, so a card's project reads at a glance when several projects send cards.
The captain's click or Enter on either part opens the task's record in front of the card (`openRecord` with `from`), never `openTask`, which would only bring the same card forward.
Every other key splits the same way: the window's own (`TaskKeyLink`), a card body's (above) and a panel's (`PanelTaskKeyText`).
Hide or Esc on that record, or on the task's other tabs opened from the card, returns to the card while it is still shown (`docs/task-card-tabs.md`, "From a card").

### Knowledge references

In a build with knowledge to show, a concept's or a finding's id a body writes as text (`f-ejtt2f`, in `inf-mono` beside the claim it backs) becomes a compact reference to that entry, led by its standing's dot, with no markup from the author (FI3-1150; the design skill's ResponseCard, "Knowledge references in a body").
A click or Enter opens the Knowledge browser's inspector on that entry; it records no use and runs no effect.
Which findings an answer cites is its author's call, told by the `knowledge` tool's description, never inferred by the host: `knowledgeIdsIn` (`src/shared/knowledge.ts`) reads the body's candidates, `useKnowledgeLinks` (`src/renderer/src/cards/knowledgeLinks.ts`) keeps those `knowledge.refs` answers, and the bridge links them as it links task keys (`docs/knowledge.md`, "References in an answer").
A stable build links none, and the body reads as written.

### Pull request numbers

A pull request a body names by its number is a link to its page, written `<a class="inf-mono" href="its page">PR #N</a>` (FI3-1307, the captain's "i feel that should be a consistent experience whenever we render a PR number").
The rule is the author's: `CARD_AUTHORING` tells both personas to write the link, and the host reads no number out of a body.
The page comes from a tool's answer, never a guess: a task's is the `change` on its by-key `tasks` read (`docs/task-record.md`, "Pull requests in the record"), and a crewmate also has its own in the `open_change` and `check_change` answers and any other's in a `github_read` answer.
A number whose page no answer gave stays plain mono, and a title holds no link.
The frame stylesheet draws a link in mono as every pull request link the app draws (`a.inf-mono`): `--accent`, underlined only while the pointer rests on it, with the focus ring, and a click opens the page through the safe opener above.
How often recorded cards follow it is scored by hand (`pr_link_share`, `docs/replay-harness.md`), never linted.

## Questions in the body

Contract 4.22 (inline decisions; `fm3000-card-decisions-width-s1`, proposal 1 under the captain's Q1 B of 2026-09-28: "i want the author to have more flexibility in how each question is presented").
A decision often carries several calls, not one.
The footer offers one choice; the body asks the rest with ordinary HTML form controls, and the captain answers all of them before one footer click sends them together.
Clicking inside the card never sends anything.

Each question sits in the section it is about (INF-2715, the captain's "let decisions collocate with context, so in this case each finding section should have its decision collocated within it"): each finding or proposal carries its own question, never one list of all of them at the end.
A choice among sections, such as which of several ways to build, follows their comparison.
Every option under a question is one the captain would seriously consider (INF-4798, the captain's "every option shown to me should be something i would seriously consider because it represents real tradeoffs"): choosing it gets something the others do not and gives something up, and its label says both.
An option that gets a person nothing the recommended one does not already give is left out, and a question left with one option is stated as a fact, not asked.
The rule's one home is `FLEET_WORK` (`src/core/prompts/fleetWork.ts`), which the first mate and every crewmate read once; no check reads an option's words, since whether an option gets anything is the author's judgment.
Each section's question takes its own name, so the record reads one answer per section.
The rule names no form: a section's question is presented however suits that decision.
A decision proposing new tasks lets the captain file or start each: file puts it in the backlog, where it waits for Start, and start begins it now or, with its moment, once what it waits on is done ("starts once INF-12 merges").

The author writes the questions and presents them however they read best - radio buttons, checkboxes, a `<select>`, a `<textarea>`, a text field, a preview's own controls.
`emit_card` gains no parameter.
The form carries the two closed facts the host needs, and the bridge reads them in the frame:

- **A question is a `name`.**
  Every control of one question shares it; a control with no name is not a question.
- **Choices arrive unpicked; the recommendation is a mark** (contract 4.56, FI3-517 direction A: "highlight recommended options but always still require user explicitly choosing it").
  A radio, checkbox or select question is written with nothing `checked` or `selected`, a select opens on an empty `<option value="">Choose</option>`, and the input or `<option>` the author recommends carries `data-inf-recommended`, which the app tags Recommended without picking it.
  The bridge compares the captain's pick with the marked options to say whether an answer is `changed` or `as proposed`.
  Where a project or task is set to Decide automatically on Decision cards, the app takes the default action with every question's marked option, or its picked option or prefill, at once (`docs/fleet.md`, "Decision cards"); a required question with neither keeps that card waiting for the captain.
  Under Recommend defaults the same answers arrive picked in the card's draft while the card waits for the captain's press.
  An option marked `data-inf-current` is what the code does now: the app tags it As built, an outline pill before any Recommended tag, and a select gets an "As built:" line under it (INF-3598).
  The mark picks nothing, never joins the answer and leaves `changed` alone; the review findings wake asks for it on every finding's question, which always includes an option for what the code does now.
  A text field's proposal is still its own `value` (a hidden field's, its first value), and a preview's own unnamed controls, staged with `inf.stage` or carried in a hidden field, keep their current settings, which its footer choices submit.
  A card with no mark - one written before 4.56 - falls back on `defaultChecked` and the `selected` option.
  One question is the exception: a plan card's careful review ticks, where the parts its planner recommends arrive both `checked` and marked (the captain's written-in answer on the smoother-delivery plan: "when there are pieces that are recommended to do careful review, their checkbox should be checked by default").
  On a card that declares parts, one included, the app draws them, one tick named `careful` on each change part's row of "When each part and step starts", beside the answer that builds the part, and a part's `review` reason ticks and marks it (`planPartsStrip`).
  An answer part's row says it finds the answer and changes nothing and takes no tick, since an answer ships nothing to review, so a plan of answers alone asks no careful question (`drawsCarefulTicks`).
  Careful review is never an option of another question, so the captain can pick any approach and still have its part reviewed carefully (the captain's words on INF-7994: "careful review vs not is an orthogonal choice that should not affect the technical decisions"); a tick on a part their answer leaves out files nothing.
  The `emit_card` tool refuses a part declaring `when.careful` and, on such a card, a part or step whose `when` names the ticks' answer or a careful question written in the body (`carefulAskRefusal`); a card saved with `when.careful` before the ticks was carried into them once (`docs/saved-data-compatibility.md`, "Plan chains saved before the careful review ticks").
  A plan card that builds work without declaring parts still writes that list itself, as an optional checkbox question, even for a lone piece.
  A plan of one part or one piece offers careful review as a plan of more does (the captain on INF-9056: "one part still needs to offer that option, cuz otherwise how would i ask for a careful build?").
  The ticks are optional, so an untouched list reads `as proposed`; the first mate files each ticked part at Careful and each unticked one at the project's default (the handoff text in `src/core/prompts/cardContract.ts`).
  Review carefully stays on merge cards.
- **`required` marks a question the captain must answer.**
  An answer is there when the control is non-empty, or when the question is not `required`.
- **A question the captain may skip sends its marked option** (INF-4425, INF-4422 direction A).
  On a decision, a question that is not `required` and marks an option may be skipped, so the app tags its marked option Default rather than Recommended: the option a skip sends.
  While nothing in that question is picked, written in or changed, its Default radio or checkbox is drawn as a hollow `--accent` ring (a rounded square for a checkbox), and any pick in the question removes the ring.
  The captain's first tick in such a checkbox question ticks its Default rows beside it, so the tick adds to what a skip would send instead of replacing it, and the captain unticks any Default row they do not want (`keepDefaults`, `src/shared/plugins/frameTagScript.ts`; INF-7513's finding 3).
  An author leaves a question optional only when it would act on the marked option without asking; a skippable radio or select question that marks none is refused.
  A checkbox question the captain emptied by hand is changed and sends none.
- **Every question with options has a way out** (FI3-1002, the captain's way B: "each author writes its own row, and the app checks for it").
  The author ends each radio group, select and group of two or more checkboxes with its own row worded Something else and marked `data-inf-write-in`: one more radio or checkbox with the question's name, or the select's last `<option>`.
  A question whose options are the only possible answers carries `data-inf-options-only` on its `<fieldset>` or `<select>` instead.
  "Something else" below says what the app does with each.
- **A `<label>` bound to each option** is how a pick reads in words.
  The wake quotes the label text of each picked radio, checkbox or option with its value beside it; an option with none is sent with its value as its label, so it still counts as the card's words, and reads as its value alone.
- **The question's own words** (contract 4.34) sit in the `<legend>` of a `<fieldset>` around its options, or in a `<label>` bound to a lone field.
  Names and option values stay short and stable - a word, not a sentence - so a revision keeps the captain's picks and the record reads the same question across versions.
  Nothing refuses a card without them; the footer click records the question as "no prompt" instead (`docs/card-evidence.md` "Question definitions").

The card lint (`preansweredRefusal` in `src/core/pi/cardLint.ts`) holds the first fact at the emit boundary: on a decision, a preview included, a `required` question whose radio or checkbox is written `checked`, or whose select opens on an option with a value - one marked `selected`, or the first enabled option a dropdown picks by itself - is refused, with the question's name and the fix.
It groups and reads `required` the way the bridge does: by name, a disabled control is no question, and one required control makes its question required.
Optional questions, text fields, a preview's hidden fields and staged settings, and notes pass that rule; `unmarkedSkippableQuestions` refuses an optional radio or select question that arrives unanswered and marks no option, read the same way.

A body may also stage a JSON snapshot under a name with `inf.stage(name, value, apply)` (`undefined` unstages it): a preview's tuned look, say.
It joins the answers as one more question, always `changed`, and is worded as JSON.
`apply`, which a preview gives so a setting from elsewhere can reach it, takes a parsed snapshot and sets the preview's own controls to it, as if the captain had set them; the controls then stage the setting again as they always do, and only what they stage is sent.

The host side (`src/shared/plugins/bridge.ts`, `FrameController`, `StackedCard` in `src/renderer/src/app/stage/StackedCard.tsx`):

- The bridge watches the named controls only after the host's `form` message, which only a card body's mount sends.
  On every `input`, `change` and document change it posts the one-way `answers` message: `answered`, `of`, `steps`, `changed`, `picked`, `defaults` (the skippable questions left untouched, whose Default a click would send), and the answers themselves, which are the shell's draft.
- The footer shows the count as its queue group on every card, a preview included: "1 to answer" while required questions lack an answer, else "2 of 3 picked", then " · 2 defaults" for the skipped questions and " · 1 changed"; words written under Something else and a preview's staged setting count as a pick.
  When the frame reports reachable questions, the count is a stepper through them, in the order the body draws them: the count goes to the next unanswered question, arrows beside it go to the previous and the next when there are at least two, and ⌘J and ⇧⌘J, Enter, Shift+Enter and the number keys answer them from the keyboard (`docs/keyboard.md`, "Moving between a card's questions").
  `of` counts collected answers, including staged settings; `steps` counts only named questions with a reachable control and updates when visibility changes.
  Focus lands on the reachable picked or Recommended option, or the first reachable control.
  Only the default closing button waits for required answers; it stays focusable and clicking or pressing Enter focuses the first empty required question without sending.
  Other choices send whatever is picked.
  Options marked `data-inf-recommended` get an app-drawn tag without changing their selected state; unmarked legacy cards still use their authored defaults.
- A footer click asks the frame for a fresh reading (`collect`, so a field a script filled is read as it is now), falls back on the last reading when the frame cannot answer, and sends `{ answers }` as `inf:cards:act`'s value (protocol 1.35.0).
  The whole set may weigh at most 64 KiB of JSON, an envelope for the shell's reading of every question, not the frame action value's bound; the chrome says so rather than cut it.
- The core (`CardActions.act`) words the answers into the choice's own wake - the `card-choice` steer, an isolated captain-origin `[user]` choice on a Chrome-clicked first mate card (with card/task identity), or a script-fired operational choice - one line each: `- read-scope: "Every project your sign-in can see" (all-visible), changed`.
  A skipped question's answer carries the Default it sent in `values` and `labels`, marked `skipped: true` by the bridge, the one reading the footer and its ring use (`card-answer-skipped`), so every reader words it the same: `- width: skipped, default "Wide" (wide), as proposed`.
  The record keeps that answer as sent; a revision's draft leaves a skipped question untouched, so it still shows and sends its Default, and a past card draws the Default it sent.
  A card that ended without a choice sent no answers, so its past card shows nothing picked.
  A closing choice records them on the card row (`cards.answers_json`, migration 54) and the task's `card_resolved` event (`data.answers`); the first mate's resolutions context line and a build brief grounded in the task (`renderBasisSection`) carry them the same way.
- A revision keeps the captain's picks by name: every new document of the card gets the shell's draft back with the `form` message, and the bridge reapplies each choice answer, including recommended picks, whose name the new body still has (an option that no longer exists is left at the new proposal).
  The shell's draft takes another window's or the app's change to a choice even when the body on screen could not show it, such as a revised card's new option arriving while the earlier body still shows, so the new document starts from that change rather than the earlier pick (`src/renderer/src/app/cardDrafts.ts`; the phone's `PhoneCardDrafts` alike).
  The body on screen keeps such an answer too: the bridge's readings carry it for that question until the captain touches it, so a reading the body sends for another question never sends the earlier pick back (`fillForm`, `src/shared/plugins/frameFormScript.ts`).
  A renamed question starts fresh; a revised proposal never overrides a pick.
  The bridge then dresses the new document as a pick of the captain's would, so each restored pick shows on its tradeoff chart mark and a question the captain may skip, answered by the draft, shows no Default ring (`startForm`, `src/shared/plugins/frameFormScript.ts`).
- The same `collect` reply carries the question definitions the fresh reading saw - each name's prompt, kind, options with their labels and the authored proposal - which the core records beside the choice and never words into the wake (`docs/card-evidence.md`).
- Picks are shell draft state, saved in the window's own storage on that computer until the card closes, so a restart or a reopened window gives them back (INF-2710: the captain chose "Keep picks across restarts", reversing their Q4 A).
  `savedCardAnswers.ts` mirrors the shell's readings and the stack's retirement of a closed card; storage that is missing, full or unreadable returns the card as written - unpicked, its recommendations tagged.
  The first mate's computer also keeps each open card's draft for every window, as "Unsent picks follow you" below says.
- Minus puts a decision, permission request or pending note aside without sending, discarding picks or answering its question.
  The same card returns with its current draft; no close-confirmation popover appears.
  Preview settings and written replies stay drafts until an explicit send or choice.
- Reading an ordinary completed note acknowledges its message and gives a live crewmate author its next turn, without completing the task.
  A crewmate that already declared its work finished gets no turn, unless words rode the press: the first mate is woken for its close instead (`IdleLadder.finishedRead`, INF-2718).
  A marked saved answer instead keeps its acknowledgement and task ending for explicit Done on the note or its record.
  An author's withdrawal or an explicit task ending can still retire a card and its draft.

What this gives up against host-drawn questions, stated so nobody rediscovers it: two authors' questions can look different, nothing lints a missing recommendation, an option without a bound `<label>` reads as its value alone, and a Something else row's words are the author's to get right.
The frame stylesheet dresses a plain `fieldset`, `legend`, radio and checkbox rows and a `textarea` on-brand; an author restyles them freely.

### Something else

FI3-1002 (the captain: "when we author cards and give a choice for the user, we should always give a way for the user to write something that's none of the provided options").
The captain's Approve and build chose the author's own row with the app checking for it, the words "Something else", a field shown only once the row is picked, radio buttons, dropdowns and checkbox groups alike, and an opt-out with a mark on that question.
Its exemption for a preview's controls ended for named controls with INF-8777's approved plan: a preview's named question ends with the row too, and its own settings stay unnamed or staged.

- **The check.**
  The card lint (`writeInGaps` in `src/core/pi/cardLint.ts`) refuses a decision, a preview included, when a radio group, a select with an option, or a group of two or more checkboxes has no `data-inf-write-in` row and no `data-inf-options-only` on its `<fieldset>` or `<select>`.
  The refusal names the question and the row to add.
  It groups the way the bridge does; a lone checkbox, a text field, a disabled question, a note and a preview's unnamed or staged settings pass, and the row's words are the instruction's, never checked.
  A card stored before the check keeps its body as written.
- **The field.**
  The bridge gives each row a text field of its own, after the row's label or under the select, with no `name`: one line that grows to three, at most 500 characters (`CARD_WRITTEN_MAX`), placeholder "Say what you want instead", named "Your own answer to:" and the question's wording.
  It shows only while the row is picked, and picking the row moves focus into it, except when the bridge restores a revision's draft.
  Picking another option hides it and keeps its words, which are sent only with the row.
- **The answer.**
  The row is never an option value: `values` holds only the author's options, and the trimmed words ride the answer as `written`, which makes it `changed`.
  An empty field is no answer, so a required question with only an empty Something else keeps the default waiting, and the default's click focuses the field.
  The footer counts a written answer as picked and changed, and the close confirmation counts it as a pick.
  `cardAnswerLines` words it after any picks: `- key_app: written in: "Try once after a minute, then tell me", changed`.
  The same line reaches every reader of answers (the card-choice wake, the first mate's choice, the resolutions line, a basis brief and a reply's settings), and `cards.answers_json` and `card_resolved` keep `written`.
  `CARD_AUTHORING` tells the author that an answer marked written in is the captain's own words, followed like a reply, with a question on the card only when they cannot be followed.
- **The opt-out.**
  `data-inf-options-only` on a question's `<fieldset>` or `<select>` passes the check.
  It is the author's mark for the check alone: the app draws nothing for it, because a tag saying so gave the captain nothing to act on (the captain, 2026-10-09: "this is not useful / actionable to the user at all").
- **Revisions and past cards.**
  A revision gets the written words back by name under its own Something else row, and a body that no longer has one leaves the question at its proposal.
  A past card shows the field with the words that were sent; unsent words written there outlive a restart like any pick.

### The card's one field

The desktop annotation popover is a temporary host-owned exception, described in `docs/card-threads.md`, “Pointing at a card”.
Authors still add no second field for general comments.

INF-680 (the captain: "every decision card has a "anything else?" input box at the bottom of the card body, so i can leave additional comments before clicking one of the action buttons") gave a decision a box for words that go with a click.
INF-924 made that box and the reply row one field, on the captain's Approve and build: "i meant always showing the text input. after typing, pressing "chat" or "enter" will send the reply without making a choice. pressing any other choice will send the text along with the choice", with the placeholder "anything to add?".

- **Which cards.**
  Every card whose author can read a reply (`cardTakesReplies` in `src/shared/cards.ts`) draws the field: a crewmate's card about its task and the first mate's card, merge cards, previews and notes included.
  The app's own cards, the welcome, a task's record and a panel card draw none.
- **The field.**
  It is host chrome (`ReplyRow`, `src/renderer/src/cards/CardThread.tsx`), in a row of its own under a hairline after the body and its attachment and above the buttons, so it stays in view however long the body is.
  It reads "anything to add?"
  (`CARD_REPLY_HINT`) while empty, with ⇧⌘L at its far end, and the clip inside it at its left end takes files and pictures; nothing else shares its row, and Point at sits first in the card's head (`docs/card-threads.md`, "Pointing at a card").
  It grows to five lines, then scrolls; it holds a reply's 4,000 characters (`CARD_REPLY_MAX_CHARS`), and its count shows from 80 percent of that (`docs/composer.md`, "The card reply row").
  In a card too short for both, the field gives way before the body: the middle keeps one `--space-4` of room so the body stays in sight (a frame out of sight never draws), and the field's row shrinks and scrolls (`ResponseCard`).
- **Chat.**
  A quiet ghost button with a speech bubble, Chat in the app's language (the catalog's `cardChat`), sits at the right edge of the button row after the default, or alone on a card with no buttons.
  It shows ⏎ as its key, because Enter in the field does the same, and ⌘⏎ (Ctrl+Enter on Linux and Windows) while focus rests on one of the body's questions; it takes no number key, so ⌘1 stays on the default.
  It lights once the field holds something to send; with nothing typed it puts the caret in the field.
  It never closes the card.
  With the thread open beside the card, the field sits at the thread's foot and the buttons under it, Chat still last after the default, the two sharing the last line when the buttons wrap; where no buttons come under the field, Chat sits alone at the right edge of a row under it (`docs/card-threads.md`).
- **The two sends.**
  Enter or Chat sends the field's words, files and pictures to the author as a reply (`docs/card-threads.md`); a reply carries the body's picks among its settings, never the words as an answer beside them. ⌘Enter, or Ctrl+Enter, on a named question of the body is Chat's send from inside the body: it sends the same reply, and with the field empty it sends the answers alone, with no words, once the person picked one, a Recommended option included; it never chooses and never closes the card (`docs/keyboard.md`, "Moving between a card's questions").
  A body's script that keeps that key for itself (`preventDefault`) keeps it, and an unnamed control sends nothing.
  Any other button carries the trimmed words as one more answer, `{ name: "anything_else", values: [], changed: true, written }` (`withAnythingElse`), on the path every answer takes: the author's wake, the card row, the task's `card_resolved` event, the first mate's resolutions line and a basis brief.
  On a merge or discard the app runs the click and the first mate reads the words on the card's resolutions line, because the crewmate's task closes.
  A note's own Done or Got it carries them the same way on `inf:cards:note-done`'s third argument, sent only when the field holds something; the core presses the note first and then sends the words as the captain's reply under it, to its author, or to the first mate when Done closed its task (`CardActions.replyWithNotePress`), because a reply waiting under the note would keep Done from closing the task.
  An ended card's Close is the same button: its words go as the reply its field sends, then it closes.
  Its corner minus, which also reads Close, goes through that press while the field holds words, on the Mac and the phone.
  A press whose card is gone, or no longer a note, is refused when it carries words, so they stay in the field.
  A read that carries words reaches a crewmate that already reported finished in the same turn as the words, and the first mate is asked to close once that turn ends.
  A view refuses such a press itself, in plain words, while its home lacks the `note-done-words` change.
  The words never count in the footer's picks and never hold up the default; once the click is taken the field is empty.
  A frame's own answers stay at 500 written characters (`CARD_WRITTEN_MAX`); only the field writes more.
- **Files, pictures and notes go with the press.**
  The captain asked that attachments and queued notes in a card's field go along with a button's click, not only as a reply (INF-5608).
  While a file, picture or queued note waits, every button stays lit and takes ⌘1 to ⌘4, and one line at the row's left names what goes with it ("1 picture and 2 notes go with your choice", `carriedWithChoiceWords`).
  The press sends the choice, the words, the notes, the files and the pictures in one request: `inf:cards:act`'s chrome value, or `inf:cards:note-done`'s third argument, carries optional `notes`, `files` and `images` beside `answers` (`cardChromeValueSchema`, `src/shared/choiceCarried.ts`), each marked picture drawn at the press, with a reply's 4,000 characters of words.
  The pictures follow a message's own budget, 25 MB together and 5 MB each (`docs/composer.md`, "Paste and limits"), checked again once the marked pictures are drawn: a press past it is refused in the shared notice's words, and the field keeps everything; against a home that does not list `message-picture-sets`, four is the most.
  On acceptance the field, its chips and its notes empty; on a refusal they all come back as they were.
  The home keeps what went on the choice's `action` observation as `carried`: the notes, the files as an author reads them and its own copies of the pictures (`choiceCarriedRecordSchema`).
  A crewmate's choice message reads the files, each note with where it points, and the pictures by name after its answers, with the pictures in its turn; a first mate card's choice turn reads the same, its pictures loaded from the row.
  An answer task's closing choice keeps them on `card_resolved` too, so the first mate's closing notice carries them, and a builder built on that answer reads them after the answers in its basis section, with the pictures among its brief's own.
  A reviewer's finding card hands them to the builder in its review hand-off; the captain's action that reopens a card sends them with the reply it writes.
  Where no author hears the choice - a merge, a discard or an app card's own button the app carried out, or a card nobody reads - the first mate is told once, as a choice the app already carried out, with what went with it, words typed alone included, so work it files from them names that card as its source (INF-9547).
  Two buttons already carry the words to a reader, so the first mate hears only the notes, files and pictures that went with them: an open-browser or saved sign-in button whose browser is gone at the press tells its crewmate, and Yes, and make it standing wakes the first mate with the whole choice once its write is sent.
  Merge anyway is the one button whose words reach both: the first mate in the carried-out choice, and the crewmate in the captain's override of its checks.
  A note's Done, Got it or Close sends them as the reply under the note, as its words go.
  A request's open-browser button that leaves the card docked beside the page answers nothing, so the field gets back what the press took and Return control sends them as a reply first (INF-4587); one whose browser is gone answers the card, and they go with that answer.
  A body script's own choice carries nothing from the field.
  A note's own button and every choice stay pressable while a note editor is open, and the press that closes that editor only queues its note (`pressQueuedNote`).
  A view reads its home's welcome (`thisMac.choiceAttachments`): against a home that does not list `choice-attachments` the buttons stay off while a file, picture or note waits, with "Send the file as a reply first" (`CARD_FILES_FIRST`) or "Send the notes as a reply first" at the row's left and on each button, as before, and any press there (an ended card's Close among them) sends only its words.
  The phone reads the same change from its computer's welcome and carries its photos and queued notes the same way, or waits with the same words, and its past card names what went (`docs/ios.md`, "Cards on the phone").
- **The name.**
  `anything_else` is the app's: the shape lint refuses an author's control or staged setting of that name, and a crewmate's `CARD_AUTHORING` says the app draws the field.
  The first mate's fixed context has no room for that sentence, so it reads the words by the written-in rule it already has.
- **Closing, revisions and past cards.**
  Putting a decision away retains its unsent field and picks without asking a question.
  A revision keeps the words, because they belong to the card's id; a restart keeps them where the first mate's computer keeps drafts ("Unsent picks follow you").
  A past card shows what went with its choice under its dimmed buttons: the words as one quiet line ("Sent with your choice:", `PAST_CARD_WORDS_LEAD`), the notes as a sent reply draws them, each picture as a thumbnail that opens in the picture viewer and each text file as a row with its name and size (`PastCard.carried`, left out for a reader whose hello does not list `choice-attachments`; `sent` and `files` need `sent-pictures` and `sent-files`, and a reader without them gets the pictures by name), and nothing when none went.

### Unsent picks follow you

The first mate's computer keeps each open card's unsent draft - the body's picks by question, the words in the card's own field and its queued notes - for every window that shows the card, the window on that computer included (INF-5446, the captain's ask: answers selected on a card show up on other devices too, like when the card is not finished).
A pick or the field's words in one window show in the others a moment later, and they are still there after either computer restarts.
Nothing in a draft is sent to anyone until the captain presses a button or sends a reply; no agent, published view, card record or export reads it.

- `CardDrafts` (`src/core/orchestrator/cardDrafts.ts`) is the one writer of `card_drafts`, one row per part: `answer:<name>`, `words` or `notes`, each with the draft revision that last changed it.
  The table's triggers delete a card's draft in the same write that resolves or removes the card, and a change for a card that is no longer open is refused (`closed`), so a draft never comes back after the card closes.
  A draft belongs to one opening of its card (`lifecycle`, the card's `lifecycleId`; none for a card written before openings were kept): a change that names another opening than the card's own is refused as closed, and a window takes no draft of another opening.
  A window drops the picks, words and notes it holds for a card whose opening changed, while it ran or since it last saved the card's draft, before the card's body draws, so the reopened card starts with none.
  A change whose answers would pass what a press may send, in size (`CARD_ANSWERS_MAX_BYTES`) or in questions (`CARD_MAX_ANSWERS`), is refused whole (`too-large`); the window sends it again only once it changes, and the card's other changes still go.
- A window reads every draft (`inf:cards:drafts`) once its stack has loaded, at each welcome, every return of its link included, and whenever its stack holds a card or an opening it did not hold before, and takes a live frame that came while that reading was on its way when the frame is newer.
  It takes no draft of a card its stack does not hold yet, since it cannot tell that draft's opening is the card's; the reading when the card arrives brings it.
  It sends what the captain changed (`inf:cards:draft`) once they pause for `DRAFT_QUIET_MS`, so words typed into the field never go key by key, even when a request comes back or a welcome arrives mid-pause; one request per card is in flight at a time, the newest change waiting behind it (`src/renderer/src/app/draftSync.ts`).
  A change undone while the one before it is on its way still goes, since the draft will hold the earlier change.
  Where the draft holds nothing for a question, only the captain's own answer goes: one changed from the card's proposal, one with words under Something else, or one the captain picked here, moving the question from no pick to a pick, so a pick of the recommended option goes though its answer reads unchanged (INF-6671); the body's first reading, with any default the author set, does not.
- Each change names the revision the window last took (`since`): a part another window changed after that keeps the newer value, and every other part takes the window's.
  A part changed here and not yet sent is never overwritten by another window's change; it goes next and is the later change.
  The answer to a change names each part it passed over because another window changed it after `since` (`passed`), so the window never reads another window's equal value as its own change having gone.
  A part changed while the first mate's computer is out of reach instead keeps the revision the window had then, through any answer that comes back meanwhile, unless that answer took this window's own value of the part; the window saves each part not yet sent, with the revision it goes against, the revision it last took and the card's opening, in its own storage beside its saved picks, so that pick goes on return, or after this window's restart, unless another window changed the same question meanwhile.
- A reply sent from a window or the phone takes the field whole and empties it, so the request that records the reply also empties the draft's words and notes at a new revision, and the picks stay (`CardDrafts.replied`, INF-12482).
  The window's own change emptying them goes only after its pause, so an app that quits within that pause would otherwise bring the sent words back into the field after its restart, where the card's next choice carries them again.
  A reply through the captain's command, or from a view whose hello does not list `card-drafts`, sends words typed elsewhere, so the draft keeps its words and notes.
- Every accepted change goes to every window as a live frame on `inf:cards:draft`, outside the journal (`docs/connection.md`, "Live pushes"), only to a window whose hello lists the `card-drafts` change.
- Another window's picks reach a body already on screen through the bridge's `fill` message, which sets each choice by name at once, even one that holds focus; a body born later takes them from the shell's draft, as a revision does.
  A change to a question being typed in - a text field or a Something else field holding focus in a focused window - waits until focus leaves it, and then shows only if the captain typed nothing there since it arrived; a later change replaces the one waiting, even one back to what the question shows.
  While it waits, the body's reading still shows the words typed before it arrived, and the window counts that reading as no change of its own, so however long the captain pauses there those words never go back over the waiting change (`src/renderer/src/app/draftSync.ts`).
  A preview's staged setting, live or at a birth (after a restart too), goes through the `apply` the preview staged it with, and a press sends only what the preview stages back, so it sends what the preview shows.
  While the captain types in one of the preview's own text fields, a live setting waits like a typed question, and any words typed there after it arrived drop it, even where the preview stages them only later.
  A preview that staged a setting with no `apply`, or whose `apply` refuses or fails on it, keeps what it shows and sends (`src/shared/plugins/frameFormScript.ts`).
  Another window's words wait the same way while this window's field holds focus in a focused window, and whatever waits goes when the card leaves the window.
- A window whose home lacks the `card-drafts` change keeps its picks and words to itself, as before.
- The phone follows the same rules, keeping what it changed out of reach in memory only (`docs/ios.md`, "Unsent picks on the phone").

## An answer task's card is its deliverable

On a task whose deliverable is an ANSWER (`WorkShape.deliverable`, Task B of the crew-posture rationalization; `docs/delivery-rigor.md`), the card is the whole shipment: the brief says so, the task commits nothing, and a card carrying a `settle` effect is refused at the boundary the way the personal workspace's is.
The captain's choice on it CLOSES the task `done/answered`, because the deliverable was produced and the captain answered it.
A card whose choice the crewmate goes on from rather than its answer, such as a consent before it uses something sensitive, is not the deliverable, and the crewmate declares it `continues` (INF-1226: INF-1220's "Allow signing on the Mac mini" closed its task before anything was signed).
The captain's choice on a `continues` card reaches the crewmate like a choice on any crewmate card, and the task goes on; the host reads only that declaration, never the card's words (`DeclaredCloses.closeAnsweredTask`).
`asking` is not that declaration: a planner declares its question card `asking`, and the captain's choice on it still closes the plan.
The declaration is optional and stored as `Card.continues` in `cards.continues`; a revision without it removes it.
A card that asks to send a kept write is never the deliverable either, whatever it declares.
Nor is a card that hands the captain the task's browser (`browser_handoff`, its attachment's `handoff`): its open-browser choice hands the browser over and the crewmate goes on from Return control, and any other choice on it reaches the crewmate (INF-1322: INF-1317's "Open browser and sign in" closed its read-only check and stopped the browser the captain had just taken).
`renderAnswerShapeSection` tells the crewmate which of its cards closes the task.
The minimize corner is presentation only: a decision or consent stays open, and a note is marked read without completing its task.
The host draws Done on the newest crewmate note marked `answering`, and in its task record, while that answer is ready and no reply awaits its author.
Done closes the answer task `done/answered`; the saved note supplies the same operation after a restart or after it was put away.
No timer completes a put-away answer, and its task remains Waiting on you with the answer's recorded age.
So the card carries the answer itself rather than a pointer to it: a builder spawned with `basis` naming that task receives this body verbatim, saved whole in a file its brief names, and any agent can read it back with the `tasks` query by key.

## Replying to a card

Every card is the head of a thread with its AUTHOR (`docs/card-threads.md`).
`CARD_REPLY` is the third constant in `cardContract.ts` and the third thing every persona includes exactly once: revise the card when the captain's words change what it should say (same id), answer in prose when nothing on it changes, and a reply is prose only and resolves nothing but its author's signed-off or settling line, a crewmate's or the first mate's on its own card (`docs/card-threads.md`, "Signing off" and "Settled by your reply").
A crewmate's `reply(card_id, text)` is the prose half; `emit_card` under the same id is the other, and the host puts one line in the thread when it lands, saying what the revision changed (`docs/card-threads.md`, "A revision's line").
Any first mate or crewmate may also write on a card it did not author, as itself (`docs/card-threads.md`, "Shared cards"): it reads the card with `tasks card`, revises it with `emit_card` and `expected_revision` or writes a reply alone, and its line ends a captain question only when `answers_message` names it, as the answerer's own line does.

## Closing a card

`close_card` WITHDRAWS a card of your own.
A note may be closed freely.
Close a decision only when the choice no longer applies.
Only the card's own author may close it: the first mate its own cards (`card-fm-…`), a crewmate the cards it emitted - the on-the-captain's-behalf close retired with the close rule (cards-as-threads phase 1).
When the first mate calls `close_card` on another author's card, the refusal says the captain ends a card with Decline or a choice, and the first mate passes their words to its author with `reply` (or revises it under its full id with `expected_revision`), or once its task has closed, tells the captain that Decline ends it.
Unknown ids fail loudly.
Prefer closing an obsolete card over stacking a correction, and prefer revising it over either.

### A card its author ended while the captain had seen it

The record ends a withdrawn card at once, whoever ended it: its row resolves, its gate lifts, its question counts as unanswered, and every reader in the crew reads it as closed (INF-3071).
When the captain had seen the card in its current lifecycle, and it was on the stage and not put aside, the stack keeps drawing it in its place, marked ended, until the captain closes it; one they never saw leaves as before.
`EndedCards` (`src/core/orchestrator/endedCards.ts`) holds those cards, saved on the resolved row's `ended_json` so a restart keeps them, and only `EndedCards.stack`, the stack the views read and are pushed, adds them; `CardService.snapshot` never does.
An ended card carries `ended` (who ended it, the reason, when and the thread's app line from `endedLineWords` in `src/shared/endedCard.ts`), no actions, a note's one button reading Close, and a corner that closes it too.
Close tells nobody: the past card still reads "Withdrawn by its author".
A reply under an ended card goes to its author, or to the first mate once its task has closed, as under an open card.
Its author answers it as under an open card: the first mate's turn names the card in its about line, its closing words land in the card's thread, a line naming the captain's message with `answers_message` answers it, and the answer check names the card by its title (`EndedCards.get` beside the open stack).
The ended card keeps no answer hold, since its row is resolved, so the captain's newest line under it, written after it ended and still unanswered, is what it waits on (`CardThreads.endedQuestion`).
A crewmate's wake for a reply typed under an ended card says it has ended, so the crewmate answers in the thread instead of showing the card again.
A crewmate's sign-off (`reply` with `signs_off`, `docs/card-threads.md` "Signing off") ends its answering card the same way, with no reason: `CardThreads.signOff` hands `CardService.resolve` its `ends`, so the crewmate's last line stays readable in the thread above the ended line.
A decision its author marked as settled by the captain's reply (`settles`, `docs/card-threads.md` "Settled by your reply") ends the same way, its ended line "Settled by your reply" with the author's words in place of the withdrawal's (`settledLineWords`).
`close_card`'s reason is the line the captain reads, so its parameter asks for one plain line written for them, and its answer says when the card stays up.

## A card places the gate

A card with actions is a captain decision, so it is on the record the way every captain decision is (the owner's call 3 on the primitives review, 2026-09-26: "every card with actions places the captain gate on its task; host cards file an operation task").
A card with actions and a task id - a crewmate's (`CrewmateCards.addCrewmateCard`), the first mate's (`addFirstmateCard`), or the host's own, including the stall card and the crewmate's sign-in card, which now carries its task - places the `captain` gate on that task with the card id as its ref, and a reviewer's question card places it on the builder it asks about too (`IdleLadder.syncCaptainGate`, INF-5004; `docs/task-graph.md` "Gates on active rows").
A host card with actions and no task files an open `operation` row gated on the card (`TaskService.capture.fileHostCardTask`), so it has a row for "waiting on you" to count.
A host card with no task that its owner says several tasks wait on, a Secrets card listing several tasks' uses, places the `captain` gate on each of them instead, counts as a card about each wherever `asksAbout` is read, and files no row (`TaskService.listedTasks`; `docs/secrets.md`, "Uses that wait together").
A note places nothing on its own; its crewmate places the gate by declaring `waiting_on_captain` in its report, naming the note (`docs/report-sort.md`).

A choice releases its gate with the action on the `card_resolved` event.
Putting a decision away preserves its gate, choices and in-session drafts, and sends no close steer or refusal.
The stall card follows the same rule; its rung 3 stays terminal.
No reader of whose turn it is finds a card by its id pattern any more - a card is found by its task.

## Work that closed without the captain's click

The captain's words on INF-547: "the tasks were done but i never got any update."
Started work that closes without the captain's click leaves them one card about it, and only their close takes it down.
A crewmate whose task merges on its own shows its merge card like any other task, and once the app authorizes the merge from it (INF-2744) the card keeps no actions and reads as a note: the same saved story, with its risk chart and the merge card's fact strip, and with no button or required actions (`CrewmateCards.addCrewmateCard` refuses a saved-story note on a task that asks first).
The captain's words on INF-1219: "it misses the radar chart, and also it's not clear that this was a change merged by itself."
The host opens that note with the merge line, written after the card lint: "Merges on its own", what happens next, and who set it, in the app's words from the setting (`pendingMergeLine`, `src/core/orchestrator/settleWords.ts`).
The captain's words on INF-2533: "we should probably not show the note card and wait for the final update with "merged on its own" already present".
So the note stays off the stack, on the window and the iPhone, until its merge has a result: it stays in its close-out wait while its task is open, still merges on its own, and its change has not merged (`CardService.release` asks `StoryNoteReads.holdsUntilMerge`, `src/core/orchestrator/storyNoteReads.ts`, which reads those typed facts and never the card's words), and a restart keeps it there.
The merge record alone owns that line and when the held note shows (INF-2678): the captain asked why the line was tied to how the task closed, and the plan they approved made the change's receipt its one owner.
The card stack redraws it in the same pass that keeps the fact strip current (`CardService.refreshSettleFacts`, on every task change and at start): once the receipt says merged (`currentReceipt`, `src/core/storage/changeProjection.ts`), `StoryNoteReads.mergedLineOf` draws the merged line from it - when, on its own or by the captain (a captain's own click is named on its review's receipt), the pull request linked, that the task continued when the merge kept it open, and the first mate's closing sentence when the close that merged recorded one (`receiptMergedLine`, `src/core/orchestrator/settleWords.ts`).
A later close that merged nothing leaves the line as the merge drew it.
A merge that kept the task open tells only of the notes made before it, and a local merge only of the version it landed, which it records as `landedHead`: a story note made after it, or revised under the same id for a later version of the same change, waits for its own merge with its pending line, since a revision keeps the note's first time.
A pull request merged past its story's version, such as outside the app after a later push, still tells its note, since a later story of a pull request needs a change of its own.
A local merge the captain let past its story's check landed a version its story does not name, so its note shows at the task's close.
So every way a merge happens reads the same: one that closes the task whichever card answered the captain's message, one that keeps it open, one made where the project lives, and one that came while the app was closed.
A note held for its merge shows once its receipt says merged, at the end of the settle that merged it (`SettleLocks` calls `CardService.releaseMerged`; the redraw itself runs on the task change seam, which writes no task), so its first showing already says it merged; a close shows it at the close (`CardService.releaseNotes`), a restart at the next start, and no second card goes up.
A close without a merge shows a kept note with its close line, so no note stays hidden after its task closes; the captain's cancel takes it down.
The first mate's closing sentence on merged work with such a note goes on the note's merged line only, the captain's pick on INF-2678's plan: for every close that counts as merging (merged, landed or released, `mergingClose`), `TaskClosing.placeOutcome` writes nothing else for it.
A merge a person made where the project lives reads merged on its own, since the receipt does not say who clicked there.
When only the captain can pass a hold on that merge, the first mate sets the task to ask first, and the crewmate turns the held note into its usual merge card under the same id, which shows at its close-out.
The note stays up and answers the captain's message, so no closing note goes up beside it.
A crewmate on the personal workspace shows what it built on a note marked answering, and the first mate's `finished` close keeps it (`docs/personal-panels.md`, "Report, commit, close").
Every close the first mate makes of started work carries its one sentence: `settle_task` takes a top-level `closing_sentence` for every mode but `answered`, `interrupt_crewmate` takes it for `cancel`, and both refuse such a close without one.
The sentence is a fact of the close (`closingSentence` in its timeline data).
Where it goes is one rule, at most one closing note for each of the captain's messages (`TaskClosing.placeOutcome`, `AskEnding.closingPlace`; `docs/task-capture.md`, "How a message ends"), after the one exception above: merged work whose story note carries the merge line takes the sentence on that line alone.

A card speaks only for its own task (INF-6115): the sentence is written only on a card of the task that closed, and a card the captain already chose on or closed never comes back to the stack (the captain's pick "Its own note").
- A card of the task that is up and answers the message takes the sentence as its close line (`closedLine`, or `mergedLine` after a merge).
- A decision of the task the captain already chose on stays down; when the work is dropped after all by someone else, the drop goes up on the task's own closing note.
  A note they closed never comes back and nothing goes up beside it: the close stays on the task's record and in Activity (INF-2718, the captain's pick "Refuse re-showing a closed note" after DOP-201's note came back with its "dropped" line).
- While other work of the message runs, or took the work over, nothing goes up (INF-1437).
- When the message's answer is a card of other work, that card keeps its words: a drop, merge or release goes up as the task's own note, not marked as the answer, and a finish puts up nothing.
- Otherwise the sentence goes up as the first mate's own note, marked as the answer and titled with the task's key and its outcome (`merged`, `released` or `dropped`), with the pull request linked after a merge.

A captain's click carries no sentence, an answer task's close takes none, and a task no crewmate started gets no note.
Work no message of the captain's covers gets a note only when it merges or releases and nothing of the task is on the stack.
It gets none once the captain closed or chose on the task's story or merge card, which was its one note (INF-2461, the captain's pick on INF-2442: "The card you clicked carries the merge or drop outcome, with no second note").
That card is one shaped as the work's outcome (`answersByShape`) or a crewmate card opening with a completion story's headings (`toldOutcome` in `src/core/orchestrator/taskClose.ts`); a note along the way the captain closed does not count.
The captain's words on INF-1467: "tasks the fleet decided to start that the captain didn't ask for should not report to the captain."
The first mate sets that mark when it starts work the captain did not ask for - a step of a sequence it runs, a helper another task needs, a crewmate's request, or work it starts unasked, including a crewmate's filing it starts (`update_task internal_step`, on open work before it starts); work started by the captain's message, card choice or schedule is theirs.
The app sets the same mark on each step it files when a merge card that listed it merges, since the captain asked for the change, not that step (`TaskDeliveries.activateAfterMergeSteps`, INF-4574).
A drop, cancel or finish of such work stays on the task's record and in Activity, and a merge or release still leaves its one note, because code reached the project without the captain's click, unless the captain already closed its story or merge card.
The crewmate on such a change is told to show the captain a card only for what only they can give - a merge click, a consent, a sign-in - or a note for something it found that they should see (`FLEET_STARTED_CHANGE_WORDS`, `src/core/orchestrator/crewStartedWords.ts`).
The crewmate on such an answer is told its report is the answer, for the first mate, and that a next move it recommends goes in that report, not on a card (`FLEET_STARTED_ANSWER_WORDS`, INF-4574).
The note has no actions, so it places no gate and nothing in the whose-turn sort reads it.
Activity's line for a drop the first mate made reads `Dropped:` and the same sentence (`droppedLine`), and an `update_task` drop's reason is that sentence too.

## Copy rules

Sentence case everywhere, factual tone, data in mono, no exclamation points, no emoji (design skill content fundamentals).

Five sentence habits (contract 4.58, FI3-542): one fact per sentence in at most 25 words; one name per thing, with the full name where two things share a number ("stable 1.4", "alpha 1.4-alpha.2"); the doer named ("I updated three tests"); the thing said literally, with no figure of speech; and three or more actions in a row as a numbered list.
The design skill's `copy/Vocabulary.prompt.md` ("How a line reads") is their home and says where they came from.
They are scored by hand on recorded cards (`clear_copy_share`, `docs/replay-harness.md`) and never linted.

A card about a change (INF-2326) says near its start whether people using the project will notice it, or whether it changes only how the project is built, checked or documented.
`CARD_AUTHORING` carries it to every card author, and the merge card's What changed section asks for that effect first.
The design skill's `copy/Vocabulary.prompt.md` ("A card about a change") is its home.
It is scored by hand on recorded cards (`change_effect_share`, `docs/replay-harness.md`).

The first mate and crew choose a card's words themselves, technical terms included: no served rule steers them off a technical name or asks them to explain one (`STRATEGY.md`).
`CARD_AUTHORING` keeps two word habits that match the app's own controls: file means the backlog and start means now or with its moment, offering both for each proposed task; and a key or a file path sits in mono.
The design skill's vocabulary governs the app's own words, not what the models write.

A time of day is the captain's local time (FI3-1006): `CARD_AUTHORING` tells both personas that every time they write for the captain, on a card, in a reply or in a report, is in the captain's time zone unless the captain asks for another, converted from UTC and never UTC alone.
They are told the zone: the first mate's context block carries `captain_time_zone` each turn, and a crewmate's prompt ends with the same fact, named when its session opens.
It is this Mac's zone with its offset from UTC at that moment, such as `America/Los_Angeles (UTC-07:00)` (`src/core/prompts/timeZone.ts`), so a model need not know the zone's daylight-saving rules.

Words for the captain are in the captain's language (INF-3674): `CARD_AUTHORING` tells both personas to write cards, replies and reports in the language the context names, unless the captain asks otherwise, and tells a crewmate that commits, pull requests, change stories, code and its comments, and the project's documents keep the project's own language.
The first mate's context block carries `captain_language` each turn, and a crewmate's prompt names the same language when its session opens, with a merge card's four headings in it when the catalog translates them (docs/i18n.md, "The crew's language").

Title and body must make sense with no prior conversation.
The captain is multi-tasking.
Name the work in plain language (what changed / what they are deciding), not only a PR number or SHA.
A finished code-work merge card uses Why / What changed / Before / After, with verification inside After and remaining work folded in details.
The checks, a review, the captain's override, the project, the PR link, the change's lines and a rigor level other than Default are the host's settle facts strip, so the body does not repeat them.
SHAs and job timings are optional detail, not the lead.
Decision options stay 2-3, sentence case; labels can stay short if the body already states the choice.

## A playable preview

An ask for a prototype, a mock-up or a try is a plan whose card carries a playable preview (FI3-872).
The sequences document's plan line says so, and the first mate core sends the ask there, so it lands as a read-only plan step: an answer task (`docs/sequences.md`).
Those two sentences are the only places the word prototype reaches the first mate; `CARD_AUTHORING` speaks of a preview.

A playable preview is a decision body that draws the thing being chosen with its own controls ("The preview is the decision" above).
Its settings ride a hidden named field or `inf.stage(name, value, apply)` as a compact JSON snapshot with stable names and units; `apply` sets the preview's controls to a snapshot from another window or a restart ("Unsent picks follow you").
The 4,096 UTF-8 bytes named in the authoring instructions are an authoring budget for that snapshot, not a limit shared with the other answers.
Controls update the preview and the card's unsent draft only: no author turn and no submission; the draft is kept on the first mate's computer and shown in every window like any pick ("Unsent picks follow you"), until a press or reply submits it.
The footer choices and author-directed replies submit the current settings.
A preview ships nothing: its author's scratch stays private in its working copy, and the author revises the same card as feedback arrives.
It closes like every plan card, with **Approve and build**, **Save and defer** and **Abandon** ("The handoff" below).

The click-to-send capture of contract 4.20 and before - a body button calling `inf.action("use-settings", value)` - is retired from the contract.
The path stays for cards already stored: the optional fourth `inf:cards:act` argument still carries a frame value (protocol 1.23.0), the core still bounds it and refuses frame-triggered effects, and the wake still quotes it as `Card action value (JSON)`.

## The handoff

`HANDOFF` is the fourth constant in `cardContract.ts` (contract v4.41): what a choice on a plan or investigation authorizes, who builds it, and what the builder starts from.
The host decides none of it - it records the closing choice and answers, verifies the basis and mints the brief - so the judgment is the agents'.
One source marks each passage's readers: the first mate's prompt (`FIRSTMATE_HANDOFF`), every crewmate's prompt (`CREWMATE_HANDOFF`), an answer task's answer-shape section (`ANSWER_HANDOFF`, what a planner acts on) and the basis section of a change built on an answer (`BASIS_HANDOFF`, what a builder acts on); a review's basis section names the change it reads and carries none of it.
A crewmate's prompt keeps only what every crewmate needs - the question-card flags, the steering limit and merge consent - and reads the planner's and builder's passages in the brief of the work that needs them (INF-6570's budget card, the captain's choice); the first mate reads every passage but those two briefs' crewmate-only steps.

- A ready plan for a product change offers **Approve and build** as its default, and a ready plan for an operation offers **Start the next step**, each beside **Save and defer** and **Abandon**; a plan with a preview offers the same three for a product change.
  Choosing that default queues the approved pieces with their prerequisites; the existing queue starts each when its blockers clear.
  A piece that includes a captain-only action starts normally, and its crewmate asks on a card when it reaches that action, without a separate filing hold.
  Queued means `when-ready`; Backlog means `on-request`, waiting for the captain's word, with no separate plan mark.
  Work the captain reserved to start personally, or moved back to Backlog after approval, stays there until fresh authorization; older approval cannot queue it again.
  A question card and a design-only exploration are declared facts on the card, not a reading of its sentences.
  The captain asks for changes by reply, so a plan card carries no revise button.
- **Save and defer** keeps the agreed plan and authorizes no build.
  In that turn the first mate reuses the plan's planned successor, or files one with `create_task` on request, titled "Build the saved plan: …", with the plan as `basis`, the implement constraint and the plan's original words; never a second, and with no card or reminder.
  The build waits in the Tasks backlog until the captain presses Start on its record (`docs/sequences.md`, "A plan saved for later").
  **Abandon** files nothing; either click closes the plan with its spec and answers kept, as every closing choice on an answer does.
- The captain's Start on a saved build, or the captain's words to build it, authorizes it, and its basis's Save and defer choice is not a refusal.
  The builder first checks the plan against the current code and asks one specific question on a card only when something the plan relied on changed or a question was left unanswered.
- The captain's **Approve and build** submits the current values, including unchanged defaults, and authorizes implementation, not merging; the captain's explicit build or ship words do the same, in a reply too, with no second approval.
  Selection, praise, finish/keep, dismissal, script-triggered actions, a preview's own report, settings capture and controls do not; feedback revises the preview.
- Before a plan card goes up, its planner checks the plan against what the project does now, work merged or under way on the same part (closed tasks included, found by several of the ask's words), and the captain's earlier choices there, in a few searches (INF-7851's approved plan).
  Every plan card folds the result in a closed part, its first folded part after the questions, whose summary reads "How this fits" in the captain's language, a few lines kept current on each revision: what already exists, each closest related task by key with its state, each earlier choice the plan keeps or changes, or the searches that found nothing (the captain's words on INF-7809's How this fits line: "this should be hidden in an expand").
  A finding that changes the captain's decision is in the open too: an ask already met leads the card, and a plan that would undo an earlier choice asks about it in its own question, naming the card where it was made.
  No host check reads the part, and the host never judges whether two pieces of work overlap; the plan fit evaluation shows whether a planner follows it (`docs/account-evaluation.md`).
- A planner never edits product code: on an approval by reply it reports the approval words and current settings with needs_firstmate, and the first mate starts a builder grounded on that answer.
- The first mate starts the builder without planning again, naming the answer's task as `basis`; the host carries its report, card, thread, choice and latest answers into the brief (`docs/sequences.md`).
- The latest submitted values supersede earlier ones; the builder records and acknowledges the resolved spec, product settings apart from demo-only ones, before product edits and without reopening approval.

Merge, discard, stronger-model and unrelated-work requests keep `CARD_REPLY`'s close-and-report-verbatim routing; merge permission is unchanged.
Until v4.40 the rule was restated in the first mate core, three `CARD_AUTHORING` paragraphs, `CARD_REPLY`, the sequences seed and the brief's basis section, in three vocabularies (audit FI3-377).
`piResources.test.ts` pins that every persona carries its reader’s text once, that the answer-shape and basis sections each carry their part once and nothing else of it, and that no tool description repeats a sentence of it, and checks that each fact still reaches every agent that acts on it.

Whether a first mate acts on it is scored on recordings: the replay gate's `approval_handoff_share` counts the builders grounded on a plan that the first mate's answer to a hand-labelled captain choice started, starting from the real FI3-309 to FI3-310 session (`docs/replay-harness.md`, "The plan-to-build handoff").
A recording keeps the judgment it was made with, so a new text is measured on a new recording or by the account evaluation (`docs/account-evaluation.md`).
Save and defer has no recording yet, so the approval-handoff evaluation's `save-and-defer` case measures it: no start, and one build planned on request with the plan as its basis (`docs/replay-harness.md`).

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- Card rule (product): a card is allowed only when work cannot move forward without a captain decision or the captain cannot move forward without seeing that fact; forbid all progress, CI-wait, and status cards (they belong in the feed).
  A card that implies a next step is a decision with that step as its `default`; on any card carrying a settle effect the host appends the checks' state, a review, the captain's override, the project, the proposed change, its lines and a rigor level other than Default as the fact strip (`SettleFacts.strip`, v2.0 ruling D4, a status line since INF-3709's plan), so bodies never repeat them and the lint asks for none of them; a revision keeps the replaced version in `card_revisions` (migration 24).
  `keepsOpen` is retired (orchestrator contract v4.65, `src/core/prompts/contract-revisions/README.md`): no prompt or tool description offers it and `emit_card` refuses it; migration 73 removes the old actions from open cards before the click path is removed.
  A card carries exactly the actions its author declares (cards/tasks/agents P0, captain rulings D1-D8): no automatic Later, no park; a deferral is an action the author offers, and a Not until choice (above) is the one the host brings back.
  The ONE exception is the merge card (contract v3.6, captain lock 3; INF-2744): a crewmate declares a `merge` action and the host replaces every merge and settle action on that card with the merge labelled for the posture plus the danger discard or Not now, leaving the author's other actions untouched - the labels and the count were facts the host held and an agent was transcribing, and `confirm` is deliberately not host-set, because it is a claim about the body and auto-confirming would destroy unlanded work without the captain choosing.
  The only host-authored cards are the agent-down set (`card-auth-*`, the paused seat's cards - `card-fm-no-headroom` titled per class (a spent allowance's leads with "Keep going on credits", host op `keep-going-on-credits`, when credits are available and the switch is off, and otherwise with "Recheck allowance", host op `try-again`), `card-fm-refused` "<provider> is not answering your first mate right now" with "Try <provider> again" (host op `try-again`) and "Open settings", the flagship-move card, and `card-fm-move-back` "Move your first mate back to <provider>?"
  (W1 S9, `docs/architecture.md` §16.8; a refused card never says signing in again clears it) - `card-fm-quiet`, the first mate failure card, and `card-fm-pictures-unread` "Your first mate's model cannot read pictures" with "Move to <model>" (host op `move-flagship` naming the model; `docs/inbox.md` "Pictures ride the row by reference") or "Open settings"), `card-forge-<host>` (a sign-in where projects live that the host refused), `card-ask-<message>` - the answer-delivery notice (`docs/task-capture.md` "Answer delivery": "Your first mate may have missed your message", the captain's own words escaped in a lit quote with when they sent it and one typed reason, with Ask again and Leave it), `card-project-setup-<project>` and `card-project-setup-batch-<hash>` - the setup cards a first mate proposal puts up (`docs/fleet.md` "Asking the first mate to add a project": "Add <name> as a project?" with Add project for one project, or "Add N projects?" with Add projects for 2 to 24 projects, reading the card's own answers, and Not now; only that button declines, while the minus keeps the offer pending), and `card-stall-<task>` - the idle ladder's rung 3 (captain decision 2026-09-26, `docs/report-sort.md` "The idle ladder"): after two wakes about a stuck crewmate went ignored the work cannot move without the captain, so the host raises one card with Nudge, Back to backlog and Discard, and a reply row the first mate answers (`docs/card-threads.md`, "Who answers a card"), `card-credits-offer-<account>` - the crew's run-out card (`docs/quota.md` "Keep going on credits"): an account whose allowance is spent while its provider says credits are available, with Keep going on credits (host op `keep-going-on-credits`), raised once per account until its allowance answers again, and `card-next-move-<task>` - the next-move check's card (INF-3846, `docs/report-sort.md` "The next-move check"): a part of begun work that still waits for a start after the first mate was told, with Start it (host op `start-task`) and Leave it, and a reply row the first mate answers, and `card-last-part-<task>` - the host's decision on a part the captain stopped that is left as its parent's last open part (INF-6663, `docs/report-sort.md` "The last part the captain stopped"): one title for every such part, a figure of the parent and its parts, Start now (host op `start-task`) and Keep it waiting, and a reply row the first mate answers; every other host moment - a refused settle, a dead gate, a reasoning wait, a quiet crewmate, a steer past its budget - is a feed line plus one `[fm-op]` wake.
  Every host card takes a reply: its builder names who answers it, or `CardService.put` names the first mate; the cards shown while the first mate is down take one too, kept until it is back, and only a saved welcome card from an earlier install is marked as taking none (`docs/card-threads.md`, "Who answers a card").
  One card shape on the wire (cards/tasks/agents P1, ruling D1 a): `cardSchema` is strict with no `kind` and carries `author` (crewmate | firstmate | host); the chip is derived (`cardPresentation`: actions = decision, host author = attention, none = note) and the store's `kind` column is history (new rows write `card`).
  An action's `effect` is the only host semantics - `settle {merge|discard}` (merge resolved by the task's posture in `mergeModeFor`, so no agent learns merge-pr from land), `open {settings|subscriptions}` (and `open {browser}` on a crewmate's request card, `docs/task-browser.md` "Asking for help"), and the host's own `host` ops on the agent-down cards - and `CardActions.act` dispatches on it, never on an action id; an agent card's action with no effect is a reply to its author, while a host alert's effect-free Keep waiting closes that alert without steering an author.
  There is no author-supplied Keep button because the minus puts the card aside without ending work.
  A card body has NO sanitizer (captain decision 2026-09-15, direction C; review in `docs/live-prototype-security.md`, authoring in `docs/card-authoring.md`): it renders verbatim and the boundary is the sandbox, the frame CSP (`default-src 'none'`, every script by hash, `img-src data: app-frame:` - the body's own pictures and the host's verified copies) and the host's bridge validation - measured end to end by `tests/e2e/card-containment.spec.ts`, which is the corpus the deleted allowlists used to be tested against.
  Never reintroduce a tag/attribute/CSS allowlist: it degraded honest markup and stopped nothing, since a body runs its own script anyway.
  Tokens and helper classes are an authoring PREFERENCE the prompts ask for, never a filter.
  The one thing the removal ADDED is the effect gate: an action carrying an effect is never declared to the body's frame (`bridgeActionIds`), so only the captain's click on host chrome settles a task.
  Migration 29 stamped `cards.author` by id pattern and rewrote every OPEN card's reserved ids into effects (`migrateLegacyActions`, logged in `card_effect_backfill`; closed rows untouched); the replay engine translates recorded reserved ids the same way, and `fake_merge_buttons` counts a merge-shaped action with no settle effect.
- Card pictures by reference (card pictures phase 2 of the locked plan `fm3000-card-images-proposal-s1`; `docs/card-authoring.md` "What contains a body" is the one home): a picture is an `<img src="<working-copy path>" alt>` in the body and `emit_card` has no `images` parameter.
  `verifyCardImages` (`src/core/pi/cardImages.ts`) verifies each (PNG, JPEG or WebP, 8 MB each, 64 MB a card, no count cap), copies it to `crewmates/<taskId>/cards/<taskId>-<32 hex>.<ext>`, rewrites only `src`/`width`/`height`, and hands `cards.pictures` (migration 41) to the row; the frame scheme's `images` host serves those names alone (`@shared/cardPictures` mints and parses them).
  A group is `figure.inf-pictures`, laid out by `FRAME_BASE_STYLE` alone so a `data:` group looks the same.
  `src/core/pi/cardImages.test.ts` binds the copy and the rewrite, and `tests/browser/card-picture-fit.test.tsx` a picture shown whole in its card.
  Phase 3, the viewer: the bridge's `image` message (any `<img>` click, or a group's `+N` tile) carries the clicked index and every picture of the body, in reading order; `viewablePictures` admits only the host's minted copies, `data:` rasters and the bridge's own diagrams (INF-3107); `design/cards/PictureViewer.tsx` (design skill `PictureViewer.prompt.md`) is window-wide host chrome whose keys are a window capture listener, so they never reach the stack or the shell's Escape; `tests/e2e/card-pictures.spec.ts` is its binding test.

When a crewmate must put its own change in before the rest can proceed, an intermediate card cannot do that: it lists the rest as after-merge steps on its change's story, and the merge card draws them under "After merging, the crew starts", at the end of its body ("After-merge steps", `docs/task-graph.md`).
The list is optional; a card with nothing to continue lists nothing.
Only the ordinary merge card puts that change in, and its merge files each step as a task that starts on its own.
If a later landing belongs to no task, the continuation may ask once for that outside change with an effect-free plain-reply button.

## Editable card body files (contract v4.49)

Crewmates are asked to write every card body as a UTF-8 HTML file in `crewmates/<taskId>/card-bodies/`, beside the evidence folder and outside the working copy.
The host names this folder in both runtimes' instructions.
`emit_card` takes exactly one of `body_file` or inline `body`; inline bodies are still accepted.
`body_file` may be absolute or relative to that task's body folder.
Real paths (including symlinks) must stay inside it, and the file must be regular and UTF-8.
The existing 65,536-character limit applies after reading; encoded reads are also bounded.

Showing remains explicit: the author writes or edits the file, then calls `emit_card` with its title, actions and stable id.
No watcher publishes unfinished edits.
The app snapshots the file at the call, then runs the unchanged picture verification, lint and card-service checks, persisting the resolved HTML rather than a live file reference.
A refusal leaves the file available to edit and retry.
Pictures named in the file are still relative to the working copy or absolute inside evidence, not relative to the body file.
`card-bodies` is separate from `cards`, the host's verified picture copies.
The first mate has no file tools and keeps a required inline body.

This is piece 1 of the accepted FI3-472 plan; pieces 2 and 3 are the next section.

## What changed since you looked

Pieces 2 and 3 of the accepted FI3-472 plan (the captain's settings: change bars, compared with the version last seen, removed parts counted only).
A revised card says what is new to the captain, and the author marks nothing: the host compares the two versions itself.
The visual rules are the design skill's (`components/cards/ResponseCard.prompt.md`, the revised line).

- **Seen.**
  An updated window reports the exact released update only after its body draws while the window is visible and focused (`inf:cards:seen-update`, `useSeenReport`; focus inside a card's own frame counts) and someone is at the computer (INF-7038's plan, Part 1; `reportWhileHere`).
  Someone is there while no away reason holds (`docs/ambient-music.md`, "When nobody is at the computer") and the keyboard or mouse was touched in the 10 seconds before the update drew or at any time since: a key or the pointer in the window counts at once, and every other touch through the system's idle time (`inf:window:idle`, `powerMonitor.getSystemIdleTime`), asked every 2 seconds while a report waits.
  A change to presence or to the window's front starts the reading again from that moment, so a card drawn while locked is reported after the unlock, and one drawn on an untouched computer at the next touch, if it is still drawn in front.
  A computer that cannot tell (`watched` false: Linux, or an isolated run unless `INFINITARY_PRESENCE=system`) reports as soon as the body draws in front.
  The window coming back to the front with the focus inside a card's frame gives the page no focus of its own, so the report also reads the window again when a frame's bridge says its window gained or lost the focus (`focused`, `docs/ui-plugins.md` "Focus and the frames").
  A sighting the home did not take goes again while the same update stays drawn in front with someone there (`docs/renderer.md`); a view that reads only sends none, as the home refuses them.
  When the shown card is the only new one, a press on its "1 new" sends its sighting at once with none of the conditions above, the press itself saying someone is there (design skill `CardStack`).
  `CardService.seenUpdate` deduplicates the exact identifier, rejects stale reports and broadcasts the shared current-update mark without moving or hiding a card.
  The same sighting retains its offer for revision comparisons; an older home uses the unchanged two-argument `inf:cards:seen` path and local unread fallback (`docs/card-evidence.md`).
- **Compared with what.**
  The version on the stage is compared with the newest version seen on the card's lifecycle other than itself.
  Revisions that land while the window is away accumulate into one comparison; seeing the new version does not move it, so the marks stay until the next revision or until the card leaves.
  A card never seen before it was revised is simply new, and a card that left and came back under the same id starts a new lifecycle with nothing seen.
  A crewmate's revision is compared when it reaches the stage at its close-out, as everything on a card is.
- **Part by part.**
  `cardParts` (`src/core/orchestrator/cardChanges.ts`) reads a body through htmlparser2, the shape lint's parser: a part is the outermost paragraph (`p`, `pre`, `blockquote`), list item (`li`, `dt`, `dd`), table row, figure (`figure`, or a lone `img`, `svg`, `canvas`, `picture`) or question (`fieldset`, `label`, a `role="group"` or `radiogroup` container).
  Headings, containers and bare text only hold parts.
  Two parts match when their markup does - tag names, attributes in any order, text with whitespace collapsed - as a multiset, so a part that only moved is not new.
  The name of a host picture copy (a fresh random name on every call), the host's fact strip and follow-up rows, and a plan card's Critique line and button (`docs/delivery-rigor.md`, "Critiquing a plan") are ignored.
- **What the captain sees.**
  The snapshot carries `Card.changes`: when the shown version was written, how many parts are new and how many of the seen version's parts are gone, and where each new part starts in the body.
  The card's head draws "Revised 14:02 · 2 parts new · 1 removed" under the title; the body's frame draws a 2 px accent bar beside each new part, in a gutter it borrows from the card's padding so the text does not move (`cardBodyMarkup`, `CARD_CHANGES_STYLE`).
  More than half the parts new reads "Rewritten 14:02" with no bars; a preview (a body with its own style sheet, canvas, or a script outside every figure) gets the line and no bars.
  A figure that moves by its own script is a part like any other, and the mount path draws its bars as srcdoc does; a change to the script alone is no change.
  A change only to the title or the buttons gets the line alone, and a change only to what the host itself rewrites gets nothing.
- **What the crewmate is told (FI3-627).**
  The captain's reply is best met by editing only the parts the captain's words changed, so the comparison above can mark them; the `body_file` parameter, which the card body folder note points to, nudges toward that and allows a full rewrite when the answer itself changed shape (the opening sentence then says what changed).
  It is a nudge, never a rule.
  When a crewmate revises a card the captain has seen, the `emit_card` result also carries the app's own count (`CardService.revisionChanges`, the same comparison against the newest seen version, read on the newest write instead of the stage's): parts new and removed, and "Rewritten" with no change bars when over half is new.
  A preview gets the counts only, a card never seen gets none, and nothing is refused.
  The author may redo a needless rewrite as edits before it closes out, while the captain has not been shown the card.
- **Nothing else.**
  No new table, no setting and no previous-version switch; when a card reaches the stage, its checks, pictures and size limit are unchanged.
  `CardService.snapshot` works the comparison out once per shown version.

Tests: `src/core/orchestrator/cardChanges.test.ts` (parts, matching, the rewrite threshold, pictures, facts, previews, a moving figure), `cardEvidence.test.ts` "what changed since the captain looked" (accumulation, stale looks, a crewmate's close-out, restart and a card leaving), `src/renderer/src/cards/revisedLine.test.ts`, `prototypeSrcdoc.test.ts`, and the journeys `tests/e2e/card-changes.spec.ts` (a first mate card through a small revision, a reload, two revisions while the window is away, a rewrite, a preview and a figure that moves on a press, with the bars measured beside their parts and the text unmoved) and `tests/e2e/card-body-file.spec.ts` (a crewmate's file-backed revision marks its one new paragraph).

## Since the card you saw

INF-3715, the captain's direction A on its plan: the crewmate writes, the app hands over the facts.
A merge card that comes back after the captain saw an earlier one opens with a quick summary, in the crewmate's own words, of what changed since then.
The marks above compare revisions of one card lifecycle; this compares merge cards of one change across lifecycles, versions and story revisions.

- **What the app keeps.**
  When the window reports a version seen and that version is a merge offer of the task's own change (`TaskDelivery.completionOffers`), the task keeps `TaskDelivery.seenMerge`: the card, the offer, when it was seen, the version and story revision it offered, and the lines the strip showed (`changeLines`, only while read at that version).
  Both sighting reports keep it, today's report of the drawn update (`CardService.seenUpdate`) and the older report of the offer (`CardService.seen`), through one writer (`CardService.keepSeenMerge`), so neither report can leave it out.
  The captain's own click on that card keeps it too, even with no sighting before it, and replaces a sighting of the same version: the merge as `approved`, any other button, such as Not now or Review carefully, as `chose` with its label, and the click's time (`SeenMerge.act`).
  It is its own record because the completion offers keep only the newest few.
- **What the crewmate is told.**
  A merge card of the task's own change at another version or story revision than the one seen hands its crewmate the facts in the `emit_card` answer: what the captain last did on the earlier card and when, its version, story revision and lines, and this card's (`sinceSeenNotice`, `src/core/orchestrator/sinceSeen.ts`).
  The answer asks for the summary by showing the card again with the same id and `since_seen`.
  A crewmate's card waits off the stage until its turn ends, so the revision reaches the captain first.
- **What the captain sees.**
  The host draws `since_seen` first in the body, above the story, under its own label naming the captain's last act on the earlier card and when (`.inf-since-seen`, an `h6` label and the words as plain paragraphs).
  The label is "You approved an earlier version · Nov 18, 4:50 PM" after their merge click, "You chose “Not now” · Nov 18, 4:50 PM" after another button, and "Since the card you saw · Nov 18, 4:50 PM" after a sighting alone (`sinceSeenSaid`); it is a saved fact, worded where the card is drawn (`docs/i18n.md`, "Saved facts").
  A returning merge card with no summary still opens with the label alone, so the captain reads that it came back, and the answer still asks its crewmate for the summary.
  The summary rides only on the card: the saved story, the pull request description and the merge's message never hold it.
- **What it leaves alone.**
  The `since_seen` parameter's description is the whole guidance: what the summary is for and who reads it, with no sections, length or required items.
  The app judges nothing about the growth and refuses nothing: a merge card without a summary still goes up, and a summary on a card with no earlier merge card the captain saw is left out with a word in the answer.
  A crewmate on a computer that runs work sends `sinceSeen` home with its merge card.

Tests: `src/core/orchestrator/sinceSeen.test.ts` (INF-3566's replay: seen at +1,366, shown again at +4,562, through both sighting reports; INF-4801's approval that came back; a Not now with no sighting), `src/core/pi/cardTool.test.ts`, `src/core/helper/sessionHostCardFiles.test.ts`, and the journey `tests/e2e/merge-card-since-seen.spec.ts` (the window's own sighting and the captain's own Not now, each followed by the card coming back with its summary).

## The You asked line

Piece 1 of INF-1610 (the captain's Approve and build on the plan for robust answer delivery): every card about one of the captain's messages shows that message under its title, on the desktop and the phone.
INF-2326 makes the line say where the card's work came from when that was an automation, a click or another task.
The visual rules are the design skill's (`components/cards/ResponseCard.prompt.md`, "The You asked line").

- **From the saved message, never the card's words.**
  The snapshot carries `Card.asked`, which `CardService.snapshot` reads through the card's task (the task it names, or the one it was raised on) with `TaskService.capture.originAbout` (`src/core/tasks/taskOrigin.ts`).
  A first mate card reads it from its own record, the question or decision task it filed, never from the task its buttons act on (INF-2714), so a decision on a task's own work shows no line.
  It is never saved on the card, and a crewmate's Why, however it is written, changes nothing about the line.
- **Where the work came from, nearest first (INF-2326).**
  The walk goes out from the card's task, each task before any task one step further away: the work it took over (the task it replaced, retried at a stronger model or branched from, tried ahead of the task itself), its parent, its plan (basis), and the task it follows up (discovered from, or whose report it was filed after).
  It stops at the first origin:
  1. The captain's message that filed or started the task reads "You asked · time" with their words in the grey bubble.
     So do the captain's words a crewmate's report passed on, for work filed from that report: "You asked · the time they typed them", counting the tasks back to the task whose card or Crewmate tab held them (INF-3202).
     When that message was typed under a card (`typed_card_id` and `typed_line`), or reached through a "started from your reply under a card" note (`recordStartedFromCard`, which resolves to that typed message or else to the reply's own text and time in the card's thread without reopening a closed message's thread, INF-9278), the line reads "You replied on “card title” · time" (or "You replied · time" when no saved title exists), with the reply's words in the bubble.
  2. An automation that filed it reads "Run by an automation · time" with the automation's name and no bubble, never its setup words.
  3. A card click it was filed from reads "You chose on “card title” · time", naming the card the click was on (INF-2744), with the button's words and anything the captain wrote with it in the bubble.
     Both "You replied on" and "You chose on" lines carry the source card's id (`CardAsked.cardId`), so clicking or activating the label with the keyboard on desktop, or tapping it on iPhone and iPad, brings that card forward (or opens it as a past card whose Hide returns to the current card).
     With no origin anywhere, a message of the captain's aimed at that work alone reads "You said · time"; with nothing of theirs, the line reads "From INF-2081" with that task's title and no bubble.
     A source on another task adds "· through N tasks" to the label.
  4. The walk reads no task beyond a change the first mate marked its own (`shape.internal_step` on a change, the mark that tells its crewmate "the captain did not ask for it"), since no message of the captain's started it (INF-3653).
     With no origin saved on that change itself, its cards, and those of its parts, read "From" the task it came from, such as the task whose report it was filed after.
     An answer step of a sequence carries the same mark and still reads the captain's message it answers.
     A step the app filed when a merge card that listed it merged carries the mark too, and its walk goes on to the merged task's origin, since the captain's merge click started it (`filedAtMerge` in `src/core/tasks/taskOrigin.ts`, INF-4574).
     The merge's link says whether it filed the task or set one that already existed to start (`TaskGraph.mergesThatFiled`, INF-5647), so an existing task keeps its own line even when the merge linked it in the millisecond it was filed.
     A message whose only effect on a task was a merge or other settle, an interruption, or a sweep across several tasks it did not file or start is never quoted.
  5. The walk names, and never quotes, the task a crewmate found a follow-up on (`file_followup`, the `discovered-from` link a crewmate writes, `foundOn` in `src/core/tasks/taskOrigin.ts`, INF-10811): a follow-up records a defect or risk found outside that task's work, so the message that started that work never asked for it, as a message's own work leaves a crewmate's follow-ups out (`docs/task-capture.md`, "How a message ends").
     With no origin saved on the follow-up itself and no message aimed at it alone, its cards read "From" the task it was found on, even when the first mate started it on that task's report.
     A program a crewmate started is part of its own work, which waits on it, so the program and its parts still read the message that started the crewmate's task; so does a takeover branched from the task it continues, through the work it took over.
- **What the app saves.**
  Each `ask` event says whether its message filed or started the task (`starts`): `spawn_crewmate`, `create_task`, a start through `update_task`, a card or operation the first mate filed for it, and the host's fallback question.
  An event saved before `starts` counts when `spawn_crewmate` or `create_task` attached it, or when it was the message's first task and a card the first mate filed or the fallback attached it.
  A task the first mate files or starts while answering an automation run, a card click or a crewmate's report, with no message of the captain's, saves that origin on a `note` event (`TaskService.capture.saveOrigin`): the automation's id, its name as it ran and the run's number, since a one-time automation leaves Settings and runs are kept only 30 days; the card, the button's words and what was written; or the reporting task, whose own origin the line reads, with the automation run that task came from kept beside it (`RUN_NOTE_KEY`), which rule notes and the run's history read and the line does not.
  Each part `start_plan` files from an approved plan saves the captain's click that closed the plan card as its own origin, in the filing's write (`startApprovedPlan` in `src/core/orchestrator/planStarts.ts`, INF-9788 finding 1), so a part's cards read "You chose on" the plan card instead of walking up to the plan's older ask; a dismissal, a declining choice or the app's own choice under Decision cards saves none.
  A turn serving a notice about a task an automation run led to offers that run as its origin, unless the notice tells of the captain's own Start (`turnOriginOf`).
  A crewmate's report names where the captain typed the words it passes on with `captain_words_from`: a card of its own task by id, or `crewmate-tab` (INF-3202).
  The host reads the captain's newest words there with when they were typed, through the reader an override citation uses (`CaptainOverrides.relayedCaptainWords`), keeps them on the report's event and in its wake's `captainWords`, and refuses a card on another task or one with none of the captain's words.
  Work filed from that report keeps those words and their time with its reporting task, and the line quotes them instead of reading on to the reporting task's own origin; a report that names none leads on to it as before.
  When one turn read several (a run, a notice about work that same run led to and a word-less report of such work count as one, the report kept as the origin with the run beside it), the first mate names the one it answers with `origin` on `spawn_crewmate` or `create_task`, and the host refuses a name the turn did not read; with several and none named it saves none, except that a filing answering no captain message after the turn read more than one automation run, a word-less report's run counted, is refused with each run named, so the work keeps its automation and its notes (INF-6250).
  A filing that names an `origin` saves it even when a message of the captain's was read in the same turn, and one that names neither while the turn read a message and an automation's run is refused, so the line never names a message the work did not answer (INF-8162).
  A run is named by its automation's id, or by that id and its number (`r-intake#41`, `runSelector`), and a notice about work it led to also by that task's id or key; an automation's id two read runs share names neither, and the refusal names each by its number, or a run saved before runs had numbers, or a report's, by the key of the task its notice or report is about (`AskCapture.runNames`).
  The host never guesses an origin from timing, and tasks filed before the change are not filled in afterwards.
- **A long message.**
  The grey bubble shows the start of the message, cut after two lines with an ellipsis; clicking or tapping the bubble opens the whole of it with its paragraphs, and again folds it.
  No separate Show all or Show less link is drawn.
  Only a bubble whose words are cut becomes a control; on desktop it takes Tab focus and Enter or Space.
  `QuestionBubble` and `PhoneQuestionBubble` own this behavior for the asked line.
  A message with only pictures reads "A picture".
- **The answering mark.**
  An author declares `answering` on the card that answers the captain's message it is about: the outcome of the work they asked for, or the first mate's own answer.
  The mark is optional and stored as `Card.answering` in `cards.answering`; a revision without it removes it.
  The captain's acceptance of a marked card ends the message's wait on it (`docs/task-capture.md`, "How a message ends").

Tests: `taskService.capture.test.ts` "finds the captain's message a task's cards are about through the task graph", `taskOrigin.test.ts` (one chain per real card INF-2299 replayed, INF-3650's first-mate-started change, INF-9444's crewmate follow-up with every chain of up to three hops across one, and replies typed under a card), `turnOrigins.test.ts`, `firstmateAgent.capture.test.ts` "saves the automation run or report a filing answered as the work's origin" and "keeps the captain's words a report passed on as the origin of work filed from it", `captainOverrides.test.ts` "reads the words a report passes on with when they were typed, and refuses where there are none", `crewTurns.whoseTurn.test.ts` "keeps the captain's approval words a relay names, with when he typed them", `cardService.test.ts` "puts the captain's message on each card about it", `cardTool.test.ts` "carries the answering mark", `src/renderer/src/cards/askedWords.test.ts`, the browser test `tests/browser/card-asked-line.test.tsx` (a short message whole, a long one in two lines that opens from the keyboard with its paragraphs and folds again, then an automation, a click opening a closed source card, a reply naming and opening a live source card by keyboard, and a task), the phone's `CardValuesTests` and `PhoneJourney`'s asked line.

## The model in a first mate card header

A card the first mate writes through `emit_card` names the model behind that version, with its applied reasoning level when the session knows it.
A revision with new content gets the writing request's facts; a thread reply, a preference change or a refresh does not change them.
The live card and its saved offer keep the same facts when a window reconnects or the app restarts.
A reopened past card shows the last-seen offer’s writer above the title, outside the past strip.
Older cards, host-generated notices and a card the first mate merely relays get no new label.

## The Quick answer mark

INF-4344, the captain's direction C on INF-4341's plan for more useful quick answers: a quick answer's card says it is quick, and its own closing line says what Look deeper adds.
The visual rules are the design skill's (`components/cards/ResponseCard.prompt.md`, the Quick answer mark).

- **From the task's kind, never the card's words.**
  The snapshot carries `Card.quick` on a crewmate's card whose task `isQuickAnswer` (retrieval, and not an internal step), read by `CardService.snapshot` from the task's recorded shape and never stored on the card.
  A first mate card, the app's own card and a card from any other kind of task carry none.
- **Where it shows.**
  The desktop's card head draws it right after the kind chip (`ResponseCard`'s `quick`), and the phone's card head right after its kind label.
  A past card's own strip draws no model chip and no mark.
- **What the crewmate writes.**
  The quick crewmate's brief (`renderAnswerShapeSection`) asks for the answer in the card's first sentence, a closing line beginning "Quick answer." when the answer stops short, and no card at all when its sources hold no meaningful answer, which goes to the first mate as a report and starts research at once.

Tests: `cardService.test.ts` "marks a crewmate's card from a quick answer task, and no research or step card", `ResponseCard.test.tsx` "draws the Quick answer mark after the kind chip only on a quick answer's card", `intentBrief.test.ts` "a quick answer's instructions".

## Revision links in the thread

Each revised thread line keeps links for that revision alone, comparing its saved offer with its immediate predecessor, separately from the since-last-seen line and bars above.
The author need not mark changes or supply selectors.
Keeping unique heading or section ids stable helps older links find their current areas; otherwise the host uses an unambiguous unchanged heading path and never guesses.
Every new list releases at the author's close-out, and an older link navigates the current card rather than a historical copy.
`docs/card-threads.md` owns persistence, matching, unavailable targets and navigation.


## Declared continuity

The `emit_card` description tells both authors to leave `holds_place` unset unless the use case requires continuous attention on the card.
An author may set `holds_place: true` for such an interactive card so it comes forward when it arrives; every card keeps its place across thread replies (INF-770), and every choice still closes it immediately, with no waiting drawing.
Each newly arriving marked card comes forward, even over another card, including a closed stable id raised again by its author, which after the captain's choice comes back only as a note, and never when it was a note the captain closed (`docs/card-threads.md`).
A revision or a thread answer does not bring a card forward after the captain paged away.
Nor does an arrival while the captain types in the shown card: on the Mac while focus rests in one of its text fields or in its frame, on a phone while a text box in it holds the keyboard.
The marked card then waits as new, one page away, as an unmarked arrival does.
The declaration is optional and stored as `Card.holdsPlace`; a revision without it removes it, and unmarked cards are unchanged.
This is generic card behavior, not a lesson type or a new action effect.

## Required actions after merging

New merge cards declare `required_actions`, including an empty list when none exist (`docs/required-actions.md`).
The host draws their action, target and consequence at the end of the card's body, where they scroll with it, before the crew's after-merge steps.
A declaration grants no execution permission; a successful merge creates durable captain confirmation records, not crewmate continuations.

## Review finding attribution

An independent reviewer puts its ask-user findings to the captain on its own decision card (INF-4338, direction D); the host labels any decision card from an independent review Review finding.
It asks only a real tradeoff, and each question but a plain yes-or-no approval carries a tradeoff table of it, which the app draws as a chart (The tradeoff chart, above): one row per option, as built included, one column per product-level heading where the options differ, and a high, medium or low level in every cell; the reviewer's rules add only that the table is required with the as-built row, and the shared card rules say the rest (`REVIEW_CARD_RULES`; `docs/delivery-rigor.md`, "Findings and blocked").
Findings it settled itself are listed in a fold, and again on the builder's merge card.
Its head names the review task, as every crewmate card's does, and the card's strip beside the buttons names the builder's change alone - its project, change, lines and care - with none of its states (`taskFactsPartOf`, `src/shared/cards.ts`).
The checks, their causes and the review's own verdict bear on the merge, so they stay on the builder's merge card and never pull the eye from the card's question.
The captain's choice goes to the builder the review reads, and a reply under the card goes to the reviewer.
The question is the builder's: it outlives the review's passing close, keeps the builder's merge from closing the task while it stands, and leaves with the builder.
The first mate may still pass `review_task_id` with its builder's `task_id` when it puts a blocked review to the captain (INF-63, accepted direction B); the host refuses a missing or unrelated review, and the card is the first mate's own, headed first mate with no task key (INF-2714).
The native phone reader shows the same label without running the body or offering buttons.

## Put a card aside

Every card has one leaving control, the minimize minus, after Maximize (INF-1879, direction C).
`src/shared/cardLeave.ts` owns its icon, label, rest words and operation; the core puts that corner on every live card, and the window reads the table for its own panels.
The phone draws the received corner and uses generated fallback words with an older core; a client without the corner uses the older safe minimize request instead of its destructive close.
A decision or attention card stays open under Waiting on you and comes back when its author changes it.
A note stays open too, and its task stays under Waiting on you until the captain presses the note's own footer button (INF-2794).
That button is Done when the click will close the task, on the answer note of an active answer task, and Got it otherwise; `noteDoneOf` in the same file owns the label and rest words, and the core puts it on every live note as `noteDone`.
Got it reads the note: the record keeps it, its past card says the captain chose Got it, and an open task's crewmate gets the read wake.
Words left in the card's field go with either button ("The two sends").
The footer button is the note's first choice, so ⌘1 presses it, and `cards.done` presses it by name.
The phone sends `inf:cards:note-done`; an older phone still reads `answerDone` and its corner request now only puts the note aside.
A note whose author still owes an answer stays open and put away until that answer arrives.
The task record and the window's own panels only hide.
The task-less first mate question's record offers Decline as an explicit ending, never in the corner; it presses the question's Decline, so the question closes as answered.
Shift-Command-M puts away every shown card, including the window's own panels; the Close command and its installed bindings retire.
A put-away decision preserves its draft without a warning popover.
No timer completes an answer left put away.
While the captain’s question waits, a line or revision that names no answered message leaves the card aside; it comes back with the answer.

| Kind | Label | Operation |
| --- | --- | --- |
| `decision` | Put aside | aside |
| `note` | Put aside | aside |
| `attention` | Put aside | aside |
| `record` | Hide | hide |
| `window-panel` | Hide | hide |

The typechecked table, core and rendered-corner tests, `scripts/card-leave.ts` in `pnpm check`, and `card-leave.spec.ts` hold the rule.
The journey has one section per table row and runs whenever the cards change.

The renderer keeps answers and reply drafts in their existing stores while a card is minimized.
`useCardReadingPlace` keeps its body’s reading place across remounts for the same run, for live cards, task records (`record:<task>`) and past cards (`past:<card>`); the stack's retirement leaves the last two alone, and closing a record or past card forgets its place.
A person's own scroll before a saved place is reachable ends the pending restore: a wheel, touch or key the card's own page hears, or a scroll through the body's frame, whose wheel and keys reach only the frame's page, read from the body standing above both where the restore left it and its own end (INF-11003).
So a body that ends short of its saved place, such as one whose fold read last visit reloads closed, stands at its end and still scrolls to its top.
Only the shown copy of a live card saves its place or ends its restore: the copy the stage prepares unseen is bare, so its body has less room to scroll, and whatever its scroller does there, such as a restore its final height cuts short, saves nothing, and the restore runs again once the copy is shown (INF-2043).
A record also keeps the sections the captain opened, per task, and hands them to its frame at birth (`openSections` view state), until the record is closed, which reopens compact; a live card's own `<details>` still reload closed.
Bringing it back focuses the card at the default size; after a restart it returns with its picks and without an unsent reply.
The first mate’s asked `show-card` action uses `inf:cards:show`: an open card returns, and a closed card opens read-only.
The first mate has no action that puts a card aside.
