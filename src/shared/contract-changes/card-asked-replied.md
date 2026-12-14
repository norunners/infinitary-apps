Adds `replied` to `CARD_ASKED_KINDS` and optional `cardId` to `CardAsked` (`Card.asked`).
A card whose work started from a reply typed under an earlier card carries `kind: "replied"`, the earlier card's title in `card` and its id in `cardId`; a card from a choice click also carries `cardId` so either line can open the source card.
They ride `inf:cards:list` and the `inf:cards` push.
A desktop view whose hello does not list the change decodes `CardAsked` strictly, so a home leaves `cardId` out of `asked` and turns `kind: "replied"` into a plain `asked` line without `kind` or `card` for that view.
A phone ignores unknown optional fields and falls back to plain `asked` for an unknown `kind` until updated.
