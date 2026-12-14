# Self-placing runs bare

INF-9787's daily bottleneck review found that crewmates wrapped commands that already take their own place in the computer's line inside `infinitary-load-axi run`.
Wrapped, such a command rides the outer declaration, which crewmates sized larger than the command's own, so it waited longer for room: on one project, wrapped runs of its changed-files check waited 2.27 minutes a run against 1.29 bare.
The captain checked fix 2, "run self-placing checks bare", on that review's card.

The one served home remains `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts`.
It now tells a crewmate to run bare a command its project's documents say takes its own place in the line.
Which commands do so is each project's own fact, so the served words name none; this repository names its own in `docs/testing.md`, "A local heavy run's place".
This changes no first mate fixed context and adds about 35 tokens to a load-enabled crewmate.

## Served sentence ledger

- Added: Run bare a command its project's documents say takes its own place in this line: wrapped, it rides your declaration instead of its own, usually smaller one, and waits longer.

No served sentence was removed or altered.
