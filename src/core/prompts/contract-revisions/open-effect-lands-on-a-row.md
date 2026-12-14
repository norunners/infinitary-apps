# A card's Settings button opens the row it means

Outside request #385, part cards-land-on-row of its approved plan: a crewmate's card asked its author to turn on a switch, and its Open Settings button opened Settings without saying or showing where that switch was.

- The open effect, in every role's `emit_card` actions description (`ACTIONS_OPEN_TARGETS`), gains `section` and `item` with target settings: they open one Settings row with its control ringed, such as integrations and inbox for the Infinitary command switch.
  The host checks both against the shared list of places (`src/shared/settingsPlaces.ts`) and refuses an unknown section, naming the sections, or an unknown row, naming that section's rows; the list itself is never served.
  Its home is that description; it adds about 35 tokens to each role's fixed context.
- `show-settings` gains a row an open effect's item names, such as inbox in integrations, landed on with its control ringed.
  Its home is that catalog line; it adds about 25 tokens where the line is served.
