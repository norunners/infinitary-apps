# A reply that settles a decision ends its choices

An outside request asked for this after a decision's author answered it in its thread and its choices stayed pressable afterwards; the captain picked "Marked settled by your reply, your words kept as its answer" on the plan for it.
An author's thread answer that names the captain's message may now carry `settles`, what the captain's words decided, in a few words.
The host ends the card through the sign-off path: its choices go, a card the captain had seen stays marked ended with one Close and the line "Settled by your reply", and the ended record keeps the captain's message as its answer, so a repeated question is refused with their words.
An answer task's card without `continues` closes its task as answered, and the first mate hears the captain's words and the crewmate's line on the close's wake.
The host refuses the mark, writing nothing, on another author's card, an interim line, a line that also signs off, and a card only the captain's click answers: a merge, settle, write or host action, a browser hand-off, `allows` or `validation_request`.
Where the mark is refused on a card only the captain's click answers, its choices stay for that click, and the author answers in the thread without the mark.

What each model is now told, and each rule's one home:

- The card contract's CARD REPLIES (core, both models): replies resolve nothing but signs_off and settles; when the captain's words decide the author's own decision, answer with settles naming what they decided; the host refuses it on a card only their click answers, whose choices stay for that click.
- The card contract's HANDOFF (core): a plan or answer card's one thread line is marked settles when it decides the card's question.
- emit_card's `settles` (the first mate's top-level parameter) and reply's `settles` (the crewmate's tool and its command): what the reply decided; its choices go and the captain's message is its answer.
- The thread-steer wake (crewmate): when to mark settles, what follows with and without continues, and the refused cards.
- The first mate's about line under its own card: the settles guide, said only where the host would take the mark, as the sign-off guide is.

Served sentences removed or altered, from `node scripts/served-sentences.ts`:

1. prompt (both models)
   - Before: Replies resolve nothing but signs_off; buttons stay: a reply is not a closing choice and does not authorize merging; never close merely for a reply.
   - After: Replies resolve nothing but signs_off and settles; buttons stay: a reply is not a closing choice and does not authorize merging; never close merely for a reply.
   - Mark: kept (says all it did, and names the new mark beside signs_off)
