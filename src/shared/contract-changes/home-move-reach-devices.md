A home's Ready list for moving its first mate asks your other devices to check the computer it moves to, while that computer listens for `inf:home:reach`.
A computer that runs work answers the new order `inf:home:dial`, with the addresses to dial and the pin of the key that must answer there.
A window answers the same ask as `inf:devices:reach`, a new window ask sent by `inf:view:ask` and answered by `inf:view:answer`.
Each dials every address at once, pinned to that key, for 5 seconds each, and answers each address, with `why` (`no-answer`, `refused` or `other-key`) where that key did not answer.
A Ready list line may carry `tone: "warn"`, a note shown in `--warn` that still lets the move start; an older view shows it as any note.
The home asks only a computer or window whose hello lists this change; an older one, and a phone, read as not checked on the Ready list.
