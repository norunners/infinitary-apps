A task's view (`taskViewSchema`, read in `inf:tasks:board` and `inf:tasks:detail`) carries an optional `shortTitle`: its name in at most three words, as its title's author wrote it.
A placed crewmate's `inf:work:followup` and `inf:work:start-program` may carry `shortTitle` too.
An older side reads no `shortTitle`, and an older home drops it from a crewmate's call, so the task reads its title's first three words instead.
