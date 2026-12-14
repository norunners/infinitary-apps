# Each action takes the authority of the source it names

INF-11307 audited how the host decides whether a first mate action carries the captain's authority, on the captain's ask that a message that is not theirs is never treated as theirs, and the captain approved deciding it per action.
Before, the host read one authority for the whole turn from the wakes it drained: the least trusted of them, raised by any steer the session read and by any relayed report in the batch.
So the captain's words steered into a report's turn lost their authority, and a report's or a schedule's turn could borrow the captain's.

What the first mate is now told:

- The core's `ask_id` sentence: omit `ask_id` for the latest message only when the turn holds the captain's messages alone; beside any wake, name the message, or that wake's source with `origin`.
- Every attributing tool takes `origin`, not only `spawn_crewmate` and `create_task`: any action may name the automation run, card choice or crewmate report it answers. The rule is said once, on `create_task`'s `origin`; the other tools point at it.
- A call that names nothing beside another held source is refused, listing every source the turn holds by the name `ask_id` or `origin` takes; that refusal is the one home of the list.

Homes: the omission rule is the core's `ask_id` sentence; naming a source is `create_task`'s `origin` parameter.
The first mate's fixed context grows by about two hundred tokens: thirty for the core sentence, and the rest for `origin` on fourteen more tools.

The served sentences this change alters (`node scripts/served-sentences.ts`), marked:

1. Core, `ask_id`: "…empty if unrelated, omitted for the latest." — moved and narrowed: "omitted for the latest" now reads, in the next sentence, "Omit it for the latest only when the turn holds the captain's messages alone; beside any wake, name the message, or that wake's source with origin." The narrowing is this change's rule; the rest of the sentence is kept word for word.

Added: that sentence, and `origin` ("As create_task's origin.") on `emit_card`, `steer_crewmate`, `interrupt_crewmate`, `settle_task`, `update_task`, `link_tasks`, `schedule_prompt`, `flag_missed_escalation`, `flag_duplicate`, `record_knowledge`, `use_integration`, `app_change`, `personalize` and `install_plugin`.
