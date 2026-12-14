Adds `inf:forges:commit-identity` and the work computer order `inf:sign-ins:commit-identity` to save or clear a connection’s Git commit identity.
A supported connection reports its `commitIdentity` as a name and email, null for Git’s settings, or `unreadable` if it needs repair.
Saving or clearing requires the opaque `identityRevision` from the same row; the owning computer rejects changes to a superseded connection or observed account.
An older computer omits the field and Settings offers no editor for that connection.
