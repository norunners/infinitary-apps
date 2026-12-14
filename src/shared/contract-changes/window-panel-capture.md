# The window photographs a panel for its first mate

A first mate a command started asks the window opened beside it the new `capture-panel` kind of `inf:own-window:ask`, naming one panel and one token theme, since only the window's own program draws the panels.
The window answers with the new `capture-panel` answer: the picture as base64 PNG with its size, or `no-panel` when it draws no such panel, or `no-window` when its program has no window open.
The window sends `inf:own-window:answer` in parts when it is longer than a frame allows, as a message's pictures go (`message-picture-sets`).
A first mate asks only a window that lists this change; a window from before is never asked, and the crewmate's capture says the window must be opened again.
