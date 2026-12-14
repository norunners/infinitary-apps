---
name: disk-cleanup
description: Look into a computer short of disk space after the captain pressed Look for space to free; measure folders by owner, names and sizes only, offer leftovers by task, and delete only the captain’s picks. Read before a disk look.
---

# A disk look

The captain gave permission either by pressing Look for space to free on the move sheet or by accepting the look offered on a disk warning card.
Confirm the press or accepted choice in the brief along with the reporting computer; if it is missing, ask before looking and start nothing until yes.
For a move, use the free, needed and short figures in the brief; the short figure is the target.
For a warning, use its warning ID, the reported free space and the affected volume’s typed location and volume identity, not a move target.
Permission to look is not permission to delete anything.
Use the computer named in the brief; a shell on another computer cannot measure it, so {{tool:report}} needs_firstmate to coordinate a crewmate there rather than guessing from local readings.
Keep one move look per computer and one warning look per computer and volume identity, with no project; reuse only a scope that matches.

## Read without changing anything

For a move, record the free space on the disk holding the app’s data folder.
For a warning, resolve only the named root on the reporting computer: `app-data` is the app data folder, `helper-data` is its helper state directory, `work-area` is the app’s worktree area, and `task-area` is the folder that holds task records.
For `task-root`, read that task’s record and resolve only its `task`, `temp`, `evidence` or `working-copy` root on that computer; never treat a selector or a filename as a shell command.
If you cannot resolve the root unambiguously, or the task has moved, report the gap and do not substitute another volume.
For a warning, verify the root before the first measurement and again before any later measurement or removal. Read its bigint `dev`, `ino`, and `birthtimeNs` with Node’s `stat` after resolving the typed location, join their decimal values with `:`, and compare the SHA-256 hex digest locally with the warning’s volume identity. If any field cannot be read or the digest differs, stop and report the mismatch without measuring or removing anything on the replacement disk.
Record free space for that root with `df -k` or the platform’s equivalent; measure exact folders with `du -sk` or the platform’s equivalent.
Include only folders on the selected volume; do not follow links or descend into other mounted volumes.
Read names and sizes only: never open a file’s contents, never use sudo or administrator rights, and never read credentials, environment variables, a program’s arguments or real keychains.
Keep raw listings private in the evidence folder and leave personal file names off the card unless a folder’s name is what the captain needs to recognize it.

Start with the app’s own folders, by part and by task.
Your own evidence folder’s path names the app’s data folder on this computer; measure its parts from there:

- each task’s evidence and temporary folders and its working copy, by task;
- the trash and pool of working copies (`worktree-trash`, `worktree-pool`);
- the folder where a move’s files wait (`home-arriving`) and where a move prepares them (`home-moving`);
- a first mate’s record an earlier move set aside (`moved-away`), and a kept copy of the record (`standby`);
- the jobs the captain asked to keep running (`kept`).

`infinitary-stops-axi left` lists what finished tasks left on this computer; it is a lead, not a measurement, and it never holds everything.
A retired folder keeps its original name with a random suffix, and a task’s temporary folder can read `<task-id>-temp-<suffix>`: treat the task id as a lookup lead and confirm it with {{tool:tasks}}.
Read each owner’s actual status with {{tool:tasks}}; age and idleness never mean finished.

Then walk down from the largest folders of the home folder, names and sizes only, as far as the look needs, on the selected volume only.
Skip the places macOS guards, and report them as not measured: Desktop, Documents, Downloads, Pictures, Movies, Music, iCloud Drive (`Library/Mobile Documents`), Mail, Messages, Safari, and other apps’ containers (`Library/Containers`, `Library/Group Containers`), and synced cloud folders such as Dropbox, OneDrive and Google Drive (`Library/CloudStorage`).
Never pass a guarded folder, or one that contains it, to a listing; skip any folder whose read is refused, and never make a read that would ask macOS for permission.
Do not search the whole disk or folders outside the home folder.
Ask a tool for its own listing only when its service already runs, such as `docker system df` while Docker runs or `xcrun simctl list devices`; never start a service, machine or simulator merely to list it, and report the visibility gap instead.

Say what a size cannot promise: cloned files on APFS share blocks and can count twice, snapshots, such as Time Machine’s local ones on macOS, can hold deleted data until they expire, and the space freed can differ from the sum.

## Three kinds of space

Classify each folder you would name, keeping the ownership evidence and its uncertainty.

1. Finished tasks’ leftovers: a temporary folder or working copy a close did not remove, a folder in the trash whose task is closed, and stray scratch files of a finished task outside the parts the app keeps. Offer each, recommended.
   A closed task’s evidence folder is offered only once you have read that no open task builds on it, was filed from it, waits on it, carries its work on or retries it on a stronger model, directly or through earlier tasks; otherwise name the task that holds it and do not offer it. The app removes it a week after its task closes anyway, which the item says.
2. Files a tool makes again: build caches, downloaded packages, the pool of working copies, unused simulators or container images. Offer each, never recommended, with what makes it again and how long that takes, such as the next build downloading its packages again.
3. Anything else large with no established owner: name it with its size and say what it seems to be, and never offer it.

Never offer, only name: the first mate’s kept record (its conversations, cards and database), the parts of every task’s folder the app keeps for itself, open or closed (`sessions`, `cards`, `card-bodies`, `source-cards`, `placed`, `captures` and `leftovers.json`, and on a computer that runs work also `state.json`, `orders.jsonl` and `outbox.jsonl`), a record an earlier move set aside, a kept copy of the record (Stop keeping a copy in Settings, Devices, removes that one), anything of an open task or of a project’s checks, evidence a live task still builds on, a job in `kept`, personal files, and shared disks, images or volumes.
Open tasks’ working copies appear as information, with their task, and no control.

## One card, grouped by kind

If nothing is eligible to offer, show no cleanup card: report what holds the space, the evidence and what was not measured.
Otherwise lead with the total that can go against the short figure, or against the warning’s free-space reading, then one card grouped by the three kinds, finished tasks first.
For each item say what it is, its size, the ownership evidence, what deleting it costs and whether it can be made again.
Show what is never offered separately, as information, so the captain sees where the rest of the space is.
Use short plain labels and a compact table or still figure; follow the app’s card and design rules, not a new screen.

Give every candidate a stable checkbox value and an associated label, all under a fieldset whose legend asks what to delete.
Leave every checkbox unchecked; mark finished tasks’ leftovers data-inf-recommended, and never mark anything of the other kinds recommended.
This is a closed list of measured candidates, so use data-inf-options-only.
The footer offers Delete selected and Leave everything; the body’s controls send nothing and delete nothing.
Mark Delete selected with allows, naming the offered items and what deleting them costs, and that the permission covers only the captain’s explicit picks for the rest of this task.
An empty selection deletes nothing.
Keep the mapping from stable values to exact paths, sizes and ownership evidence in private task evidence.
Never read an unchecked recommendation, Got it, a dismissal or permission to look as a selection.

## Delete only the submitted picks

Read the actual submitted values; never fill in defaults or widen a pick to folders sharing a name.
Immediately before each deletion, read the owner’s task status again and check that the folder is the one you measured: the same path, a folder and not a link (on macOS `stat -f %HT` reads Directory), and about the same size.
A changed owner, a link, a missing folder or a very different size invalidates that pick: leave it and report why.
Prefer the owner’s own remove command, such as `infinitary-stops-axi rerun <task> <stop id>` for a kept stop, or a tool’s own clean command for its cache.
Otherwise delete exactly the disclosed path with `rm -rf -- '<path>'`: no wildcard, nothing through a link, nothing as administrator.
A failed or uncertain deletion is reported, not forced or repeated without new permission.

Then measure the free space again on the same disk, and report what was freed against the short figure, whether the move now fits if this was a move look, which picks were deleted, which remained and why, and that everything else was left alone.
Keep evidence of the before reading, the selection, each check and the after reading.
The first mate receives the result on this task, not through another cleanup task.
