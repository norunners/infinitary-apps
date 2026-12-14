# Task graph: parents, links, and the ready query

Task-system phase P2 (design record `fm3000-task-system-design-s1/report.md`, sections 7 to 9).
P0 made a task a durable record, P1 made every captain ask land on one; P2 gives the records structure - one parent per task, typed links between them - and turns the R1 sweep into a query over that structure.

## The graph

- **Hierarchy**: `tasks.parent_id`, one parent per task, and it means *containment* - the child is part of the parent's work.
  A child inherits its parent's project (and its repo unless bound to one of its own); the ancestor walk refuses a cycle at write time (`TaskService.setParent`).
  Only open work that has not started moves to another project, by `update_task`'s `project` or a parent there, and its parts move with it (`moveIntoProject` in `src/core/tasks/projectMove.ts`).
  `update_task` never moves a part away from its parent's project: one that would leave the task under a parent in another project is refused, writing nothing, in words naming the parent: move the parent instead when it can move, or clear the task's parent (`parent ""`) or give it one where it lands in the same call, which ends the old parent's wait on it (`refuseApartFromParent`).
  The moved task takes the repository it lands in - the new parent's on a re-parent, as a new child does, else the one the move names (`update_task`'s `repository`), else its own when the project holds it, else the project's only one (`moveTargetRepository` in `src/core/tasks/projectMove.ts`) - so its working copy, pull request, checks and GitHub writes are there; where there is none to take (Scratch, or a parent with none) it keeps its own.
  A move into a project of several repositories that names none, and holds none of the task's own, is refused with their names, so no repository is guessed.
  Each part takes what its parent takes, as a new child does, unless it is bound to a repository of its own, which it keeps.
  The move is refused into a removed project, and into a project whose repository has no remote when a task it would take asks to ship as a pull request.
  `update_task`'s `repository` alone moves a task to another repository of its own project, keeping its key (`src/core/tasks/repositoryMove.ts`): open work that has not started moves at once, its parts with it.
  Started work moves only while its working copy holds no commits or edits of its own, read on the computer it runs on (`RepositoryMoves` in `src/core/orchestrator/repositoryMoves.ts`): its crewmate stops, its working copy is read again and removed through the same save a close uses, and it is unstarted again in the named repository - back in line if it was running, in the backlog if the backlog held it - so its next start makes a working copy there and opens a new conversation from the same brief.
  Its record, the captain's words and consents, its waits and its key stay.
  It is refused with commits or edits, with a change already opened, with a start from another task's work, with an open part, while it moves to another model or computer, and while its working copy cannot be read.
  Either move is refused, before anything is written, when a task it takes would land apart from the work it branches from or from open work that branches from it, and into a repository with no remote when that task asks to ship as a pull request (`refuseRepositoryMove`).
  The app never judges where a change belongs: a crewmate reports a change that lives wholly in another repository before its first edit, and the first mate asks for the move; a change that spans two repositories is not such a move.
  A parent may carry a crewmate or be a pure container - a planned row that never dispatches on its own.
  **Discovery is not containment**: a follow-up a crewmate files is never a child of the task it was found on (see "Follow-ups are not children" below).
- **Links** (`task_links`, primary key `(from, to, type)`): `blocks` - `to` is not ready until `from` closes successfully (`done`; dropped never clears), and does not close while `from` is still live work, whoever recorded the edge (INF-3167, the captain's choice A: every wait holds the start and the merge until the other task closes), except on batched pull requests, where `to` starts at `from`'s merge approval unless `to` needs it merged ("A part that starts at approval" below).
  The `holds_merge` mark a must-merge-first filing or a required action's prerequisite still writes on that edge is history: no reader branches on it, and no second kind of wait exists.
  `related` is informational; `discovered-from` - `from` was found while doing `to`, provenance with no effect on readiness or closing; `replaced-by` - `to` does `from`'s work now (a drop, a takeover or a fresh task), with no effect on readiness or closing either.
  Each link reads on both ends, and the links decide which tasks read another's milestones (`docs/task-record.md`, "Whom an event concerns").
  A `blocks` edge that would close a cycle is refused at insert (`TaskGraphRefusal`, surfaced as tool text): the walk follows `blocks` edges outward from `to` and must not reach `from`.
  Both ordinary insertion and baseline-diagnosis acceptance also call one live-wait reachability guard, normalizing blockers to waiter → prerequisite and reading `standingDependencyWaits` at the current non-green head.
  Only open or active endpoints participate in the mixed traversal; historical diagnoses, green deliveries, closed dependencies and informational links do not.
  The guard also counts each live task's open parts among its prerequisites, since a parent closes only once its parts have (INF-3167, the loop INF-3140 found: a parent waiting on its own part), skipping the host's delivery children (`isHostRaisedShape`); `TaskService.setParent` runs the same guard, so a task is never put under a task it waits on.
  The refusal's words (`waitCycleWords`) say how the loop is repaired: when only part of a task gives what the waiter needs, that part is split into its own task or the waiter is folded into the task it waits on, and a wait is removed only when it names the wrong task.
  A refusal names the complete task-key loop, writes no link or diagnosis, and spends no repair attempt.
  Structural ordinary-link refusal remains in force even for historical links, and dropped blockers retain their existing startup rules.
- **Derived, never stored** (design principle 4): `blocked`, `held`, `ready`, `deadBlocker` come from `TaskService.graph.flagsOf` at read time.

Start again uses the existing `replaced-by` link: the dropped predecessor stays closed, and a fresh task takes its outgoing waits from still-open or active work atomically (`docs/task-record.md`, "Starting dropped work again").
**A wait follows moved work** (INF-1826).
Writing a `replaced-by` link from A to B moves the live waits in the same write (`TaskService.moveWaits`, called from the one link writer): each open or active task A blocks now waits on B, and each `blocks` edge into A from open or active work now runs into B, keeping its merge mark and its `createdAt`.
A link between A and B, a closed waiter, done or dropped work A waited on, the host's delivery machinery (a review), and a wait whose move would close a cycle stay where they are, and so does a baseline wait on a delivery record, which is not a link.
The `unlinked` event the move writes on the waiter carries `movedTo`, which the idle ladder reads to name the work a carrier took over.
The first mate links `replaced-by` on every move of work to another task (`link_tasks`'s description), and `update_task`'s `replaced_by` and Start again write the same link.
Nothing moves back when the link is removed.
Closed dependents keep their historical edges.
A second restart of the same record refuses once a replacement or stronger-model retry exists; a task with any parts refuses too.
The successor inherits the predecessor's parent only while that parent is still live, and its basis still means a specification.

## The ready query

`TaskStore.listReady()` is the sweep's dispatch list: open work, no gate, `start_policy = when-ready`, no `blocks` edge from a task that is not `done`; priority first, then age; `TaskGraph.listReady` adds the work an approval starts ("A part that starts at approval").
Whether a task's waits are clear is one rule, `TaskGraph.waitsClear`, which the ready query keeps its rows by and a step's card reads too (`docs/required-actions.md`, "A step's waits"): no gate holds it beyond the one it rests on (`TaskGraph.gateHolds`), every task it waits on closed done, and for tag-moment work a matching tag holds their merged work ("A side-effect task").
A new kind of wait goes in that rule, so it holds a step's card as it holds a start; what a clear task then does stays each caller's, and a step only shows its card.
`CrewWatch.sweepGates` runs it on the shared 60 s tick, after any close (`closeTask` sweeps), after any graph change (`graphChanged`), on quota refresh, and once at boot.
The quit (`CrewSupervisor.disposeAll`) runs no new sweep and starts nothing, a start still waiting before its claim included, and it waits, at most `QUIT_SETTLE_MS`, for a sweep already running to end, so a host closes its database only after the sweep's last write; the next launch's sweep starts what the quit left.
A start the quit stops part way, whoever began it - the sweep, a computer's new sign-in, the captain's Start or the first mate - did not fail: `dispatchQueuedTask` neither settles nor tells its failure, since the database may already be closed, and the next launch starts it, a claimed row that began nothing back in the queue first (`TaskStarts.releaseUnstartedDispatches`).
If a task closes during the workspace lookup, its start sends no session-open request.
If it closes while its conversation opens, the start disposes the late session before it can record a dispatch.
The close stays recorded, with no start failure in Activity and no wake from either a sweep or a requested Start.
On-request rows never appear in it; a captain-held row waits on its card.
When completed blockers release a queued task, its Starting line in Activity names each finished task by its title and key.

## Priority

Every task has a priority from 0 to 3: 0 urgent, 1 high, 2 normal, the default, and 3 low; P0 to P3 name the same four.
The first mate sets it with `create_task`, `spawn_crewmate` and `update_task`, and a project's directions may ask for one, such as a held batch's repair at 0.
It orders the ready query above, the board's lanes, the Tasks rows and the first mate's task list, and the heavy-run line starts waiting runs by it, then by the memory their task holds, then by join time ([Heavy runs](heavy-runs.md), "Capacity and pressure").
Inside each card priority group, the card stack puts the cards about more urgent work first, and a priority change re-sorts it without moving the shown card ([Card threads](card-threads.md)).
It never changes a consent, a check or a merge rule, and it never stops, pauses or puts back a running run.
The task record's facts row names a priority other than normal, Urgent, High or Low, and nothing in the window sets it.

## A queued task's go

A task's first start reaches placement only on a go, so the captain's standing directions reach work the ready sweep starts as they reach the captain's Start (`awaitsGo` and `heldForGo`, `src/core/orchestrator/readyGo.ts`).
The go is on the task's timeline under ref `start-go`, so a start that later waits for room, a sign-in or a quota reset, or a quit, never asks again (`TaskStarts.hadGo`): a claim's starting line, since a claim follows only a go; a folded line naming who asked, when a start someone asked for ends short of its claim, waiting for its computer, a sign-in, setup or an update (`keepAskedGo`); the captain's drag to Queued, a folded line whose go waits for the task's waits to end (`TaskStarts.recordGo`); and the start as is's Activity note.
A start someone asked for is its go: the captain's Start, the captain's drag to Queued, and the first mate's `start_now` or spawn.
The ready sweep's first start is not: when-ready filings, the first mate's own among them, `start_plan` parts, work a merge or an approval unblocked and a set start time all wait for the first mate (`HostOps.askFirstmateForGo`).
The `create_task` answer for when-ready work nothing waits on says it shows Starting until the first mate gives it the go on the `ready-start` wake that follows (`HostOps.readyStartAsks`).
The task shows Starting and the first mate gets one `ready-start` wake (`docs/inbox.md`); it applies the standing directions that bear on the task with `update_task`, then `start_now`, which records its go and starts it.
A start the sweep reaches through an opened gate - a set start time or a quota reset - spends that gate when it asks, and the task is set to start when ready, as `start_now`'s start clears its gate: the sweep's gate cases start a task whatever its policy or waits say, so the task then follows the ready query like any other.
It may hold the task only when a direction says when such work starts: `start_policy` on-request, or a link to the task it waits on; the start then stands down and nothing starts.
A wait an approval already answers when it asks is no hold (`HostOps.stillReady` reads the waits it had then, which the `ready-start` wake keeps, so a link added before a quit is still the hold after it).
While the first mate's own open decision asks the captain about the task, or the captain's choice on it waits unread, the sweep asks nothing and the task stays queued, and a turn that ends then leaves it queued (the soft hold `card-question`, `docs/task-record.md` "Specification delivery and history").
A turn that read the wake and neither started nor held the task starts it as it is, and so does a first mate that cannot answer, a turn that failed or broke, or a lost row; the Activity note that stands in for the go says "started without applying your standing directions" and why, and shows in the record's Activity.
Reviews and repair assessments follow their builder, a program's parts follow their program, and a task that already started, already had a go or saved a wait for room before goes were recorded asks nothing.

## A part that starts at approval

On batched pull requests a part that waits on another part starts when that part is approved to merge, instead of when it merges.
Every dependency does this unless the first mate filed it as needing the merge: `needs_merge` on `create_task` names the `blocked_by` the part needs merged, not only their code, such as for a release, and `update_task` replaces or clears that list before the part starts.
A task that combines others (`merge_from`) never starts at an approval either: its start reads each listed task's closed, saved work, so each of its waits holds until that task closes (`TaskGraph.approvedPrerequisite`; `docs/task-record.md`, "A typed result and where a working copy starts").
A `start_at_approval` on it is refused, on filing and on `update_task`, and nothing is filed or changed.
A name that is not one of the part's waits, or the one its start mark names, is refused, and nothing is filed or changed.
`start_at_approval` names which wait the start follows when several could; it is one of the part's own `blocked_by`, set on `create_task` or, before the part starts, on `update_task` (a wait the same call adds counts), and an empty name clears it.
It chooses only while it names an unfinished wait; once that work merged or the wait was removed, the part follows the rule above among its other waits.
Without the mark the start follows the unfinished wait in the part's own project whose recorded base carries the most of the others.
Removing a wait takes its task out of `needs_merge` in the same write, and moving a wait to a replacement or a carrier moves the name with it (`TaskGraph.unlink`, `TaskGraph.moveWait`).
The tasks reader shows `start_at_approval` and `needs_merge` in the part's row and in its by-key read.
`TaskGraph.listReady` adds to the ready query each part whose unfinished waits are that prerequisite and the parts its recorded base carries, while the prerequisite is live and its merge approval is standing or spent by the merge closing it (`TaskGraph.approvedBase`, `TaskStore.listAwaitingApproval`).
A part the prerequisite was started on (its `built_on`), the part that one was started on, and so on down, are carried while each is live, approved to merge and not named in `needs_merge` (`TaskGraph.carriedBy`): the prerequisite's branch holds their work and the batch line merges each one ahead of it.
So a chain goes on at each approval with no depth limit: the third part starts when the second is approved while the first two are unmerged, even when it waits on both.
This holds only where the part's delivery is batched pull requests, since the batch line is what holds its merge behind the prerequisite; elsewhere every wait holds until the merge.
While that approval holds, the wait and the waits it carries neither hold the part's start nor its close; once an approval ends, the wait on that part holds again.
The part starts in a working copy built on the approved version, fetched from the prerequisite's pushed branch (`WorkspaceService.approvedBaseAt`), and records it as `built_on`; a part placed on a computer that runs work starts only where its prerequisite's working copy is.
Its brief names that version, says it is not merged yet, and tells it not to bring its branch up to date onto the branch work goes into while the prerequisite waits.
Its review, its line count and its story read its difference against that version while the part's version builds on it and has taken in nothing newer from the default branch, whether or not the prerequisite merged since, since a squash merge never puts that version on the default branch (`TaskGraph.startedOn`, `WorkspaceService.builtOnAt`).
A part on a computer that runs work is read there the same way: the revision read carries the approved version and answers the one it read from, and a computer without that change reads from the default branch, so its review brief names no approved version.
If the prerequisite loses its approval before it merges, the idle ladder tells the part's crewmate once for each approval that ends (`base-approval-ended`), unless the prerequisite closed: a closed prerequisite is never approved again, and the batch line leaves the part out in words while its branch carries that unmerged work.
The part then follows the part under it ("Following the part under it" below).
A prerequisite counts as merged only when it closed done by a merge, which spent its approval (`TaskGraph.mergedAt`).
A started part's close is released by the approval only when its `built_on` names that prerequisite, and a part started before it was approved keeps waiting for the merge.
Its approved merge waits in the batch line behind its prerequisite (docs/forge.md, "Batches of your own").

## An approved plan's chain

A plan, an answer task, can declare the tasks its approval files and what each needs, so one first mate call files the whole chain (`src/core/tasks/planChain.ts`, `src/shared/planParts.ts`).
Its plan card's `parts` name each part's id, title, optional `short_title` (`docs/task-record.md`, "A task's short title"), goal, optional project and `needs`, which is required and may be empty; each need names a part id, a step id from the same card's `required_actions`, or an existing task key, with the moment `approved` (the default) or `merged`.
`approved` covers a need on the other work's code, files or generated output, which its approved version holds; on batched pull requests the part starts on that version and merges behind it.
`merged` is for something outside the part's working copy that must see the work merged or released, such as a release, a deploy or a workflow that runs only from the default branch, and its `why`, 1 to 120 characters, says what (`planNeedSchema`).
A part's `kind` says what it delivers (`PLAN_PART_KINDS`): `implement`, `fix` or `chore` ships a change through its project's delivery, and `research`, `reproduce`, `retrieval` or `plan`, a read-only plan of its own, is an answer, which `startPlan` files with the read-only constraint, so it starts as an answer with no Delivery line and no pull request whatever its project's delivery (#401).
A new card names every part's kind, and emit_card refuses a part with none, naming the kinds (`missingKindRefusal`); a chain saved before kinds were asked for files a part with none as `implement` (`docs/saved-data-compatibility.md`, "Plan parts saved without a kind").
A part's `when` files it only when the captain's answer to that question holds one of the listed values, and its `review` is the planner's reason to recommend a careful review, which ticks the part's careful box on the card's rows; every change part's row draws that box, a card of one part too, so a plan of one part can still be built carefully, and an answer part's row draws none, since an answer ships nothing to review (`docs/card-authoring.md`, "Questions in the body"). emit_card refuses `review` on an answer part, and a merged need on one, since an answer never merges; a need on an answer part waits for its answer, never a merge (`answerPartRefusal`).
A new card declares no `when.careful`, which emit_card refuses, and nothing reads one a card saved before the ticks declared: a migration carried those cards into the ticks (`docs/saved-data-compatibility.md`, "Plan chains saved before the careful review ticks").
A step's `prerequisites` may name part ids beside existing tasks, and a step takes the same optional `when` as a part, so a step only one answer needs is filed only for that answer; a step's `when` on a card that is no plan's is refused, since only `start_plan` reads the answers.
The planner judges each need; the host only checks and files them.
The planner also judges how many parts a plan has, and the host counts none; a computer that runs work sends a plan card of more than 12 parts only to a home that lists `plan-parts-uncapped`, since an older home reads at most 12, and otherwise refuses it in words that say to declare the rest on a later plan card.
It sends a part of a kind other than `implement` and `plan` only to a home that lists `plan-part-answer-kinds`, since an older home reads only those two, and otherwise refuses it in words naming them.

When the card goes up the host checks the declaration and refuses the card with the reason when it finds a merged need without a `why`, in words that say what `approved` gives (`mergedNeedRefusal`), a part or step declared twice, a need that resolves to nothing, a need on the plan or one of its ancestors, a project that is not one here, a step prerequisite that names neither a part nor a task, or a cycle through parts and steps; nothing is kept (`planChainRefusal`).
`parts` on a task that ships a change is refused too.
The plan keeps what the card declared on its `requiredActionOffer`, the steps with their task prerequisites and the chain with each step's part prerequisites, and starts nothing (`keepPlanSteps`, `splitPlanDeclaration`); a revision replaces it, and one that declares nothing takes it back.

In such a card's body, after the plan's own words and questions and before its trailing folded sections, or last when the body ends in anything else, the host draws when each part and step starts (`planPartsStrip` and `placePlanStrips`, `src/core/orchestrator/planPartsStrip.ts`), then the plan's steps only the captain can do, each with its `when` in the option's words (`planStepsPanel`, `docs/required-actions.md`, "A plan's steps").
It is a chart: one row per part with the moment the graph would start what `startPlan` files for it, one per step with when its card shows, plus a part's or step's `when` condition in the option's own words, whether it plans first, and for another answer part that it finds the answer and changes nothing, and one per outside event or existing task a part waits on; beside each row's words, a bar of one length starts where its last wait clears, a dashed line runs from each wait to it, and the rows run in the order they start.
The bars are all one length because the app knows the order parts start in, never how long one takes, and the chart is drawn in markup alone, so the Mac and the phone draw the same body.
When every part and step starts as the captain approves, every bar would start at one place, so the host leaves the chart out: the rows keep their words, conditions and careful review ticks in a plain numbered list with no track, key or bar note, and an existing task already done, the only wait that clears that soon, gets no row of its own, since the waiting part's words name it (`rowList`).
A wait on an existing task already done clears before the part is filed, so its row still names that task while the bar it starts sits where the captain approves (`TaskService.blockerCleared`).
Lines leaving one place from different rows step back into their own source, so each reaches the bar it starts however narrow the track.
A line from an outside wait leaves its mark, and a part and a step waiting on one task's merge share that task's one row.
A part's careful review tick sits in its own row, under its words, and stepping to a tick from the keyboard highlights and scrolls to that row, never the whole strip (`frameQuestionScript`).
Under the rows a key names only the marks the chart draws: the dashed wait line, a part approved to merge, a part only some answers file, and the diamond of an outside event or existing task.
Every need reads as its work being done, which for change work is its merge and for a captain's step is the captain finishing it; only on batched pull requests does an approved need in the part's own project read as its approval, and when a part has several such needs and none of them carries the others, through the declared needs or an existing task's recorded `built_on` chain, the strip says all but one must merge first (`TaskGraph.approvedBase`, `carriedBy`), and its bar starts once the others merge and the one it keeps at approval is approved, keeping at approval the one that lets it start soonest.
A merged need's words add its `why`, so the captain reads what must see the merge.
A part's outside event (`waits_for`, "A part that waits for an outside event" below) is one more of its waits, read in the event's own words, so a part that waits for nothing else never reads as starting at approval.
A step's card shows once every part and task it names is done (`captainActionReady`).
Each line is a saved fact, so the Mac and the phone word it in the reader's language; a card that declares no parts gets no strip, and the host lists its steps instead when one carries a `when` or an outside event, so the captain reads each before approving.

Whether the captain's choice approved the plan, and what words sent with it change, are the first mate's reading.
Its `update_task start_plan` on the plan's key files the chain in one write (`startPlan`), after applying its `changes`: drop a part or step, file a part or step its `when` left out (`include`), replace a part's needs, replace or clear its outside event (`waits_for`), or change a part's title, short title, goal, project or kind; a new title without a short title drops the part's old one.
A change's needs follow a new card's rule, so a merged need without a `why` refuses the call; a chain saved before the `why` was asked for files as it was (`docs/saved-data-compatibility.md`, "Plan needs saved without a why").
A change naming nothing the card declared is refused with a list of the declared part and step ids, and a by-key `tasks` read of the plan shows its declared parts as `plan_parts`; any other change waits for the captain's word on a card.
A dropped part or step hands its own needs on to whatever needed it, keeping a merged moment, so no wait on it is left behind, and the answer names each part and step left out and why; a dropped part's outside event is not handed on, and the answer says so.
A change that leaves a cycle or an unresolved need refuses the call, and nothing is filed.

In that write each part is filed in an order where its part needs come first, when-ready, with the plan as basis, the plan's user words, its parent, and a constraint naming the part and what it needs, with each merged need's `why`.
Its parent is the plan's parent; when the plan has none and files two or more parts, it is the plan itself, so the stream keeps one head and no container task is added: pinning the plan lists its parts under it in Tasks' Pinned (`pinnedRowsOf` in `src/panels/now/rows.ts`), and a by-key read of the plan counts them.
Once the plan closed more than seven days ago, Tasks and the board list it in no Done group or lane unless it is pinned; its parts still read part of its key (`closedPastWeek`, `docs/task-board.md`).
The plan keeps its answered close while its parts carry the work on ("The close rules" below), and the next-move check reads each part on its own, as it reads any part under a task that delivers an answer, so begun work still always has a next move (INF-3846).
Under a plan with no parent, a part in a project other than the plan's stays without a parent, since a child lives in its parent's project; a plan of one part files it with none.
Each part and task need is a `blocked_by` wait; a merged need is named in `needs_merge`, and so is an approved need on work in another project, since the part's working copy cannot build on that project's unmerged branch, except a need on an answer part, which waits for its answer and never enters `needs_merge`; an approved need in the same project starts the part at that approval ("A part that starts at approval" above).
Each step becomes its own task as `docs/required-actions.md` ("A plan's steps") says, waiting on the parts its prerequisites name, and each part that needs a step is linked as blocked by that step's task.
The parts the careful answer names, or the call's own `careful` list instead, are filed at the Careful level (`carefulFromAnswers`); a tick on a part the answers leave out files nothing, and one on an answer part writes no policy, since an answer has none, so the part files without Careful and the filing is never refused.
The careful answer is the ticks' alone, on a chain whose card drew them, which the kept chain records as `rowTicks`, and empty when the captain cleared them all, so no answer about the approach is read as careful review; a chain kept without ticks, such as one of one part saved before a card of one part drew its tick, has no careful answer (`docs/saved-data-compatibility.md`, "Plan chains of one part saved without a tick").
Each part also keeps the captain's click that closed the plan card as its own origin, so its cards' line reads "You chose on" that card (`docs/card-authoring.md`, "The You asked line").
A part that builds a change reads the plan's card, choice and answers in its basis section; a part that is itself a plan, an answer, reads the same card, choice, answers and the words sent with the choice in a shorter section without the plan's reports, which it reads with `tasks` when its work turns on them (`renderAnswerBasisSection`, `src/core/orchestrator/intentBrief.ts`).
On a plan that declared parts, the answer also names each filed step no filed part needs, so the first mate reads whether the approval still wants a step whose work it left out.
The plan records what it filed, so a second call files nothing new and answers the same tasks.
The parts reach the feed and the gate sweep only after the write commits.

A plan saved with Save and defer files its chain only when the captain starts its saved build or asks to build it, which approves the plan as Approve and build would have.
On a plan whose card declared parts, the captain's Start on its saved build, or a drag of it to Queued, which counts as a Start, names that plan in the `captain-start` wake (`savedPlan`), so the first mate calls `start_plan` on the plan, with `changes` for words sent when saving, instead of `start_now` (`HostOps.unfiledPlanOf`).
That call files the parts in the build's place (`giveWay`): each live wait on the build becomes a wait on every filed part, keeping its merge mark, a waiter that named the build in `needs_merge` names every part there too, and the build is dropped as carried on by the first part; its pending Start ends with nothing started, so a build the close rule holds stays open, and it and other open work built on the plan are listed in the answer for the first mate to read.
Such a build never starts whole: while the first mate cannot answer its Start waits for it, and a turn that ends, fails or loses the wake without `start_plan` ends the Start, starts nothing and sends the `plan-unfiled` wake once, naming the build (`savedBuild`).
A plan of steps alone keeps its saved build, which starts as any Start does, since the steps do not build the plan.

When the first mate's turn on the plan's close has ended and a plan the captain approved with its card's default choice, with no words beside it, still has its chain unfiled, the sweep tells the first mate once (the `plan-unfiled` wake, `TaskStore.listUnfiledPlans`); any other choice or words are the first mate's to read, so they wake nothing.
The sweep runs at least once a minute, so that read seeks the unfiled chains through their own partial index (`task_permissions_unfiled_chain`), never every finished task by status.

## A wait on a later plan

Work can wait on a plan before the plan is answered, such as a part of an earlier plan that needs a later plan's work (INF-7341's plan, part 2).
The plan's answer is not that work, so a wait that closed done on a plan whose card declared parts holds the waiter's start (`TaskGraph.awaitingPlanParts`, read in SQL by `TaskStore.donePlansWithParts`, which seeks only the waits' own rows, so other closed waits are never composed): the ready query leaves it out, its row reads neither blocked nor ready, and its queue line reads "Waiting for the plan's parts to be filed", dated from the plan's answer or, for a wait added later, from that wait's own link (`TaskGraph.awaitsFirstmateGo`, which names this reason).
The hold reaches work that starts at an approval too ("A part that starts at approval"), since such work can wait on the plan beside its approved part.
Side-effect work is left out, since its own rule holds a wait closed with nothing merged ("A side-effect task" below).

In `start_plan`'s write, each wait on the plan of an unstarted waiter moves to each standing part it filed that no other standing part needs (`TaskGraph.carryPlanWaits`), since a part another part needs reaches the waiter through that part: the first such part takes it through `carryWait`, keeping its merge mark, when it began and a `needs_merge` name on the plan, and each other such part gets a wait with the same mark, named in `needs_merge` too when the plan was.
A dropped part takes no wait, a part whose wait would close a cycle is skipped, and a waiter no part can take keeps its wait on the plan, so it stays held.
A started waiter keeps its wait as it was.
The waiter's timeline records the move as a carried wait's does, and `start_plan`'s answer names each waiter and the parts it now waits on.
A wait added after the plan filed its parts moves the same way in the sweep, before the ready query reads it (`TaskGraph.carryLatePlanWaits`).

When the plan's chain was never filed, its filing left no part, or no part could take the wait, the sweep tells the first mate once for each plan and whether it was filed (the `plan-parts-wait` wake, `TaskGraph.listAwaitingPlanParts`), once its turn on each plan's close has ended, since that turn is where it files the parts.
For a plan never filed it calls `start_plan` on a plan the captain approved or leaves a saved plan's waiter waiting for the saved build's Start; for any plan it links the work that builds the plan, drops the task, or starts it with `update_task start_now` on the captain's word, which this hold does not refuse.
The wake names `start_plan` only when a plan it names is unfiled, since a filed plan's call already ran.
A wait on an answer whose card declared no parts, such as a plan of steps alone, clears at its close as any wait does.

## A part that waits for an outside event

A part can also wait for something outside the app, such as another project's release: its `waits_for` names an event as an Automation rule names it, `{integration, event, filter?, why}`, where `why` is the few words a person reads for it (`planEventSchema`).
The planner judges whether a part waits for one; the host only checks it can be watched and starts the part when it comes.

The host refuses the card, and `start_plan`, when no integration can watch the named event with that filter, with the integration's own reason (`HoldRules.eventRefusal`, the same check a saved rule passes).
`start_plan` files the part held on an at-time gate with no time and the event's `why` as its reason, inside the chain's one write, so the gate sweep never starts it early.
After the write commits the host saves a one-run event rule tied to the part (`HoldRules.watchStart`) and names it on the gate.
When the rule's event comes, the host lifts the gate, records on the part's timeline that its wait came, and runs the gate sweep, so the part starts once its other waits clear; while it waits, the part's row and tile say "Waiting for" with the event's words (`eventStartWait`, `queueWaitOf`).
A rule that cannot be saved lifts the gate at once and the answer says why, so the part never waits for an event nobody watches.

`update_task hold` with null on an unstarted part lifts its wait for its outside event, and its rule is let go with it; with `on_event` and no `until` it watches for the named event again under a new rule, with no time, and the hold's reason becomes what the part's row says it waits for.
Only its rule can lift the gate, which has no time, so when that rule is taken away while the part still waits - deleted in Settings → Automation, cancelled by the first mate, or let go by an older build after a downgrade - the host tells the first mate once, naming the event the rule watched (`HoldRules.ruleGone`; at each start, once Automation is bound and the first mate's wakes are attached, the event the part's plan declared; the `event-watch-gone` wake), and the first mate watches again, lifts the wait or asks the captain.
A rule is let go when its part closes or its gate stops naming it, as every held task's rule is (`HoldRules.letGo`).
A plan card's step for the captain takes the same `waits_for`, and its card waits for the event instead of a start (`docs/required-actions.md`, "A step's waits").

## A part or step that waits for a tag

A plan card's part or step can wait until one of the project's tags holds the work it waits on, such as an action that should follow the first alpha holding a change (INF-12051, finding 2).
It names the tag wait filed work takes ("A side-effect task" above), never a kind of its own: `moment` tag, with an optional `moment_tag` expression the tag's name must match (`planTagWaitShape`).
The planner judges whether a part or step waits for a tag; the host only checks the wait could ever clear.

The host refuses the card, and `start_plan`, when `moment_tag` comes without `moment` tag, when the expression does not compile, or when the part or step needs no part that ships a change and no existing task, since answers and steps merge nothing a tag could hold (`tagWaitRefusal`); a merge card's step takes neither field, since only `start_plan` sets it.
In its one write `start_plan` files such a part as a side-effect task with the tag moment and the expression on its shape, so every need waits for its merge and none starts it at an approval, and sets the same marks on a step's task through `update_task`'s own edit (`TaskService.updateFields`).
The tag watcher then reads them with every other tag-moment task (`TagWaits.look`): the part starts, and the step's card shows naming the tag, once a matching tag holds their merged work.
The plan card's strip names the wait in the part's or step's row, after its other waits, and a plan of steps alone lists it beside each step; `start_plan`'s answer names it too.
`changes` does not edit it: the first mate edits a filed part's or step's tag wait with `update_task`, as on any task.

## A side-effect task

An outside action that waits on work finishing, such as closing a work item, sending a message or posting an update, is its own task: a side-effect task, marked `side_effect` on its shape (INF-6776 part 1, the captain's pick "Its own task, waiting on every task that does the work").
The first mate files it with `create_task` `side_effect`, blocked by every task that does the work, and adds each piece filed later to its `blocked_by`; `update_task` sets or clears the mark before it starts, and the tasks reader shows it.
Its `tasks` read also gives `waits`, every task it waits on, closed ones too, since `blocked_by` names only what still holds it: once its waits closed and a tag held their work, `waits` is how a reader finds the work it waited on.
The same `create_task` call takes `unsafe_data_reader` beside `side_effect` and `blocked_by`, so a task whose item strangers can write to is filed as a fenced reader in one call; the mark is refused, with nothing filed, on work that is not an answer or on the personal workspace, as `spawn_crewmate` refuses it (`docs/agents-reach.md`, "An unsafe data reader").
How the first mate links work to an issue, ticket or request kept outside the app, and when the item hears how it ended, is the Outside work items runbook's guide (`docs/runbooks.md`, "Built-ins").
Whether words ask for such an action is the first mate's judgment (HANDOFF); words that only mention an item ask for nothing, and the builders' briefs carry no closing duty.

Every wait of a side-effect task needs the merge, a wait added later too: `TaskGraph.approvedPrerequisite` answers nothing for it, so no approval starts it, carries a wait for it, or releases its close ("A part that starts at approval" above).
A `start_at_approval` on it is refused, on filing and on `update_task`, and nothing is filed or changed.
It starts as any task does once each wait closed done and at least one of them merged; dropped work never clears its wait, and the first mate hears of that dead wait once (`listDeadBlocked`), so it points the action at the work that carries on, or drops it.
When the captain says how an item whose work stopped should hear it, the first mate, while the task is unstarted, records that in its goal, sets `moment` merge, which removes the tag gate a stopped change never reaches, removes each dropped wait with `link_tasks` and starts it with `start_now` once every remaining wait has closed, since `start_now` still checks the gate and every remaining wait (the Outside work items runbook's guide).

Its moment, `side_effect_moment` on its shape, says when the action happens: `tag` or `merge`, set by the first mate on `create_task`'s or `update_task`'s `moment` before it starts, and refused, with nothing filed or changed, on work that is not a side-effect task; clearing the mark clears it, and the tasks reader shows it.
The first mate picks it from how the project ships: `tag` where the project tags what it ships, with `moment_tag` matching the tags of the product the work ships in, `merge` where it makes no tags (HANDOFF).
A task with no moment starts at the merge, as one marked `merge` does.
A tag-moment task stays unstarted until one of the project's tags holds every merge it waits on (`TaskGraph.awaitingTag`, INF-7716's plan), read by the host with git (`docs/task-record.md`, "A tag wait"): each wait's merges, its own or, for a parent the host closed when its last part merged, each merged part under it (`TaskGraph.mergedWork`); `waitingOn` names each such merge, so it is blocked and never ready, and `TaskGraph.listReady` leaves it out.
A wait closed done without a merge, such as an answer, waits for no tag; a merge is the record's own fact (`TaskGraph.workMerged`): a merge that spent its approval, or a done close the record calls `merged` or `landed`.
A replaced piece's wait moves to its replacement (`TaskService.moveWaits`), as every wait does.
Its optional `side_effect_tag`, set through `moment_tag`, is a regular expression the tag's name must match, such as `^v[0-9]`; one that does not compile, or one on a task whose moment is not `tag`, is refused, and leaving the tag moment clears it.
Its queue line reads "Waiting for a tag holding X", naming those merges, once nothing else it waits on is unfinished (`queueWaitOf`), and its brief names the expression and asks its crewmate to name the tag.
A release moment an earlier build saved reads as the tag moment with no expression (`docs/saved-data-compatibility.md`, "Release waits moved to tags").
A step for the captain takes the same mark, moment and expression while its card waits, and the tag holds its card instead of a start (`docs/required-actions.md`, "A step's waits").
A plan card's part or step can name the same moment and expression, which `start_plan` sets as it files it ("A part or step that waits for a tag" below).

When every wait closed done and none merged, such as a plan never built or a reproduce step that did not reproduce, nothing shipped for the action to tell, so the task stays unstarted instead of starting only to say so (INF-7198's plan, part 3).
`TaskGraph.nothingMerged` names those waits, the ready query leaves the task out, its row reads neither blocked nor ready, and its queue line reads "Waiting for the first mate's go", so only a start begins it.
The ready sweep tells the first mate once for that set of waits (the `nothing-merged` wake, `TaskGraph.listNothingMerged`), once the first mate has finished a turn on each wait's close, since that turn may file the work built on it; it links the work that ships the change, drops the task, or starts it with `update_task start_now` on the captain's word, which the task's goal may already record, so the wake asks the first mate to read that goal before asking the captain.
A wait counts as shipped by `TaskGraph.workShipped`, when it has any merge in `TaskGraph.mergedWork`: closed done by a merge that spent its approval, or with the closed reason merged or landed (`TaskGraph.workMerged`), or done with a part under it that shipped, as a parent the host closes when its last part merges.

A wait whose answer carries on in other work moves to that work: before the ready query reads it, the sweep turns each wait of open, unheld, when-ready side-effect work on a task that closed done with nothing shipped into a wait on each task whose basis names it and that is live or shipped (`TaskGraph.carryAnswers`), as a replaced piece's wait moves.
Work built on it that closed without a merge, a dropped one, the host's own delivery machinery and other side-effect work take no wait, so a wait never moves back; a move that would close a cycle is skipped.
The waiter's timeline records each move as a carried wait's does.

A wait also clears when work closes done without a merge, so the task's brief names each wait from the record at its start: its key, title and how it closed - merged, with its merge commit, done with its reason and shipped by its merged parts, each with its merge commit, done with its reason and no merge, dropped with its reason, or still open (`renderSideEffectSection`, `src/core/orchestrator/sideEffectBrief.ts`).
Under each finished wait it adds the summary of that wait's newest report and the typed result its reports last carried (`TaskService.latestResult`), so its crewmate can say what a reproduce step found without reading tasks; an open wait's report is progress and is left out.
Under an unsafe data reader's wait it serves that reader's report itself, kept between reader-data marks with their reminders since it was saved, since its saved summary is the host's own line and its report takes no result.
The same section tells its crewmate to act only once every wait that ships a change merged, through the item's tracker's integration or where the project lives, and to do nothing outside when a wait was dropped or its change closed without merging.
The same section names the task's moment.
On a merge-moment task whose words name a release or a tag as the moment, when no tag holds a merged wait yet, the crewmate reports it, and the first mate holds the task on "Work reaches a tag" naming that work and the product's tag expression (`docs/automation.md`).

## A task assigned to the first mate

A task whose work only the first mate can do with its own tools, such as a change in the app itself - an Automation rule, a setting or a direction - is assigned to the first mate: `doer` `firstmate` on its shape (`WorkShape.doer`, `assignedToFirstmate` in `src/shared/routingPolicy.ts`; INF-8452, the captain's "assigned to first mate").
It is ordinary work in every other way: it shows in Tasks with Start, waits on other tasks only through `blocks` links, takes the ready query and the start policy, and closes or drops as any task does.
The first mate files one with `create_task` `doer` `firstmate`, and a merge files one for each after-merge step left to it ("After-merge steps" below).

Starting it hands it to the first mate instead of a crewmate (`handToFirstmate` in `src/core/orchestrator/firstmateHandoff.ts`, writing through `TaskStarts.handToFirstmate`): the captain's Start, the first mate's `start_now`, and the ready sweep once nothing it waits for is open all do.
One filed with nothing open to wait for - an after-merge step with none, or one the first mate files to start when ready with nothing in its way - is handed by its filing, with no wake, since the merge's settled wake or the filing's answer already names it.
The hand-off opens no session and leaves the task open with no start time, so no crewmate shows for it; its timeline gets a status line marked `handedToFirstmate`, and its start policy turns `on-request`, so the sweep hands it once.
A start the first mate did not make itself - the captain's Start or the sweep - wakes it with the task's key and goal (`firstmate-task-handed`, `src/core/orchestrator/startWakes.ts`); the first mate's own `start_now` answers it directly.
The task view carries `firstmate`, `assigned` before the hand-off and `handed` after, so Tasks shows a handed task under Working, read as With your first mate, with Start and the Queued moves off, though it stays open with no session.
A second start from any other path is refused (`HostOps.startRefusal`), answering that the task is with the first mate already; a start that reaches a task handed already, such as one dragged to Queued, puts it back on request, so the sweep never reads it as ready again.
Once handed, nothing waits for its start (`TaskGraph.awaitsStart`): work linked to wait on it waits on the first mate, so it gets no wake or Heartbeat row about work nobody has started, and a crewmate whose checks wait on it is told it is with the first mate.

Every first mate context lists each live task assigned to it in `firstmate_tasks` (`docs/orchestrator-contract.md`, "What a context carries"), and Heartbeat's standing list shows each as a `firstmate-task` row (`docs/report-sort.md`, "The standing list"), until it closes; the `backlog` count leaves them out.
The first mate closes one with `settle_task` done, why `finished`, evidence of what it changed and what shows it, and a closing sentence naming it, or drops it with `update_task` `drop` and a reason; `settle_task` refuses any other why, and finished with no evidence (`DoneClose.closeFirstmateTask`), and no host code judges whether the work is done.
The captain's own words, or Close as done on its record, close it with no evidence asked.
An earlier build reads no `doer` and treats the task as crew work (`docs/saved-data-compatibility.md`).

## Following the part under it

A started part follows the part its `built_on` names while that part's work has not merged (`IdleLadder.followBase`, `newestBase`).
The part under it's newest approved version is the newest head its standing approval covers: the approved version, or the last repair a kept approval accepted (`TaskGraph.newestApproved`).
A part that starts at its prerequisite's approval starts on that version, and a prerequisite that merged counts as merged at the version its merge's receipt names (`TaskGraph.mergedAt`), so a part replayed onto a repaired version is not left behind once that version merges first.
When that version is newer than the part's `built_on.head`, unless the approved batch can carry the part as described below, the idle ladder tells the part's crewmate once for each such version (`base-moved`), naming the old and the new version so it replays only its own commits onto the new one.
For a child already approved for the same project's batch, the approval can bind its exact head to the earlier parent's standing approval and admitted base.
The batch tests whether the parent's own difference replays unchanged and the child's own difference fits after every preceding member (`docs/forge.md`, “Batches of your own”).
A parent not yet carried waits; a child that fits keeps its branch, review, approval and recorded build base unchanged.
The idle ladder reads the batch's version-bound decision rather than running Git on each sweep; a real clash with an intervening change calls for rebuilding on the combination, not on the parent alone.
Without the original boundary or the same standing approvals, the usual recovery applies.
If the parent merges separately, the batch checks its receipt; a child still on the earlier parent receives one instruction to rebuild only its own commits on the fetched default branch, even across restarts.
When the part under it closes without merging, the idle ladder tells the part's crewmate once (`base-closed-unmerged`), naming the version it was built on and the newest version that part's approval covered, to report to the first mate, which decides whether the part is rebuilt without that work, waits for the work that replaces it, or is dropped; the steer the closed wait would send otherwise is not sent, since this one says more.
Each steer rides the durable inbox under a name of its own, so it is queued once, even across a restart, and the parts above follow one level at a time: a part hears only when the part directly under it has a newer approved version.
Where the host reads the part's version - its review commission, its merge card and its kept approval's repair, declared or accepted by an assessment - `followBase` moves `built_on.head` to the newest approved version under it once that version is in the part's version, through the one writer (`TaskPlacement.setBuiltOn`).
Its review, line count and story then read its own difference against the moved version, and a re-review after a passed review lines up its own commits against that version.
A merge card, whether shown with `show_merge_card` or `emit_card`, at a version that does not hold the newest approved version under it is refused in the batch line's own words (`LEFT_OUT_WORDS.behindBase`), since the batch would leave it out; a version this computer cannot read is left to the batch line.
A version rebuilt on a batch version that carries the part's newest approved version holds that version through the batch and is not refused (`versionsCarrying`, docs/forge.md, "A change rebuilt on an open batch"); a part whose current tell names such a batch version while that batch stands as told, open on its branch with the same changes at the same versions or, for a practice version, with those changes still ahead, or whose version in line is marked as rebuilt on one, is not also told that the part under it moved, while an earlier tell or one whose batch closed silences nothing (`rebuiltOnCarrier`).
A kept approval's repair onto that version names it as `newBase`; whatever `newBase` a repair names, its approved paths are read from the version of the part under it that the approved head was built on, the newest of that part's pushed versions the approved head holds (docs/delivery-rigor.md, "A kept merge approval").
That version is stored with an unknown repair when it is declared, and the repair's assessment or the review that settles it is briefed from it.

## Gates on active rows

The gate is one hold, read by every reader of "is this task moving, and whose turn is it" (the primitives review's P2, captain-approved 2026-09-26).
It holds an **active** row as it holds an open one: `flagsOf` and the board's view both report `held` whenever `gate` is set, and the board's `needsYou` counts a `captain` gate whose ref is a durable open card.
`waitingCardId` is separate: only an eligible shown ready decision, not the gate itself (`docs/task-record.md`, "Ready waiting is a presentation projection").
On an active work row the `captain` gate is written in one place, `IdleLadder.syncCaptainGate` (`src/core/orchestrator/idleLadder.ts`), from a card with actions up about it (on it, or its reviewer's question card about it, INF-5004; the one the gate already names while it stays up, else the newest), or a wait on the captain its crewmate declared.
Every card placement and departure, cap and answer runs it; a change on an idle record restarts its idle clock (`docs/report-sort.md`).
These writes are machinery: no timeline event of their own - the card and cap events already say what happened.

An `at-time` gate on an active row is a timed wait.
The sweep's active branch walks `listActive()`: it heals each work row's captain gate, and a due `at-time` gate is cleared into **one steer on the task's own lane** - the idle ladder's steer path, actor `supervisor` (`timedWaitOver`, worded by `renderWake`) - never a dispatch.
A wait on another task ends the same way when that task closes: one `dependency-closed` steer per closed task, once, or `base-closed-unmerged` for a task built on that work when it closed without merging (`docs/report-sort.md`, "A wait on work underway moves on its own").
A baseline wait also resumes sooner, when the own run of the check it names on the branch work goes into passes (`docs/forge.md`, "A main failure's wake").
A wait the first mate recorded can end sooner: a report from the task it waits on wakes the first mate, which passes on a finding the waiter was held for and removes the link (`docs/report-sort.md`, "A hold on a task's finding ends when that task reports it").
The wait's end opens a new idle episode, so the turn it starts is the task's own.
It has two writers on an active row: a crewmate's report that names `check_back` (`TaskService.turns.recordReport`, `docs/report-sort.md` "A check-back on a running job"), and the first mate's hold, `update_task` `hold` (`TaskService.turns.hold`, `docs/report-sort.md` "Holding a started task until a time").
Any turn's start clears it (`TaskService.turns.clearDeclaration`), with the rest of a report's declaration: the task is moving again, so its idle reminders count from that turn.
A hold that ends sooner on an event names its Automation rule in the gate's `ref`, and that rule's run ends it as its time would (`docs/automation.md`, "A rule that ends a hold").
A crewmate declares a wait with `waiting_on_captain` (`docs/report-sort.md`); the host does not parse a free-text wait.

A host card with actions and no task files an open `operation` row, `captain` gate ref = the card id (`TaskService.capture.fileHostCardTask`), so the host's own asks count as waiting on the captain while their shown decisions are ready, like every other card.
An explicit choice closes the row `done/answered`; host withdrawal records `dropped/superseded`, and a recorded terminal dismissal records `dropped/cancelled`, with no feed line (host bookkeeping).
The minus is not a terminal dismissal: it keeps the host card, its operation row and its captain gate open without choosing or declining.
The sweep closes a row whose card is gone and files one for a host card that has none, as it does for first mate decision rows (`openCardTaskFor` finds either).

A row whose blocker was **dropped** is a wait that cannot end: `listDeadBlocked` feeds one `[fm-op]` wake to the first mate (`wakeDeadGate`, cards/tasks/agents P0), once per edge, using its blocker and latest link event (creation time for edges without a link event) under the waiting task’s ref, even after the first mate acknowledges the wake or the app restarts.
Removing and recreating the dependency starts a new wait and gives the first mate one new wake.
The row stays as it is: no card, no hold.
The first mate's own tools are the ways out: `link_tasks remove` the dead edge (the sweep then starts it), `update_task drop` it too, or leave it waiting.
`update_task start_now` refuses while the dead edge stands, because the wait is the edge.

## Follow-ups are not children

A follow-up is not a child.
`fileFollowup` sets **no `parentId`** (it passes `projectId` instead, keeping the origin's project and repo) and the `discovered-from` edge carries the whole relationship.
The one way a follow-up holds its origin up is `blocks_me`, which adds a `blocks` edge and says so in the refusal.
While nobody has started it, every report from the origin wakes the first mate and names it (`docs/report-sort.md`, row 2a).
Migration 26 detaches the redundant parent edge from every live row whose parent is also its discovered-from origin, recording each in `followup_parent_backfill`; `blocks` edges are untouched, and closed rows keep their history.

A detached follow-up must stay findable, so its origin is shown wherever the parent used to place it: `found on SCR-1` in the context-block index (`indexGraphNote`), `discovered_from` and `follow_ups` on a by-key `tasks` read, and rows under the settle card's strip, labelled "Filed while working on this", one per open follow-up with its key, title and one word (must close first, starts once this merges, “after this merges, waits for your Start”, working, queued, backlog) chosen from the links, status and start policy, never the title (`followupNotice`) - the one moment those follow-ups bear on the decision to land.
A follow-up waiting for this merge reads its start policy first: on request it reads “after this merges, waits for your Start”, since the merge frees it for the captain's Start and never starts it; when ready it reads starts once this merges.
Each row's hover sentence adds a crew filing's standing with the first mate, as its Backlog wait reads it (`crewFilingStateOf`): the first mate's verdict, or that the first mate has not looked at it yet.
The word must close first marks a follow-up whose wait holds this merge until it closes, read as the close gate reads it (`holdingClose`); a wait the captain's words passed reads free and takes one of the other words.

## The close rules

A parent closes only when every child is closed (`TaskService.graph.closeRefusal` names the open children by key) - except delivery machinery: a child the HOST commissioned as part of delivering its parent (a `host:*` kind_source: the independent review, and the independent assessment of a kept merge's undecided repair; `TaskService.isDeliveryChild`) carries no intent of its own, so it never holds the parent's close, keeps the parent the host gave it (`setParent` refuses), and is retired by the supervisor whenever the parent closes, in any direction (`docs/delivery-rigor.md`, the reviewed sequence).
The parent edge is the only stored review-to-builder join: which review a builder's verdict came from is read off it (`TaskService.graph.verdictReviewOf`), never cached on the builder.
The host records no `blocks` edge from a review onto its builder (INF-1876): whether a merge waits for the verdict is the care runbook's guidance, and the edge an earlier release recorded is removed at the upgrade (`docs/saved-data-compatibility.md`, "The review's edge").
A task also does not close while something it waits on is still live work - open or active (`TaskService.graph.blockerRefusal`, over `blockersHoldingClose`, which reads every live `blocks` edge into the task, INF-3167): a wait has one meaning whoever recorded it, so work still under way never readies the merge of what waits on it.
Its refusal names the ways out: the blocker's close (its merge, or `settle_task` done, why `answered`, when it is a step whose report was all the waiter needed), dropping work that is not wanted, or `link_tasks remove` only when the wait names the wrong task.
That wait is a soft hold (`waits`): the captain's recorded override passes it, and a close refused on it says so (`docs/delivery-rigor.md`, "The holds").
A **dropped** blocker clears a close, and only a close - for readiness it is a wait that can never end and the first mate answers the dead-gate wake, but that wake names open rows only, so an active task held by a dropped blocker would strand with no way out.
A `discard` abandons the work rather than completing it, so a wait never forbids it; only containment does, and only on the first mate's own drop (`closeGateRefusal`, `settleRefusals.ts`): the captain's own drop keeps open parts planned (`docs/task-record.md`, "One drop").
A crewmate's merge card is refused at emit time while that same rule would refuse the click (`CrewmateCards.addCrewmateCard`; open children stay a click-time choice because the captain can override them).
The `link_tasks` description says a blocks link holds the start and the merge until `from` closes, and that on batched pull requests the start comes at `from`'s merge approval unless `to`'s `needs_merge` names `from`.
It says `related` is for work neither task is waiting on.
The first mate records every wait between tasks as `blocks` that turn, from the task whose close gives what the waiter needs, so Tasks draws the arrow and the wait holds, and adds a wait whose merge an unstarted waiter needs with `update_task` `blocked_by` and `needs_merge` in one call, since on batched pull requests a link alone starts it at the other task's approval, possibly at once; when only part of a task would give it, it splits that part into its own step or folds the waiter into that task, never recording a wait that holds nothing (INF-3167).
A click refused by a wait reads in plain words on the feed (captain, 2026-10-01: a second Merge click was needed after a tracking-only wait).
Because every live edge gates closing, `flagsOf` reports `blocked` for **active** rows too: a task its crewmate works past a recorded wait must say it is held rather than look free until the merge refuses.
When the captain's recorded override passed that hold (`overridePasses`, `docs/delivery-rigor.md` "The holds"), the row reads free, as its Blocked by and the close gate do.

A task whose deliverable is an answer closes on a third path (captain F2 A): the captain's choice on its own crewmate's card closes the row `done/answered`, and `merge-pr` and `land` are refused on it outright, because it ships nothing.
A card its crewmate declared `continues`, something it goes on from such as a consent, a card asking to send a kept write and a card handing the captain the task's browser (`browser_handoff`, INF-1322) are not that card: their choice reaches the crewmate and the row stays active (INF-1226, `docs/card-authoring.md` "An answer task's card is its deliverable").
A choice made while the crewmate is still working outranks the cancel of that turn (INF-721): the close stops the turn, and that turn's end, before or after the close, neither relabels the row nor drops the `answer-closed` wake the first mate is owed (`CrewSessions.stopRuntime` marks the runtime settling, and `finish` leaves the record to the close).
The captain's close control is not a choice and never ends work: it puts a decision or pending card aside, or reads an ordinary note.
An ordinary note read acknowledges its message and reaches its crewmate through `card-closed`; a duplicate closure also reaches the author, but is not an ordinary-read acknowledgement.
Putting a card aside or reading a marked saved answer sends no author wake and does not acknowledge that saved answer.
Only explicit Done receipts the marked saved answer (`CardService.finishAnswer`, `answer-done`); for an answer deliverable, it closes the row `done/answered` without a `card-closed` wake.
After an ordinary read, the crewmate reports `finished` if nothing remains, and the first mate can close the answer row with `settle_task` done, why `answered`; the read itself never closes it.
The row lists under the now panel's `landed` group like any other closed work and reads `answered`.

Whether an answer task is an internal step (captain's call C, 2026-09-24: "intelligent judgments ... handled mostly through instructions") of a sequence the first mate runs, or something the captain asked for personally, is the first mate's judgment: it declares a step when it creates it (`internal_step` on `spawn_crewmate` or `create_task`, stored on the shape), and no rule reads the parent, the kind or the words.
Absent is the captain's own ask, which is also every row from before the field.
One typed fact sets the mark without the first mate (INF-7712 part 1, the captain's "A task an automation leads to raises no outcome card and never waits for your Done"): work filed or started while answering an automation run, or a crewmate's report or a notice about a task an automation leads to, with none of the captain's words on the way, is stored with `internal_step` unless the first mate passed `internal_step: false` for a run's one answer to the captain, such as a briefing (`Intake.crewStarted`, `TaskCapture.automationLead`).
A follow-up a crewmate of such a task files saves the same automation run as its own origin and carries the mark (`TaskService.fileFollowup`); one the captain chose, such as an offer row, does not.
A task stays the captain's once a message of theirs started it or a report passed their words on, and one the host marked is theirs again when they start it, by message through `update_task` `start_now` or by its Start.
The host keeps its mark on the origin note that set it (`HOST_MARK_KEY`), and the newest line about the mark says whose it is: an `update_task` edit of `internal_step` after it, marking it again included, makes it the first mate's declaration (`TaskCapture.hostMarked`).
That start clears only the host's mark, and only in the one write that hands the crewmate's first brief to its inbox, where every start decides and words who the answer is for (`TaskCapture.commitBrief`, `CrewBrief.withAudience`): a Start refused, waiting on the first mate, waiting for room, a sign-in or a model, or one that goes back in line, fails or stops before that write, leaves the task the crew's, and a start that did not reach the inbox keeps the captain's start for the next one (`CrewStarts.captainStarts`, kept in memory like a pending Start, so a restart leaves the task the crew's).
A notice about the captain's own Start offers no automation to the work filed while serving it.
A follow-up the captain chose keeps only the run it came from, on the note that files it (`RUN_NOTE_KEY`), as does a program a crewmate of such a task starts; its parts read their program's.
Start again saves the dropped task's run and the host's mark, when the mark was the host's, on the fresh row it files (`TaskCapture.carryStartAgain`); a `replaced-by` link to a task that already existed carries neither.
Start again the captain asks for, by its button or by a message through `update_task` `start_again`, is the captain's start of the fresh row.
Who the row's own answer is for does not change where work it leads to came from: work filed from its crewmate's word-less report, a notice about it or a follow-up its crewmate files leads back to the run it keeps, and is the crew's (`automationLead`'s kept run).
`settle_task` done, why `answered`, lets the first mate close an IDLE answer task it declared a step `done/answered` once a planned or started task names it as its `basis` - its answer carries on in that task's brief (`DoneClose`, the one close as done; `docs/task-record.md`, "One close as done").
It closes a step the same way when a live task waits on it through a `blocks` link (FI3-422): the step was run for that task, and its close as done is what clears the wait, so a finished check never holds that task's merge or has to be discarded; a task naming it as its basis comes first.
The feed says where it went ("KEY answered: its answer carries on in KEY \"title\""), never "discarded".
A step whose crewmate reported its answer closes the same way when nothing builds on it or waits on it (INF-1137): the first mate passed the answer on itself, as by a steer to a task already under way, and the feed reads "Answered: its crewmate reported the answer", so a finished investigation is never announced as dropped.
The same close takes an answer the captain asked for once its crewmate's report declared it finished (`delivery.finishedAt`, FI3-435), with nothing built on it required.
A verified file delivery through `steer_crewmate files_from`, or a plain result choice on the crewmate's card, records a durable result-handoff receipt (INF-1426).
`settle_task` done, why `answered`, also closes a reported, idle task with that receipt, without requiring `internal_step` or an answer deliverable.
The first mate judges whether the result completes the task; the receipt proves only that it was handed on.
Consent, browser handoffs, continuing cards, invalid actions and dismissals record no result receipt.
Closing on its own, the first mate's close is held on a task still working or with guidance queued, one whose crewmate has not reported, one whose own pull request reads open, one whose commits are not merged when the close names nowhere else the work went, an answer the captain asked for and has not read, one whose own answer card is still up, one whose card still asks the captain something, and open children or dependencies.
An answer carried on by the task the captain's reply under its own answer card started is read and answered, so neither its unread answer nor its answer card still up holds it (`docs/task-record.md`, "One close as done").
Each is a soft hold the captain's own words pass (`captain_words`).
A first mate note on the task stays on the stack through the close, the same as a crewmate's note, until the captain closes it.
Discard and Drop task close through the one drop (`docs/task-record.md`, "One drop"); `interrupt_crewmate` cancel and `update_task drop` keep their own closes.

A **container completes with its children**.
A parent that never started - on request, no crewmate, no working copy, no card of its own open - has nothing of its own to settle, so the ready sweep closes it.
Once every child is closed, the ready sweep (`TaskIntake.completeContainers`, which runs after any close) closes it through `TaskService` as the host: `done/finished` when at least one child is done, else `dropped/cancelled`, with one feed line ("KEY done: everything under it is finished", or "stopped: nothing under it went ahead").
A parent that carries a crewmate, ever started, or still has an open child is never touched, and `closeRefusal` is unchanged.
The sweep runs after every close and every minute, so it counts the parts of every parent that could close in one read (`TaskService.childCounts`) and reads a parent's parts whole only once every one of them closed, counting again after each close it makes (INF-5130).
It also waits while the first mate's lane still holds news about one of its parts that no turn has finished on (`InboxStore.holdsUnhandled`, INF-3846): the approval of a plan closes the plan, and the first mate's answer to it may file the parts the plan named.
It also waits while the first mate's turn that closed one of its parts still runs (`TaskIntake.firstmateTurnBegan` and `firstmateTurnEnded`, over the task change seam, INF-4509): that close purges the part's news, so the lane alone cannot hold it, and the sweep judges it again when the turn ends.
When the first mate's `settle_task` or `update_task` drop closes such a parent's last open part, the answer names the parent, its goal and its basis, and says it closes when the turn ends unless a part is filed under it (`TaskIntake.parentCloseNote`); whether the goal is met is the first mate's judgment, never the host's.
Once that turn ends and nothing new is under it, the next sweep closes it.
A parent tells the truth about its parts: a container the host closed opens again the moment a live part is filed or moved under it (`containerParents.ts`, in the same write as `TaskService.create` or `setParent`), with a timeline line naming the part, recorded as whoever filed or moved it.
It opens before that write's wait checks, so a part that waits on the container, directly or through other tasks, is refused as a circular wait and the opening rolls back with it.
The same sweep first opens again, as the host, every container closed while a part under it is live (`TaskService.reopenHeldContainers`), which corrects parents an earlier release closed before their parts were filed.
No site opens a container one of its live parts already waits on: opened, it would wait on its own part and neither could ever move, so the sweep leaves it closed and a filing or move under it is refused with the circular-wait words (`TaskService.containerLoop`).
Only the host's container close (a `finished` or `cancelled` close with `data.container` on its newest status line) opens again: a parent closed for its own reasons - its merge, its answer, the captain's drop, which keeps open parts planned on purpose - keeps that close, and a part filed under it carries that work on.

`settle_task` in every mode and every settle through `SettleService.settleTask` check these first.
An externally delivered work task closes `done/released` through `settle_task` done, why `released`, with a specific verified release named in `evidence`; closing on its own, the first mate needs an idle reported task and none of its own pull requests reading open, and the close records each of its pull requests and its working copy as it read them, unread included (`docs/task-record.md`, "One close as done").
A pull request of its own closed without merging, or commits only history calls unmerged, such as a squash merge's originals, do not refuse it: the close keeps those commits on the task's kept ref (INF-2628).
The release evidence is recorded in its close event.
Ordinary work declared `in_folder` closes `done/finished` through `settle_task` done, why `finished`, after the first mate verifies its reported result and supplies `evidence` (INF-1279).
The close records the declaration through the existing close owner without changing the project folder, preserving edits, staged work, stashes and unpushed commits.
A change task with a working copy or branch of its own that delivered no change, such as a triage whose fix went to another task's branch, closes `done/finished` the same way (INF-2971): the host reads that copy where it ran, as a discard does, and records `noChange` beside the evidence when it holds no commit or uncommitted edit.
A copy that holds work is held by the delivery proof unless the close names where the work went; one that cannot be read is recorded as unread and never holds the close.
Every settle refusal names what would close the task, so finished work is never discarded for want of a working close.
The host checks these typed facts, never the meaning of the evidence; verification remains the first mate's judgment, not a publication-specific state or a substitute for merging.
A missing proposed change, a note dismissal or an unverified assertion never closes work; the host does not infer delivery from either.
Each close refusal is a structured `SettleRefusal` (`{ refused, task, tasks, ways, text }`, cards/tasks/agents P2 WI-12): the tool returns its `.text`, and the ways out ride the settle wake as a fenced JSON block the first mate carries as effect buttons - a merge that keeps a task's open children planned is `settle_task` with `proceed_with_open`.
`update_task drop` on a parent with open children needs `confirm`, which drops the open descendants as `superseded` (deepest first) and then the parent as `cancelled`; work a crewmate holds (an `active` row, idle included) is never dropped from a field edit - that stays with settle_task and its unlanded-work guard.
Host closes (a failed turn, a cancel) are unguarded by design: a record must always be able to record what happened to it.

## Tools

The first mate (`src/core/pi/taskTools.ts`): `create_task` (plan without starting by default: the title with `short_title`, the intent - goal, the user's words, and the same `constraints` and `delivery_note` `spawn_crewmate` takes, one shared schema, so a planned step's brief prints a free constraint verbatim under the user's words - `parent`, `blocked_by`, `start_policy` defaulting to on-request, `captain_stop` - recorded at filing when the captain chose to file it for later, as on `update_task` - `priority`, and `basis` - the same fact `spawn_crewmate` carries, recorded as named, a `basis` relationship (`docs/task-record.md`, "Relationships"), its verdict derived at every read and never stored, since the task it names is usually still running when the step is planned; `docs/task-record.md`), `update_task` (`start_again` on the captain's request to replace dropped work and start it, returning the new key; otherwise title with `short_title`, goal, priority, start_policy with `captain_stop` - the first mate's record that the captain asked for the wait, which the next-move check reads as the captain's stop (`docs/report-sort.md`, "The next-move check") - parent, project for open workspace-less work, `override_model_id` - the model the captain named for a filed task, which keeps its key and links and starts on it with `start_now` in the same call (contract v4.46, FI3-436), and on started work moves the task there between turns (INF-849, `docs/task-record.md` "Moving a started task to another provider") - `unstick`, the first mate's answer to a task stuck at its provider or held after the app stopped under its turn twice - `restart` continues it in a fresh conversation, `move` moves it to the app's pick off that provider (`docs/inbox.md`, "Stuck at its provider" and "A turn the app stops under twice"), and with `refusal`, the provider's words the first mate read in any started task's report, holds that account, so no new crew work starts there and crew work already on it waits, except the account the first mate runs on, before it moves (`docs/inbox.md`, "A refusal in a crewmate's report"), and `restart` also replaces a crewmate's conversation the context limit filled twice (`docs/firstmate-runaway-hardening.md`, "Conversation length") - `runs_on`, where the captain said a task that has not started runs (`docs/helper.md`, "A task's own Runs on"), `withdraw_merge`, the captain taking back a merge the captain clicked, which keeps the work and holds its merge for the captain's next click (contract v4.67, `docs/delivery-rigor.md` "A kept merge approval"), `override`, the soft holds the captain's words in this turn pass and for how long, which the host refuses in a turn without the captain's words (`docs/delivery-rigor.md`, "The holds"), `take_back_yes`, the card id of a yes the captain gave on the task or on work it carries on, taken back on the captain's words (`docs/delivery-rigor.md`, "What the captain already allowed"), or `drop` with `reason`, `confirm` and `replaced_by`, the task that does the dropped one's work, which writes a `replaced-by` link before the close), `link_tasks` (`from`, `to`, `type`, `remove`), and `tasks` (the query: project, status, key, text, parent).
The first mate's `create_task` and `update_task` calls setting `start_policy: "when-ready"` must declare `blocked_by` in that same call; `[]` explicitly declares none.
An omitted list is undeclared, not independent: either tool returns the same typed refusal before any write or combined `start_now`.
Creation records its declared prerequisites atomically with the new row.
An update adds each declared prerequisite that is not linked yet, in the same step as its field edits, and never compares the list with the current links or removes one.
Ids and keys name the same task, and duplicate references count once.
A cycle refuses the whole update, so its field edits and the new link do not remain.
An already linked prerequisite is left as it is, including one whose task has closed.
`link_tasks` remains the way to remove a wait.
Removing `blocks` also clears standing baseline diagnosis references from the waiting task to that owner, even when no graph edge exists; the check failure and diagnosis evidence remain recorded.
On-request creation and updates still need no declaration, so the first mate can file related work safely, add its links, read back the graph, then start ready work within the captain's authorization.
This is a generic input requirement, not a rule over plans, titles, parents or sequence labels; automatic scheduling and explicit independent work otherwise behave as before.
`spawn_crewmate` gained `parent`, `blocked_by`, and `priority`; `after_task` stays as an alias of `blocked_by`.
`spawn_crewmate`, `create_task` and `update_task` take `result_schema`, the JSON Schema a task's report `result` must fit, `branch_from`, the task whose last commit its working copy starts at, and `merge_from`, two or more tasks whose saved work it combines, each listed task still open or running added as a `blocks` wait; the schema and `merge_from` live on the shape and `branch_from` is a `branch-source` relationship, all change only before the task starts, `merge_from` never beside `branch_from`, and are refused as tool text when they do not hold (`docs/task-record.md`, "A typed result and where a working copy starts").
A parent still says only what a task is part of and moves no code; `branch_from` and `merge_from`, the first mate's or a program part's (`docs/programs.md`, "Parts that combine"), are the relations that move code, and each task they name is a sibling, never the parent.
Every write attaches the turn's ask to the task it acts on (P1's attach-first).
The prompt's class 4 is "spawn or plan"; the C5 dispatch extractor sorts `create_task` with spawn, the graph edits with operate, and `tasks` with the reads.

Crewmates (`src/core/pi/crewmateTaskTools.ts`, the same pair over Claude's tool server in `src/core/claude/claudeTaskTools.ts`): `file_followup` (title, `short_title`, goal, why, `blocks_me`, and for a test failure `test_failure` plus `test_path`) files an on-request task of its own - never a child - joined to the crewmate's task by a `discovered-from` edge and placed in its project and repo, and the first mate hears one `[fm-op]` that names the key, whether it holds the origin up, and the choices.
An unsafe data reader's `file_followup` that also names an open `issue` and an `offer` a runbook declares, such as `reproduce` or `plan`, files nothing: the host keeps it as an offer row on the reader's approval card, and the captain's pick files it as that offer's step, which keeps no link to the issue, or files nothing (`docs/agents-reach.md`, "A reader's offer rows").
The host stores `test_path` and answers with the existing key instead of filing a second open or active row for the same path; a test failure with no path is refused.
A test that fails outside the crewmate's change is a follow-up only when it also fails on the untouched main line, otherwise one line in the report.
A report's `waits_on` records an existing open task whose close gives what its work needs as a `blocks` link, which holds its start and merge like every wait, on the task carrying its work when a `replaced-by` link moved it (`TaskService.graph.carrierOf`), refusing an unknown, closed, own or circular key (`TaskService.graph.linkWaits`; `docs/report-sort.md`, "A wait on work nobody has started is the first mate's turn").
`start_program` (title, `short_title`, goal, script, `args`, bound; or `program` with a larger `bound` or `stop`) files a program in the crewmate's project, when-ready - never a child - joined to the crewmate's task by a `discovered-from` edge and a `blocks` link from it, which holds the crewmate's merge like every wait and whose close steers the crewmate (`docs/programs.md`, "Starting a program").
`note_progress` writes one `progress` event on the crewmate's own timeline with `feed = 0`.
Both register through `CrewmateSpec.onFollowup` / `onProgress`.

The quiet ledger (FI3-152, direction A) is how the captain hears about those filings without a card.
Charted's header counts crew-filed rows not yet opened (`captain_opened_at`; opening the record clears it).
The row's word is `found on <origin key>`.
The record card shows the filing's why and the first mate's `verdict` (one line, `update_task verdict` when leaving it for the captain's Start: why it waits for their Start and what waiting costs).
A crew filing - open, unstarted work on request with a crewmate's `discovered-from` edge, which the captain did not stop, the first mate was not assigned and no merge waits on as a side-effect task - carries a filing state worked out at every read and never stored (`crewFilingStateOf`, `src/core/tasks/queueWait.ts`): `unread` while it has no verdict, `yours` once it has one.
Its wait, on hover, on the board tile, in the record's header and in the first mate's `tasks` reader, reads "Your first mate has not looked at it yet" or "Waits for your Start" instead of the first mate's go, and the view's `crewFiling` carries the state and the verdict, which the hover summary and the board tile show.
Every other on-request row keeps its wait.
Hide removes the shown record entry from the stack, without dropping the task.
Drop task on never-started work drops that one record as cancelled ("No longer wanted", captain-attributed), and its open parts stay planned, which its question names; on started work the same button is the captain's drop of started work, `stop-task`; both run the one drop (`docs/task-record.md`, "One drop").
`update_task drop` is unchanged and still cascades open children when confirmed.
`verify.yml`'s lanes run their gate from a path with a space, the path every crewmate works under.

The retired supervision session held the read-only `tasks` query beside `crew_status`, so a wake about a task could see its parent, blockers and follow-ups; it wrote nothing on the graph, and S7c retired both it and those tools (`docs/report-sort.md`).
Every crewmate still holds the same read-only query.

## What gets filed, and what closes it

Filing is selective (FI3-868, the captain's choice on FI3-845's backlog assessment).
What counts is a judgment, so it lives in the crewmate's and the first mate's instructions alone; the host files whatever a crewmate files.

- A crewmate files a concrete defect it can show on the current main line, or a credible risk to the person's data, accounts, signing material or merges.
  Its `why` gives the evidence, what the finding breaks and for whom, and what the crewmate is unsure of.
- An optional improvement - a refactor, a test that would only add assurance, a nicer wording - stays in the crewmate's report, unfiled.
- Work the crewmate's own change needs, and the documents it makes stale, stay with that change.
  The rest of its own work that must wait for a merge is not filed: it is listed as after-merge steps on the change's story, below.
- A finding that matches an existing task is not filed: the report names that key and what the finding adds to it.
- A change that meets another open task's whole goal names that key and the evidence in its report.

On the report the first mate triages each filing.
A repeat is dropped as covered (`update_task drop`, its reason naming the covering key) once anything it adds is in the kept task's goal.
The rest get one of four outcomes: one the first mate would start itself starts now or is queued when-ready behind the work it waits on; one only the captain's call starts stays planned at the priority it deserves, with a verdict saying why it waits for their Start and what waiting costs; or it is dropped.
A filing that gets none of them after its report was handled brings the first mate back once (`docs/report-sort.md`, "A crew filing nobody judged").
Optional ideas reach the captain only when they merit the captain's choice: together, in one decision card after the report that names them, and only the ones the captain picks become tasks.

When a report says its change covers open tasks nobody started, the first mate links each to wait on the reporting task (`link_tasks blocks`) and leaves it on request.
A captain's merge that goes through wakes the first mate only when it frees open work that only a start begins (`settled`, `docs/inbox.md`), so such a covered task brings the first mate back once the merge is in, as the first mate's own `settle_task` result does.
It then drops a covered task only when the merge met its whole goal, removing that task's `blocks` links first so nothing is left waiting on a dropped row.
Partial or unsure ones stay, with a verdict; nothing cascades into children, and started work is never dropped this way.

Nothing is dropped by age, and no queue, timer, expiry or count of the host's own decides what stays: the next-move check only notices a filing with no outcome.
At a release cut the first mate re-verifies crew-filed rows older than the last release against the main line before a drop (`docs/alpha.md`, "Activating the channels").
The review names each key it checked, that key's fate, and the keys left unchecked; a row not re-verified stays.

## Current blockers in the task panel and record

The board/detail `blockedBy` list names only the waits that hold the task now, by one rule the board and the crew's tasks reader share (`holdingWaits`, INF-999).
On open work that is every live (open or active) blocker.
On active work it is every live blocker, since each holds the merge (INF-3167), unless the captain's words passed that hold (the recorded override, `overridePasses`), and the live work a standing baseline wait names.
A crewmate working past a recorded wait is still held by it, and a hold the captain released reads as released.
Close refusals, the active blocked flag, the settle card's must-close-first rows and the context's “cannot merge until” line read the same live edges and the same override (`holdingClose`), so a wait the captain's words passed reads free in all of them.
Done, dropped and discarded work stays in graph/timeline history, not in the record's “Waiting on” banner or “Waits on” facts.
With no live blockers, that banner disappears.
The baseline wait (FI3-250) holds no edge to its close, but the task waits on that work all the same.
The tasks reader's open rows also name a dropped blocker, so the agent can resolve it.
Every line that names a task another one waits on - a queued task's wait line, its Tasks row and board tile, the tasks reader and the context's index row - marks a dropped one `(dropped)` and an open one with nothing running yet `(not started)`, since neither ends by itself (`waitedTaskWords`).

This is not a change to the start policy: a dropped edge still prevents an open task from dispatching until the first mate resolves it.
Such a record says it needs attention rather than claiming closed work is still underway, and Start stays disabled without naming the closed task as a live blocker.
The ready query, dead-gate wake, agent wait explanations and historical feed lines retain the dropped-edge information.
Closed blockers do not hold an active task's close.

## Context block

Index rows carry the graph in a few words: `[under SCR-1; blocked by SCR-3]`, `[found on SCR-1; on request]`, `[cannot merge until SCR-4 closes]` for active work, `blocked by X (dropped)`, `blocked by Y (not started)`.
`crew_status` says `starts on request` for a planned row.
A time the first mate set reads in this computer's zone with its reason, so the first mate can check it against the time it meant (#1162; `servedHoldWords`, `src/core/tasks/servedHold.ts`): `crew_status`'s `hold` and a started task's context row say `starts <time>: <reason>` for an unstarted task's `start_after` `at_time` and `held until <time>: <reason>` for a started task's hold, and a `tasks` row's `hold` says the same, beside a `waiting` that stays the screens' queue line, or "a set time" for a hold.
A crewmate's check-back is not one; `crew_status` names it as `checkBack`.
`start_after` takes that `reason` beside `at_time` only, and `spawn_crewmate`'s answer names the start time in the same zone.

Task refs in tool text are keys; ids stay the join column.

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- The task graph (R1 on the record; task-system P2, `docs/task-graph.md`): `open` rows wait on a gate (`quota-reset | at-time | captain`), on `blocks` links, or on request (`start_policy`).
  The R1 sweep IS the ready query now (`TaskStore.listReady`: open work, unheld, when-ready, every blocker `done`; on-request rows never dispatch on their own) and runs on the tick, after ANY close, after any graph change, on quota refresh, and at boot.
  One parent per task (`parent_id`; a child inherits the project, the ancestor walk refuses cycles) and three link types; a `blocks` edge that would close a cycle is refused at insert as `TaskGraphRefusal`, which every tool returns as text - never let it become a thrown tool error or a silent no-op.
  A dropped blocker is a dead wait: one deduped `[fm-op]` wake to the first mate (`wakeDeadGate`), no card and no hold; `link_tasks remove` on the dead edge lets the sweep start it, `update_task drop` drops it too, and `update_task start_now` refuses while the edge stands.
  That refusal marks a dropped blocker and names its dead edge to remove with `link_tasks remove`; it never suggests dropping a blocker, because a dropped blocker's edge still blocks (`startWaitRefusal`).
  The parent close rule (`closeRefusal`) guards settle/land/merge and `update_task drop` (confirm cascades open children as superseded); host closes stay unguarded.
  Crewmate follow-ups (`file_followup`) are on-request rows with a `discovered-from` edge and a feed line, and the filing itself sends no wake: the report names what the turn filed (`filedThisTurn`); a reader's offer row is the exception, filed only on the captain's pick on its card.
  While nobody has started a follow-up that holds the origin, a later report from the origin wakes the first mate and names it (`docs/report-sort.md`, row 2a).
  Every crewmate (Pi and Claude) holds the read-only `tasks` query to search first (cards/tasks/agents P0, WI-4); `note_progress` is a `feed=0` timeline event.
  A first mate decision row (`kind=decision`, gate ref = card id) lives exactly as long as its card is on the stack, and the sweep closes one whose card is gone.
  There is no automatic Later and no park (cards/tasks/agents P0, captain rulings D1-D8 of 2026-09-15): a card carries exactly the actions its author declared, every click returns to the author, `recall_decision` is gone, and migration 28 closed every open park row into `park_row_backfill`.
  Open rows have no worktree ("" columns) until dispatch; `closeTask` must keep skipping workspace removal for them.

### After-merge steps

The rest of the origin's work after its own change merges is declared, never filed during the work: the change's saved story may list `afterMerge` steps (`src/shared/afterMerge.ts`), each a new task's title, goal and why, or the key of an existing open task that has not started (`task`).
A new step may name the project it is filed in by key (`project`), the origin's when absent, and any step may name the tasks whose merge it also waits for (`blockedBy`).
A new step works in the repository it names (`repository`), else the origin's in the origin's project, else its project's only one; a step filed in another project that holds several repositories must name one (`TaskDeliveries.stepRepository`).
Any crewmate step may also name the tasks waiting on the origin that still need the step's work (`holds`, INF-3846's "waits follow the work"): a change that ships one slice of the work keeps those tasks waiting for the rest instead of freeing them at its own merge.
Which waiters still need the rest is the crewmate's judgment; the host only checks that the move can be made.
Neither the steps nor their dependency lists have an item-count limit, including the merge card's display data.
The existing whole-story guard accepts at most 60,000 UTF-16 code units of serialized JSON, including punctuation and after-merge work, to bound the stored and published story rather than the amount of work.
An oversized story is refused without truncation: shorten descriptions or file the work as tasks first and list their keys, keeping every authorized task and dependency.
Each step names who does it (`doer`): a crewmate in a project's working copy, the default, or the first mate, for a change in the app itself such as an Automation rule, a setting or a direction, which no crewmate can reach.
A first-mate step is a title, goal and why, with any tasks it waits for (`blockedBy`) and no `task`, `project`, `repository`, `holds` or `uses`, and the merge files it as a task assigned to the first mate ("A task assigned to the first mate" above; `TaskDeliveries.activateFirstmateSteps`): a `when-ready` task that keeps the step's title, goal and why, marked `firstmateStep`, `related` to its origin and blocked by each task its `blockedBy` names, filed in the merged or landed close's own transaction beside the required actions, so every merge path - the captain's click, a kept approval, a batch member, a land, a merge that leaves its task open and the first mate's own `settle_task` - files it.
The task's id comes from the change, the story's revision and the step's place, so a restart or a second activation files nothing again, and a task the first mate closed is never filed twice.
One with nothing open to wait for is handed to the first mate in that same close, with no wake beyond the settled one; the ready sweep hands the rest once what they wait for closes, and no crewmate ever starts it.
It is related, not discovered from its origin, because a continuation keeps the origin's served message underway (`AskThreads.workAfter`).
The merge's settled wake, or the first mate's own `settle_task` result, names each step by its task's key (`TaskDeliveries.firstmateAfterMergeSteps`), and it closes as any task assigned to the first mate does.
Preparing the story refuses a step whose shape is incomplete, a named task that is running, closed, unknown or the origin itself, a named task already set to start on its own unless it waits on the origin, an unknown or archived project, a repository its project does not hold or a missing one its project needs, a wait on an unknown task, on the origin, or one that would close a cycle, and a held task that is unknown, closed, the origin, the step's own task, not waiting on the origin, held by another step too, or one whose wait on the step would close a cycle (`TaskDeliveries.afterMergeRefusal`).
The list is optional, and a story without one merges exactly as before (INF-2796, the captain's "a merge can totally end without anything to continue").
The merge card draws the steps under "After merging, the crew starts", after the captain's own required actions in one strip at the end of its body, from the story the card shows: an existing task by its key, title and goal, read when the card is shown, a waiting step with a line naming what it waits for, and under every step a line naming who does it (`TaskDeliveries.afterMergeShown`).
A merged or landed close files each new step in its own transaction (`TaskDeliveries.activateAfterMergeSteps`, beside `activateRequiredActions`) as a `when-ready` task titled `Continue: …`, discovered from the origin, and sets each named existing task `when-ready` with a note saying why and the same host-written `discovered-from` link to the origin, so its brief reads the origin's report and card and the message the origin served covers it; that later link never changes the task's own "You asked" line, which keeps where its work came from (`TaskCapture.originAbout`).
The link's `linked` line saves which of the two the merge did (`filed`, `TaskGraph.linkMergeStep`), and the "You asked" line reads that fact rather than comparing the link's time with the task's, since a merge can link an existing task in the millisecond it was filed (`TaskGraph.mergesThatFiled`, INF-5647).
A link saved before its line said which still reads as filed at the merge when it was written no later than the task.
A new step is filed as the crew's own work (`shape.internal_step`, INF-4574): the captain's merge started it but asked for no result of it, so its crewmate's report goes to the first mate and a card asks the captain only for their part.
A drop or cancel of such a step closes quietly like other crew-started work, so it shows only on the step's record and in Activity, with no card or closing note for the captain (`src/core/orchestrator/taskClose.ts`).
Its "You chose" line still names the captain's choice on the origin, since the host-written link made when the step was filed marks it as filed at that merge (`OriginReader.filedAtMerge`, `src/core/tasks/taskOrigin.ts`).
Its brief names the merge that listed it, the other steps the same card listed, by title, and the tasks whose merge it waited for (`renderAfterMergeFacts`, `src/core/orchestrator/intentBrief.ts`).
A step may name what it will use that needs the captain's yes (`uses`): the resource, the check and its possible cost or change.
The merge card draws that line under the step, and the captain's own click on Merge records it as already allowed on the step's task, for the step's crewmate to read instead of asking again (`docs/delivery-rigor.md`); a merge the app makes on its own records nothing.
The yes holds only when the merge was the captain's own click and the steps it filed are the ones that click's card showed: a kept approval the merge spent names that card, and a merge with no kept approval - a local branch, or a host with no checks - reads the card the click recorded (`TaskDelivery.mergeClick`) when the captain's own settle closed it.
A merge the first mate or the app settled, or one whose steps came from another story than the clicked card's, records nothing (`captainMergeClick` in `src/core/tasks/mergeClick.ts`).
A first-mate step takes no `uses`.
Each `blockedBy` key becomes a `blocks` link from that task into the step, so the step starts only once that work merges too; a wait that would close a cycle by the time of the merge is skipped with a note on the step, so the merge is still recorded.
Each held task's `blocks` link from the origin moves to the step in the same transaction (`TaskGraph.carryWait`), keeping its merge mark and when it began, before the sweep after the close reads it: the held task is never told to carry on at this merge, and its timeline records the move, so the step's close tells it whose work the step took over.
A move that would close a cycle by the time of the merge is skipped with a note on the held task.
The card leaves out a wait on work already closed.
A named task that started or closed between the card and the merge is left as it is, and the settled wake says it started nothing for a closed one, so the first mate decides whether its work still needs a task.
Its id is derived from the story's change, revision and the step's place, so a restart or a second activation files nothing twice.
The ready sweep after the close starts each step nothing else holds; the discovered-from link gives its brief the origin's report, card and thread.
The same link keeps the step in the coverage of the captain's message the origin served (`docs/task-capture.md`, "How a message ends"), so the message stays underway until the rest of the work is done.
A discard, refusal or unknown merge closes nothing as merged, so it files nothing.
The settled wake names the filed steps once, with the tasks each one holds, and so does the first mate's own `settle_task` result, so the first mate can drop a step another task already covers.
The steps a merge carries are the ones the merge card the captain clicked showed, read from that card's story revision (`mergedStoryRevision` in `src/core/tasks/mergeClick.ts`, INF-3623); without a kept click they are the published or confirmed story's.
While a merge approval stands or its merge spent it, saving a later story revision never drops the revision its card showed, whether the author revised the story or the host saved it again at a repair's version: the save and the merge read that revision from one place (`clickedShownRevision`).
The host's copy at a repair's version names the revision it copies (`refreshOf`), so a story saved before that rule still reads the clicked revision's steps from the copy.
When the clicked card showed after-merge steps and a merge that went through files none of them, the task's record says so with the steps the card showed (`afterMergeUnfiled`), and the settled wake names them to the first mate to do, file or explain (`SettleService.unfiledShownSteps`); the click is the one the filing reads (`captainMergeCard`), and the steps are read from its card's offer as recorded, never from the story the merge read.
A merge whose story left steps to the first mate wakes it even when nothing else would, since no crewmate's task holds those steps.

A `Continue: …` filing made during the work, as older instructions asked, is still the rest of the origin's work, not a dependency holding the origin.
The first mate sets the `blocks` edge **from origin to continuation** before setting the filing `when-ready` in the same turn: the sweep runs after each graph change, so reversing this order can start it too early.
A missed triage leaves an ordinary visible on-request filing.

## Combining repairs after a circular-wait refusal

The crewmate reports the full task-key loop to the first mate rather than declaring another wait or retrying the refusal.
When only part of a task gives what the waiter needs, the first mate splits that part into its own task or folds the waiter into the task it waits on, and removes a wait only when it names the wrong task (INF-3167).
For two repairs of failing checks it chooses one existing repair owner and combines necessary patches with attribution, keeping existing permissions and repair records.
It removes only waits made obsolete by that consolidation, has the owner verify the combined version including every failed check, and reconciles other tasks only after merge.
The host refuses loops but never chooses an owner or stores another wait type.

## Captain-owned required actions

Required actions use durable operation records distinct from card-only operations (`docs/required-actions.md`).
They remain captain-owned after their cards close, and prerequisites use ordinary blocks links.
Their sources are related links, never blocking children of a code task.
