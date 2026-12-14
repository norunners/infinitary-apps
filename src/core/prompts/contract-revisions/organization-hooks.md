# An organization's hooks

An administrator's hooks now come from the managed policy key `hooks` and run before the person's on every model, whether or not Hooks is on, and `allowManagedHooksOnly` leaves only those (docs/hooks.md, "An organization's hooks").
This came from the enterprise controls plan's part organization-hooks.

What changed for the first mate:

- The `hooks` catalog line's current value also lists the organization's hooks, with a state only for one that does not run or that stops every call it covers, and `managedOnly` while the policy keeps only the organization's hooks. The line says those run first and no one here can change them, except that on Claude one Claude Code's own managed settings also hold is run by Claude's client under Claude Code's rules, beside the captain's hooks.

Homes: the catalog line in `src/shared/crewActionsActions.ts`.
The fixed context grows by about 70 tokens (characters / 4).

A crewmate's result after a call an organization's hook failed names the organization's hook instead of a hook the captain turned on (`afterWords`, `src/core/hooks/hookStep.ts`).
