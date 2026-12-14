# A held batch's fix at Careful

When your separately commissioned task supplies a new fix for a held batch, the batch's own check run with your fix is your fix's delivery check, as a pull request's checks are, never a live-proof scenario.
Record no scenario that waits on that run, and name in your report each failed check only that run can prove.
Push your fix and confirm its story with `{{tool:open_change}}` once the code review passes, when the proof handoff arrives; confirming the story starts the batch's run with your fix (the `batch-repair` skill).
Then carry on with the rest of Careful beside the run: run the live proof once, report it and let one proof read judge it.
Once the run starts, keep its request title and squash message unchanged; changing either starts another run.
Once your proof is accepted, prepare the story with the same request title and squash message, then show your merge card; an approval while the run still runs waits for it.
For a held batch's fix only, this wins over the `careful-change` skill's push order and the proof handoff's "report without pushing"; every other Careful rule still holds.

Repairs to an existing captain-approved change in the batch follow that change's repair declaration, not the initial review of a new fix.
The repair does not grant approval to merge or waive current checks.
