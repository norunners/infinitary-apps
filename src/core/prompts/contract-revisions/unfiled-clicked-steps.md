# A merge that files none of its clicked card's steps names them

Finding 3 of the nightly session audit (INF-9788), started on the captain's pick: a merge card listed a step for the first mate after merge, the captain clicked it, a repair the app accepted moved the change, its batch merged, and the settled wake named no step and no task was filed.
The host now keeps the clicked revision's steps through later story revisions, and when the clicked card showed after-merge steps and a merge that went through files none of them, the `settled` wake names them.
The wake is its one home; no other served text changes.
The first mate is told: "The merge card the captain clicked listed these after-merge steps, and the merge filed none of them, so nothing will do them unless you act: ..." with each step's title, whether it is the first mate's own, its goal and any task it names, then "Do or file each one that is still needed, and tell the captain on a card when one will not happen." (`unfiledStepsWords`, `src/core/orchestrator/deliveryWakes.ts`).
That wake also comes for a merge that would otherwise wake nothing, so the steps never pass in silence.
The fixed context does not grow.
