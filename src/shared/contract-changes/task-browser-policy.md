Adds the optional work roster field `taskCommands`, which reports the shell channel separately from the browser engine, and the `inf:task-browser:policy` order, which applies the home's managed browser policy on a work computer.
An older home reads the browser engine flag as before; a new home reads the older flag for both capabilities only when `taskCommands` is absent.
A home sends the policy order only to a computer that lists this change.
The Website Sign-ins view identifies a worker whose policy disables browsers, so its saved data remains removable without offering edits.
The browser return event can carry the handle of a policy-cancelled handoff. The worker policy event refreshes the desktop’s retained-data settings.
