# Another model for the same work keeps the card

INF-11647's plan, part ask-keeps-card, approved by the captain: words asking to continue started work on another model now switch it in place and leave the crewmate's card up, keeping the captain's unsent picks, instead of closing the card as if a stronger model always meant a fresh task.

- The shared card-reply rule (`CARD_REPLY`, the core) splits the old "merging, discarding, a stronger model or unrelated work" sentence: words asking to continue the same work on another model, named or described, are relayed with needs_firstmate naming the card, and the card stays up; merging, discarding, a fresh try after a rejected result and unrelated work keep closing the card.
  The crewmate's thread-reply and Crewmate tab preambles and the app card thread preamble say the same.
- update_task's description (its one home for the switch) adds one sentence: words keeping started work going on another model, named or described (stronger, cheaper, another provider), switch it in place with override_model_id, keeping its cards, picking from models_by_intelligence_bucket when none is named; a rejected result is the escalation guide's.
- The escalation guide adds one sentence: words that keep the same work going on another model without rejecting its result are no escalation.
  A stronger-model retry with escalate_from stays for a rejected result, as INF-849 chose.

By the prompt budget's count (characters / 4), the core grows by about 67 tokens, update_task's description by about 70 and the escalation guide by about 40.

## Served sentences removed or altered

From `node scripts/served-sentences.ts`, the same for the crewmate and the first mate (the core is shared):

1. prompt
   - Before: For merging, discarding, a stronger model or unrelated work, close your card and report the captain's words verbatim with needs_firstmate, naming the card's id; the first mate acts.
   - After: For merging, discarding, a fresh try after they reject the result or unrelated work, close your card and report the captain's words verbatim with needs_firstmate, naming the card's id; the first mate acts.
   - Mark: moved. "a stronger model" splits in two: a fresh try after a rejected result stays here, and continuing the same work on another model moves to the new sentence before it, "When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate, naming the card's id, and leave the card up: a model switch keeps the task's cards and the captain's unsent picks."
