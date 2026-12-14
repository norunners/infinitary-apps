`inf:secrets:action`'s `unlock` takes an optional `password`, `{ value, create }`: the keyring password a computer's window typed for a first mate's computer whose secret store is GNOME Keyring, which unlocks its keyring, or with `create` makes its login keyring, through GNOME Keyring's own password methods instead of the store's prompt.
The Secrets view carries an optional `keyringPassword`, true while Unlock or Set up keyring there takes that password.
A window sends a password only where the view says so, so it never sends one to an older home, which reads no `keyringPassword`; such a home refuses the field.
An older window reads no `keyringPassword` and keeps Unlock off there, as before.
