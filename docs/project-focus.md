# The project focus

The window can be focused on one project, so the captain sees that project's work while the rest keeps running.
One focus serves every surface: the top bar's project pill, the Tasks panel's project chip and the task board's chip are the same choice (the captain's answer to INF-1091).
How the pill looks and moves is the design skill's `components/core/ProjectFocus.prompt.md`.

| Piece | Where |
| --- | --- |
| Which projects get a pill, what each counts, which saved focus holds, and the tail's count | `src/shared/projectFocus.ts` (`projectPillsOf`, `pillShown`, `heldFocus`, `waitingElsewhere`, `elsewhereWords`) |
| The focus as the window reads it, the row's open state and the pill a rest lights | `src/renderer/src/app/projectFocus.ts` (`projectFocus`, `useProjectFocus`, `heldProjectFocus`) |
| Where the choice is saved | the layout's `focusedProjectId` (`src/shared/preferences.ts`), written by `railStore.focusProject` |
| The pill and its row | `src/renderer/src/app/ProjectFocusControl.tsx`, drawn by `TopBar.tsx` between its two groups |
| A panel's view and pointing | `PanelProps.view.focusedProjectId` and `point.focusProject` (`src/renderer/src/plugins/panelPoint.ts`, `docs/ui-plugins.md`) |
| The stage's light | `src/renderer/src/character/crew/focusLight.ts` (`lightFrame`), `docs/crew-orbits.md` "The project focus" |
| Activity's lines | `src/panels/activity/feedRows.ts` (`linesInFocus`), read by the Activity panel from `view.focusedProjectId` |
| The conversation's rounds | `readConversation` (`src/core/storage/conversationRead.ts`) reads a page for the request's `projectId`; `conversationFocus` (`src/renderer/src/app/projectFocus.ts`) names it for the Conversation card (`ConversationCard.tsx`) and the strip (`loadStripPage` in `store.ts`, `stripRounds` in `src/shared/conversation.ts`) |
| The cards held back | `src/shared/projectFocus.ts` (`holdsBack`), read through `focusHoldsBack` by the window's stack in `src/renderer/src/app/stack.ts` (`reconcileStack`, `stackOf`, `shownEntry`) and `src/renderer/src/app/stackActions.ts` (`applyHold`) |
| The filter a message says | `messageProjectFilter` (`src/renderer/src/app/projectFocus.ts`) fills `focusedProjectId` or `allProjects` on `inf:converse` and `inf:cards:reply`; `projectFilterOf` (`src/core/orchestrator/projectFilter.ts`) reads them, and `CaptainPlaces.fromPhone` says a phone sent it |
| The first mate's line | `project_filter`, written by `projectFilterLine` in `src/core/orchestrator/firstmateContext.ts` |
| The panels it takes off the rails | `src/shared/panelProjects.ts` (`panelShowsIn`, `offForFocus`), read by `PanelMount` in `src/renderer/src/plugins/Rail.tsx`, Settings → Panels (`PanelsTab.tsx`, `ProjectsPicker.tsx`), command search (`panelCommands.ts`) and the window's panel answer (`panelMounts.ts`) |
| The keys | `project-focus.open` and `project-focus.clear` (`docs/keyboard.md`) |
| The phone's own focus | `PhoneProjectFocus` in InfinitaryKit, drawn by `PhoneProjectFilter.swift` (below, "On the phone") |
| The phone's cards held back | `PhoneProjectFocus.holdsBack`, `shown` and `LetThrough`, read by `ReadOnlySession.stack` and `pointAt` and by Home's row in `PhoneCards.swift` |
| The phone's conversation | `ReadOnlySession.conversationFocus`, read by the strip (`readStrip`) and the Conversation sheet (`PhoneConversationModel`); `PhoneConversation.waiting` holds back what Home holds back |

## Which projects get a pill

Every project set up in Settings gets one, in the task board's order.
A project of several repositories gets one pill, which counts and focuses the tasks of every repository in it.
Scratch (the project with no repository) and the app's own workspace, personal, get one only while each has a task the Tasks panel lists (the captain's answer to INF-1292).
The board's project view says which repository is the workspace (`repo.kind` is `personal`), so the rule reads a typed fact, never the name.
An archived project gets none.
The pill shows only while there are two projects or more; with one there is nothing to choose.
A pill counts its project's tasks that wait on the captain, that work now and that sit idle under Working, each task once by its own state (`workingCountsOf`), so a pill and the Tasks panel's collapsed summary narrowed to its project always agree.
Working splits by each row's own mark (INF-9261, the captain's "Split by color: ember counts crew working now, cyan the rest"): a task counts as working while its mark is the ember working mark - a turn, a background job, queued guidance or a settlement - and idle otherwise, a checks or batch wait included (`workingLightOf`).
The stage's spoken count still counts a checks wait as working (INF-676); only the counts drawn beside the marks split this way.
A task resting at Working's end, waiting on others or put off by the captain, counts in neither (`countsAsWorking`), on the phone too.
A project with nothing waiting, nothing working and nothing idle reads dimmer.

## What the focus does

- The Tasks panel lists only the focused project's tasks, its search open or closed, and its collapsed summary counts only them.
  Closing the search lets go of its words and keeps the focus.
- The task board opens on the focused project, and Hide keeps it.
- On the stage every crewmate of another project keeps a quarter of its light; nothing hides or moves.
  While a crewmate's summary is open, on the desktop or the phone, the stage lights that crewmate's project in the same way instead, and closing the summary puts the focus's light back (`docs/crew-orbits.md`, "The project focus").
  A task key's project part does the same from the moment the pointer or the keyboard rests on it (the design skill's ProjectSummary): it sets the rest a pill's rest sets, and lets it go when that rest ends or the summary closes.
  A card shown over the stage holds the stage's light for this rest, as it does for a pill's.
  While the crew animation is grouped by project, the focused project sits with the first mate when more than one of the person's projects has crew, and a summary lights its crewmate's computer's crew instead (`docs/crew-orbits.md`, "Grouping by project").
- The first mate hears the filter with every message the captain sends (below).
- Activity lists only the lines about the focused project's tasks and the lines about no task: the captain's own turns, the first mate's and the app's (the captain's answer to INF-1091's question 3, "Hide them while focus is on").
  A line's task key says its project, because a task's key starts with its project's key and a project's key never changes, so a line about a task the board no longer lists follows the same rule (`linesInFocus`).
  Collapsed, its header shows the newest line it keeps.
- The card stack holds other projects' cards back (below).
- The Conversation card and the strip above the message box show only the rounds about the focused project and those about no project (below, "The conversation").
- Every project still notifies.
- A panel set to other projects leaves its rail (below, "Panels and the focus").

Focused, the pill names the project, wears the accent border and has a × beside it, Show all projects.
A quiet mono tail after it says how many tasks wait on the captain in other projects ("2 waiting elsewhere"), and a press on it opens the row.

## Panels and the focus

Each panel shows in All projects, the default, or in the projects the captain selected, saved in this computer's layout as `panelProjects`: a list of project ids per panel, with no entry for All projects (`src/shared/preferences.ts`).
Under a focus on project P, a panel not hidden is on its rail when it is on All projects or its list holds P; with no focus, every panel not hidden is (`panelShowsIn`).
The focus the rule reads is the held one, so an id of an archived or removed project matches nothing and is never rewritten.

- **Off its rail.**
  A panel off for the focus leaves its rail as a panel its own code takes off it does (`data-side-panel-off-rail`), and stays out of the More row: its page keeps running out of sight, and its place, its collapse and the More pick stay, so it comes back where it was; a rail left empty closes.
- **Settings → Panels.**
  A row on Selected projects carries a quiet tag counting them, naming them on rest; its Projects button, or P on the row, opens the projects picker under it (the design skill's `ProjectsPicker`), and a row off for the focus reads "Off in" the project.
  Reset to defaults keeps every panel's projects.
- **The first mate.**
  The `app_change` `panel` action takes `projects`, a list of project names, keys or ids, or `"all"` (`src/shared/panelActions.ts`, resolved by `panelProjectIds` in `src/core/pi/appTools.ts`), and its feed line names the projects.
  The window's panel answer says a panel is off for the focus, and so does command search when a panel's command is chosen.
  A new panel built because the captain's words named projects gets exactly those once its crewmate placed it and asked, never projects read from what it shows (`docs/personal-panels.md`).
- **Kept.**
  `SettingsStore` keeps the lists in a row of their own, `panel-projects`, and a computer that controls another keeps them in `panel-projects.json` beside its look, so an older build still reads its layout (`docs/saved-data-compatibility.md`).

## The first mate

Every message from a window says the window's filter to the first mate, as the `project_filter` line on each input: the focused project, or All projects while the pill shows.
A window with one project has nothing to pick, so its message says no filter.
A reply under a first mate card says it too; a crewmate's card ignores it.
A message from the phone says the phone's own focus (below): the project it is focused on, said as the filter on the captain's phone, or at All projects that it came from the phone, which then shows every project (the captain's answers to INF-6860's question 2 and INF-2820's "messages: focus").
Ask again, a Crewmate tab line and a button's press say nothing of their own, so the filter from the captain's last message holds, and so does it for every crew report and wake until the next message.
The line tells the first mate what decides a message's project, strongest first: a project, repository or task the captain's words name, the card they replied under, the shown record or card, then the filter.
Where nothing stronger names a project, the filter scopes new work, answers and actions on many tasks, and the first mate names what it left out (the captain's answer to INF-6860's question 1).
The first mate says so in a few words when the filter decided something the captain did not say, and it never changes the filter.

## On the phone

The iPhone and iPad keep a focus of their own, picked from the top bar's Filter button (INF-2820's plan, piece 2; `docs/ios.md`, "The project filter").
`PhoneProjectFocus` ports `projectPillsOf`, `pillShown`, `heldFocus`, `waitingElsewhere`, `linesInFocus` and `holdsBack`, and `PhoneProjectFocusTests` replays the desktop's own readings of one board, which `scripts/generate-phone-scene.ts` records.
The focus is saved on the phone for each kept computer and never written to the computer, so a Mac window's focus and the phone's are apart.
It narrows the phone's Tasks, its tag row and Activity, lights its project in the crew scene, takes the panels set to other projects off the Panels tab by the rule above (`PhonePanelOrder.offForFocus`; `docs/ios.md`, "Panels"), reaches a panel that reads the board as `view.focusedProjectId`, and rides the phone's messages and card replies as `focusedProjectId`.
The strip above the message box and the Conversation sheet read the conversation for the phone's focus by the rules above ("The conversation"), once the board is read, and the sheet's Waiting on you holds back the cards Home holds back.
Home holds back the cards about other projects' tasks by the stack's rules below (INF-2820's plan, piece 3, the captain's answer "cards: hold"): they leave Home's row, the pager's count and its NEW count, and nothing is closed, put aside or written, so every Mac sees them as before.
Picking their project or All projects brings them back in their place, one that arrived while held still new and one already seen still seen, since a card's seen mark is written only when the phone draws it.
A card the captain points at comes forward without moving the focus and stays until the focus changes (`pointAt`): a notification's or the in-app notice's tap, a Tasks row, a record's Cards row, a Conversation tile, a panel or the first mate showing it.
The in-app notice still shows a held card's arrival, as a notification would, and every project still notifies.

## The card stack

While the window is focused on a project, the stack holds back the cards about other projects' tasks until the focus changes (the captain's answer to INF-1091's question 2, "Hold other projects' cards back until focus changes").
A held card stays open: nothing closes and nothing is written, so the first mate, another Mac's view and the phone see it as before.
How the stack draws it is the design skill's `components/cards/CardStack.prompt.md`, "Held back by the project focus".

- A card about no task stays: the first mate's own, a sign-in, a notice.
  The projects a first mate card's head names (`Card.projects`, `docs/card-authoring.md`) hold nothing back: they say what the card is about, not where it belongs.
  So does a card whose task the board does not list, and before the board is read nothing is held back (`holdsBack`).
- Anything the captain opened stays: a task record, a past card, a task's browser, a panel's card.
- Focusing while another project's card is shown takes it off the stack as a close does, with no question and no message.
- The pager counts only the cards on the stack; the pill's tail counts what waits on the captain in other projects, held cards among them.
- A card that arrives while it is held back stirs nothing on the stack and gives no notice pulse.
- Picking its project or All projects brings a held card back in its place: one that arrived while held comes back marked new, and one the captain had seen comes back seen.
- A card the captain points at (the first mate shows it, a task key, a record's Show the card or a card chosen in [command search](keyboard.md#command-search)) comes to the front without moving the focus, and stays until the focus changes (`focusCard`).

Every reading of the window's stack passes its project-held cards through `stackOf` and `shownEntry`; no automatic note-collapse list exists.
The hold moves with the focus and the board: the stack reads them as each cards snapshot lands and again whenever the focus store speaks (`applyHold`), and writes nothing when the held cards stay the same.

## The conversation

While the window is focused on a project, the Conversation card's Everything and Cards views and the strip above the message box keep to it, and All projects brings every round back (`docs/composer.md`, "The conversation").
A round takes the project of what it was about:

- A press or a line under a card takes its card's project, and a card takes its task's project.
- A message takes the project of the card it was typed under, else of the work task the first mate tied it to; a question it filed in Scratch is about no project.
- A round about no project shows in every focus: a message tied to nothing, and a press or line on the first mate's own card, a sign-in or a notice.

Nothing new is saved: the core reads each round's project from its card and task while it reads a page (`readConversation`), so a round about a task the board no longer lists, a closed one included, follows the same rule.
A page read for one project leaves the other rounds out and reads on past them, so it still holds as many rounds as were asked for.
The strip shows the newest rounds of that page, and a message sent since the page was read shows first until the next read places it.
A message the first mate ties to another project's work leaves the focused view once its turn has tied it.
Cards' Waiting on you holds back the cards the stack holds back (`focusHoldsBack`), and Answered lists the cards of the rounds the page kept.
A window or a phone connected to a computer from before reads every project's rounds, as before.

## Opening and closing the row

The pill carries an arrow pointing right, because the projects open to the right of All projects (the captain's words on INF-1091, kept on INF-1196).
A press on the pill, Enter or Space on it, the tail or Focus on a project (⇧⌘P) opens the row: All projects, then a pill per project, its counts a beat after.
The row is centred on the bar, the same line as the folded pill, and each pill glides out from where the pill was, so the row fans out both ways (the captain's answer on INF-1196).
A row wider than the bar's room is held 12px inside it.
At rest the bar's left group stops 12px short of the pill, so the line naming another computer and the folded work notice never run under it; the computer's name is cut short first (`useRoomBeforePill`, `TopBar.tsx`).
The row ends in the same arrow turned back, Close the project row, which folds it again.
Esc, a press outside the row, the window changing size or losing focus, and a pick fold it too, playing the glide back into the pill.
Esc folds it wherever focus is: a row the pointer opened leaves focus where it was, such as the message box, so the window's Escape folds the open row before anything else it closes (`App.tsx`, INF-1294).
A row too wide for the bar's room ends in a +N pill that lists the rest in a menu; the focused project always keeps its pill in the row.
A pointer or the keyboard resting on a pill lights that project's crew on the stage before anything is picked.
The pointer lights a pill only once it moves onto it: the row opens under the pointer that pressed the folded pill, and a pill that lands under a still pointer lights nothing, so a click alone never dims the crew (INF-1292).
The row is a radio group: the arrows, Home and End move along it, and Enter or Space picks.
Opened by a key or the command, focus lands on the checked pill; folded, focus goes back to the pill.

## Where it is kept

The choice is saved with this computer's layout, so it survives a restart, and a Mac that controls another keeps its own (`docs/view.md`).
A saved project that is archived or removed lets go of the focus without anyone writing it: the focus that holds is the saved one only while its project still has a pill (`heldFocus`).
Before the board is read at launch the saved focus holds, so a restart never shows All projects on the way to the focused project.

## Tests

- Unit: `src/shared/panelProjects.test.ts` (every panel, list and focus against the rule), `src/shared/projectFocus.test.ts` (pills, Scratch, archived, the held focus, the tail and which cards are held back), `src/renderer/src/app/stackActions.test.ts` (the stack holding, bringing back and letting a pointed-at card through), `src/renderer/src/character/crew/focusLight.test.ts` (the light on the orbit's own frames, and an open summary's project giving way over the focus) and `computers.test.ts` (that light on another computer), `src/panels/now/rows.test.ts` (the narrowed summary), `src/panels/activity/feedRows.test.ts` (Activity's lines under focus), `src/renderer/src/plugins/panelPoint.test.ts` (`focusProject` only from the captain's click or key) and `src/renderer/src/app/composer.test.ts` and `cardActions.test.ts` (the filter a message and a reply carry), `src/core/orchestrator/projectFilter.test.ts` (the filter a window or the phone says), `src/core/orchestrator/firstmateAgent.projectFilter.test.ts` (the line, and which messages keep it), `src/core/storage/conversationRead.test.ts` (a page for one project, reading on past the rest) and `src/shared/conversation.test.ts` (the strip leaving out a message the page left out).
- Phone: `PhoneFocusLightTests` replays the desktop's light for one board of two computers and two projects; `PhonePanelsTests` replays the desktop's panels kept under each focus; `PhoneProjectFocusTests` replays the desktop's pills, held focus, waiting elsewhere, Activity lines and held cards, lets a pointed-at card through until the focus changes, keeps each computer's own saved focus, and leaves the held cards out of the Conversation's Waiting on you; `PhoneConversationTests` reads the strip from a page read for one project; `PhoneTaskListTests` reads the Tasks groups and tag row narrowed to a focused project.
- Journey: `tests/e2e/computer-clusters.spec.ts` reads a crewmate's summary lighting its project's crew on another computer, and its light going when the summary closes; `tests/e2e/project-focus.spec.ts` drives the pill by keys, the Tasks list, the stage's light, a restart and Show all projects, the held cards and hidden Activity lines coming back, the Conversation card's Everything and Cards views and the strip keeping to the focus and All projects bringing every round back, and the project filter line the first mate hears from the main box, a card reply, a Crewmate tab /feedback line and a paired phone; `tests/browser/project-focus-still-click.test.tsx` holds a still click on the pill to the row opening with no crew dimmed, moving onto a pill lighting its project (INF-1292), and Esc from the message box folding the row that click opened (INF-1294); `tasks-search.spec.ts` and `task-board.spec.ts` cover the chips as the one focus; the phone's `project-filter` part (`testProjectFilter`) picks a project from Filter on an iPhone and an iPad, narrows Tasks, its tag row, Activity and a panel, takes a panel set to another project off Panels and brings it back folded in its place at All projects, leaves Home when no panel is left, sends a message with and without the project, keeps the focus through a relaunch, drives the sheet by keys and shows every project again from the ×; the phone's `project-filter-cards` part (`testProjectFilterCards`) holds another project's cards off Home, brings them back at All projects with the late one new, and shows a held card from its notice's tap until the focus changes.
