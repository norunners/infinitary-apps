# An operation the crew started puts no outcome note up

INF-10301 investigated why a fetch step the first mate started itself (an operation declared `internal_step`) put up an outcome note that stayed until the captain pressed its Got it.
The operation brief had one wording for every operation, so it told the crew's own step to show what took effect on a note, while the answer and change briefs already had a crew-started version (INF-1468, INF-4581).
The captain chose "Start the fix" on that investigation's card, and this revision builds it.

What changed:

- The operation brief (the builder's brief of an operation; its one home): an operation declared `internal_step` reads "The crew started this work itself; the captain did not ask for its effect. Put no outcome note up: report what took effect and its evidence to the first mate. Show the captain a card only for what only they can give - a consent, a sign-in, a choice of what they want - and a note only for a fact they should see." in place of its outcome note sentences (`FLEET_STARTED_OPERATION_WORDS`, `src/core/orchestrator/crewStartedWords.ts`). Which one a brief carries is decided where the brief enters the inbox, as the answer and change briefs decide theirs (`CrewBrief.withAudience`).
- An operation the captain asked for keeps its outcome note sentences unchanged.

`internal_step`'s description already says its finish puts no note up, so the first mate's text does not change, and neither fixed context grows.
The operation brief is served per task and is not counted by `node scripts/served-sentences.ts`; for a crew-started operation it drops these sentences, kept for the captain's own operations: "Show what took effect on a factual note with no settle action, naming the steps that ran under the captain's ask, then report the result and its evidence; the first mate closes it done and finished from that evidence." and "A note stays until the captain presses its Got it, but that press is not proof of success."
