Settings → Panels: where each panel sits on the rails, in order, and whether it shows.
It is its own tab after Appearance; Arrange panels in command search opens it.

**The head.**
The `SectionLabel` "Panels", then one intro line at `--text-sm` / `--fg-3`: "Where each panel sits on your rails, in order."

**The rails.**
Two blocks, "Left rail" then "Right rail", each a `MicroLabel` over its two groups, "Top" and "Bottom", each group a quiet `--text-xs` / `--fg-3` label over one list box: a `--bg-1` panel with a `--line-1` hairline and `--radius-m`, rows parted by `--line-1` hairlines.
The blocks sit side by side when the section has room for two 300 px columns, and stack otherwise.
A group with no panel shows "No panels" at `--text-sm` / `--fg-3` inside its box.

**A row.**
Left to right: a 14 px grip (Lucide grip-vertical) at `--fg-3`; the panel's title at `--text-base` / `--fg-1` / 500, ellipsized, with an added panel's maker's name after it in dim mono as its header shows; then its state at `--text-sm` / `--fg-3`, right-aligned: "Shown", "Collapsed" or "Hidden".
A panel that would not be on the rail for a reason outside the arrangement says that reason instead, in the same place: "Off in {project}" while the window's project focus is on a project it is not set to, "Nothing to show right now", "In the More row", "Shows when a rule is saved", "Shows once there is knowledge".
A panel on Selected projects carries the projects picker's quiet tag after its state ("2 projects", naming them on rest; `ProjectsPicker.prompt.md`), and every row a ghost `sm` Button "Projects", named "Projects {title} shows in", before its switch; like the switch it takes the pointer and is no Tab stop of its own.
Its trailing control is a `Switch` named for it ("Show Tasks"), off while it is hidden; it takes the pointer, and the row answers Space for it, so it is no Tab stop of its own.
A hidden row's title drops to `--fg-3`, so the list reads as the rail does.
The row's height is 40 px, `--space-2` by `--space-3` of padding.

**Moving a row.**
Rows drag by the whole row as the rail's headers do (`components/panel/Panel.prompt.md`, "Moving a panel"), between rows, to the end of a group, or into an empty group of either rail; the landing line is the same 2 px `--accent`.
From the keyboard the rows are one roving Tab stop: ↑ and ↓ move focus between rows, crossing groups and rails in reading order, and Home and End go to the first and last; ⌥↑ and ⌥↓ move the focused panel one place, crossing between its rail's top and bottom; ⌥← and ⌥→ move it to the other rail's same group, at the end nearest the middle; Space shows or hides it, Enter opens or collapses it, and P opens or closes its projects picker.
Focus follows the panel it moved.
Under the rails, one line at `--text-xs` / `--fg-3` in `KeyCap`s: "⌥↑ ⌥↓ move · ⌥← ⌥→ other rail · Space show or hide · Enter open or collapse · P projects · ⌫ remove".

**A row's projects.**
The Projects button or P opens the projects picker (`ProjectsPicker.prompt.md`) in a block right under the row, inside the same list box: `--bg-2`, a 2 px `--accent` edge on its inline start, and its content indented 40 px to line up with the title, its legend "Show {title} in".
The Projects button says the picker is open (`aria-expanded`).
Save writes the panel's projects and closes the block; Esc or Cancel closes it unsaved; either puts focus back on the row.
Reset to defaults keeps every panel's projects.

**Removing a row.**
A row of a panel the captain's crew built, or one added from elsewhere, ends with a Remove button after its switch: a 24 px `IconButton`, a 14 px Lucide trash-2 at `--fg-3`, named "Remove {title}" and saying it on rest; like the switch it takes the pointer and is no Tab stop of its own.
The app's own rows and a runbook's rows have none; the row tells which kind a panel is from the core's panel list, never from its title. ⌫ or Delete on a focused row does what its button does.
On one of the app's own rows it removes nothing and says in the row's state place, at `--text-sm` / `--fg-3`, "The app's own panels can only be hidden"; on a runbook's row, "Comes with a runbook: turn the runbook off to remove it", with a ghost `sm` Button "Runbooks" that opens Settings → Runbooks.
Leaving the row puts its state back.
The button or key turns the row into one question in place, as Remove project does: the row keeps its 40 px and its padding, the grip and title give way to the sentence at `--text-sm` / `--fg-1`, ellipsized, with the whole sentence on rest, and its end holds a `secondary` `sm` Cancel, focused so Enter never removes, beside a `danger` `sm` Remove.
The sentence is the zone's ("Remove {title}?
Its saved data goes too.", or for an added panel "Remove {title} by {maker}?
Its saved data goes, and adding it again asks you again."); `components/panel/Panel.prompt.md`, "Removing a panel".
Esc or Cancel puts the row back with focus on it.
Remove reads "Removing..." while it runs; the row then leaves the list, the feed says what was removed, and focus goes to the row now in its place, else the list's stop.
A panel a crewmate is building right now is not removed: the row says "{title} is being built by {task}.
Remove it once that task's turn ends." in `--fg-2`, the task's key a link to it, with an OK in place of the two buttons.
While a row asks, it does not drag.

**Reset.**
A ghost `Button` sm "Reset to defaults" at the section's end, disabled while a reset would change nothing saved: every panel already sits where it asks to be and no More pick or older saved place is left.
A first click arms it as a danger `Button` "Confirm reset", and leaving it disarms it; the second puts every panel back in the slot and order it asks for, and leaves each shown, hidden, open or collapsed as it was.

## Removing a panel while Your panels is off

Settings → General shows the titles of your own and added panels immediately below the off switch's explanation, including in safe mode.
Each title has a trailing Remove button with the title in its accessible name.
The row becomes the same question as in Settings → Panels, with Cancel focused and Escape closing only the question.
After Cancel, focus returns to that row's Remove button; after removal it moves to the next Remove button, the preceding one, or the switch if the list is empty.
The question says when saved data stays with another panel, and closes if the listed panel disappears or its identifying details change.
There are no switches or drag handles in this list: none of these panels is running.
