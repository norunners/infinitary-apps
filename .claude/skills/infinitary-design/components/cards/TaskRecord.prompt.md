The body of a task's record card.
Its top row is the status pill, the reason beside it, and the task key, then the shared minimize minus; the title sits alone beneath at `--text-lg`, the decision card's title size.
The pill uses the shared eight-state task mark and word (`components/now/NowPanel`, Shared task status).
The whole pill tints for Waiting on you (`accent`) or Interrupted/failed Dropped (`danger`); its mark never changes because of tint.
The key gives way (ellipsis).
The model is not in the top row: it is a cell of the Info tab's row of facts, read the way the crew summary reads it (FI3-565 piece 2).

**Spend.**
Info places a Spend cell in its existing fact strip, beside Use, never a separate row before the framed body.
The mono value reads "$12 of $50", or "$12 · No limit".
It is a Tab stop with the shared focus ring; pointer rest or keyboard focus shows "Estimated · Includes all parts · App limit" (Project limit or Task limit where set), followed by the count of unpriced responses when any.
Its accessible name carries the amount and the same complete explanation.
The compact cell leaves the record's intrinsic-height and prepared-body budgets unchanged.
The value counts the task and everything under it, including parts and reviews, from the recorded usage ledger.
It updates as responses arrive and the effective limit changes.
An absent reading on an older home draws no Spend cell, never an inferred zero.

**Tabs.**
Once a task has more than its Info to show, a tab strip sits under the title in the captain's order (INF-2261, "Info, Cards, Activity, Crewmate, then Browser"; INF-9315 placed Files: "Info, Cards, Files, Activity, Crewmate, Browser"; the plan for outside request #457 placed Timeline: "a \"timeline\" tab next to info"): `Info` first, selected, then `Timeline` with no count once the record has an Activity line, then `Cards` with how many in mono `--fg-3` beside it once the task showed a card, `Files` with how many the same way once a card held a file, picture, recording or sound clip, `Activity` with no count once it has a line, `Crewmate` (`components/cards/TaskCrewmate`), then `Browser · <page title>` for each page (`components/cards/TaskBrowser`, "The tab strip").
It is one tablist and one Tab stop; the arrows, Home and End move between tabs and Enter or Space shows the focused one.
A task with nothing but Info has no strip.
Info, Timeline, Cards, Files and Activity are the body below, one at a time; the Crewmate tab and a Browser tab each replace this card in the same place on the stack, so a task has one entry.

**One left edge** (FI3-1159, the captain's "the goals, activity, details section headers don't seem to left-align with the 'now' and 'progress'").
Everything the record draws starts 20px in from the card's edge, where a decision card starts its own: the status pill, the title, the NOW and PROGRESS labels, the plan's marks, the labels of the Info tab's rows and More, the Activity lines' ages, the row of facts' labels and Drop task.
A row's hover tint and its focus ring reach 6px past that edge on both sides, so the tint never pushes its label in; the body frame reaches out by the same 6px and pads it back.
It uses the normal ResponseCard surface, height cap, scrolling body, regular width and edge drag, with the stack’s entrance and pager.
One shell-held entry per task opens at the front and is shown immediately; opening an existing task focuses it there without duplicating it.
New agent cards wait behind the shown entry unread.
Hide or Esc removes only the shown record, and Start again the host accepts removes that record; outside clicks do nothing.
A Start pressed in that record removes it as soon as the host accepts it, while the task reads Starting, without taking focus back if you have moved on (the captain's "hide the card immediately when it enters the 'starting' state", FI3-1538).
A start that fails after that still says why: its own line in the feed, its row back in the backlog, and, on the record opened again, the reason with `Start` or `Try again` in its bar.
A record opened while its task is starting elsewhere stays open when the crewmate begins.
Records have no thread or reply row.

**Its footer is the action bar: one shape in every open state; judgment calls stay on cards** (the captain's 4A, 2026-09-28, reversing the 2026-09-09 read-only record; Drop task, FI3-243; one bar, FI3-565 direction A piece 4, with the captain's `end_verb` "Drop task in every state" and `end_while_waiting` "yes"; Drop task at the left edge, FI3-948, the captain's layout B).
Every open record ends in one row of buttons read only from the task's typed state (`recordBarOf`), under the body, `--space-3` above it: the end slot holds the row's left edge and the next slot its right edge, in every state, so neither button moves when the state changes.
The row's edges line up with the body's labels.
The row has no sentence of its own at rest: the reason beside the status pill and the body's attention box already say what happens next (FI3-948, the captain's "A crewmate is working ... feels unnecessary").
The one exception is a start that could not begin, which says Could not start and its concrete reason between Drop task and Try again, in `--warn`, and never in the title row (the captain, 2026-11-09: "showing the could not start message in the title is really odd. it should be closer to the try again button").
A row with no button draws nothing, and Done records have no bar.
A Dropped work record has only Start again in its next slot unless a replacement or stronger-model retry superseded it, or it has parts.

| Status | End | Next | Said in the body's attention box |
|---|---|---|---|
| Backlog | Drop task | `Start` | - |
| Backlog, started before | Drop task | `Close as done`, `Start` | - |
| Starting | empty | `Starting`, unavailable | Still starting. You can keep working. after 15 seconds, or Checking whether it started if contact is lost. |
| Backlog, could not start | Drop task | `Try again` | - (the bar says Could not start and the concrete reason between its buttons) |
| Backlog or Queued, blocked | Drop task | `Start`, disabled | Waiting on FI3-6 (a dropped dependency: A task it waits on was dropped, Ask your first mate about its dependencies before starting.) |
| Backlog, with parts and no program (its pill reads its open parts' most pressing word, Working or Waiting on you among them) | Drop task | empty | What its open parts wait on: Its last part waits for your Start, FI3-9 is in your backlog. This task closes by itself once its parts close. Several open: Waiting for 2 of its 5 parts, 1 working and 1 in your backlog. |
| Queued with parts, or a program | Drop task | empty | Its queue line: Waiting for its parts · since Nov 17, 4:44 PM |
| Queued, held or not | Drop task | empty - no Start now | - (held: what it waits for and what ends the wait, Waiting for a premium model, You asked for premium, and no premium model has allowance now. It starts by itself once one does. Ask your first mate to start it sooner on another model.) |
| Dropped, with no replacement or parts | empty | `Start again` | - |
| Working | Drop task | `Close as done` | - |
| Idle | Drop task | `Close as done` | - |
| Interrupted | Drop task | `Close as done`, `Continue` | Work was interrupted |
| Waiting on you | Drop task | `Close as done`, `Show the card` | - (no card to show: This task needs you, Ask your first mate what is needed to continue.) |

`Drop task` (secondary) is the one verb that drops a task from its record, whatever its state.
Before the work starts it drops the record and the task never starts; once started it ends the task as the captain's cancel, keeping a copy of its unfinished work.
The record whose Drop task was confirmed closes once the host accepts the drop, as it does on Start; the task stays dropped on its record, which the Tasks panel opens again with `Start again`.
A row no host operation can end - the first mate's own decision and operation rows - leaves the end slot empty.
The next slot holds the one primary: `Start` on work that waits for your word - on request, held or not, with no parts - and, disabled, on blocked work.
Once Start is accepted the next slot reads `Starting` and is unavailable, and Drop task, queue and unqueue cannot race it.
The record whose Start was pressed closes on that acceptance, not when the crewmate begins; a refusal keeps it open with the inline line under the row.
`Continue` on Interrupted work; `Show the card` while a decision card waits, which brings that card forward and writes nothing.
A confirmed failure offers `Try again` on the same start path when another attempt is safe, and `Show the card` still wins when a decision is ready.
`Start again` needs no confirmation: it creates fresh work from the dropped task and removes the old record from the stack once accepted.
The old task stays closed; the new crewmate gets its reports and saved work, and tasks waiting on it wait on the replacement.
The button is a Tab stop and draws the shared focus ring.
An empty next slot means nothing needs you.
A waiting decision outranks an interruption or a blocker, as the status does.
Merge, discard and keep are never here.

Drop task asks once, inline, and the confirm sentence says whether unfinished work is kept: "Drop FI3-x?
It won't start, and there is no unfinished work to keep.
Its record stays." before the work starts, or "Drop FI3-x?
It ends the task and keeps a copy of its unfinished work." after.
Cancel (secondary, takes focus) moves into the end slot at the left edge, the sentence (`--text-sm`, `--fg-2`) sits between the two buttons and wraps there on a narrow card, and the danger-outline Drop task takes the next slot at the right edge, so a second click on the same spot cancels; Enter does not approve.
The confirmation names tasks still waiting on never-started work and says dropping will not start them.
A parent with open parts is refused in plain words; nothing is written.
Cancel, or hiding the record card, writes nothing.
A click is pending until the record moves under it, and competing buttons disable immediately.
A refusal is an inline line under the row and writes nothing.
Tab reaches the buttons in the order shown.
The top-right minus is `Hide`: it puts the record card away and never drops the task; the size control stands right before it (`ResponseCard.prompt.md`, "Maximize"), and a maximized record restores on Esc before a later Esc hides it.
Every other write to a task happens by talking to the first mate while the card is shown (only the shown entry hints the turn).

Waiting uses only `waitingCardId`, the reachable shown ready decision on a live task, not `flags.needsYou` (broader attention).
Reply hides and refusal restorations update the open record with the rail.
No ready choice means existing attention/hold guidance and the bar's other slots, not a decision claim.
Show the card refreshes the choice before focusing it, never forcing a hidden card onto the stage.

`Close as done` (secondary) closes started work as done on the captain's word (INF-3169's plan, piece 3; `docs/task-record.md`, "One close as done").
It sits just left of the next slot, in its own slot, on every started work record whose start is accepted and that has no saved answer waiting for Done.
It asks once, inline, the way Drop task does: Cancel (secondary, takes focus) takes the end slot, the sentence sits between, and a primary `Close as done` takes the next slot, so Enter does not approve.
The sentence says what the close does to the work: "Close FI3-x as done?
A working crewmate stops, unmerged work is saved, and an open pull request stays open."
The record stays shown once the close is accepted, and reads Done with its Delivered row; a refusal is the inline line under the row.

**The Info tab** (INF-2261: the record's overview shaped like the crew summary's hover preview, which stays as it is).
A failure, an interruption, a hold or a wait keeps its sentence at the top of the body, above the goal: an attention box (danger-tinted, in plain words, for an interrupted or failed task; warn-tinted for a blocker, a dropped dependency, a parent whose parts do the work - saying what its open parts wait on - a hold or another need).
A crew filing's reason leads beside it only while the filing is open (queued or in the backlog), and a closed task has one sentence of how it closed (`Merged 46 min ago as pull request #417. The checks passed.`, `Dropped 1 hr ago: <the words it was dropped with>`, `Finished on your word 2 min ago.`).
A task closed as done with delivery facts lists them as the first of the record's rows, labelled DELIVERED in the side column like GOAL and NOW: one fact per line in `--fg-2`, each with how it is known at the line's right edge where NOW keeps its age, in 11px mono `--fg-3` (`Checked`, `As stated`, `Not read`), `Not read` in `--warn`.
Then the shared task facts (`components/now/NowPanel`, Shared task facts), their labels in the summary's 66px side column: PART OF, WAITS ON, HOLDS UP and PARTS as rows of keys, each absent when empty, PARTS a fold open at first whose summary is the closed count and a 96px bar of the parts by status, and whose rows are buttons - status mark, title, key in mono `--fg-3`, status word - that open the part, closed rows in `--fg-3` and folded behind one counted line past eight parts, with no Start or Show the card of their own (INF-6805); GOAL, the goal whole in `--fg-1`, with the captain's words folded under it, closed, the fold's name counting them (the captain's pick: "Folded under the goal, closed, with their count in the fold's name", `Your 2 messages`); PROJECT; TAGS, only once the project has tags or the task carries one (`docs/task-tags.md`): the tags it carries in `--fg-1`, parted by `,`, or `No tags` in `--fg-3`, then `Edit tags` as a quiet text button that opens the row menu (`RowMenu`) of the project's tags, each its name over its description with an on/off switch, alphabetical, a tick saving at once and leaving the menu open; NOW, the crewmate's own newest doing with its short age (the line may take up to three lines here), absent with Delivery, Runs on and Use on a backlog parent that runs no program, which keeps Spend; then PROGRESS, the count and the current item of the plan the crewmate reported, its newest list note’s short age at the right edge as on Now, with the whole list under it, always open, finished items past eight behind `Show earlier · N` (FI3-734); then BROWSER, while this computer keeps the task's own browser open or knows why it stopped (`TaskBrowser.prompt.md`): the site in mono, then who is driving (`the crewmate is driving`, `nobody is driving`) or what stopped it (`you stopped it`, `the crewmate closed it`, `stopped after 30 minutes unused`, `its page stopped working`, `stopped when the task closed`), then `Open` as a link that brings the task's browser view to the front, parted by `·`.
The title stays the task's one line in the chrome; the goal is never put in its place (the captain: "The title stays its one line about the task").
The words fold is a quiet caret line in `--fg-3`; open, it holds a filing's "Why it was filed" once the filing is no longer open, why the first mate built without a plan, the captain's words verbatim in a hairline blockquote, and later asks with their short ages.
The Browser line shows only on the record: the crew summary, a smaller surface, leaves it out.
Then PULL REQUESTS, only while the task has more than one pull request (INF-2490): one line per pull request in number order, its `#N` in mono (a pull request link where the app holds its page), then `merged`, `checks` and the checks' words on the current one, or `open`, and `merging it closes the task` on the one whose merge closes the task, parted by `·` as on the Browser line.
The crew summary, the task row and the board tile name only the current pull request, on the fact strip.
A cardless paused task says “Work is paused” with its latest report summary, or “No reason has been reported yet.” when none exists.
Queued work a gate holds has never reported, so its box says what the gate waits for and what ends the wait instead, in the words `taskHoldWords` gives (`src/shared/taskHold.ts`): a premium ask or a stronger-model retry waiting for a model at its level with allowance, or a level's allowance, a plan's allowance or a time the first mate set.
When no allowance reset can end a premium ask's or a retry's wait, the box names why and what ends it instead, and its title, wait and queue line say the same, never allowance.
When none of the level's models reads the pictures the task carries, a premium ask's title is `Waiting for a premium model that reads pictures` and its text `You asked for premium, and none of your premium models can read the pictures it carries. It starts by itself once one that can is among your premium models in Settings → Intelligence → Models.` with the ask's way out after it.
When no model is placed at the level, its title stays `Waiting for a premium model` and its text is `You asked for premium, and you have no premium models in Settings → Intelligence → Models. It starts by itself once you have one.` with the same way out.
The way out is `Ask your first mate to start it sooner on another model.` in both, and a retry opens with `It retries <key> on a stronger model, and` in place of the ask, naming its level's models (`models for hard tasks`).
A later dismissed note in Now never hides that report, and continuing checks, jobs or replies show no paused box.
A declared captain wait alone never prints “Waiting on you”; only a reachable ready decision does.
What happens next is the status reason's and the attention box's to say, never a sentence of the bar's, except why a start could not begin, said beside Try again; the body has no buttons but the TAGS row's Edit tags.
There is no second newest line: Now is the record's one.
Then one row of facts under a `--line-1` hairline, the summary's footer row grown by what the record adds (FI3-1159, the captain's layout B, now in the body): MODEL, DIFFICULTY (the task's own level as its badge), REASONING, the PULL REQUEST with its checks as one state, REVIEW, DELIVERY (`Pull request · Default care`), RUNS ON, a dim mono USE cell beside it (the captain's pick: "A Use cell beside Runs on, dim mono") and RUN while a heavy run is declared, then the footnote saying why that model (`components/now/NowPanel`, Shared task facts).
The row scrolls with the body; nothing of it is pinned to the footer.
Under it, Why this model is a native disclosure, closed by default, on the record only (INF-11730, the captain's drawing A, "Steps in a row"): opened, it draws the three steps that chose the model as three boxes in one row, joined by small `--fg-3` chevrons, and no sentence above them.
Each box is a `--bg-2` panel with a `--line-1` border and the `--radius-m` corner, `6px 8px` inside: an uppercase micro label naming its step (`1 Kind`, `2 Difficulty`, `3 Model`), its value in `--text-base` `--fg-1` medium, and one `--text-xs` `--fg-3` line saying why.
KIND names the work in words (`Fix`, `not yet reproduced`), DIFFICULTY the level as the `SlotBadge`, a level that could not serve struck through and dimmed before the one that served, and MODEL the chosen model with a 52px allowance bar (filled in its band's color, `--ok`, `--warn` or `--danger`, a dashed `--idle` outline when unread, the near-floor as a 1px tick) and its percent in mono.
The Model box alone takes the accent (`--accent` border over `--accent-dim`), the one lit element of the drawing.
Under its reason it lists the other models weighed at that level, one compact row each (name, bar, percent), those that could not take the work dimmed, with why on its own `--text-xs` line under the name, wrapping rather than cut, in `--fg-3` and in `--danger` for a used-up model (`Used up until Dec 15, 17:00`, `Left out: the builder's provider`), and a dim count of the offered models at no level.
When the person named the model, the Kind and Difficulty steps it skipped show their boxes dashed on a transparent fill with `Not used` in `--fg-3`; a pinned model skips no step.
Kind and level are words, never a rule id or a classifier stamp; those stay in Observe.
The boxes take `0.9fr 0.9fr 1.5fr` of the record's width; below 560px the Model box moves under the other two, full width, and its chevron goes.
A record saved before these facts draws what it has - the kind, the level, the chosen model with its reading and the models its saved status marks, dimmed - and no reason or count it did not save.
The drawing's whole sentence (`modelReasonLine` and `modelChoiceLine`) is its accessible name.
The body ends with one closed `More` row, painted like the panel `Disclosure` (micro label, caret), a short dim preview of what it holds beside its name, remembered per task (the captain's pick: "One closed More row at the end of Info, remembered per task"): a labeled list (Crewmate `crewmate 21 on GPT-6 Sol`, Branch, Delivery, Merging, Care, Runs on with their sources), Knowledge used (what the task's work declared it relied on, by the revision it used; see below) and the retained validation evidence.
**The Cards and Activity tabs.**
Cards (FI3-579 piece 1: every card the task showed, open and past, newest first; see below) and Activity (every event of the timeline in plain words, newest last, short relative ages in mono, the minor ones and what the crewmate did folded under the row they led to, a plain `Show earlier · N` link above when it is longer; see below) are tabs of their own, each the whole body while shown.
For work with a merge policy, More shows Delivery (`Pull request` or `Local merge`), Merging (`Asks first` or `Merges on its own`), and Care (`Quick`, `Default`, or `Careful`) in separate rows.
Each value is followed by its muted source, `This task` or `Project setting`, and the rows end with `Ask your first mate to change these for this task.` while the task is open.
Once a device that runs work is on the list, More adds Runs on after Care, for any task that could run elsewhere, answers included (`../devices/RunsOn.prompt.md`): where it started, or where it would start now (`Mac mini`, `Running as Builder`, `This computer`), followed by its muted source, `This task`, `Parent task` or `Project setting`.
It is read-only like the others, and the helper line shows under it while the task is open.
A local merge keeps Careful; a closed task whose snapshot shipped less care than it asked for keeps the muted explanation of that.
The values update in place, leaving disclosures and keyboard focus alone; accepted changes appear in Activity and the feed.
These are read-only facts, not switches: the existing message input is the only editing surface, and the action bar does not change.
Closed tasks keep their policies as history and omit the helper; answers, reviews and the personal workspace keep their existing no-merge presentation.
A Careful change presents its live-validation result, evidence and limitations primarily in the merge merge card, beside the decision.
The task record keeps its retained validation evidence under More, closed by default, rather than as a prominent section above the record's rows.
Its scenario observations can expand there to show the supporting transcript, picture or recording; these are history, not another merge decision.

The pull request and its checks are in the row of facts, beside the model, and nowhere else in the overview: the rows hold the work, the row of facts where the work lands.

**Pull request links** (FI3-1159, the captain's "i feel that should be a consistent experience whenever we render a PR number").
Every pull request the app names - by its number - is a link to its page wherever the host has one and the surface takes clicks: in the `--accent` color, underlined only while the pointer rests on it, a Tab stop with the focus ring, and a click opens it in the browser.
On the record that is the row of facts' PULL REQUEST cell, the words of Now that name the task's pull request (`The checks failed on pull request #965.`), every Activity line that names it - the task's own, a folded one, and a linked task's line naming that task's pull request (`SCR-6, filed by this task, merged pull request #977.`) - and the closing line of a merged task.
The host says which words of a line name a pull request (`TaskActivityLine.change`); the window reads nothing out of the text, and a number in a crewmate's words that is not one of the task's pull requests stays text.
The merge card's PULL REQUEST cell is the same link, and so is a pull request number a card's author writes in its body (`ResponseCard.prompt.md`, "Pull request numbers in a body").
The crew summary never takes the pointer, so its pull request stays plain text; a click on what opened it opens this record.
Every time reads relative, the absolute time on rest; the ages of Now, Progress and each finished item, and the checks' words and finish age, are Tab stops of their own, and the keyboard's focus shows the absolute time - for the checks, when they started and when they were last read - as the pointer's rest does (readme, "Facts shown on rest").
So are the body's ages - an Activity or ask line's, a closed task's, a card's - each named by its short age and absolute time, in the same label the body draws in its own page; an Activity line that opens is the stop for its age, and its name reads the age's.
Inside a row, only Activity's `Show earlier · N` link, the Activity lines that open (below), and the retained validation observations under More open further.

**The Cards tab** (FI3-579 direction A, the captain's 3 "a Cards row on the task's record"; a tab since INF-2261).
Its label is `Cards`, with the count in mono, and it sits between Info and Files; it is absent when the task never showed a card.
Open, it lists every card the task showed - the open ones and every past one, including ordinary notes read, older closed decisions, cards withdrawn and cards taken down when the task ended - newest first, one line each, in the Activity line's grid: the kind in mono (`Decision` or `Note`), the title as a link in `--accent` (ellipsis, full title on hover), and how it ended in `--text-xs` `--fg-3` with its short age (`You chose Approve and build · 4h`, `Closed without choosing · 2h`, `Withdrawn by its author`, `Taken down when the task ended`).
A card still open - a folded seen note included - reads `On the stage` and no age, and its link focuses that live card, never a past copy.
Every closed card's link brings it forward through the shared show-card door, the one the first mate uses, as the read-only past card (`ResponseCard`, Past card); the row writes nothing and shows no button of its own.
The Cards tab is the same on closed and open records.
Each link is a tab stop in list order.

**The Timeline tab** (the plan for outside request #457, the captain's place: "a \"timeline\" tab next to info").
Its label is `Timeline`, with no count, and it sits between Info and Cards; it shows where the task's time went, read from its records at each read and never stored.
It opens on one line: the whole in mono `--fg-1` and words in `--text-sm` `--fg-3` (`3h 12m from created to closed`, or `from created to now, still open`), with the start and end times in mono `--fg-3` `--text-xs` at the clock's two ends, above the tracks (`9:05 AM`, with the date too when the whole passes a day).
Then one row per lane in this fixed order: Working, Checks, Review, Waiting on you, Waiting in line, Merging, Nothing recorded.
A row is a 132px label in `--text-sm` `--fg-2`, a 10px track on `--bg-1`, sunk into the card's `--bg-2`, with `--radius-s` spanning the clock, and the lane's total in mono `--fg-2`, right-aligned in 72px.
Each stretch is a bar on the track at its place on the clock, at least 2px wide, in `--accent` for Working, `--fg-2` for Checks, `--idle` for Review, `--warn` for Waiting on you, `--fg-3` for Waiting in line, `--accent-dim` outlined 1px inside in `--accent` for Merging and a dashed `--line-2` outline for Nothing recorded; lanes may overlap, so bars in two rows can share a moment.
An empty lane keeps its row, its track bare and its total `0m`.
The rows are one list and one Tab stop: ↑ and ↓ move between lanes, Home and End to the ends, a hovered lane's row lifts to `--bg-3`, and the focused or hovered lane lists its stretches under the clock in `--text-xs` mono `--fg-3` (`9:05 AM to 9:40 AM, 35m`).
A line in `--text-xs` `--fg-3` ends the view: `Lanes can overlap, so their totals can add up to more than the whole.`

**The Files tab** (INF-9315's plan, the captain's place: a tab).
Its label is `Files`, with the count in mono, and it sits between Cards and Activity; it is absent until a card of the task held a file, picture, demo recording or sound clip.
Open, it lists everything the task's cards hold now - each card's latest version, open and past, a merge card's files from its saved story - newest card first, each item once even when several cards held it, gathered under the newest card holding it.
Two files or more across the task start the list with the card files' counting row (`ResponseCard`, "Files for the captain") without Show all: `FILE` in micro mono, `N files · size` in mono, and `Save all`, then `Open folder` once saved.
Each card is a group, `--space-4` apart: its title as a link in `--accent`, `--text-sm`, one line with an ellipsis, underlined on hover, that opens the card as a Cards row does; then its files as the card's own rows (`ResponseCard`, "Files for the captain"), with Save and then Open.
Its pictures and recordings follow as 96 by 64 thumbnails, `--space-2` apart and wrapping, cropped to fill, `--line-1` border and `--radius-s`; a recording's thumbnail is its poster with a round play mark in its middle and its length in mono at the lower end corner.
A thumbnail opens the picture viewer, whose arrows step through every picture in the list, and a recording opens there playing.
A sound clip is a row like a file's: `SOUND` in micro mono, its caption in `--fg-1`, its length in mono `--fg-3`, and `Listen`, which plays it in the card sound strip beneath the row; leaving the tab, or the record leaving the front, stops it.
With nothing in it, the view reads one line in `--text-sm` `--fg-3`: `No card of this task holds a file, picture, recording or sound clip yet.` Each link, file button, thumbnail and Listen is a tab stop in list order.

**The Knowledge used row** (FI3-1150, the rest of the captain's approved FI3-1110 design; `../knowledge/KnowledgeBrowser`).
It exists only where the window has the Knowledge browser - a build with knowledge to show - and only once the task's work declared a use.
Its label is `Knowledge used`, with the count in mono, and it sits in More, after the labeled list.
Open, it says once, in `--text-sm` `--fg-3`, that these are what the work declared it relied on by the revision it used and that opening one records no use; then one entry per line, newest first, each entry and revision once.
A line is the entry's words as the revision it used said them - a finding's statement, a concept's name - as a link in `--accent` (full words on hover), then in `--text-xs` `--fg-3` what it is and the revisions (`Finding · used revision 1 · current revision 2`, `Concept · used revision 3, the current one`, `· retired since` when it was), then the work's own reason in `--fg-3`.
A link opens that exact revision in the Knowledge browser's inspector, with how it compares to the current revision first (`KnowledgeBrowser`, The inspector); the record, the use and the entry stay as they were.
More than twenty end with `And N more.`

**Activity lines that open** (FI3-901, the captain's "Fold Full report into Activity"; FI3-1201, "Folded under the row they led to").
There is no Full report row.
A report reads in Activity as its one-line summary, and that line opens to the report's whole text, so every report the task gave can be read in full, each beside its own age.
An answer or an operation's result that no report carries opens the same way from the Activity line that closed the task.
An answer given on a card opens to the card's words, never its markup: each paragraph, heading and list item on a line of its own, with its drawings and pictures left to the card, which the Cards tab opens (FI3-904).
Nothing about the task is left out of Activity: a minor event - the update a report restates, a check reading that repeats, a status that does not close the task, the app's bookkeeping - folds under the row it led to, and what no row followed yet folds under the newest row (`docs/task-record.md`, "What Activity holds").
Activity and agent history read the same normalized timeline: retained card offers, messages and choices, brief receipts and conversation actions sit in the same chronology as the task's events.
The earlier folded action summaries remain a compatible read; the window shows each action once, as a disclosure from the common timeline.
Each disclosure opens its exact retained source, including an earlier offer after its card changes, and shows the recorded author without treating a card script as the captain.
An unknown time reads Undated, and an unavailable source says so rather than substituting newer words.
Historical content is text, with no buttons that can repeat the action; the Cards tab remains the full card detail view.
A line with events or actions folded under it ends with their count in mono `--fg-3` (`+3`, read as "3 more") before its caret, and opens to them: each in the Activity grid, its short age in mono and its words in `--fg-3`, events and actions together oldest first, then the whole text, then any that came after the line.
A retained source still opens when its summary already contains its words, so its recorded author remains reachable.
A revised brief or recorded conversation leads with a plain sentence, such as "The brief was revised" or "The conversation resumed", rather than serialized fields or an internal opening reason.
Where the source also holds raw structured text, a second native disclosure labeled `Recorded details` sits beneath the plain reading in Activity's text column, closed initially.
It uses the row disclosure's quiet label, caret, hover and focus ring; Tab reaches its summary and Enter or Space opens it independently.
Its exact raw contents retain line breaks in `--text-xs` `--font-mono`, `--fg-2`, wrapping within the text column rather than widening the record.
A card script's raw value uses that same deeper disclosure while its choice and recorded author stay in plain sight.
Opening either level remains a read, never a repeated choice, action or permission.
An older detail response without the common timeline keeps plain lines where there is nothing more to read.
The line keeps the Activity grid, with the row caret at its end, `--bg-2` on hover and a focus ring like a row's summary; the whole text sits beneath it in the text column, `--fg-2`, with its line breaks kept.
Each line opens on its own and stays open across live updates; Enter or Space on the line opens it.

**Lines from linked tasks** (FI3-1209, FI3-1189's rule 1, "record each fact once, for every task it concerns").
Activity also holds what happened to the tasks linked to this one - its parts, the tasks it waits for or that wait for it, the follow-ups it filed, a task that replaced one of them - each a plain line of its own in its time, worded from this task's side (`SCR-6, which replaced SCR-3, merged pull request #977.`, `SCR-3, filed by this task, was dropped: SCR-6 replaces it.`, `SCR-4 waits for this task.`).
The line keeps the Activity grid and ends with `from SCR-6` in mono `--text-xs` `--fg-3`, a link to that task's record: `--accent` and underlined on hover, a focus ring like a Cards tab link, a tab stop in list order, and Enter or Space opens the record the way its Tasks row does.
Nothing folds under such a line, and it never stands as Now.

```jsx
<ResponseCard kind="record" title="Refactor the auth middleware" meta="FM3K-9 · working" onMinimize={onMinimize}>
  <TaskRecord record={{goal:"The middleware has one code path and the suite is green.",userWords:"commission a crewmate: refactor the auth middleware",
    blockedBy:[],blocks:["FM3K-11"],children:{total:1,closed:0},
    events:[{id:1,at:Date.now()-900000,text:"created"},{id:2,at:Date.now()-800000,text:"dispatched to crewmate 1"},{id:3,at:Date.now(),text:"Steady as she goes.",report:"Steady as she goes. 14 files changed, tests green."}],
    delivery:{mode:"direct-pr",ci:"green"}}}/>
</ResponseCard>
```

Never persisted as a card, never emitted by an agent, never a feed line: it is a view of the record, opened from a now-panel row and gone when closed.
In the app the body is a Tier-2 frame template (`src/renderer/src/plugins/builtin/record/`) fed by the `tasks.detail` read, not this JSX; the look is the same.

The task record adds a live Use cell to its row of facts, beside Runs on, its value in dim mono.
It shows the computer name, measured processor equivalents, resident memory and attributed process count in mono, without a meter or a color judgment.
A missing or stale reading says Use unavailable; no matched processes says No processes running for this task.
Resident memory counts shared pages once per process and is not the computer’s used-memory figure.
A declared heavy run adds a separate Run cell beside Use, in the same cell type and mono value, without another panel, meter or control.
It names the computer, waiting or running, the reason or runs ahead while waiting, and processor and memory amounts explicitly marked declared.
Unavailable remote run facts say Run status unavailable on that computer, rather than showing the old state as current or implying completion.

The shared minimize corner only hides the record, never ends its task (`src/shared/cardLeave.ts`).
A saved marked answer offers Done in the next slot, with its waiting age, even after its note was put away.
A task-less first mate question offers explicit Decline beside Show the card; it answers the question with no to every choice.

## Recorded wait details

Only desktop task cards enrich their existing fields with the optional structured wait projection; the hover preview keeps its short status and blocker keys (INF-2528), its status naming where a lone wait's line stops (INF-5578).
Checks owns every named watch schedule; Blocked by or the existing hold explanation owns dependencies and their recorded dates.
A lone dependency whose line goes further or ends in a hold names where it stops there, in the tile's words, before its recorded date (INF-5578).
Remaining check-backs and holds replace the existing header reason; no generic Wait section or extra badge repeats them.
Suppress a generic reason only when its typed source has another owner in that view; keep failure, interruption and access guidance.
A wait with no recorded event shows no time, never a guessed or unknown one, except background work, whose task record and phone record say `running since` when it started - only when that start is known and no check-back owns the line, and never an estimate of its end; a past event says was due rather than resumed.
The Tasks list and board list rows retain their existing status, words, density and behavior.
