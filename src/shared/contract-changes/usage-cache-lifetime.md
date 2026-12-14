# A turn's usage names its cache lifetime

A model turn's usage adds an optional `cacheLifetime`, `1h` or `5m`: the lifetime of the conversation's newest prompt cache write, as the Claude client's usage reports it.
A home reads it from the usage a computer that runs work sends with its turn's events, keeps it in its usage ledger, and a waiting Claude crewmate's quiet look reads it there.
An older computer that runs work sends no lifetime, so the home sends its waiting crewmates no quiet look, as before.
An older home ignores the field.
