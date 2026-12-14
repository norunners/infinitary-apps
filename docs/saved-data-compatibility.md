# Saved-data compatibility

Release and alpha installations share `<appData>/infinitary`, and so does `pnpm dev` ("A run from source" below).
The local dev bundle and isolated runs from source remain on `infinitary-dev`; nothing migrates between those roots.
Each moves the Firstmate 3000 folder of its flavor, `firstmate-3000` or `firstmate-3000-dev`, into itself once ("The one-time move").
An older app may open saved work only when it supports the persisted formats.
Release names alone are not compatibility evidence.

## Contribution routes

`repos.contribution_json` stores the verified upstream and owned fork identities, the selected destination, and whether a fork-creation request was attempted.
Existing projects have no route until discovery succeeds; adding the column changes no existing remote or destination on its own.
An imported owned fork keeps a null destination until the person's choice, and an uncertain create request is reconciled by reading rather than sent again.
A task captures its selected route and the host's contribution state on its delivery record.
Saved story destinations may additionally carry `media: card-only`, retaining the pictures on the card while publishing the contribution as text.
The migration history guard refuses a build that predates the new column before it can write these records.

## Before services start

`createServices` first calls `assertSavedDataCompatible` in `src/core/storage/db.ts`, before overflow initialization, shell probes, account vault warming, database writes, launch/crash counters, agents or derived views.
`openDatabase` also guards its own writable boundary, protecting other callers.
`createServices` opens through `openCheckedDatabase`, which skips that second guard: nothing writes the folder between its first check and the open, so a start reads the history once.

The guard checks `saved-data-format.json` and the database migration history.
Every recorded migration must be an integer in this build's embedded migration list.
Unknown migrations, unreadable history, and databases with tables but no recognized history are refused.
Fresh state and known older/current history remain supported; forward migrations still run normally after the guard.

SQLite can create WAL/SHM sidecars even on a read-only connection.
To avoid changing the protected database or its sidecars, the guard copies the existing database and any WAL into a private temporary directory, reads the history through a read-only connection there, and removes that directory in `finally`.
The copy is a clone where the disk can make one (`privateCopy` in `src/core/storage/privateCopy.ts`): APFS through the system's `cp -c`, since Node's own clone flag does not clone on macOS, and btrfs or XFS through that flag on Linux.
A clone shares the file's blocks until either side changes, so a database of a gigabyte copies in milliseconds instead of about half a second; any other disk, or a pair of volumes a clone cannot span, gets a full copy.
It does not register view functions, configure WAL, migrate, or rebuild views.
This assumes startup owns the single-instance lock and no other process writes the app's state.
The snapshot includes committed WAL state after an unclean shutdown; checking only the main database file would miss it.

## A run from source

`pnpm dev` opens the person's own folder, `<appData>/infinitary`, as the installed app does (`runFlavor`, `src/main/userDataDir.ts`).
A newer source may migrate the record past what the installed app opens, and the guard above then refuses that app.
So before a run from source first opens the record, and again before any run whose build would change how the record is saved, it keeps a copy to go back to in `before-source-run/` inside the folder (`keepRecordBeforeSourceRun`, `src/core/storage/sourceRunCopy.ts`): the database and its write-ahead log, the knowledge collection's, and the format marker, made while the run holds the single-instance lock and before services start.
A build changes how the record is saved when it has a database migration the record or the knowledge collection has not had, or the record has no format marker yet (`formatChangeDue`); a database it cannot read is not one, since the guard refuses it and nothing migrates it, so it never replaces a good copy; a newer copy replaces the older one, so the copy is the record as it stood just before the newest such change.
A folder with no record yet keeps no copy.
The copy is made beside its place and moved there whole, so a start that ends partway keeps the older copy and the next start copies again; while a build changes nothing in how the record is saved, no later run from source copies again.
The run says in its terminal where the copy is and that going back means quitting Infinitary and copying those files back into the folder.
A run that cannot keep the copy quits without opening the record.
A window beside a command's run opens no record of its own and keeps no copy.

One app writes the folder: the installed app and `pnpm dev` share Chromium's single-instance lock inside it, so the second to start ends, and `pnpm dev` says in its terminal that the folder is already open; beside the installed app's command run, `pnpm dev`'s window joins it as a view.
A run from source reports the package.json version, which names no release, so it records no launch in the release tracking (`docs/release-notes.md`) and its devices compare other computers by contract alone (`HostAppInfo.sourceOnOwnData`).

## Non-database formats

The closed marker schema is `{ "schemaVersion": 1, "revision": 1 }`.
Missing means supported legacy state.
Invalid, unreadable, extra-key or unknown revision metadata refuses startup rather than guessing.
After a successful first database initialization, the app records the current boundary atomically.
The marker is never rewritten on a refusal.

**Before writing any future incompatible non-database format**, increase `PERSISTED_FORMAT_REVISION` in `savedDataCompatibility.ts`, define exactly which older revisions are supported/migrated, and extend compatibility tests.
Compatible additions do not require an increase.
Database format changes continue to require an embedded migration.
Do not use app-version comparisons to substitute for either boundary.
The window host keeps `saved-card-files/<card-id-hash>.json` under its profile, one private record per card with saved file IDs, destinations and the latest Save all folder.
A missing record means nothing has been saved on that computer; the record is not copied to a paired device.
The installer-owned channel marker is a different file and contract (`update-channel.json`, `docs/alpha.md` "Update channels").

## Folders that moved or are moving

`dataFolderRefusal` in `src/core/storage/dataFolderRefusal.ts` runs in the Electron host before the shell starts, and refuses the folder with its own standalone window (`showDataRefusal`, `src/main/savedDataRefusal.ts`).
A folder that carries `retired-profile.json` moved to Infinitary and is refused for good; the marker's presence is the whole rule, and nothing reads its contents.
A folder whose move lock is held is refused until the move finishes.
The move lock is `<folder>.move-lock`, a sibling of the data folder in the application-data directory (`src/core/storage/moveLock.ts`), so a move can rename the folder it guards.
A lock that names a process which no longer exists is stale and does not block.
So is a lock written before this computer last started: its process ended with that start, whoever has its number now (`predatesBoot`, `src/core/helper/lock.ts`, the same rule `running.lock` follows).
Any other lock that cannot be read holds.
The one-time move below writes both the marker and the lock.

## The reset mark

Reset Infinitary (`docs/reset.md`) writes `<folder>.reset` beside the data folder, never in it, with its lock `<folder>.reset-lock` beside it.
The mark is `{ "schemaVersion": 1, "stage", "askedAt", "outside", "asideTries"? }` (`resetMarkSchema`, `src/core/reset/mark.ts`) and names no path or command: the start that finishes it works out every place again.
A mark that cannot be parsed is a reset asked from its first step with every outside kind, since only a reset writes that name; one that cannot be opened at all is left for a later start.
A build without the reset ignores the mark and opens the folder.

A reset that could not reach a paired computer also writes `<folder>.reset-removals.json` beside the folder (`docs/reset.md`, "Computers out of reach"), readable by this account alone: `{ "version": 1, "resets" }`, each reset `{ "at", "home", "computers" }` with the old first mate's key and certificate (`resetRemovalsFileSchema`, `src/core/reset/removals.ts`).
A record that cannot be parsed is deleted, keys and all, and its computers wait for nothing; a build without it never reads the file, and a later build that has it answers for what is left of its 30 days.

A window start also counts itself in `<folder>.start-attempts` beside the folder, a decimal count of earlier starts that never got as far as starting (`docs/reset.md`, "Infinitary could not start"); a file that cannot be read counts as none, and a build without the count ignores it.

## The one-time move

An app whose spelling has older spellings before it moves an older spelling's folder of its own flavor into its own once, before anything opens either (`src/core/folderMove/move.ts`; the Infinitary rename, FI3-1780 step 3).
Infinitary's folders are `infinitary` and `infinitary-dev` (`USER_DATA_FOLDERS` in `src/shared/userDataFolders.ts`); release and development move apart, each into its own.
This build is Infinitary (`OWN_IDENTITY` in `src/shared/codeNames.ts`, the rename's step 10), so the move is on: it wakes when this build finds Firstmate 3000's folder of its flavor holding saved work.
Firstmate 3000's own folders have no older spelling, so a Firstmate 3000 build's move never wakes.
It moves any older folder this build can read, so nobody has to pass through a particular Firstmate 3000 version first.

`dueMove` (`src/core/folderMove/due.ts`, which loads nothing of the move itself) decides before Electron reads userData, with cheap reads only: a move is due when the app's folder carries an unfinished move, a checked staged copy waits beside it, or an older folder holds saved work and is not retired.
An isolated (`INFINITARY_USER_DATA_DIR`) or switched folder never moves.
While a move is due, Chromium runs on a throwaway profile, `<folder>.hand-over`, so the app's folder is not opened by this process at all; the next ordinary launch removes that profile.

The move runs in this order, and writes its record, `folder-move.json`, before each step that depends on it:

1. It checks, changing nothing: the older app is not open (Chromium's `SingletonLock` in the older folder names no live process on this computer, or was written before this computer last started, `predatesBoot`), its background work does not hold `work/running.lock`, and `assertSavedDataCompatible` reads the older folder.
   When the app's own folder holds saved work too, it asks which work to open instead (below).
2. It takes the move locks beside both folders, so the older app and a second launch both wait.
3. It counts the older folder and checks the disk has room: the bytes it copies, plus a margin of a twentieth (at least 256 MB), or the margin alone on a disk that clones, such as APFS, where the copy clones its files.
   The disk itself says whether it clones (its volume capabilities, `copyClones` in `src/core/folderMove/copy.ts`); its kind's number is no answer, because a Mac numbers each kind of disk as it registers at startup.
4. It copies the older folder into `<folder>.moving-<process>`, a private folder beside the app's own, keeping permissions, times and links as links; a Mac clones each file with `cp -c`, elsewhere Node's copy asks for a reflink.
   It copies four entries at once: each top-level entry, each entry of `worktrees/`, `crewmates/`, `fleet/` and `work/`, and each spare working copy of the warm pool, `worktree-pool/<project>/<slot>` (`copyUnits`, `src/core/folderMove/copy.ts`).
   The Mac's copier runs with `-v`, naming each entry it copies, so the window counts the copy as it goes.
   Each attempt builds in a folder of its own, because a Mac's copier outlives an app that was stopped hard and keeps writing where it was told.
   Chromium's locks and caches, `worktree-trash` and `task-channel` stay behind (`LEFT_BEHIND`, `src/core/folderMove/tree.ts`), and so do sockets and pipes.
   So do the profile a refused launch's word uses and its record (`isWordState`, `src/shared/wordProfiles.ts`, `docs/run.md`), which belong to the folder they are in.
   In `work/`, what a live run, its service manager or a controller may still write while the copy is made stays behind too: Electron's own `chromium/`, `service.log`, `work.log`, the route and its lock, `running.lock`, the display's key, `worktree-trash` and `task-channel` (`WORK_LEFT_BEHIND`); the next run makes each again.
5. It checks the copy file by file: the same names, kinds, sizes, permissions and link targets.
   A file the disk cloned shares its source's bytes, so the same modification time, to the nanosecond, proves it unchanged since the clone.
   A file written byte by byte - Node's copy, a Mac whose copy cannot clone, or one whose copier refused - is checked by its SHA-256.
6. It rewrites the app's own paths in the copy, only where a whole value is a path into the older folder, by either name of it (as the app named it, and as the disk resolves it): the projects' and tasks' folders, a Pi crewmate's session file and the settings' JSON in the database, `work/installed.json` and `work/left.json`, links whose target is absolute, and git's links between working copies and repositories in the folder.
   A task held on another computer keeps its conversation file, which names that computer's file.
   Its project folder and working copy name this Mac's, and the move rewrites them with every other task's.
   A home that already moved, and so still names the older folder on those rows, is repaired the next time it opens, from the move's record.
   That computer's own move leaves its conversation naming the older folder until the next turn there ends, and the computer names its new folder in its place each time the home opens the conversation there (`docs/helper.md`, "Holding a conversation").
   Before its Pi conversation resumes there, the computer brings into its copy any turns an earlier version wrote to the older folder's copy after the move (`docs/helper.md`, "Holding a conversation").
   Prose keeps the paths it was written with, and Claude's transcript copies stay byte for byte.
   Opening the copied database replays its committed write-ahead log, so work the older app had not folded in comes over; the move then folds it in and checks every table keeps its rows and SQLite's own check passes.
7. It writes the record `verified`, writes `retired-profile.json` into the older folder, and renames the staged copy into place in one rename.
   A folder already there with no saved work - an installer's channel marker, a word's profile and its record, and nothing else - hands them over first as they are, so the newer install's marker and the word's profile are kept, never removed.
8. After that commit it changes git's links in repositories kept outside both folders, keeping each file's earlier text in the record, copies Claude's session folders under the new working folders' names, in the Terminal's `~/.claude/projects/<encoded folder>` and in each Claude account's own `~/.claude-infinitary-<id>/projects/<encoded folder>`, beside the old ones, never changing them, and writes the record `done`.
   The working folders are read from the new folder, two levels down from it and from its `work/`: the home's `worktrees/<task>`, and the `work/worktrees/<task>` a computer that runs work keeps (`src/core/folderMove/claudeSessions.ts`).

The older folder stays as it was, with only the marker added: it is the recovery copy, and nothing deletes it.
A move stopped before its copy was checked - a restart included - leaves nothing changed, and the next launch takes that staged copy away and starts again; one stopped after resumes from the last state its record names, and never copies again.
A full disk, the older app's window still open, an older copy that will not stop (below), another launch already moving, or saved work newer than this build reads stops the move with nothing changed.

When both folders hold saved work, the hand-over asks which to open and never merges them.
Bringing the older work moves the app's own folder aside first, to `<folder>-set-aside-<time>` beside it, and names that folder in the record.
It never sets aside a folder Infinitary runs from: when this app's own program is inside it - the copy a computer that runs work keeps in `work/app` - or the background work holds its `work` folder, Bring stops with nothing changed, since a running app whose folder moves loses its helper programs and freezes (INF-5226).
A launch stopped hard before its copy was checked leaves that folder named nowhere, so the next launch puts the newest set-aside folder back in place before it asks again, when no move holds the lock, no checked copy waits and the app's own folder holds no saved work; an installer's channel marker or a word's profile written there since is kept, as when a checked copy goes in.
Keeping the app's own work records `kept-own` in its folder, so the question is not asked again, and leaves the older folder as it is.

The hand-over window (`src/main/handOver.ts`, its page in `src/main/handOverPage.ts`) is a standalone page like the refusal windows: no preload and no script of its own, its buttons a form whose navigation the window reads and stops.
It shows the move as it goes: the four steps - counting, copying, checking the copy, finishing - with the current one lit, the unit being copied by its kind and its place among its kind, with the task's short name (`the working copy of task 1a5a170a, 3 of 7`), the files and folders done of the total, the time so far and an estimate for the step at its pace so far, and why it takes this long.
While it counts, copies and checks, Quit, continue later stops the move, which leaves nothing changed as above, and quits; closing the window does the same.
It also shows the question, or why the move stopped with Try again; once the work is in it says so, turns on start at login where the older app had it, and starts the app again on its own folder.
A run from source opens `infinitary` and first moves `firstmate-3000` into it, so the move is rehearsed on a throwaway home whose `CFFIXED_USER_HOME` and `HOME` are scratch folders; the work mode makes its own move the same way.
It may stand in Firstmate 3000's folders instead with `INFINITARY_FOLDER_SPELLING=fm` (`folderSpellingFor`, `src/main/userDataDir.ts`), which opens `firstmate-3000` and moves nothing, to make an older profile to move.
A packaged app ignores it, and a development run's hand-over leaves the computer's login items alone.

A computer that only runs work opens no window, so its work run makes the same move of the whole folder before it starts, and hands its background to the new app's label in the new folder (`docs/helper.md`, "Under the other name").
A window's saved work in that folder moves with it, as the window's own move would take the work; while the older app's window has the folder open, the work runs from the older folder and tries again at its next start.

### An older copy still running

An older copy may still hold the older folder with no window: its background work, by `work/running.lock`, or a run a command started, such as one left in a terminal, by Chromium's `SingletonLock` (INF-5468's plan, piece 3).
The window's hand-over and a run's (`docs/run.md`, "Before it starts") take over from either before the move instead of refusing, and the work run from background work only, since nobody watches it stop a first mate the person runs (`src/core/folderMove/takeOver.ts`):

1. It reads the process the lock names and confirms by its program that it is Infinitary or Firstmate 3000, on a Mac from `ps` and on Linux from `/proc/<pid>/cmdline`; `work run` among its arguments is background work, `run` a command's run, and neither a window.
2. For background work it lets go of the agent the older folder's `installed.json` records, as an update's pause does (`pauseInBackground`), so the service manager does not start that run again while the move runs, unless this process is that agent's own run (`runsUnderAgent`).
   A run's own start entry, the run agent the window or `start-at-boot` sets up, stays: it starts the run again only after a failure, never after a clean stop (`docs/run.md`).
3. It sends the ordinary stop, which saves and exits, and waits up to fifteen seconds for the lock to be let go (`STOPPED_RUN_WAIT_MS`), then makes the move.

Once the holder is known to be one of ours with no window, the window, or the run's terminal, says "Stopping Firstmate 3000's background work" meanwhile.
A copy that has not let go by then is not ended by Infinitary without the person, though the service manager ends background work that ignores its stop after its own wait: the window says it has not stopped and offers Stop it now beside Quit, a run asks for yes typed at its terminal and with no terminal ends, and the work run ends for its background to start it again.
Stop it now first lets go of a run's start entry (`olderRunAgent`), from whichever file launchd loaded it - the login one, or the older data folder's while Start at login is off - which would count the forced end as a failure and start the run again, then ends the run at once.
Whenever the hand-over ends without moving before anything was committed - Quit, a closed window, a run's stop or any answer but yes, a later refusal or the question about both folders - the agents the take-over let go start again (`resumeInBackground`), so the older copy runs as it did.
The work run starts them again only when it ends without the work, to be started again itself; when it carries the work on from the older folder instead, the older agent stays let go, so the two do not take turns at the folder.
Once the move committed, the older folder is a frozen recovery copy, and nothing starts on it again.
Once the work is in, the hand-over hands the background to Infinitary's label, set up anew from the moved folder, and the older agent and its file go, as the work run's move does (`handBackgroundOver`, `docs/helper.md`, "Under the other name"), so the older agent does not start its program again at the next login.
An older copy with its window open keeps the person's own Quit and the refusal's words, and a process that is not ours, or whose program cannot be read (Windows), is never stopped, so the refusal stands.
Once taken over, a copy that holds the folder again shows the refusal, and Try again takes over once more.

The system keeps start at login per app, so the new app cannot read the older one's.
Firstmate 3000 records it in `start-at-login.json` each time it opens and each time the person changes it (`src/core/storage/startAtLoginRecord.ts`), and the move hands that record to the new app; on Linux the older app's autostart entry goes, since it would start the same program again.

## Visible refusal

`UnsupportedSavedDataError` carries the typed `unsupported-saved-data` code.
The Electron host catches only this refusal and displays a standalone offline window explaining that a newer version opened the saved work, and recommending a compatible alpha or compatible stable.
It has no preload, IPC bridge, agents, account services or normal application shell.
Closing it does not restore, delete or migrate anything.
Other startup failures retain their existing handling.

The guard does not prevent Electron from maintaining its own browser cache or single-instance files.
It prevents application-owned protected work, sign-ins, launch counters and database/derived-view changes on refusal.

## The knowledge collection

Knowledge (`docs/knowledge.md`) runs in every build and owns `knowledge/knowledge.db` with its own schema history.
Its first read inspects a private snapshot; a newer or unreadable collection stays unchanged, and no new agent work runs without its standing directions.
Knowledge schema 4 adds current directions and their future edit history, not a notes archive.
Knowledge schema 5 adds `direction_heard`, one mark for each direction revision saved since: where the captain's words for it were heard, or null when they were not.
A revision with no mark was saved before marks were kept, and reads as not heard until the captain confirms it once (`docs/knowledge.md`, "Heard from the captain").
An earlier build refuses a schema 5 collection as it refuses any newer one, so its new agent work pauses until a build that knows the schema opens it.
Knowledge schema 6 adds `direction_until`, the task whose finish retires a direction, kept per revision; a revision with no row names none, and an earlier build refuses a schema 6 collection the same way.
Main database schema 81 refuses earlier notes-writing builds.
Before agents start, the service carries active preferences with their identifiers, wording, scope, origin and dates, then removes the old tables.
A quit after the destination commit but before source removal retries only identical rows; a conflict stops startup.
A direction for everywhere keeps the scope `everywhere` in the same `scope` column, with no schema change.
An earlier build lists none of them in Knowledge and gives none to a crewmate, since it knows no such scope, while its first mate still reads them with the rest; it keeps every one unchanged, and a later build reads them again as they were.
All builds purge Knowledge after writers stop; no retired notes source can restore its contents.

## Activation boundary

Saved work is protected from stable 0.1.25 onward (`docs/alpha.md`, "Activating the channels").

## Verification

- `savedDataCompatibility.test.ts`: fresh/current/older migration history, future history, invalid and incompatible format markers, refusal preserving all seeded files, and WAL-only future migrations.
- `core.boot.test.ts`: the real startup entry refuses before account/service state is initialized.
- `saved-data-refusal.spec.ts`: isolated Electron journeys for future database and incompatible non-database format; each sees the explanation with no normal bridge and verifies protected files unchanged after quit.
  Screenshots go to the run's own results folder.
- `older-profile.spec.ts`: a profile an older release saved opens in this build and works ("Profiles saved by an older release", below).
- `src/core/folderMove/takeOver.integration.test.ts`: real processes holding a scratch older folder - background work whose recorded agent is let go first, a command's run, a window left alone, a process that is not ours, the agent this process runs under never let go, a copy that ignores the stop running on until Stop it now, and the work run bringing the work over instead of ending.
- `src/core/folderMove/move.test.ts`: the one-time move on real git and SQLite - a whole move whose newest rows are only in the write-ahead log, with Claude's sessions of the home's and the work's working copies, both names of a folder, both folders holding work, an interrupted copy, a copy that does not match, a stop before the copy is checked, resuming after the check and after the commit, a full disk, the older app open, another move, newer saved work, and Bring refused while Infinitary runs from inside its own folder or its background work runs there.

## Profiles saved by an older release

A change can keep what an older release saved readable while reading it differently, with no format revision: a new custom check profile makes every saved check an older release's (`docs/custom-api.md`, "Protocol and storage profile").
`tests/e2e/olderProfile.ts` keeps how earlier releases saved each such thing, and its `asSavedByOlderRelease` rewrites a profile set up on this build into that form while the app is stopped.
`older-profile.spec.ts` then opens the profile again, the upgrade a person makes, and checks the result they need.
The change evidence and permissions journey lives in `older-profile-delivery.spec.ts`, which shares the task and first mate readers in `tests/e2e/scenarios/olderProfileReads.ts`.
For a profile whose only connection is a custom API, the first-launch gate names that connection right after the upgrade and asks for its one fresh check, never for a subscription.
That check, from the gate, brings back Firstmate's answers, the offered models and the crew slots chosen before the upgrade, without a restart.
A task's history an older release saved - its latest result also copied onto the task's delivery facts, and card choice events that name no card evidence (`docs/task-record.md`, "The unified timeline") - reads the same after the upgrade and a restart, in the record and through the first mate's by-key `tasks` read, and a report written later takes over the result while the older copy stays saved.
Tasks an older release related by name in their work shape - a basis, the task a retry branches from and the attempt it retries - beside a parent and a dependency, read the same after the upgrade moves the names into relationship rows and after a restart, in the window and through the first mate's by-key `tasks` reads; a task waiting on open work stays unstarted, and a basis named after the upgrade reads back verified.
A change that makes something an earlier release saved read differently adds the earlier form to `olderProfile.ts`, and a journey to `older-profile.spec.ts` when the change reaches a part of the app no journey there opens.

## Custom HTTP approval compatibility

Custom connections retain the persisted `unencryptedLocalApproved` boolean and `local-no-key` credential discriminator.
These legacy names now cover approved HTTP in every network mode, and explicit no-key in local or organization mode.
No serialized shape changes: old local approvals retain their meaning; new public/private HTTP addresses and private no-key connections are rejected by older policy rather than reinterpreted as encrypted or authorized differently.
The format revision therefore stays at 1.
Fresh preparation still requires HTTP approval for the exact reviewed destination in every mode.

Extra request headers (FI3-974) add an optional `headers` list to `custom-auth.json`; a connection saved before reads it as empty and keeps its proofs.
An older app drops the list when it reads the file, and its proofs no longer match the connection's models, so it sends nothing until the person checks again.
A public connection whose headers stand in for its key is refused by older policy.
The format revision stays at 1.

## Custom model request fields

A custom connection's model may carry an optional `requestFields` object (`maxTokensField`, `samplingParams`, `samplingParamsByThinkingLevel`) in `custom-auth.json` and in a connection file's definition.
A model saved before has none, reads as having none and keeps its proofs: the check fingerprint adds the field only when it is present.
An older app drops the object when it reads the file, so the model's fingerprint no longer matches and it sends nothing until the person checks it again.
The format revision stays at 1.

## Integration name repairs

An automatic GitHub name repair saves the distinct name in the existing `integrations/settings.json` shape, preserving paused state and disabled actions.
Its explanation lives separately in `integrations/name-repairs.json`, matched to the resulting name.
Older builds ignore the new file and keep reading every setting; a later name change by an older build makes the explanation inapplicable.
No persisted format revision changes.

## A sign-in through GitHub CLI

A GitHub host's `forges/<host>/sign-in.json` may name the way `cli` and GitHub CLI's `program` and hold no `token` (`docs/forge.md`, "GitHub CLI's sign-in").
Files written before it read the same.
An older build reads such a file as unreadable, because it has no token: the row reads "signed in · checking", git gets no answer and fails at once, and the sign-in card asks for GitHub; nothing is rewritten or deleted, so the sign-in works again in a build that knows the way.
The format revision therefore stays at 1.

## MCP server keys in Secrets

Where Secrets is offered, an MCP server's line in `integrations/mcp.json` names each key as `NAME={secret:REF}` instead of its value, and at launch a line saved before moves its values into Secrets once (`docs/integrations.md`, "MCP servers").
`PATH` stays on the line as written, so a moved line reads the same in an older build for it.
Such a key's vault record, and its entry in a recovery archive, carries `forProgram: true` (`docs/secrets.md`, "Programs that keep running").
Lines and records written before read the same, and the lines move.
An older build reads a moved line as written and passes the reference itself to the program as the variable's value, so the server refuses its key; nothing is rewritten, and the server works again in a build that knows references.
A build that cannot read `mcp.json` whole, because it is damaged or a newer build saved what that build does not know, forgets no server key for seeming unnamed, so going back to such a build loses no key.
An older build still opens such a vault record, since its check covers the stored fields, and lists it as a kept sign-in.
An older build refuses a recovery archive holding a server key, because its archive schema is strict; the archive and its key stay as they are, and a build that knows the field restores them.
Each start of such a server is journaled with `given` on its request line and no approval line, and its history item carries `given: true` with no `approval`; an older build ignores the field and shows the use with no approval words, and its recovery archive takes that history as it is.
The format revision therefore stays at 1.

## A Google sign-in with the person's own client

The person's own Google client is a file of its own, `integrations/google-client.json`, so a build that knows no own client never reads it (`docs/integrations.md`, "Google").
A sign-in made with an own client carries two optional fields in `integrations/google.json`: `client`, the own client it was made with, and `endsAt`, when Google said its lasting key ends.
A sign-in made with the run's own client carries neither, as before, so an older build reads and renews it unchanged.
An older build reads a sign-in holding either field as unreadable, because its schema is strict, and shows Google as not signed in; nothing is rewritten, and a build that knows the fields reads it again.
Such a sign-in could not renew in an older build anyway, since only this build adds the client's secret.
No database migration or saved-data format revision is needed.

## The reporting connection

The reporting connection saves `<userData>/usage-connection.json` (`docs/usage-report.md`, "The person's reporting connection"): the address, its network class, the format, `protocol: "grpc"` only over gRPC, each header's name and Secrets reference, never a value, and `words: true` only while prompts and replies are on.
An older build never reads the file, so it sends nothing there and Settings shows no connection; going back to a newer build sends again.
Each header's vault record, and its entry in a recovery archive, carries `consumer: "usage-report"` (`docs/secrets.md`, "App sign-ins").
An older build still opens such a record, since its check covers the stored fields, and lists it as a kept sign-in; its strict recovery-archive schema refuses an archive holding one, as it does one holding `forProgram`.
A damaged file reads as no connection and forgets no header, since a file that cannot be read names nothing for certain; a field a newer build adds is ignored.
A file saved before `words` existed reads as off, and a build without it ignores the field and sends no words; its next save drops the field, so going back to a newer build reads the switch as off.
A file saved before `protocol` existed reads as OTLP/HTTP, and only a connection over gRPC writes `protocol: "grpc"`.
A build without it ignores the field and posts OTLP/HTTP to the gRPC collector's origin, which turns it away, so its Settings → Usage warns that the crew's usage is not reaching that host; its next save drops the field, so going back to a newer build reads the connection as OTLP/HTTP until the person chooses OTLP/gRPC again.
The format revision therefore stays at 1.

## Web search services you add

The Web search list keeps the plan rows' and Exa Free's switches under the settings key `web-search`, and each service added with the person's key under `web-search-services`: its name, its switch when off, whether its key was refused, and its key's Secrets reference, never the key (`docs/web-search.md`, "Services you add").
A build without added services rewrites `web-search` whole and never reads `web-search-services`, so its switches leave the services as they are, and going back to a newer build shows them again.
Each entry is read on its own: a service a newer build added, or an entry it wrote in another shape, is kept as written, left out of the list and of searches, and while any entry cannot be read no key is forgotten.
A damaged `web-search-services` value reads as no service added, forgets no key and is never written over, so adding a service fails while it cannot be read.
Each key's vault record carries `consumer: "web-search"` (`docs/secrets.md`, "App sign-ins"), which an older build's check refuses, so that build leaves the record out of Secrets, never forgets it, and makes no recovery archive while one exists.
A recovery archive this build makes while such a key exists, the sealed copy for a computer that keeps one included, carries `consumer: "web-search"` too, and a build that knows only `usage-report` refuses that archive under its strict schema.

## The Image generation switch

The Image generation list keeps its switches under the settings key `image-generation`, as an object with one boolean per row, today `codex` and `grok`, saved only once the person turns a row on or off (`docs/image-generation.md`).
An absent or unreadable value reads as every row on, and a save keeps any row a newer build wrote beside it.
A build without the list never reads the key and leaves it as it is.

## An ask's how-to in waiting asks

A waiting ask in `<userData>/secret-asks.json` may carry `how`, the how-to its card draws, already checked and drawn again (`docs/secrets.md`, "How to get it").
Files written before read the same: an ask without it draws no "How to get it" part.
An older build reads a file holding `how` as unreadable, because its schema is strict, so no ask waits there and no card comes back after the restart, and its next ask rewrites the file without them; such an asker hears nothing more of that ask.
The format revision therefore stays at 1.

## Card pictures with a demo recording

A card picture may carry an optional `demo` (docs/card-authoring.md, "Demo recordings"): the recording its poster stands for - its id, kind, size, length, byte size and SHA-256.
It is saved wherever pictures are, as JSON inside `cards.pictures_json` and a card's `offer` observations, so no migration adds it, and the recording itself is a file beside the pictures in the task's `cards/` folder.
Cards saved before it read the same.
An older build reads a picture list with `demo` as unreadable, because its schema is strict: it shows neither that card on the stack nor as a past card, and nothing is rewritten or deleted, so the card is there again in a build that knows the field.
The same holds for a `demo` whose `kind` is `gif`, the single-play fallback, in a build that knew only `mp4`; its recording is a `.gif` file beside the pictures.
The format revision therefore stays at 1.

## Card answers with written words

A card answer may carry an optional `written` string (FI3-1002): the words written under a question's Something else row.
It is saved wherever answers are, as JSON inside `cards.answers_json`, the `card_resolved` event and a card's `action` and `message_ref` observations, so no migration adds it.
Answers saved before it read the same.
An older build reads an answer set that has `written` as no answers at all, because its schema is strict: a past card shows no picks and a reply its whole saved text, and nothing is rewritten or misread as an option.
The format revision therefore stays at 1.

## Files on a merge card

A saved change story may carry an optional `files` list (`docs/forge.md`, "Files on a merge card"): each file's id, name, size, SHA-256, kept copy, the computer holding it, its `project` path for a file in the change, and `from`, the version it was read or made from.
A card file may carry an optional `origin`, `change`, `made` or `earlier`, which the merge card's rows read.
The story is saved in the task's delivery JSON and the card's files in `cards.files_json`, so no migration adds them, and the copies are files in the task's `cards/` folder beside its pictures.
Stories and cards saved before it read the same.
An older build reads a card's files with `origin` as unreadable, because its schema is strict: the card shows without its file rows, and nothing is rewritten.
An older build refuses to show or republish a saved story with `files` for the same reason, so a change prepared with files waits for a build that knows the field, or for a new story revision without them.
The format revision therefore stays at 1.

## Files a panel kept

A panel's kept files live in `panel-files/` in the app's data folder, a folder per panel holding each copy as `<sha256>.file` and one `kept.json` index (`docs/personal-panels.md`, "Files a panel shows").
They are part of the record a home move carries and a computer that keeps a copy receives (`RECORD_ROOTS`, `docs/devices.md`), since the panel's store that names them travels too.
They are new files, so no migration adds them; an older build never reads them, and leaves them in place until the panel is removed by a build that knows them or the Settings purge removes the data folder.
An index that does not parse reads as empty, and the next keep rewrites it and lets go of every copy it does not name.
The format revision therefore stays at 1.

## What a card file is

A card file may carry an optional `kind`, what its own first bytes said when the host kept it: `pdf`, `video`, `picture`, `sound` or `other` (`src/shared/contract-changes/card-file-kind.md`).
It is saved in `cards.files_json` and in a saved story's `files`, so no migration adds it.
A file kept before it has no `kind`: its row offers View when its name says a kind the viewer shows, and the viewer reads the file's own first bytes before it draws anything, so a file whose bytes say otherwise opens nothing and keeps Save.
An older build reads a card file with `kind` as unreadable, because its schema is strict, so a home leaves `kind` out of every card file it sends a view or a computer whose hello or welcome does not list the change; an older build that opens the database itself shows such a card without its file rows, and nothing is rewritten.
The format revision therefore stays at 1.

## Sections on a story

A saved change story may carry optional `cardSections` (`docs/forge.md`, "A section"): each section filled once when the story was saved, with its card markup, its pull request Markdown, its data and any foot words by language.
The story is saved in the task's delivery JSON, so no migration adds it, and stories saved before it read the same.
A task's delivery may also carry `servedSectionAsks`, the card sections its crewmate's served guidance asks for, each as the ids any one of which answers it; a task without it is never refused for a missing section.
An older build refuses to show or republish a saved story with `cardSections`, because its schema is strict, so such a change waits for a build that knows the field, or for a new story revision without it.
The format revision therefore stays at 1.

## Decision cards on a repository and a task

A repository's Decision cards value is the nullable `repos.decision_cards` column (`docs/fleet.md`, "Decision cards"), added null on every existing row, which reads Ask me.
A task's own value is an optional `decisionCards` in its shape's live policies, so no migration adds it, and a task saved before it follows its repository.
A value a newer build saved that this build does not know reads Ask me (`decisionCardsOf`), so an older reader never chooses on a card the newer setting would leave alone.
An older build ignores the column and the field and asks the captain on every card.
The app's automatic choice saves its card's resolution as `host:<action>` and adds an optional `automatic` to its `action` observation; an older build reads that resolution as an agent's close, as it reads `script:<action>`, and that observation as unreadable, because its schema is strict, so the past card reads as ended with no choice there; nothing is rewritten.
The format revision therefore stays at 1.

## Text files a card's choice sent

What a card's field sent with a choice (`ChoiceCarriedRecord`) may carry an optional `sentFiles`: each file by name, size and whether it was pasted (docs/composer.md, "Files you sent").
It is saved wherever that record is, as JSON inside a card's `action` observation and its `card_resolved` event, so no migration adds it.
Choices saved before it read the same and draw no file row.
An older build reads a record holding `sentFiles` as unreadable, because its schema is strict, so it reads that choice as one that carried nothing; nothing is rewritten or deleted, and a build that knows the field reads it whole again.
The format revision therefore stays at 1.

## Attached files kept with a message or a card's choice

A message to the first mate that carried non-text or >5 MB files stores each kept copy's metadata (`{ kind: "file", name, path, bytes, sha256 }`) or, for a >25 MB file up to 1 GB that stays on its computer, its reference (`{ kind: "reference", name, path, bytes, sha256, computer, computerId }`) inside `captain_asks.images_json`, alongside its pictures and text-file entries, with kept copies in `<userData>/attachments/<messageId>/` and nothing copied for references (`docs/composer.md`, "Files").
What a card's field sent with a choice (`ChoiceCarriedRecord`) may also carry an optional `keptFiles` array of the same `kind: "file"` and `kind: "reference"` entries so a task started from that choice can hand copies over or brief the crewmate to copy references (`docs/task-capture.md`).
A task filed or started from a first-mate card choice or answer-closing choice also keeps that optional `keptFiles` array on its saved `"chose"` origin inside the task's `note` event (`data.origin.keptFiles`), so a start that waits in the queue or resumes after a relaunch still reads and hands over the copies or references.
All three live in existing JSON columns (`captain_asks.images_json`, card `action` observations, `card_resolved` events, and `task_events` `note` events), so no migration adds them, and rows saved before them read the same.
An older build skips `kind: "file"` and `kind: "reference"` entries in `captain_asks.images_json` (pictures and text files on the same row still read as before), ignores the extra `keptFiles` property on a saved `"chose"` origin (reading its card, choice and written words as before), and reads a `ChoiceCarriedRecord` holding `keptFiles` as unreadable because its schema is strict, so it reads that choice as having carried nothing; nothing is rewritten or deleted, and a build that knows the fields reads them whole again.
The format revision therefore stays at 1.

## A message's receipt for the files it sent

A message to the first mate that sent text files keeps a `receipt` in `captain_asks.delivery_facts`: the words the captain typed, shown with the files' names wherever the message's text is shown, in place of the preview the first mate read (docs/composer.md, "Files you sent").
The migration that adds `card_messages.files_json` also gives every older such message a receipt from the words it kept (`captain_text`, or its card line's), or an empty one when none were kept; it only adds the key and keeps every other fact.
A build from before that migration does not open the record at all: the migration history guard refuses it.
The key itself is older than the migration: a build that reads `receipt` without file rows shows it in place of the message's text, the words the captain typed without the files' names, and a message that sent only files as empty, never the preview.

## Brief receipts by reference

A `briefed` receipt stores each long report its brief copied as a short stand-in, such as `[report event 9540 of task 68d38170, kept on the record by reference]`, with the reference in the event's `data.reports` (FI3-390).
It is saved in the existing `task_events` columns, so no migration adds it.
Receipts saved before it carry no references and read the same.
An older build reads such a receipt's text as stored: the `tasks` query shows the stand-ins, each naming the report event a by-key read of that task lists, and nothing is rewritten or lost.
The format revision therefore stays at 1.

## Keys saved under the Tasks panel's old commands

The Tasks panel's commands were the catalog's `tasks.find`, `tasks.board`, `tasks.board-find`, `tasks.board-dropped` and `tasks.board-move`; since the panel is a folder they are `panel:now/find`, `panel:now/board` and the rest (`docs/keyboard.md`, "The Tasks panel's commands").
A key a person saved under an old id, in the `keyboard` settings row or a view's look, is read as the panel command's (`RETIRED_COMMANDS` in `src/shared/keymap.ts`), unless the panel command has a saved key of its own, which wins.
The row is never rewritten on read: the next change a person makes saves the map under the new ids, and the old ones go with it.
An older build reads keys saved under the new ids as keys of commands it does not know: listed, running nothing, kept until Reset all keys.
The format revision therefore stays at 1.

## Keys that work only when not typing

A saved keyboard binding may carry the optional `when: "not-typing"` field (`docs/keyboard.md`, "Keys used when not typing").
The field is saved in the existing `keyboard` settings row, or in the controlling computer's own look under `keyboard` (`src/main/view/viewLook.ts`); the saved map's version stays at 1.
A map without the field still passes the saved-field schema, with no condition added to its bindings.
An older build's strict binding schema rejects a map containing the field as a whole, not just the binding carrying it: every custom key falls back to the catalog's keys, and Keyboard settings says the saved keys could not be read and that changing a key saves over them.
Reading alone leaves the stored map unchanged, so returning to a build that understands the field can read it again.
Changing any key or resetting all keys in that older build replaces the stored map and loses all the previous custom keys, including those without the new field; returning to a newer build cannot restore the overwritten map.
Release and alpha share the same saved-data folder, so switching between them does not protect the map from this downgrade behavior.
No database schema or persisted-format revision changes; the compatibility limit is the keyboard settings reader, not a startup refusal.

A two-key binding may start with a plain key that carries `when: "not-typing"`, and its second key may be an arrow (`docs/keyboard.md`, "Two-key shortcuts"); the saved shape and version are unchanged.
A build that reads `when` but not these pairs leaves such a key out of its installed map, so the command runs from its other keys or by name.
That build also refuses any change while the saved map still holds such a key, naming it, until the person removes or resets that command's keys there; reading alone changes nothing, and a newer build reads the pair again.

## Keyboard presets

Since keyboard presets (`docs/keyboard.md`, "Presets") the saved map is `version: 2`: the chosen preset, its changed keys, and each other preset's changes under `kept`.
A `version: 1` map, in the `keyboard` settings row or a view's look, reads as Legacy with its changes, and is not rewritten on read; the next change a person makes saves it as `version: 2`.
A profile updated from a version before presets gets an empty `version: 1` row from the last migration in `src/core/storage/migrations.ts` when it has none, so it stays on Legacy; a new profile's fresh database skips it and starts on Vim, and a view's look saved before presets reads as Legacy too.
An older build reads a `version: 2` map as keys it could not read, as with the not-typing field above: the catalog's keys stand in, reading alone changes nothing, and a change or Reset all keys there saves over every preset's changes.

Since the tmux preset the `version: 2` map may name `tmux` as its preset and carry an optional `prefix` chord, tmux's prefix once a person changed it; the version stays at 2, and a map without them reads as before.
A build with presets but without tmux reads a map that holds either the same way as above: as keys it could not read, unchanged until a change there saves over it.

## Computer cleanup on a profile from before it started off

Computer cleanup starts off on a fresh install (`docs/runbooks.md`, "Built-ins"), so a profile that saved no switch for it reads it as off.
A profile updated from a version before that gets `computer-cleanup: true` added to its `runbooks` settings row by the `computerCleanupStaysOn` migration (`src/core/storage/computerCleanupMigration.ts`), or a row holding only that when it had none, so it stays on; a saved `true` or `false` and every other switch are kept, and a row that is not a JSON object is left as it is.
A new profile's fresh database skips it.
An older build reads the row as before, but refuses the profile on its migration history ("Before services start"); removing that entry, or the row it added, undoes it.

## A project's working branch

`repos.working_branch` stores the branch new work starts from, is brought up to date with, and is offered onto (`docs/forge.md`, "The working branch").
Null on every existing project, which keeps the host's default branch.
`RepoRegistry` is the only writer; no published view reads the column.
A working branch a repository's own settings file sets lays over the column and never writes it ("Settings from a repository's own files").
Dropping the column reverses it.
An older build refuses the profile on its migration history ("Before services start").

## A task's conversations

`task_execution.conversations_json` keeps a task's conversations once its approved builder rested: the builder's and the newest repair's resume token, level and version, which one worked last and what the next open is for (`ConversationLane`, `docs/forge.md` "A repair of an approved change").
Null on every existing task and on every task whose builder never rested, which opens as before.
`TaskExecutionStore` is its only writer, through `TaskTurns.setConversations`; no published view reads the column.
Dropping the column reverses it: a task then reopens the conversation its record names at its newest routing row's level.
An older build refuses the profile on its migration history ("Before services start").

## A request's cache lifetime and start

`usage_events.cache_lifetime`, `request_started_at` and `quiet_look` keep, per recorded request, the lifetime of the conversation's newest prompt cache write (`1h` or `5m`), when the home heard that request begin, and the lane row of the quiet look whose turn made it (`docs/report-sort.md`, "The quiet look").
Null on every existing row, which never sends a look.
`UsageStore.record` is their only writer; no published view reads them.
Dropping the three columns reverses it: no look goes until a new row names its lifetime and start.
An older build refuses the profile on its migration history ("Before services start").

## Grouping the crew animation by project

Grouping the crew animation by project (`docs/crew-orbits.md`, "Grouping by project") is the `crew-grouping` settings row, written only while it is on, so a profile with nothing chosen needs no migration and an older build ignores the row and groups by computer.
The appearance it hands a view carries `crewGrouping` only for a view whose hello lists the `crew-grouping` change (`unreadLook`), since an older view's strict look refuses a field it does not know.

## The card list view

The card list view (`docs/renderer.md`, "The list view") is the `card-view` settings row, written only while it is `list`, so a profile with nothing chosen needs no migration and an older build ignores the row and shows the stack.
The appearance it hands a view carries `cardView` only for a view whose hello lists the `card-view` change (`unreadLook`), since an older view's strict look refuses a field it does not know.

## Side-by-side views

Showing the views side by side on wide windows (`docs/renderer.md`, "Side-by-side views") is the `side-by-side-views` settings row, written only while it is off, so a profile with nothing chosen needs no migration and an older build ignores the row and shows one view.
The appearance it hands a view carries `sideBySideViews` only for a view whose hello lists the `side-by-side-views` change (`unreadLook`), since an older view's strict look refuses a field it does not know.

## Sizes below 100%

Size's 80% and 90% (`docs/renderer.md`, "Whole-window size") live in the `smaller-size` settings row, written only while the size is below 100%, while the `appearance` row keeps 100%.
An older build reads the `appearance` row strictly and knows no size below 100%, so meeting one there would reset its whole look; it reads 100% instead, and a profile with nothing below 100% needs no migration.
The row counts only while the `appearance` row still holds the 100% this build left there, so a size an older build chose since wins (`joinSize`, `src/shared/preferences.ts`).
A computer that controls another keeps its own look's size below 100% the same way, in `smaller-size.json` beside `appearance.json` (`docs/view.md`).
The appearance it hands a view says 100% in place of a size below 100% unless the view's hello lists the `smaller-sizes` change (`unreadLook`), since an older view's strict look refuses a size it does not know.

## Self-reported merge-card risk

Risk assessments keep only the crewmate's seven declared levels and reasons.
The assessment reader discards unknown historical fields, so saved cards with the former measurements retain their declaration and chart without showing measurements.
A previous build already supports declaration-only assessments, so no database migration or persisted-format revision is needed.

## Card revision links

Migration 72 adds nullable `card_messages.revision_json`, written only by CardStore for host revision rows.
It keeps typed source and predecessor offers, the frozen ordered destinations and whether the author closed out; legacy rows stay null.
Current-card destinations are a read-time projection, never a rewrite of the saved list.
An older build refuses the newer migration at the existing startup boundary.
Verified pictures additionally keep an optional SHA-256 in their saved metadata for content matching; older pictures without it retain their existing copy-name normalization.

## Retired keep-open card actions

Migration 73 drops each action whose saved `keepsOpen` is true from open cards, never only the flag, and resets their `streaming` status to `ready`.
Closed cards, revisions, steer events and recorded clicks remain unchanged.
Every outstanding `card-explain` inbox envelope becomes `{v: 1, text}` with the old rendered words frozen, including its value and answers.
In-flight and escalated rows are outstanding too: their delivery state is unchanged and a later delivery still reads the frozen prose.
`keep_open_backfill` keeps the original changed columns for each card or inbox row, keyed by source and row id, with its migration time.
To undo before any later writes, restore each card's `actions_json` and `status` and each inbox row's `payload` from that table, drop the table and remove migration 73's history row.
An older build refuses the upgraded profile until that database migration is undone.
The published `keepsOpen` field and `streaming` status stay accepted for wire compatibility but are never produced; the plugin manifest's `body.streaming` stays accepted and unread.
New action observations retain their required `keepsOpen` field as false, so historical observations remain readable.
`retireKeepOpen.test.ts` covers the upgrade, exact words, unchanged closed cards, undo rows and restart idempotence; `card-sent-settings.spec.ts` opens ready and streaming older cards and sends their settings by reply.

## Interim lines that kept an answer

Migration 113 clears `card_messages.answers_message` on each line its `message_ref` observation records as interim, and on nothing else (INF-2730).
Such a line ended no captain question, so the cleared value was never a real answer; it only made the author's later answer read as a comment, and the card kept waiting.
A real answer keeps its message, and a comment saved behind an interim line stays a comment: the repair never turns an earlier line into the answer, so a card that was waiting still waits for its author's next line naming the message.
A line with no observation, written on a card with no lifecycle, keeps what it had.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
Nothing reverses it, and nothing needs to: an older build reading the cleared line sees an interim line that answers nothing, as it should have.

## What an automation run found

A migration adds nullable `schedule_runs.found`, the closing words of the first mate's turn that handled the run (`docs/automation.md`, "Deliveries").
Runs handled before it, waiting runs and cancelled runs keep null, and History shows no Found line for them.
The retention rewrite of words from outside covers it as it covers the run's prompt and event summaries.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").

## What each request was

The newest migration adds nullable `usage_events.request_kind`, `pause_ms`, `reread`, `assumed_lifetime`, `woken_by`, `measured_counts` and `request_calls`, and the table `usage_requests` for requests that never had an accounting record, with their kind, calls, pause and wake (`docs/usage.md`, "What a request was").
A Pi session may save an `fm-request-end` custom entry; an older release's Pi reads a custom entry as no message, so the conversation it sends is unchanged.
Records written before it, and Claude's, keep null, and Observe counts them as unmarked.
`UsageStore.record` is the only writer; no published view, daily total, report or cost limit reads them.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").

## What each device is

The home keeps what each device said it is in its hello - its system and chip - in `devices/systems.json`, a file of its own beside the device list (`docs/devices.md`, "The saved list").
The list itself keeps its shape, so an older build reads it as before and never reads the new file.
A `systems.json` this build cannot read is left as it is, and every device reads as a computer until it can.
An Android phone is kept in `systems.json` as `ios`, a word an older build reads, and named in `devices/android.json` beside it (`ANDROID_FILE`, `src/core/devices/pairingRecords.ts`), a file an older build never opens.
So an older build, for instance a release beside an alpha that share the folder, reads an Android phone as a phone that only controls, and every other device as before.
A build that cannot read `android.json` reads each Android phone as an iPhone, still a phone, and leaves the file as it is.
The format revision therefore stays at 1.

## A left note with only its device

A desktop's `joined/left.json` may hold only its `version` and `deviceId`, once its words no longer hold because the computer keeps another first mate (`docs/view.md`, "Leave and removal").
An older build reads that file as unreadable, because its schema is strict: it shows no note, as it would after the file went, and nothing is rewritten.
A computer that runs work may then open the first mate it left again in that older build, as one would with the file gone.

## Where a phone's cards are pushed

The home keeps each paired phone's push registration in `devices/pushes.json`, a file of its own beside the device list (`docs/phone-push.md`).
The list keeps its shape, so an older build reads it as before and never reads the new file; a home move carries the file with the list.
A `pushes.json` this build cannot read is left as it is, and no phone's cards are pushed until it can be read.
Which phones take withdrawals is in `devices/push-withdrawals.json`, never in `pushes.json`, whose strict schema in an older build would read a new field as a file it cannot read and push to no phone.
An older build ignores the new file, keeps pushing cards and sends no withdrawals; it leaves the file as it is, so a phone that stopped taking withdrawals under the older build may still be sent one by a newer build until its next welcome.
An Android phone's registration, which names FCM, is in `devices/push-fcm.json`, never in `pushes.json`, whose strict schema in an older build takes only Apple's push addresses and would read an FCM token as a file it cannot read.
An older build ignores that file and pushes nothing to the Android phone, which hands no registration to a computer that does not list `phone-push-fcm`; a `push-fcm.json` this build cannot read is left as it is, and no phone's cards are pushed until it can be read.
The format revision stays at 1.

## Learned allowance prices

INF-443 piece 3 keeps learned points per dollar in the existing settings row `allowance-prices`, keyed by login pool and window.
Older builds ignore that setting and the additional candidate charge facts in `decisions.facts_json`.
The optional `usage_events_account_at` index on `(account_id, at)` is installed on opening the current schema, without a migration version or changed table shape.
The observation intervals themselves are not saved.

## A task's short title

The last migration adds nullable `tasks.short_title`, a task's short title as its title's author wrote it (`docs/task-record.md`, "A task's short title").
It is null on every task saved before it, which reads its title's first three words instead; `TaskService` is its only writer and no published view reads it.
The task export carries it as an optional `shortTitle` on the task's line, so an export an older build wrote imports with none, and an older importer drops it.
An older build refuses the profile at the existing startup boundary, because its migration history names a migration it does not know ("Before services start"); dropping the column reverses it.

## Task status indexes

The optional `tasks_status` index on `status`, `tasks_kind_status` index on `(kind, status)` and `tasks_closed_at` index on `closed_at` are installed on opening the current schema, without a migration version or changed table shape.
They let the crew's status reads and the Tasks board read the live set and the last week without scanning a long record's older closed rows, and the first launch's crew facts find one task of a kind without reading every task.
An older build reads the table as before and keeps the indexes up to date on its own writes.

## Unfiled plan index

The optional `task_permissions_unfiled_chain` index, over the permission rows whose plan chain was neither filed nor reminded, is installed on opening the current schema, without a migration version or changed table shape.
It lets the gate sweep's reminder (`TaskStore.listUnfiledPlans`) seek those few rows instead of reading every finished task.
An older build opens the same database, reads the table as before and keeps the index up to date on its own writes.

## Task event reference index

The optional `task_events_ref` index on `(kind, ref)`, over the events that carry a reference, is installed on opening the current schema, without a migration version or changed table shape.
It lets the reads of the tasks a message or a card names (`TaskEventStore.taskIdsWithRef`, `latestTaskForRef`) seek their rows instead of walking every task event, which the first mate's open messages do before and after each of its turns (INF-2059).
The stronger-model moves (`TaskEventStore.escalatedTo`) are sought the same way, so the Tasks board names what replaced each dropped row without reading that task's timeline (INF-2070).
An older build opens the same database, reads the table as before and keeps the index up to date on its own writes.

## Task event actor index

The optional `task_events_actor_at` index on `(actor, at DESC, id DESC)` is installed on opening the current schema, without a migration version or changed table shape.
It lets the first mate's captain-click context seek the captain's recent events instead of walking every actor's events in the same time window (INF-2284).
The read keeps its existing timestamp boundary, source filter and newest-first order.
An older build opens the same database and keeps the index up to date on its own writes.

## Automation run indexes

The optional `schedule_runs_waiting` index on `(schedule_id, id)`, over the runs whose delivery still waits, and `schedule_runs_inbox` index on `inbox_id`, over the runs an inbox row carries, are installed on opening the current schema, without a migration version or changed table shape.
They let the minute tick, each rule's due check and the end of each first mate turn seek their runs (`ScheduleStore.waiting`, `runByInbox`) instead of reading every kept run, whose prompt sits before the delivery columns in each row.
An older build opens the same database, reads the table as before and keeps the indexes up to date on its own writes.

## Retired task fields

A work shape's `knowledge_access` and `issue` and the delivery facts' `landedAt` are retired: `knowledge_access` has granted nothing since every crewmate's knowledge became equal (INF-1288 piece 3), nothing read `landedAt`, and `issue`, the outside issue a reader's Build row filed the task for, gave way to the issue's waiting task (INF-6845 piece 3; `docs/agents-reach.md`, "A reader's offer rows").
A row an older build saved keeps them on disk, and `TaskStore` leaves them out when it reads the row, so no surface shows them.
The row's next write of its shape or its delivery facts no longer carries them; a closed row that is never written again keeps them on disk, unread.
An export an older build wrote imports without them, because the export's shapes drop a field they do not list.
All three were optional, so an older build reads a row without them as before, and no database migration or format revision is needed.
The query index an older build made over the saved issue link (`task_contracts_issue`) is dropped at startup with the other query indexes, and an older build makes it again.

## Task references

Migration 95 moves the names a task's work shape kept of other tasks - `basis`, `branch_from` and `escalate_from` - into rows of `task_references`, one per task and kind, in the migration's own transaction before any service starts (`docs/task-record.md`, "Relationships").
Each name moves exactly as saved, a key or an id, with the task it resolves to then; an empty name named nothing and moves nowhere, and a basis naming no task moves as named.
Who named it and when were never saved, so they stay empty on a moved row.
The shape the app reads still carries the three names, composed from the rows, so no surface reads them differently; `v_tasks_v1` reads its `basis` column from the rows.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
An export this build writes keeps each name in the task's shape beside the task's `references`, so an older importer reads the names it knew and drops the rows, and an export an older build wrote imports here with each name made a row, its actor and time empty.

## Running work and policy inputs

Migration 97 moves each task's running work off its task row into a `task_execution` row, and migration 98 moves the policy inputs out of its work shape into a `task_policies` row, each in its own transaction before any service starts (`docs/task-record.md`, "A task's execution record" and "Live task policies").
Each value moves exactly as saved: the resume token, computer, account, placement, idle clock, recovery rung and start notice, and the current turn's declarations from the delivery facts; the asks made at filing and the live edits, an explicit `false` and a reset to the project included.
A resume token names the conversation `task_sessions` records for it, and a token from before conversations were recorded names none.
A shape value of another type than its field declares stays in the shape, and the closed policy snapshot stays on the delivery facts.
A task with nothing running has no execution row and reads the defaults it read before.
The task row's columns stay, emptied, so the published views read the same, and `v_placements_v1` reads the execution rows.
An older build refuses the profile, because its migration history names migrations it does not know ("Before services start").
An export this build writes carries the binding's conversation on the task's line, which an older importer drops, and an export an older build wrote imports here with the conversation named as the migration names it.

## Change evidence and permissions

Migration 99 moves each task's delivery facts out of the delivery column into a `task_delivery_evidence` row and a `task_permissions` row, and its settle that has not run off the task row into the permissions row, in one transaction before any service starts (`docs/task-record.md`, "A task's change evidence and permissions").
Each value moves exactly as saved, a `null` and a field this build does not know included, and the delivery column keeps the closed policy snapshot and an older result copy.
A kept merge approval keeps its approved version, its repairs and an attempt whose answer never came, so the boot reads that pull request back and never sends the merge again.
A newly unbound write keeps an optional `unbound` fact on that same attempt: after restart, an open read cannot permit a resend.
Older attempts without that fact keep their existing reconciliation behavior.
The migration makes no consent: a permission is only one the profile already held, and nothing is sent, granted or resumed by the move.
An unreadable delivery or settle stays where it was saved, read as before.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
A record export carries the same delivery facts as before, with no permission, so an import either way grants nothing.

## Retiring mixed task storage

The task-record retirement migration switches specification and remaining shape writers transactionally before services start.
Immutable specifications keep the current older words without fabricating an earlier author or timestamp; future edits retain their earlier revisions.
Typed family records replace the mixed shape column, while unknown older shape fields and unreadable evidence remain preserved.
Superseded execution copies and mixed task columns are removed only after their consumers use the owned records or the read-only compatibility projection.
Older-format imports remain supported; specification histories in newer exports preserve their revision order through local identity remapping.
This is a forward migration, not permission to open the profile with an older app or to reverse it over subsequent work.

## The change record

Migration 106 makes the change record's two tables, `changes` and `change_versions`, and one change for each open or active task that carries one, read out of its delivery facts exactly as saved, in one transaction before any service starts (`docs/task-record.md`, "A task's change").
The delivery facts stay where they were and every reader reads them there: the migration moves nothing and makes no consent, because a version's consent is only the click, carried approval or override the profile already held.
A version is a head the project's host saw - a check read, an owned merge review, a published story, a merge click and its repairs, a merge card, or an override given for one version - never a review, a lines reading or a story prepared at a head not yet pushed, and never another branch's pull request's head on the task's own change (`docs/task-record.md`, "A task's change").
Since INF-2490 each other pull request a task names is a change of its own; no migration makes those rows, because the task's next write projects them, and a saved review's `owned` or `referenced` word is read as its branch says.
Each change keeps its own saved story: a story saved before then names no branch and is read as the task's own branch's, and the next write places it in `presentation` or `presentations` by which change is current.
A merge card saved before then names no change it was shown for (`shownFor`) and is read by its pull request number, as before.
The record binds a reading and a version override to the pull request they name (INF-1873): a reading saved by a release before this one carries no pull request (`CheckSnapshot.prNumber` is this release's stamp), and the older override writer saved none either.
Such a reading or override is read as the task's own change's only in a slot that records no other branch's pull request; in a slot that does, the host cannot tell whose it was, so the record leaves it out rather than bind it to the wrong change, and the migration rewrites nothing to recover it.
The loss is only in the record: the delivery facts keep the reading and the override, and every gate still reads them there; the first reading after the upgrade is stamped and makes the version's checks.
A version's date is the earliest time a saved fact gives it; a version no fact dates comes after the dated ones, and the current head comes last.
A task closed before this release gets no change and is read as before.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
A record export carries the task's delivery facts as before and no change row, and an import projects the change from them again.

## The review's edge

Migration 107 removes the `blocks` edge the host recorded from each review it raised onto that review's builder, live or closed, and nothing else: a `blocks_me` filing, a required action's prerequisite and a wait the first mate recorded keep their rows and their marks.
The host no longer holds a builder's merge on its review (INF-1876): whether a merge waits for the verdict is the care runbook's guidance, and the parent edge stays the one stored review-to-builder join.
A builder whose review was open at the upgrade is read as waiting on nothing, and its merge card is refused only by what still holds it.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
Nothing reverses it: the edge was the retired hold's own record, and the review's verdicts stay on the builder's timeline.

## Linux automatic startup capability

The work folder's optional `automatic-startup.json` records the last Linux setup outcome with its own versioned schema.
It is separate from `installed.json`, so an older app still reads the same service and app paths and can remove what it installed.
A missing or unreadable startup record supplies no capability claim, and the current cleanup owner removes it with the installed record.
The home's `systems.json` records optional automatic-startup capability beside system and chip.
An older strict reader treats that metadata file as unreadable and preserves it without rewriting; the device list and joins remain in their existing files.
No database migration or saved-data format boundary changes.

## A Mac's latest background start

The data folder's optional `mac-start.json` records the window's run agent's latest Mac start, a normal start at load included, with its own versioned schema (`readMacStart`, `src/core/helper/runAgent.ts`).
Only a problem report reads it; a missing, unreadable or other-version record supplies no fact, and an older app never reads it.
No database migration or saved-data format boundary changes.

## Keep cards maximized

Keep cards maximized and whether cards are maximized now live in a settings row of their own, `card-maximize`, beside the `appearance` row (`SettingsStore.getAppearance` and `setAppearance`).
An older build reads `appearance` strictly, so neither goes in it, and it still reads theme, size and wash; it ignores the new row and opens cards at Default card size.
A look written without them keeps the saved row.

## The language choice

The language the captain chose in Settings → Appearance lives in a settings row of its own, `language`, beside the `appearance` row (`SettingsStore.getAppearance` and `setAppearance`).
An older build reads `appearance` strictly, so the choice never goes in it; that build ignores the new row and speaks its own default language.
A look written without a language removes the row, which means the default language.
A saved language this build's catalog lacks, such as one a newer build added, falls back to the default language too (`chosenLanguage`).

## The font choice

The fonts the captain chose in Settings → Appearance live in a settings row of their own, `fonts`, beside the `appearance` row (`SettingsStore.getAppearance` and `setAppearance`).
An older build reads `appearance` strictly, so the choice never goes in it; that build ignores the new row and writes in Infinitary's own fonts.
A look written without fonts removes the row, which means Infinitary's own fonts.
A saved font this computer lacks stays saved, and the window draws Infinitary's own font in its place (`docs/fonts.md`).

## The color theme

The color theme the captain chose in Settings → Appearance lives in a settings row of its own, `color-theme`, beside the `appearance` row, with the base it was chosen on (`SettingsStore.getAppearance` and `setAppearance`, `docs/themes.md`).
An older build reads `appearance` strictly, so the theme never goes in it; that build ignores the new row and draws plain Dark or Light, the base `appearance` still names.
When an older build switches Dark or Light, the saved base no longer matches, and this build shows the base without the theme.
A look written without a color theme removes the row, which means plain Dark or Light.
A saved theme this build lacks stays saved, and the window draws its base.
A window that controls another computer keeps its color theme the same way, in `color-theme.json` beside its `appearance.json` (`JoinedHome.setLook`, `docs/view.md`).

## The 40% default window wash

The wash's default is 40%, and saved 0% moves to 40% once: the first mate's `appearance` row under the `wash-default-forty-v1` settings flag (`SettingsStore.getAppearance`), and a controlling computer's own `appearance.json` under `wash-default-forty.json` beside it (`JoinedHome.look`).
Either marker is written whether or not anything moved, and a later write of the look writes it when it is missing, so a 0% chosen afterwards stays.
A controlling computer writes its marker before a 0% look and fails that save when it cannot, so no 0% is saved unmarked; an older 0% still on disk moves to 40% before that marker, and a look file that cannot be read fails the save unmarked, so a save that stops between them leaves no older 0% marked; a look of any other wash saves whether or not its marker could be written.
When the moved look cannot be saved, `JoinedHome.look` still answers it at 40% and leaves the marker absent, so the next read tries the move again.
`appearance.json` keeps its shape and version, so an older build still reads it; it ignores the marker.

## A task's pin

Migration 122 adds the `pinned_at` column to `tasks`, empty on every row, and a partial index over the pinned rows, so the board reads the few pinned tasks without walking the record (INF-3127).
No row changes: every task starts unpinned, and nothing else reads the column.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
An export this build writes carries the pin on the task's line, which an older importer drops, so a pinned task imports there unpinned.

## A level's wait and its cause

A migration adds the `gate_cause` column to `tasks`, empty on every row, which keeps waiting for allowance as before.
It holds why a level's gate holds a premium ask or a stronger-model retry that no allowance reset can start (`TaskGate.cause`, `docs/task-record.md` "A held task says why"): no model placed at the level, or none there reads the pictures the task carries.
Only the hold that routed the task writes it, and every other gate write clears it with the gate.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
An export this build writes carries the cause on the task's gate, which an older importer drops, so the task imports there waiting for allowance until its next start sets it again.

## The rails' saved arrangement

Since INF-2344 the rails keep one arrangement of every panel's slot and order, and the last More pick, in a settings row of their own, `panel-arrangement`, beside the `layout` row (`SettingsStore.getLayout` and `setLayout`, `docs/ui-plugins.md` "Preferences by talking").
An older build reads `layout` strictly, so the arrangement never goes in it: the `layout` row keeps only the collapse, hide and placement records an older build knows, and it still parses them.
The first start of a build that has the arrangement writes it in from where the rails drew each panel, the saved `placements` and the `panelOrder` More picks included, so no panel moves.
Nothing writes `placements` or `panelOrder` after that, and neither is removed: they place only a panel the arrangement does not list yet, and an older build reads them as before.
A move made in a newer build is therefore not seen by an older one, which draws the panels as they last stood before the arrangement.
A reset of the panels from Settings → Panels clears both, so an older build then draws every panel where it asks to be.
No database migration or saved-data format revision is needed; the settings table takes a new key as it is.

## The projects each panel shows in

Each panel's projects, a list of project ids for a panel on Selected projects and nothing for All projects, are kept in a settings row of their own, `panel-projects`, beside the `layout` row (`SettingsStore.getLayout` and `setLayout`, `docs/project-focus.md` "Panels and the focus").
An older build reads `layout` strictly, so the lists never go in it, and it reads the `layout` row as before.
A computer that controls another keeps its own lists in `panel-projects.json` beside its `appearance.json` (`JoinedHome.setLook`), which an older build ignores.
An older build shows every panel under every project focus, and its layout writes leave the lists as they are, since a layout write that carries none keeps the saved row.
An id of a project archived or removed since stays in its list and matches nothing; nothing rewrites it.
No database migration or saved-data format revision is needed; the settings table takes a new key as it is.

## Antigravity accounts an alpha connected

An alpha connected a Google AI plan through the installed Antigravity program, a later build stopped offering it, and the app offers it again.
While it was not offered, the account's registry row, under the provider id `google-antigravity`, and its empty store folder stayed on disk and every live read skipped them.
The id is no longer in `RETIRED_PROVIDER_IDS` (`src/shared/providers.ts`), so that row loads again as it was saved, with no migration: its row, chip, models, allowance and routing return, and the program's own sign-in is as the person left it.
A task that ran on it, refused a resume while the provider was retired, resumes its recorded conversation again (`docs/antigravity-client.md`, "The record").
Allowance readings pushed before the removal stay in `pushed_quota` and are shown with their age until the next reading replaces them.
A build that still retires the id skips the account again, as before.

While a provider is turned off for now (`setComingSoonProviders`, `src/shared/providers.ts`), every live read skips its row, as it does a retired id's, and nothing deletes or rewrites it: the registry row, the pin, and for Antigravity the account's own agy folder and its token stay as saved.
The card asking the person to move is a host card row (`card-coming-soon-<provider>`) the card store keeps like every other, so it goes up once per profile, and `syncComingSoonCards` withdraws it once the provider is on again.
Antigravity is on again, for crewmates only, so a row saved while it was off loads as it was saved, with no migration, and a build that has it off skips the row again.

The first mate never runs on Antigravity (`docs/antigravity-client.md`, "Crewmates only").
A saved first mate model on an Antigravity model moves to the Auto pick at the next start: the new model is saved in place of the old, and one host card row (`card-fm-crew-only`) names it; with nothing else connected the connect screen asks for a subscription.
An older build that still seats the first mate on Antigravity reads the new model as any other choice.
Earlier builds kept the seat's conversation id in a settings row of its own, `firstmate-antigravity-session`, and the program's agent file, tool server entry and conversation store in the app's `firstmate/antigravity` folder (`firstmateAntigravityDir`).
This build writes neither; it keeps both as saved data, so Forget removes them and the move leaves them in place, and an older build that still seats the first mate there finds them as it left them.

Each Antigravity account signed in after per-account folders landed keeps its agy folder at `accounts/google-antigravity/<id>/home/.gemini` (mode `0700`) and writes `antigravity-folder.json` (`{ "version": 1 }`) in its vault directory; crewmates (`<task>/sessions/antigravity/antigravity-cli`), and on an earlier build the first mate seat (`firstmate/antigravity/antigravity-cli`), keep their own real `antigravity-cli` folders and conversations, linking only `antigravity-oauth-token` to `<account>/home/.gemini/antigravity-cli/antigravity-oauth-token` (symlink on macOS/Linux, hard link on Windows) and running with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`.
Removing the account empties the shared token inode (clearing any Windows hard links left in task or seat folders even if ACP logout fails or unlinks the account's copy) and deletes its `home` folder without touching any task's or the seat's `antigravity-cli` conversations, and forgetting the first mate removes `firstmate/antigravity` (including its `agy` conversation copy) while leaving the account's token file intact.
An account connected before this change has no `antigravity-folder.json` and keeps using the Terminal's Keychain sign-in until one sign-in asked on a card moves it into its own folder.
On a downgrade to a build that predates per-account folders, the older build ignores `antigravity-folder.json` and spawns `agy` without `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`: its seat or crewmate can follow the leftover `antigravity-oauth-token` link without the file-token switch, which on `agy` falls back to the Terminal's Keychain sign-in or moves a refreshed file token into the shared Keychain item (the INF-8994 risk).

## What the team queue left saved

Infinitary no longer ships or reads a team queue in a project (`docs/forge.md`, "A project that still carries the team queue's files"), and what earlier builds saved for it stays where it is.
No migration runs and no column is dropped: the project row's columns for the queue's workflows, answers, pause, waiting choice and key stay, and nothing reads them.
One of them carries a new fact: `queue_offered` kept the queue version last offered, always 1 or more, and now holds 0 once the app has looked in the project for the queue's files (`RepoRegistry.teamQueueLooked`).
The saved delivery `queue-pr`, a kept approval's wait on `queue`, and a task's `queueStatus` keep their names, since batches of the person's own write them.
A task's saved mark of a version waiting for the queue, and a saved `answered` declaration, stay in the record as history, and nothing reads them.
A wake of a removed kind that waited in the inbox when the app updated is served once as data the first mate cannot act on, and asks for nothing.
A card an earlier build put up while a batched choice waited for a queue workflow comes down at the first start, with its reason.
The Batched pull requests runbook's switch was saved under `queue` and is read under `batches` (`SettingsStore.getRunbookStates`), so a person who turned it off keeps it off; the saved row is rewritten the next time a switch changes.
An older build that opens the profile again reads that 0 as a queue version it never offered, so it may offer its queue once more in such a project, and once the row is rewritten it finds its own switch absent, which means on.

## Builds of the home's source

The home's pairing folder keeps `source-builds.json`, the computers the captain allowed to run the home's code (`DevicePairing.noteSourceAllowed`, `docs/devices.md`, "Matching the home's build"); a missing or unreadable file allows none, and a computer's entry goes when it is removed.
A computer that runs work keeps each build of the home's source in its work folder's `source/<commit>`, with `infinitary-build.json` (version 1: the commit) beside it; its agent may name that build's Electron, which an older app reads as any launcher it did not write.
No database migration or saved-data format boundary changes.

## One thread per message

A migration adds `ask_thread_carries`, filled once with each followed, unended captain message and the message whose merged thread it was in, read from `captain_asks.continues` (`docs/task-capture.md`, "How a message ends", **The update**).
The step at the next start attaches each listed message to its old thread's still-running work as `host:carried`, or sets `threadCarried` on the `ask` event it already had there, and marks its row carried; no row is added after the migration.
`continues` keeps its saved values and is never written again.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
Dropping the table and removing its history row undoes the migration; the carried attachments stay as `ask` events, which an older build reads as the message's work but not as work its tools acted on, and it ignores `threadCarried`.

## Where a reply was typed

A migration adds nullable `captain_asks.typed_card_id` and `captain_asks.typed_line`: the card a captain's message was typed under and its line's number in that card's thread (`docs/task-capture.md`, "Where a reply was typed").
Every existing row and every message typed in the main input keeps both null; such a message names no card in its retry and no line in the first mate's context, as a message whose card the app lost at a restart did before.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
Dropping the two columns and removing the migration's history row undoes it; an older build with the history row removed but the columns kept reads and writes the table as before, since it names its columns and never reads these two.

## Pictures linked to a card line

A migration adds nullable `card_messages.attachments_json`: the kept copies of the pictures a captain's line under a card sent (`docs/composer.md`, "Pictures you sent").
It fills the column once for each line a message names by `captain_asks.typed_card_id` and `typed_line`, from that message's kept copies; a reply to a crewmate saved before has no record naming its copies and keeps its words line alone.
A captain's `steered` task event may carry `pictures`, the same copies, in its existing JSON with no migration.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
Dropping the column and removing the migration's history row undoes it; an older build with the history row removed but the column kept reads and writes the table as before, since it names its columns, and ignores a steer event's `pictures`.

## A reader's web pages

A task's delivery facts may carry a `WebReadAsk` among its `writeAsks`, with `kind: "web"`, and a `readerHolds` mark (`docs/agents-reach.md`, "Web pages"); both ride the existing JSON and add no migration.
An older build knows no web ask, so it would list one as a write where the project lives with no method or path; downgrading with a page still waiting is unsupported.
An older build ignores `readerHolds` and serves no `web_read`.

## An override citing a direction

A task's standing override (`HoldOverride`, `docs/delivery-rigor.md`, "The override") may carry `direction`, the id and revision of the heard direction its words are; it rides the existing JSON and adds no migration.
An older build ignores `direction` and reads such an override as one the captain's words gave, so it never ends it when the direction is revised or retired; downgrading while one stands is unsupported.
The next start of a build that knows the field ends it if the direction changed meanwhile.
Its Activity lines name the holds it passes as a list fill (`docs/i18n.md`, "Saved facts"), which an older build or phone cannot word, so it shows those lines in their saved English.

## A kept write's yes

A task's kept `ForgeWriteAsk` may carry `yes`, the captain's yes it was sent on with no card (`docs/forge.md`, "A write that asks"); it rides the existing delivery JSON and adds no migration.
Such an ask is saved already taken, so an older build ignores the field and never sends it again, the same as an ask a click took.

## Google's question about a call

An integration ask among a task's `writeAsks` may carry an optional `confirm`: a place's own question about that call, its choices and the state that answers it (`docs/integrations.md`, "Google"); it rides the existing JSON and adds no migration.
An older build shows such an ask as an ordinary approval card, and its Only this time runs the call without the answer, so Google asks again and the call stays unrun.
`confirm` may also carry `question`, Google's question line, and `asker`, the service that asks (Gmail, Google Calendar, Google Drive, Google Docs, Google Sheets); a question kept before them lacks both, and its card names the place and shows no question line.
`confirm` may also carry `tool`, the call the place asks about, and `unasked`, set when that call ran with no card of the app's own; a question kept before them lacks both, and its card keeps Allow once the default; an older build ignores them.
The Always choices sent to a place live in their own file, `place-keeps.json`, in the integrations folder, which an older build never reads (`docs/integrations.md`, "Google").
A card action's `request_write` effect may carry `pick`, the one Google choice its button sends; it rides the card's existing JSON.
A Google question card left open from a build before `pick` keeps its old Send to Google button, which carries no pick: its click is refused as picking none of Google's choices, nothing runs, and the asker can call again to raise the new card.
An older build drops `pick` as an unknown field and reads the choice from the card's form, which the new card has none of, so its click is refused the same way and the call stays unrun.

## Google asks

Google's reads and changes start at Always allowed with no saved grant: `placeAsks` computes it, and the person's own Asks you on such an action lives in its own file, `chosen-asks.json`, in the integrations folder (`docs/integrations.md`, "The rules"), so `action-approvals.json` keeps its shape and no migration runs.
A file that cannot be read leaves every such action at Asks you.
An older build never reads the file and finds no grant, so those actions ask there, as they did; back on this build they are at Google asks again, unless the person chose Asks you on this build or Always allowed on either.
An Asks you chosen on an older build is not kept, since that build writes no record of it; an Asks you chosen on a build before this one is not kept either (the captain's answer on INF-10361's plan, "Reads and changes", starts those actions over, as INF-950 did).

## Always allow here

Always allow here's places live in their own file, `place-approvals.json`, beside `action-approvals.json` in the integrations folder (`docs/integrations.md`, "The rules"), so the older strict files keep their shape and no migration runs.
An older build never reads that file: every call a place covers asks there again, and its Always allow keeps the whole action as it always did; back on this build, a place stands unless its rule, switch, connection or action changed meanwhile.
An integration ask may carry an optional `always`, what its card's Always allow keeps, and a task's `integrationAllowances` and a place may carry `forge`, the place as typed facts for Settings' words; each rides the existing JSON.
A task's `integrationAllowances` may also carry an optional `reason`, the crewmate's reason on the card the person said yes on, which only the inside-job question reads (`docs/integrations.md`, "Inside a job you allowed"); an allowance kept without it is never screened against, and an older build ignores the field.
Its `card` names the approval card the person clicked, which several rows of a grouped or asked-ahead card share, and an optional `ask` names the row; an allowance kept before names the row in `card` alone, and an older build ignores `ask`.
A task's delivery facts may carry `integrationDeclines`, one connection and action per entry the person turned down a crewmate's ask of, and a refused write ask's outcome may carry `declined`; a decision model never screens a declined connection and action on that task, a close drops the list, and an older build ignores both.
An ask kept before `always` keeps the whole action's Always allow its card showed; an older build ignores the field, so its card for a removal kept by this build offers Always allow for the whole action, as every card there does.

## Read a resource's fixed description

An MCP server's `read_resource` grant in `action-approvals.json` and a task's allowance bind its description, which named the server's resource addresses before and is now one fixed sentence (`docs/integrations.md`, "MCP servers").
A grant saved under the earlier wording for the resources the server offers now is saved again under the fixed sentence the first time this build lists the server, and a task's allowance or waiting ask in that wording still holds; a wording for other resources ends as before.
No file changes shape and nothing asks the person for a step.
An older build reads the rewritten grant as a changed description and forgets it, so Read a resource asks once there, and once more back on this build.
A server that declares resources and lists none is named in `integrations/mcp-no-resources.json`, 0600 beside `mcp.json`, which is there only while some server's list is empty; `mcp.json` keeps the shape it had.
An older build never reads that file, so it still reads `mcp.json` whole, lists every server and keeps every other yes; only such a server's Read a resource is missing there until it lists a resource again.
This build reads a damaged or missing mark file as marking no server, so such a server's Read a resource is missing until its next listing, which marks it again, and its Always allow is forgotten, so its next read asks once.

A server signed in with an app of the person's own is named in `integrations/mcp-sign-in-apps.json`, 0600 beside `mcp-sign-ins.json`, which is there only while some sign-in used such an app; `mcp-sign-ins.json` keeps the shape it had, and the app's secret is a hidden Secrets entry like the key a registered app gets.
An older build never reads that file, so it reads every sign-in whole and renews and removes it as before; only its Sign in again registers a new app there, which such a server refuses, so it says the server needs an app of the person's own.
This build reads a damaged or missing mark file as marking no sign-in, so Sign in again for such a server says the same, until the person connects it again with its app.
A scope longer than 2,048 characters is left out of `mcp-sign-ins.json` when this build saves a sign-in, and a file an earlier build saved with a longer scope is read by leaving that scope out, so the other sign-ins stay.
An older build still rejects a scope past that length as the whole file, which this build no longer writes.
A record with a field this build does not know is left in the file and not used; a file of only such records is not read as empty and is not replaced.
A file that is not a list of sign-ins is left untouched, and a sign-in made while it cannot be read is kept only for that run.

## Asking ahead

An integration ask a crewmate asked ahead of its call carries an optional `ahead`, its action's signature and the request it came in, and no signature at the top (`docs/integrations.md`, "Asking ahead"); a write ask's outcome may read `allowed`, a task yes kept with nothing run.
Both ride the task's existing `writeAsks` JSON and add no migration, and an ask kept before them has neither.
An older build ignores `ahead` and shows such an ask as an ordinary approval card; its click finds no signature, so it is refused as a changed action and the example input never runs.
An ask with an `allowed` outcome was taken like any answered ask, so it carries `sentAt`, and an older build counts it as answered and never shows or sends it again.

## Task tags

A migration adds `project_tags`, each project's own tags, and `task_tags`, the tags each task carries with who set each (`docs/task-tags.md`); both start empty, so every project starts with no tags and every task carries none.
No existing row changes, and nothing asks the person for a step.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
An export this build writes carries no tags, so a task imports with none.
Dropping both tables and removing the migration's history row undoes it; a task's timeline lines about its tags stay as ordinary notes.

Automatic tagging adds no table and no migration: it keeps where its reads of new tasks start in the `tag-auto-since` settings row and the check under way in the `tag-check` row, and writes ordinary `task_tags` rows, a carried judgment with revision 0, which an older side reads as a description no tag has (`docs/task-tags.md`, "Automatic tagging").
Its two query indexes, `tasks_created_at` and `task_tags_unjudged`, are created at the start like the other optional query indexes, and an older build ignores them and both rows.

## A finished task's time, kept

A migration adds `task_time_totals`, one row per closed task and lane with the lane's total and the task's created and closed times (`docs/task-record.md`, "A finished task's time, kept"); it starts empty, so every task closed before keeps no totals and nothing is filled in for it.
No existing row changes, and nothing asks the person for a step.
The task writer alone writes it (`TaskTimeStore`), and the published `v_task_time_v1` reads it.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
An export this build writes carries no totals, so an imported closed task keeps none.
Undoing it drops the published views first (`docs/ui-plugins.md`), then the table, and removes the migration's history row; the next open re-creates the views that build publishes.

## A decision model from any provider

The `decisions` settings row saves a provider's decision model as `{ kind: "provider", provider, model }` (`docs/decision-models.md`, "Decision models from a provider"), and its egress approvals stay keyed by provider id.
A row saved as `{ kind: "openrouter", model }` reads as the provider `openrouter` with that model, and the next save writes the new shape; nothing asks the person for a step.
An older build reads a provider pick as a row it cannot parse and answers with its default, the adapted model, leaving the row as it is until it saves the Decisions row itself.
A view from before the change reads a Go pick as Auto and an OpenRouter pick in its old shape; a newer view on an older home writes the old shape.
The models whose test question was refused are kept in a settings row of their own, `decision-refusals`, never in the strict `decisions` row; an older build ignores that row, and removing it only clears the "can't answer" marks.

## A native decision model of another maker

The `decisions` settings row names a native model by id, and its egress entry and key use the same id: `jev` and `gemini` (`docs/decision-models.md`).
An older build reads `{ kind: "native", id: "gemini" }` as a row it cannot parse and answers with its default, the adapted model, leaving the row as it is until it saves the Decisions row itself.
A newer view on an older home offers only the native models the home sends, so it never asks the older home to store a key for `gemini`; an older view on a newer home reads a Gemini pick as Auto and sees no Gemini row.

## A native decision model's key in Secrets

Each native model's key is a Secrets entry the settings key `decision-keys` names by reference, `{ keys: { <id>: <reference> } }`, never the key (`docs/decision-models.md`, "Egress and opt-in").
A key an earlier build kept in `userData/decisions/<id>/key` moves into Secrets at launch: the reference is saved first, then the key is kept, then the file is removed, so a move stopped at any step repeats onto the same entry, and the model answers from the file until the move finishes.
A build without Secrets keeps writing and reading that file, and a later build with Secrets moves it then.
An older build reads only the file, so after the move it sees no key: its Decisions row shows the model with no key and the adapted model answers, while `decision-keys` and the Secrets entry stay as they are, and going back to a newer build answers with the key again.
A model a newer build names in `decision-keys` is kept as written, left out of this build's view, and counted as named, so Secrets never forgets its entry; a damaged value reads as no key stored, forgets no entry and is never written over, so giving a key fails while it cannot be read.
Each key's vault record carries `consumer: "decision-models"` (`docs/secrets.md`, "App sign-ins"), which an older build's check refuses, so that build leaves the record out of Secrets, never forgets it, and makes no recovery archive while one exists.
A recovery archive this build makes while such a key exists, the sealed copy for a computer that keeps one included, carries `consumer: "decision-models"` too, and a build that does not know it refuses that archive under its strict schema.

## Counted uses in Secrets' history

Secrets' journal, `history.jsonl` in each Secrets generation's folder, may hold `counted` lines: the uses an app sign-in covered on one day, beyond the newest ten of each service, with their count by end (`docs/secrets.md`, "History" and "Journal and reconciliation").
A fold writes them by rewriting the journal whole and renaming it into place, with each line's check chained again, so the file is either the one before the fold or the one after.
A `counted` line names no request, so a build that predates it checks the line's place in the chain, reads past it and lists only the whole uses; it keeps appending after it, and a newer build counts the uses again when it next opens.
A history item in the Secrets view may carry `counted`; a view that predates it shows the line as one use, its newest.
A recovery archive leaves counted lines out, since a build that predates them reads an archive strictly, so a restore, a copy or a move on another computer recovers only the whole uses.

## A reword and a full approval card

A reword keeps its ask's id and adds `revision` to the `ForgeWriteAsk` in a task's `writeAsks`, and an approval card's ninth ask waits there unpruned until its own card comes up (`docs/forge.md`, "A write that asks"); both ride the existing delivery JSON.
A migration that changes nothing marks the boundary (`guardStableWriteAsks`), and an older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
That build would otherwise send a reword from a card still showing its earlier words, and prune asks past eight that nobody answered.
Removing the migration's history row undoes it; the older build then reads `revision` as an unknown field it drops, and the two risks above come back for any ask still waiting.

## A rule's standing answers to offers to start work

A migration adds the nullable `schedules.standing_starts` column, empty on every row, which keeps every offer asking on its card as before (`docs/automation.md`, "Standing answers to offers to start work").
It holds the rule's answers as JSON, and a value this build cannot read is treated as none.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
A view from before the change reads a rule without the answers and saves without them, which keeps them.

## Lines carried to a rule's next notes

A migration adds the `schedule_notes_carried` table, empty on every install, which keeps lines a crewmate added to a rule's notes after another task saved a newer page (`docs/automation.md`, "A rule's notes").
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
Dropping the table and removing the migration's history row reverses it; lines still carried then are lost, and the notes themselves stay.

## Reader offers

A no-op migration marks the profile once a reader's offer row can keep the runbook offer it was made from (`docs/runbooks.md`, "Reader offers").
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start"): it would draw such a row with only its own three choices and file a task the row's choice does not.
A row an older build kept, with only how its task starts, reads as the built-in Outside work items offer of that id, so its click files as before, whether or not that runbook is on now.
A rule's standing answers keep their JSON and their keys: `reproduce` and `plan` were the built-in offers' ids, and `start` and `later` their choices' ids.
Removing the migration's history row reverses it.

## Release waits moved to tags

A migration (`releaseWaitMigration.ts`) moves what the retired release check saved onto tag waits (`docs/task-graph.md`, `docs/automation.md`).
Each rule or hold on `tasks/task_released` waits on `tasks/task_tagged`, its `{task}` filter becoming `{tasks}` with no tag expression, so the first tag of any kind holding that task's merged work ends it.
When a rule's run already delivered the `released:` event of the task it names now, that run's receipt takes the tag event's id, `tagged:<task id>`, so the rule counts the tag as carried and never runs its prompt a second time, even once resumed; pointed at other work, its new event is new to it.
Such a rule still enabled is paused rather than completed, because the scheduler deletes a completed rule with its runs, and its run history stays; the person can delete it in Settings > Automation.
The task is read as the app reads a filter, trimmed, by id and then by key in any case.
A run delivered it when a turn handled it, or while it waits with its inbox message still there; one saved before deliveries were tracked counts too.
A release it carried for a task it named before an edit, or in a run that never reached a turn (one the event screen kept, one an edit recalled, or one waiting whose message a cleared conversation took), leaves it waiting, as does a rule that names no task.
A side-effect task whose saved moment was `release` gets moment `tag`, and a release check's `in_place` facts are removed from its workspace facts.
A release check still open or active is dropped with reason `superseded` and a status line, and its open cards are resolved as `obsolete`, as a drop resolves them; a closed check keeps its status.
A `delivery.firstRelease` already saved stays where it is, and nothing reads it.

`release_wait_backfill` keeps, keyed by kind and row id with the migration time, each rule's filter and state (`rule`), each translated run's events (`run`), each task's placement request (`moment`) and each check's workspace facts (`check`) as they were saved.
To undo before any later writes, restore each rule's `event_name` to `task_released` with its saved filter and state, each run's events, each placement request and each workspace facts row from that table, drop the table and remove the migration's history row.
The backfill does not reverse a dropped check: its status, close reason, timestamps, status line and resolved cards stay, and the check stays dropped.
An older build refuses the upgraded profile until that database migration is undone ("Before services start").
`releaseWaitMigration.test.ts` covers the moved rules, hold and moment, the paused delivered and queued watches with their history through a scheduler tick, a resumed delivered watch staying quiet on its tag, the retargeted, screened, recalled and orphaned watches left waiting, a key saved in lower case, the dropped check and its resolved card, the unchanged first release and the backfill rows; `holdRules.test.ts` ends a migrated hold once, on the tag, in the held task's conversation.

## Plan chains saved before the careful review ticks

A migration (`planChainTicks.ts`) carries each plan chain that `start_plan` has not filed and that a card without careful review ticks kept, so careful review is read from the ticks' `careful` answer alone (`docs/task-graph.md`, "An approved plan's chain").
On a card the captain answered, what the readings before the ticks made of the answers becomes the card's `careful` answer and the chain records `rowTicks`: the first answer, not a part's condition, whose every value is a part id, and each part whose own condition's answer holds one of its `when.careful` values.
A part's condition named `careful` moves aside to `careful-answer`, its answer with it, so the ticks' answer never decides whether a part is built.
On an open card of two or more parts, its own careful checkbox list, the first checkbox group, not a part's condition, whose every value is a part id, is renamed `careful` and the chain records `rowTicks`.
An open card that offers careful review as an option of a part's question (`when.careful`), or whose careful list would take the name of a part's condition named `careful`, cannot be carried: it is resolved as `obsolete`, and its task gets a status line saying the plan can be asked again with the ticks.
A chain the readings before the ticks would read as no careful part is left as it is, since a chain without ticks reads none.

`plan_chain_tick_backfill` keeps, keyed by the column and the task or card id with the migration time, each changed offer (`required_action_offer_json`), card answers (`answers_json`) and card body (`body`) as they were saved.
To undo before any later writes, restore each from that table, drop the table and remove the migration's history row; a retired card stays resolved.
An older build refuses the upgraded profile until that database migration is undone ("Before services start").
`planChainTicks.test.ts` covers each kind of saved chain and the backfill rows, and `planCareful.test.ts` files a converted card's part at the Careful level through `start_plan`.

## Plan chains of one part saved without a tick

A plan card of one part draws its careful review tick and keeps `rowTicks` like a card of more parts (`drawsCarefulTicks`, `docs/task-graph.md`, "An approved plan's chain").
A chain of one part saved by a build that drew no tick on one part has no `rowTicks`, so no migration marks it and no saved row changes: `start_plan` reads no careful answer from it and files its part at the project's default, and its own answers, one named `careful` included, decide what it files as they did.
A revision of such a card draws the tick and keeps `rowTicks`.
An older build reads a new one-part chain's `rowTicks` as it reads any chain's, so it files a ticked part at the Careful level too.
`planCareful.test.ts` files a part of a chain kept without ticks by its own answer named `careful`.

## Plan needs saved without a why

A plan part's merged need takes an optional `why` (`planNeedSchema`, `docs/task-graph.md`, "An approved plan's chain"), saved in the plan's kept chain on its `requiredActionOffer` JSON, so no migration marks it and no saved row changes.
A chain saved before the `why` was asked for parses as it was, and `start_plan` files it unchanged: only a new card and `start_plan`'s own changes must give one (`mergedNeedRefusal`).
Its card's strip words such a need as before, with no reason.
An older build drops the `why` when it reads the chain and files the part as it did.

## Plan parts saved without a kind

A plan part's `kind` takes the change kinds `implement`, `fix` and `chore` and the answer kinds `research`, `reproduce`, `retrieval` and `plan` (`planPartKindSchema`, `docs/task-graph.md`, "An approved plan's chain"), saved in the plan's kept chain on its `requiredActionOffer` JSON, so no migration marks it and no saved row changes.
A chain saved before kinds were asked for parses as it was, and `start_plan` files a part with no kind as `implement`, as before: only a new card must name one (`missingKindRefusal`).
Its card's strip draws such a part as a change part, with its careful review tick.
An older build reads a saved part's kind without checking it and files the read-only constraint only for `plan`, so it files a part of another answer kind as a change; a computer that runs work never sends such a card to an older home (`plan-part-answer-kinds`).
`planAnswerParts.test.ts` files a saved part with no kind as `implement`.

## A task assigned to the first mate

`doer` on a task's shape (`WorkShape.doer`, `docs/task-graph.md`, "A task assigned to the first mate") rides the existing `task_contracts` JSON, so no migration marks it and no existing row changes.
A hand-off is an ordinary timeline status line marked `handedToFirstmate`, beside the task's start policy turning `on-request`.
An older build drops `doer` when it reads the shape and treats such a task as crew work: its Start, or the ready sweep for one still set to start on its own, starts a crewmate on it, and a task handed already is no longer listed for the first mate.
Nothing asks the person for a step.

## Rules from a repository's own files

A migration (`projectFileMigration.ts`) adds nullable `schedules.source_repo`, `source_key` and `source_commit`, with a unique index on the first two where a rule has them, and nullable `schedule_runs.source_commit` (`docs/project-files.md`).
Every rule saved before it keeps null and stays a rule of the app, and every run keeps null and shows no source line.
`Scheduler` is the only writer, as for every other column of the rules.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
A view from before the change never sees a file rule, and its save of one is refused (`automationCompatibility.ts`).
To undo before any later writes, delete the rules whose `source_repo` is set with their runs, drop the index and the columns, and remove the migration's history row.

## Settings from a repository's own files

A migration (`projectFileSettingsMigration.ts`) adds a nullable `repos.file_settings_json`: the scope, rigor, Require pull request checks and working branch a repository's `.infinitary/settings.json` last applied, with that commit and when it applied (`docs/project-files.md`, "Settings").
Every repository saved before it keeps null and reads its settings from its own columns, as before.
The file's values never write `repos.scope`, `rigor`, `no_checks_json` or `working_branch`: the app's own values stay beneath, so removing a key from the file, or the column, returns them.
`RepoRegistry.applyFileSettings`, called only by `ProjectFileRules`, is the column's only writer.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
The working branch needs no migration: a build from before it reads a column that names `workingBranch` as none, since it reads the column's settings as a closed set, so while it runs the file's scope, rigor and Require pull request checks fall back to the app's own and it reports the file as faulty; it writes nothing while the file names the branch, so a newer build reads them all again.
The published `v_repos_v1` reads the file's rigor from the column, so undoing it before any later writes drops the published views first (`docs/ui-plugins.md`), then the column, and removes the migration's history row; the next open re-creates the views, and each repository reads the app's own values.

## Whether a project's merges need a review

A migration adds a nullable `repos.review_gate_json`: whether the project's merges need a person's review, on or off, when and where that was found (its rule sets, a pull request with its task and number, or the person's switch) (`docs/forge.md`, "A project whose merges need a review").
Every project saved before it keeps null, which opens the crew's pull requests ready, as before.
`RepoRegistry` is the column's only writer: `configure` for the person's switch, which keeps an off as off, and `recordReviewGate`, which writes only while the column is null.
A task's delivery may carry `reviewDraft`, the crew's draft pull request and the one time an approved merge marked it ready; an older build ignores it and reads that pull request as any draft, so its merge waits on `draft`.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
No published view reads the column; undoing it drops the column and removes the migration's history row.

## One list of own styles and themes

The person's own styles and themes stay in the rows they were saved in, `ambient-own-styles` and `own-color-themes`, now kept only by the first mate's computer (`docs/view.md`, "Your own styles and themes"), so no migration moves them.
A computer controlling another keeps its look's lists as before, in `appearance.json` and `own-color-themes.json`, and adds `own-list-joined.json` once its list joined; an older build ignores that file and reads the lists, which then hold the joined copy.
Nothing is dropped on the join: a theme or style whose name is taken by different content is kept under a new name, and a pick of it follows the new id.
Each joined first mate's folder also keeps `own-list.json`, that first mate's list as last heard, which an older build ignores; a folder without it, as a build before it left, takes the look's lists as that first mate's copy the first time it is heard.

## Held batch repair set

A project's `repos.batch_json` now keeps a held batch's state in one `repairSet` object (`BatchRepairSet`, `docs/forge.md`, "A held batch"): `held`, `members`, `sentBack`, `fixes` (each with `taskId`, `boundCommit`, `base`, `approved`, `trial` and `refusal`), `awaits` and `passed`.
Records saved by earlier builds with the scattered fields (`fixes`, `fixHeads`, `fixBases`, `held`, `open.awaits`, `open.trial`, `open.passed` and `line[].fix`) map into `repairSet` on read (`normalizeBatchRecord` in `src/shared/batches.ts`, called by `RepoRegistry` on read and write) and strip those legacy fields on the next save.
An older build's schema strips `repairSet`, and this build no longer writes the legacy fields, so an older build that opens a held batch still reads its `hold` and `members` but drops its declared fixes, bound commits, verified bases, early run, awaited fix and declared pass on its next save; no database migration or format revision change is needed, so the format revision stays at 1.

## Careful merge decisions

A task's delivery evidence keeps `carefulApprovals`: the captain's merge decision on a Careful change, tied to the exact change, the reviewed version and the accepted initial proof, and each repair declared under it.
It lives apart from the merge authorization and reads the same after a restart.
A captain approval an older build kept with no such entry is read once at each app start (`adoptCarefulHistory` in `src/core/orchestrator/carefulRepair.ts`): it gets an entry only when its clicked offer's version is the one a passed review covered before the click, with proof accepted there.
Any other task, including one whose approval came from the app or whose review was read after the click, follows the ordinary review path.
No database migration or format revision change is needed.

## The home's saved browser keys

The work folder's optional `home-browser-engine.json` holds a version, the grant's device id, the home's last `disableBuiltInBrowserEngine` answer and, in `rules`, its last answer of its five browser keys, null for a home without them (`home-browser-rules.md`).
An answer saved under another grant, a missing file or one that does not read counts as a home never heard; a file without `rules`, or with `rules` that do not read, counts as a home whose browser keys were never heard.
An app built before the engine key never reads or writes it and leaves it in place; one built with the engine key but before the browser keys reads its engine answer and drops `rules` when it rewrites the file, so the next newer app counts them as never heard until the home answers again.
A newer one reads it only for its own grant.
No database migration or saved-data format boundary changes.

## A switch to another model that waits

A started task's switch to another model that waits for its crewmate's turn is the shape's optional `model_switch`, kept in `task_placement_requests` beside `computer_move`, and the level a switch chose is the optional `level_ask`, kept in `task_routing_requests` (`docs/task-record.md`, "Switching a started task to another model").
Both are optional fields in JSON the tables already hold, so no migration adds them, and a task saved before them has no switch waiting and routes as it did.
An older build's shape schema strips both on read, so it neither shows nor runs a waiting switch and routes the task by its other fields; its next write of that table drops them.
The format revision therefore stays at 1.

## The model that wrote a first mate card

CardStore writes the optional reasoning level to `cards.model_effort`, beside its existing `model`, and keeps both on replaced versions in `card_revisions`.
The columns are nullable.
Earlier rows keep their original header, without backfill.
An immutable offer records only the facts its version had.
No published SQL view reads the new columns; dropping the three added columns reverses the migration.
