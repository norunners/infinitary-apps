# The task card's tabs

A task's card has tabs: Info first, then Timeline once its record holds an Activity line, then Cards once the task showed a card, Files once a card held a file, picture, recording or sound clip, Activity once it has a line, Crewmate once a crewmate has run the task, then one Browser tab for each page the task's browser holds.
The captain chose that order on INF-2261 ("Info, Cards, Activity, Crewmate, then Browser") placed Files on INF-9315: "Info, Cards, Files, Activity, Crewmate, Browser", and placed Timeline next to Info on INF-11648.
The captain chose the direction on the prototype card FI3-1419: one card per task, a strip under its title, the stage's existing surfaces re-homed rather than a new one, and a Crewmate tab that reads like a CLI agent's session and whose typing steers the crewmate.

## What is on the strip

`TaskTabStrip` (`src/renderer/src/cards/TaskTabStrip.tsx`) draws a tablist under the task's title on the record, the Crewmate tab and the browser view.
Its tabs come from the task's browser fact and its tab facts: how many cards it showed, how many items its Files tab lists, whether its record holds an Activity line, and whether a crewmate has run it (`taskTabsOf`, `taskTabFactsOf`, `hasCrewmateTab`, `src/renderer/src/cards/taskTabs.ts`):

- `Info` is the record's overview, shaped like the crew summary a task's circle shows on hover (`docs/task-record.md`, "The Info tab"), with the Pull requests line on a task with more than one (INF-2490).
- `Timeline` is where the task's time went, every lane on one clock (below, "The Timeline tab").
- `Cards` is the cards the task showed, with how many beside its name in mono (`data-task-tab-count`).
- `Files` is every file, picture, demo recording and sound clip the task's cards hold (below, "The Files tab"), with how many beside its name in mono.
- `Activity` is the task's Activity, with no count.
- `Crewmate` is the crewmate's own session (below, "The Crewmate tab"), on every task a crewmate started (`startedAt`), open or closed.
- `Browser · <page title>` is the browser view; a page with no title reads `Browser`, and a stopped browser's tab reads `Browser` and says it stopped as the view does ("The view" in `docs/task-browser.md`).
  The site is not in the tab, since nearly every page is a localhost port; it stays in the view's own row and foot line.
- A browser that holds a second page has a second Browser tab, one per page in the order they opened (`browserTabLabel`, `src/shared/taskBrowser.ts`).

A task with nothing but Info - no card, no Activity line, no crewmate and no browser - draws no strip.

## One entry per task

The record, the Crewmate tab and the browser view are three shell-held stack entries that replace each other, so a task has one entry on the stack.
Info, Timeline, Cards, Files and Activity are five views of the one record entry (`OpenRecord.view`, `src/renderer/src/app/stack.ts`): switching among them keeps the record's one sandboxed body and only tells it which view to show.
`openRecord`, `openCrewmateView` and `openBrowserView` each take the task's other tabs out of the stack (`src/renderer/src/app/stackActions.ts`).
The tabs, the record's `Open`, the view's `Task record` link, a card's door to the browser and a task row on the Tasks panel all go through them.
Info keeps its populated document while another tab of that same task is selected, so returning does not recreate its sandbox or repeat its initial reads and readiness frames.
The stage parks it invisibly and inert, preserves its subscriptions and reading position, and releases it when another task or card is selected or the task card is hidden.
Initial opening still waits for populated frame readiness; returning never reveals an empty replacement.
Tabs of the same task crossfade; replacing a tab does not play the longer entrance for closing a whole card.
Hide or Esc closes the task's card whichever tab is shown, and the card behind it comes up.
The record keeps its own width; the Crewmate tab and the browser view take the stage's full width.
All three draw the record's own top (`RecordPaneChrome`): the status pill and the key with the size control and Hide in the card's corner, the title, then the strip, so Hide is in the same place whichever tab is shown.
Each shown tab points the first mate's turn at its task, as the record does.

Another page than the browser's current one is the controller's to pick, as navigation is (`docs/task-browser.md`, "The view").
While the captain only watches, those tabs are disabled and the current page's tab is selected.

## From a card

A card about a task is another way in (INF-358): the task's key in its head opens the record in front of the card (`docs/card-authoring.md`, "Task keys"), Show Info does the same by name, and Show Cards, Show Files, Show Activity, Show Crewmate and Show Browser open the task's other tabs from the card where it has them; a card about no task refuses them with "This card is not about a task".
A card's live attachment opens the browser view the same way (`docs/task-browser.md`, "From a card").
The entry carries the card it came from (`EntryFrom` on the record, the Crewmate tab and the browser view, `src/renderer/src/app/stack.ts`), and the task's next tab keeps it (`goToTab`), so Hide or Esc on any of its tabs returns to that card while it is still shown; once the card is gone, Hide reveals as any record does.
A tab opened from a Tasks row, a board tile or a key in a body names no card.
A browser view opened from a request card's open-browser action docks that card beside the page while it is still up, with its thread and its one field (`docs/task-browser.md`, "The request beside the page").
A browser view opened from a card's own door docks that card the same way, its choices behind Back to the card, and a card the task's crewmate puts up while the view shows arrives in that column (`docs/task-browser.md`, "A card beside the page").

## The Files tab

The Files tab (`TaskFilesView`, `src/renderer/src/cards/TaskFilesView.tsx`) gathers what the task's cards hold now in one list (INF-9315's plan, the captain's place: a tab).
It reads only what the cards already keep and stores or copies nothing new: each card's latest version, open and past, as the detail read's card rows carry it (`cardHolds`, `src/core/storage/cardHolds.ts`; `docs/contract.md`).
A row holds its card's files, a merge card's from its saved story; its pictures with their served address, size and digest; a demo recording's caption beside its poster; and its sound clips with their caption and length.
`taskFilesOf` (`src/shared/taskFiles.ts`) lists them newest card first, each once: a file and a recording by their sha256, a picture by its sha256 where it keeps one and otherwise by its own copy, and a sound clip, which keeps no digest, by its own copy.
The count on the tab is that list's length, and a task whose cards held none of them draws no Files tab.

Items sit in one group per card, newest first, under a link with the card's title that opens it as a Cards row does: an open card comes up, a past card opens as a past card.
A group shows its files as the card's own rows, with View for a file the viewer shows, Save and then Open, read from and saved into that card's own saved-files record as on the card (`CardFileStrip`, `useCardFileSaves`, `inf:cards:saved-files`; `docs/card-authoring.md`, "Files for the captain").
Two files or more across the task add the card's counting row at the top with Save all, which saves every file into one Downloads folder named for the task and then offers Open folder (`inf:cards:save-task-files`, `inf:cards:open-task-folder`).
Only that folder is kept under the task in the saved-files record (`inf:cards:saved-task-files`); each file it saved is also recorded on its own card, so the file's row reads Open there and here.
Pictures and recordings are thumbnails; one opens the picture viewer, whose arrows step through every picture in the list, and a recording opens playing.
A sound clip is a row with its caption and length and a Listen button that plays it in a strip under the row; leaving the tab, or the record leaving the front, stops it, as a card's clip stops.
The record's sandboxed body stays mounted but drawn at no height while Files shows, so returning to Info, Cards or Activity does not reload it.
The iPhone and iPad record has the same tab in the same place, with Open in place of Save and no Save all (`docs/ios.md`, "Talk and tasks").

## The Timeline tab

The Timeline tab (`TaskTimelineView`, `src/renderer/src/cards/TaskTimelineView.tsx`) draws the task detail's `time` (`docs/task-record.md`, "Where a task's time went"): the whole's length from created to closed or to now, the clock's two ends, then one row per lane in a fixed order - Working, Checks, Review, Waiting on you, Waiting in line, Merging, Nothing recorded - each with its stretches as bars on one shared track and its total in mono.
Lanes may overlap, so the totals can add up to more than the whole, and the tab says so under the lanes.
Hovering or focusing a lane lists its stretches with their times under the clock.
A task whose record holds no Activity line, or whose home sends no `time`, draws no Timeline tab.
The record's sandboxed body stays mounted but drawn at no height while Timeline shows, as it does for Files.
The iPhone and iPad record and the Android record have the same tab in the same place, read from the same detail read, where a press on a lane lists its stretches (`docs/ios.md`, "Talk and tasks"; `docs/android.md`).

## The Crewmate tab

`CrewmateView` (`src/renderer/src/cards/CrewmateView.tsx`, its lines in `CrewmateLines.tsx`) draws the crewmate's own session as a transcript in Claude Code's shape, the captain's choice of dialect: a dot before each thing the crewmate said or did, an elbow before what a call answered, and a `>` before each line it was sent.
The marks are drawn, never typed glyphs; there is no setting for the dialect.
Under the transcript sit a status line and a boxed `>` prompt (below, "Typing").
In a short card the transcript gives up its room first, down to one line, then the title and tabs scroll away together with it.
The top row, status line and whole prompt stay in sight; reaching a tab by keys scrolls it back into view.
The middle starts at its end without scroll anchoring, and the card scrolls as a whole only when its top row and foot alone cannot fit.
The prompt grows to six lines or to the room the card has left (`useFootRoom`), then scrolls inside, and the transcript keeps its newest line in sight as it shortens.

It reads three things and stores nothing:

- `tasks.crewmate` (`inf:tasks:crewmate`) is the transcript: `CrewTranscripts` (`src/core/tasks/crewTranscript.ts`) reads every session in `crewmates/<task>/sessions/` through the one session reader, following each as it grows (`SessionFollower`, `src/core/storage/sessionReader.ts`), with the Claude client's own file standing in for the app's copy while it holds a turn's tail, as Activity does (`docs/task-record.md`, "A crewmate's actions").
  A transcript whose sessions and record did not move is the same one, and the read is not delivered again (`revision`); it re-reads on the task's events, on each call's start and end and at each turn's end, and each second while it shows, since a call's result lands in the session after the call's own event.
  Each re-read names the revision it holds, and the core answers a transcript that did not move with `{ taskId, revision, unchanged: true }` and no lines, so a long tab carries its lines across only when they changed (`crewmate-transcript-held.md`); a view on a computer whose welcome does not list that change reads without the revision and drops the whole answer as the same one.
  For each task it follows, the core keeps a print of each line of its latest few transcripts by revision (`TranscriptTails`, `src/core/tasks/crewTranscriptTails.ts`), so a re-read naming one of them after the transcript moved gets `{ taskId, base, earlier, from, lines, revision }`: the index of the first line that differs and the lines from there, and the reader keeps the lines it holds before it (`withTail`, `src/shared/crewTranscript.ts`; `crewmate-transcript-tails.md`).
  A working crewmate's new line then costs a view about its own bytes; the window on the home takes these answers, a paired view or phone only when its hello lists that change, and any other reader, or one naming an older revision, gets the whole transcript.
  A reader whose tail does not fit what it holds reads the whole transcript again.
  The revision names each session by its file's name and its follower's generation, which no other follower shares, because the client's own file and the app's copy share a name: when one stands in for the other, the transcript moves too, and never keeps lines from before the swap.
- `tasks.crewmate.live` (`inf:tasks:crewmate:live`) is what the crewmate is writing now that its session does not hold yet, and when its running turn began: `CrewLiveText`, fed at the `broadcastEvent` seam and cleared at each call and each turn's end, and the supervisor's own turn clock.
  It is the product's own buffer, in every build: Observe's stays behind Observe's own gate (`docs/dev-observe.md`).
- `tasks.detail`, for the chrome, the status line, the cards a card block names and the pull request a change block names.

The transcript's lines (`CrewLine`, `src/shared/crewTranscript.ts`):

- The brief, the session's first prompt, folded to one line that opens to the whole brief.
  The brief is the one its `briefed` receipt served, whole, each report it references read back (`TaskService.servedBrief`) only when the transcript is read again, and it ends where that text ends in the prompt.
  A first prompt that also carries a steer - one recorded while a stop put the brief back on the lane - holds the lane's messages right after the brief and, after them, the context its turn added: directions, answered questions, pending requests, a review assignment.
  The receipt names the brief's own lane row, and each turn whose rows include it keeps how long that context is and which lane rows it carried on the receipt, under a digest of the very prompt it sent (`TaskTurns.notePromptContext`), so the transcript never finds it by its words, an attempt the session refused before it held it never speaks for the prompt it does hold, and a later prompt that merely repeats the brief keeps nothing.
  Only the messages between are matched, and only against the steers of the rows that prompt carried whose read names the input the session saved it as (below), or that no read was noted for, each reading as its own line, so a captain's line keeps its sender and its files stay out of view; what the turn added reads with the brief.
  Nothing inside the brief, the turn's added context or an attached file's preview is read as a steer, even words a later steer repeats, and a message quoting that context's words stays a message.
  A first prompt its receipt kept nothing for, such as one whose receipt was kept before receipts named their row, has no known boundary: it reads whole when no captain's message - the only kind that carries files - opens after the brief (`CAPTAIN_MESSAGE_OPENINGS`), and otherwise as the served brief alone, since neither quoted words nor clocks, which differ between computers, say what rode with it; nothing past the brief is read as delivered, and each steer reads as its own line where its record places it.
  A first prompt the served brief is not found in, such as one from before receipts were kept, ends its brief at the first captain's message opening (`CAPTAIN_MESSAGE_OPENINGS`) or matched steer instead.
- The crewmate's own words, in the app's face.
- Every call to a tool, in two lines: the tool's name, its target - a path in the working copy relative to it, a command, a page - and the line the crewmate wrote with the call, then what it answered, folded to its first line and a count a press opens.
  A task command such as `infinitary-browser-axi` names only what it was asked to do (`infinitary-browser-axi fill`, `taskCommandShown`), never its other words, which may hold what a crewmate typed into a page (`docs/axi-commands.md`).
  The whole text is read on its own when the fold opens (`inf:tasks:crewmate:result`), so a long session's transcript stays small.
  A call with no answer reads `running…` in the running turn, else `no result`.
- The app's own tools as blocks: a progress note's plan, a report with its headline that opens to its whole text, a card it put up with Show the card once the stage can show it or once it closed, and the pull request it opened, with its label and page from the record and its checks while the work is live.
  Show the card follows the shared `onStage` rule: a new card awaiting close-out has no button, while a replied-under card stays reachable; a minimized or collapsed card can still be brought back.
  Every other call to the app's own tools reads as a call.
- What an edit or a write changed, drawn from the call's own arguments (`diffOf`): each replacement as the lines it took out and put in, with up to two lines it kept on either side, and a new file as its lines, bounded at 80 lines and the rest counted.
- A picture a call's result holds - the browser's photograph of a page, a picture the crewmate read - shown small under the call, larger on a press; the transcript names it by ref and its bytes are read only when it shows (`inf:tasks:crewmate:picture`).
- Each line it was sent, by who sent it, told apart by the record's own `steered` events, whose text is the steer's whole text: the captain's own words alone (`SteerEventData.words`), the first mate's line, or one line from the app for a wake no steer names.
  A line the captain sent that the crewmate's session does not hold yet reads `queued` at the end, until a prompt carrying it reaches the crewmate; a closed task's never does, except one kept for a later turn that no prompt carried before the close, which reads never delivered (`undelivered`).
- Where a turn was stopped and who stopped it, from the record's `interrupted` events, a compacted conversation, and a turn the model could not finish.

It never shows the crewmate's thinking, a system prompt, sign-ins, usage or token counts, nor the client's own notices (a background command finishing, `[Request interrupted by user]`); every string is redacted as an Observe line is (`redactObserveText`).
The transcript keeps its newest 10,000 lines and counts the rest.
It draws only the lines near its visible box, each measured as it draws, with the lines above and below standing as space of their height (`useWindowedRows`, [`docs/renderer.md`](renderer.md), "Long lists"), so a long session opens at its newest line as fast as a short one.
It follows its end while the captain reads at its end, and stays where the captain scrolled otherwise.
The message box under it is drawn apart from the transcript, so a streamed word never redraws the box a letter is typed into.
A fold's whole result and a call's pictures are read when shown and let go when the tab closes, so an idle task keeps none of them in the window.

The status line reads where the crewmate stands, from the task's typed state (`crewStateOf`, `src/renderer/src/cards/crewmateState.ts`): Working with the running turn's age, `⌃C to interrupt` and Stop; Paused while the captain holds its browser; Waiting on you while a card of its waits on the captain; Idle; or nothing on a closed task, which keeps its Crewmate tab as a read-only replay with no prompt.

With no card docked in the Browser tab, its folded Crewmate line opens this same transcript and message box beside the page ([`docs/task-browser.md`](task-browser.md), "The crewmate beside the page").

## Typing

The boxed prompt is the captain's direct door to the crewmate: Enter sends the line as the captain's steer on the crewmate's own lane (`window.infinitary.task.steer`, `inf:task:steer`), the path a reply under its card takes (`docs/card-threads.md`), never a first mate turn.
`CrewSteer.steerFromCrewmateTab` refuses in words, writing nothing, when no crewmate can be told anything: an empty line with no notes, pictures or files, a task not started, a closed one.
Otherwise the steer is a typed wake (`crewmate-tab-line`, `CREWMATE_TAB_STEER_LEAD` then the captain's words verbatim), recorded as a `steered` event with `via: "crewmate-tab"` (`CREWMATE_TAB_VIA`, `src/shared/provenance.ts`) and the span of the captain's words, which Activity reads as `You told the crewmate: ...`, and one task-less feed line (`toldInCrewmateTabLine`).
Notes the captain made with Point at on the task's running page wait above the box and leave with its next line, or alone, with one marked picture per held picture (`docs/task-browser.md`, "Pointing at a page"): the wake words them as Pointed at lines after the captain's words, the span covers both, and the transcript's line shows both.
While notes wait, the box's caption reads Send 1 note or Send N notes, and Enter sends them even with nothing typed.
The box takes pasted, dropped and chosen pictures and files as a card's reply does (`docs/composer.md`, "Files"): the whole box is the drop target, **Add files** sits beside the field, pictures, text files and other attached files up to 25 MB wait side by side in one row of chips above the field, and a file that does not fit has its path typed on the first mate's computer or is refused with `files-budget` on a view whose home lists `message-any-files` (an older home keeps `file-other-mac`).
They wait under the page's own queue, beside its notes, so the box's pictures and the pictures its notes mark share one message's pictures, as many as the home takes (`takesPictureSets`, `pictures-budget` or `pictures-max`), and Enter sends pictures or files with nothing typed.
They ride `inf:task:steer`'s third value (`images`, `files`), and each file reaches the crewmate as it does under a card: its name, its start and where its whole text is kept.
The files sit in the wake's own `files` fact, after the captain's words and outside their span, so nothing cites a file's text as words the captain typed; a reply under a card keeps its files the same way.
The timeline's steered event keeps each file by name and size (`files`) with the captain's words apart (`typed`), so the transcript draws a row for each (`docs/composer.md`, "Files you sent"); it leaves the files block out of its text and names where it stood (`filesAt`), each side written alone, so the transcript still matches the line in the crewmate's prompt, read as the record writes it (outside words noted, then redacted), each place in a prompt once, so two lines of files alone are two lines.
A captain's message the transcript matches to no steer shows only the app's lead before their words, never their words or files.
A steered event recorded for a lane row starts with an empty list of the inputs that carried it (`prompts`).
Each turn's prompt and each steer into a turn waits, on the task's runtime, for its session to say it read that input (`input_read`) - a model request beginning is no such word - and only then notes, on the `steered` events of the lane rows it carried, a digest of its text and the session entry the read names: the saved input's own id (`id:`), an id unique within its session prefixed by that session's id for Pi and Antigravity, or none where the session saved no entry for it (`CrewSteer.readInput`, `TaskEventStore.notePromptRows`).
A read names the order the input was handed with, here or on another computer, so of two inputs with the same words it is the one the session took, never an older one left undelivered or refused; a read from a session that names no order goes to the one unread input with its words, and where two or more unread inputs share them it claims none, since words alone cannot say which the session took.
An input stays waiting for its read until the turn after the next prompt starts, since a session can say it read one after its turn ended; an attempt the session refused before reading it notes nothing.
A session's read is its own word that the model took the input: Claude's acknowledgement of the message, Pi's appending it to the model's context once saved (a prompt whose save failed never reaches the model and reads nothing), and, for Antigravity, the model's first words, thinking or call in answer, or its completed answer - a cancelled or refused prompt is no read, and its entry is written to the record only once read.
The transcript reads a saved input as sent with exactly the steers noted with its digest and its entry, whatever its words or its files' words, so lines of the same text, such as lines of pictures alone, each read where the session read them, a line read twice reads at both, even beside a new line in the same retry, and an older input of the same text claims none of them; a note changes the transcript's revision, so a transcript read before it is read again.
A read whose entry the session did not name is noted with an unknown place (`?`): its line is sent but placed at no input, so it never waits and never reads as undelivered.
A line no input its session read has carried yet stays waiting, whatever the clocks say, and once the task closes it never reached the crewmate.
A prompt no read noted rows for, such as one from before reads were noted, matches by their words only the steers recorded before then, a captain's message at a time in order through the prompt, and reads nothing as sent inside where a matched message's files stood - to the prompt's end when the text after them recurs, since a file may quote it - or after a captain's message no steer matches, since file text there can repeat any message's words; a line found only there reads where it is sent, or stays waiting.
A card's citation reads the reply's saved caption, never its thread row with the files; a row saved before the caption was has unknown words, never cited.
A task on another computer gets each file's whole copy in its hand-over folder before the line counts as sent; a copy that cannot cross refuses the line, which stays in the box.
A reply under a card to such a task, or a note's Got it carrying files, is refused before anything is recorded or the note closes when that computer cannot take files.
Otherwise the reply is recorded on the lane at once, with its guidance hold, its row saying its files have not arrived, and the lane is held while they cross; then only the row's `files` fact carries them (`CrewSteer.steerReplyWithFiles`).
Every message sent meanwhile, the captain's too, waits on the lane behind it, and guidance marks stay in order until the conversation takes each one, through a delivery still crossing or a retry (`docs/inbox.md`), so no newer guidance mark reaches the crewmate before the reply's; guidance the lane sets aside holds the kept merge until the first mate's next message puts it back and the crewmate declares it.
A desktop view offers them only when its home lists `crewmate-tab-files`, read again each time the link to the home comes back, and refuses a line with files, or pictures alone, to a home without it, and a line longer than one frame of the link.
The iPhone and iPad app's Crewmate tab offers Photos from the library in its box under the same condition, and sends their pictures with the line, or alone, the same way (`docs/ios.md`, "Talk and tasks").
The Crewmate tab and the browser's dock draw the same box, so they share one draft, one send and one refusal per task, kept in the shell's reply store under the page's queue.
The first mate reads it on the task's timeline.
The accepted inbox fact also retains `captainText` before delivery normalization, without adding it to the rendered guidance.
The task event keeps that original input in its private `captain_text` column after delivery acknowledgement; `TaskEventStore.captainText` reads it by task and event identity.
Published timeline events and their data omit this private field, and transcript redaction remains unchanged.
Older events have no original caption, which is unknown rather than reconstructed from their rendered text.
When the line passes one of the app's holds or tells the crewmate to go on without asking, the crewmate relays it with `needs_firstmate`, and the first mate records it as the captain's override with `from` as `crewmate-tab`, the words read from that steer (`docs/delivery-rigor.md`, "The holds").
A Pi or Claude crewmate takes it at its next step inside the running turn; an idle one takes it as a new turn.
A refused line keeps its draft, chips and notes and says why under the prompt, in the words the core or the view gave; a draft also survives the card hiding and showing again, in memory only.

⌃C with the prompt focused, or Stop in the status line, is the captain's interrupt of the running turn (`inf:task:interrupt`, `CrewSteer.interruptFromCrewmateTab`), on the path the first mate's `interrupt_crewmate` takes: the task stays active and steerable, the interrupt is an `interrupted` event with `via: "crewmate-tab"`, and the turn's end writes the feed line every interrupt does.
With no turn running it refuses.
Esc still hides the card; every other key in the prompt but the dictation key is the prompt's own.
The dictation key records into the prompt while it has focus, at its caret, with the mark row and microphone lines under it, and Esc while it records abandons the recording before it hides anything (`docs/composer.md`, "Where the words go").
The prompt's limit is a card reply's 4,000 characters: from 80% the count shows under it, and past it the too-long words show and Enter sends nothing.
The one slash command is `/feedback`, which goes to the first mate, never to the crewmate (`docs/feedback.md`); there is no shell and no file editing.

## Keys

The strip is one Tab stop: the selected tab holds it, the arrows, Home and End move focus between tabs, and Enter or Space shows the focused one.
A tab a key chose takes focus again on the strip the swap draws, with its ring (`askTabFocus`).
Nine window commands in the catalog drive it, with command search and no default key (`docs/keyboard.md`): `cards.show-info` (Show Info), `cards.show-timeline` (Show Timeline), `cards.show-cards` (Show Cards), `cards.show-files` (Show Files), `cards.show-activity` (Show Activity), `cards.show-crewmate` (Show Crewmate), `cards.show-browser` (Show Browser), `cards.next-tab` (Next tab) and `cards.previous-tab` (Previous tab).
Each view lends its strip while it is mounted (`lendTaskTabs`), keyed by the tab it draws, and the commands act on the shown entry's own strip (`shownTaskTabs`).
While the shown view's own read has not answered it has no strip yet, so they take the task's tabs from another view's strip, including one that left a moment ago, and work out the place and the way to a tab from the shown view; an outgoing view's strip never speaks for the shown one.
They refuse in words when the shown card has no strip, no such tab, or no other tab to go to (`tabRefusal`, `src/renderer/src/app/commandRefusals.ts`).
On a card about a task, each Show command opens that task's tab in front of the card ("From a card"); Show Crewmate refuses while no crewmate has run the task, and a card about no task refuses them all.
A card does not know what the task's other cards hold, so Show Files from a card opens the record's Files view, which says when no card holds anything yet; on the task's own strip it refuses with "This card has no such tab" until a card held something.
While the record shows a view the strip has no tab for, no tab reads as selected, the first tab holds the strip's Tab stop, and every tab, Info included, shows its view.
Inside the Timeline tab the lanes are one Tab stop: the up and down arrows, Home and End move between lanes, and each lane reads its name and total.
Inside the Files tab each card link, file row button, thumbnail and Listen button is a Tab stop, and Enter or Space acts on it.
Inside the Crewmate tab the transcript is one Tab stop that scrolls by keys, each fold, Show the card and Stop are Tab stops, and the prompt takes Enter to send and ⌃C to interrupt.

## Tests

`src/core/tasks/crewTranscript.test.ts` holds the transcript to both dialects, the senders, the queued line, redaction, pictures and diffs; `crewmateState.test.ts`, `taskTabs.test.ts` and `stackActions.test.ts` the window's side, `taskTabs.test.ts` the tab order, the Cards count, Show Timeline and Show Files; `src/shared/taskFiles.test.ts` the Files list's rule across every combination of what up to three cards hold, and `src/core/storage/cardHolds.test.ts` what a card row carries for it; `crewSteer.lanes.test.ts` the steer and the interrupt.
`tests/e2e/task-crewmate.spec.ts` replays a closed task's session by keys (folds, a diff, a picture, the blocks, Show Info and Show Crewmate), types a line a mock Claude crewmate takes mid-turn and reports on, and stops a turn with ⌃C; `tests/e2e/task-browser-view.spec.ts` walks the three kinds of tab; `tests/e2e/task-timeline-tab.spec.ts` walks the Timeline tab from the strip and Show Timeline: every lane's total, the lanes by keys and a refused Show Timeline while it is shown; `tests/e2e/task-files-tab.spec.ts` walks the Files tab by keys from Show Files: the count, each item once under its card's link, the viewer's arrows, a recording playing, a clip's Listen, Save, Open and Save all across both cards, an open and a past card's link, Move a cursor and Select words refused on Files, and a task with no Files tab.
