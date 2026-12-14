# An MCP server's sign-in with the person's own app

`inf:integrations:add`'s second argument takes an optional `app`, `{ clientId, clientSecret? }`: the app the person registered at a sign-in that lets no app register itself, with which the sign-in runs, returning to the fixed address `mcpOwnAppReturn` names, and whose secret the home keeps in Secrets.
A view's `ThisMac` says `mcpOwnApps` when its home lists this change.
An older home refuses a request with `app` as malformed, so a window whose home does not list this change offers no app fields and sends none.
