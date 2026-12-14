# An answer to a reply under an ended card lands in its thread

INF-10198's nightly product audit found three answers refused because their card closed seconds after the captain replied under it: the captain's own click, a returned browser, and the first mate's own close of a move card, after which the first mate put up a second card to answer.
The captain chose to build its finding 3 ("Start a task now to build it"), and INF-10421 carries it out.

An ended card still on the captain's screen already takes an answer as an open card does.
The host now also takes, on any other closed card, a line naming the captain's newest message on the card's latest showing: a dated line that answers that message and leaves the card closed.
An older message, or one from an earlier showing, is still refused, in words that say the line without `answers_message` passes.

A crewmate's thread-reply wake for a card that had already ended adds one sentence saying so: answer with `reply` naming `answers_message`, since `emit_card` under that id would show the card again, and anything new to decide goes on a new card.

Both words reach a turn only for such a reply, so the fixed context does not grow, and no prompt or tool description changes.
