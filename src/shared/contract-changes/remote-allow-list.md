# Remote access by kind

An organization's policy may carry `allowRemoteAccess`, the kinds of remote connection it allows: `phones`, `computer-windows`, `work-computers` and `this-computer-users` (`docs/managed-policy.md`, "Remote access by kind").
A computer's policy report, `inf:work:policy`, carries `allowRemoteAccess` in each source's values and in `effective`, the kinds every source that names it lists or null while none names it; a home without this change drops the field, and one with it reads an older report's as null.
A switch of a device on the list may read fixed with the reason `policy`, where the organization keeps that switch's kind of connection closed.
A view whose hello does not list this change is sent such a switch off with no reason, as one the captain turned off.
A connection of a kind the policy no longer allows is closed at once, as a connection is when remote access is off, and its device dials again and is refused until the policy allows it.
