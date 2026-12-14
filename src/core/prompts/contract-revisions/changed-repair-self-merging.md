# A changed repair on a task that merges on its own needs no new click

INF-9847's approved plan, part "let autonomy approve a changed version", with the captain's scope answer "Any approval on a task that merges on its own".
A repair its crewmate declares `changed-work`, or that the independent assessment finds changed, still ends the task's kept merge approval, but holds the merge for the captain only when the task does not merge on its own at that moment; on a task that does, the app approves the new merge card once its checks pass, through the same merge gate as any other card.
The captain's withdrawal, an interruption and changed work from the captain's newer guidance still hold.

What the first mate is now told: the `declare` sentence `keptNote` adds beside a kept approval's waits, and `FAILED_BATCH_NOTE`, say a changed version goes up on a new merge card that the app approves once its checks pass when the task merges on its own and the card does not ask the captain first, and the captain decides otherwise, where both said it comes back to the captain.
`KEPT_APPROVAL_WORDS` is unchanged: it never said a changed version comes back to the captain.
The crewmate's `repair-assessed` wake and its `conflictRepair` answer name whose approval ended, the captain's or the app's, and who decides the new card, including that a card asking the captain first stays theirs; the captain-held wording is unchanged.

The rule's homes are `keptNote` and `FAILED_BATCH_NOTE` for the first mate, and the `repair-assessed` wake and the `conflictRepair` answer for the crewmate; the core and every tool description are unchanged.
The fixed context does not grow: the words ride only those notes and wakes, each about 20 tokens longer.
`node scripts/served-sentences.ts` lists no removed or altered sentence, since none of these words are in the fixed context it counts.
