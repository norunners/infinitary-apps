# A held batch's fix at Careful

When your task repairs a held batch, the batch's own check run with your fix is your fix's delivery check, as a pull request's checks are, never a live-proof scenario.
Record no scenario that waits on that run, and name in your report each failed check only that run can prove.
Push your fix and confirm its story with `{{tool:open_change}}` once the code review passes, when the proof handoff arrives; confirming the story starts the batch's run with your fix (the `batch-repair` skill).
Then carry on with the rest of Careful beside the run: run the live proof once, report it and let one proof read judge it.
Once the run started, keep the story's title and What changed as they are, since new words start the run again.
Once your proof is accepted, prepare the story again with the same title and What changed, and show your merge card; an approval while the run still runs waits for it.
For a held batch's fix only, this wins over the `careful-change` skill's push order and the proof handoff's "report without pushing"; every other Careful rule still holds.
