# Can run and Runs your first mate as switches

Part 3 of the plan for a computer's switches (Can control your first mate, Can take work, Can run your first mate, Runs your first mate), from the captain's ask that "runs first mate" be active on one computer only.
Moving the first mate and keeping a copy of its record are now two switches on a computer's row in Settings → Devices, and the ⋯ menu no longer holds them.
The `home-move` line now says turning on that computer's Runs your first mate shows what differs after the move, and its card says this computer would still control the first mate and keep a copy.
The `standby-keep` line now says only the captain's turning on that computer's Can run your first mate starts a copy, and its card says to turn it on in that computer's row.
The `keep-home` card says the other stops running the first mate and keeps a copy, where it said it steps down.
The `device-ability` line no longer says a computer's last switch cannot be turned off this way: whether it is the last, counting a copy the computer keeps, is asked on the row its card opens, which asks to remove the computer instead.
The `copy-stop` line now says it stops a copy as turning off that computer's Can run your first mate does, and that a computer whose Can control and Can take work are both off keeps its copy, so removing it is `device-remove`.
Each line is read through `app_state`, so the fixed context does not grow.
These lines are not in the prompt or a tool's description: `node scripts/served-sentences.ts` lists no served sentence removed or altered.
