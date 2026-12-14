A group in a list where one item at a time is in use: a provider whose accounts take turns (Antigravity in Settings → Intelligence), drawn in the list's own rows rather than a box or tabs, so every item keeps its row, facts and menu.
```
●  Antigravity      ●─ Personal        WEEKLY ━━━━ 62%  on pace ✓   ⋯
   one at a time    │  Google AI Pro
●  Antigravity      ○─ Work            WEEKLY ━━━━ 85%  not active  ⋯
                       Antigravity Starter
   Make Work the active Antigravity account?          [Make Work active] [Cancel]
   Tasks on Personal move to Work and start a new conversation.
```
**The group's name.**
The first item's row names the group at the row's usual weight with "one at a time" under it in `--text-xs` mono `--fg-3`; each row after it names the group again in `--fg-3` at weight 400, so no row reads as a stray dot without a name.
With none in use the caption reads "one at a time · none active".

**The rail.**
A 2px `--line-2` line joins one 14px stop per item, drawn before the item's name; it starts at the first stop's middle and ends at the last's, crossing the rows' hairlines between them.
The stop in use is filled `--accent` with a 3px `--accent-dim` halo; every other stop is hollow, a 2px `--fg-3` ring on the row's fill, `--accent` on hover.
In a cramped column the rail keeps its place before the name.
A short line under an item's row, such as its last model check, starts at the item's name, past its stop, and the rail runs on through it to the next stop; a full-width panel under a row, such as a sign-in step, ends the rail at that row.

**The others.**
A row not in use is dimmed (its name and facts at 0.62 opacity) and says "not active" in `--fg-3` mono where its verdict goes.
A row's own state comes first: a paused row keeps Paused and a row that needs a sign-in keeps its sign-in line, and neither is dimmed twice.

**Switching asks once.**
A press on a hollow stop, or the row menu's "Make active" (whose `detail` names the item it replaces: "Replaces Personal for Antigravity work"), arms one confirm under the group's last row, as Reset model slots arms one under its row: the question in `--text-sm --fg-1`, what moves in `--fg-2`, then a small primary "Make {to} active" and a ghost Cancel.
Only the confirm's primary switches; Cancel, Escape and a press elsewhere in the group change nothing.
A stop that cannot switch now (a paused item, a computer that cannot take it yet) stays hollow and is not a button.

**Keys and names.**
The stop in use is a fact shown on rest (readme, "Facts shown on rest"), a Tab stop named "{item}, the active {group} account".
A hollow stop is a button named "{item}, not active", its rest label saying what a press does; Enter or Space arms the confirm and moves focus to its primary, and Escape closes it and puts focus back on the stop.

**A lone item draws none of it.**
With one item the row is drawn like any other: no caption, rail, stop or "not active"; there is nothing to choose between.
A provider kept to one account (`oneAccount`, Antigravity as every build ships it) always has one item, so it never draws the group, and its row's menu offers no "Make active".

**On the phone.**
The same group reads the same way, read only: the caption, the rail and the stops, and no button.

Never draw it as a radio group that switches on a press, a framed box nested inside the flat list, or tabs that fold the items into one row.
