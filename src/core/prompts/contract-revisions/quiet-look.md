# A waiting Claude crewmate gets a quiet look

#414's ask, as the approved plan for a waiting crewmate's cache shaped it: a Claude crewmate whose wake came more than an hour after its last request paid for its whole conversation again at that wake, since the prompt cache lasts an hour.
While such a crewmate waits for a wake the app times - its watched checks, a watched run, or a check-back or hold due past the hour - the host now steers it once, 50 to under 58 minutes after its last request began, with a new crewmate wake, `quiet-look` (`src/core/orchestrator/quietLook.ts`).
Its words, the ones a live check found a real Claude crewmate answers in one request with no tool call: "Nothing new has arrived; this message only keeps your conversation ready. You still wait for {what}, and the app wakes you {when}. End this turn now with no tool call."
The Firstmate is told nothing new: a look leaves the task's check-back, gate, idle episode and declarations as they were, its closing words are no report, and it never wakes the Firstmate.
The prompt and the tools are unchanged, so the fixed context does not grow.

The ledger entry that comes with it:

#414. A waiting Claude crewmate gets one quiet look inside its prompt cache's hour, a host steer that leaves its task as it was and reaches no one.
