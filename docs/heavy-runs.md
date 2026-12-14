# Declared heavy runs

The accepted load design (INF-1621 piece 2) puts heavy programs in one admission line on the computer that runs them.
It does not put crewmates in a load queue or change task placement.
The caller runs work directly only when it knows before launch that the whole run needs little CPU and memory.
For heavy or possibly heavy work, the caller judges and declares the entire run's processor and memory needs before launch, independent of process count; the app neither estimates a request nor enforces a running process's use.
`LoadLine` (`src/core/placed/loadLine.ts`) is the one writer of declarations, admission and saved group ownership on each computer.
The home owns its local line and each work computer owns its own line.

## Asking and running

The task's `infinitary-load-axi` command uses the existing task command channel ([AXI commands](axi-commands.md)).
A bare invocation reads only that task's declared runs, with each run's command and folder ("Cancelling a run").
`infinitary-load-axi run --processors <number> --memory-mib <number> -- <program> [arguments]` declares positive processor equivalents and memory in MiB, then waits for admission.
The launcher runs `resources/axi-bin/infinitary-load-run` in `/bin/bash` where there is one and otherwise in the bash on the search path, as on NixOS, and answers `NO_BASH` without starting anything when there is none.
The bare listing reads commands and folders through that wrapper in the same bash, and with no bash it answers with the app's listing alone, without commands and folders.
The launcher starts its waiting child in a native process group before asking, and the app verifies that group's live process identity.
Bash's job control moves that child into its group from both sides of the fork, and on macOS the child's side can lose the race and print `child setpgid (N to N): Operation not permitted` though the group was made (INF-10643).
So the child forks with its error output on `/dev/null` and the caller's on the first descriptor the caller left closed, and takes it back before it prints anything; the program gets the caller's descriptors as they were.
The caller's program and arguments stay in that shell, never crossing the task channel.
After fresh admission the group leader becomes a small native supervisor, which creates the payload once in the same group with inherited input, output, error, environment, arguments and working directory.
The supervisor forwards termination and interrupt signals, waits for the payload and returns its exit status; it never stops a payload for load or a missing receipt.
It exports the inherited hold before payload creation; verified nesting execs in that same group without creating another supervisor or changing its startup charge.
A shell asynchronous payload would inherit ignored interrupt handling, so `scripts/load-supervisor.c` owns fork, signal forwarding and waiting instead.
The build compiles this helper for both Mac chips or the current Linux architecture, following the existing native git-launcher pattern, and ships it outside the archive in `load-bin`; Windows builds none ("On Windows").
Disposable native checks use the same compiled helper.
The waiting wrapper prints line facts on standard error, leaving the admitted program's standard output intact.
They include `waitedMinutes`, the whole minutes since the run joined the line; the wrapper prints the whole answer again only when the rest of it changes, and otherwise one `waitedMinutes` line at each fifth minute, so a long quiet wait still says how long it has waited.
When a run that waited starts, the wrapper prints one `state: running` line naming the whole minutes it waited, counted to its admission, before the program starts, so a crewmate reading the last line never takes a started run for one still waiting; a run admitted at its first claim prints no start line.
When a run's program has started and then ends, however it ends, the outer wrapper prints one last line on standard error after everything the program printed: the run's peak memory as the line measured it beside its declaration, such as `peak memory 3994 MiB measured of 2048 MiB declared (summed resident memory of the run's processes, highest of 41 readings, one every 2 seconds)`.
The line keeps each running hold's highest summed resident memory from every reading that lists its group, the same figure measured Use counts, and how many readings measured it; the figure is in memory only, so after a restart a run counts from its first reading.
A run that ended before any reading measured it says `peak memory not measured`, naming its declaration, and never prints a made-up figure.
The wrapper asks with `peak --caller` and its own process number, the run's recorded caller (on Windows the number it named in its claims), the app answers it without a command process, as it answers claims ([AXI commands](axi-commands.md), "The command process"), and the line answers only the asking task's run.
A cancelled run's release keeps the cancel as its reason whichever request or pass sees its group end first.
A run whose group the line finds ended leaves the line in that request rather than at the next pass, so the line prints the figure its release entry writes ("The journal"); a group whose program left processes running is waited for up to `PEAK_WAIT_MS` (5 seconds), then answered with its peak so far, saying the peak may still rise, that the run stays in the line until those processes end, and that `cancel` stops them.
A run that left the line stays readable for `ENDED_KEPT_MS` (2 minutes); a failed request prints nothing, and a nested run prints none, since its outer run's end line covers it.
The line only reports: it never resizes, warns about or refuses a declaration by its peak; the served load words say a later declaration of the same work may use it.
Claim requests bypass the shell's kept-answer mechanism; the waiting wrapper is itself the shell job.
Waiting is cheap, so a long line leaves the processors it waits for (INF-8835): the app answers a claim itself, with no command process ([AXI commands](axi-commands.md), "The command process").
A run's first claim answers at once, so the wrapper shows where it waits.
The line keeps each later claim from a waiting run until that run starts, leaves, or changes its place or reason, or for `CLAIM_HOLD_MS` (30 seconds), then answers; the wrapper asks again after the existing two-second cadence.
A start is still told only from a fresh identity check made when the claim answers, never from the wait itself.
A claim on an unverified caller, answered with `reason: unavailable`, is not kept: it asks again on the cadence.
A claim verifies its caller from the sampler's newest process table when that table is fresh and lists the caller, and lists the process table itself only for a caller the sampler has not seen yet, such as a wrapper that just started.
A claim that reaches its one-minute deadline, or that the app stops answering because the task's key was revoked or the app quits, answers with the typed `CLAIM_UNAVAILABLE` outcome and the same reading cadence.
A transport timeout on a claim carries that outcome too; a first transport timeout has already waited out its bound, and later attempts reuse the last cadence received.
The wrapper keeps the same process group and declaration and asks again, without a limit on how long it can remain queued.
The wrapper waits inside the caller's shell command, so a shell that stops a command after a time limit counts the wait against it.
The served words tell a crewmate to give a heavy run the longest limit its shell allows.
A Pi crewmate's background commands have no time limit.
A Claude crewmate's client counts a command's own limit from its start and stops the whole process tree when it passes, so every Claude coding session raises the longest limit a command may ask for to 3 days ([Claude client](claude-client.md), "The crewmate on Claude").
A lost claim reply may finish on the host later, but neither that reply nor a remembered admission starts the program: the wrapper still requires its own fresh successful admission answer.
Admission recovery applies only before payload creation, never to a payload launch or another command's effects; invalid requests, revoked keys, lost channels and owner refusals still end the waiting wrapper.
If a later process-table reading is unavailable, a previously verified caller with the same task, group and declaration keeps waiting in its existing place instead of treating the missing reading as proof it ended.
The reply grants no execution until a fresh reading verifies the caller, even if capacity has already admitted its saved hold; that reservation remains counted in the meantime, for at most `UNCOLLECTED_MS` (below).
Any other claim on an unavailable reading, a first claim, a changed declaration or a nested claim, answers a wait with no hold and the reading cadence: the reading proves nothing about the caller, so the wrapper asks again and nothing is held or started until a readable table checks it.
A process-table read can run out its time limit while the computer is busy, such as while simulators boot.
A caller absent from a readable table, and a changed declaration or an unverified nested claim on a readable one, still refuse.

The line saves an admission before the run's wrapper hears it, so a wrapper whose claims stop reaching the app, such as behind a task command channel that no longer answers, would keep its declaration counted for as long as its group lives (INF-9225).
A running hold that no verified claim collects within `UNCOLLECTED_MS` (two minutes) of its admission lapses: it goes back to waiting in its place and reserves nothing.
A lapsed run counts neither as running nor as ahead of any run, so the runs behind it are judged without it; it reads `reason: unavailable`, and the journal records the lapse.
Its wrapper's next verified claim brings it back into the line where it was, and a claim the line cannot check leaves it lapsed.
A hold whose wrapper may have been told to start never lapses: one a claim answered running, and one restored running after a restart, which a lost reply may have reached.
The lapse is in memory only, so after a restart a lapsed hold is an ordinary waiting run.

A nested wrapper carries `INFINITARY_LOAD_HOLD` and reuses the outer declaration only when the app verifies the same task and process group.
A nested demand larger than the outer declaration refuses before starting its program, naming both declarations and the processors and MiB the outer run must declare at least.
A command that takes its own place in the line, as some projects' checks do, therefore rides any outer declaration around it, so the wrapper starts one its project lists at once, with no hold ("A listed command").
A disconnected or revoked command cannot start a new program; a living, already admitted group keeps its memory growth reservation and any unconfirmed processor startup charge.
An app restart refuses the old command keys, but restores the reservations of living groups before admitting new work.

## A listed command

A project lists the commands that take their own place in the line in its `.infinitary/settings.json`, as `ownPlaceCommands`: each the program and its leading arguments, such as `pnpm check:changed` ([Project files](project-files.md), "Settings").
Before the wrapper starts its waiting child, it asks the app with the hidden `own` verb, which the app answers itself, with no command process, as it answers claims.
The app reads the settings file at the top of the working copy around the wrapper's folder, the nearest folder holding `.git`, as checked out there, since the listed commands are that checkout's own scripts; no file, a faulty one, or no working copy lists none.
Each listed command comes back as its words joined by single spaces, and the wrapper compares them with the leading words of its program and arguments in its own shell, so the program still never crosses the task channel.
A program whose leading words match one starts at once in the caller's shell, with no claim, hold or end line, after one `state: started at once with no hold` line on standard error naming the listed command.
Waiting first would gain nothing: the command asks the line for its own needs once it starts, and a hold around it would only make it wait for the wrapper's declaration and then ride that one.
A program that matches none, a shell chain such as `bash -c`, and every program under an app that answers no list wait in the line as before.
A listed command whose own place-taking breaks therefore runs unheld; listing it is the project's word that it asks for itself.

## Launch receipts

After creating the payload, the supervisor starts a same-group receipt worker with no caller streams.
The receipt names only task-bound hold, supervisor PID and durable birth identity, plus payload PID and birth identity; the command, arguments and environment stay local.
LoadLine verifies live group membership and both identities, rejects exited payloads, and saves the launch identity before acknowledging it.
Receipt birth stamps use Linux start ticks or a targeted UTC Mac reading, independent of the payload shell's timezone; existing saved group birth fields keep their original format.
Repeated exact receipts are idempotent; a different payload, changed identity, ended hold, revoked grant or failed store cannot clear a startup charge.
The native supervisor retains an exited payload's PID until receipt pursuit stops, preventing reuse during that handoff.
An interrupted receipt operation returns `RECEIPT_UNAVAILABLE`, separate from `CLAIM_UNAVAILABLE`.
Only that receipt repeats after launch, never admission or payload creation.
The worker stops on payload exit and cancels its pending transport or cadence wait; an unverified short-lived payload leaves the startup charge while its group remains.
Both operations carry stable operation identities and clear the shell cap and shell ID, avoiding unrelated kept answers without changing command or transport bounds.
A timeout is an unknown outcome, not evidence that the host did nothing.

## Capacity and pressure

Admission consumes the existing completed resource sample, not another CPU sampling loop.
The observation's age starts before sampling and must remain within the existing freshness allowance.
Missing or stale readings admit nothing.
The shared `resourceCapacity` owner retains the existing placement margins: 80 percent of observed idle processor capacity, and available memory minus the greater of 512 MiB or 10 percent of installed memory.
With no admitted run, the first waiting request starts when its memory declaration is at most installed memory less that same memory margin, regardless of processor load or today's available memory (INF-1685 and INF-2165, direction A).
It still needs a fresh reading with a memory figure and normal pressure.
A claim that declares more memory than that, read from a fresh reading, can never start, so the line refuses it at once with words naming the most it may declare in MiB, unless a recorded override passes its task (INF-6381).
A waiting run that can never fit, such as one saved before this rule or claimed without a fresh reading, leaves the line at the next fresh reading, and its next claim is refused.
Further requests need 80 percent of whole-computer observed idle processors, minus the full processor declarations of admitted starts not yet covered by a qualifying aggregate interval.
There is no admitted-group CPU add-back or persistent maximum-of-declared-and-measured charge after coverage.
Each admission spends and durably saves its startup declaration before answering, including repeated claims, observation callbacks, timer passes and reconsideration.
The sampler supplies the actual aggregate CPU interval endpoints and sampler lifetime locally, independently of its process window and the callback's request-start time.
An interval must begin strictly after the host verifies launch; a larger sample number, a reused endpoint or a process-window duration is not sufficient.
Duplicate, out-of-order or retired-lifetime intervals cannot advance coverage or refresh capacity.
A new sampler lifetime requires new coverage; missing per-group CPU counters alone do not defeat trustworthy aggregate readings.
Until coverage the full startup declaration remains, even when aggregate use already includes some startup work.
A covered living group still counts as admitted for the no-admitted-run exception.
Later processor bursts may slow running work; admission neither predicts them nor stops existing work.
Memory counts each admitted run once (INF-2165).
The available-memory reading already lacks a running group's resident memory, so the line adds that measured resident memory back to the headroom and then reserves the larger of the run's declared and resident memory.
Resident memory comes from the same process-table reading and needs no processor window.
A run with no measured memory reserves its declaration with nothing added back.
Memory a run uses outside its own processes' resident memory, such as a local model server running in another process group or GPU-only buffers, is in the reading but not in the group's measurement (INF-7518).
So the line remembers, when it first sees each run running with a readable process table, the memory counted as used outside every held group, and credits growth in that figure back to running runs, each up to its declaration less its resident memory.
Runs take that credit newest first, each only from growth since its own start that newer runs did not take, so no growth is credited twice; without a process table there is no credit.
Growth from programs outside the line can be taken for a run's declared memory, but never beyond the declarations of the runs running.
This memory starts again at a restart: a restored run's credit counts from its first reading after it.
On Windows, a WSL 2 machine's file cache sits in its `vmmemWSL` program's working set, which Windows' available memory counts as used, so a run working inside WSL would count its memory once in that figure and again in its declaration.
So while the line holds a run, the one memory figure (`memoryUsedBytes`) counts as available the part of that working set beyond what Linux inside uses, up to Linux's own available memory and never past installed memory; a run's real use then shows up as growth in Linux's used memory, which the growth credit above counts once.
A reading that has the machine's working set but not yet Linux's figures, such as the first one after the line fills, takes no baseline and gives no credit, so a baseline never keeps the machine's cache as used; growth before the first reading with Linux's figures is not credited.
This is admission accounting, not a prediction or a promise of physical isolation.
Waiting runs start by their task's priority, then the run whose task holds the least memory, then in arrival order (INF-10591, INF-11418): 0 urgent, 1 high, 2 normal, 3 low, as the task record keeps it ([Task graph](task-graph.md)).
A task holds, for each of its running runs, the larger of the run's declaration and the 90th percentile of the resident memory readings the line took since the run started, and nothing for a run whose program exited (INF-11418, the captain's "P90 of all memory usage reads so far").
A reading with no process table adds nothing; before a run's tenth reading its highest reading counts, and from then until its twentieth its second highest, so once it has ten readings no single high reading sets its holding; the readings live in memory, so after a restart a run counts its declaration until its first reading.
So among runs of one priority, a task with nothing running goes ahead of a task already running runs, and a task alone in the line still takes all the free room (INF-11418).
The line reads each task's priority on every pass, from the home's task record on the home and from the home's `inf:computer:load` order on a computer that runs work, and a task it knows nothing about is normal (2).
So a run of a more urgent task that joins later waits ahead of runs that joined before it, and a task whose priority changes moves its waiting runs at the next pass; the home reconsiders its own line and sends each computer's order again at once when a priority in a line changes.
Priority orders only waiting runs: a running run is never stopped, paused or put back in line, whatever the priorities of the runs behind it.
The saved holds keep their shape and their arrival order; the order by priority and holding is worked out on each pass and never saved.
The first in line is the most urgent waiting run whose task holds the least, and of those the one that joined first, and it alone has the no-admitted-run exception below.
Runs pass it with one bounded exception (INF-9271, the captain's 5 minutes).
While the run first in line does not fit, a later run of the same priority that fits the measured room beside the running runs may start ahead of it, during the first `PASSING_WINDOW_MS` (5 minutes) after that run became first in line.
A less urgent run never passes it (INF-10591, the captain's "only runs of its own priority pass it, for 5 minutes as now"), and neither does a run whose task holds more than the first in line's task, counting the runs that pass starts (INF-11418).
After the window nothing passes until the first in line starts; a run that ranks before it, more urgent or of a task holding less, can still join ahead of it and become first.
A passing run never starts through the no-admitted-run exception, which belongs to the first in line.
A first in line that a run ranking before it puts back, by joining, by its task's priority rising or by holdings changing, keeps the window time it used, and its window goes on from there once it is first again.
The window lives in memory: after a restart every run that could have been first in line counts as past its window, so a restart never lengthens its wait.
A restored line knows declarations but not the measured memory or exited programs the line ranked by before, so within each priority that is each task's first saved waiting run, in arrival order, up to and including the first of a task with nothing running, which held nothing and so ranked ahead of every later run.
A computer that runs work reads priorities only from its home's order, so until the first order after it starts every run there ranks as normal; that first order applies the same restart rule again with the priorities it names, picking among the saved runs even if they have started or left since, so a run that only became first after the restart keeps its window.
A macOS warning or critical pressure reading suspends new admissions, passing ones included; normal pressure and fresh capacity allow the same line to advance.
The resource-pressure Activity and first-mate wake carry the [file change service footprint](fseventsd.md) separately from resident memory when the Mac reports it.
Each memory warning is one thing with an ID: memory, the computer, and when the warning began on the home's clock (`memory-warning:<computer or home>:<began, ms>`).
A warning opens only on sustained pressure, the captain's numbers (INF-8213): a computer with no open warning opens one at a fresh warning or critical reading that comes at least 2 minutes after the first high reading of its stretch, or at a fresh critical reading at least 1 minute after the stretch's first critical one.
A stretch is the fresh warning and critical readings since the last fresh normal one; missing or stale readings neither end nor extend it.
The warning began at the stretch's first high reading, which gives its ID and the wake's since, and the wake says pressure has held since then; it is critical only when critical readings held their minute.
A stretch that has not opened lives in memory, so a restart starts it over.
On opening, the home writes one Activity line and queues one first-mate wake whose once-name is the ID (`src/core/placed/resourcePressure.ts`).
While it is open, later readings tell nothing: not a newly seen task, not new process use, not a newly recorded close report, not byte counts, not a flip to normal and back, not a restart.
The one exception is its first turn to critical: a fresh critical reading at least 1 minute after the first critical reading since the last normal one writes one more line and queues one more wake under the same ID (`<id>:critical`).
A warning ends when the computer reads normal after 30 minutes without a warning or critical reading, the captain's number; the check runs on each reading, and missing or stale readings never count as normal.
Its end queues one first-mate wake that asks for no card (`memory-warning-ended`, once-name `memory-clear:<computer or home>:<began, ms>`) and writes one Activity line without the warning tone.
A line is written only when its wake was queued, so a restart cannot repeat one.
Open warnings and their ends are read back from the inbox's once-names after a restart, and an open warning's quiet stretch starts again at the restart, since not knowing is not recovery.
The line names unresolved leftovers recorded at finished tasks' closes on that computer, when present, with current use explicitly unknown; otherwise it names the largest measured open-task share or the programs not linked to open tasks.
If macOS reports that fseventsd exceeds 1 GB, the line names that measured footprint in place of the generic unlinked-program attribution, while retaining any recorded leftovers or measured open-task share.
The wake keeps every measured task share separate from the recorded close outcomes.
It also carries what finished tasks left on that computer, when the list names anything (`docs/leftover-programs.md`, "What a close leaves").
When a finished task's run still counts as running in a computer's line while another run waits there, the first mate hears it once for that run (`line-blocked`, `LineBlocked` in `src/core/placed/leftBehindNotices.ts`), with the same list; this reads the line facts the resource feed already carries and stops nothing.
It tells only once that computer's own list names the run, which it does only after the task's close has finished its own cleanup there; a list that cannot be read, or a computer without the list, tells nothing.
A fresh line reading with a run still waiting after 30 minutes queues a first-mate wake (`line-wait`).
The home remembers the wake by computer and hold ID, including across restarts.
It names the run's declaration, wait, place and reason, and the running holds with their task state, declarations and time since admission when known.
When the line last compared its first waiting run for room, the wake names that run's ask beside the room the line compared it against (`lineRoom`): the sampled room less what running runs reserve, or installed memory less the margin when nothing runs, never the sampled room alone, which can show many gigabytes the line does not have.
It also names other computers that take work, have a fresh empty line, have no reported pressure that blocks admission, and whose fresh processor and memory room fit the declaration.
After checking where each task waiting past 30 minutes in that line can move, the notice rereads the line and room.
It offers every such task that a computer with room takes and whose move checks pass (`movable`), not only the run it is about, each with its oldest wait, its destinations and what its move would wait for beyond its turn and commands, which end once its waiting runs leave the line: its merge, its browser, its open independent review (`ComputerMoveEligibility.moveWouldWaitFor`).
Each destination carries `moveTo`, the value `move_task` takes for it: `this-mac` for this computer, otherwise its device id.
If the run itself is no longer known to be waiting, the notice keeps the observed wait but omits the line’s room and offers its own task no move.
The first mate keeps one card per computer's line, by the id the notice names (`lineMoveCard`, `line-move-home` for this computer), revising it in place as later waits in that line come, rather than raising a card per wait; only the captain's choice can request a move, and the first mate names that card as `move_task`'s `from_card`.
A wake saved before `movable` offers its own run's destinations the same way.
With no such computer the first mate shows no card unless a run holding the line looks stuck.
The notice stops no work and changes no automatic placement.

No memory pressure change kills, pauses, slows or moves a running program.
The disk floor below is independent of memory pressure.
With Computer cleanup enabled, on a memory warning or a finished-task line blockage, the first mate offers a read-only cleanup look on the reporting computer before spending the captain’s plan’s allowance, and starts it only on yes.
The runbook owns that procedure, not the pressure wake: disabling it withdraws the offer guidance and the skill for new looks, without cancelling running conversations or suppressing the pressure facts.
It starts off on a fresh install (`docs/runbooks.md`, "Built-ins"), so there a warning still writes its Activity line and wakes the first mate with the same facts, and the first mate has no cleanup look to offer.
It offers at most one card per warning ID and reuses an open offer or look there; after an answer, a new offer needs a new warning ID, and a warning's end takes down an offer nobody answered.
The no-project look follows the bundled `computer-cleanup` skill: measured ownership, one card of finished-task leftovers and unowned programs with stopping costs, and only explicit picks stopped after identity checks.
Its process readings know a program by its number, parent, start time, short name (on Linux, its program file) and working folder, and never ask for its arguments or environment, which can hold a token or key that nothing removes from the look's session once printed; `src/core/runbooks/cleanupProcessReads.integration.test.ts` runs every process read the two cleanup skills name against programs that hold tokens in their name, arguments and environment.
Open tasks and CI are named, never offered; unowned programs are never recommended.
Recorded close outcomes are leads, never proof of current liveness, ownership or memory use.
The registered soft hold `load-line` passes only through the existing recorded captain override; the command has no bypass flag.

### A disk filling

When a disk reading is ready, the resource sampler adds free and total space on the distinct volumes that hold the app's data, work and task folders.
While the crew and resource views are idle, the home asks for disk facts alone every five seconds, including on paired computers that support the disk-only order.
The disk watch reads each volume once per reading: the first listed folder on a volume is read on one thread the process keeps between readings, and every other folder its last reading placed on that volume reuses that reading with no process or thread.
A folder not yet placed on a volume goes to one discovery process per reading, a separate process the watch terminates after two seconds when a folder blocks it.
The folder that blocked waits for the 30-second recheck and goes last in it, and the folders listed after it go to discovery again at the next reading.
A folder a discovery process is stuck on goes to no other process until that process exits, and at most four processes stuck past their termination are kept before discovery waits for one to exit; a discovery that could not start leaves its folders to the next reading.
A missing folder is remembered as missing and, like every folder another folder's reading stands for, read again every 30 seconds: on one thread when every folder due has answered before, so a computer at rest starts no process for it, and by a discovery process when any folder due never answered or blocked; a recheck thread stuck past two seconds leaves its folder blocked, so the next recheck sends it to a process.
A volume's first folder that vanishes, moves or stops answering has its volume's other folders read again at the next reading.
On a Mac, the floor pause below reads through the same reader, and a scan and a warning reading at the same moment share one reading.
A volume is filling when both the five-minute and one-minute rates would fill it within two hours and at least 1 GiB disappeared in five minutes.
A volume under 20 GiB is low even when it is steady.
A missing reading is unknown, not clear.
Rate and diagnosis history follow the mounted filesystem when a different work folder supplies its reading; an undelivered warning keeps its original cleanup location.
While filling or low and falling, the computer compares open regular files every 30 seconds and uses the same process owners as the memory reading.
It sends the task and root-relative file, program, size, growth and whether the writer also has it open to read.
A file several programs hold open to write gives a row only when every writer agrees on its owner, one task’s folder or none, and the row names the writer the floor pause below would choose, one that also reads the file first.
For an unowned writer, it sends only its program and growth.
When open files explain less than half the fall, the computer compares its open tasks' temporary, evidence and working-copy folders a minute apart, with a time limit per task.
The comparison uses allocated bytes where available; on Windows, logical folder growth is only a lead.
Windows uses the folder comparison without reading open files.
The home records one Activity warning and wakes the first mate once per episode, including across a restart.
If it confirms a new open task’s file writer later, the home sends one internal steer request under the same warning, without an Activity line or another card allowance.
After 30 minutes of clear disk readings it wakes the first mate once to withdraw an unanswered offer, without asking for a card.
A fresh CPU and memory reply without disk facts does not count as a disk reading or break the quiet stretch by itself; a failed, incomplete or interrupted disk stream still resets the stretch.
The first mate steers an available crewmate when its task owns the writer and shows a card only when no task owns it, the data is needed, or no crewmate can act.
For an unowned writer or a low disk with no identified writer, it offers the disk look while Computer cleanup is on.
The captain’s yes authorizes a read-only look on the reporting computer and affected volume, not removal.
The warning itself neither stops a program nor deletes a file.
Starting and placing work and the heavy-run line do not depend on disk readings.

On a Mac, the computer checks open writers every 15 seconds while free space falls below the 10 GiB floor, even when a helper loses its link to the home.
It checks only while a task is active on it or a pause it made waits to be reconciled with the process table, since only an active task's writer is ever paused; with neither, it reads nothing for the check, and a task that starts gets a fresh two-minute window.
A Linux computer pauses nothing: a program there can refuse to list its open files, which leaves the scan for other writers of the file incomplete.
It follows each open file, by device and inode, and pauses its writers with `SIGSTOP` only when the file grows in length at every reading over at least two minutes.
The file’s allocated growth over that window must also be fast enough to use the space left within 30 minutes.
Its length is the largest any program holding it reports, and which programs hold it may change between readings.
Every program holding the file open to write must be the same open task’s throughout; a writer that is no task’s, or another task’s, clears the file’s history.
The pause takes each running writer of the file that started no other running writer of it, walking the process table’s parents.
Through `infinitary-load-axi` with the output redirected into a log, the wrapper’s shell, its supervisor and the payload’s shell hold the log too, but only the program below them, such as a follower relaying the log into itself, is paused.
The computer rereads the file’s holders before the pause and pauses nothing when a writer is missing from the process table, or a chosen writer is unnamed, stopped, reborn, the app or one of its parents, or a protected root itself.
A protected root, a Claude client or a page start’s shell, is never paused, but the commands it runs are paused like any task program.
An ambiguous inode, incomplete writer scan, steady tight disk, brief burst or unowned writer does not qualify.
The descriptor must match a file inside the owning task’s folders on the same mounted volume.
Only the task-relative path is sent home.
The local record keeps the birth stamp, process number, file and time, one record for each paused program.
The home records one task and Activity line and sends one `:floor` wake, without the process number.
The computer never continues a writer automatically, even when free space recovers.
The owning crewmate can verify its identity and explicitly continue or end it in a local shell.
After a pause, or an explicit continuation, another pause of the same file needs a fresh two-minute window.
An ordinary end request alone does not let a stopped process exit.
Closing the task checks the birth again, asks the writer to end, then continues it so it can exit.
The computer drops the pause record after the writer is gone and keeps the notice until the home acknowledges it.
The home acknowledges only notices it has recorded for the owning task.
A notice whose task is not yet known stays pending without delaying other notices in the same sample.

### A look for disk space

A move of the first mate that lacks disk space on either computer offers Look for space to free under its line while Computer cleanup is enabled (`docs/devices.md`, "The Ready list").
The press is the captain's yes to one read-only look on that computer on their plan's allowance, so the first mate asks nothing first: it starts one no-project look there with the bundled `disk-cleanup` skill, or steers a disk look already open there, with the free, needed and short figures in its brief.
The look reads names and sizes only, the app's own folders by part and task first, then the home folder from its largest folders down, skipping the places macOS guards and reporting them as not measured.
It offers finished tasks' leftovers, recommended, and files a tool makes again, never recommended; anything else large with no established owner, the first mate's record, open tasks' files and personal files are named, never offered.
It deletes only the captain's explicit picks, after reading each owner's status again and checking the folder is the one it measured, and then measures the free space again against the short figure.

## A quiet run

A running run whose processes use almost no processor for 10 minutes while another run waits in its line wakes its task's crewmate once (INF-11418, the captain's "the stuck-run wake").
The line measures each running run's quiet stretch from its group's processor time in each process table: the stretch goes on while the group's processes together used at most `QUIET_CPU` (5 percent of one processor, `src/core/placed/quietStretch.ts`) on average since it began, and begins again at the reading where they used more.
A process new since the last table counts all the processor time it ever used, a run whose program exited has no stretch, and a group with a process whose processor time could not be read has none, since not knowing is not quiet.
A stretch begins only once the group has been seen working: its processes had used at least `WORKED_TOTAL_MS` (5 seconds) in all at the first table the line reads them in, as after a restart, or used more than `QUIET_CPU` between two tables.
A run that holds its place with a placeholder program while its work runs in another process group, as a listed command may ("A listed command"), never works in its own group and so is never quiet; nor is a run that used under 5 seconds before the line first read it and nothing since.
The stretch lives in memory, so a restart starts it again, and it rides the run as `quietMs`.
The home reads it from the resource feed (`QuietRun`, `src/core/placed/quietRun.ts`): once a fresh line reading shows a running run quiet for `QUIET_RUN_BOUND_MS` (10 minutes) and at least one run waiting there, the run's open or active task hears a `heavy-run-quiet` wake through its own lane, once per run, remembered across restarts by `heavy-run-quiet:<computer or home>:<hold>`.
It names the computer, the run's hold, its declaration, how long it has been quiet and has run, and how many runs wait, and tells the crewmate to cancel the run with its own command if its program is stuck, or leave it if it is still working.
It only informs: the line never ends, pauses or slows a run, and a run waiting on the network is told the same.

## A whole group's lifetime

A reservation belongs to the whole process group, not the requesting HTTP connection, model turn or group leader.
The line checks group existence without sending a terminating or scheduling signal; a run takes one from the app only through its task's own `cancel` ("Cancelling a run") or, once the task has closed, the sweep of programs that still hold its folders ([Leftover programs](leftover-programs.md)).
A completed process-table reading also detects an ended group or a reused group identifier with a different birth stamp.
A reading that began before a hold's wrapper last asked proves nothing about that group, since the wrapper was alive when it asked: the sampler hands the line its table only after reading working folders and memory, so a wrapper can start, ask and be admitted in between, and such a table neither ends that hold nor marks its program exited (INF-12524).
The line releases a declaration only after the registered group ends.
A group whose every remaining process has exited has ended: those zombies run nothing, and they stay listed only while a parent outside the group that never collects their exit status lives on (#1139).
A descendant that survives its leader therefore keeps its hold and explicit task attribution, including after an app restart.
The group leader is the supervisor that ran the admitted program, so a readable process table without that leader, or with it exited, means the program has ended (INF-2570).
From then on the hold reserves nothing beyond what its surviving processes measurably use, which the reading already includes: no processor startup charge, no declared memory, and it no longer counts as an admitted run for the lone-run exception.
Such a run carries `processesLeft`, how many living processes the newest readable table listed in its group, so the bare command and the task's Run row say its program ended and how many processes it left (`load-processes-left.md`).
Until the first reading after a restart, a restored hold keeps its full declaration.

A waiting run whose caller has gone leaves the line (INF-2570).
At its first claim the line records the waiting wrapper's parent process and birth stamp, unless that parent is the system's first process.
When a readable table shows that parent ended, changed birth stamp, or the wrapper now has another parent, the line removes the waiting hold and refuses that wrapper's next claim, which ends it.
A running group keeps its hold whatever becomes of its caller, and a hold saved without a caller learns it from the next claim of a wrapper whose parent is still alive.

A waiting run that leaves because its group or its caller ended keeps its place for `KEPT_PLACE_MS` (2 minutes), such as when a shell's time limit stopped its wrapper (INF-8949).
The next new claim from the same task with the same processors and memory within that time takes the kept place back: it rejoins ahead of every run that joined after it, keeps its first join time, so its wait counts on, and keeps its passing window's start if it was first in line.
A run that leaves for a task's move or because it can never fit keeps no place, and the kept places live in memory, so a restart drops them.
`ProcessRoots` registers group ownership separately from process roots, so an unrelated process that reuses the departed leader's PID cannot inherit its task attribution.

The line persists only the task id, request id, declaration, group id, birth stamp, waiting/running state, when the run joined the line, when it was admitted if known, optional verified payload identity and optional caller identity in its own `load/holds.json`, under the home or work data folder.
The join time is that computer's own wall clock in milliseconds, so a run's wait survives a restart.
It is additive: a hold saved without one takes the time the line first reads it after an update, saved once, and older code ignores the field.
Only that join-time save is best-effort: when it fails, the restored holds still show and the time is saved with the line's next change, while a failure to save any change to the holds themselves still stops the line as before.
It writes before answering admission and refuses admissions when its saved state cannot be read or written.
A failed declaration store leaves independent measured Use available and marks last-known declarations unavailable, never ended.
It stores no command, arguments, environment or credentials.
Legacy holds without verified launch evidence keep their processor declarations until the group ends.
Restored verified launches retain their startup charge until a current-lifetime interval covers the restart boundary; saved monotonic times are never compared across restarts.
Older code ignores the additive launch field and restores the full declaration conservatively.
Disposal ends observation, not running work, and leaves the saved reservations for restart reconciliation.

Processes that escape the group, including work a system service starts, cannot be contained or attributed by a process-group reservation.
The caller includes that work's needs in its declaration and keeps the wrapped run alive until it finishes.
This project's local virtual Macs borrow a virtual place through `borrow-virtual-mac` instead (`docs/testing.md`, "A virtual Mac as a runner").
Their phone and journey gates reuse `BORROWED_PLACE` and do not ask this load line; the virtual Mac appears here only as measured load.
Programs that never declare a run stay visible through measured resource use; the app does not pretend to contain them.

## Cancelling a run

`infinitary-load-axi cancel <id>` stops one of the task's own runs, waiting or running, by the id the bare command lists.
The app finds the hold only among the asking task's runs: a hold of another task answers exactly as one that does not exist, so a task can never stop, or learn of, another task's run.
It reads the process table first and never signals a group whose leader carries another birth stamp than the saved one, a reused process number; a group whose leader has ended but whose other processes live on still takes the signals, since its number cannot have been reused while the group exists, and a group that already ended just leaves the line.
A group the table lists with exited processes alone has already ended and takes no signal (#1139).
The whole group takes a termination signal, and a kill if a process in it still lives after `CANCEL_GRACE_MS` (5 seconds).
Signals cannot tell a group of zombies alone from a living one: a Mac refuses any signal to it with EPERM, as it does for a group holding another user's process, and Linux answers signal zero for it as for a living group.
So a cancel whose signal is refused, or whose group still answers when a wait ends, reads the process table again, and a group with no living process there has ended.
Windows has no signals: the termination ends every program in the run's job with status 143 except its leader, the wrapper, and the kill ends the whole job.
A running run's wrapper then exits with its program's status 143 itself, and its outer wrapper prints the ended line.
Git Bash starts that wrapper from a stand-in program outside the job, which reports a wrapper ended from outside as exiting 0, so ending the leader at once would leave the outer wrapper unable to say the run was cancelled.
A waiting wrapper has no program: one the termination catches between requests asks the line again, prints the refusal saying its task cancelled the run and its program never started, and exits with that refusal's status, so its outer wrapper prints no ended line; one caught during a request exits with that request's status 143, and its outer wrapper prints the ended line for a run that waited.
The cancelled run leaves the line and keeps no place in it, and the answer says whether its program had started and which signal ended it.
While its task is open this is the only path by which the app stops a run: the line itself never kills, pauses or slows running work.

The same `cancel` takes one of the task's own background jobs, by the eight-character id its shell answered when the command became a job; a run's id is a whole UUID, so the two never meet (`JOB_ID`, `src/core/jobs/jobManager.ts`).
A Pi crewmate's job receipt names the command when its shell has the load command, and a timed wait's steer about a still-running job names the job's id and the cancel; a Claude client's background work, which the job manager never runs, is named by neither.
The job manager, on the computer whose shell runs the job, finds it only among the asking task's jobs: another task's job, or one that already ended, answers as no job, so a task never stops or learns of another's.
The job's own process group takes a termination signal, and so does each group a program under the job's shell leads, read from the process table before the signal: a heavy run that took its own place, such as a gate that places itself, runs in a group of its own that the job's signal alone never reaches.
Whatever is left of those groups after `JOB_STOP_GRACE_MS` (5 seconds) is killed, except a group whose leader's number now carries another birth stamp; on Windows `taskkill` ends the job's whole tree by its parents instead.
A heavy run ended this way leaves the line as its group ends.
The job's end still wakes its owner once, marked as its own stop (`stopped: owner`, `job-stopped-by-owner.md` across computers), and its wake says the crewmate stopped it.

The bare command prints the app's view of the task's runs and then, for each run, its command and folder.
For a running run whose program ended while processes it left still run, its help first names how many and the `cancel` that stops them, since the run keeps its place until they end.
Those two are read in the crewmate's own shell from the run's group leader (the waiting wrapper or the running supervisor), only for groups the app names as this task's, so the program and its arguments still never cross the task channel.
They read as unknown where the leader cannot be read.

A crewmate stopping a run by its command text (`pkill -f`) or by a process number read from a process list also stops other tasks' runs whose commands match, so the served load guidance names `cancel` as the only way to stop one.
When a hangup, interrupt, quit, termination or kill signal ends a run, from `cancel` or any other program, the outer wrapper prints one `ended:` line on standard error naming the signal and whether the run's program had started or the run was still waiting in line.
The admitted group sends its outer wrapper a USR1 signal just before its program starts, which is how the outer wrapper knows; it leaves nothing on disk, so a wrapper killed outright leaves nothing behind.
The program starts only once the outer wrapper answers with a WINCH signal (INF-10840).
Bash runs a trap in its `wait` builtin by jumping out of its bookkeeping of ended children, so a USR1 still pending as that wait reaps a quick run would lose the program's exit status, and the run would end 255 or 127 although its program passed; a busy computer that leaves the outer wrapper unscheduled between the signal and the program's end makes that happen.
The group waits for the answer in short foreground pauses rather than in `wait`, since bash 3.2 can crash when a trap ends a `wait` just as it begins.
An outer wrapper that ends, or gives no answer for about ten seconds, lets the program start without one, and WINCH is ignored by default, so an answer that comes after the program started changes nothing.
A program's own crash or broken pipe is its own exit status and prints nothing.

## A task that moves

While a task's move to another computer waits for its safe pause ([Running work for another Mac](helper.md), "A safe pause"), the line on the computer it leaves takes that task's waiting runs out and refuses its claims.
Nothing has started in a waiting run, so nothing is stopped: the hold leaves at the line's next pass, and the journal records the release and why.
Once that computer's line has the move, the wrapper's next claim, within its two-second cadence, is refused before any program starts, and the wrapper ends saying that nothing ran and that the crewmate should end its turn and run the command again once the task continues on the other computer.
A run the line has saved as running but whose wrapper has not yet been told it may start leaves the same way, since its program has not started either.
A run whose wrapper was told to start, including one restored as running after a restart, keeps its place, and the move still waits for it to finish.
A claim while the process table is unreadable is refused too, also when the move arrives during that read, since a moving task's claim is never granted whatever the table says.
Cancelling the move lets the task's claims in again.
A move that waits for the task's own independent review leaves its runs in the line until the review closes, since the review may need the crewmate's next runs and each would otherwise wait on the other (`movingOffLine`, `src/core/tasks/movingOffLine.ts`); the move still waits for the turn and commands those runs belong to.
The home's own line reads the task's move from its record; a computer that runs work reads the home's list of tasks moving off it from the `moving` field of the `inf:computer:load` order, beside the overrides.
The home sends that order at once when a move is asked for or cancelled, beside any round already on its way, rather than at its next two-second round.
That computer's claims follow the new list from when its line answers the order.
A move or a cancel counts only once that line answered an order sent after it, one listing the task as moving or, while its review is open, leaving it out (`ComputerLoads.confirm`, `SourceConfirmations`), so a computer that is slow or does not answer never looks as if it had the change.
Until then the answer to the move or the cancel says that computer has not confirmed it yet, and the task's record keeps it unconfirmed, so a restart asks that line again.
A move is written unconfirmed before anything reads it, and it does not look for its safe pause before that answer, at a turn's end, a command's exit or the shared tick alike; its footer says it moves once that computer confirms it.
So a run the line granted just before it had the move is read as running, and the move waits for it.
A cancel keeps the task's messages waiting until that answer; its footer and its timeline say the cancel is asked, not done, and the timeline adds that computer's confirmation once it comes; then what waited reaches the crewmate, so a run it starts on hearing it is not refused.
An answer settles only the move or cancel it was asked for: a cancel's late answer after the move was asked again brings nothing, the cancel's own answer says the move asked again stands, and that move waits for its own answer.
The two-second rounds keep carrying the change until that computer answers.
A move off a computer out of reach does not wait for an answer, since it leaves that computer as it is ([Running work for another Mac](helper.md)); if that computer is back before the move crosses, the move takes everything there and waits for that computer's answer first.
Such a move is on no list that computer reads, so its cancel counts at once, unless it replaced a move or an unconfirmed cancel that computer may still list (`ComputerMove.listed`); any other move's cancel waits for that computer's answer even while it is out of reach, since it may already have the move, and counts once that computer is back and answers.
A computer without that field ignores it, and a move off it waits for its waiting runs as before.

## On Windows

Windows has no process groups, so the app makes a named Windows job object stand in for each one (`WindowsJobs` in `src/core/placed/windowsProcesses.ts`).
The launcher runs under Git Bash, which numbers its programs itself, so it reads its Windows process number from `/proc/$$/winpid` and claims with that.
At the first claim the app makes the waiting wrapper lead a job of its own, named after the wrapper's number and birth stamp, and puts in it the programs the wrapper already started.
No program in the job may leave it, because Git Bash's programs leave every job that allows it, so a program the payload starts stays in it after its parent ends.
A program's group in the process table is the leader of the smallest job the app keeps that lists it, and 0 when none does.
A job is alive while it lists a living program; after a restart the app reopens a saved hold's job by its name, and one it cannot open has ended.
A crewmate's Pi shell starts detached, outside the job the app's process library puts its other children in, which would end every program in it when the app exits, so a run and a program a command left running outlive the app as they do on a Mac.
After admission the wrapper runs the payload as its child and exits with its status, with no native supervisor and no launch receipt.
It does not exec it: Git Bash's exec of one of its own programs, such as a script, ends the leader's Windows process, which the app reads as the run's end, so the leader lives exactly as long as the payload.
Windows may give an ended leader's number to a new program while its job still holds one; the app then keeps that job as the number's group and makes no new job under it, so the new program leads none.
The process table, birth stamps (`win:` and the creation time in 100-nanosecond ticks), processor time and resident memory come from the system itself, never from a program the app starts.
Windows keeps a program's parent number after the parent ends and may give that number to a newer program, so a parent missing from the table or born after its child reads as no parent.
The leader is started by an exec that Git Bash makes a new Windows program, so it reads as having no parent; the wrapper names its caller instead, the outer wrapper's Windows number from `/proc/$PPID/winpid`, as `claim --caller`.
The app takes a named caller only for a leader with no parent it can read, records it with its birth stamp, and takes the waiting run out of the line when that program ends, as it does on Mac and Linux.

The memory reading (`readResourceMemory` in `src/main/host/resourceMemory.ts`) finds the WSL 2 machine by name in the same system process table, as the one program called `vmmemWSL`; none or more than one, such as another account's machine, gives no machine figures, and the older inbox WSL's shared `vmmem` is left as it was.
Only while this computer's line holds a run, waiting or running, does it read Linux's `MemTotal` and `MemAvailable` inside the machine: `wsl.exe --list --running --quiet`, then `wsl.exe --distribution <first listed> --exec cat /proc/meminfo`, each within one second, started with the sample so it adds no time.
It never calls `wsl.exe` while the line is empty, so an idle machine stops after WSL's own idle timeout as it would without the app, and it reads only a distribution that is already running, so it never starts WSL.
A failed or slow read, or a `MemTotal` not below installed memory (a WSL 1 distribution reads Windows' own memory), leaves Linux's figures out and the reading counts as before.

## The journal

Beside its saved holds the line appends one JSON line per event to `load/journal.jsonl`, with the wall-clock time, task id, hold and declaration.
Each line about a run whose task priority is not normal names it (`priority`).
It records a run joining the line and how many runs wait ahead of it, each admission with the capacity it compared against and its basis (measured capacity, installed memory for a lone run, or a recorded override) and, for a run that passed the first in line, that run's hold, a blocked front with that capacity and which passing rule applied (`window` while smaller runs may pass, `closed` after `PASSING_WINDOW_MS`) or a null capacity and the pressure level, an admission that lapsed uncollected, a program that exited with its leftovers' resident memory and its peak so far, each release and why, a running run's release with its peak (`peakBytes` and `readings`, or `readings: 0` when no reading measured it), and each refused claim and its words.
A blocked front is written when the front, its reason or its passing rule changes, not on every two-second pass.
The file keeps its newest lines within `JOURNAL_MAX_BYTES`; the oldest half drops.
The journal is a record for reading later: a failed write never changes admission, and the saved holds stay the truth.
It stores no command, arguments, environment, process identity or credentials.

## A run that ended

When a run leaves its line, the line keeps what the task's time needs of it in `load/ended.json` beside its saved holds, built by one function on every computer, the home's own included (`lineEndedOf` and `endedRunOf` in `src/core/placed/loadEnded.ts`), on Mac, Linux and Windows alike.
It keeps the task, the run's id, how it left, its declared processors and memory, its peak (`peakBytes` and `readings`, as its release entry writes them), and when it joined, was admitted and left on that computer's own clock; never its command, arguments, environment or process.
How it left is `released` when its group ended after its wrapper was told to start it, `cancelled` when its task cancelled it, `left` when it left before its wrapper was told to start it (its caller or group ended, or its task moved, while it waited or before its wrapper collected its admission), `lapsed` when it left while its admission had lapsed uncollected, and `refused` when it could never fit its computer.
An admission no wrapper collected never ran, so only a run whose wrapper was told to start keeps an admission time.
The file keeps at most `ENDED_KEPT_MAX` (1,000) runs, oldest dropping first, so a home that never keeps them, such as one on an older app, cannot grow it for good; its save is best-effort like the journal's.

Each answer to an order that names what the home kept (`endedKept`, empty or not) carries up to `ENDED_PER_ANSWER` (100) of them, oldest first, as lengths read when it answers: how long ago it ended, how long it waited, and how long it ran (`ended`, `load-ended-runs.md`).
The home places each on its own clock from when the answer arrived, so no two computers' clocks are compared (`keptLoadRunOf`, `src/core/tasks/keptLoadRuns.ts`), and keeps it on its task through the task record's writer (`TaskService.keepLoadRuns`) as a host note whose `ref` names the run and whose `data.heavyRun` holds the facts and the computer, null for the home's own.
That note is timeline evidence, never a row of Activity or a feed line, and `journal: true` keeps compaction from folding it.
A run its task already holds is not kept again, so a run answered twice, late or after a restart is kept once.
The next order names the runs the home kept, or whose task it does not have (`endedKept`), and that line drops them; a run the home failed to keep is named nowhere and comes again in the next answer.
The home's own line hands its ended runs to the same keeper on each two-second pass (`ComputerLoads.refresh`).
An older computer answers no `ended` list, so the home keeps nothing from it; an older home sends no `endedKept`, so the computer answers no runs to it and keeps them for a home that will keep them.
The task's Timeline reads each kept run's wait and run ([Task record](task-record.md), "Where a task's time went").

## What the task shows

The task record keeps measured Use unchanged and adds a separate Run row for its declared runs.
Waiting says which computer, why it is waiting, and the declared processor and memory amounts.
A run behind others says how many runs wait ahead of it, including later runs that are more urgent or whose task holds less; running runs are not counted.
A waiting run whose task is not normal says so first: urgent, high priority or low priority (`priority` on the run, present only when it is not 2); the waiting wrapper prints the same `priority` number to the crewmate, and the first mate's `line-wait` wake carries it in its facts.
A waiting run says how long it has waited in whole minutes, or under a minute.
Every run carries its age (`ageMs`), the milliseconds since it joined, which the computer that owns the line computes from its own saved join time, so no two computers' clocks are compared.
A running hold also carries `runningMs`, the milliseconds since admission, when that time was saved, and `quietMs`, its quiet stretch ("A quiet run"), when its processor time is read.
The age, the quiet stretch and the free room of the run first in line move with every reading, so neither the feed's push on a task change nor the home's presentation counts a difference in them alone as runs that moved (`loadRunsKey`); the feed's two-second push still carries both to the task record.
The first mate's crew line names a task's run waiting in its computer's line from a fresh reading: which computer, how many runs wait ahead, and when it joined (`line_wait`); `crew_status` says the same with the owner's latest time waited (`line`).
The join time is placed on the first mate's own clock from the owner's age and holds still while later estimates land within a minute of it, and a farther estimate replaces it; an age no date can place leaves `line_wait` out.
The run first in line, when it waits for room, says how many processors and how much memory are free, from the room the line last compared it with (`free` on the run); the waiting wrapper prints the same room to the crewmate.
A waiting run whose ask is more than half of what this computer gives one run with nothing else running (80 percent of its processors, or installed memory less the margin) gets a warning in its claim answer, which the waiting wrapper prints to the crewmate (`large` on the claim answer, worded by `loadLargeWords` in `src/core/placed/loadWords.ts`, INF-10863).
Such a run starts only when the line is nearly empty, and once its passing window ends nothing starts behind it, so the warning names its ask against that room and tells the crewmate it may cancel the run and ask again for less, at the end of the line.
It is a warning, not a cap: only the crewmate knows whether its program can use fewer workers, and the line admits the run as before.
Running shows the same declaration with its admitted state; it never calls that declaration measured use.
A running run whose program ended while processes it left live on says so and how many are left (`processesLeft`) in place of Running.
A lost connection preserves explicitly unavailable last-known run state instead of implying the run ended.
The row adds no control or task status.
Living declarations count as background work for the existing task witness, even after the requesting shell exits; a remote declaration must still have fresh contact.

The optional load facts ride the existing computer-resource view and its two-second feed.
The authenticated `inf:computer:load` order carries only already-recorded overrides, the tasks moving off that computer ("A task that moves"), the priority of each open or active task placed on that computer that is not normal (`priorities`, by task id), so a task's first run there is ranked when it asks, and the ended runs the home kept (`endedKept`, "A run that ended"); it returns line facts and the runs that ended there, never process identities or commands.
The home reads those priorities from the task record and sends the order again as soon as a write changes one of them.
A computer without this change reads past `priorities` and keeps arrival order; a home without it sends none, so every run there is normal.
The home reads standing overrides through `TaskService.passingOverridesForComputer`, seeking only non-null permission overrides and joining their execution computer and evidence head by task id, without composing task records.
Closed tasks remain eligible because a declared process group can survive its task closing; `overridePasses` retains the recorded hold and version scope.
Every computer that takes work runs the home's contract major, so the home asks each one for its load and grants it the load capability.
The iPhone and iPad app retains its existing surface and ignores these optional facts.

## Checks

`src/core/placed/loadLine.integration.test.ts` runs real native wrappers through the task channel with a recorded ordinary-use Mac reading and explicitly supplied pressure states.
It exercises queue order, a fitting run passing a blocked first in line only during its window, the room the first in line prints, the minutes a waiting wrapper prints, the warning a waiting wrapper with a large ask prints, a run too big for its computer refused at once, unchanged streams and exit status, pressure admission, unknown and stale readings, interrupted claim commands retaining their identity and hold, revoked waiters, surviving descendants, restart restoration, failed state writes, nested demands, an outer hold kept through a process-table reading older than its admission so its nested run rides it, recorded overrides, and an urgent run that joined later starting first with its wrapper naming its priority while no less urgent run passes it.
`src/core/axi/channel.test.ts` checks the launcher's transport-timeout classification and that an interrupted non-load action remains terminal rather than gaining retry permission.
`src/core/placed/loadEnded.test.ts` covers a run that ended: what the line keeps of each way it leaves, the lengths it answers on its own clock, the home placing them on its own, and the file's bound.
`src/core/tasks/keptLoadRuns.bounded.test.ts` checks on the real line, home receiver and task writer that every run that ends is kept on its task exactly once, in every order of answers, lost answers, lost orders and restarts up to its bound.
`tests/e2e/task-heavy-run-kept.spec.ts` walks it in the app: a run on the first mate's computer kept once with no command, read on the Timeline tab as Checks and Waiting in line and still there after a restart, and a run that ended on a joined computer before its app started, kept once that computer is in reach and gone from its saved list.
`src/core/placed/loadLine.test.ts` covers how long a run has waited, read at the home as its owner counted it, and its join time across a restart, an update and a failed save, an exited program's reservation dropping to its leftovers' use, a bounded check that a waiting or running run leaves the line once its group holds exited processes alone, in every leader and group state up to two other processes, with how many living processes a run whose program ended left and its words, a waiter whose caller ended leaving the line, a run admitted after a reading began staying through that reading with its nested claim riding it, and the journal's entries and size.
`src/core/placed/loadLineOrder.test.ts` covers the line's order: a run too big for its computer refused and released, the warning a waiting run asking over half of an empty computer gets and its words, the 5-minute passing window and its journal entry, its bound under a stream of small runs, runs starting by priority with a less urgent run never passing and a put-back first in line keeping its window time, a seeded property check of the ordering rules with generated priorities and priority changes, the run whose task holds the least starting first and passing the first in line only for a task holding no more, with a seeded property check of that order over generated arrivals of several runs per task, ends, readings, measured memory above declarations and clocks, what "ahead" counts, and a dropped wait's place.
`src/core/placed/quietRun.test.ts` covers a running run's quiet stretch from recorded process tables, beginning again when its processes work and absent while their processor time cannot be read, and the crewmate's one wake with what the run holds and how many wait, only while another run waits, never for a closed task or a run its lane already heard.
`src/core/placed/computerLoads.test.ts` covers the priorities the home sends a computer, those of its placed tasks not at normal, the order sent again when one changes, a low task's first run there never passing a normal first in line, no new window after a restart once the home's order arrives, a priority written to the task record reordering the home's own line at once, and a work computer's line ranking by them while an order without them keeps arrival order.
`src/core/placed/uncollectedAdmissions.test.ts` covers an admission no claim collected: it lapses at two minutes and the run behind it starts, and it rejoins in its place on its wrapper's verified claim; it checks every order of five events (a reading, a timer pass, a verified claim, a claim on an unreadable table, two minutes passing and a restart) on the real line against three rules: a run its wrapper may have been told to start stays running, an uncollected admission stops counting at a pass two minutes after it, and a lapsed run waits until its wrapper's verified claim.
`src/core/placed/loadCancel.test.ts` checks on the real line that only a run's own task can cancel or list it, every asking task against every hold, and that a cancelled waiting run keeps no place and its wrapper cannot join again, in every order of the sampler's pass and a held claim; it also covers the kill after the grace, a group that outlives the kill, a run that ends while its cancel reads the table, a reused process number, which is never signalled, and a bounded check that a cancel signals a group only while a process in it lives and the run leaves, in every leader and group state up to two other processes, with Mac and Linux signal answers, and a Mac refusal over another user's living process still refusing.
`src/core/placed/loadOwnPlace.integration.test.ts` runs the real wrapper through the task channel in a working copy whose settings file lists one of its scripts, and checks that the listed script starts at once from a folder inside it with no hold or journal entry, keeping its output and exit status, while an unlisted program and a project listing none still take a hold.
`src/core/placed/loadPeak.test.ts` checks on the real line that the peak a wrapper reads is the one its release entry writes, in every order of readings, the program's end, the request and the group's end, that a run no reading measured says so, and that a cancelled run's release keeps the cancel as its reason when the request sees its group end first; `src/core/placed/loadPeak.integration.test.ts` runs real native wrappers through the task channel with real process readings and checks the end line after the program's output and its release entry.
`src/core/placed/loadCancel.integration.test.ts` runs real native wrappers through the task channel: each task's listing shows only its own runs with their commands and folders, another task's cancel is refused, its own cancel stops a waiting and a running run with the ended line each, and a real `pkill -f` prints the ended line; with a real keeper outside a run's group that never collects the processes it moves there, a run whose group holds only zombies when its program ends leaves the line with its peak, and a run whose program left a living process says so in its end line and listing and its cancel ends it.
`tests/windows/powershellAxiCheck.ts`, from the installed Windows check, cancels a run in each PowerShell after listing it and expects exit status 143 with the ended line, then the line saying the peak was not measured beside its declaration, since the check feeds the line readings without a process table.
`src/core/placed/processResources.test.ts` exercises declared-group attribution, PID reuse and explicit nested roots using recorded process metadata.
`src/core/placed/windowsProcesses.integration.test.ts` runs only on Windows: it reads the real process table, connection table and working folders, keeps a job's programs after its leader ends, and runs a heavy run through the real launcher under Git Bash to its exit status.
This project's own local phone gate and journey runs declare their runs through this command (`docs/testing.md`, "A local heavy run's place").
