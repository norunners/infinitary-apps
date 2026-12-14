# Unexpected end

A placed `turn_ended` event with outcome `interrupted` may carry `unexpected: true`: the computer that runs work last ended without its stop, a crash, a kill or a power loss, while that turn ran.
The home then sets `unexpected: true` beside `cut: true` on the task's `turn_failed` event, and counts the end toward holding the task's lane after two in a row (docs/inbox.md, "A turn the app stops under twice").
A task's `workPosture` may carry `crashHeld: true` beside the inactive posture while its lane is held that way.
An older computer never sends `unexpected`, and its cut reads as a stop, as before; an older reader ignores both fields and reads the posture as no continuing work.
