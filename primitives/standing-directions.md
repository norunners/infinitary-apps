# Standing directions

Standing directions carry the captain's ongoing instructions, about how the first mate runs the work, into every conversation they apply to.

## Intended use

Use a standing direction for an instruction the captain wants applied every time from now on, such as who merges, when work starts or which models a project uses.
A direction is for everywhere (`everywhere`, read by the first mate and every crewmate in every project), for the first mate only (the captain's scope, `captain`), or bound to one exact project identifier.
**Knowledge replaces notes in every build, stable included (2026-10-12)**: `KnowledgeService` owns standing directions separately from personal facts, and every conversation holds the complete applicable directions, never an older-notes fallback (`../docs/knowledge.md`).
Directions are instructions to weigh with the work, not data to search: they never appear in the factual graph or among factual search candidates.

## When to use it, and when not

- Use it when the captain states, or chooses on a card, an ongoing rule for how the fleet works, globally or for one project.
- Do not use it for a development practice of a project (how its tests, style, structure or commits work): that is how the project works, so a crewmate writes it into the project's own `AGENTS.md`, or the `CLAUDE.md` it keeps instead (`../docs/knowledge.md`, "Collections and who reads them").
- Do not use it for a fact about the captain or a saved source: those are [knowledge-graph.md](knowledge-graph.md) entries.
- Do not use it for a one-off ask, a reminder or a recurring job: a task carries one-off work, and [automation.md](automation.md) carries work that starts at a time or on an event.
- Do not use it for what one automation rule's runs learned: that is the rule's notes, advice for its own later runs and never a direction ([automation.md](automation.md), "Operations and lifecycle").
- Do not build a second instruction store (a settings file of preferences, a skill file of rules, a per-feature "remember this" table, a prompt fragment a feature appends to).
  A second store drifts from this one, is not delivered whole to every conversation, and the captain cannot see or retire it in one place.
  A repository's `.infinitary` folder is not one: it declares automation rules a team keeps with its code, each listed in Settings → Automation and run only as text the captain approved, and it never carries a direction (`../docs/project-files.md`).
- The captain's panel instructions ("always use compact rows in my panels") are ordinary directions scoped to the personal workspace, so every crewmate building a panel or teaching a lesson there receives them.
  The personal workspace is registered as a project at startup so a direction can name it before any panel exists.

## Owner and entry points

- Owner: `StandingDirections` in [`../src/core/knowledge/directions.ts`](../src/core/knowledge/directions.ts), reached as `KnowledgeService.directions` and borrowing the store of `KnowledgeService` ([`../src/core/knowledge/knowledgeService.ts`](../src/core/knowledge/knowledgeService.ts)), the one writer over `userData/knowledge/` (see [knowledge-graph.md](knowledge-graph.md), "Owner and entry points", for the one-writer rule).
- Write: `StandingDirections.change` (`add`, `revise`, `retire`, with an optional `expectedRevision` and a required reason).
- Read for a turn: `StandingDirections.standing(actor)`, the full active set visible to that actor, never shortened to a search or formatting budget.
- Render for a turn: `renderDirections` and `renderDirection` in [`../src/core/knowledge/directions.ts`](../src/core/knowledge/directions.ts).
- Delivery: the first mate's context (`../src/core/orchestrator/firstmateContext.ts`) and a crewmate's turns (`../src/core/orchestrator/crewTurns.ts`) call `renderDirections` over `StandingDirections.standing`.
- What a crewmate's conversation holds: `../src/core/orchestrator/crewDirections.ts`, which says whether a turn carries the set and keeps it held once the conversation reads it.
- The agent's door: the app action catalog's `direction` line (`../src/shared/actions.ts`), whose change channel `inf:knowledge:direction:set` (`../src/shared/channels/knowledge.ts`) runs `StandingDirections.change` through the dispatcher.
- Window reads: `knowledge.directions` and `knowledge.direction` (`../src/shared/reads.ts`, shapes in `../src/shared/knowledge.ts`), answered by `StandingDirections.page` and `StandingDirections.read`.
- Change hook: every change runs `KnowledgeService.onChange` listeners after the window's own refresh, and `StandingDirections.revisions` reads each known direction's current revision and whether it is retired, for an owner outside the collection that keeps something resting on a direction.

## Operations and lifecycle

- Add creates a direction with `text` and `scope`; revise replaces its wording by `d:` identifier, and with `scope` moves it there, keeping its identifier and history (widening to everywhere only with the captain's words cited); retire removes its active influence.
- A new direction's identifier is short, `d-` and six characters, whether the first mate adds it or a correction's "keep for this project" offer does (`StandingDirections.newId`).
- A revise, a retire and the `knowledge` tool's read name a direction by its whole identifier or by a start of it at least 8 characters long that only one direction the reader may see has (`StandingDirections.resolveId`, INF-9366): a start two share is refused naming both whole identifiers, and a miss says to read the directions first, never to add one again.
- Every change is a new revision with the reason the first mate gave; the history stays readable, and retirement is not secure erasure.
- A write naming an older revision than the current one is refused, so a stale edit never overwrites a newer one.
- Delivery is whole, once per conversation and again on change (INF-1712 for the first mate, INF-2599 for a crewmate):
  - the first context of every first mate conversation carries all current directions, whatever the words searched and whether or not the turn is a background wake, and after any change the next context carries the whole set again;
  - a crewmate's first turn in a conversation (fresh, resumed, or placed on another computer) carries the complete current directions of its own project and every everywhere one, superseding earlier copies;
  - a later crewmate turn carries them again only when the set changed, the conversation folded its context, its session is a new conversation, the computer holding it reopened it, or the conversation never read the turn that carried them;
  - the conversation holds a set once its backend reports the input read (`request_started`, or an `input_read` of that exact input), so an unread copy goes again;
  - what a crewmate's conversation holds is kept in memory, so a restart of the app sends the set once more;
  - a crewmate's conversation on a computer that does not report its folds, one not on the home's major, carries them on every turn;
  - a brief holds no copy of its own, so a brief served again carries no stale direction;
  - rendering never truncates directions.
- The first mate reviews directions against facts arriving on its turns, including reports and updates.
  Evidence that a condition has ended or a built-in rule fully covers the direction prompts a retirement offer naming the direction and evidence, with Retire and Keep; apparent age alone is not evidence.
  An unresolved offer stays on its existing card, and a kept direction is not offered again without new evidence.
- An unmet or unknown condition stays in the direction's text, not a task dispatched to wait for or check it; a direction's typed `until`, below, is the one exception.
  The first mate reconsiders it when relevant facts arrive; unknown is not expired, and a fulfilled condition applies only to authorized work, never authorizes new work itself.
  The agent judges the condition; the host parses no natural-language trigger and adds no polling schedule.
- A direction may name an open task whose finish retires it (`until`, docs/knowledge.md, "Kept until a task is done"), so it waits for whatever that task waits for: the host retires it when a change task's change ships (closed merged, landed or released, or a merge in it or its parts), or a task that ships nothing closes done after its own waits, such as a tag holding a build, and notes it on the task's timeline; it wakes the first mate once when the task closes any other way, leaving the direction standing (`DirectionsUntilTask`, `../src/core/orchestrator/directionsUntilTask.ts`).
  The named task is a typed fact the host holds, never a condition parsed from the wording.
- Retired directions have no active influence from the next turn on.
- `StandingDirections.carry` carried the active notes-era preferences into Knowledge once, before any agent starts; no older-notes reader, writer or fallback remains.
- `carryPanelInstructions` (`../src/core/personal/panelInstructions.ts`) carries the panel instructions an older build kept in the personal workspace's `.claude/skills/captain/SKILL.md` once at startup, before any agent runs: each listed line becomes one direction word for word, any other words one more, and the file leaves in one workspace commit.
  Its ids come from the words, so a second start or a quit before the removal adds nothing; Knowledge that cannot be read leaves the file for a later start.

## Authority

- Authority is not permission: captain-origin directions are instructions, other origins are labeled advice, and neither grants permission to act beyond the task.
  A captain-origin direction that a step needs no consent is that consent while its current revision was heard from the captain (`renderDirections`, `src/core/knowledge/directions.ts`).
- Each revision records whether the captain's own words for it were heard, and from where: the first mate cites this turn, a card, or a task's Crewmate tab or standing reply with the line's `from`, and the host checks it; the captain's own change in the window is heard from the window (`../docs/knowledge.md`, "Heard from the captain").
  A change with no citation still saves, as an instruction that is no yes; a later revision is heard only from what its own change cited.
- The first mate alone adds, revises and retires directions, on its own judgment of what the captain wants, whatever began the turn (INF-638; `../docs/knowledge.md`, "Directions are the first mate's to keep").
  It does so through `app_change` with the `direction` line, whose `judgment` tier lets it act at any wake; each write is stamped `captain-turn`.
- `record_knowledge` refuses a direction and points at `app_change`.
- A crewmate never writes a direction; it reports the captain's words or choice with `needs_firstmate`.
- Project scope is exact: project directions follow the project identifier, never a matching name, and a removed project's directions do not pass to a same-name replacement.
- First mate only directions stay private to the first mate; a crewmate receives its own project's directions and every everywhere one, a task with no project included.
  The captain scope's name says so ("First mate only", `CAPTAIN_SCOPE_NAME`), wherever the window shows it in the window's language, and so does the first mate's `direction` line, so an instruction meant for crewmates goes in a project's scope or everywhere (INF-1217).
  The everywhere scope is named "Everywhere" (`EVERYWHERE_SCOPE_NAME`) and reaches a project added after it was kept (#395).

## Compositions

- Rides the app action catalog (`../docs/orchestrator-contract.md`, "App action catalog"), so each change leaves one operation and one feed line like any other setting change.
- Shares storage, purge and availability with [knowledge-graph.md](knowledge-graph.md) but keeps separate tables, so directions never become factual search candidates.
- Reaches a task on another computer through its served turns ([`../docs/helper.md`](../docs/helper.md)), which carry the set as on this Mac once that computer reports its conversation's folds; nothing of the collection is kept there.
- A [decision-questions.md](decision-questions.md) answer or a [cards-and-consent.md](cards-and-consent.md) choice may become a direction only when the first mate judges it an ongoing instruction and writes it.

- A validation request can name a captain-origin direction of the task's project or everywhere, heard from the captain, by its `d:` id for consent to the check's resources or to the exact independently cleared effect.
  The action gate only uses the wording current when the request was recorded; a revision or retirement ends its reach.
- A task's override can cite a heard current direction of the task's project or everywhere by its `d:` id to pass the task's soft holds; `CaptainOverrides` ends it on the change hook when that direction is revised or retired, and once at start for a change made while the app was closed (`../docs/delivery-rigor.md`, "The override").

## Failure and recovery

- An unreadable or newer collection stays unchanged, and new agent work pauses because its standing directions cannot be read; no turn runs without them.
- A carry-over conflict stops startup rather than silently losing a direction.
- A refused change (unknown id, stale revision, duplicate add) throws as every catalog change does, and nothing is written.
- A listener's failure stays its own: the crew's watch logs it and the change still saves.
- The Settings purge clears directions with the rest of Knowledge; nothing restores them from the retired notes tables.

## Uses

- The first mate's served context: the complete directions in `directions` in each conversation's first context and again after any change, including background wakes.
- Crewmate turns: a crewmate working in a project receives that project's and the everywhere directions once per conversation and again after a change or a fold, including a task held on another computer.
- Task overrides: a direction-cited override passes the task's soft holds while its revision stands, and ends when it does not.
- The Knowledge panel and the browser's Directions tab list active directions, captain instructions before advice, with project tags, and Ask about this drafts a question naming `d:<id>`.
- A direction the captain chooses on a crewmate's card is saved by the first mate on that crewmate's report, without the captain typing it (`../tests/e2e/knowledge-directions.spec.ts`).

## Checks

- [`../src/core/knowledge/knowledgeService.test.ts`](../src/core/knowledge/knowledgeService.test.ts): add, revise and retire through `StandingDirections.change`, kept reasons, a stale revision refused, and `record_knowledge` refusing a direction.
- [`../src/core/knowledge/directions.test.ts`](../src/core/knowledge/directions.test.ts): the active directions carried once, a retried and a conflicting carry, and the browser's pages and one-direction reads.
- [`../src/core/core.settings.test.ts`](../src/core/core.settings.test.ts) ("shares catalog changes"): the `direction` line on a turn a crewmate's report began, with one feed line and its reason in the history.
- [`../src/core/orchestrator/firstmateAgent.actions.test.ts`](../src/core/orchestrator/firstmateAgent.actions.test.ts) ("renders authoritative directions and keeps them from a scheduled turn too"): whole delivery to the first mate, background wakes included.
- [`../src/core/orchestrator/crewBrief.context.test.ts`](../src/core/orchestrator/crewBrief.context.test.ts) ("serves active project directions with their authority once on the first turn") and [`../src/core/orchestrator/crewTurns.workspace.test.ts`](../src/core/orchestrator/crewTurns.workspace.test.ts) ("serves the personal workspace's directions, then again only without a retired one"): project directions on a crewmate turn.
- [`../src/core/orchestrator/crewTurns.test.ts`](../src/core/orchestrator/crewTurns.test.ts) ("a crewmate's standing directions, as its turns carry them"): once, again on a change, a fold, an unread turn and a new conversation, and nothing on an unchanged turn.
- [`../src/core/helper/sessionHost.test.ts`](../src/core/helper/sessionHost.test.ts) ("tells its home when its Claude conversation folds"): a fold reaches the home.
- [`../src/core/personal/panelInstructions.test.ts`](../src/core/personal/panelInstructions.test.ts): the panel instructions carry, its repeat and its unreadable-Knowledge case.
- [`../tests/e2e/personalize.spec.ts`](../tests/e2e/personalize.spec.ts) ("a panel instruction is a standing direction for the personal workspace"): the captain's words become a direction listed in the Knowledge browser.
- [`../tests/e2e/knowledge-directions.spec.ts`](../tests/e2e/knowledge-directions.spec.ts): directions stay distinct from personal facts, forty directions arrive on an unrelated ask, carry-over and restart, forget and purge without a notes fallback.
- [`../src/core/orchestrator/directionsUntilTask.test.ts`](../src/core/orchestrator/directionsUntilTask.test.ts): a direction kept until a task is done is retired at a build's merge or a waiting task's done close with a timeline line, at the next start for a close while away, and stands with one wake to the first mate for every other close of every task kind; an unknown or closed task is refused.
- [`../src/core/orchestrator/captainOverrides.direction.test.ts`](../src/core/orchestrator/captainOverrides.direction.test.ts): an override citing a heard direction, the ones refused, its end on a revision, a retirement and the next start, and which override stands.
- [`../tests/e2e/knowledge-gate.spec.ts`](../tests/e2e/knowledge-gate.spec.ts): unreadable directions pause new work without replacing the collection.

## Where the detail lives

- [`../docs/knowledge.md`](../docs/knowledge.md): "Directions are the first mate's to keep", "Knowledge as needed", "Standing directions", "Carrying the active directions" and "Collections and who reads them".
- [`../docs/orchestrator-contract.md`](../docs/orchestrator-contract.md), "App action catalog": the `direction` line's tier and trail.
- [`../docs/principles.md`](../docs/principles.md): the captain's principles for building this project, kept as a project document rather than as directions.
