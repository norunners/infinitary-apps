# Task retention: compaction, export, and the session footprint

Task-system phase P5 (design record `fm-homes/mini-default/data/fm3000-task-system-design-s1/report.md`, sections 5, 9.1 and 12).
The record is durable: a task row, its timeline and its session JSONL are never deleted by success (captain decision D2, amending D-13), and the D-13 purge in Settings is the one control that deletes the record.
Words from outside are the one exception inside a kept session: a note takes their place after their days, or when the captain deletes them or removes Google ("Words from outside").
This document is what keeps that durable record honest at scale: what is bounded, what leaves the box on request, which of a closed task's files go on their own, and what is measured but not pruned.

## What is bounded

- **The board push** (`inf:tasks`) is the live set - open, active, closed within seven days, plus the parents of shown rows - and the pinned tasks, whatever their age, never other history.
  The pinned rows are the few the captain chose, read through a partial index (`tasks_pinned`), so they stay bounded by the captain's own pins.
  A row's `delivery` leaves out the change stories, the live validation record and the check repair record, which grow with each version of a change (`deliveryViewOf`, `src/core/tasks/deliveryView.ts`).
  No view draws them from a row: a task's record reads its validation from `liveValidation` on its own read, `inf:tasks:detail`, and a change's story rides its merge card.
  After its first push the core pushes `inf:tasks:delta` instead, at any board size: the difference between the board it just brought up to date and the one it last pushed, on the same `seq`.
  No size keeps the board whole: a whole board of 30 rows is about 30 KiB on every write, which a view over a slow link waits behind, and the delta of one changed row is a few KiB (#356).
  The delta is a diff of two snapshots (`diffTaskBoards`), never a replay of the writer's bookkeeping, so a derived change with no write of its own (a blocker closing, a card leaving the stack) crosses like any other, and `applyTaskBoardDelta(prev, diff(prev, next))` equals `next` by construction (`src/shared/tasks.test.ts`, 200 seeded pairs; `taskProtocol.push.test.ts` over the real writer).
  A row the change did not reach is the same object on both boards (`docs/task-record.md`, the row cache), and the diff knows it by identity without serializing it, so the diff too costs the rows rebuilt and not the board.
  A client whose board does not carry the delta's `baseSeq` has missed a push and resyncs from `inf:tasks:board`; the read executor does exactly that (`deltaFromPush` in `src/shared/reads.ts`), and so does the phone (`PhoneBoard.applying`).
  The window's project list counts against the board the window already holds, folding the same pushes, and reads the board only when it holds none or missed a push (`firstmateReadApi` in `src/renderer/src/plugins/reads/appExecutor.ts`).
  The first push, and the first push after rows vanish (a purge, a failed spawn's discard), are snapshots: a delta needs a base.
- **A view's first board read** leaves out the week's closed rows (`inf:tasks:board` with `{ closed: false }`, `boardWithoutClosed` in `src/shared/boardWithoutClosed.ts`).
  It keeps open and active work, pinned rows, the tasks of open cards, the closed parts of live parents, any closed row some group other than Done lists, and the parents of every kept row.
  It names the Done rows it left out per project in `closedLeftOut`, so the Tasks panel, the project pills and the phone count them before reading them, and a delta that brings or removes one takes it off that list.
  A view reads the whole board once a reader needs closed rows: a Done group opened, a search typed, the task board shown, a task key that names closed work, or a personal panel.
  On a record with a week of 1,500 closed tasks and 150 live ones the first read falls from about 1.74 MB to about 0.25 MB.
  A home that predates the read refuses its argument; the window then reads the whole board, and the phone sends it only to a home on major 16 or later or one that lists `board-without-closed`.
- **Ordinary timeline history** targets `TIMELINE_CAP` (500) events.
  The write that pushes a timeline past the target folds its oldest ordinary events into one `compacted` event toward `TIMELINE_KEEP` (400) rows, inside the same transaction.
  Provenance and specification-receipt events (`decided`, `steered`, `interrupted`, `report`, `card_resolved`, `briefed`) are exempt and retain their full payloads, so an evidence-heavy timeline may exceed the target (`docs/provenance-capture.md`).
  A `briefed` receipt keeps the reports it copied as references to those `report` events, which are exempt too, so it still reads back whole (`docs/task-record.md`).
  Compaction does nothing when folding would not reduce the row count.
  The partial `task_events_compaction` index omits provenance and replay journals, so trimming seeks ordinary candidates without re-reading retained payloads; events another task reads remain exempt through `task_event_concerns`.
  The index and readers share their eligibility predicate, and reopening saved data installs the optional index without changing its format.
  Count and boundary reads reuse completed statements through the per-database `prepared` owner rather than compiling fresh row constructors on every write; each execution still reads the current rows.
  A fold that meets an earlier `compacted` row absorbs its counts, so the head of ordinary history says how much it stands for: `data` carries `folded`, `firstAt`, `lastAt` and a per-kind count.
  Counts are folded, never content summarized (design section 2.4 rejected beads' "memory decay").
  The `compacted` row is stamped at the fold boundary and takes whole milliseconds of compactable history with it, so it sorts before everything it replaced.
  Feed lines are unaffected: `feed = 0`, and the events that were folded had already been shown.
- **Observe's list** (`docs/dev-observe.md`) parses a closed task's kept session once per `(path, mtime, size)` and stats it on every later poll, so the two-second list cost is bounded by live work, not by the number of sessions ever kept.

## Export (JSONL)

`pnpm export:tasks --out tasks.jsonl` writes the record - projects, tasks, timeline events, links, captain asks - as one JSONL file: a header line (`format: infinitary-tasks/1`, counts; an export with Firstmate 3000's `fm3000-tasks/1` still imports) and one line per row in the stores' own field vocabulary, keys in one canonical order (`src/core/tasks/taskExport.ts`).
Nothing derived rides along (no flags, views or feed lines) and nothing from outside the record does either: session JSONL stays where it is, knowledge (`docs/knowledge.md`) is not exported, kept working files ("Keeping working files longer") are not exported, and worktree and session paths are exported as the machine-local strings they are.
Timeline event ids are storage-local and left out.

`pnpm export:tasks --import tasks.jsonl --user-data <dir>` reloads an export through the one writer (`TaskService.archive.importRecords`): one transaction, every row verbatim, refused before anything is written when a task id or key is already taken, a project key belongs to another id, or a row references a task that is neither in the file nor in the database.
A project that already exists (Scratch, always) keeps its row; its sequence rises to what the imported rows used and its birth becomes the earlier of the two.
The board resets, so a client takes a fresh snapshot.
Run an import with the app closed.
The round trip - export, reload into an empty userData, export again to the same lines - is the acceptance test (`taskExport.test.ts`, `tests/export-tasks.test.ts`).

No product surface: like the corpus export and the miss deriver, this is a dev command over the app's own data.
The export is tables only, so it is not behind the Observe gate; it never touches transcripts.

Card evidence (`card_observations`, `docs/card-evidence.md`) is card-owned, not a timeline event: compaction never folds it and a task's close deletes none of it.
The Settings purge removes it with the task's cards, and with the task-less cards its decision and operation rows linked.
A pack written by `pnpm export:corpus --human-supervision` is a separate local copy that no purge reaches.

## A closed task's leftover files

Each task has a folder of its own, `crewmates/<taskId>/` (`src/core/paths.ts`).
The app keeps seven parts of it for itself: `sessions/` (D2), `cards/` (the host's copies of every picture and recording a card showed, made when the card went up), `card-bodies/`, `source-cards/`, `placed/`, `captures/` and `leftovers.json`, what its close could not stop (`docs/leftover-programs.md`) (`APP_KEPT_PARTS` in `src/core/tasks/taskLeftovers.ts`).
Everything else there is the crewmate's: its evidence folder and whatever scratch it left beside it, such as project copies, scripts and logs.
A temporary folder the app provisioned is not part of that week: it goes when the task closes, as the next section says.

A week after a task closes (done or dropped), the app removes those leftover files (the captain's FI3-1199 answer).
A person who keeps working files longer moves them apart at that moment instead ("Keeping working files longer" below).
A closed task's files stay while a live task builds on it (its `basis`), was filed from it (`discovered-from`), waits on it (`blocks`), carries its work on (`replaced-by`) or retries it on a stronger model (its `retry-of` reference, or the `escalated` row an older move wrote), directly or through any number of earlier tasks, including closed intermediates.
An open task that has not started protects the entire upstream chain too, so a successor can read every earlier task's evidence where it is instead of copying accumulated histories forward.
Once no live task reaches it, the week counts from the task's own close; the hold does not restart the clock.
Open and active tasks are never touched, and neither is anything outside the folder: the record, cards, answers, attachments, the kept ref and knowledge stay.

`ClosedTaskFiles` runs one pass at start-up, once an hour on the shared ticker, each time a task closes, and when a work computer comes back into reach.
A close can free the tasks it held, and the hourly pass lets a continuously running app cross the week without another close.
Each pass derives upstream holds outward from the live set in one recursive statement that returns only task ids (`TaskRecordStore.heldByLiveWork`, INF-3641): each held task's links, basis and stronger-model retry, each reference resolved by id or else by case-insensitive key, as `get` and `byKey` resolve them.
It composes no task record, so its cost follows the number of held tasks and their links, never the size of their records.
The first pass reads every close a week old; a later one reads only the closes that turned a week old since the last pass, the tasks that pass found held, those it could not clear, and those waiting for a computer that is in reach again, so a close never reads the whole record (INF-3032).
A pass moves each leftover part, in one rename apiece, into one folder under `worktree-trash/`, writes one quiet timeline note saying what went and how many bytes (`removedFiles` and `bytes` in its data), and deletes that folder in the background below the UI (`WorkspaceService.deleteInBackground`).
A delete a quit cut short finishes in the next start's trash sweep, and a part a quit left unmoved goes in the next pass.
A link is moved or removed as a link and never followed, and a task folder that is itself a link is left alone.
For a task on another computer, the home checks the same close age and live-task links, closes its conversation there, and asks `inf:session:clean-files` to remove the leftovers in `work/tasks/<task>/` through `PlacedTasks`.
The computer keeps the same app-owned parts plus `state.json`, `orders.jsonl`, `outbox.jsonl` and the fallback `work/` folder; working copies remain their own writer's responsibility.
The cleanup order refuses an open conversation, moves leftovers to that computer's trash without following links, deletes them, and remembers its answer under the order id for that close.
Only an acknowledged answer clears the task for this run, and the home records the removed names and bytes in a quiet timeline note.
A task whose computer is out of reach waits for that computer, unasked, unread and with no warning, until a pass finds it in reach again, such as the pass its contact starts (INF-4685).
A failed cleanup on a computer in reach is tried again at the next pass; a computer older than protocol 4.2 needs updating before it answers the cleanup order.
The crewmate's instructions explain the week and the live-chain protection, and tell successors to read earlier evidence in place and name its task and original path rather than copying evidence folders (`crewmateEvidenceNote`).
An unreadable file or one on another computer is a gap to report, not a reason to duplicate the history.
The existing card and validation-proof file rules still require copying an individual file into the successor's own allowed folder when it actually publishes that file; this does not authorize copying whole evidence folders.
What a later reader needs belongs in the report or on a card; instructions also ask for one copy of each download and no kept database copies.
Bulk downloads, unpacked copies, throwaway environments and test-run output go in the temporary folder when the crewmate chooses the destination (`crewmateTempNote`).

## A task's temporary folder

Each task the app starts a crewmate for gets `crewmates/<taskId>/temp/`, beside `evidence/`, on the computer the task runs on (`crewmateTempDir`, `placedTaskFolders`).
The app creates that folder and writes an ownership marker beside it, `.infinitary-temp` (a folder Firstmate 3000 provisioned keeps its `.fm3000-temp`, which still counts), before the crewmate is told the path.
A folder named `temp` that already holds files, and has no marker, is not adopted: it stays on the week-long leftover policy above.
The marker is not inside the folder, so emptying the folder does not drop the contract.

The folder is for bulk working material whose destination the crewmate chooses: downloads and unpacked copies, throwaway test environments, and bulk output from test runs.
The app does not point every process's temporary directory there, and it does not change a project's own test conventions.
Selected proof still goes in evidence.
Deliverables go in the project, the chosen output location, the report, or a verified card copy.

A tool answer too long for the crewmate's model to read whole is saved in its `answers/` folder inside it, and the answer names the file (`docs/claude-client.md`, "Complete task reads through the tool-result cap").
Files another task hands this one, and files its crewmate copies from another of the captain's computers (`docs/files.md`), arrive in its `handover/` folder inside it (`docs/helper.md`, "Handed files"), and the files this task hands on are kept in `crewmates/<taskId>/handover-out/` on this computer, outside this folder.
Those stay past the close, so a steer after it still hands them, and go with the task's other leftover files on the week-long policy above.
The folder stays while the task is working, idle, paused, or waiting for review or a merge.
A failure that leaves the task resumable does not remove it.
When the task is done or dropped, including a merge, a discard, an answered task, or a cancellation or failure that closes the record, removal starts after the task's writers have stopped.
There is no seven-day wait, and a live task built on this one does not hold the folder: anything a successor needs has to be in evidence before the close.
A person who keeps working files longer gets the folder moved apart at the close instead ("Keeping working files longer" below); a successor still reads evidence, never that copy.
A cancellation or a terminal failure can remove the folder without a last chance to copy files out; the instructions say so.

Removal renames the folder into `worktree-trash/` and deletes it in the background, the same way leftover files go.
A link is not followed.
If the task folder cannot be verified, the temporary folder is itself a link, a volume is still mounted, or the rename fails, the folder stays, the timeline says why, and a later pass tries again.
Each reason is said once: every pass after a start or a close tries each kept folder again, so it looks for that reason among the task's notes alone and never decodes the rest of its history (`TaskService.hasNoteWith`, INF-5047).
The app never force-detaches a volume.
The week-long leftover pass also leaves a provisioned folder that still holds a volume, so it does not fall through to a recursive delete.
Both passes walk and delete through `src/core/plainFs.ts`, so an app's `.asar` file, such as one under `node_modules/electron`, is the file it is: Electron's own file reads show it as a folder on a device of its own, which reads as a mounted volume and stops an in-process delete.
A successful removal notes the byte count; a pending removal does not claim the space is free.

On another computer the home asks `inf:session:clean-temp` only after that computer's conversation is closed, and only when it speaks protocol 7.1 or later.
An acknowledged removal or an absent folder clears the task.
A pending answer is asked again; the computer does not treat a pending answer as finished.
An out-of-reach computer, or one that needs an update, is not reported as cleaned, and the next contact or hourly pass tries again.

`TaskTempFiles` runs a pass at start-up, once an hour, each time a task closes, and when a work computer comes back into reach.
Its first pass reads every closed task; a later one reads only the closes since the last pass and the tasks it could not clear.
The Settings purge still removes the whole folder with the record.
The same purge removes the first mate's own transcripts: `firstmate/sessions/`, `firstmate/claude/` (the Claude seat's copies and sidecars) and a retired `supervision/sessions/` directory if one remains.
The Claude client's own copies under `~/.claude/projects/`, and under `projects/` in each Claude account's own folder, stay; the client sweeps those after 30 days (`docs/claude-client.md`).
`src/core/tasks/closedTaskFiles.test.ts` holds the rule over a scratch userData.

## Keeping working files longer

Settings → General → Keep a closed task's working files chooses how long a closed task's working files stay, counted from its close: a week (the default, the rule above), 30 days, 90 days, a year, or until the person removes them (INF-8658's approved plan; `src/shared/keptFiles.ts`).
The choice is saved in the settings table (`kept-files-length`) and read at each decision, so a change applies at the next pass.

While the choice is longer than a week and its time has not ended, the two moments that delete a closed task's files on the first mate's computer move them instead, one rename per part, into `kept-files/<task key>/` inside the app's data (`KeptWorkingFiles` in `src/core/tasks/keptWorkingFiles.ts` decides when):
- the temporary folder at the close, kept as `temp`;
- evidence and the crewmate's other leftovers, after the week and any live hold.
  The folder and each task's folder in it are owner-only.
  Each task's folder holds a note, `ABOUT THESE FILES.txt`, saying whose files they are, that they are not the task's record, and until when they stay.
  The timeline says what moved and until when, in one quiet note per moment (`keptFiles` or `tempKept` in its data, with `keptUntil`).
  When a pass comes after the chosen time already ended, such as after the app was off, the files go as above.

Three things are never kept:
- the app's own parts of the task folder (`APP_KEPT_PARTS`), which never move;
- what the app derives there: the completions journal and its SQLite sidecars, the task browser's `browser.json` and `stops.json` (`NEVER_KEPT_PARTS`), which go at that moment as today;
- words from outside: each hand-over file the outside-data ledger names is deleted and leaves the ledger, and `temp/answers/` goes, at the moment the folder would have gone, so no pass over words from outside has to reach the kept folder ("Words from outside" below).

The folder has one owner on every computer, `KeptFilesStore` (`src/core/tasks/keptFilesStore.ts`), the same code on the first mate's computer and on each computer that runs work.
It keeps `kept-files/index.json`, each kept task's close, bytes and when the home's clock first kept them, so the Settings row and the expiry pass read one file; each task's `.kept.json` holds the same entry, so an unreadable index is rebuilt from them.
A pass at start-up and once an hour runs on the first mate's own folder the same `inf:computer:kept-files` order it sends each computer that runs work (below): it deletes each task's kept folder once its close plus the chosen length has passed, through `worktree-trash/` as leftovers go, and notes on its timeline what went (`keptRemoved`).
Remove is that order with the Remove's time, so it deletes each task's kept folder the same way.
A task closed again keeps its earlier kept files under its newest close.

The Settings row shows what is kept now, by computer once another computer keeps any, Open folder in the first mate's own window, and Remove, which deletes every kept file on every computer after one question.
Choosing a shorter time that ends some kept files says how many tasks' files go and asks once; the kept question's Keep them is focused, so Enter never deletes.
The purge deletes the whole kept folder with the record, and Reset's question names kept files and their size.
Kept files are not part of the record: the export leaves them out, and nothing reads them as a task's evidence.

### On a computer that runs work

A task on another computer keeps its files apart there, at the same moments, when that computer lists `kept-files-there` (`src/shared/contract-changes/kept-files-there.md`).
Its `inf:session:clean-temp` at the close and its `inf:session:clean-files` after the week carry a `keep`: the task's key, title and close, when the chosen time ends, the home's clock, the person's last Remove and the hand-over files the outside-data ledger names.
That computer then moves what the order would delete into its own `kept-files/<task key>/` in its work folder, owner-only, beside the same note, through the same `KeptFilesStore` (`docs/helper.md`, "Kept working files").
The same three things are never kept there: the task folder's own parts, what the app derives (with that computer's background job rows, `jobs.json`), and words from outside, which go first; the home's ledger forgets the files the order named once the computer answers that the temporary folder was kept.
The timeline says what moved and until when, as for a task here, with the computer's id in the note's data.

The home's clock alone ends kept files there (`KeptFilesElsewhere` in `src/core/tasks/keptFilesElsewhere.ts`).
At start-up, once an hour, at each renewed contact, after a new choice and after Remove, it sends each computer in reach that lists the change `inf:computer:kept-files`: delete each task's kept files whose close plus the chosen length has passed, and every one kept before the last Remove.
The home records that Remove, and a purge, in the settings table (`kept-files-removed-at`), so a computer out of reach at the time deletes them at its next contact.
The computer answers what it keeps and what went; the home notes each removal on the task's timeline (`keptRemoved`) and keeps each computer's last answer for the Settings row, which then names each computer with its size and tasks.
It saves those answers in the settings table (`kept-files-there`), so after a restart a computer not yet heard from still counts in the row and in what a shorter choice says goes before it asks.
While the home's list of devices is unreadable it drops no saved answer, since that list holds no device yet loses none.
The counts a shorter choice asks with include the files kept on other computers as their last answers said.

A computer without the change gets no `keep` and keeps no files apart.
For its tasks the home sends no `inf:session:clean-files` before the close plus the chosen length, so evidence and leftovers wait in place there, and a shorter choice frees the order at the next pass; its `inf:session:clean-temp` still goes at the close, because that folder may hold long tool answers and files the ledger names, which go at the close whatever the setting.
Once that computer lists the change, the next pass sends the orders it held with a `keep`.

## The session footprint (measured, not pruned)

Session JSONL is the one unbounded store, by choice.
The captain's words (D2): "the sessions are very valuable. i think later we would explore some scrubbing / pruning process that reduces the storage need, but we shouldn't remove the entire session JSONL altogether."
The measurement below deletes and rewrites nothing.

### The measurement

`pnpm measure:sessions [--user-data <dir>] [--out footprint.json] [--older-than-days N]` (`scripts/measure-session-footprint.ts`) walks every session file the app keeps - `crewmates/<taskId>/sessions/`, `firstmate/sessions/`, `firstmate/claude/`, `supervision/sessions/` - joins each crewmate directory to its task row (status, close time; the database is opened read-only, so it runs beside a live app), and attributes every byte of every line to one class.
The first mate total combines its Pi sessions with its app-owned Claude transcript copies and `.served.jsonl` sidecars; Claude's own original files are outside this walk.
The classifier reads both writers' lines: Pi's message and compaction entries, and the Claude client's `user`, `assistant` and `attachment` lines with its queued prompts.
It reads a `queued_command` attachment as a steer and an `isMeta` user line as the client's own, the way `src/core/storage/sessionReader.ts` does.
A served sidecar is the app's own bookkeeping and counts as `framing`.

The byte classes are:

| Class | What it is | In a scrub |
|---|---|---|
| `userText` | the brief, steers, `[fm-op]` wakes, the captain's words, and the Claude client's copies of a queued prompt | kept |
| `assistantText` | reports, answers, narration | kept |
| `toolCalls` | tool names and arguments, and the Claude client's copy of the arguments it sent (`wireToolInputs`) | kept (they say what was done) |
| `thinking` | assistant thinking blocks, their signatures included (a Claude model's thinking arrives sealed in the signature) | candidate |
| `toolResults` | file reads, command output, search hits | candidate |
| `toolResultCopies` | the Claude client's own copy of each tool result (`toolUseResult`), written beside the one the model read: output, file contents, pictures | candidate |
| `images` | base64 image data, in user turns and tool results | candidate |
| `attachments` | what the Claude client attached to a turn besides the conversation: its prompt and tool snapshots, reminders, listings, file snippets and its own `isMeta` lines | kept |
| `compaction` | summaries Pi or the Claude client wrote when it compacted context | kept |
| `framing` | session/model entries, ids, timestamps, token usage, JSON structure | kept |

The captain's own accepted pictures are kept apart from this table: each has a message-owned copy under `<userData>/attachments/` (`docs/composer.md`, "Files"), referenced by its inbox row, its thread and the ask row of the tasks it came with, with no automatic expiry and no pruning here.

The report totals by session kind, by task status, and names the candidate set: closed crewmate sessions older than the window (30 days by default), their bytes, and the split between what a pass would drop and what it must keep.
Counts and bytes only - the tool never prints transcript content.
Fixture-tested (`tests/measure-session-footprint.test.ts`) in Pi's format and the Claude client's, including a session the client recorded; a MacBook-exported userData runs identically.

Sessions are never pruned automatically.
The one automatic rewrite is words from outside (next section), which replaces passages and deletes no file.
A scrub of closed crewmate sessions, if the captain asks for one, rewrites tool results and the Claude client's copies of them, images and thinking in place and never deletes a session file.

## Words from outside

What an integration hands an agent from a kind that fences its words, Google's Gmail, Calendar, Drive, Docs and Sheets today (`google-data`, [Integrations](integrations.md#data-from-outside)), stays in saved conversations only for the days that kind declares (`IntegrationBinding.kept`).
Google keeps 30, the same as the Claude client's own sweep (`GOOGLE_DATA_KEPT`, the captain's INF-952 answer).
Once they pass, a note, `[Google content deleted]`, takes the place of each passage (`[Gmail and Calendar content deleted]` in a passage an earlier version replaced), and the conversation stays (the captain's INF-952 answer: "Yes, replace the passage and keep the conversation").
Delete Google content, in Settings → Integrations' Data section, does the same at once for everything read so far (`inf:retention:delete-outside`), and the captain can ask the first mate for it (`delete-outside`).
Removing Google from Settings → Integrations starts the same delete, since Google's user data policy keeps nothing a tool read once it is disconnected (`IntegrationsServiceOptions.deleteOutside`).
Its answer says how many conversations changed, how many are cleaned once their work pauses, and how many on each computer that runs work follow once it is back in reach or Infinitary there is updated (`elsewhere`).

A file from outside saved into a task's hand-over folder, such as a Gmail attachment (`save_attachment`, [Integrations](integrations.md#google)), goes on the same clock: `OutsideReads` keeps its kept name, kind and time per task, and the pass that replaces that task's words removes each due file, or the delete removes it at once.
On a computer that runs work the pass names the due files in `inf:session:delete-outside`'s `files`, and that computer removes them first, whatever its conversation is doing.
The task's close removes the folder sooner.
Words a crewmate read inside such a file are not fenced, so no pass finds them; Google's notice says so.

A first mate on Antigravity reads no kind kept for a while: Antigravity keeps the first mate's conversation in its own history, which no pass or delete reaches, so a call of the first mate's to such a kind, a rule's event of one, or a read it asked for earlier is refused before anything is read (`IntegrationsService.withholdFromFirstmateWhile`, [Antigravity](antigravity-client.md); the captain's pick on the seat's review: "Block Google content on this seat until deletion works").
Words of such a kind read before a switch to Antigravity, still waiting in the first mate's inbox or a rule's run, stop at the program's door: the seat replaces each of their spans, one quoted inside another kind's marks such as a reader's report included, with a short note in every prompt, steer and tool answer it sends the program, while the app's own copy stays whole (`withoutKeptWords`, `src/core/antigravity/seatOutsideWords.ts`).
A crewmate still reads it, in a conversation the pass reaches.

`SavedOutsideData` (`src/core/integrations/savedOutsideData.ts`) owns both.
A passage is one fenced span with the reminder lines before and after it that name its fence; a span a shell cut short goes from its opening mark to the end of that text, or from its start to its closing mark (`src/core/storage/outsideDataScrub.ts`).
Each span is dated by the moment in its own opening mark, so an older answer goes and a newer one beside it stays.
An answer saved before the fence existed carries no marks: a delete finds it by the call that fetched it, the first mate's `use_integration` or a crewmate's `infinitary-integrations-axi call` naming that integration, and replaces the whole answer.
A kept conversation is rewritten line by line, keeping every other line byte for byte, through a temporary file and one rename, and keeps its file times: the live copy of a Claude conversation left in several login folders is the one written last (`docs/claude-client.md`), so a rewrite never dates a frozen copy now.
A pass reads a conversation in steps of about 1 MiB, letting the app's other work run between them, and keeps what it would write; once the conversation is let go, it writes that if the file is still the size and change time it read, and otherwise reads and replaces it again in one go (`src/core/integrations/outsideDataFiles.ts`).
A line the client is still writing is left as it is.

It reaches, on this computer:

- a crewmate's saved conversation: `crewmates/<taskId>/sessions/`, and the Claude client's transcript with the outputs it saved beside it, under `~/.claude/projects/` and under `projects/` in each Claude account's own folder, every copy a move between accounts left included;
- the first mate's: `firstmate/sessions/`, `firstmate/claude/`, a retired `supervision/sessions/`, and the Claude client's own files for its sessions;
- a rule's runs, their prompts and event summaries (`ScheduleStore.rewriteRuns`), and the first mate's messages that no turn was handed yet (`InboxStore.rewritePending`).

The app's copy of a Claude transcript is rewritten the same way as the client's, so it stays a byte prefix of the original and keeps being copied.
A reader that follows a file by its offset starts over when the file was replaced (`SessionFollower`, `SessionRecordStore`).

A crewmate's conversation on a computer that runs work is replaced there, by that computer (`inf:session:delete-outside`, `PlacedSessions.deleteOutside`; [Helper](helper.md#words-from-outside)).
That computer reads its record under `tasks/<taskId>/sessions/` and its own Claude client's files for it, only between turns and with nothing of its client's own running, and answers `waiting` otherwise.
A conversation open there is let go of before its files are written, so none of the words stays in its memory either.
This Mac then opens it again, routed first, on a computer that can be asked to hold that open (`reattach-only-open.md`); an older one opens it again by itself from its files, so this Mac lets go of its own session for it before asking, and the next words open it through an ordinary open, checked as new.
While an open of that conversation there is still unanswered, or answered but not yet accepted here, this Mac asks nothing and lets nothing go, and the conversation is cleaned on a later sweep.
From its ask until the reopen it asks settles, this Mac sends that computer no open and no words for the conversation; if the answer is lost, this Mac opens it again routed, as if it had been let go.
An open this Mac asks meanwhile, after that computer restarted, waits for the answer and is then the one reopen.
This Mac never reattaches to what an older computer opened again by itself, so the next words route as for a new conversation.
It marks that conversation so before letting go of its own session, and words already waiting for that computer's update go then.
While this Mac's own turn on it has not ended, the cleanup asks nothing, marks nothing and leaves no release for that turn's end; a later pass cleans it.
This Mac then copies each file that computer changed whole into its own copy of the record, written beside it and renamed into place once whole, and with them any file of its copy that still holds due words, so a pass a drop cut short is finished on the next.
The answers this Mac kept for that conversation's callbacks (`crewmates/<taskId>/placed/calls.jsonl`) are replaced here first, whatever that computer can do.
A computer out of reach or on another contract major is asked again on a later sweep: its own record, and this Mac's copy of it, keep the words until then, since this Mac's copy follows that record by where each file ends and can only take it whole once that computer has replaced them; the answers kept for its callbacks go at once.
A computer no longer on the list has nothing more to copy, so this Mac's copy is replaced here, as a task of its own is.

It does not reach what an agent wrote in its own words, such as a report, a card, a note or a file it made; those stay until the task is deleted.
Nor does it reach copies outside the saved conversations: what the AI provider received, a backup, or an export.

Where the words went is a ledger, `userData/integrations/outside-reads.json` (`OutsideReads`, 0600): for each conversation, the hours in which it received fenced words, and the time of the last delete.
`IntegrationsService` writes an hour there whenever it fences an answer or a rule's event summary for a reader.
A sweep on the shared ticker, once a minute, reads only the conversations holding an hour that is now due, and only the files written since then, so it never walks every saved session.
A conversation in a turn is never rewritten under its writer.
The pass lets go of it between turns, so its next turn opens it from its files, and one that is working is noted to be read whole on a later sweep.
A computer that runs work reads every file of a conversation at each visit, since its clock is its own, and a task that no longer exists is dropped from the ledger.
`src/core/storage/outsideDataScrub.test.ts` holds the replacement over lines as Pi and the Claude client save them, `src/core/integrations/savedOutsideData.test.ts` holds the pass over a scratch userData with the Google stand-in, and `src/core/placed/placedOutside.test.ts` holds it over a crewmate on a computer that runs work, across the real connection.

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- Scale, polish and retention (task-system P5, the final phase; `docs/task-retention.md`, architecture §19): the board push switches to `inf:tasks:delta` after the first push, at any board size - the delta is a DIFF of the snapshot just rebuilt against the one last pushed (`diffTaskBoards`), so `applyTaskBoardDelta(prev, delta)` equals the fresh read by construction and a derived-flag change travels like a written one; the read executor folds it (`deltaFromPush`) and re-reads on a gap; the first push, and the first after rows vanish, is a snapshot.
  `PROTOCOL_VERSION` 1.3.0; `tasks.onBoardDelta` is a sub-key, no new top-level `window.infinitary` key, no new tool.
  Ordinary timeline events fold past `TIMELINE_CAP` (500) toward `TIMELINE_KEEP` (400) into one `compacted` head that absorbs an earlier fold's counts (counts only, never content; inside the write that crossed the target); R2 provenance events are exempt, so evidence-heavy timelines may exceed the target.
  `task_changed` carries `kind`, `closedReason` and `from` (the status the emitter last saw): the character celebrates a landed/merged transition and is confused by a failed one, keyed on `from !== status` so a later write on a closed row never re-fires (`store.ts`; `task_landed` still flows for the feed and Observe).
  The JSONL export (`pnpm export:tasks`, `src/core/tasks/taskExport.ts`) is the five record tables verbatim, keys in schema order, event ids omitted; `TaskService.archive.importRecords` reloads it through the one writer and refuses before writing on any collision - round-trip tested.
  `pnpm measure:sessions` (`scripts/measure-session-footprint.ts`) sizes every session file by byte class, read-only; sessions are durable (D2) and NOTHING prunes them - the scrubbing pass is a proposal in `docs/task-retention.md` awaiting a captain call.
  Observe lists every closed task's kept session at one parse per `(path, mtime, size)`.

## Saved change stories

Prepared change-story assets stay beside retained card media, outside its scratch folder and working copy, while their revision is the newest or the last published one (the unresolved opening occupies the latter slot until its outcome is known).
TaskService keeps only those two immutable revisions (one when they coincide), reusable upload receipts and the last complete publication in the task's delivery record (`docs/forge.md`, "Saved change stories").
Merge cards get independent copies under fresh names in `cards/`, with both their body URLs and picture/recording metadata pointing to those copies.
Discarding older revisions removes their unreferenced story copies, never shown-card copies, source files or hosted attachments.
Refused preparations discard their unretained staging copies, including early validation and busy-operation refusals, without removing files the active operation still needs.
Closing a task, retiring its working copy, and purging local records never delete hosted attachments.
