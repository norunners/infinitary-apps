# The freeze recorder

The freeze recorder notices when the app's main thread, which handles the captain's clicks and keys and runs the core, stops answering, and records where it was (INF-2061's plan, built as INF-2066).
Its code is `src/core/freeze/freezeRecorder.ts`, and its watchdog's is `src/core/freeze/watchdog.ts`.

## When it runs

It runs in an alpha build and nowhere else, which is the captain's answer on INF-2061: "activate it only in alpha builds".
A run that sets `INFINITARY_FREEZE_RECORDER=1` turns it on too, so the freeze journey can read the record of an unpackaged build ("Before a change merges").
The latency check reads it while the captain types and scrolls on a record the captain's size (`docs/testing.md`, "The latency check").
A stable build and an ordinary development run never start it.

## How it notices a freeze

The main thread sends a heartbeat every 10 ms (`HEARTBEAT_MS`) to a watchdog on its own worker thread, each stamped on the process's monotonic clock (`process.hrtime`), which both threads read alike, and carrying `process.threadCpuUsage()`.
The main thread also writes each stamp to memory the two threads share, so the watchdog reads how long the main thread has been silent even before it has handled every heartbeat sent.
The watchdog looks at least every 20 ms (`WATCH_MS`) and again the moment a silence would reach the line, so it notices a stall within a millisecond or two of the line when its own work is not holding it.
When no heartbeat has come for 50 ms (`FREEZE_THRESHOLD_MS`, INF-2078's plan: the stall a person feels while typing or scrolling), the watchdog asks the main thread once for its call path, through the inspector (`inspector.Session.connectToMainThread()`).
The watchdog asks first and persists an incident start right after, before it handles the answer or another heartbeat: rewriting a record of 500 lines takes milliseconds, and a stall just past the line can end within them (INF-9755, which found a third of call paths read after their stall had ended while two rewrites went ahead of the request).
When the next heartbeat arrives, it completes the same incident with the processor time the main thread spent during it.
A stall's length is the gap between the stamps of the heartbeat before it and the one that ended it, so the watchdog's own work after it notices the stall, such as rewriting the record or reading the system's memory, never counts in it (INF-7493, which found stalls just past the line recorded 8 to 16 ms too long with a record an alpha user's size and, whatever its size, many never recorded).
A gap the watchdog did not see while it lasted, such as one just past the line or one that fell while the watchdog was busy with its own work, is recorded complete when its ending heartbeat arrives, with no start, no call path and no capture times.
Elapsed times use the monotonic clock; wall time labels the record only.
A gap through which the watchdog itself did not run for 50 ms, less the time its own work took, is the whole process or computer pausing, such as for sleep, and is not recorded; the watchdog's own work, such as rewriting a large record, never counts as such a pause.

The main thread answers where it is running, the next time V8 lets the inspector in: busy JavaScript answers within milliseconds, and a long built-in call or a wait on a file or another program answers once it returns.
The answer is a short script the main thread runs there (`readCallPath` in the watchdog), which asks V8 for the stack's frames through Node's `getCallSites` and reads each one's function, file, line and column, and nothing else.
It formats no error and leaves the stack limit and format the app set for its own errors untouched, so it names a stall held inside the app's own error formatting too.
It reads the innermost 200 frames, the most `getCallSites` gives.
The watchdog never enables the inspector's debugger.
A debugger pause, which the watchdog once used, read every frame's scopes on the main thread, every name a frame's code can reach, and in the app's bundled main process that held the stall it named about 90 ms longer at the median on hosted Linux (INF-4535).

## At startup

The app's main entry (`src/main/index.ts`) arms the watchdog before it loads the app's own code (`armWatchdog`) and waits until the watchdog has started and connected to the main thread.
Reading a call path reads no script, so the code the app loads after that costs the watchdog nothing.
The recorder takes that watchdog when the core starts it (`takeWatchdog`), so a stall from its first heartbeat is named.
A core started with nothing armed, such as one in plain Node, starts a watchdog without waiting, which connects while the recorder already watches.

Electron's creation of the app's first window is one long native call on a slow processor, which the app cannot divide.
So the app's start waits for a timer turn between the core's start and the window's creation (`src/main/app.ts`): the timers that came due while the core started run before the window is made, and the two are separate stalls (INF-2338).
An immediate would not do it: it runs in the same turn as the input that finished the start, with no timer between.

## The record

The record is `freezes.jsonl` in the app's data folder (`AppPaths.freezeRecordPath`), written only by the watchdog.
It keeps the newest 500 lines (`RECORD_MAX_LINES`) and drops older ones.
Legacy lines remain readable and unchanged.
New lines have an `incidentId` and a `status`: `started`, `completed` or `interrupted`.
The watchdog atomically replaces a start with its completion under the same identity, retaining one snapshot per incident within the existing line bound.
It keeps each kept line's identity beside it, so a rewrite finds an incident's line without parsing the others.
At the next recorder start it marks unfinished starts interrupted, recording when it observed the interruption, never inventing an end, duration, processor time or names.
An interrupted line remains interrupted on later starts.
A completed line holds when the stall began, the time between the heartbeat before it and the one that ended it as the main thread stamped them (`wallMs`), the main thread's own processor time in it (`cpuMs`) and one captured JavaScript location, innermost first, each frame with its function name, file name, line and column.
`captureRequestedAt` records when the watchdog asked for the call path and `capturedAt` when it received it, independently of the ending heartbeat.
The same started snapshot is updated as capture facts arrive, so interruption retains observed timing without inventing missing measurements.
Unfinished snapshots retain no frames, as in the incident lifecycle's original contract.
An old record, a stall seen only at its end, or a capture never requested or received leaves the corresponding time absent, never inferred.
Each line also notes what the main thread's last heartbeat before the stall said about the windows and its speed (INF-3896, which found the app running the same work 2 to 12 times slower than a timing run and could not tell why).
`window` is `focused` when one of the app's windows had focus, `visible` when one was shown and not minimized, `hidden` when all were hidden or minimized, and `none` with no window; the main thread reads it every tenth heartbeat (`WINDOW_READ_BEATS`), and a process with no windows, such as a computer that runs work, leaves it absent.
`speed` is how long a fixed piece of work, the speed probe (`SPEED_PROBE_ROUNDS`, about 6 microseconds on a Mac's fast core), took the main thread in nanoseconds: `beforeNs` in the heartbeat before the stall, `afterNs` in the heartbeat that ended it, and `fastestNs`, the fastest it ran in this run so far.
A before or after several times the fastest is the main thread running slowly, such as on an efficiency core or while the system throttles the app, rather than doing more work; the main thread's processor time alone cannot tell the two apart.
A start carries the window and the speed before; only a completion has the speed after.
Each line also notes sleep and paging, so a stall right after the computer wakes can be told from the app's own work (INF-4224, which could only infer that a 3-second stall followed the captain's Mac sleeping, and saw the app's resident memory at 539 MB just after it against 930 MB before).
`sleep` is the newest time the computer slept in this run, as the watchdog saw it: `wokeAt`, when its next look found the wall clock had run on past the monotonic clock, which stops while the computer sleeps, and `sleptMs`, by how much.
It is the newest sleep up to the line's writing, however long ago, so a reader compares `wokeAt` with `at`; a clock set by hand reads the same way.
`paging` holds the whole process's page faults between the heartbeat before the stall and the one that ended it, `majorFaults` for pages it waited on the disk for, from a file or swap, and `minorFaults` for the rest, with its resident memory at each (`rssBeforeBytes`, `rssAfterBytes`); resident memory growing across a stall is memory paged back in.
The watchdog reads both on its own thread, since both are the process's, at each heartbeat; only a completion has `paging`.
Beside it, `waits` holds the whole process's file system reads and voluntary context switches across the same span, so a stall mostly off the processor can be told as a wait on the disk or on something else (INF-12444, which found 32.4 s of alpha.173's 79.5 s of stalls off the processor inside SQLite reads, and could not say what the main thread waited on).
`fileReads` is Node's `fsRead` and `voluntarySwitches` its `voluntaryContextSwitches`, read with the page faults; both count every thread, the watchdog's own included, and each system counts them its own way.
On Linux, `fileReads` are block reads from storage, so a read the file cache serves adds none, and `voluntarySwitches` are every time a thread gave up the processor to wait.
On macOS, `fileReads` count only file system bookkeeping read through the kernel's buffer cache, never a file's contents, so it stays near zero; `voluntarySwitches` count only waits in the kernel's file and pipe layer, such as a read from the disk or a pipe, never a lock, a timer or `Atomics.wait`.
On a Mac, then, many switches in a stall mostly off the processor is the main thread reading from the disk or a pipe, and few is a wait on something else; only a completion has `waits`, and an old line leaves it absent.
A completion also notes `gc` when the main thread collected garbage between the heartbeat before the stall and the one that ended it (INF-4506, which found task closes of 589 to 735 ms in the record that took under 100 ms on a copy of the same saved record, and could not tell whether collections filled the rest).
`ms` is the collections' whole time, `fullMs` the part in full collections (V8's mark-compact), and `count` how many ran.
The main thread reads them from V8's collection profile at each heartbeat and sends them with it; their time is part of the stall's `wallMs` and `cpuMs`, never added to it.
A stall with no collection in it, and an old line, leave `gc` absent.
Each line, started or completed, also carries `system`, the watchdog's newest reading of the whole computer's memory ("The system's memory"), and `scheduling`: the system's 1-, 5- and 15-minute load averages (`loadAvg`, on macOS and Linux), the core process's scheduling `priority` and `nice` (read on the watchdog's thread via `/bin/ps` on macOS and `/proc/self/stat` on Linux), the macOS QoS band matching that priority (`qos`), and on completed stalls the fraction of the stall's wall time the main thread spent on CPU (`cpuShare`, 0 to 1).
A completed stall also carries `taskWrites`, the count of committed task writes between the heartbeat before the stall and the one that ended it.
`build` preserves the recording computer's existing source identity (version, source commit or unknown, and whether its source is mutable), not the investigating checkout's identity.
It reads that identity from the installed source index alone (`readSelfSourceIdentity`), never checking each indexed file, so reading it at a start reads two small files.
It records no arguments, values or text, and nothing sends it anywhere: Diagnostics sends nothing new.

A line's names can be marked `uncertain`:

- `waited`: the main thread spent under half the stall on its own processor, so it was waiting outside JavaScript, on another program or a file, and the names can be where it went after the wait.
- `late`: the names were read only after the stall had ended, so they name what ran next, or nothing when the main thread was idle.
  The main thread stamps its read on the heartbeats' clock, and a read at or after the stamp of the heartbeat that ended the stall is late, in whichever order the answer and that heartbeat reach the watchdog.

On a computer busy enough to take the processor away from the app, busy code can also fall under half and be marked `waited`; the mark then errs toward doubt, never toward trust.

A stall spent inside one long built-in call, such as one JSON parse, is named at its caller, because the main thread answers only when JavaScript runs again, and the innermost name can be the code the caller ran next.
Every stack is a captured location, not a cause or a duration for any named function, even when processor use is high and capture precedes the ending heartbeat.
The absence of a `waited` or `late` mark establishes no cause.

## The minute pass's steps

Most recorded stalls began in the seconds right after the once-a-minute pass over open tasks, and their call paths were spread over hundreds of places, so the record could not say which step of the pass crossed the line (INF-4076).
The recorder now times each step and tags each stall with the step that was running (`src/core/freeze/passSteps.ts`, `PassSteps`).
A step is one pass the ticker runs (`src/core/orchestrator/ticker.ts`), named as it registered, such as `idle-ladder`, `gate-sweep` or `check-watch`, and three pieces of work the passes set off that run in turns of their own: `sweep-release`, which lets the held board and presentation updates go, `board-push`, the task board's push, and `presentation-refresh`, each row's posture and place.
A pass that starts async work returns its promise to the ticker, which awaits nothing; only the steps follow it, to see when it settles.
With no recorder, which is every build but an alpha, a step only runs; with one, the step's result, its thrown error and a rejection left unhandled are the same as before.

Each stall's line, started or completed, carries `step` when the main thread was inside a step or a step's promised work was outstanding:

- `running`: the step whose synchronous work the main thread was in when the stall began, with `triggers` naming what set off a `presentation-refresh` or `board-push` run (such as the task event kind, `inbox`, `tick`, `crew-counts`, `presentation-republish`, or `presentation-invalidate:<source>` with who invalidated the presentation: `computer-loads`, `load-line`, `cards` or `projects`), annotated with `@<step>` when scheduled inside another timed step.
- `unsettled`: the steps whose promises had not settled yet.

The main thread tells the watchdog each time the running step or the unsettled set changes, as a message apart from the heartbeat, so the tag is what the main thread said just before it stopped.
Unsettled work says only that the stall fell while it was outstanding, not that it ran then: several steps' work can be outstanding at once.
A stall seen only at its end carries the step mark as it stood at the heartbeat before it, which names no step running, since a heartbeat runs between steps.

A completed stall's `step` also carries `ran`: every step that ended between the heartbeat before the stall and the one that ended it, added up by name, most time first, each with its runs, its own time (`ms`), its own processor time (`cpuMs`) and any `triggers` recorded on its runs.
A step's own time leaves out the steps run inside it, so a board push inside a turn's end counts once, under the board push.
The main thread sends each run's own time with the mark that follows its end, so `ran` costs no message of its own.
Its sum against the stall's `wallMs` is the share of the stall the steps account for; the rest ran in no step (INF-7202 found two thirds of the stall time there, and stalls that looked like several short pieces run back to back).

The pass record is `minute-passes.jsonl` in the app's data folder (`AppPaths.passRecordPath`), written only by the watchdog, off its watching timer so a large file never looks like the computer slept.
It keeps the newest day of passes (`PASS_RECORD_MAX_LINES`) and drops older ones.
Each line is one pass: when it began, the build identity, and every step run from its start to the next pass's start, board pushes and refreshes the crew set off included, each with when it started after the pass began (`startMs`), its synchronous time (`syncMs`), the main thread's own processor time in that (`cpuMs`), any `triggers` that set it off, and, for a step that returned a promise, when it settled after the step started (`workMs`), or `unsettled` when it had not by the next pass.
A pass's line is written when the next pass starts, so a run's last pass is never written.
A step that runs many times a minute is tallied: its runs within the pass are added up per name in the line's `tallied`, each with its runs, synchronous time, processor time and longest run (`maxSyncMs`), instead of listed one by one, and its promise is not followed.
Joining the two records by time shows which step was running at each stall and how long the same step took in minutes without one.

## A task's close

Three recorded stalls of 589 to 735 ms were task closes, and each capture landed under 100 ms into the stall, so the record named none of the slow part (INF-4506).
A task's close (`TaskClosing.closeTask`) runs each of its synchronous parts as a step through the same runner, so a stall in one is tagged with it and each part's time lands in the pass record beside the minute pass's steps:

- `close-stop`: announcing the task's reach, ending its jobs and live state, and starting the crewmate's stop.
- `close-approvals`: removing the task's place in the merge line.
- `close-record`: closing the record and purging its lane and queued wakes in one transaction.
- `close-cards`: retiring its cards, placing the outcome and releasing its kept notes.
- `close-asks`: letting the first mate's answer check read how each of the captain's messages now stands.
- `close-broadcast`: scheduling the cards' broadcast and asking the presentation pass for the crew counts.
- `close-children`: starting the delivery tasks' closes, such as its review's, which run beside the folder cleanup after it.
- `close-worktree`: starting the working copy's retirement, once the programs holding its folders have ended.
- `close-gates`: the sweep of the rows that waited on the task.

A part the close awaits is timed only to its synchronous start, so the waits between parts, such as for the crewmate's stop, are in no step.

## Work outside the pass

INF-7202 found that timed steps covered a third of the stall time outside a memory squeeze, and named the work no step timed.
The same runner times it (`StepRunner`, `CoreServices.step`), so its stalls are tagged and its time lands in the pass record:

- `turn-end`: a crewmate turn's end (`CrewTurns.turnComplete`), and `firstmate-turn-end`, the first mate's (`FirstmateAgent.closeTurn` and the intake's turn end).
- `message:<channel>`, tallied: every message on the app's connections, a window's, a phone's or another computer's, as the core's dispatcher starts answering it; a request queued behind others runs its handler later as `handler:<channel>`, tallied too.
- `settle-facts` and `held-recheck`: the check watch's work once its reads came back, and `evidence-record`, a check reading's record writes (`ChangeChecks.readWatched`).
- `card-broadcast`, `card-presentation` and `card-order`: the card stack's broadcast timer, its presentation check, and its order check after a task change (`StackOrder`).
- `load-reading`, `load-line` and `resource-feed`, tallied: keeping each reading of a work computer's declared runs (`ComputerLoads`), this computer's heavy-run line's watch, and the resource feed's rounds and pushes.
- `standby-rescan`, `standby-look-over` and `standby-snapshot`: the standby stream's rescan, and, tallied, each turn of its look over the record and what it does with what it found, and each turn of its first list of the record as the stream starts.
- `quota-reading` and `quota-snapshot`: keeping an allowance reading as it lands, and each snapshot's push to the rest of the app.
- `catalog-refresh` and `account-liveness`: the model lists' refresh and the daily sign-in sweep.

INF-10149 found half of an alpha run's stall time in no step and its most frequent board push traced only by elimination, which is why these timers run as steps and each presentation invalidation names its source.
Other timers, such as the personal workspace's poll and the resource feed's idle disk reading, run in no step, and a stall's `ran` shows how much time that leaves.

## The system's memory

INF-7202 found that 35% of an alpha run's stall time fell in 38 minutes when macOS cut the core's resident memory to a quarter of its footprint, with stalls eleven to eighteen times as frequent at the same workload, and nothing in the records said what the system's memory was doing then.
So the watchdog reads the whole computer's memory on its own thread every 5 seconds (`SYSTEM_READING_MS`) and again as each stall begins (`src/core/freeze/systemMemory.ts`), and each stall line and memory reading carries the newest one as `system`, with when it was read (`readAt`):

- On macOS, one `sysctl` the watchdog starts with `hostEnv()`: `pressure`, the kernel's memory pressure level (`normal`, `warn` or `critical`), `availablePercent`, the share of memory it counts as available, `compressedBytes`, what the memory compressor holds, and `swapUsedBytes` and `swapTotalBytes`.
- On Linux, `/proc/meminfo` and `/proc/pressure/memory`: `availablePercent`, MemAvailable over MemTotal, the swap figures, and `pressureStall`, the share of the last ten seconds in which some (`someAvg10`) or all (`fullAvg10`) tasks waited on memory.
- On Windows, nothing; `system` is absent.

A field the system did not answer is absent, never zero.
A stall's start carries the reading before it; its completion carries the newest, usually the one read as it began, and a stall seen only at its end carries the newest before it ended.
The main thread hears each reading and gives the newest to the memory reading, so a memory line has `system` only once the watchdog has read one, never at a run's first reading.

## The memory reading

Beside the stalls, the recorder reads the main process's own memory at its start and every five minutes after (`MEMORY_READING_MS`, `src/core/freeze/memoryRecorder.ts`), INF-2392's plan after it found the main process holding 9 GB and could not tell from outside the app what held it.
The record is `memory.jsonl` in the app's data folder (`AppPaths.memoryRecordPath`), written by the main thread, one JSON line per reading.
It keeps the newest week of readings (`MEMORY_RECORD_MAX_LINES`) and drops older ones.
The reading needs no watchdog, so it runs even when the watchdog cannot start.

Each line holds, in bytes:

- `footprintBytes`: the process's physical footprint as the system counts it, compressed and swapped memory included (Electron's private footprint, macOS's `phys_footprint`, what Activity Monitor shows); absent where the host cannot read it, never zero.
- `rssBytes`: resident memory only, which leaves out what the system compressed or swapped.
- `heapTotalBytes` and `heapUsedBytes`: the JavaScript heap, and the live part of it.
- `externalBytes` and `arrayBuffersBytes`: native memory JavaScript objects still hold, such as buffers, and the part of it in array buffers.
- `mallocedBytes`: memory V8 itself allocated outside its heap.

It also holds when it was read, the process id, the process's uptime in seconds, the recording build's source identity and the system's newest memory reading (`system`, "The system's memory").
The split (`memorySplit`) reads the JavaScript heap, the native memory JavaScript holds (`externalBytes`), and the native memory nothing in JavaScript holds: the footprint less the other two, unknown when the footprint is.
A growing third part points at native objects the app's code no longer reaches, and a growing second part at buffers it still does.
It records no values or text, and nothing sends it anywhere.

## The per-version tally

Beside the record, the recorder keeps every stall each installed version had, over every run of it on this computer (INF-3044's plan, the captain's ask that the once-per-version summary "cover all freezses that happened from that app version").
The tally is `freeze-tally.json` in the app's data folder (`AppPaths.freezeTallyPath`, `src/core/freeze/freezeTally.ts`), kept and written only by a worker thread of its own, and the record's 500-line bound does not cut it short.
The main thread only posts each run, minute and stall to it: writing the whole tally on the main thread held it up to 120 ms once the tally reached 8 MB on an efficiency core (INF-10149).
For each version it holds the runs the recorder started, the time those runs were awake on the monotonic clock, which a sleeping computer stops, the completed stalls with their time between heartbeats and processor time in all, the unfinished ones, and every captured location with its count, time, processor time, longest stall, first and last seen and how many of its stalls were marked `waited` or `late`.
A location is the exact captured call path; a stall with no frames captured has a location of its own.
It also keeps the longest completed stall whole, or the newest unfinished one when none completed, as the summary's example.
Each stall counts toward the version in its own build identity, so an unfinished stall recovered at the next start counts for the version that had it.
The tally's thread writes it every minute (`TALLY_WRITE_MS`) and when the recorder stops, which waits up to 2 seconds for that last write (`STOP_WAIT_MS`); a run that is force-quit loses the completed stalls of its last minute from the tally, while its unfinished stall is recovered from the record.

## The first mate's offer

Each completed or recovered interrupted incident is handed to the core and counted in the tally.
When the app first starts on a new version, the watchdog first recovers the previous runs' unfinished stalls and says so (`{ recovered: true }`); the recorder then takes every earlier version out of the tally and hands each that had a stall to the core as that version's summary (`onVersionsEnded`).
When one of the captain's projects lives at Infinitary's own source on GitHub (`INFINITARY_SOURCE`, matched by where the project lives, not its name), the first mate hears each summary as a `freeze-recorded` wake, at most once per installed app version through the durable inbox's once-identity.
The wake says how many runs and minutes awake the version had, how many times the main thread stopped and about how many a minute, their time and processor time in all and any that never finished, then every location, most time first, each with its count, time, processor time, longest, first and last seen and uncertain marks, and the longest stall's identity and capture timing.
A list of locations too long for one message spills whole to a file (`capWithOverflow`), and the wake names it.
Different call paths, restart, acknowledgement or dismissal do not reset that identity; another installed version has its own allowance.
A version that ends while no such project is on the list is taken out of the tally and never summarized, and one kept for days sends nothing until the next version starts.
A wake saved before the tally (one stall, or one run's stalls with its longest) still renders with its old words.
Explicit captain questions are independent of this automatic allowance.
The captain's answer on INF-2061 asked for exactly this: "offer a fix task only if the canonical infinitary github repo is a project in the project list".
The wake gives the facts and leaves the judgment to the first mate: whether investigation is worthwhile, and if so a decision card offering a fix task whose first work is diagnosis.
A cause remains a hypothesis until measured in the affected context; a targeted repair requires causal before/after evidence with comparable workload and instrumentation.
A later fast lookup in a different process or snapshot neither identifies nor excludes the original cause.
The brief preserves incident/build identity, interval measurements and request/capture timing, explicitly naming missing evidence instead of inventing it.
With no such project the line stays in the record only.

### Replaying misleading attribution

The deterministic incident replay in `src/core/freeze/freezeRecorder.test.ts` renders the production wake from retained INF-2239/INF-2262 facts.
It retains the 324 ms interval, 298 ms processor reading and sampled function-name order; unavailable original fields are explicitly absent or marked not retained.
It checks the captured-location caveat and diagnosis-before-repair guidance without reconstructing the lost raw line or inferring native work as the cause.
It proves the facts and wording served, not a model's subsequent judgment, and uses no account.

## Before a change merges

The freeze journey (`tests/e2e/main-thread-freeze.spec.ts`, INF-2061's plan, built as INF-2068) runs the actual app with the recorder on, on a record the captain's size: 287,538 task events, 7,847 tasks and 33 open messages in 13 chains, each a reading of the captain's own record (`tests/e2e/captainSizedRecord.ts`).
INF-3896's reading adds what a record with none of it never made slow: the closed tasks' goals, 6,449 answered cards with the offers that carry their words, a board of 1,701 rows holding a week of closed work with its change stories, live validation and CI repair records, nine open cards naming earlier work, and a heaviest task record of 248 offers.
INF-4224's reading adds what makes each task heavier to read: the work shape a started task carries, delivery evidence on 6,030 tasks, 1,727 required-action offers, the 67 tasks the captain's required actions filed, and 4,032 links.
Its column sizes add the words each task holds: every task's brief, the closed tasks' final reports and the words in the delivery evidence.
Only counts and sizes come from the captain's record; every word is made in the seed.
It drives the work that repeats: first mate turns, which read the open messages before and after each, the task board, typing, and five minute passes with the answer-delivery sweep.
It also starts a crewmate and waits for its first report, which comes after its first turn opened: every start-path stall the captain's record held ran in that stretch (INF-2297).
It then starts nine crewmates from one first mate turn while the window takes typing, and finds their nine tasks with one board read per try, so the journey's own reads stay out of the stalls it grades.
It then merges a local-only change whose story declares a required action, with the captain's click on its merge card: on the captain's record that close's step that files the action's task read every task and held the main thread 491 ms (INF-4224).
It fails, naming the call path, on any recorded stall of 250 ms or more of the main thread's own processor time (`cpuMs`).
It grades processor time, never wall time, so a busy test computer that stretches a stall does not fail it.
A slower processor does spend more processor time on the same work: GitHub's three-processor Mac spent about twice the project Mac's, and reached the line on about one batch run in three with no app change, so the full Mac check runs this journey on the project's Mac, and an outside pull request's run, which reaches none of the project's Macs, leaves it to the batch its merge click puts it in (`PROJECT_MAC_JOURNEYS`, `docs/testing.md`, "E2E scheduling and launch diagnostics").
Every run prints and annotates its busiest stall, so a change that brings the app nearer the line shows before it crosses it.
It also prints how many stalls the recorder named and how long their call paths took to arrive once asked for.
That time counts the wait until the main thread next ran JavaScript as well as the read, so a long built-in call or a wait shows there as a long time the read itself did not cost.
The journey chooser selects it for every change that edits the recorder or the main process's own start and clock, and for other main-process changes only through its ordinary rules (`docs/testing.md`, "Journeys on the pull request", rule 11; INF-2486).
A pull request no longer starts journeys, so a crewmate whose change it selects runs it on request before the merge card (`docs/testing.md`, "Journeys on request"), and it runs on Linux in every alpha's check, or in the swept batch it reuses.

A wait on another program spends almost no processor time, so the journey records it without failing it.
The wait check (`scripts/main-thread-waits.ts`, in `pnpm check`) covers it instead: it refuses `execSync`, `execFileSync` and `spawnSync` in `src/main`, `src/core` and `src/shared`, except a file listed in `LISTED_WAITS` with its reason.
A listed file that no longer calls one leaves the list.

The journey sees only the work it drives, and only stalls of 50 ms or more, the recorder's threshold.

## Not covered

It watches only the app's main thread, not a window's own drawing thread.
The memory reading reads only the main process, not a window's process, and only where the core runs with its task record; the app running work for another Mac with no window (`docs/helper.md`) takes none.
The packaged build's fuses turn off the inspector's command-line arguments, not an in-process session; the recorder has not yet been run under them.
