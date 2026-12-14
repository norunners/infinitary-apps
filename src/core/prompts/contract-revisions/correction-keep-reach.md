# The Keep card says where a kept rule applies

A correction kept from a card applied to one project when its author meant every project, because the offer could only name a project and the card's one Keep never said which (outside request #454, INF-11646's plan, part keep-reach; the captain chose reach buttons).

What the first mate is now told:

- `correction_case` gains `reach` (a project's id, `everywhere` or `captain`, First mate only) and `secondReach` (another reach for a second Keep button); `projectId` becomes the older name of `reach`, and a replacement may now name another reach, keeping its direction's id and history.
- The flagged `correction-review` wake asks for the reach instead of the intended project, adds one line on proposing the reach by what the rule is about (a project's code, tools or delivery; how any work is done; how the first mate runs the work), on giving `secondReach`, and on offering again when the captain's reply asks for another reach; a correction with no project may be offered for everywhere or First mate only instead of needing a project.
- The selected, retry and flagged after-Keep lines save at the reach of the Keep the captain pressed (the offer's `projectId` once pressed); the saved line says which running tasks an everywhere, project or First mate only direction may affect.

What the host does: the card's question and default Keep name the reach ("Keep for Harbor", "Keep everywhere", "Keep for your first mate only"), a second Keep names the other reach, and the pressed Keep binds the offer to its reach. While the correction's case is open, a direction save citing that card is heard from that click only at the pressed reach (`CardService.keepReach`, `CaptainOverrides.directionWords`); any other scope is refused with the reach that passes. `inspect` adds the source's project as `sourceProject`, and `guide` may steer any running task for an everywhere keep.

The fixed prompt is unchanged; the wake line is served only on a flagged case, and the two new parameter descriptions add about 70 tokens to the tool surface.
