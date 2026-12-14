# Heavy-run cancel

A nightly audit of crewmate sessions found five crewmates stopping their own heavy runs with `pkill` on command text, or `kill` on process numbers read from a process list, which ended 19 runs of 15 other tasks; only one of those tasks reported it. The captain chose to build the audit's proposal: a task-scoped `infinitary-load-axi cancel`, a wrapper line when an outside signal ends a run, and one served sentence forbidding stops by command text.

The one served home remains `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts`. A crewmate is now told to stop a run only with `infinitary-load-axi cancel <id>`, that the bare command lists each run's id, command and folder, and never to stop a run by its command text or a guessed or read process number. This adds about 68 tokens by the app's characters-per-four estimate on a load-enabled crewmate; the first mate's fixed prompt is unchanged.

## Served sentence ledger

- Added: Stop a run only with `infinitary-load-axi cancel <id>`, which stops only this task's own; the bare command lists each run's id, command and folder.
- Added: Never stop one by its command text, such as pkill -f, or by a process number you guessed or read from a process list: either can stop other tasks' runs.

No served sentence is removed or altered.
