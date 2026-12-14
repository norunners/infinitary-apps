# A required step's own card carries what its words need

Outside issues #494 and #1076, reproduced on the newest stable and on main: after a merge, a required step went up on its own card, built from the step's own fields, while its instructions pointed at a value on an earlier, already closed card ("Enter the pairing code shown on the earlier card.") or at files on the merge card ("From this card, save printer-profile.conf and setup-guide.md."). Nothing served said, before the merge, that the step's card shows only its own fields.

What the first mate and the crew are now told:

- emit_card's `required_actions` description, which prepare_change's step line follows by reference, adds one sentence: "Each step later shows on a card of its own with only its own fields and the declaring card's files, so its instructions carry every value, command and file name verbatim (a terminal command in terminal) and never point at this or another card."

Home: that one top-level parameter of emit_card. The merge-continued wake still says, after the merge, that the app asks for each step on its own card; it adds nothing here.

The host's side, the same change: the step's card carries the files of the card version the step's offer recorded, so a step that names a file on its merge card can be done from its own card (`docs/required-actions.md`, "The step's own card").

No served sentence is removed or altered. The sentence costs about forty-five tokens in both fixed contexts; the first mate's stays under its budget.
