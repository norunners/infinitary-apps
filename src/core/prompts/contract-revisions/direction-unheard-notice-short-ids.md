# Say first when a direction change cites none of the turn's words; short direction ids

INF-9366's nightly session audit found two frictions with standing directions, and the captain chose "Start a task now to build it" for both (findings 1 and 3).
A direction widened right after the captain's card click was saved with no `from`, so it was not heard and ended the yes its earlier revision gave; the answer said so only as one `heard` field in the long list of directions.
A direction made by a correction's "keep for this project" offer had a 36-character id; agents named it by its first 8 characters, the read and the change missed it, and a duplicate was saved.

What changed for the first mate:

- A `direction` add or revise through `app_change` that cites no `from` or `task`, in a turn that carries words the captain typed or their click on a card, answers with a `notice` as the first field of its JSON: the revision is not heard and no crewmate can use it as the captain's yes; a heard revision it replaced, whose yes has ended; and the citation (`turn` or the clicked card's id) the host would accept for the same change, or that none would (`unheardDirectionNotice`). The change still saves as before.
- A revise or retire, and a `knowledge` get of `d:` ids, accept a unique start of a direction's id of 8 characters or more. A start two directions share is refused naming both whole ids; a missed change says to read the directions for the whole id and never to add it again.
- A correction offer's direction id is short (`d-` and six characters), as the first mate's own adds are.

Homes: the `direction` change's answer (`src/core/pi/appTools.ts`, the words in `src/core/orchestrator/unheardDirection.ts`), and the refusals in `StandingDirections` (`src/core/knowledge/directions.ts`).
No prompt text or tool description changed: fixed context grows by 0 tokens, and no served sentence was removed or altered.
