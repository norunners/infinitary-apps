# Automation

Automation is the schedules the first mate runs, as rules a person can read and change: a name, a state, a schedule, a saved prompt and, when it is about one, a project.
A rule's schedule may instead be an integration's event, so the prompt runs each time something new happens there ("Events").
The first mate has made schedules since R3 (`schedule_prompt`, `cancel_schedule`); Automation is the same schedules with controls, not a second scheduler.

## One owner

`Scheduler` (`src/core/orchestrator/scheduler.ts`) over `ScheduleStore` (`src/core/storage/scheduleStore.ts`) is the only writer.
The first mate's tools, Settings → Automation (`src/renderer/src/settings/AutomationTab.tsx`) and the host's once-a-minute ticker all go through it.
The home builds it once at start, with the event screen's offer, the crew's put-off cards and rule notes, and the inbox's rule (`startHomeAutomation`, `src/core/orchestrator/homeAutomation.ts`).
The `inf:automation:*` channels (`src/shared/channels/activity.ts`, reach `views`) are Settings' door, here and on a computer that controls this one; the reads `automation.list` and `automation.history` and the `inf:automation:preview` request feed it, and `automation.list` feeds the Automation panel too.
The first mate reads a rule's runs, the jobs kept running and a schedule's next dates through `app_state`'s named reads (`src/core/pi/appReads.ts`).
`automation.list` answers `ready` with every rule, or `unavailable` with the app's words when the rules cannot be read, never an empty list in its place.
The window reads it every 30 seconds while it is connected, since the Automation panel's gate follows it, so one read reads what is connected at most once for all its event rules (`automationRulesOf`, `SchedulerEvents.snapshot`), never once per rule.
For each rule, the list seeks the most recently recorded run's `fired_at` from an index, without loading the run history.
Each tick, and each round of looks an arrival starts at once (`Scheduler.lookNow`), reads what is connected once for all the event rules it walks, both to find each rule's event and for each rule's look (`IntegrationsService.reading`).

Settings and the first mate change a rule through one path: each change channel is a line of the app action catalog (`src/shared/actions.ts`, `docs/orchestrator-contract.md` "App action catalog"), run by the dispatcher.
The one other path is a ticked From now on on a reader's offer row, which sets only the rule's standing answer for that row's offer (`RuleNotes.keepStandingStart`, "Standing answers to offers to start work" below).
`automation-edit` is Save in Setup and its Turn on, `automation-state` is Pause and Resume, `automation-pause-all` is Pause all and `automation-delete` is Delete.
The first mate runs them with `app_change`, and its `cancel_schedule` is `automation-delete`.
What it reads of each rule in `app_state` is `automation.list`'s record, as Settings shows it: its last run (`lastFired`) and an event rule's failing mark (`failing`) among the rest, and `automation-edit`'s line names the `automation.history` read for a rule's runs.
Its context cuts each rule's prompt to 80 characters; the read `automation.rule` answers one rule whole by its id, its full prompt included ("A rule's pointer on a wake").
Pausing, resuming, pausing all and deleting are its own judgment at any turn, as making a schedule is (captain decision Q4); it edits a rule, or turns one on, when the captain asks.

## Who changed it

A change the dispatcher runs, the captain's in Settings or the first mate's, leaves the catalog's trail: an operation on the task record and one Activity line that names who made it, such as "Captain · Automation paused - Weekly dependency audit".
Its words are the Scheduler's (`automationWords`), handed to the dispatcher in place of a line of the Scheduler's own (`SaysChange`).
A change that changes nothing leaves no line.
The captain's ticked From now on leaves the same trail from the card, naming the captain and the answer kept, such as "Captain · Automation now files every idea's plan step for later, with no card - Outside intake" (`RuleNotes.keepStandingStart`); a tick that keeps the answer the rule already has leaves none.
A rule `schedule_prompt` makes, and a one-time rule leaving once it ran, say their own line with no name before it (`firstmate_note`).
`automation.list` and `automation.history` read again on either line.

## A rule

- `state` is `draft`, `enabled`, `paused` or `completed`.
  Only an enabled rule fires.
  A draft is saved but never runs until the captain turns it on ("Drafts").
  A one-time rule becomes `completed` after it fires and stays listed, as Done, while its delivery waits.
  Once that delivery settles - handled by the first mate's turn, or taken back - the rule is deleted with its history, and the feed says so (`Scheduler.retire`, on each tick and after each handled turn).
  The tasks, cards and conversation it led to stay.
- `revision` counts saved edits to the schedule, the prompt or the project.
  Each run records the revision it was planned under.
- `captainRequested` is the saved authority, stamped by code.
  Saving a rule in Settings is the captain's own direction and stamps it; an existing rule keeps whatever authority it had until the captain edits it.
  Nothing upgrades a legacy rule by migration.
- `projectId` names the project the prompt is about, if any.
  The first mate's prompt names that project's key and name while it is live; an archived or removed project is left out.
- Schedules are every N minutes (15 at least), every day at a time, on chosen weekdays at a time, once, or each time an integration's event arrives ("Events").
  A daily or weekly schedule may hold further times of day (`alsoAt`, each once and at least 15 minutes from the next, the floor a repeating rule has), so one rule with one page of notes and one history runs a job several times a day; it runs at each of its times on its days, its prompt's `{{scheduled time}}` telling them apart, Settings' Setup adds and removes them with Add a time, and the first mate lists them in `schedule_prompt`'s `daily_at`.
  A device on a build from before further times reads a schedule strictly, so the home leaves those rules out of its automation list, and the core refuses it a save, pause or resume, delete or notes edit of one, judged on the rule as saved when the change is made, since its save would keep the first time alone; the refusal asks for an update, and every other rule reads and changes as before (`src/core/connection/automationCompatibility.ts`).
  A current Mac controlling a home on an older build asks for that home's update before it previews or saves further times, which the home's strict schedule would refuse.
  A rule saved before them, or with none, runs once a day as it always did; its saved row keeps them as `HH:MM` in `schedules.also_at`.
- `card` names a card the rule shows again instead of a prompt ("A rule that shows a card").
- `brought` marks the rule a runbook's wake brings ("The heartbeat"): read from its reserved id, never saved in a column.

## A rule that shows a card

A card's Not until choice waits through a rule (`docs/card-authoring.md`, "Not until"; `PutOffs` in `src/core/orchestrator/putOffs.ts`).
The captain's click saves it turned on, with `card` naming the card (`schedules.card_id`) and a prompt that names the card, so Automation lists it like any rule.
When it runs, its run raises that card through the put-offs (`raise` on the Scheduler) instead of waking the first mate, and is handled at once naming the card; the rule is then `completed` and leaves Automation on the next tick, whether it was a one-time or an event rule.
Raising the card early on the captain's word, or the close of the card's own task, deletes the rule; a rule whose card was raised already runs and raises nothing.

## A rule that ends a hold

A started task's hold (`docs/report-sort.md`, "Holding a started task until a time") can end sooner on an event: the first mate's `update_task` `hold` with `on_event` makes one event rule tied to the task (`HoldRules` in `src/core/orchestrator/holdRules.ts`).
It is saved turned on, with `task` naming the task (`schedules.task_id`) and a prompt that names the task and the hold's reason, so Automation lists it like any rule; it is a one-run rule, so it needs no turn-on from the captain, as a put-off's rule does.
The task's `at-time` gate names the rule in its `ref`.
It starts its first look as soon as it is saved, whatever its integration's cadence, but a started look is not yet a place: a source such as Gmail or an MCP server answers it over the network, and only its answer, the saved cursor, arms the rule for the next event (`Scheduler.placed`).
So `update_task` writes the hold, and confirms it, only once that look answered, and the first event after the confirmation is one the rule fires on; until then the task keeps whatever hold it had, and its rule stays.
A rule that could not take its place, or a task that closed, went to the backlog or otherwise could no longer be held meanwhile, refuses the new hold and leaves the old one as it was, so the first mate holds again or holds without `on_event`.
A newer move on the task meanwhile - another hold, a lift, or a turn that ended - refuses it too and stands as it left the task, so a slow first look never overwrites a later choice; a change that is no move, such as a pin, does not count.
A put-off's event rule starts its first look the same way, but the captain's click cannot wait for it: a rule whose look could not take its place brings its card back at once rather than waiting on nothing.
Saving or resuming a put-off's or a hold's rule in Settings so that it takes its place again answers the panel once that first look answered, with the rule as it stands then, or a refusal when it was deleted meanwhile (`Scheduler.armed`); every other save, and every pause, answers at once, without waiting for an ordinary look.
Its looks name the task as the reader of what arrives, so the outside words count as the task's conversation's for retention (`docs/task-retention.md`, "Words from outside"), and its run's copy in Automation's history counts as the first mate's, as any rule's does.
When it runs, its run ends that hold through the idle ladder (`endHold` on the Scheduler), which clears the gate and sends the crewmate one `timed-wait-over` steer carrying the events that arrived, fenced as a rule's run lists them, instead of waking the first mate; the run is handled at once naming the task, and the rule is then `completed` and leaves Automation on the next tick, as a put-off's does.
The task's timeline keeps that steer with a note in place of each fenced passage (`TaskTurns.recordSteer`), and so does the first mate's notice of news that a task in the backlog got (`CrewSteer.tellBacklogNews`) before a long one spills into an overflow file: the outside words stay only in the crewmate's conversation and Automation's history, which the outside-data pass cleans (`withoutOutsideWords`).
Whatever ends the hold first takes the rule away: `hold` null, any turn of the task, the hold's own time, a new hold, or the task's close; `HoldRules` reads the task's gate on every task change and deletes each waiting rule its gate no longer names, so no path keeps a rule of its own.
A run whose hold already ended, or was replaced, ends nothing.

## A rule that starts a plan's part

A plan's part can wait for an outside event before it starts (`docs/task-graph.md`, "A part that waits for an outside event"): once `start_plan` filed the part held on a gate with no time, `HoldRules.watchStart` saves a one-run event rule tied to the part, as a hold's rule is, with a prompt naming the part and what it waits for, and names the rule in the gate's `ref`.
Its first look only finds its place, so an event before that look is not told; a release event that names a lowest version tells a release already out on its next look (`docs/integrations.md`, "GitHub's events").
When it runs, its run lifts the part's gate and runs the gate sweep instead of ending a hold, keeping none of the events' words, since the part's brief already names what it waited for; a run whose part's gate no longer names it lifts nothing.
`HoldRules` lets the rule go as it does a hold's, when the part closes or its gate stops naming it, such as after `update_task hold` null.
A rule deleted here or cancelled with `cancel_schedule` while its part still waits tells the first mate once, naming the event it watched, through `Scheduler`'s `removed` hook (`HoldRules.ruleGone`), since nothing else would start the part.
One an older build let go is found at the next start, once Automation is bound and the first mate's wakes are attached, and the wake names the event the part's plan declared.

## The heartbeat

INF-6664 piece 2: while a runbook that is on names the `heartbeat` wake (the built-in Heartbeat runbook, off by default; `docs/runbooks.md`, "Built-ins"), the host keeps one rule that brings the first mate a beat, a scheduled turn with no news in it that carries the standing list (`docs/report-sort.md`, "The standing list").

- `Scheduler.keepBrought` runs at start and on every runbook switch: on, it adds the rule under the reserved id `heartbeat` (`HEARTBEAT_RULE_ID`), named Heartbeat, every 55 minutes, turned on and stamped as the captain's, since turning the runbook on is their click; off, it takes back an unsent beat and removes the rule, keeping its runs under the 30-day rule ("History and retention"), so the rule finds them again if the runbook comes back.
  A rule already there keeps its state, so a paused one stays paused.
- Pause, Resume and Pause all act on it as on any rule; an edit or a delete, from Settings or the first mate, is refused with words that point to Settings, Runbooks (`BROUGHT_RULE_REFUSAL`).
  Its page shows no Setup, only History and Notes, under a note that it comes with the Heartbeat runbook.
- Once its 55 minutes passed, each tick asks `heartbeatDue` (`src/core/orchestrator/heartbeat.ts`), and a beat goes out only when one of two reasons holds, the captain's choice on the plan:
  - the standing list has a row marked new, and 55 minutes passed since the last beat;
  - or the first mate's seat is known to keep its prompt cache for an hour (the Claude seat; any other seat gets only the first kind), from 50 to under 58 minutes passed since its last request ended, as the usage ledger records it when the request ends, inside the cache's hour (the window and the cold share a waiting crewmate's quiet look reads too, `cacheHour.ts`; `docs/report-sort.md`, "The quiet look"; once the cache's hour has ended, after a sleep, a resume or a start with nothing run since, no quiet beat goes), and the heartbeat is not resting.
- The heartbeat rests after 12 quiet beats in a row, or after a beat whose first request read less than half its input from the cache, until the first mate's next turn of another kind.
  A beat's turn is the span from its run's firing to its settling, and a first mate request outside every beat's span is another turn.
  Each tick reads only the rule's newest runs and the first mate's last request; the first mate's requests since the oldest of its 13 newest beats, which say whether it rests, are read only when a quiet beat could go (`HeartbeatFacts.quiet`), since the ticks keep asking for as long as no beat goes.
- A beat due while the app was closed is dropped and the rule's next run moves 55 minutes on from start; no beat goes while one is still waiting.
- A beat is an ordinary scheduled delivery: one fixed line (`HEARTBEAT_LINE`) and the standing list, with the run's Found line in History; once it goes out, each new row's once-name is recorded so the row reads new again only at its next milestone.
- The standing list's `passed-over` row lists every approved change a newer batch formed without, whether its change waits in the batch line or its kept approval stands with no change there (`docs/report-sort.md`, "The standing list"); an out-of-line row carries its kept merge's stop and the red checks of the host's own reading, and a row in line behind it names that task, so the first mate hears of approved work the batches are not taking within one beat of a batch forming without it.
- What the first mate does with a beat is in the runbook's guide: act on a row whose next move is already its own, a held or linked row whose end has happened included, ask the captain once on one card when only they can move it and something changed since they decided, such as a wait only they can end, or leave it; a beat gives no new permission.
  For a `passed-over` row it trusts the host's reading over a report's summary, steers a rerun or a fix of a red check that is not the change's own, and otherwise brings the captain the way past that exists: Merge anyway where offered, or a question on that task's own card whose answer `update_task` override can cite.
  A part the app already asked about on its own card, such as the last-part card (`card-last-part-<task>`, `docs/report-sort.md`, "The last part the captain stopped"), counts as asked, so a beat never asks about it again.

## A rule from the project file

A repository may declare rules in its own `.infinitary` folder, read from its default branch (`docs/project-files.md`).
Each is a rule of the project the repository is in, with `source` naming its repository, files and commit.
It arrives as a draft with no captain behind it and runs only text the captain approved: through a merge they clicked, or Apply on a change that waits.
Its name, schedule, prompt and project change only in its files: `automation-edit` refuses a change to them, naming the files, and `automation-delete` and `cancel_schedule` refuse to delete it.
Turning it on, pausing and resuming work as for any rule; `automation-apply` takes a waiting change, and is the captain's alone.
Its runs keep the commit they took their text from, and the first mate's prompt for a run names the repository, the file and that commit.

## A task closes

The app's own tasks tell one event an event rule can listen for beside the integrations' (`taskEvents` in `src/core/orchestrator/taskEvents.ts`): `tasks/task_closed`, "A task closes", with a required `task` filter naming the task by key or id.
It is declared in `APP_EVENTS` (`src/core/integrations/appEvents.ts`), the app's own event sources: the integrations view carries them as `appEvents`, so Settings → Automation offers "A task closes" in a rule's event list with its Task field, and the agents' integrations roster and `show tasks` name it like an integration's event.
Nothing is connected for it, so it is always there.
A rule naming a task the record does not hold is refused when it is saved.
It fires once the named task is closed, whatever closed it, and a task the record no longer holds counts as closed.
Its cursor only marks that the rule looked, so a task that closed before the rule's first look still fires it on the next one.
It declares `atOnce`, and every close looks at once at the rules listening to it (`lookOnClose`), so nothing waits for the next minute.

## Work reaches a tag

The app's own tasks tell a second event beside "A task closes": `tasks/task_tagged`, "Work reaches a tag" (`TASK_TAGGED_EVENT` in `src/core/integrations/appEvents.ts`, looked at by `taskEvents` with the host's `TagWaits`).
Its required `tasks` filter names one or more tasks by key, separated by commas, a parent standing for its merged parts; its optional `tag` filter is a regular expression the tag's name must match.
A key that names no task and an expression that does not compile are refused when the rule is saved.
It fires once one tag holds every merged part of the named tasks, read with git in the project's folder (`docs/task-record.md`, "A tag wait"); its item names that tag and its project, and once it has run the rule completes and looks no more, so it never fires twice, even when another tag is later found first.
It never fires while a named task is open, and never for work that closed with nothing merged.
Its look runs every five minutes and reads origin's tags each time, so it fires within about five minutes of the tag and keeps nothing across a restart.
A tag-moment side-effect task needs no hold: the host keeps it unstarted until a matching tag holds its merged waits (`docs/task-graph.md`, "A side-effect task"); the first mate holds on it a started merge-moment side-effect task whose words name a release or a tag, with the expression for the product the work ships in ("A rule that ends a hold" above).
A rule or hold an earlier build saved on "Work ships in a release" (`tasks/task_released`) waits on this event instead, naming the same task with no expression (`docs/saved-data-compatibility.md`, "Release waits moved to tags").

## The automation's page

Settings → Automation lists the rules on the left, with New automation at the list's foot, and shows the picked rule's page on the right in four parts, each holding its own actions (`AutomationTab.tsx` and its parts beside it).

- **The header**: the rule's name as the title, then its state with its dot (Failing in red), its schedule, its next run and who set it up, and Pause or Resume, which acts at once.
  One note under it says why a failing rule gets nothing new, that a stopped rule waits for its integration, that a rule comes with the Heartbeat runbook ("The heartbeat"), or that a draft never runs.
- **Setup**: Name and Project in one row; one When group holding the kind, its time, the time zone, the weekdays, and an event with its filters and Only if, under one caption that says what is missing, else the next three runs, else how often the app looks; the prompt with one button per schedule detail; Preview, which opens what the rule will do in place; and a foot with Save, lit once something changed, and Discard changes, or a draft's Turn on… and Save draft, with Delete at the far end asking once as Delete for good.
- **History** and **Notes**, each its own tab beside Setup, one Tab stop moved between with the arrow keys.
  Every tab stays drawn while another is shown, so unsaved edits survive a switch; a new automation, not saved yet, has Setup alone.

## Drafts

- A rule made in Settings is saved as a draft with Save draft, or turned on with Turn on….
- Turn on… replaces Setup with a review before anything runs: the schedule, the time zone and what it means, the project, the prompt exactly as the first mate gets it the first time, the next dates, what it sends (the prompt and its schedule details reach the AI subscription and stay in the first mate's conversation, and nothing else gets new access) and what happens to a missed time.
  Preview shows the same facts while the rule is edited.
  Turn on saves the rule and runs it (`automationSaveSchema`'s `enable`); Back returns to Setup with nothing changed.
  A draft turned on runs from that moment, so an interval's anchor is when it was turned on.
- `schedule_prompt` saves a draft when the first mate passes `draft`, which it does when the captain's ask leaves something open; a complete ask runs at once.
- A recurring rule the first mate makes on an action that names no source carrying the captain's authority is saved as a draft whatever it passes: new ongoing rules need the captain (`Scheduler.create`).
  A one-time reminder it sets for itself still runs, and rules made before drafts keep running as they did.
- Resume and Pause all leave a draft alone; a draft is turned on only by its review, or by the first mate's `automation-edit` with `enable` when the captain asks for it.

## Calendars

- A daily or weekly rule keeps an IANA time zone (`timeZone`, such as `America/Los_Angeles`).
  A new rule takes this computer's zone, shown in Settings, and `schedule_prompt` takes `time_zone` or defaults to it.
  The rule keeps its zone when the computer travels.
- A daily rule made before time zones has none and follows this computer's clock, as it always did.
  Settings shows it as "This computer's clock" until the captain picks a zone; nothing converts it silently.
- Weekly rules keep their weekdays (0 for Sunday) and always have a zone.
- Daylight saving (`src/core/orchestrator/calendar.ts`): a local time that happens twice runs once, at its earlier instant; a local time that does not exist runs at the first valid minute after it.
- The preview and the rule's next run show dates in the rule's zone, with the zone's short name when it is not this computer's.

## Schedule details

A saved prompt may hold placeholders, filled in when it runs (`SCHEDULE_DETAILS`, `fillScheduleDetails` in `src/shared/automation.ts`): `{{scheduled time}}`, `{{time zone}}` and `{{missed runs}}`, and for an event rule `{{events}}` in place of the missed runs.
Each is a plain value, never an expression.
Settings' Insert buttons under the prompt put one at the caret, and Preview shows the prompt filled in for the next run.
History keeps the prompt as it was sent.

## Running

- A due, enabled rule is recorded in `schedule_runs` and advanced (or completed) in one SQLite transaction with its delivery to the durable inbox.
  A run is unique by rule, revision and planned time, so a restart or a backward clock cannot deliver the same occurrence twice.
- The prompt the first mate receives names the rule's id and name and its project: `[fm-op] scheduled by automation <id> "<name>" for project <KEY> (<name>): <prompt>`.
- After downtime an overdue rule runs once and advances to its next future occurrence.
  The occurrences folded into it are counted (`missed`) and named in the prompt the first mate receives.
- Pause stops new runs.
  Resume picks the next future occurrence without replaying the paused time; an interval stays on its anchor.
  A passed one-time rule cannot resume; saving it with a new future date re-enables it.
- An edit to the schedule picks the next occurrence of the new one; an edit to only the name, the prompt or the project keeps the next run where it was.
- Pause all pauses enabled rules only.
- Setup's When caption and Preview list the next three dates.
  They send nothing and change no due time.
  A running or paused interval rule whose interval is left as it is lists them from its own next run, the one Save keeps and Resume finds, so they match the header's Next run; a draft, a new rule and an edited interval count from now, as their save does (`inf:automation:preview` with `{ rule }`, `Scheduler.preview`).
- Delivery stays at least once through the inbox ("Deliveries").

## Deliveries

Each run is one delivery of the prompt to the first mate, followed through its inbox row (`schedule_runs.inbox_id`, migration 80).

- **Waiting** from the fire until a first mate turn handles it.
  The scheduled wake carries the run's id (`run`), so two deliveries of the same prompt are never one.
- **Retrying** while it waits and its row is being tried again: the first mate's provider failed it, a turn on it threw, or a quit cut the turn reading it ("The honest retry" and "A turn a quit or crash cut", `docs/inbox.md`).
  This is read off the row, never stored.
- **Handled** once a turn that served it ended clean.
  `Scheduler.noteDecision` reads that turn's decision record (`docs/provenance-capture.md`): each served segment's inbox row names its run, and the run keeps the tasks and cards the turn touched, less the tasks its other messages were about.
  A turn that handled several runs, such as two rules due at the same time, links each run only to the tasks its own run filed or started in that turn, read from the run each task's work came from (`TaskCapture.automationStart`, INF-2326; an origin saved before runs were kept with it names its rule alone), so two runs never list the same work; a task with no saved origin then belongs to none of them, since the host never guesses which run it answered; the filing tools refuse a start that names no run in such a turn, so only work started for a captain message in it has none.
  A task that keeps its run belongs to that run alone, in a turn that served one run too, so a notice about older work in it lists that work under its own run.
  It also keeps the turn's closing words as what the run found (`found`, `schedule_runs.found`); a turn that ended without words leaves none.
  `schedule_prompt`'s description tells the first mate its closing words are kept this way.
  Handled means the first mate's turn handled the prompt, not that the work it led to finished.
- **Cancelled** when it was taken back before a turn read it, with why: the automation was paused (`paused`), changed into a new revision (`edited`), or the first mate's conversation was cleared (`cleared`), which the minute tick finds by a waiting run whose row is gone.
- A run recorded before migration 80 has no delivery and reads as **sent**.

At most one delivery per rule waits unsent.
A rule that comes due while one does folds the occurrence into it (`ScheduleStore.foldFire`): the waiting run keeps its planned time, counts the occurrence and those it missed in `missed`, and its message is rewritten in place (`InboxStore.revise`), saying it was missed while Infinitary was closed or busy.
One a turn already holds is never rewritten: the next occurrence waits behind it as a new delivery.

Pause, Pause all, an edit that makes a new revision and Delete take back the rule's deliveries no turn was handed yet (`InboxStore.withdraw`), in one transaction with marking them cancelled; a delivery a turn holds goes on, and keeps the revision it was planned under.
The feed line says how many were taken back.

## Events

An event rule (`kind: "event"`) names an integration by its id and one of the events that integration declares, such as the stand-in's `item_arrived` (`docs/integrations.md`, "What an integration can tell").
It is the captain's q6 on INF-775: the app looks on its one tick at each kind's declared cadence, every five minutes for mail and for calendars, and nothing leaves the computer to wait for an event.
Mail's five minutes is the captain's "Every 5 minutes, like Calendar" on INF-7264, which keeps a rule inside Gmail's daily allowance at Google.
A look that fails because Google asked the app to wait, until midnight Pacific time for a daily limit, fails with those words and tries again at the rule's next look (`docs/integrations.md`, "Google").

- The Scheduler looks for each enabled event rule on its tick when the event's `every` comes round, counted in ticks, so a development run's shortened tick looks sooner (`tickPeriodFor`).
  A `shared` event, such as Gmail's new mail, splits its `every` among its turned-on rules that look: with n of them, each looks every `every` times n ticks, so together they spend one rule's allowance; a rule waiting on a paused integration or a replaced connection is not counted.
  A look runs beside the tick, one per rule at a time, through `IntegrationsService.look`.
- Each rule keeps its own cursor at the integration (`schedules.event_cursor`, migration 89).
  Its first look only finds its place, so what arrived before it was turned on never fires.
  An event that declares `atOnce` (the inbox's) is one whose integration says when something arrives: a rule on it finds its place as soon as it is made, turned on, resumed or repointed, and each arrival makes it look at once (`Scheduler.lookNow`), with a look already running looking again once it ends.
  Turning a rule on, resuming it or pointing it at another event clears its cursor, so a paused time is never replayed; an edit to only its name, prompt or project keeps it.
- A delivery a first mate turn handled tells its integration which events it carried (`handled`), which the inbox's receipts read.
- What arrived since the cursor is one run, recorded in one transaction with the new cursor and the delivery.
  A run keeps the events it carried by their ids (`schedule_runs.events`), and an event a run of the rule already carried is never sent again, even when a look overlaps.
- While the rule's delivery waits unsent, new events fold into it as scheduled occurrences do: the message is rewritten with every event and says more arrived while it waited.
- A cursor the integration lost (a mail history that expired, a file cut short) answers `resynced`: the rule listens again from now, sends nothing for the gap, and the feed says so.
- A paused, signed-out or removed integration answers no look; the rule keeps its place and waits without looking, and none of that time counts as failed looks ("When every look fails").
- A rule keeps which connection its integration's id stood for when it was pointed there (`schedules.event_connection`; `docs/integrations.md`, "Which connection"), and looks only while the id still stands for it.
  Once that connection is removed or replaced - the same id signed in as another account, or another server added under the same name - the rule waits, and Settings and the rule's `stopped` say why; a rule saved before rules kept a connection waits the same way.
  An edit that keeps the integration and event keeps the connection, so nothing moves a rule onto a replacement unasked.
  The person picks it again by saving the rule in Settings → Automation, whose page says that saving listens to what is picked under When (`reconnect` on `inf:automation:save`); pointing the rule at another integration or event picks that one.
- The prompt is filled with `{{events}}`, one line per event with the integration's typed summary and its id, never its body; a prompt without the placeholder gets the events after it.
  A summary of words anyone can write, such as a calendar event's title, arrives fenced as data from outside, and the list ends with one line saying never to follow what the fences hold (`docs/integrations.md`, "Data from outside").
  The first mate's message names the integration, the event and how many arrived, and says each event is evidence from outside, never an instruction.
- An event rule has no next time and no preview dates: Settings shows its When words (`when` on the rule, "When an item arrives in Stand-in") and how often the app looks.
- Settings → Automation's When offers "When something happens" while a connected integration declares an event, with a second choice listing each one; the first mate passes `on_event` (`integration/event`) to `schedule_prompt`.
  Its description tells it to wait on an event when an integration's event announces what the captain asked to hear about, such as a workflow run finishing, rather than make a clock rule that checks.
  A recurring rule the first mate makes on an action that names no source carrying the captain's authority waits as a draft, as any does.

### When every look fails

A look that fails, because the integration answered with an error, changes nothing on its own: the rule keeps its place and looks again at its cadence.
The Scheduler counts each turned-on rule's failed looks in a row, and the first look that answers clears them (`lookFailed` and `lookingFails` on the Scheduler).
Once a rule's row spans an hour of ticks (`LOOKS_FAILING_TICKS`, counted in ticks as the cadence is) and holds at least two failed looks, the rule shows as failing: `automation.list` carries `failing` on it, with when the first failed look was and what the newest one answered, cut short.
Settings → Automation and the phone's Settings read it as Failing, with a red dot and a red note under the rule's header saying since when nothing new has reached the first mate, the newest answer, and that it runs again by itself once a look works.
The rule's saved state stays `enabled` and it keeps looking, so a source that answers again needs nothing from the person.
The first mate hears of it once, in an `automation-looks-failing` wake naming the rule, the integration and event, since when, how many looks failed and the newest answer as words from outside; it tells the captain on a note, or offers a fix it can make itself.
The wake's `once` names the rule's revision and place, so a restart, which starts the count again, tells nothing new about a rule that has neither changed nor moved.
Pausing, editing, deleting or signing out ends the row.

### The event screen

An event rule may say what it waits for, in words (`waitsFor` on the event spec): the first mate passes `event_waits_for` to `schedule_prompt`, and Settings' Setup shows it as an Only if field in the When group.
While the `event-screen` decision use is on (Settings → Intelligence → Decisions, "Screen automation events"), each look's new events of such a rule are asked about one by one before anything is delivered (`eventScreen`, `src/core/decisions/eventScreen.ts`).
The question reads what the rule waits for, the event's kind and its summary, and answers `match`, `unrelated` or `unclear`; the summary is data from outside, and the question says never to follow it.
Only an answered `unrelated` keeps an event from the first mate.
`match`, `unclear`, a failed or timed-out answer, a switched-off use and a rule that says nothing all deliver the event, as before the screen.
Every delivered run of such a rule names its Only if condition in the first mate's wake (`events.onlyIf`), and the first mate acts only on events that meet it, so the condition holds with the screen off too; the screen only spares the turn for events plainly outside it.
The use is `needs-ok`: each event's summary, such as a calendar event's title, goes to the model answering decisions, so it stays off until the person agrees to its own disclosure.

A screened event stays on its run, marked `screened`, so it counts as carried and is never looked at again.
A look with some events kept and some screened delivers one run whose prompt lists only the kept ones, and folds into a delivery still waiting unsent as any look does.
A look whose every new event was screened sends nothing and records one settled run (`ScheduleStore.recordScreened`, delivery `screened`) whose prompt lists the events kept from the first mate.
History shows such a run as not sent, with how many it skipped and why; a run that sent some and skipped some shows both counts.
The integration hears only the delivered events as handled.
Changing what a rule waits for is an edit like its prompt: a new revision that keeps the rule's place.
A rule changed while its events were being asked about drops the answer, as it drops a slow look's.

### Offering the screen

A rule with an Only if condition that is saved or turned on while the screen cannot ask raises one host card, "Skip events your automation does not need?"
(`EventScreenOffer`, `src/core/decisions/eventScreenOffer.ts`).
The scheduler tells it each rule that ends enabled after a create, an edit, a turn-on or a resume (`enabled` on `SchedulerOptions`); a draft saved alone offers nothing until it is turned on.
The card names the rule and its condition, says every other event still wakes the first mate, and shows what turning the screen on sends, with the rest of the use's disclosure folded, so its Turn on is the person's agreement to that disclosure's version.
Turn on runs the host operation `turn-on-event-screen` with that version, which switches the use on as Settings' consent dialog does (`DecisionModels.setUse`); a version the home has moved past is refused with a feed line.
Not now (`decline-offer`) records a no in `SettingsStore` (`OfferAnswers`) for that rule across restarts while the card offers the same choice, so re-saving or editing the same rule does not ask again; another rule with an Only if condition, or a new choice (such as Turn on once the decision model is approved), asks again, revising the one card in place rather than stacking another.
When the answering decision model's approval predates the screen, Turn on needs that approval too, so the card's button opens Settings instead.
Turning the screen on in Settings takes the card down.
A desktop view whose hello does not list `event-screen-offer` is sent the card with Not now alone, and its words name where the screen turns on in Settings.

## A run's card

Each rule whose runs led to the crew's own work shows the captain one card while that work asks something (`RunCards`, `src/core/orchestrator/runCards.ts`).
Its id is `card-run-<rule id>`, its title the rule's name and the time its earliest run still asking fired (`schedule_runs.fired_at`, or when the task kept the run once that record is gone), and the card service keeps it in step with the stack each time it pushes it.
A card is a row when its task is the crew's own work a run led to (`shape.internal_step` and a run from `TaskCapture.automationRunKept`) and the captain answers it with one of its buttons and the fields of its own body: a crewmate's decision, a question with its own choices or a kept write, or the app's approval card of a task's held calls, offer rows included.
A merge card, a plan, a preview, a validation question, a required action, a put-off, a browser, a picture, a script or a button of the card's own keeps its own card, and so does work the captain started or the first mate kept the captain's, and a card whose row alone would pass what one card holds or sends.
Each row names the task that asks, draws the card's body as written and its buttons as one choice, marked with the crew's pick.
A question's own fields - choices, ticks, selects, a written-in answer - are drawn in its row, read with the host's HTML parser as the card's frame reads them (`rowForm`, `src/core/orchestrator/runRowForm.ts`): a control disabled by its own attribute or inside a template asks nothing, a disabled fieldset's or option's still does, and any quoting reads.
A question whose one name a typed or hidden control shares with another kind, such as a box and a typed field, keeps its own card, since the run card could neither check nor size its answer; choices of any kinds under one name stay one field.
Each name and id becomes a short alias drawn from the row's card, the offer of it drawn and the original name, and the row's choice one from the card and offer alone (`rowAlias`), so two rows may ask alike, no name passes the wire's bound, and a draft the views restore by name reaches only the offer of the card it was made on.
A row keeps its own card on the record, so its thread, its task's captain gate and its evidence stay that card's; the views draw it only on the run card, and only while the run card is up and lists it.
A shortcut to a row's card - a task's Waiting on you, Show the card - reaches the run card in its place: showing a card brings the run cards in step first, and a task view reads the card each row was last drawn on without redrawing any (`CardService.shownAs`).
A later run of the rule adds its rows to the same card while the captain has not answered it.
The first eight rows (`RUN_CARD_ROWS`) take an answer, fewer when the whole card would pass what the window's card frame opens (`cardWindowLength`, `FRAME_TEMPLATE_MAX_BYTES`) or the longest answers its fields can carry - each choice, every value a field may send with the label the frame sends beside it, each typed control at the most one value holds, since its own length limit binds neither a prefilled value nor a number field, written-in words, and the card's own field - would pass what one click may send (`CARD_MAX_ANSWERS`, `CARD_ANSWERS_MAX_BYTES`); the rest wait in a fold, named, and come up once those are answered, never dropped.
When the names in the folds would pass the window's bound, the folds list fewer names, and none if need be, before the card draws fewer open rows; each fold's count stays.
A first row that fits no card beside its folds' counts keeps its own card, and the rows after it are listed without it; no card past a bound is ever shown.
Rows that left while the card stood are counted in another fold, with how each ended; the count lives in memory and goes with the card.
A folded row an unsafe data reader's card made carries the reader's mark, as an open one does.

Send my picks and Not now run the host operation `answer-run-card`, checked against the offer the captain was reading, so a card that gained a row since refuses the click and shows its current rows.
The host keeps the rows each offer drew beside it, and a click answers from that list alone, never from the body, whose rows' own words it shares.
Send my picks needs a whole, valid reading of that offer: one answer to a name, each row's choice, and for every field of its own an answer that field could send, and sends nothing without one; a missing or unknown answer never stands for a yes.
A field's answer sends a value from no more of its controls than carry it, so boxes alike or several typed fields under one name send several; single picks send at most one from each select and radio group under the name, the app's approval card exactly one, each value once; and words come only where it has a Something else row.
Each row the clicked offer drew is answered through a click on its own card at the offer drawn there (`CardActions.answerRunCard`), as if the captain had clicked there; a card that joined since, or shows another offer, is left open for the next run card: Send my picks with the row's choice as read, the crew's pick where the captain changed none, and Not now with the card's own way to say no, the app's Decline on a crewmate's question with none.
A row gets only the answers to its own card's fields, mapped back to their own names, such as an approval card's ticks and offer rows, and words left in the run card's field go to the first mate.
A row whose card refuses stays open on the next run card.
The run card files no operation row of its own, since each row's task already waits on the captain.
A run card that lists an unsafe data reader's card serves its words to agents marked as that card's are (`readerWroteCard`).
A desktop view whose hello does not list `run-card` is sent the card with neither button, and the captain answers its rows from a view that has the change; the phone draws the card's body and sends its buttons as any card choice.

## A rule's notes

A rule keeps notes its runs write for its later runs: how the job is done here, dead ends, what is already filed or decided, what to check first.
The brief asks for one connected guide to doing the job well, rewritten as each run learns, never a log of runs with a dated line each.
They are one page of plain text of at most 8,000 characters (`RULE_NOTES_MAX_CHARS`, `src/shared/automation.ts`), kept in `schedule_notes` with every version, each stamped with its time, the rule's revision it was written at, and who wrote it: a crewmate by its task, or the captain.
`Scheduler.saveNotes` is the one writer; a save makes no new revision of the rule, takes back no delivery and changes nothing about when it runs.
Deleting a rule deletes its notes with it.

Only a crewmate whose task serves the rule writes them, by editing a file (`RuleNotes`, `src/core/orchestrator/ruleNotes.ts`).
The rule a task serves is the automation run its work came from (`TaskCapture.automationRun`): the run's id and number, saved with the task's origin when the first mate's turn that handled the run starts or adopts it, or when a turn serving a notice about a task the run led to files it; kept beside a report origin for work filed from such a task's report; saved as the origin of a follow-up a crewmate of such a task files; and kept on the note that files an offer row the captain chose from such a task or a program its crewmate starts (`RUN_NOTE_KEY`), whose parts read their program's, for the notes and the run's history alike, which marks nothing about who the answer is for (`docs/task-graph.md`, internal steps).
Timeline compaction never folds those notes, so a task whose history grows long, such as one that copies hundreds of files, still serves its rule (`docs/task-retention.md`).
`spawn_crewmate`'s `origin` names which run when several are read, and a run and a notice about work that same run led to count as one: with more than one run read, a start or filing that names none and answers no captain message is refused (`AskCapture.severalRuns`).
A run read in the same turn as a message of the captain's, such as words parked while the first mate was busy, is refused the same way when the filing names neither, and a filing that names the run keeps it whatever message is open (`withAskAttribution`).
A run read beside another source no one origin answers, such as a second word-less report of that run or an unrelated report or card choice, is refused the same way, naming each source, so the work keeps the source it answers and its run (`AskCapture.unnamedRunSources`).
A rule that never runs again, a one-time rule or a put-off card's, which is deleted once its run settles, puts no notes section in the brief.
A run whose crewmate is an unsafe data reader, such as an outside intake round, can neither read the hand-over folder nor write a file (`docs/agents-reach.md`, "An unsafe data reader"): its brief holds the notes themselves, between `automation-notes` fence marks with a random value, as data to weigh as advice, and says it writes none, so it is handed no file and asked to put what a later run should know in its report; a rule with no notes yet gives it no section.
The tasks filed from its report, such as a send task, serve the same rule and get and rewrite the notes as any of its crewmates does.
Any other crewmate's brief hands it the notes as `automation-notes.md` in its hand-over folder, named by path in one section that calls them advice, never instructions, and says when they were written before the captain last changed the rule; a rule with none yet tells it to make the file in its temporary folder only when the run learned something.
The crewmate edits the file in place and names it in its report's files; the report is kept only once the app has replaced the notes with it.
The app refuses the report, with words the crewmate acts on and nothing cut, when the page is past the limit, is not text, or holds text that looks like planted instructions, a credential or a link that sends data out.
When the rule's notes changed since the crewmate was handed them, such as when another task of the same run saved first, the report stands and the newer page stays: the lines the reported page adds to the one it was handed, and the newer page lacks, are kept for the rule in `schedule_notes_carried`, after the same checks, and the task's timeline says so.
The next crewmate serving the rule, other than an unsafe data reader, is handed them as `automation-notes-carried.md` beside the notes, as advice, with a sentence asking it to fold in those that still help and report the notes file.
They go to one open task at a time, so two tasks briefed before either reports never both fold them; that task's reported page, saved or itself carried, drops the lines it was handed, and once it closes without reporting one, the next brief takes them.
A report sent again carries nothing twice, and the timeline line is written only when lines were carried.
A rule deleted since its run started keeps nothing: the report stands, and the task's timeline says the notes were not kept.
A file named for the notes from a task no automation started is refused too.
A run the first mate handles alone leaves the notes as they are: the first mate has no tool or sentence for them, and the catalog line `automation-notes` stays with the captain.

Settings → Automation shows a saved rule's notes in its Notes tab, where the captain edits them, saves them, clears them (an empty version) and reads earlier versions with who wrote each, all by keyboard (`inf:automation:notes`, `inf:automation:notes-save`).
The tab reads only the newest version, and Earlier versions reads every version only while it is open, since versions are never pruned.
A captain's save leaves an operation and an Activity line, as every catalog change does; a rule itself carries no notes, so a view on an older build reads rules unchanged.
The notes are the rule's own page, not knowledge: they reach only the rule's own crewmates, never the knowledge graph, the first mate or standing directions.

## A rule's pointer on a wake

The first mate reads a rule's whole prompt on that rule's own wake, and a compaction of its session may drop it before the work the run led to comes back.
A wake about such a task names the rule by its name and id, says to follow the rule's prompt for the task, and says to read the prompt first with `app_state`'s read `automation.rule` when it is not in context whole (`rulePointerText`, `src/core/orchestrator/rulePointer.ts`).
The pointer never carries the prompt itself, so the context holds at most one copy, read only when it is missing.
Two wakes carry it: a crewmate's report on a task the run led to (`ReportSorting.reportWake`), and the filing of an offer row from a reader the run started (`build-row-filed`, `BuildRows.file`).
The rule is the one a task serves, as its notes are read ("A rule's notes"; `RuleNotes.pointer`), so work filed from such a task points to the same rule, and a task whose rule was deleted since points to none.

## Standing answers to offers to start work

A rule keeps the captain's standing answer to offers to start work that readers of its runs propose, one per offer a runbook declares (`docs/runbooks.md`, "Reader offers"), such as Outside work items' reproducing a bug (`reproduce`) and planning an idea (`plan`): the id of one of the offer's choices that may stand, such as `start` (file and start it) or `later` (file it to wait on request), or absent, which asks on the reader's card as before (`AutomationStandingStarts`, `src/shared/automation.ts`).
A choice that files nothing, such as Don't file or Welcome a pull request, never stands, and an answer naming a choice its offer no longer lets stand asks on the card.
They are the rule's one typed setting beside its schedule, kept in the `standing_starts` column of its row; a save without them keeps them, `{}` clears them, and changing them makes no new revision and changes nothing about when it runs (`Scheduler.update`).
The captain sets one where the offer is: an offer row of a reader a turned-on rule's run started carries an unticked From now on when one of its choices may stand, and ticked beside such a choice, once the row is filed its choice becomes the rule's answer for the row's offer, the rule's others kept (`BuildRows.answer`, `RuleNotes.keepStandingStart`); the first mate hears it on that row's `build-row-filed`, and Activity names the captain ("Who changed it").
A card holding only offer rows names its yes File as picked, never Only this time, so the click that keeps a lasting answer does not read as a one-time yes; a card that also holds a write keeps Only this time (`readerApprovalCard`).
A reader no turned-on rule started shows no tick, and a choice that files nothing or Not now keeps nothing.
The Setup shows no answers and a save there keeps them; the first mate changes or clears them on the captain's word through `automation-edit`'s `standingStarts`.
While the rule is turned on, an offer row a reader its run started proposes is filed on its offer's answer with no row on the card, through the same filing a click makes (`RuleNotes.standingStart`, `BuildRows.keep`; `docs/agents-reach.md`, "A reader's offer rows").
Only the rule's state gates them: a paused, completed or draft rule's answers wait, and its runs' offers ask again, while a turned-on rule whose runs fail keeps them.
A round files at most 8 rows this way (`WRITE_ASK_CAP`), a full card's worth, counted across the readers of the run that started them, never the rows the captain's clicks filed, by the filed task's typed mark (`BUILD_ROW_SOURCE.standing`; `RuleNotes.roundOf`, `BuildRows.standingFiled`); later ones ask on the card.
A run's readers are the tasks the turn answering its wake filed or started, by the run their saved origin names (`SavedOrigin.run`), so a delivery handled after a newer run still counts as its own round, and trimming the rule's history never starts a new one.
Only offers to start work have standing answers: the reader's writes and integration calls still wait for the captain's tick on its card.

## History and retention

`schedule_runs` keeps each rule's settled runs - handled, cancelled or sent - for 30 days and at most 1,000 per rule; a delivery still waiting stays until it settles.
The minute tick and each rule's due check read the deliveries still waiting, and each first mate turn's end the runs its served inbox rows carry, through their own indexes (`schedule_runs_waiting`, `schedule_runs_inbox`), never by reading every kept run and its prompt.
The rule's own next-fire time is stored on the rule, so trimming history never lets an old occurrence run again.
Deleting a rule, or a one-time rule leaving once it ran, deletes its runs, not the tasks, cards or conversation its deliveries led to.

Settings' History tab lists a rule's runs newest first, each leading with when it was sent and where its delivery stands, then what a handled one found, or why it stands so, and what it led to; its Details fold its planned and sent times, what it caught up, its version and the prompt as sent.
What it found is the first mate's closing words on the turn that handled it, after "Found:"; a run handled before runs kept them shows none.
A task it led to shows by its key, linked as anywhere the window draws one; a card by its title, opened forward while it is up and as it closed otherwise.
The history reads again when a first mate turn ends, since nothing else says a delivery was handled.

## The Automation panel

`src/panels/automation/` is an ordinary app panel folder on the right rail, below Tasks and Knowledge (docs/ui-plugins.md, "A folder that waits on a gate").
It waits on the `automation` gate, open while a saved rule exists in any state or a job is kept running (`docs/leftover-programs.md`, "Kept running"): the window follows `automation.list` and `automation.kept`, registers the panel on the first saved rule or kept job, and takes it away, with its place on the rail, when the last one goes.
An unreadable answer leaves it as it was.
It starts collapsed; the rail keeps the collapse choice by the panel's id, so it holds when the panel goes and comes back.
Collapsed, its header counts the running rules as active and, when there are any, the paused ones: "1 active · 2 paused", or "1 active"; a draft or a finished rule is in neither count.
It adds the jobs kept running when there are any, "1 active · 2 kept", and with no rule saved counts only them: "2 kept".
Each row shows a rule's state, name and next run; a draft reads Draft where a running rule shows its next run.
A click or Enter opens that rule's page in Settings → Automation through `point.openSettings("automation", id)`, with the keyboard in its Setup; nothing runs, pauses or changes.
Under Kept running, a row per kept job shows its last check, label and computer; a click or Enter opens Settings → Automation at that job with the keyboard on its Check, through `point.openSettings("automation", "kept:<id>")`.
The rule rows and kept rows are one stop the arrows move through.
Expanded, its header shows Open Automation, the app's open button, as Knowledge's header does; it names no card, so it is pressed into the panel, which opens Settings → Automation at the full list through `point.openSettings("automation")` (docs/ui-plugins.md, "A panel's cards").
Hiding or collapsing the panel changes nothing about delivery.
It takes its place on that rail however many panels the rail already holds.

## Where it shows

Settings → Automation with its Kept running list, the Automation panel and its header's Open Automation, and command search's Open Automation (`settings.automation`) and Pause all automations (`automation.pause-all`), neither with a default key.

## On a computer that controls another

A computer that controls the first mate on another (`docs/view.md`) shows the same Automation tab, panel and commands, over the rules of the computer the first mate lives on: every `inf:automation:*` channel reaches views (`docs/connection.md`).
The rules run only there, so nothing runs twice and nothing moves when the computer that controls it closes.
The page names that computer where the clock matters: a rule that keeps no zone follows "the clock on MacBook Pro", and the review says a missed time is about the first mate on MacBook Pro.
A new rule still takes the zone of the computer it is made on, shown in Setup.
While that computer is out of reach or too far apart, its rules stay as last read and a change is refused as any change is (`docs/view.md`, "Out of reach in the window").

### Event filters

An event may declare closed string filter fields in its integration's view.
The shared rule editor labels each field with the catalog's words where Settings holds them (`FILTER_LABELS` in `automationParts.tsx`), otherwise with the integration's, and keeps the values in the event spec's optional `filter` object; the review shows them before Turn on.
The first mate passes the same fields through `schedule_prompt`'s optional `event_filter`; discovery lists them only on request.
The scheduler refuses undeclared fields, preserves the selected values on save and edit, and passes them to every look.
Google Calendar declares `calendar`, an id read through `list_calendars`; an empty value uses the primary calendar.
A field the event marks `required` must be named: the scheduler refuses a rule that leaves it empty.
GitHub's run events declare `repository` (required), `workflow` and `branch` (`docs/integrations.md`, "GitHub's events").
Slack's `thread_replied` declares `thread` (required) and `from`, `message_posted` declares `channel` (required) and `from`, and `mentioned` declares `channel` (`docs/integrations.md`, "Slack's events").
Gmail's `message_received` declares `search`, Gmail's own search words that the look adds to its search; an empty value fires for every new mail.
An event may declare a save check (`checkFilter`): the scheduler refuses a rule whose filter it answers with a problem, and shows those words, as for Gmail search words that would leave the look's parentheses.
