A task's priority at a glance: a 12 px chevron beside the shared status mark, on open and active work only.
```jsx
<TaskPriorityMark task={{priority: 0, status: "active"}}/>
```
Levels: urgent (priority 0) is two chevrons pointing up in `--warn`; high (1) is one chevron up in `--fg-2`; low (3) is one chevron down in `--fg-3`.
Normal (2), the default most tasks keep, any other number and closed work draw nothing, so most rows stay as they were and a card about no task never draws one.
Its word (Urgent, High, Low, the same words as the record's Priority cell) is its accessible name and shows in the app's rest label when the pointer rests on it.
Inside a row, tile or key that is the Tab stop it takes no focus of its own, and a row or tile adds the word to its own accessible label after its status; in a past card's strip, which holds no stop, it is a Tab stop of its own (`focusable`) whose focus shows the word as rest does.
It sits between the status mark and the key: in a board tile's head in its own place, so a dim word never hides it; leading a Tasks row's title, so a normal row keeps its width; before the key in a card list row, where every row keeps a slot for it while any row holds a mark, so keys and titles stay in line; before the key in a card's head and a past card's strip; and before the key at the top of the phone's record.
The crew summary names it as the record does, a Priority cell with its word.
Nothing sets priority from the window and the mark changes no order: lists already sort by priority.
`TaskPriorityGlyph` draws a level's chevrons alone, hidden from assistive technology and with no rest label, beside a word that already names it, such as a Tasks group's header under By priority (`../now/NowPanel.prompt.md`, "By priority").
