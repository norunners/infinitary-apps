# A step that runs in the captain's terminal

Outside issue #399 asked for steps that need an administrator, such as rebuilding a Mac's system with `sudo darwin-rebuild switch`, to reach the captain as something they can run, not as a list of instructions to retype.
The captain approved the plan, and asked that its button say "Run in Terminal" rather than "Open".

What the crew and the first mate are now told:

- The fleet-work text (both personas): a step needing an administrator first seeks a way without administrator rights and follows the project's own rules on where and how it runs; no crew shell opens a terminal or raises an administrator prompt; the step declares its exact command as its `terminal`, which the captain runs in their own terminal, pinning its folder and version when the command reads the project's files; a project with no rule on where such commands run gets one proposed.
- `emit_card`'s `required_actions` description: completion can be `terminal`, and a step takes an optional `terminal` {command, on, folder?, version?}, which the card shows whole with Copy and Run in Terminal and which exit status 0 completes for completion `terminal`.
- A new wake, `terminal-step`: once, when Run in Terminal ended without completing the step because the command exited non-zero or its folder was not ready, with the exit status and the end of its output; the card is offered again, as It failed is, and the first mate answers on it.

The host holds the rest: it refuses a command or folder holding a character a terminal could hide, by position, a computer id the first mate's device list does not hold, listing those it does, a relative folder and a version without a folder; it shows Run in Terminal only in a window in front of a named computer; and only the captain's Return in their own terminal runs the command.

Homes: the administrator rule is the fleet-work text's, the step's fields are the `required_actions` description's, and the outcome is the `terminal-step` wake's.
The words cost about 85 more tokens in each persona's fixed prompt and about 70 more on the `required_actions` description, which every role's emit_card carries; the wake costs nothing until a run fails.

Served sentences altered (`node scripts/served-sentences.ts`):

1. tool emit_card · required_actions: "… completion (manual with label, or device-version with deviceId and minVersion), optional site …" now reads "completion (manual with label, device-version with deviceId and minVersion, or terminal), optional terminal {…}, which the card shows whole with Copy and Run in Terminal and which exit status 0 completes for completion terminal, optional site …". Mark: kept, one completion and one field added.
2. command infinitary-card-axi emit · --required-actions: the same sentence, served from the same description. Mark: kept, as 1.

Added sentences: the fleet-work text's administrator step, in both personas.
