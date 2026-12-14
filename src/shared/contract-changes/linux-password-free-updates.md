A deb or rpm whose package ships its own updater can install updates with no password once its person allows it (docs/linux-packages.md, "Updates with no password").
`UpdateStatus` adds the optional `passwordFree`, with `on` and the one `line` that allows it at the computer; an older window ignores it and shows the password prompt as before.
`UpdateInstallOptions` adds the optional `allowPasswordFree`, which only the computer's own window sends; an older core refuses the unknown field, so a window sends it only beside a status that carried `passwordFree`.
The request `inf:update:password-free-off` turns it off and answers the status; an older core has no such request, and its window never offers Turn off.
`HomeUpdate` adds the optional `passwordLine` beside an update that asks for a password at that computer; an older view shows the home's reason alone.
A work computer whose account may run the updater with no password says no `systemPackage` in its hello, so its home updates it with the update order as any computer that updates itself.
Such a worker installs only the home's own version, the welcome's `appVersion` (`local-yes`), so an older home, whose welcome names none, gets the card instead of an update.
