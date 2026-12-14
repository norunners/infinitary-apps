# Offer new wording for a kept direction a correction changes

A flagged correction that changed a direction the captain already kept was offered as a second direction beside it, and the captain had to ask for the kept one to be reworded and then dismiss the separate offer (INF-11502, finding 2; the captain chose to build it).
The `correction_case` offer could already replace a kept direction, but nothing said when, inspect named no kept direction, and a replacement had to name a registered project, so a First mate only or Everywhere direction could not be reworded through it at all.

What the first mate is now told:

- The flagged `correction-review` wake gains one line: when the correction changes what a kept direction in inspect's `keptDirections` says, offer its whole new wording with that `directionId` and `expectedRevision` on the same card instead of a second rule, adding a separate rule only when the captain asks; and when the captain's reply on the offer card asks to change a kept direction instead, offer again with its `directionId`, `expectedRevision`, `reply` and `answersMessage`.
- `correction_case`'s `projectId`, `directionId` and `expectedRevision` parameters gain descriptions: a replacement keeps its kept direction's reach, so `projectId` is only for a new instruction.

What the host does: inspect answers with `keptDirections` (id, revision, reach and text of each kept direction that applies to the case's project, or every kept direction when the case names none), and an offer naming a kept direction keeps that direction's own reach, a project, First mate only or Everywhere. Judging whether a correction changes a kept direction stays with the first mate; the host matches no words.

The fixed prompt is unchanged; the wake line is served only on a flagged case, and the three parameter descriptions add about 70 tokens to the tool surface.
