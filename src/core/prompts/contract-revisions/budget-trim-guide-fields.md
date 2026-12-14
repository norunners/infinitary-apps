# Rarely needed field details move to the guides that already open at their moment

The prompt-budget check on main failed with the first mate's core 474 tokens over its budget (20,246 against 19,772).
This trim leaves it at 19,770, 2 under, and the crewmate rows a little smaller.

- `update_task`'s `hold` keeps one sentence of what a hold is and points to the delivery guide, which now carries the former field text word for word.
- `update_task`'s `start_plan` keeps its first sentence; the shape of its `changes` field sits in a new start-plan guide, read before `update_task` `start_plan`.
- `create_task`'s `side_effect` and `moment` keep their first clause and point to the outside-actions guide, which carries their former rules word for word. The core's outside-actions moment now also names a side-effect task whose waits closed with nothing merged, so its rule is read when that wake comes.
- Shorter wording, same meaning: the emote list, the `ask_id` lines of `emit_card` and the work tools, the Wrapped action sentence, `moment_tag`, `intelligence`, `decision_cards`.
- `tasks` no longer lists its filter names, which its parameters name.

Each moved rule has one home, held by the fixed-context ledger: the delivery guide (hold wait and wake rules), the outside-actions guide (nothing-merged and tag-moment rules) and the start-plan guide (`changes` shape).

## Marked list (`node scripts/served-sentences.ts`)

- Kept: the emote list; both `ask_id` lines and the pictures clause ("the work carries their pictures"); the Wrapped sentence; `moment_tag`; `intelligence`; `decision_cards`; the `ask_id` repeats on `steer_crewmate` and `create_task`.
- Kept, a repeat of its parameters: the `tasks` filter line (both the tool and `infinitary-task-axi tasks`).
- Moved: `side_effect`'s "each blocked_by ... holds until merged", "A wait on an answer moves ...", "When every wait closes with nothing merged ..." and the `moment` rules, to the outside-actions guide; every `hold` sentence, to the delivery guide; `start_plan`'s `changes` sentence, to the start-plan guide.
- Dropped: none.
