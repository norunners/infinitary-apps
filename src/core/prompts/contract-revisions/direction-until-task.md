# A rule wanted now is kept until the task that makes it permanent is done

The Dec 9 session audit's finding 1, which the captain started.
On Dec 8 the captain gave a rule for later work and asked for a build that makes it permanent.
The flagged-correction wake said a current product request alone need not become a direction, so the first mate set it aside, and the captain repeated the rule twice before the build merged.
On the change, the captain asked that it wait for the release, not only the merge, and that a direction's retire "can wait for anything a task waits".

What the first mate is now told:

- The flagged-correction wake: when the captain wants the rule applied now and also asked for work that makes it permanent, offer it with `untilTask`; the app retires it once that task is done. Name the build only when its merge is when its effect reaches the captain; otherwise first file a side-effect task assigned to the first mate and started when ready, blocked by the build, with the tag moment or an outside-event hold, and drop it if the captain declines.
- `correction_case` takes `untilTask` on `offer`, and its saving wakes and its `recover` answer name the offer's task, so the save carries it.
- The `direction` line of `app_change` takes `until: {task}` on add and revise: a change task meets it when its change ships (merged, landed or released, or through its merged parts), a side-effect task or one assigned to the first mate by closing done after its own waits; the app retires the direction then and tells the first mate if the task closes any other way; a revise without it keeps the current one, and `until: null` clears it.
- A new wake, `direction-until-unmet`, says a direction's task closed without finishing, so the direction still stands, and asks the first mate to move it to a task now carrying the same work or wait or to ask the captain whether to keep or retire it.
- Served directions name the task as `"until": "<key> is done"`, and the directions block adds one line saying what done means only when a direction carries one.

Homes: the offer rule is the flagged-correction wake; the field's meaning is the `direction` line and `correction_case`'s `untilTask` parameter; the unmet close is its own wake.
The first mate's fixed context grows by about ninety tokens for the `direction` line's sentences and the parameter description.
