# Tell a held batch's fix why its early run did not start

A held batch whose members include a change built on a task that merged with an earlier batch never started its early run once its fix's story was confirmed: the run's combine did not read the merged-base facts the batch's own combine reads, so it left that member out, recorded a refusal on it and stopped every automatic combine until Try again.
The run's combine now reads the same facts as the batch's own combine (`batchCombineInput`), the merge-commit setting included.

The Firstmate's prompt and tools are unchanged, and it hears nothing new; the fixed context does not grow.
A crewmate hears more: when a confirmed fix's run leaves nothing out yet cannot start, because the fix does not build on the newest held version or a held change would wait for the change it was built on, the new crewmate `batch-trial-not-started` wake goes to the fix's own crewmate, and to the batch's repair where that is another task, once for each version and reason.
It names the fix's version, the held version and why, says nothing was pushed and that an approval of that version combines the fix with the held changes as without an early run.
Its one home is that wake.
The `batch-repair` skill says the repair hears why when no early run starts.
