# The captain scope is named First mate only

An outside request asked for directions every crewmate reads, after its author kept one rule once per project because a direction for everywhere reached only the first mate.
Planning it, the captain chose to rename the scope first: "i would consider renaming the current \"everywhere\" to \"first mate only\" to clarify".
The scope's stored id stays `captain`; only its name changes, from "Everywhere, first mate only" to "First mate only".

What the first mate is now told:

- `app_change`'s `direction` line says `add` takes scope `captain` as First mate only, which no crewmate reads, where it said only that no crewmate reads it.
- Its read of the current directions names a captain-scope direction's `project` as "First mate only" (`CAPTAIN_SCOPE_NAME`, `src/core/knowledge/directions.ts`).
- The Standing directions block served on every turn (`renderDirections`, from `firstmateContext.ts`) names each captain-scope direction's `project` the same way.

Home: the `direction` line of the app action catalog (`src/shared/actions.ts`); the read's and the block's name is the core's (`CAPTAIN_SCOPE_NAME`), which is shorter than before.
The line is read when the first mate looks up the `direction` action, not in its fixed prompt, so the fixed context is unchanged, and `node scripts/served-sentences.ts` lists no removed or altered served sentence.
