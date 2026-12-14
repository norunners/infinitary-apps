# The person's own hooks

A person's own Claude Code hooks now hold for crew work on every model: with Hooks on in Settings, General, each hook the person turned on runs before and after every crewmate call, and its stop is final (docs/hooks.md).
This came from the enterprise controls plan's part personal-hooks, grown from an outside request to run the person's own hooks for crew work.

What changed for the first mate:

- A new catalog line, `hooks`, a hands line whose current value says whether Hooks is on and lists each hook with its source, moment, matcher, command and state. The first mate says which hooks are on when asked; its offer opens Settings, General, and only the person's click there turns a hook on. It has no request of its own, so the first mate never turns one on.

Homes: the catalog line in `src/shared/crewActionsActions.ts`.
The fixed context grows by the catalog line, about 110 tokens (characters / 4).

A crewmate's instructions, outside the first mate's contract, gain no standing line: Hooks can turn on or off while a conversation is open, so the words go where the hook acts.
A stopped call's result says a hook the captain turned on refused it and its stop is final, never to be worked around (`blockedText`, `src/core/policy/actionOrder.ts`); a failed result and a hook's other words reach the crewmate with the call's result, or on Antigravity at the head of the next prompt (`afterWords`, `beforeWords`, `src/core/hooks/hookStep.ts`).
