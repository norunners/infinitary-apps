Adds an optional second argument to `inf:tasks:crewmate`: the `revision` of the transcript the reader already holds.
When the transcript has not moved since, the home answers `{ taskId, revision, unchanged: true }` with no lines, so a reader that re-reads each second while the Crewmate tab shows carries no lines until something changes.
A request without the argument is answered with the whole transcript, as before.
A home without the change refuses the second argument, so a desktop view and the phone name the revision only when the home's welcome lists the change.
