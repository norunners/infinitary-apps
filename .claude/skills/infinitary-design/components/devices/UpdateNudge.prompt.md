# Update nudge

The card the app raises when a computer that runs work is connected on an older Infinitary than this computer's and the app could not update it by itself (`docs/devices.md`, "Updating by itself" and "The card that asks for it").
It is the host's own card with the Attention chip, never the first mate's, so its words are fixed and come from one shared module.

**Usually no card.**
A computer this computer can update with nothing asked of the person is updated as it connects, its running work paused for a moment and carried on after.
The feed alone says so: "Updating Infinitary on Mac mini." and then "Mac mini runs this computer's version of Infinitary now."
The card goes up only when the computer is a joined Linux computer that keeps no copy of its own or is too old to say how it was installed (never updated by itself: its card goes up at once, with nothing paused there), or when the update asked a password there, did not go through, needs a new command run there, or is for a Windows PC, or when the person said Not now for that gap.

**Card.**
Meta: the computer's name ("Mac mini", "Running as Builder").
Title: "Update Infinitary on Mac mini".
First paragraph: both versions ("Mac mini has alpha 0.4.0-alpha.70.
This computer has alpha 0.4.0-alpha.75.") and what the gap costs, and only while it costs something.
While the computer takes no work it says "It takes no new work until it is updated.
Tasks for projects set to run there wait, and Automatic skips it.
Work already running there goes on."
While it still takes work it says "It still takes work.
Updating keeps the two in step."
Second paragraph: how Update it reaches it, over Remote Login with your own SSH key, over your network, or on this computer's own Infinitary for another user on this computer; its running work stops for a moment and goes on after.
A Linux computer added by its address adds "On Ubuntu, installing its package may ask for the password of its account there."
A joined Linux computer that takes the package install order reads "It runs Infinitary's Ubuntu package.
Update it asks for the password of its account there, here in Devices, then installs the new package over this connection, with no Remote Login."
One that keeps no copy of its own and takes no install order, whose package line is known, adds a paragraph with the line in mono; Devices holds its Copy.
When its work names its package kind, such as an rpm, the line is that package's and the paragraph reads "This line updates it there by hand:".
When its older work names no kind, the line is a guess at Infinitary's Ubuntu package, and the paragraph reads "If it runs Infinitary's Ubuntu package, this line updates it there by hand:".
Any other joined Linux computer that keeps no copy of its own reads "It keeps no copy of Infinitary for this connection to replace.
If it runs Infinitary's Ubuntu package on Ubuntu 24.04 or 26.04, Devices updates that package over Remote Login.
Remote Login may ask for the password of its account there.
Otherwise, update Infinitary on that computer."
An older joined Linux computer that does not say reads "Its older Infinitary does not say how it was installed." and names both routes: a copy of its own over this connection, or that package over Remote Login instead.
Those sentences and a package refusal's lines are saved facts, worded in each reader's language, on this card and on the first mate's offer for the same computer.
A Mac a command added that downloads its update itself reads "It downloads this computer's version of Infinitary, or this computer sends its own copy over your network, with a count."
(`AddAMac.prompt.md`, "Updating any other computer").
A computer too old to update from here says "Its version of Infinitary is too old to update from here, so it needs a new command.", and its button reads Make the command.
After a refused update, the person's own or the one the app tried by itself, the card returns once with a third paragraph carrying the refusal; a later refusal replaces it whole.

**Buttons.**
Update it (default) opens Settings → Devices and the update runs on arrival, so the row reads "Updating Infinitary on Mac mini…".
For a joined Linux computer Update it takes the route its row's Match takes: the package route at once for one that keeps no copy, or the connection first and then the package route for one too old to say, with any address, confirmation or approval question under that worker's row (`DevicesTab.prompt.md`, "Another version").
Not now holds the card away until a version changes, and nothing updates that computer by itself for that gap.

**When.**
Once per gap, one feed line; it comes down by itself when the computer runs this computer's version.
The first mate's offer to update the same computer never makes a second card.

**Running this computer's code.**
When this computer runs Infinitary from its code and a Mac that runs work runs another build, the app matches it by itself once the person has said yes for that Mac; before that it asks once.
Meta: the computer's name.
Title: "Run this computer's code on Mac mini?".
First paragraph: "This computer runs Infinitary from its code at commit 1a2b3c4, and Mac mini runs another build.
Match has Mac mini get that committed code, build it and start from it.
Changes not committed stay on this computer."
Second paragraph: "You are asked once for Mac mini.
After that, it matches this computer by itself whenever this computer runs other code."
Third paragraph: "The first time, Mac mini may ask once for its Mac password, so this build can read the passwords saved there."
After a match that did not go through, a last paragraph: "The last match did not go through." and why.
Buttons: Match it (default), which opens Settings → Devices with the match running, and Not now, which holds the card away for that commit.
For a Mac already allowed, the card comes back only after a match that did not go through: title "Match Mac mini again?", the first paragraph and the last, without the second and third, and Match again (default) beside Not now.

**The app open on another computer.**
That app updates itself to this computer's version while nobody uses it there, with no card (`DevicesTab.prompt.md`, "Each copy's version").
A card of its own goes up only when the app said it cannot do it by itself, or tried and it did not go through.
Meta: the computer's name.
Title: "Update the app on Mac mini".
First paragraph: "The app open on Mac mini has Infinitary 0.8.3, and the first mate runs Infinitary 0.8.4."
Second paragraph, for one that cannot: "Its app cannot update to Infinitary 0.8.4 by itself." and what to do there, such as "A package manager installed it there, so update it there with that package manager."; for one that failed: "It tried to update by itself, and it did not go through.
Update app on its row in Settings → Devices tries again."
A third paragraph, "It said: …", carries the app's own words when it gave any.
Buttons: Got it alone for one that cannot, since nothing here installs it; Open Devices (default) and Not now for one that failed.
Not now holds it for that gap and step; it comes down by itself once the app follows, runs this computer's version, or closes.
