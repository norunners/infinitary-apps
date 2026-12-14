# A step for the captain takes the task's own waits

A nightly product audit found that a step for the captain, the task that holds a card only the captain can act on, could not wait for a release: each of the three waits tasks already have refused it, so the first mate tried a watcher rule that was saved as a draft, and its reply still said the watcher was scheduled.
The captain approved the build that reuses the task's own waits rather than adding a new kind.

- The outside-actions guide gains one sentence: a step takes `update_task` `side_effect` with `moment` tag and `moment_tag`, which holds its card until a matching tag holds its waits' merged work and names that tag, or brings it back naming work that never merged; `update_task` `hold` with `on_event` holds its card until the event comes; a plan card's step takes `waits_for` as a part does. Its home is that guide, read when its moment comes, so the fixed context does not grow.
- The plan card's rule in the card contract now says a part or step names its outside event in `waits_for` (two words more for an answer task's crewmate).
- The core's closing-sentence rule now says a rule saved as a draft runs nothing until turned on (about 12 tokens more).
- The `event-watch-gone` wake names a step's card instead of a start when the gone watch held a step.
- The delivery guide's hold sentence now says `until` is left out on an unstarted part or a step waiting for its outside event, which `update_task` `hold` takes on `on_event` alone (same length).
- `emit_card`'s `required_actions` description names `waits_for` beside `when` on a plan card's step (two words more).
- `start_plan`'s answer names a step's outside event in the line saying when its card shows.
- The refusals carry the rest: a timed hold on a step names the two waits it takes, and `waits_for` on a step of a card that is no plan is refused with the way to hold a filed step.

## Served sentences removed or altered

From `node scripts/served-sentences.ts`; the card contract's plan sentence is crewmate text read by an answer task, outside this list.

### First mate

1. prompt
   - Before: - End every turn after tool calls with one plain sentence of about 40 characters saying what took effect this turn, using the tools' answers; a refused call did not happen, and an answer goes on a card, never here.
   - After: - End every turn after tool calls with one plain sentence of about 40 characters saying what took effect this turn, using the tools' answers; a refused call did not happen, a rule saved as a draft runs nothing until turned on, and an answer goes on a card, never here.
   - Mark: kept (says all it did, and adds that a draft rule runs nothing).
