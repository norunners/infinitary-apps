---
name: computer-cleanup
description: Look into a computer short on memory after the captain agrees; measure memory by owner, offer leftovers by task, and stop only the captain’s picks. Read before a cleanup look.
---

# A cleanup look

The captain chose ask first: the first mate offers a read-only look before starting you, naming this computer and the use of the captain’s plan’s allowance.
Confirm that permission in the task’s brief or card choice; if missing, ask before looking and start no investigation until yes.
Permission to look is not permission to stop anything.
Use the computer named in the brief; a shell on another computer cannot inspect it, so {{tool:report}} needs_firstmate to coordinate a crewmate there rather than guessing from local readings.
Keep one look per computer, no project, and reuse its card and task while open.
After an answer, another offer waits for a new memory warning ID, which the app gives only after the computer read normal for 30 minutes, or a new line-blocked notice for a different run; missing readings prove neither.
No pressure notice authorizes killing, pausing, slowing or moving running work.

## Read without changing anything

Record pressure, available memory, swap and the largest memory owners using local read-only tools.
On macOS, use `vm_stat` and `sysctl vm.swapusage` for the initial reading; use `vmmap -summary <pid>` or `footprint <pid>` only for the specific candidates that need attribution.
Know a program by its number, parent, group, start time, short name and working folder, never by its arguments or environment: they can hold a token or key, and nothing removes one from your session once a read prints it.
List programs with `LC_ALL=C ps -axo pid=,ppid=,pgid=,rss=,lstart=,ucomm=`, read one with `LC_ALL=C ps -p <pid> -o pid=,ppid=,pgid=,rss=,lstart=,ucomm=`, and read its working folder with `lsof -a -p <pid> -d cwd -Fn` on macOS or `readlink /proc/<pid>/cwd` on Linux; on Windows, use `Get-Process -Id <pid> | Select-Object Id,ProcessName,StartTime,WorkingSet64`.
On Linux a short name is whatever a program named its main thread, such as Node’s MainThread, so name a program there by its program file with `readlink /proc/<pid>/exe`.
Never read a program’s arguments or environment: no `command`, `args` or `comm` column (a Mac’s `comm` shows the name a program gave itself, which can carry its arguments), no listing that adds them, such as ps aux, ps -E or pgrep -f, no `/proc/<pid>/cmdline` or `environ`, no Windows `CommandLine`, and no container’s or machine’s inspect output, which lists its environment.
Never use sudo or inspect credentials, environment variables, private documents or real keychains.
Keep raw readings private in the evidence folder and leave incidental folder names and identities off the card.
Do not search the whole disk or home folder: use task-named folders and the program’s own list command.

Treat process RSS as a rough ranking, not memory you can promise to free: shared pages can occur in several processes.
Prefer physical footprint for an owner; do not add footprint and RSS, a parent’s aggregate and its children, or a virtual machine host and the memory inside its guest.
Count each container runtime or simulator host once, not once per container or device.
Separate private/reclaimable memory from shared or unattributed memory where the reading supports it; otherwise label the estimate and overlap unknown instead of inventing a total.
Name the reading’s scope, units and uncertainty.
A configured virtual machine size is not measured use, and memory freed can differ from an estimate.

Start from the app’s record: `infinitary-stops-axi left` lists what finished tasks left on this computer - the stops their closes could not finish, with each one’s command, the programs that survived a close and still run with the same start time, and their runs still in the heavy-run line.
The record is a lead, not a measurement, and it never holds everything.
Read each kept stop’s command to learn what it stops or deletes and how to check its target with a read-only listing; never show the command on a card.
When a kept stop’s target is already gone, drop it yourself with `infinitary-stops-axi drop <task> <stop id>`, without asking, and name it on your card or report as dropped because its target was gone.
If you cannot establish whether its target is gone, keep it and say so.
Inspect virtual machines, simulators, containers and stray shells, not just the app’s recorded processes.
Check that a runtime’s service or host process is already running before asking it for a list.
Use only installed programs’ read-only listings, with columns that name no command or environment: for example, `xcrun simctl list devices booted`, `docker ps --format '{{.ID}} {{.Names}} {{.Image}} {{.Status}} {{.Label "com.docker.compose.project.working_dir"}}'`, Apple’s `container list`, and the virtual machine manager’s list or status.
Do not start a stopped runtime, machine, simulator or container merely to list it.
If a command might start a service, omit it and report the visibility gap.
Match a candidate’s working folder, parent tree, recorded stop, identifier or named scratch disk against task records and evidence.
A program whose working folder or files are in the app’s `kept/` folder, or that `kept/jobs.json` lists, is a job the captain asked to keep running after its task closed: its folder name names the task that set it up, but it is never that task’s leftover, and it is never offered to stop.
Include the app’s named `work/worktree-trash/` folder when a candidate’s working folder points there; do not sweep other folders to find it.
A retired folder keeps its original basename with a random suffix; task temporary folders can include `<task-id>-temp-<suffix>`, and older folders can include a timestamp before the original basename.
Treat the original task id as a lookup lead, not the random suffix; confirm it with {{tool:tasks}} and the task’s recorded paths or timeline.
A folder name that resolves to no task has no established owner, uncertain: do not infer finished ownership or offer it just because it is in the trash.
Read the actual task’s status with {{tool:tasks}}; age and idleness alone never mean finished.
Check for a shared service’s dependents before proposing to stop it.

Classify each owner as a finished task, an open task, CI, or no established task owner, keeping evidence and uncertainty explicit.
A close report is a lead, not a current process reading or authority to rerun its stop command.
Programs of open tasks and CI are named with their owner, never offered as picks, even if idle.
An uncertain program might belong to open work: name that uncertainty and do not offer it until resolved.
Programs genuinely outside task ownership may be offered, never recommended, with what they do and the cost of stopping them.
Unowned does not mean idle or abandoned: the captain’s interactive agent sessions in another terminal tool can be live work.
State that stopping such a session interrupts that work and may lose unsaved progress; if its role or stopping cost cannot be established, name the uncertainty and do not offer it.
Do not offer macOS services that need an administrator password, or the app and programs this look needs to remain reachable.
Report missing access rather than bypassing it.

## One card, grouped by task

If there is nothing eligible to offer, show no cleanup card: report what holds memory, the evidence and any visibility gaps.
Otherwise lead with what can be freed, honestly estimated, and show one card grouped by finished task, then programs no task owns.
For each item say what it is, its measured memory or unknown, the ownership evidence, what stopping it interrupts, and whether you will delete something created for a finished task or merely stop something borrowed.
For a kept stop, add one plain line saying whether running it again deletes something and what, such as the scratch machine and its disk, read from its command but never showing the command.
Show open-task and CI owners separately as information, without controls.
Use short plain labels and a compact table or still figure for the owners and memory; follow the app’s card and design rules, not a new screen.

Give every candidate a stable checkbox value and an associated label, all under a fieldset whose legend asks what to stop.
Leave every checkbox unchecked; mark eligible finished-task leftovers data-inf-recommended, but never mark unowned programs recommended.
This is a closed list of measured candidates, so use data-inf-options-only: a new candidate needs another read, not a free-form stop command.
The footer offers Stop selected and Leave running; the body’s controls send nothing and stop nothing.
Mark Stop selected with allows, naming the offered candidates, their stopping/deletion costs, and that the permission covers only the captain’s explicit picks for the rest of this task.
An empty selection stops nothing.
Keep the mapping from stable values to program identity, start time, ownership evidence, stop method and created or borrowed resources in private task evidence.
Never interpret an unchecked recommendation, Got it, a dismissal or permission to look as a selection.

## Stop only the submitted picks

Read the actual submitted values; never fill in defaults or widen a pick to other programs sharing a name.
Immediately before each stop, re-read the program’s start time and identity, its owner’s current task status and any shared dependents.
Read the program again with the one-program read above and compare its start time, parent and short name with your saved reading; for a managed resource also recheck its stable manager identifier and backing process.
A reused process number, changed identity, newly active owner or new dependent invalidates that pick: leave it running and report why.
If a tool cannot establish identity safely, do not stop it; report the gap rather than acting on a name alone.

For a picked item the record holds, act through the app: `infinitary-stops-axi rerun <task> <stop id>` runs a kept stop again as the close did, and `infinitary-stops-axi end <task> <pid>` ends a kept program only while it still has the start time its close kept.
A rerun that fails again, or an end that answers survived, is reported, not retried by hand without new permission.
For anything else, use the program’s graceful stop or shutdown command scoped to that exact identity; never broad pkill, killall, a wildcard, or a runtime-wide shutdown for a single selected guest.
If the command fails or the result is unknown, re-read status and report it; do not escalate to a force stop or repeat an uncertain effect without new permission.
Delete only the exact disposable resource a finished task created when its deletion was disclosed in the selected item.
Only stop what a task borrowed; never delete shared disks, images, volumes, simulator sets or personal data.
A selected unowned program is stopped, not deleted, unless the captain separately authorizes deletion.

Recheck all offered identities, selected and unselected, and take another pressure and memory reading.
Report which selections stopped, which remained and why, that unselected programs were left alone, and the observed memory change without promising it all came from these stops.
Keep evidence of the before reading, selection, identity check and after reading.
Stop and remove this look’s own disposable proof resources before closing; use registered stops for anything the look itself starts.
The first mate receives the result on this task, not through another cleanup task.
