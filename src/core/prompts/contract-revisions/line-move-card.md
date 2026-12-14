# Line move card

A nightly audit found that a computer's long heavy-run line raised one move card per waiting task, that a move to the computer the first mate lives on was refused because the offer named it by its label, and that a crew-cancelled move left nothing in the card's thread.

The line-wait wake now lists every movable task on that computer under `movable`, each destination with the `moveTo` value move_task accepts and each task's `waitsFor`, and names one card id per computer, the next in that card's series once the captain answered one; its words ask for that one card, revised in place.
The move_task tool gains `from_card`, the card whose captain choice asked the move, and `why`, which a cancel of such a move needs; the host writes that why in the card's thread as the first mate's own line.
update_task's `reason` now also passes with a policy edit: an edit that ends the captain's kept merge clicks on cards is refused without it, and the host writes it in each card's thread as the first mate's line.
interrupt_crewmate's `closing_sentence` is now also required with interrupt when the stop ends such a click, and settle_task's `closing_sentence` is required on any close that ends one, done answered or carried_on included; a close by the first mate writes its closing sentence there too.
move_task's description says a heavy run waiting in line stays there while the task's own review is open.
Each rule's home is the line-wait wake or the move_task, update_task, interrupt_crewmate and settle_task tool texts.
The tool texts grow the fixed context by about 170 tokens: move_task's `from_card` and `why`, its description's review clause, update_task's `reason`, and interrupt_crewmate's and settle_task's `closing_sentence`.

The served sentences this revision alters (`node scripts/served-sentences.ts`):

1. tool move_task: kept. It still says all it did and adds "unless the task's own review is open, which may need those runs."
2. tool update_task · reason: kept. It still says all it did and adds "or, when policies end the captain's merge click on a card, why, written in that card's thread as your line."
3. tool settle_task · closing_sentence: kept. It still says all it did and adds "and then too when the close ends the captain's merge click on a card" and "which the app also writes in that card's thread as your line."
