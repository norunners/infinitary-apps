# Programs

A program is a task whose steps a script decides: a crewmate writes plain JavaScript, and the host runs it, filing each part as a child task and handing the script each part's checked result (INF-799 piece 2).
It is the agent's reach, not a sequence runner: sequences stay guidance (`docs/sequences.md`), and a program is one more way a crewmate may carry out the steps a script can decide - a loop, a fan-out, retries.
The host learns no workflow's name; it runs what the crewmate wrote and checks only typed facts.

## Starting a program

A crewmate starts a program with `start_program` (`src/core/pi/crewmateTaskTools.ts`, answered by `CrewmatePrograms`, `src/core/orchestrator/crewmatePrograms.ts`), the only way one starts (INF-3022).
The first mate writes no script: a programs ask goes to one crewmate in the project, or in the default workspace for work with no project, nudged with a constraint such as "use start_program to do this", and that crewmate reads the code, writes the script and sizes its bound (`resources/runbooks/programs/guide.md`).
The tool is served to a crewmate whose task is not a program's part, in a project or in the default workspace, while the Programs runbook is on and the app has a program process; elsewhere it is not served at all (INF-8592 finding 3).
A task with no project runs its program's parts in working copies of the default workspace, as any task with no project runs (`src/core/workspace/workspaceService.ts`), and a part's `from` continues another part's branch there.
Where a person could expect one and none is served - a task in the personal workspace, whose tasks build in one shared folder, or any task while the Programs runbook is off - its brief says so and why (`programsWithheld`, `renderProgramsWithheldLine`), and a brief that asks for a program is carried out by the crewmate itself; the first mate's Programs guide names the personal workspace too.
The standing rule for when a crewmate starts one on its own is in the tool's own description, the one text every crewmate it is served to reads before opening any skill: when the goal needs a few parts of work that need nothing from each other, each needing a crewmate of its own - questions to research, options to prototype or measure, areas to check, items to change - the crewmate starts one program for them instead of doing them one after another, then carries on with what they bring back; unless its brief asks for a program, one part, or parts that each build on the last, stay in its own task (INF-7694 piece 1).
A brief that asks for one, as the first mate's Programs guide nudges a workflow, loop or migration, is followed as before.
The Programs runbook's crew skill (`resources/runbooks/programs/skills/programs/SKILL.md`) says the same when in its description line; its body, opened when needed, keeps its guidance for repeated or parallel work a script decides and holds the dialect, the six shapes and the bound.

A start files the program in the crewmate's project, or with no project, when-ready with no parent, with the crewmate's task's captain words and premium ask; a `discovered-from` link finds it on the crewmate's task, and the crewmate's task always waits on it with a `blocks` link, which holds its start and merge until the program closes (`linkWaits`).
The program, both links and its found-on note commit together (`plan`'s `alongside`, `src/core/orchestrator/intake.ts`), so no reader ever sees the program without its origin or the origin not yet waiting on it.
Nesting is refused: a program's part starts no program and says the need in its result.
A work computer asks its home through the `inf:work:start-program` order (`src/shared/work.ts`), included in major 15; the connection refuses work across incompatible majors before starting a session.

## Filing a program

`start_program` files `{script, args?, bound}` as a fact of the task's shape (`shape.program`, `src/shared/routingPolicy.ts`), through the same intake as any task.
The host refuses, as tool text with nothing filed (`programRefusal`, `src/core/program/programScript.ts`, and `programShape`, `src/core/program/programRunner.ts`):

- a script that is not a non-empty string, that does not compile as the body of an async function, or that imports code;
- `args` that are not JSON;
- a `bound` that is not a whole number of at least 1;
- a program on the personal workspace, or with its own `branch_from` (it has no working copy; its parts do);
- an app with no program process.

Filing is consent like a follow-up: the captain's ask that led to the crewmate's task is its consent, and no card is put up per run.
A program task stays open, on the graph like any task, and starts at once when its gates are clear; a program filed on request before this rule starts on the captain's Start.

## The dialect

The script's host functions use Infinitary's own names; a Claude workflow script is not promised to run unchanged.

- `task(prompt, {label, schema, from, after, intelligence, model})` files one part and resolves to its answer: its checked result when `schema` declared a result shape, its report text when not, or `null` when the part was dropped.
  `label` names the part (default `part N`) and supplies its task title, which ends on its last whole word that fits a task title's 64 characters (`docs/task-record.md`, "A task's title"); the full label still names the part, and the full prompt stays its goal.
  `from` names an earlier part whose last commit its working copy starts at, and `null`, no `from` or an empty list starts at the default branch, so a chain's first call may pass its empty `previous`; a list of two or more labels makes a part that combines their work ("Parts that combine" below), and a list of one is that label; `after` names earlier parts whose results it builds on.
  Every part `from` names is waited on as `after`'s are, each a `blocks` link, unless it was already dropped when the call was filed: it holds nothing to wait for.
  A `from` label listed twice, or one that is not a non-empty string, refuses the call before anything is filed; a `from` written as a string keeps the digest it had, so older journals replay.
  A part `from` an earlier part that closed on a computer that runs work is filed even before that part's work is saved home there, and its start waits for that work instead of failing (`docs/task-record.md`, "A typed result and where a working copy starts"), so a Workflow, Loop or Migrate chain does not fail in that gap.
  `from` and `after` may name a call that is still waiting for a free slot or the bound; the link is made when that call's part is filed, and a call naming one that was refused is refused too.
  `intelligence` optionally requests `low`, `medium`, `high` or `premium` for this part (INF-974); an invalid value refuses the call before filing anything.
  Omitting both it and `model` preserves kind-based routing, and the choice is part of the replay digest; calls from older scripts without it retain their digest.
  Premium needs `premium_ask` on the program, from the captain's words; the part carries that consent and keeps the existing premium availability wait.
  `model` names the model the captain named for this part, a bare id or a provider-qualified key (INF-7694); a value that is not a non-empty string, or one beside `intelligence`, refuses the call before filing anything.
  A name is read as R0 reads one (`findNamedOffering`): a whole provider/model key first, then a model's own id, which may itself hold a slash.
  A model the slot record places at premium is refused unless the program carries `premium_ask` or it is an offering the model the captain named for the task whose crewmate started the program reaches (that task's `override_model_id`, read live, `programCaptainModel`, INF-8592 finding 3), whose naming is the captain's consent for that offering alone; a name reaches what R0 resolves it to (`ModelSlots.namedOfferings`: the whole provider/model key when the record knows it, Off included, otherwise every offering whose own id is the name).
  Filing and each start before Automatic is asked refuse only when every offering the name reaches is premium without consent, and the same check (`namedPremiumUnasked`) runs once more at the session factory's open, on the offering it is about to receive, which decides (`CrewSessions.openCrewmate`'s `beforeOpen`), so a part whose model the captain moved to premium while it waited or while its working copy and session were set up goes back in line and waits, its tile saying why and nothing reserved for it; that wait is saved as a fact (`said` on `placement_wait`, on its Activity line and on its returned-start status line), so it reads in the person's language, until the model leaves premium or the first mate names another.
  A part already running is held the same way at every open that may make a new conversation - a context or refusal restart, a resume whose transcript cannot be reopened, a move - which waits on its lane (`ModelWaitError`, carrying the wait's fact to the restart note), and a computer reopening it after a restart is told to wait (`CrewSupervisor.reopenModel`); only a reattach to the conversation that computer holds still opens.
  The choice is part of the replay digest, and calls without it retain their digest.
  The crew skill says to name a model only when the captain's words named one.
  A label no earlier call used is refused, and the script's await throws, as does a call whose part cannot be filed.
- `ask(prompt, schema)` is one tool-less typed read through the one-question session on the person's own cheapest slotted chat model (`ProgramQuestions.answerJson` in `src/core/program/programQuestions.ts`, `src/core/program/programAsk.ts`), never a decision model: the answer is JSON the host checks against the schema, asked once more with why when it does not parse or fit, then `null`.
- `log(text)` and `phase(name)` write a line on the program's own timeline; a phase also sets its plan dots.
- `args` is the JSON the program was filed with.
- Parallel parts are ordinary JavaScript: `Promise.all` over `task()` calls.

The script returns the program's result, and its `branch`, a part's label, names the program's branch (see "The end").

## The shapes a crewmate is served

The Programs runbook's guide (`resources/runbooks/programs/guide.md`) names the asks that are programs - "use a workflow", a loop, iteration or "keep at it" until a stop condition, an audit, deep research (never a research step) and a migration of each item or one at a time - and tells the first mate to spawn one crewmate for each with the nudge to use `start_program`, never writing the script itself.
Its crew skill (`skills/programs/SKILL.md`) is the one home of the dialect's rule and of six shapes written in it (INF-799 piece 3; Gather, INF-7694 piece 1), with the script's globals, since a script that reads `bound` or another name `args` does not carry fails when it runs.
The crewmate adapts a shape to the ask; the host learns no shape's name and reads nothing of the script beyond what "Filing a program" refuses.

- Workflow: a high planner resolves ambiguity, a medium builder follows the plan, and a high checker challenges the result; each continues the previous branch, and the checker is the returned branch.
- The loop: one part a round up to `args.rounds`, awaited, each `from` the last round's label so it continues that round's commits, its schema `done` and `stuck` flags and what it `learned`; each round's prompt carries the last round's learned note, and earlier rounds' reports stay on their parts for a round to look up, until a round reports done; the first round requests high to choose an approach, later rounds request medium because earlier work narrowed the task, and the round after one that reports `stuck` requests high to reconsider it; it returns the last round as its `branch`.
- Audit: high finders in parallel, one per area or angle, to discover subtle defects, then a medium verifier per finding to check one located claim, with one high recheck when that verifier cannot settle it; it is named apart from the crew's own adversarial review of a change.
- Deep research: medium researchers per question in parallel gather and cite sources for one narrow question, then one high writer `after` them all reconciles conflicting evidence.
- Migrate: a medium part per item applies an established recipe, each `from` the previous item's label, returning the last as its `branch`.
- Gather: one part for each question, option, area or item in parallel, each with its own goal and result shape; the program returns their results and the crewmate that started it carries on with them in its own task, returning a `branch` only when one part's code is what ships, or, when several parts' code ships together, ending with one high part `from` all their labels that combines them, returned as the `branch` ("Parts that combine").

These levels are recommendations the crewmate adapts and writes into each `task()` call, never rules the host applies by playbook name.

The guide is served in the first mate's fixed context, whose size is bounded (`tests/firstmate-fixed-context.test.ts`), so it says only where a programs ask goes; the skill is read on demand and is outside the crewmate's fixed context.

## The runner

Each running program has one process of its own (`src/core/program/programProcess.ts`): an Electron utility process in the app (`src/main/host/programProcess.ts`), a plain fork in tests.
The script runs in a fresh `node:vm` realm whose only names beyond the language are the host functions and `args`: no require, files, network or timers.
`Date.now()`, `new Date()` with no arguments and `Math.random()` throw, so a replay with the same answers makes the same calls.
The realm bounds the script; it is not a security boundary, since its author is the app's own agent.
Each host function the script names is one message to the core's runner (`src/core/program/programRunner.ts`, `programProtocol.ts`), answered with a value or with an error its await throws.

The sweep that starts queued tasks runs a ready program (`dispatchQueuedTask`), and running one that already runs does nothing, so a program a quit stopped runs again at the next start.
A program counts as started when its runner first runs it, an event on its timeline (`TaskService.starts.markProgramStarted`, read by `programStarted`), never `startedAt`, which says a crewmate started and draws the Crewmate tab; it stays open while its script runs, so an on-request program the captain's Start ran is run again by the same sweep after a quit.
It stays running until its end is recorded, so a part's close during that end never starts a second runner.

## Parts

A part is a child task of the program, filed when-ready as an internal step that delivers its branch and its result: `delivery_ask` local-only, never a pull request or a merge card.
It carries the constraints the program was filed with, the script's prompt as its goal, `schema` as its result shape and one `from` label as its `branch_from`, or two or more as its `merge_from`, and its brief says how a part ships (`renderProgramPartSection`, `src/core/orchestrator/intentBrief.ts`).
It carries none of the captain's words: its own goal is its ask, and its brief opens by saying so (INF-1939 friction 5).
Its record names the call that filed it (`shape.program_part`: the call's number, digest, label and optional intelligence or model).
`tierFor` reads the selected level before kind-based rules, but after a captain-named model, premium ask or escalation.
The router still owns model selection, saved pins, availability fallback and served-level reasoning; a level requests a slot, not a guaranteed model.
A named model is filed as the part's `override_model_id`, so it routes as any task the captain named a model for: rule R0, its model reason marked named, and a wait, never another model, when no computer serves it (the `named-model-wait` wake to the first mate).
A part's named model only this Mac's account-less runtime serves is recorded as the R0 choice once its session opens on that model (`Router.recordNamedAccountless`), so its model reason reads named there too.
The ledger records a non-premium script choice as R11; the existing closed set of user-facing model-reason lines does not render that new rule, rather than attributing it to the kind.

A part's report that carries the answer its program waits for sorts as row 2b, `program-part` (`docs/report-sort.md`): no wake, and the host closes the part done, answered, its working copy retired with its work saved on its kept ref.
A part that hands its turn to the captain or to the first mate sorts as any other report.
A part's report that names a `check_back` is progress, not its answer, even beside a result: it names the part's own next look at work not done yet, whether a job of its own runs or only time must pass, so the program reads nothing and the part stays open (INF-2037); a part with a result shape may send it without a result.
A part dropped by anyone answers `null`.

## Parts that combine

A `task()` call whose `from` lists two or more labels files a part that brings those parts' work together, for a Gather whose parts each changed code that ships as one branch.
Its shape names them in `merge_from`, their keys in the order listed, and no `branch_from` (`WorkShape.merge_from`, `src/shared/routingPolicy.ts`): the program runner writes it, and the first mate names the same list on a task of its own (`docs/task-record.md`, "A typed result and where a working copy starts"); it is saved in the shape with no migration of its own, the tasks key read shows it, and a repository move keeps a task that combines others beside each task it combines, whatever parent either has (`refuseRepositoryMove`, `RepositoryMoves`).
It is filed when each label names a part of the same repository, and refused in words otherwise (`mergeFromShape`, `src/core/orchestrator/workShape.ts`).

It starts at the branch work goes into, as it stands at the start, on this Mac or on a computer that runs work, Mac, Linux or Windows alike.
Its `blocks` links hold the start until every listed part has closed, and the start then reads each listed part in order (`mergeFromSources`): one closed done with saved work is brought in, one dropped or closed with nothing saved is left out and named so, and one closed on a computer that runs work whose work is not home yet makes the start wait for it with the same saved wait a `branch_from` source takes (`sourceHomeWait`).
A listed part still open, which only a removed link allows, refuses the start in words.
A listed part already dropped when the combining part is filed gets no `blocks` link, since it holds nothing to wait for; one dropped after it was filed keeps its link, and a dropped close never clears a `blocks` link (`docs/task-graph.md`), so it holds the combining part until the first mate removes that wait with `link_tasks`, and the start then leaves it out.
On this Mac its brief names each part's saved commit; on a computer that runs work the home carries each part's commit there once per part, each into its own `refs/infinitary/sources/<task>-<source>` ref through the existing source-ref order (`PlacedCopies.sourceRef`), so no new order or contract change is needed.
The brief line (`renderMergeFromLine`) names each part's key, title and commit in order, and asks the crewmate to bring each in as one commit of its own, for example with `git merge --squash`, to skip one already in, to resolve every clash and to make the whole project build and pass.
Bringing each part in as one squashed commit keeps only that part's change in it, whichever default-branch version the part began at, so the shipping step's rebase replays clean commits; and skipping one already in keeps the line safe to read again after a restart.

## Activity and the task board

Activity shows a program and its direct parts as one row, keyed to the program, with the done count, total parts and stopped count when any part stopped.
The newest feed-worthy event sets the row's time, and grouping happens before the recent-feed limit so a busy program does not push unrelated work out.
The task board shows one program tile in the program's own lane, with the number of finished parts out of the total.
Find still reaches individual parts by key or title, and each part keeps its full timeline.
Ordinary parent/child tasks keep their existing feed lines and board tiles.
These are read-only presentations: no task, event, report or relationship is removed.

## The journal and replay

The task record is the journal: each part's `program_part`, each ask's answer on a note of the program's timeline (`programAsk`), and the number of each log and phase line (`programLine`).
After a quit the script replays from the top, and a call whose digest (`callDigest`: its host function and every argument, with only the label the script wrote, never the default) equals an unconsumed recorded one takes that call's answer instead of running again; only the lines past those the record holds are written again.
A part that reported its answer before the quit is closed on replay: its result when it declared a result shape, its report when not and it handed its turn to nobody.
Timeline compaction never folds the journal: each ask's answer and the program's start carry `journal: true` in their data, which compaction leaves alone (`TaskEventStore`), and its parts' reports are exempt by kind.
Log and phase lines fold like any other line, so a long or looping script keeps its timeline under the cap; a replay reads the highest line number the record holds (`programLine.n`, or the highest a `compacted` row keeps in `programLines`), not a count, so a folded line is never written again.

## Bounds

Parts open at once follow this Mac's processors (`PROGRAM_PARTS_CAP`, a physical limit); a call past it waits until one of the program's open parts closes.
The total is the captain's consent: before the program starts, the crewmate proposes `bound`, its upper bound on the script's `task()` calls, and when that number is large it asks the captain on its own card first - how large is the crewmate's judgment, never the host's.
A call past the bound is held and nothing is filed: the `program-bound` soft hold (`src/shared/holds.ts`, `docs/delivery-rigor.md` "The holds").
The program's timeline says it is held, and the crewmate that started it hears it once per bound value (the `program-bound` wake, `to: "crewmate"`), to ask the captain on a card, while its task is active and out of the backlog; otherwise, or for one filed before this rule, the first mate hears it instead.
The crewmate raises the bound with `start_program` `program` and a larger `bound`, and the held call is filed, only in a turn that holds the captain's words: a steer of the captain's, or the first mate's that names a message of theirs its turn holds (`CrewSteer.carriesCaptainWords`); otherwise the raise is refused in words, as `update_task program_bound` is on an action that names none.
It may stop a program it started with `stop`, and the record names the crewmate as the one who dropped it.
The first mate keeps `update_task program_bound`, taken only on an action that names a source carrying the captain's authority, and `update_task drop`.

## The end

When the script returns, the parts it never waited for are dropped - only its parts: a task the first mate filed under the program that is not one of its parts keeps running - and the returned value is the program's typed result - checked against the program's own `result_schema` when it declared one - recorded as its report; the program closes done.
Its branch is only the part its script names by label in the returned object's `branch`, such as `return { branch: "cap", ... }`: a shipping task names that part in `branch_from` to start at its saved work.
A script that returns no `branch`, or an empty one (`null` or `""`), leaves nothing to ship and keeps its result, and the `program-ended` wake says so; the host never picks a part for it.
A thrown error, a result that does not fit, or a non-empty `branch` naming no part that finished done closes the program dropped as failed, with the reason.
Either way the crewmate whose task waits on it hears it once: its end runs the sweep, which ends that wait as the `dependency-closed` steer naming the program and asking it to read the result with `tasks key` (`deliveryWakes.ts`); the first mate hears nothing then, and hears the crewmate's report as usual.
Every report wake of the starter names each finished program it started that returned a branch, with the branch part's key and that a shipping task names it in `branch_from` (`startedProgramBranches`), so shipping it rests on a typed fact, not the report's words.
A program with no waiting crewmate, one filed before this rule or one whose starter is no longer active or is back in the backlog, tells the first mate once (the `program-ended` wake, naming the result and the branch).

Dropping a program with `update_task drop` stops its process, drops its started parts with their work saved, and drops the program; a drop the host refuses leaves the program running.

## Tests

`src/core/program/programScript.test.ts` (what is refused, the digest, and a seeded property test of the premium check on a part's named model), `programRunner.test.ts` (through the forked process: answers, the realm's missing clock, replay after a quit, the bound and its raise, `from: null`, `from` as a list and its refusals, a level or model in the digest and its refusals), `programAsk.test.ts` (parse and the retry), `src/core/orchestrator/reportSort.test.ts` (row 2b), `crewPrograms.test.ts` (a program files its parts, reads their results, finishes and wakes the first mate; the bound wake; a part on a named model routed by R0, refused at premium without the ask, waiting when its model moved to premium before its start or while its session was set up, with Automatic never asked and a reservation it made, or one left from before a quit, ended; a running part's restart, resume and a computer's reopen opening nothing new at premium, recorded as named on the account-less runtime only when the session opened on that model, and waiting when nothing serves it), and `crewmatePrograms.test.ts` (a crewmate starts one: the links, the steer at its end, the bound, raise and stop, the refusals, the runbook switch).
`tests/e2e/program-run.spec.ts` runs a program in the launched app: the first mate spawns a crewmate nudged to use `start_program`, the crewmate starts the program, its three parts run as child tasks, it closes done with the script's result, and the crewmate reports once its end steers it.
The replay fixture `oct22-program` (`tests/fixtures/replay/README.md`) holds the first mate answering a loop ask by spawning one crewmate with that nudge, and `tests/replay-captain-session.test.ts` replays it as one crewmate task and no program of the first mate's (`docs/replay-harness.md`).
