# Crew actions and the organization's approval modes

An administrator's policy may now limit how much the crew does without a person's yes (`allowedApprovalModes`) and give Claude's reviewer its rules (`autoReview`), and everyone gets a Crew actions setting, Full access by default.
This came from the enterprise controls plan's part approval-modes-policy, under the captain's answer "Everyone gets a Crew actions setting, Full access by default".

What changed for the first mate:

- A new catalog line, `crew-actions`, sets the person's pick on their ask: `full`, `auto` or `ask`. Its current value names the pick, the modes the policy allows and the mode the crew runs in; the home refuses a mode the policy does not allow, naming the organization.
- Outside Full access only Claude's client runs crewmates: routing leaves every other model out, and a task with no Claude model to take it waits with words naming Crew actions (`placeCrewActionsWait`), as a spent allowance waits.
- A crewmate's turn that stops because Crew actions is Ask first reads `permission_mode:ask_first` and its own feed words, never Claude Code's policy words or its bypass card.
- A computer that runs work without the change is refused a crewmate outside Full access or under review rules, as any computer that must update first.

Homes: the catalog line in `src/shared/crewActionsActions.ts`, the wait in `src/shared/placement.ts`, and the refusal words in `src/shared/plainProblem.ts`.
The fixed context grows by the catalog line, about 70 tokens (characters / 4).

A crewmate's instructions, outside the first mate's contract, also gain one line naming the mode when it is not Full access (`crewApprovalNote`).
