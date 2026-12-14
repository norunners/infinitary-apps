A view's read may name `held`, a digest of the answer it already holds to that same read, by channel and arguments.
The home answers `{ "t": "result", "ok": true, "held": true }` with no value when the answer it would send that view has that digest, and the view hands back the answer it holds.
The digest is the unpadded base64url SHA-256 of the answer's value as JSON text, the value written alone exactly as it rides in the result frame.
A view names a digest only to a home that lists this change; a home without it reads no `held` field and answers whole, as before.
The phone names no digest and reads every answer whole, as before.
