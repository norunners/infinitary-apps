# Placed task key

The spec of `inf:session:open` takes a new optional field, `taskKey`, the task's key, which the home sends to every computer that runs work (docs/audit-stream.md).
That computer's own audit events and errors carry it to its administrator's managed collector as `infinitary.task.key`.
An older computer drops the field, and its records carry the task's id alone; the home still adds the key to the events it crosses.
