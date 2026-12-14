# Listed commands skip the wrapper

INF-11058's daily bottleneck review (Dec 9) found that crewmates still wrapped commands that take their own place in the computer's line, though the served load line told them since Dec 7 to run such commands bare: 350 such runs in one day, and wrapped runs waited 1,429 minutes in one evening.
The captain checked fix 4, "wrapping never delays a command placing itself", which makes the wrapper harmless instead of adding another rule.

A project now lists the commands that take their own place in its `.infinitary/settings.json` (`ownPlaceCommands`), and `infinitary-load-axi run` starts a listed command at once, with no hold (`docs/heavy-runs.md`, "A listed command").
A crewmate no longer needs to know which commands those are, so the served load line drops its sentence telling it to run them bare.
The one served home remains `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts`.
This changes no first mate fixed context and takes about 35 tokens from a load-enabled crewmate.

## Served sentence ledger

- Removed: Run bare a command its project's documents say takes its own place in this line: wrapped, it rides your declaration instead of its own, usually smaller one, and waits longer.
  Dropped, not moved: the wrapper itself now starts a command its project lists without a hold, so the instruction has nothing left to prevent; the `own` verb's help in `infinitary-load-axi` says what the wrapper does.
