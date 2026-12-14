# Thanks or an acknowledgement alone ends no waiting task

An outside request (#1386): a person left a task waiting for their review, wrote a short acknowledgement in its side conversation, and the task was marked Done before they made any decision.
Its reproduction (INF-13129) found the host doing what its recorded design says: a crewmate's `signs_off` under an answer card, and the first mate's done close with `captain_words`, each end the task on the captain's words.
What ended it was the served words, which told both agents that an acknowledgement is an ending.

What the crew is now told:

- The crewmate thread steer's preamble signs an answer off when the captain's words say they are finished with it, where it said they need nothing more from it, and adds that thanks or an acknowledgement that they read it, alone, ends nothing: the crewmate answers it with no mark, leaves the card and its choices up, and relays it to no one as an ending.
- The crewmate `report` tool's `finished` parameter is true after the captain's click (Got it, Done, a choice or a merge) or words saying the work is over end the outcome, where it said after the captain acknowledges the outcome, and adds that their thanks or acknowledgement in a reply alone ends nothing.

What the first mate is now told:

- `settle_task`'s `captain_words` is for done on the captain's own words asking the close or saying the work is over, never thanks or an acknowledgement alone, where it said on their words asking it.

Homes: the sign-off judgment stays the thread steer's alone, the finished declaration the `report` tool's, and the close on the captain's words the `captain_words` parameter's.
No word names a list of phrases; the agents still judge what the captain's words mean.
The soft-hold sentence a refused close ends with is unchanged.

Marked list (`node scripts/served-sentences.ts`):

1. Crewmate, tool `report` · `finished`, and its command's `--finished`: kept, with its meaning narrowed as above; the added sentence says what an acknowledgement does.
2. First mate, tool `settle_task` · `captain_words`: kept, with its meaning narrowed as above.

The fixed contexts grow by about twenty tokens for the crewmate and about ten for the first mate; the preamble is served only with a reply under a card and grows by about thirty.
