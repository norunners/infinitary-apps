The projects picker: which projects a setting applies to, opened in place under the row it sets (`src/renderer/src/settings/ProjectsPicker.tsx`).
It is built for a hundred projects, so it is never a dropdown; Settings → Panels uses it for a panel's projects (`PanelsSettings.prompt.md`, "A row's projects"), and an account's Use on uses it to choose the projects an account serves, under an account row, a Custom API connection, or a new account's one question (`src/renderer/src/accounts/UseOnPanel.tsx`).

**The question.**
A legend naming what it sets at `--text-sm` / `--fg-1` / 500 ("Show Tasks in"), over two radios on one line: "All projects", the default, and "Selected projects".
All projects is one click and covers projects added later too, so nobody ticks every project by hand.
Focus lands on the checked radio's group when the picker opens.

**Selected projects.**
Under the radios, indented 22 px to line up with their labels:

1. A search field, "Search by name or key", matching a project's name or key in any case, with a mono 11 px `--fg-3` count at its end, "2 of 87 selected", which counts every chosen project the picker lists, hidden by the search or not.
2. Two ghost `sm` Buttons: "Select all shown" ticks every project the search shows, and "Clear" unticks every listed project; each is off when it would change nothing.
3. The list: one checkbox row per project not archived (Use on also lists an archived project the account still names, so it can be unticked), its name at `--fg-1`, ellipsized, then its key in mono 11 px `--fg-3`; at most 240 px tall, scrolling past that.
   The projects already saved come first, fixed in the order the picker opened with, so a tick never moves a row under the pointer.
   A search that matches nothing says "No project matches".

A chosen project stays chosen while the search hides it.
A saved id of a project archived or removed since is not listed, is kept as saved, and counts nowhere; Use on alone drops a removed project's id on Save, as it always has.

**Saving.**
A primary `sm` "Save" and a ghost `sm` "Cancel" end the picker.
Save is off while Selected projects names no project, saying "Choose at least one project" on rest; it reads pending while the write runs and closes the picker when it lands, and a refusal stays in the picker as one `--danger` line.
Esc anywhere in the picker, or Cancel, closes it unsaved; focus goes back to where it was when the picker opened.

**The tag.**
A setting on Selected projects shows a quiet tag on its row: mono 11 px `--fg-3` in a `--line-1` hairline box with `--radius-s`, counting the listed projects it names ("2 projects"), and naming them on rest ("Shown only in acme-api and website").
A setting on All projects shows no tag.
