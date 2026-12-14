# A held card is not on the captain's screen

For INF-12238 the captain chose the stack-visibility fix from INF-12216: let the first mate surface a wait without showing the held merge note or changing its approval.

The report wake lists only cards on the stack. A mid-turn relay still says its crewmate's turn goes on, but with a declared wait and nothing up it no longer says a card is still coming. The next-move check and the report receipt no longer treat a note held for a merge as the captain's way to answer. Putting a card aside leaves its choice or acknowledgement with the captain, without claiming it is visible.

The first mate's steer-not-answer refusal refers only to a visible crewmate card. A thread reply receipt on a held card says the captain cannot see the line until the card shows. These are host reads of `stackHold`; the fixed context does not change.
