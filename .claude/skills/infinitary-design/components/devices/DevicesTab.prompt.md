Settings → Devices on the computer where the first mate lives (captain's picks on FI3-681 and FI3-682, 2026-10-03): a topology and a list of your devices, one inspector, and the link or command that adds a computer.
A wide tab after Usage.
How a device joins and what keeps it out are pairing's rules, in the app's `docs/devices.md`; this page is how they look and read.
Adding a computer is `AddAMac.prompt.md`, signing in on it `SignInOnAMac.prompt.md`, and giving it a project `RunsOn.prompt.md`.
```jsx
<DevicesTab devices={[THIS_MAC]} address={{value:"192.168.1.20",kind:"this network"}}/>                        // nothing added yet
<DevicesTab devices={[THIS_MAC,BUILDER,AIR,MINI]} />
<DevicesTab devices={[THIS_MAC,AIR]} panel={{kind:"command",text:COMMAND,secondsLeft:581}}/>                   // a command is open
```
**The picture.**
The first mate lives on one computer.
Every other computer the person adds can control that first mate while Infinitary is open on it, and can run the work of a project set to run on it.
Running as another user on this computer runs work with sign-ins of its own, and controls the first mate only once the first mate moves there.
Like every user on the computer, it can read files in the person's home folder outside private folders such as Desktop and Documents, and the tab says so (`AddAMac.prompt.md`).
Adding a computer changes nothing by itself.
Every computer on the list can act as the person, the same as this computer, so the person adds only their own computers.
The iPhone and iPad app joins the same list as a phone, never runs work, and initially reads only (`PhoneView.prompt.md`).
A computer added before every computer could do both keeps what it could do - only controlling, or only running work - until it is added again; its row reads as a computer that controls or as a computer that runs work.

**Your first mates** (the captain's ask: "let's plan a similar functionality on desktop app", after the phone's).
On every desktop the tab opens with a micro label `YOUR FIRST MATES`, the line "The window shows one at a time.
Switch at the top of the window, or here.", and one box in the Projects list's shape with a row per first mate this computer keeps: this computer's own first, where it hosts one, then each kept one in the order it was added.
A row: a `StatusDot` (`ok`, `warn` for one not answering from here or out of reach, or `idle` for one that cannot be controlled from here), the computer's name, and a `--text-sm --fg-2` line, "Shown now", "On this computer", "Answers now", "Not answering from here", "Cannot control it" (with no Switch button, as its Can control your first mate is off for this computer; while its computer is out of reach, the one whose work runs here adds a `warn` dot, the line "MacBook Pro is out of reach." under it, a `fm-devices-detail` line saying when this computer's copy is from, as the section below says it and its question keeps, and a secondary "Take over", labeled "Take over from MacBook Pro", whose press turns the row into Take over's question in place, as the section below asks; until MacBook Pro said what taking over needs, the detail adds the section's never-told line and the button is disabled) or "Checking…", joined by " · " with "This computer takes work for it" for the one whose work runs here, or "MacBook Pro lists this computer as one that runs work; none runs here" for one an older first mate listed so.
The window shows one at a time, so the shown row keeps the full look and every other row is gray (the captain's ask: "the active one should remain normal, while inactive ones use gray").
The shown row's dot is the only one that glows, and its name stays `--fg-1`.
Every other row's name is `--fg-3` and its dot `idle`, except a first mate not answering from here, whose dot stays `warn`; its line under the name still says how it answers.
The shown row keeps its look while its Leave question is open.
Every row the window does not show has a small secondary "Switch" (named "Switch to MacBook Pro"); the shown row, when it is another computer's, has a small secondary "Leave", which asks in place as the Controlling row's Leave does.
Under the box, "Add another first mate" as a micro label beside "+ Paste its link" and "+ Join by its address" (`JoinAnotherMac.prompt.md`), with no "+ Set up from your first mate's computer", which stays at a first launch with no work and no first mate.
The label and chips sit in one row aligned to the box's left edge, with no hairline above them: the box's edge already separates them, and the first launch's centered group under a hairline belongs to the stage.
Its question ends "Your other first mates stay.
Switch between them at the top of the window." and never says it runs work.
On a computer that keeps only one other computer's first mate, the `CONTROLLING` section stays as it is (`RemoteControl.prompt.md`) and this section holds only Add another first mate, under it.
With several kept, the shown first mate's own Devices tab follows the first mates section, as `CONTROLLING`'s does, without its row.

**Your devices.**
A micro label `YOUR DEVICES` (captain's pick), then one `--text-sm --fg-2` line: "Your first mate lives on this computer.
Its tasks and conversation stay here.
From any computer you add you can control it, and any computer you add can run a project's work.
Running as another user on this computer runs work, and your first mate can move there.
Like every user here, it can read files in your home folder."
The default Map is 380 px high and centers a cyan tesseract with quiet wireframe devices at fixed seats around it.
Use up to eight seats, then six, four or two as the tab narrows, with a fleet-wide count and a shape-coded edge legend: solid for contact, dots for an attempt, and a capped gap for out of reach.
Map and List select by device ID, use ordinary buttons and show the same inspector below.
Each line carries its words in a small box between the two tiles (INF-9862's approved plan, captain's pick: on the line), `--font-mono` 11px on `--bg-0` with a `--line-1` border: "Connected" in `--accent`, "Connecting" and "Out of reach" in `--fg-2`, "Signing in" in `--accent`, and "No Tailscale" in `--warn` with a `--warn` border.
A line that cannot use Tailscale, because either end is off, is drawn `--warn` at 1.75px whatever its shape; a capped gap breaks around its words, which stand on two lines when it is out of reach as well; words longer than the run between two tiles stand beside the line, off it by the focus ring's room.
While this computer is off Tailscale every line turns `--warn` and its tile adds "No Tailscale" under its name; tiles keep their picture and name, and longer statuses stay under the name.
The words' room counts as the tiles' does: a map too narrow for them, or whose words would cover a tile or each other, falls back to List, where each tile's status line carries "No Tailscale" and "Signing in".
The bar adds " · 3 of 4 on Tailscale" after the connected count, in `--warn` while any device is off; the legend adds "No Tailscale" as a `--warn` solid line.
Start with home selected; show Preferred address before Local address when available, and keep other users of this computer there.
Only home displays a selected standby's saved takeover endpoints, with their provenance, never as a live status.
The inspector uses the Projects list's box and the existing device row shape:
- This computer, first and always: the name "This computer", the mono line "MacBook Pro · your first mate lives here", the summary "Runs notes · Signed in to Codex, Claude and GitHub", its task count, and a ⋯ holding Rename alone, never Remove.
- Running as another user, right after This computer: the name "Running as Builder", the mono line "another user on this computer · runs work only, while Builder is logged in".
- A selected peer by the name the person chose for it (below, "Rename"), else by its own name, drawn as text because the computer chose it: the mono line "a computer · joined today 14:06", or "a computer · sam@mini.local" when it was added by its address; a phone's reads "a phone · joined today 14:06".

The summary line is "Runs website and api" or "Runs no project yet", then "Signed in to Codex, Claude and GitHub" or "No sign-ins yet".
It leads with "Controlling your first mate now" while Infinitary is open on that computer.
A Windows PC that joined from its window controls and runs work as a Mac does, and reads the same.
On another version, its line ends "Install the newer Infinitary on that computer.", since no update reaches a Windows PC yet, and it has no Match button.
On the right one mono status - "1 task" in `--accent`, "idle", "connecting" while its SSH connection is being made, or "out of reach since 14:02" in `--warn` - then the row's ⋯ (below, "The row").
The dot is `ok` while the device answers, `idle` while its connection is being made (its status reads "connecting"), and `warn` while it is out of reach.
While Infinitary there is updated, its row follows the update's step in place of the status, even when Devices opened part way, and its dot is `idle` while it is out of reach; the Map reads "Updating" on a dotted edge, never Out of reach, for up to three minutes heard from nowhere.
A mono line too long for the row wraps between its parts; only a part wider than the whole line, such as a long address, wraps inside itself.
Out of reach, the status reads "out of reach since 14:02"; a user who has not logged in since a restart reads "not logged in since this computer restarted" (`RunsOn.prompt.md` has their feed lines).
A phone or a Mac that only controls reads "seen just now" while it answers.
The box's foot is the `ConnectChips` row shape: the micro label `ADD` and three chips, "+ A computer", "+ A phone" and "+ Running as another user".
A phone opens the two-step scan-code panel described in `PhoneView.prompt.md`: a code for the App Store listing, beside one for Google Play once Infinitary is listed there, then the pairing code.
Every build shows all three chips, installed and development alike.

**The row** (INF-5506's approved plan: "the calmest row, and each of these actions takes one more click to reach").
Every device's row has the same shape, a head, plain facts, and strips:
- The head: the dot, the name, one status on the right, and a ⋯ `RowMenu` whose label is "Mac mini actions".
  The status is the one word for where it stands - its tasks, "idle", "connecting", "setting up", "no new work", or since when it is out of reach - and never repeats on the facts below.
- The facts, inset under the name: the mono line that says what the device is and where, ending "Infinitary 0.8.4" when every copy on it runs this computer's version; the summary; any version line that is only a fact; in a window of another computer, where its copy stands; and the phone's approvals.
- One strip per thing that needs the captain, each a `--text-sm` sentence with its one small secondary button on the right, over a 1px `--line-1` rule.
  A strip in `--warn` says something is wrong; the rest read `--fg-1`.
  The strips stand in this order, and a row shows only those that apply: a removal waiting, with "Keep it"; a stopped SSH connection, with "Try again"; the old address, with "Make a command"; work not set up, with "Fix it"; held on the local network, with "Add it by its address"; automatic startup, with no button; another version, with "Match"; an earlier entry, with "Carry its tasks on here"; tasks waiting on a computer out of reach, "Its 2 tasks wait until it is back.", with "Move its tasks to…"; an app behind this computer's, with no button; and the step that app is at as it follows this computer's version, with "Update app".

The ⋯ holds the rare actions, in this order: "Rename", "Change address", then a separator and "Remove" in the danger tone; moving the first mate and keeping a copy are switches (below, "What it can do").
Each item after Rename stands only where the rules below offer it; a phone's ⋯ holds Rename, a separator and Remove, and so every row has a ⋯.
The ⋯ is a Tab stop; Enter or Space opens it, the arrows walk its items, Escape closes it without touching a question open beside the row, and focus comes back to the ⋯ after a pick or when the question an item opened closes.

**Rename** (INF-8443's approved plan, part 2: "Rename on its row in Settings → Devices, and by asking the first mate").
"Rename" is the first item in every row's ⋯, phones and This computer included; the first mate renames the same way when asked, and the phone offers no Rename.
It turns the row into one question in place, Change address's shape: "What to call Kun's Mac mini", always by its own name, over two `--text-sm --fg-2` lines, "Every place in Infinitary shows this name." and "Its own name stays Kun's Mac mini.
Leave it empty to go back to it.", then an `Input`, not mono because a person typed it, holding the name it shows now, focused with its text selected, a small primary "Save" and a ghost "Cancel".
Enter saves, Escape or Cancel closes it with nothing saved, and focus comes back to the ⋯ either way.
Save stands disabled while the field holds the name already shown; an empty field saves, sending the device back to its own name.
A refusal, such as a name another device already shows, stands under the field in `--warn` and keeps the question open with what was typed.
A renamed row draws its chosen name, and its mono line adds the part "its own name Kun's Mac mini" before its version; another user on this computer adds nothing, because its line already names Builder and its own name is this computer's.
This computer's row keeps "This computer" in its own window, and once renamed its mono line adds "shown as mini" and "its own name MacBook Pro"; a computer that controls it shows the chosen name there, which is where its row's name comes from.

**Built-in Tailscale on a row** (INF-9862's approved plan, captain's pick: on this computer's own row in Your devices).
On the first mate's computer, its own built-in Tailscale is a row of Ways to reach, titled "Tailscale".
Every other connected desktop computer's row adds, under its facts and above a `--line-1` rule, the same row titled "Tailscale on MacBook Air", with its switch, sign-in link, status and Sign out, set on that computer through the first mate's computer.
On a computer that controls the first mate, that computer's own row draws "Tailscale on this computer" in its place, read and set on this computer itself; it never stands under `CONTROLLING`, which holds only what happens on the other computer.
It shows wherever this computer's row shows, and so waits with the rest of the list while the first mate's computer is too old to answer it.
Under its switch, a Tailscale row says where its device stands in one `--text-sm` line, with no status line of its own while it is off: "Not on Tailscale.
On another network, Linux Box cannot reach this computer." in `--warn` with a `warn` dot (the first mate's computer's own row: "your other devices cannot reach this computer"), "On another Tailscale network, work.example.org. …" in `--warn` when it runs on another tailnet, and "On Tailscale through the Tailscale app.
Built-in Tailscale is not needed there." in `--fg-2` with an `ok` dot when it holds the Tailscale app's address; a phone or computer too old to say reads nothing.
A phone's row adds the same row titled "Tailscale on iPhone" with no switch, since only the phone turns it on: "On Tailscale in Infinitary." or the Tailscale app's line with an `ok` dot, or, with a `warn` dot, "Not on Tailscale.
On another network, iPhone cannot reach this computer." then "Turn it on in Infinitary on iPhone, under Settings, Devices.", each in `--warn`.
While the first mate's computer cannot answer the list at all, such as while it is out of reach, this computer's row stands alone under the first mate's ways, named "This computer" with the mono line "Your other devices show once MacBook Pro answers.", and "Tailscale on this computer" under it, since built-in Tailscale is how this computer reaches the first mate from another network (the captain's pick on INF-10169's review).

**What it can do** (the captain's ask: "every connected machine to toggle a few independent settings: can control first mate ... can take work"; their pick "in-view": the switches sit in view on the selected row, with the question asked in place).
Under the facts of every device's row, This computer's included, the micro label "What it can do" (`--text-xs --fg-3`) over two rows, four in the first mate's own window on a computer that could run it (below), each the switch's name in `--text-sm --fg-1`, one `--text-sm --fg-2` line under it, and the core `Switch` on the right, named for a screen reader as "Mac mini can control your first mate":
- "Can control your first mate", with "Infinitary open there shows your first mate and its cards."
- "Can take work", with "New tasks can start there."
- "Can run your first mate", with "It keeps a live copy of your first mate, so it can take over if the computer that runs it is out of reach."
- "Runs your first mate", with "Turn on to move your first mate here.
  Only one computer runs it."
  The last two (part 3 of the same plan: "runs first mate can only be active on one machine") stand only where the first mate lives; a window of another computer shows the first two.
  On This computer's row they read "It holds your first mate's record." and "Your first mate runs here.
  Only one computer runs it.", both on.
  Under Can run stands where the copy stands (below, "Keeping a copy") and a small ghost "Ready to take over", which opens its list.
  A switch the device lacks the part for stays a Tab stop, `off`, with its reason in place of its line and as the switch's note: "A phone only controls.", "Infinitary opened as Builder is Builder's own.", "It runs a first mate of its own or takes work for another, so it only controls this one.", "It is a second Infinitary on the first mate's computer, which already takes the work.", "Joined before computers could do both.
  Add it again to change this."; This computer's Can take work reads "The computer that runs your first mate always takes work.", and in a window of another computer its Can control reads "It runs your first mate, so it always controls it."
  While no other computer could run the first mate, This computer's Can control, Can run and Runs read "No other computer could run your first mate yet."
  No switch waits on another.
  Turning Can control, Can take work or Can run on happens at once and asks nothing.
  Turning Runs on for another computer opens the move's Ready list under the row (below, "Moving your first mate"), which adds "Once your first mate runs there, Mac mini can control and run it." and what this computer keeps; the switch turns on only once the first mate runs there.
  On This computer's row, turning off Runs, Can run or Can control asks in place "Your first mate runs here.
  Move it to which computer first?" over what this computer keeps, "This computer keeps Can control and Can run your first mate on, and keeps taking work.", "This computer then stops controlling your first mate.
  It keeps a copy, so it can run it again, and keeps taking work." or "This computer then keeps no copy.
  It still controls your first mate and takes work.", with a ghost "Keep it on", focused, and a small secondary "Move to Mac mini" for each computer that could run it, which opens that computer's Ready list.
  Turning one off opens one question in place under that switch, `RemoveProject`'s shape, with a small ghost "Keep it on" focused, so Enter never turns it off, and a small danger "Turn off":
- "Stop Mac mini controlling your first mate?
  Infinitary open there stops showing your first mate at once.
  It keeps taking work.", adding "It also stops approving secret uses." for a Mac and "You are using it now." while its window is connected.
- "Stop giving Mac mini work?
  Tasks already there finish there.
  No new task starts there.", adding "New tasks for website and api start on Kun's MacBook Pro instead." when projects run there.
- "Stop keeping a copy on Mac mini?
  It can no longer take over while MacBook Pro is out of reach.", for Can run on another computer.
  Turning off the last of Can control, Can take work and Can run your first mate asks instead "Mac mini would have nothing left to do.
  Remove it?" with a ghost "Keep it", focused, and a danger "Remove", which opens Remove's own question.
  Escape closes the question and gives focus back to its switch.
  A refusal stands under the switches in `--warn`, such as "What each computer may do cannot be read right now, so nothing changed."
  A row with only one of those three on leads its summary with "Takes work only", "Controls only" or "Keeps a copy only"; a switch off only for a missing part leads with nothing.
  Can run and Runs stay off and fixed on a row being removed, "It is being removed, so your first mate never moves there or keeps a copy there.", and fixed as they are while it settles, "Wait until it finishes updating or being reached again."
  A card from the first mate opens this tab on that row: one to turn a switch on turns it, and one to turn a switch off arrives with its question asked.
  Activity says each change, naming the window it was changed on when that was another computer's: "Mac mini can no longer control your first mate.
  Changed on MacBook Air.", "Mac mini takes no new work.", "Mac mini can take work again."

**Approving secret uses** (INF-1690 piece 4, captain's pick: "In Devices, as a switch on the paired iPhone"; INF-4207 decision 8 adds a Mac "set up once on the home, like a phone").
While Secrets are set up and open on this computer, the row of each phone, and of each Mac that controls this computer, adds, under its summary, the core `Switch` with its label "Approves secret uses" after it, then one `--text-sm --fg-2` line that says where it stands.
A build without protected storage, or storage that is not open, draws no switch.
Off, there is no line.
Turned on, it reads on at once and the line says "Waiting for Kun's iPhone.
Open Infinitary there to show its code."; once the phone offers its key it says "Kun's iPhone offered its key.
Check that the card's code matches the one Kun's iPhone shows.", with a small secondary Button "Compare codes" that shows the host's code card, which stays the one confirmation, asking for this computer's own Touch ID or password.
Confirmed, the line reads "Each Allow there asks for its own Face ID, Touch ID, passcode or password.
Code 1234 5678."
Turning it off before the card is confirmed takes the card down; turning it off once the phone approves asks under the switch, never on a card: "Stop approvals from Kun's iPhone?", its two sentences, a small secondary "Keep approvals", focused, and a small danger "Stop approvals", which asks this computer's own confirmation; until it is answered the switch stays on, and Keep approvals returns focus to the switch.
The switch takes Tab and answers Space, like every switch.
On the phone, its Settings shows the same switch under Secrets approvals; it only turns on there, and while on it says to turn it off in Settings → Devices on the computer.
On a Mac, Infinitary's window shows this computer's own cards: the code card adds one line, "This Mac shows the code 1234 5678.", for the comparison.
A use card there is cut down as a phone's is: while that Mac approves, it offers "Only this time", the primary, and "Not now", a ghost; a lasting allowance stays this computer's, so the card leaves out the line explaining it and adds one line in its own fine print: "Save a decision on MacBook Pro.
This Mac can allow one use at a time."
While it does not approve, the card offers only "Not now", leaves out the lines explaining each allow, and adds one line in its fine print naming where to set it up: "This Mac does not approve Secrets uses.
To set it up, turn on Approves secret uses on its row in Settings, Devices, then confirm it on MacBook Pro."
A window that can keep no approval key, as on Linux, names where to answer instead: "This computer cannot approve Secrets uses.
Allow this use on MacBook Pro, or on a phone or Mac set up to approve them."

**Bringing a computer back.**
A computer that runs work looks for this computer where its link or command said, so after this computer's address changes it stays out of reach until it hears where this computer is now (`AddAMac.prompt.md`, "Finding this computer again").
Another user on this computer looks for it at the address a computer uses for itself, which a new network never moves, so only a change of where Infinitary listens on this computer itself strands it.
When this computer's address changed since the computer was last in reach, its row adds one strip, and the way back:
- another computer added by a command: "It still looks for this computer at its old address.
  A new command run there brings it back.", with a small secondary Button "Make a command", which opens the command panel for another computer.
- another user on this computer: "It still looks for this computer at its old address.
  A new command run as Builder brings it back.", with "Make a command", which opens the command panel for another user.

Back in reach, the strip goes, and the row reads its tasks or "idle" with what it ran before.
The line never stands while this computer is on no network: nothing reaches this computer then, wherever it looks.
A computer added by its address never takes the line: this computer's own SSH connection follows this computer wherever it is (below, "Reached over your SSH").

**Held on the local network** (captain's pick on FI3-1001).
A computer added by a command runs its work in the background, and its work dials this computer itself.
On the local network macOS holds that dial until someone at that computer allows Infinitary there, so a computer with no one at its screen joins and then never comes into reach.
While a computer a command added has not reached this computer since it joined, and it looks for this computer at an address on the local network, its row adds one strip: "It has not reached this computer since it joined. macOS lets Infinitary on Mac mini use your local network only once someone there allows it.
Added by its address, this computer reaches it with your SSH key instead."
Its status reads "out of reach", with no time since, because it never was in reach.
The strip's button is a small secondary "Add it by its address".
It turns the row into one question in place, Change address's shape: "Where to reach Mac mini" over "The address you use with SSH for it, as sam.
Remote Login must be on there.", a mono `Input` with the placeholder "sam@mini.local", a small primary "Add it" and a ghost "Cancel".
Add it there is + A computer's address form: the row reads "Checking sam@mini.local…", "Reaching sam@mini.local with your SSH key…", then "Telling Mac mini where this computer is now…", and Mac mini stays the same computer on the list, reached over this computer's own SSH from then on (`AddAMac.prompt.md`, "Finding this computer again").
Once its work reaches this computer, by either way, the line and the button go for good.
A private network's address, such as Tailscale's, is not the local network, and another user on this computer looks for it on this computer itself, so neither takes the line.
A computer whose command named an address this computer no longer has takes "Bringing a computer back" instead: the old address is the first thing to mend.

**A Mac that has not finished setting up** (the captain's ask on INF-4835: "Set it up again by itself, and say why when it still cannot").
A Mac that joined with its window also runs its work in the background, and its window sets that work up again by itself at every connection to its home, the first of each launch included and never before a welcome.
While its window is connected and its work cannot start, its row adds one strip naming why, such as "Its work cannot start: Infinitary on iMac is not allowed to run in the background.
On a Mac, turn it on there in System Settings › General › Login Items.", with a small secondary "Fix it".
Fix it asks that Mac's window to check its work again now; nothing else changes on the row until the window says what it found.
The reasons are another first mate's work there, this first mate's work under another entry on the list, an earlier removal there not finished, the app opened from a disk image or its download folder, the background refused, no background to use, and a run that has not reached this computer.
Held on the local network keeps its own strip beneath instead of a second one saying the same.
While its work is starting the strip reads "Its work on iMac is starting.", the status reads "setting up" in `--fg-2`, and there is no Fix it.
Once its work is in reach the line and the button go.
While this computer updates or restarts that Mac's work, the row reads updating and adds no strip for a run that has not reached it yet.

The joining window says the same from its side, in the quiet strip under the input the voice and diagnostics notices wear (`voice/VoiceInput.prompt.md`, "Under the pill"): one `--text-sm --fg-2` line naming why, such as "This computer cannot run work for MacBook Pro: Infinitary is not allowed to run in the background.
On a Mac, turn it on in System Settings › General › Login Items, then try again.", a small ghost "Not now", and one small secondary "Try again", which reads "Trying again" while the check runs.
It shows only while its work cannot start or has not reached that computer, never while it is starting or that computer updates it, and goes once its work is in reach; the window checks again by itself as it comes back to the front, so a trip to System Settings clears it.
A run that has not reached that computer reads "This window reaches MacBook Pro, but the work this computer runs for it in the background has not reached it.", so the line never reads as if the window itself had not.
Not now folds it into a quiet ghost line at the top bar's left, after the line that names the other computer: a 6px `--warn` dot and the state it leaves this computer in, "No new work here", in `--text-sm`, whose press opens the notice again.
It stays folded while the window runs and the reason stays the same; a new reason, or a stop after the work ran, shows it whole again.

**Reached over your SSH.**
A computer added by its address is reached over this computer's own SSH connection while Infinitary runs here, and while it is out of reach its status says where that connection stands: "connecting using SSH…" before its work said hello through it, "reconnecting using SSH…" while this computer tries again by itself after a connection it had before, "connecting using SSH…" for every try of a computer never seen, whether a first attempt failed or it dropped before its first hello, "starts the next time sam logs in there" while nobody is logged in there as that user, and "could not start" when that user's session holds no background work, which no login mends.
In reach through it, its status is its tasks or "idle", like any computer's; its dot is `ok` while connected and `idle` while connecting or reconnecting.
The state reads "connecting" during a fresh attempt, then shows the SSH retry while this computer keeps trying; "out of reach" in `--warn` is for a device without contact or an active attempt.
When only the captain can mend it, this computer stops trying: the status reads "out of reach since 14:02", and the reason's two lines stand as one strip in `--warn` - "sam@mini.local does not answer as the computer this computer reached before.
If you did not set it up again, someone may be in between.
Check it, then try again.", or a refused or locked key, a key the app that holds it did not approve ("Could not sign in to sam@mini.local.
The app that holds your SSH key did not approve it.
This computer tries again when it wakes and every few minutes.
Approve it in that app when it asks."), a key whose app is not open ("Could not sign in to sam@mini.local.
The app that holds your SSH key is not open.
Open that app, and this computer tries again when it wakes and every few minutes."), Remote Login that will not let the connection through, Infinitary gone there, or a computer that left your first mate ("sam@mini.local runs work for another first mate now.
Remove Mac mini here.
Nothing changes there for the other first mate.").
The strip's button is a small secondary "Try again", except on a computer that left your first mate, whose ⋯ offers only Rename and Remove.
A computer that left your first mate is never said to reach another computer, or to be back later, and it has no Try again and no Change address.
"Change address" follows Rename in the ⋯ of every other computer added by its address.
It turns the row into one question in place: "Where to reach Mac mini" over "The address you use with SSH for it now.
This computer checks it is the same computer first.", a mono `Input` holding its address, a small primary "Change it" and a ghost "Cancel".
While this computer looks there the summary reads "Reaching sam@studio.local with your SSH key…", with no state and no buttons; a refusal's two lines stand at the top of the tab, and the feed says "This computer reaches Mac mini at sam@studio.local now." once it is found.
The feed says each change of the connection once, never each try: why it stopped, in two warning lines, and "Mac mini is connected using SSH again." once it is back.
A locked key, or one whose app did not answer, reads "Unlock it, and this computer tries again when it wakes and every few minutes." as its second line: this computer tries it quietly, the row keeps its stopped state and Try again while it does, and it comes back by itself once unlocked.
A key its app did not approve is tried quietly the same way, and comes back by itself once approved there.
A key whose app is not open is tried quietly the same way, and comes back by itself once that app is open.
Command search's "Try again to reach your computers" does Try again for every computer this computer stopped trying, and opens this tab.
There is no setting for SSH, no port and no dashboard of connections: the row is the whole surface.

**Automatic startup on Linux.**
A computer stays joined when Infinitary cannot set up automatic startup there.
Its mono line ends “automatic startup not set up”, with “This setup does not start work at login.” as a strip with no button.
An unreadable check reads “automatic startup not checked”, with “Infinitary could not check automatic startup here.”
These facts are independent of reachability: an explicitly started worker can answer while automatic startup is not set up.
A supported startup waiting for a verified inactive user manager keeps the existing next-login wording.
Do not offer enabling work after logout, removing and re-adding, or updating as a remedy for unsupported startup.
The row does not show the macOS local-network permission explanation for known unavailable or unknown startup.
A genuinely changed home address still keeps its existing route guidance; it does not supply automatic startup.

**+ A computer** opens its address form under the foot at once, with the caret in the address field (captain's pick on INF-4926: the address is the default way to add a computer, because a computer added by its address never needs a visit after setup).
The form is "The other computer's address" over "The one you use with SSH.
Remote Login must be on there." and "This computer then keeps it updated and reaches it by itself.", a mono `Input` with the placeholder "you@mini.local", beside it a narrow mono `Input` labelled "Port" with the placeholder "Port 22", a small primary "Add it" and a ghost "Cancel" (`AddAMac.prompt.md`).
Under the computers on this network, after a `--line-1` hairline, the question line "Can’t turn on Remote Login there?" leads the two other ways, each a small secondary Button with its `--text-sm --fg-2` line beside it, both reached with Tab:
- "Paste a link into Infinitary there", "You’re at that computer, or it is a Windows PC.": the link panel below (`JoinAnotherMac.prompt.md`).
- "Run a command there", "You can type in Terminal there.": the command panel below.
  Each closes the form and opens its panel as it always did.
  The port stays empty for SSH's usual one; another port joins the address as SSH writes it, `ssh://you@mini.local:2222`, and that is the address the row names and later updates reach.
  On a Linux home, where the other computer is as likely Linux, the line under the label reads "The one you use with SSH.
  Its SSH server, or Remote Login on a Mac, must be on.", and the same in place of "Remote Login must be on there." on a row's own address question.
  Under the fields, the computers on this network with Remote Login on, under the micro label `ON THIS NETWORK`, each filling in the field when picked (`AddAMac.prompt.md`, "Nearby").
  While it works, its row stands at the end of the list: the address as its name until the computer says its own, the mono line "a computer · sam@mini.local", an `idle` dot, and the summary "Checking sam@mini.local…" while its key is read, "Reaching sam@mini.local with your SSH key…", then "Preparing Infinitary for Mac mini…", "Sending Infinitary to Mac mini… 42.3 MB sent" with the count moving, and "Starting Infinitary on Mac mini…" (`AddAMac.prompt.md`, "By its address").
  After the password typed once (`AddAMac.prompt.md`, "The password, once"), the summary reads "Letting Infinitary's own key in on sam@mini.local…" until "Preparing Infinitary for Mac mini…".
  A refusal keeps the address in the field and shows its two lines in the form, in `--warn`, with a small primary "Try again" and the ghost "Cancel".
  Try again runs the same add.
  Cancel closes the form and changes nothing.
  Success still closes the form.
  The field, Try again, Cancel and the two other ways are reached with Tab.
  A Windows home adds no computer by its address: there + A computer opens the two other ways alone, as before, with no address form and no computers on this network.
  Until the home says whether it adds by its address, the two other ways show alone the same way, the link focused; on a home that does, the address form then takes their place with the caret in its field.
  A computer whose user runs another first mate's work asks once in an aside of the same shape, with a danger "Leave it and add" and a focused ghost "Cancel" (`AddAMac.prompt.md`, "Another first mate's Mac").

**+ Running as another user** opens the command panel for a user on this computer at once.

**The link and the command.**
A link or a command exists only after the captain's own click, here or on the first mate's card, and it lives in its panel alone: never in a card, a thread, a feed line, a task record or a crewmate's notes.
A command carries a link inside it, with the same rules: it works once, for ten minutes, or thirty for a command that downloads Infinitary on another Mac.
While one is open the panel stands at the top of the tab: `--bg-1`, a 1px `--accent` hairline, `--radius-m`.
An Add press, or one of the two ways under + A computer, scrolls the tab to the panel it opens and moves focus to its first control, the phone's step row or Copy link or Copy command, with the focus ring when a key made the press.
In it a micro label, one `--text-sm --fg-2` line, the link or command on one line in a mono `--text-xs` box on `--bg-0`, cut with an ellipsis, and a small primary Button:
- a link: `NEW LINK`, "Your first mate stays on this computer.
  Your other computer will show it and can run work for it.
  Paste this link into Infinitary on your other computer, at its first launch.", and "Copy link".
- a command for another computer: `NEW COMMAND · ANOTHER COMPUTER`, "Run this once in Terminal on the other computer, as the user who should run its work.
  It gets Infinitary from this computer, so both need the same network.", and "Copy command".
- a link or a command made with one of + A computer's switches off (`AddAMac.prompt.md`, "What it can do") opens with "It adds a computer that takes work only and cannot control your first mate." or "It adds a computer that can control your first mate and takes no work.", in place of the link's line that the other computer will show it and can run work for it.
- a command for another user: `NEW COMMAND · RUNNING AS ANOTHER USER`, "Log in as the user who should run the work, and run this once in Terminal.
  Switch back when it says it joined.", and "Copy command".

Under them the mono `--text-xs --fg-3` count "works once · 9:41 left" beside a small ghost "Stop it".
"Copy link" and "Copy command" read "Copied" for 1.5 s after success.
When a device uses it the hairline turns `--line-2` and the panel reads, with an `ok` dot, one of "iMac joined.
It can control your first mate and run its work.
Your first mate's tasks and conversation stay on this Mac.", "Mac mini joined.
It has git and Claude Code, and no sign-ins yet." or "Running as Builder is set up.
It runs work only, and has no sign-ins yet.", over "Give it a project in Projects when you want it to run work.", with a ghost "Done".
Once that computer has a sign-in, the panel goes; Done dismisses it before then.
A computer already on the list that used the command to find this computer again reads "Mac mini found this computer again.
It runs work as before.", with no line under it (`AddAMac.prompt.md`, "Finding this computer again").
When ten minutes pass unused it reads "The link expired before any computer used it."
(or "The command expired…") over "Make a new one when the other computer is ready.", with a secondary "Make a new one".
A restart of this computer forgets an open link or command, and the panel is simply gone.
There is no code to scan beside a link until the iPhone app exists (captain's pick on FI3-681); then the code stands at the panel's left, and the line adds "Or scan the code with Infinitary on your phone."

**Remove** works for every device but This computer, as one question in place, `RemoveProject`'s shape, with a ghost "Keep it" focused so Enter never removes:
- A computer that runs no work: "Remove MacBook Air?
  It is cut off at once." over "To come back, it needs a new link.", with a danger "Remove".
- On a computer that controls the first mate, every sentence below that says this computer names the first mate's computer instead.
- A computer or a user that runs work: "Remove Mac mini?
  Its unmerged work comes to this computer first." over "Its task on website stops.
  Infinitary then removes what it set up there, with its sign-ins." and "website and api run on this computer after.", with a danger "Remove".
  The row then reads "Bringing website's unmerged work to this computer…", then "Removing what Infinitary set up on Mac mini…", and leaves the list.
- Out of reach: "Remove Mac mini?
  It is out of reach."
  ("It is connecting." while its connection is being made) over "Its unmerged work on website is still there.
  Wait, and it comes to this computer before Mac mini is removed.", with a secondary "Remove when it is back" and a danger "Remove now".
  Waiting adds the first strip, "It is removed when it is back.", with a small secondary "Keep it", and Remove leaves the ⋯ until it is kept.
  "Remove now" leaves that work on the other computer, and Infinitary removes what it set up there when that computer is back.
- A computer that left your first mate: "Remove Mac mini?
  It runs work for another first mate now." over "Its unmerged work on website stays there.
  Nothing changes there for the other first mate.", with only a danger "Remove now": it is not coming back, so nothing waits for it.
  The feed then says "Mac mini had nothing of your first mate's to remove.", never that it removed something there.

Only the captain's own click in this computer's window removes a device; the first mate never does.

### Joined again

A computer that runs work and joined again under a new key - its saved work deleted, or Infinitary installed fresh - is a new row, and its earlier row stays out of reach with its tasks.
The new row adds one strip: "An earlier entry with this name and user is out of reach, with 2 tasks waiting."
("…, and projects still run on it." when only projects do), with a small secondary "Carry its tasks on here", its accessible name "Carry the earlier entry's tasks on to Mac mini".
Any row out of reach that still holds a started task adds the strip "Its 2 tasks wait until it is back." with a small secondary "Move its tasks to…", its accessible name "Move the tasks of Mac mini to another computer".
Either one turns the row it was pressed on into one question in place, like Remove's:

- From the new row, "Its 2 tasks continue on Mac mini, each from the last commit this computer brought home." over "What only Mac mini holds stays there: commits after that one, edits not committed, files git does not track, and the files in its task folders there." and "Then Mac mini, out of reach, comes off your list, and its projects run on Mac mini."
- From the row out of reach, "Where should the tasks of Mac mini continue?" over grouped pills, one per computer in reach and This Mac, unpicked; the same lines appear once one is picked.
- A ghost Cancel, focused so Enter moves nothing, and a primary "Carry them on", disabled until a destination is picked.

Every count counts only tasks that move: an independent review follows its builder, stays behind, and stops when the old entry is removed.

After the yes the row out of reach reads "Moving its tasks to Mac mini…" and offers nothing, then leaves the list once every task has moved; the feed says "The tasks of a computer out of reach continue on Mac mini, and that entry is off your list."
A task the move refuses stands under the tab as the problem, one line each, and the row stays.

**Moving your first mate** (INF-4207 piece 5, captain: "let me move my home from macbook to mac mini").
Turning on a computer's "Runs your first mate", or choosing it when This computer's switches ask where the first mate moves, opens an aside under the row, the Ready list.
Shown only where the first mate lives, never in a window of another computer; a computer being removed is never offered.
The aside holds the question "Move your first mate to Mac mini?" over one `--fg-2` sentence saying what happens ("Your first mate keeps working while its record crosses, pauses for the last copy, then runs on Mac mini, and your other devices follow on their own."), then what the switches will be ("Once your first mate runs there, Mac mini can control and run it." and what this computer keeps).
While that computer is checked the aside says "Checking Mac mini…".
Then one line per gap, a plain list at `--text-sm`: a gap that keeps the move from starting in `--warn`, a note about what differs after it in `--fg-2`; with none, "Nothing stands in the way.".
A line saying a computer lacks the disk space the move needs carries, while the Computer cleanup runbook is on, a small secondary "Look for space to free" under its words, a Tab stop pressed with Enter or Space.
Its press asks the first mate for a read-only look on that computer; a `role="status"` line under it then reads "Your first mate is starting a look on Mac mini.
Its card will list what can go.", and the button stays a Tab stop but off (`aria-disabled`) for the rest of that list.
When space was freed meanwhile the line reads "Mac mini has room for the move now." instead; a press that could not be told says why in `--warn`, and the button stays on.
While that computer is checked it also listens a moment at each address it would give your devices, and this computer dials there; when none answers with its key, the line that blocks reads "Mac mini answered at none of the addresses it would give your devices, so they could not reach your first mate there.
Your first mate stays here until one answers.", then, under it, one row per address: the address in mono `--text-xs --fg-1` beside why in `--fg-2` ("no answer in time", "another computer answered there", "Mac mini could not listen there, since the address is not its own now").
On a Mac where macOS keeps Infinitary off the local network and an address there went unanswered, the line adds, before the firewall's sentences, "macOS has not let Infinitary use your local network on this Mac, so it could not reach Mac mini there.
Allow it in System Settings › Privacy & Security › Local Network, then try again."
Where that computer reported a firewall that may keep devices out, the line adds the firewall's two sentences, as "A home's firewall" says them, and its command in the same mono box below the rows.
With built-in Tailscale on there, it listens on Tailscale too, and this computer tries a Tailscale address through its own built-in Tailscale; once an offered address answers before Check, the first note, after every line that blocks, names it in `--fg-2`: "Mac mini answered at 192.168.1.30:47623, where your devices try it first after the move.", or for a Tailscale address "Mac mini answered over Tailscale at 100.64.0.42:47623, where your devices try it first after the move.".
The blocked reach line offers a small secondary "Give another address" when the destination can keep one.
It opens a labeled mono address field and "Check", with focus in the field; Enter checks and Escape closes the field and restores focus to the opener.
Another key or no answer shows an alert under the field and keeps nothing.
An answer with the destination’s key replaces the blocked line with a status instead of the note about offered addresses.
The status says devices will try the address first after the move, and focus returns to Not now.
Your other connected computers, windows and phones dial the same addresses meanwhile, and the list adds plain `--fg-2` notes after the note naming where Mac mini answered: "MacBook Air and Studio reached Mac mini, so they can reach your first mate there after the move."; one note per device that reached none, in `--warn` and never blocking, "Linux box could not reach Mac mini at any address it would give your devices, so it may not reach your first mate there after the move.
Move now still goes.", with the same mono rows of each address and why under it; and "Not checked: iPhone and Old laptop.
Each is not connected now, or runs an Infinitary that cannot check whether it reaches Mac mini."
Move now stays enabled whatever those notes say.
The actions are a primary "Move now", disabled while any gap blocks, and a ghost "Not now", focused so Enter never moves.
Where the Secrets go along, their note says so before the click ("Your Secrets go along, sealed with Mac mini's own lock, once you confirm on this computer at Move now."), adding where Mac mini takes the approving devices too "Your approving devices go along, and this computer becomes one.
Saved choices start empty there.", and Move now asks this computer's own Touch ID, password or polkit prompt once, naming Mac mini, before anything crosses; nothing is asked on Mac mini.
Where they cannot, the note says why they stay (an older Infinitary there, no keychain there, Secrets not open here, or no way to confirm you here).
A refused confirmation starts no move: the aside stays as it was and says "You did not confirm on this computer, so your first mate stays here.
Press Move now to try again." in `--warn` above the actions.
Once moving, the Ready list gives way to the move panel (captain: "it should not simply blend into the surrounding text. it should have a proper progress bar"), from the moment the move is accepted, so Move now never shows again while nothing has crossed yet.
The panel is a `--bg-2` box with a `--line-2` border and `--radius-m` corners.
Its head reads "Moving your first mate to Mac mini" in `--fg-1` with the whole move's percentage in mono at its right.
Under it one bar 6px tall of six segments 2px apart, one per step, each as wide as its share: "Move started tasks", "Pack and send projects", "List the record's files", "Copy the record", "Last copy" and "Start on Mac mini".
A segment fills in `--accent`, in `--warn` while its step waits or after it failed, and every segment turns `--ok` once moved; the start's segment fills by the steps that computer says it took, and with a moving stripe, held still under reduced motion, while that computer says nothing of them.
The bar is a `role="progressbar"` whose value text names the percentage, the step running now and the time-left words under it.
Under the bar a `--text-sm` line: "Started 2:14 PM" in `--fg-3` at its left, and at its right in `--fg-2` "About 3 h 10 min until your first mate pauses", from the copy's last two minutes, or "Time left shows after a minute of copying" before that; while it waits, "Waiting for Mac mini" in `--warn`; from the last copy on, "Started 2:14 PM · paused at 5:31 PM" beside "Paused 4 min so far".
Then one row per step, in order: its plan mark (done, current, next, and current in `--warn` while waiting), its name, its count in mono `--fg-2` and its time in mono at the right, the finish time once done or the time so far while it runs.
A step not started shows what the Ready list measured: "3 projects · 2.3 GB", "about 1,204,311 files", "154.6 GB", and the last copy "your first mate pauses from here".
A running step shows its count: "2 of 3 moved", "2 of 3 sent", "980,442 of about 1,204,311 files", "61.2 GB of 154.6 GB · 1.1 GB a minute", and the start what that computer says it does: "1,204,311 of 1,204,311 files checked", "980,442 of 1,204,311 files in place", "cloning project 2 of 3", then "starting your first mate there"; before it says, or when it cannot, "putting your first mate in place there".
No row stands for a step already done, and the percentage never goes down.
The foot says what happens next in `--fg-3`, "Your first mate keeps working until the last copy.
The move pauses while either computer sleeps.", beside a ghost "Cancel the move" until the first mate stops for the last copy; after it, "Your first mate stopped for the last copy, so the move can no longer be cancelled." with the same second sentence.
A Devices tab opened mid-move shows the panel as it stands at once.
When Mac mini goes out of reach before the first mate stopped, the move waits rather than failing: the step it waits in turns `--warn` and a `role="status"` line in the panel, in `--warn`, says "Mac mini is out of reach, so the copy waits for it.
It carries on where it stopped once Mac mini is back.", keeping the count where the copy stood, and Cancel the move stays.
A move that fails or is cancelled heads the panel "The move to Mac mini stopped" with no percentage, shows the question and its sentences above it again, and says why in the panel's line, in `--warn` when it failed, with "Move now" and "Not now" in the foot; a moved one heads it "Your first mate now runs on Mac mini." at 100%, its sub line saying how long the move took and the first mate paused, with "Your other devices follow on their own." and "Not now".
When Mac mini is out of reach for three minutes after the first mate stopped for the last copy, the panel's line says this computer still waits for it, and a secondary "Start my first mate here again" stands under it.
It never starts anything by itself: it turns the actions into a confirmation in `--warn`, "If Mac mini comes back, it may run your first mate too.
Your devices stay with this computer and refuse Mac mini.", over a primary "Start it here", and a ghost "Keep waiting" that is focused, so Enter never starts it.
Start it here starts the first mate on this computer again with its record as it was, and the panel's line says so.
When the Secrets are kept here and do not go along, the panel says so on a `--fg-2` line under the rows until the move ends ("Your Secrets could not be sealed for Mac mini, so they stay on this computer."), and the moved end's words say they stayed; when they went, the last line says they went along, sealed so only Mac mini can open them.
On the new home, values its keychain was locked or busy to take wait under one card, "Your Secrets wait for this computer's keychain", whose Try again takes them once it is unlocked.
Nothing moves the first mate by itself; only this click does.
Once it runs there, Mac mini has every switch on, and this computer keeps taking work with Can control and Can run on, unless the captain turned one off to start the move.

**Keeping a copy** (INF-4207 piece 7).
A computer that runs work, not being removed, keeps a copy while its "Can run your first mate" is on.
Like Runs, the switch is shown only where the first mate lives; a window of another computer shows only where each copy stands.
Turning it on names it at once: it takes one full copy of the first mate's record, then each change right after the first mate saves it, and never opens the copy itself.
A computer that keeps a copy shows where its copy stands on a line of its own under Can run, `--text-sm --fg-2`: "Taking a full copy of your first mate" with a mono percentage, "Copy in sync", "Copy catching up · 12 changes", or, out of reach, "Copy from 9:05" with the copy's time ("No copy yet" before its first).
One whose Infinitary is too old to keep a copy reads "Update Infinitary there to keep a copy" in `--warn`.
Beside that line a small ghost "Ready to take over" opens an aside under the row like the Ready list for a move: the question "Could Mac mini take over your first mate?" over one `--fg-2` sentence ("Mac mini can run your first mate: it keeps a live copy of its record and never opens it itself.
This list says what it would still need to take over.").
While that computer is checked the aside says "Checking Mac mini…".
Then one line per gap, the copy's own line first ("Mac mini's copy is in sync with your first mate.", or why it is not, in `--warn`), then a line for each other computer that keeps a copy, then each line a move there would show.
A copy it reaches reads "Mac mini reaches the copy on Mac Studio." in `--fg-2`; one it does not reads, in `--warn`, "Mac mini cannot reach the copy on Mac Studio.", adding "macOS lets Infinitary on each of them use your local network only once someone there allows it." where both are Macs, or "Mac mini has not heard where the copy on Mac Studio listens.
It hears once Mac Studio is next in reach of your first mate."
A computer whose Infinitary is too old to reach the other copies reads "Mac mini runs an older Infinitary that cannot reach the other copies.
Update it there." in `--warn`, and an other copy that is too old, "Mac Studio runs an older Infinitary that other copies cannot reach.
Update it there."
The actions are a ghost "Stop keeping a copy", which deletes the copy there once it is in reach, and a ghost "Close", focused so Enter never stops it.
Taking over is not offered here; this list only says how ready each computer is.
A secrets gap that waits on the captain carries a small secondary "Keep Secrets there" beside its line: the click asks that computer to confirm the person on it, the line then reads "Confirm on Mac mini itself, as it asks you there, to keep your Secrets on it.", and once they confirmed it moves to the lines that only note.
A line short of disk space carries the same "Look for space to free" as the Ready list's.
A sign-ins gap carries one small secondary "Sign in to Claude there" per missing provider or project host, which opens Subscriptions or Integrations with that computer's sign-in already started.

**Taking over** (INF-4207 piece 8).
On a Mac or Windows PC whose Can run your first mate is on, while the computer that runs it is out of reach, Controlling (`RemoteControl.prompt.md`) adds a section under its own row, labeled "Take over" like any section.
One whose Can control is off shows the same section alone, centred in its window, once its own work says that computer is out of its reach.
One `--fg-2` sentence says "This computer can run your first mate and keeps a copy of its record, from 9:05.
It can take over while MacBook Pro is out of reach."
A box holds one row with a `warn` dot: "MacBook Pro is out of reach.", or "MacBook Pro said it was going to sleep and is out of reach.", or "Infinitary quit on MacBook Pro.".
Under it, one `--text-sm --fg-2` line per other copy as that computer last said it, "Mac Studio's copy is from 9:05, as MacBook Pro last said.", with a small `--warn` "may be newer" after one that held more changes.
A secondary "Take over" ends the row; while that computer never said what taking over needs, it is disabled under a line saying to update Infinitary there first.
The click asks in place, like Leave: "Run your first mate on this computer instead?
It starts here from this copy, after Touch ID or your password." and "If MacBook Pro comes back, it stops running your first mate and keeps a copy instead.", with a ghost "Stay", focused so Enter never takes over, and a danger "Take over".
On a Windows PC the question ends "after Windows Hello or your Windows password." instead.
The danger button then asks Touch ID or the password, or on a Windows PC Windows Hello, or the Windows password where Hello is off; while the work starts the first mate it reads "Taking over…", and a refusal reads in place as a status line.
Once it started, the window starts over as this computer's own first mate.

**Two homes.**
When another computer answers with the same home number after a take over of its own, Controlling shows a box with a `danger` dot: "Mac Studio also says it runs your first mate, after a takeover of its own." and the status line "This Mac stays with MacBook Pro.
Keep one in Settings → Devices on either of them; the other then stops running your first mate and keeps a copy."
On the first mate's own computer, the same two homes put a section labeled "Two first mates" above the Devices list, one box and one row with a `danger` dot: "Mac Studio also says it runs your first mate, with this one's number.", then the question line "Merges, pushes and secret uses wait until you keep one.
The one you do not keep stops running your first mate and keeps a copy of the other."
The row ends with a ghost "Keep Mac Studio" and a secondary "Keep this one"; the answer reads in place as a status line.

**Stepped down.**
On a Mac that was the first mate's computer until a copy took over, Controlling adds a section labeled "Stepped down" under its own row.
One `--fg-2` sentence, "This Mac ran your first mate until Mac Studio took over from its copy of 9:05.
What this Mac saved after that never reached Mac Studio:", says which computer took over and from when its copy was.
A box lists the newest task feed lines this Mac saved after that copy, one row each with a `warn` dot: the task's title as the name, then the line and its time in `--fg-2`; with none, one row with an `ok` dot reads "Nothing: Mac Studio had everything this Mac saved."
A last `--fg-2` sentence says this Mac keeps its own record of that time set aside, and nothing opens it again.

**Another version.**
A computer that runs work, connected on another version of Infinitary than this computer's, says so on a strip of its own: "Has Infinitary 0.1.20, older than this computer's." or "Has Infinitary 0.1.31, newer than this computer's."
One too old to say its version reads "Has an older Infinitary than this computer."
(or "a newer").
While it still takes work its dot stays `ok`, and its status is its tasks or "idle".
One that takes no new work adds "It takes no new work until it is updated." and the strip turns `--warn`; its dot is `warn`, and its status "no new work" in `--warn`.
The strip's button is a small secondary "Match", older or newer, since it brings that computer to whatever this computer runs; its accessible name is "Match Mac mini to this computer".
When this computer runs Infinitary from its code, the strip reads "Runs another build than this computer, which runs its code at commit 1a2b3c4.", and Match has that Mac get the committed code, build it and start from it, the row following each step: "Mac mini is getting this computer's code.", "Mac mini is installing what this computer's code needs.", "Mac mini is building this computer's code."
Match from the row or the card takes one of three routes for a joined Linux worker, by what its work says.
One whose work says it runs Infinitary's Ubuntu package and takes its install order over the connection reads "It runs Infinitary's Ubuntu package.
Match asks for the password of its account there, then installs the new package over this connection, with no Remote Login."
Its Match asks the password in the inset under its row, with the words of Remote Login's update password question, before anything there is paused; a wrong password is said above an empty field.
A worker that takes no install order and that Remote Login does not reach shows, in its address inset, the line that updates its package by hand in mono, with a small secondary "Copy line" that reads "Copied" for a moment.
Over the line it reads "This line updates it there by hand:" when its work names its package kind, such as an rpm, whose line it is; an older worker that names no kind gets Infinitary's Ubuntu package's line as a guess, under "If it runs Infinitary's Ubuntu package, this line updates it there by hand:".
One whose work says it keeps no copy of its own skips the connection update and goes to the package route at once, over the saved address or the current connection’s candidate; its strip adds "It keeps no copy of Infinitary for this connection to replace.
If it runs Infinitary's Ubuntu package on Ubuntu 24.04 or 26.04, Match updates that package over Remote Login.
Remote Login may ask for the password of its account there.
Otherwise, update Infinitary on that computer."
An older one that does not say tries the connection update first, then that package route if no copy of its own changed; its strip adds "Its older Infinitary does not say how it was installed.
If it keeps a copy of its own, Match replaces that copy over this connection.
If it runs Infinitary's Ubuntu package on Ubuntu 24.04 or 26.04, Match updates that package over Remote Login instead.
Remote Login may ask for the password of its account there.
Otherwise, update Infinitary on that computer."
Any other joined Linux worker tries the connection update first, then that package route if it needs a package update.
The app never updates either of the first two by itself: their card goes up at once, with nothing paused there.
A strip whose Match makes the command adds neither sentence: the command is its route.
Show any address, confirmation or approval question in an inset directly under that worker’s row.
Keep that worker selected while the request is in progress or has an unanswered question, including when Match came from a card.
Answering the last question or canceling the update question releases selection.
Adding a computer is still an aside under the Add controls.
The app updates it by itself as it connects, except those two joined Linux workers, and raises a card for it when it does not (`UpdateNudge.prompt.md`), so the row is not the only place it is said.
It brings the computer to this computer's version (`AddAMac.prompt.md`, "Updating any other computer"): over Remote Login for a computer added by its address, or for a joined Ubuntu package worker using a verified update address after the person's own Match, and otherwise over your network.
A computer whose version of Infinitary is too old to update from here makes the command for it instead: the command panel for another computer, or for running as another user, which run there once finds this computer again on this computer's version.
Out of reach, a row says nothing of its version: this computer cannot tell it.
Connected on another version, a row is in reach, so it never shows the old-address line or its way back ("Bringing a computer back").

**Each copy's version.**
Every row says the version each copy on it runs, while that copy is connected.
When every copy runs this computer's version, that is one mark at the end of the mono line, "Infinitary 0.8.4", and no sentence.
Otherwise it is a line of its own among the facts, `--text-sm --fg-2`.
The app open there comes first: "Its app has Infinitary 0.8.4, as this computer does.", or "Its app has Infinitary 0.8.3, older than this computer's."
(or "newer").
An app too old to say its version reads "Its app has an older Infinitary, too old to say its version."
An app behind this computer's - older, or too old to say - turns the line into a strip, in `--warn`, so a copy left behind stands out.
A computer whose work runs this computer's version while its app does not adds "Its work runs Infinitary 0.8.4, as this computer does."
A phone's app has versions of its own, never compared: "Its app has version 0.1.0 (212).", the version and build its own Settings shows.
A copy out of reach or not open says nothing of its version, and while a computer updates the line gives way to the update's own.
An app behind this computer's updates itself to this computer's version while nobody uses it there, and a strip after the version's says each step: "Its app updates to Infinitary 0.8.4 by itself: 40% downloaded.", "Its app has Infinitary 0.8.4 ready and starts again on it once nobody uses it there.", after Update app "Its app has Infinitary 0.8.4 ready and starts again on it once the words typed there are sent or cleared.", "Its app starts again on Infinitary 0.8.4."
One that cannot says so in `--warn` with what to do there ("Its app cannot update to Infinitary 0.8.4 by itself.
It updates only from its own window there, so update it there."), and one that tried says "Its app could not update to Infinitary 0.8.4 by itself.
Update app tries again."
While it gets the version, waits or failed, that strip's button is Update app (secondary, small, named "Update the app on Mac mini" for a screen reader), which has it get the version at once and start again as soon as no words are left unsent there, even with its window in front.

**Restart Infinitary** (secondary, small, named "Restart Infinitary on Mac mini" for a screen reader, reached with Tab) sits in its own line under the row's facts, on a computer that runs work while a route reaches it and nothing settles it: no update, move, removal or restart under way.
It starts Infinitary there again with nothing changed there, and asks nothing first, since nothing is lost: its crew's work is saved before it, for at most a minute.
Restarting, the summary reads "Restarting Infinitary on Mac mini…", the map's label reads Restarting, and the save's strip below reads as an update's with Restart later (named "Restart Mac mini later") in place of Update later.
A restart that cannot go says why in its two lines where any other refusal on Devices stands ("Infinitary on Mac mini is too old to restart from here." and "Update it instead: updating starts it again.").

**Updating** starts with the summary "Updating Infinitary on Mac mini…", with no version line, no status and no Match or Remove until it is done (`AddAMac.prompt.md`).
Before anything there stops, a computer that saves its own crew's work says so in a strip at the top of the row's notices once its save says what it waits for: "Saving work on Mac mini.
Waiting for website and docs to finish what is running.", or the first sentence alone when nothing runs there.
The strip's button is Update later (secondary, small, named "Update Mac mini later" for a screen reader, reached with Tab), which lets the update go before anything there is replaced; the row's update then ends, and the feed says "Mac mini was not updated, since you chose Update later.
Its work carries on."
A computer whose turns are stopped from here instead shows no strip and no Update later, since letting the update go could not keep its work running.
After the update, until each turn it paused has started again, a status line under the summary reads "Mac mini is resuming work the update paused."
An update the app started by itself reads the same while Devices is open, from its first count or "Starting Infinitary on Mac mini…".
For a Mac reached by its address, Add and Match first let it download this computer's published version itself, and so does Match for a Mac a command added, once it runs a version that takes the download.
Its summary and the feed read "Mac mini is downloading Infinitary… 200.6 MB of 401.1 MB", or "200.6 MB so far" when the release states no size.
The count changes in place at most once a second; it has no bar, percentage or time remaining.
If the download fails or its checksum does not match, the feed explains that this computer is sending its own copy instead, and the row and feed count "Sending Infinitary to Mac mini… 42.3 MB sent".
While this computer gets the fallback build, the row returns to preparing instead of keeping the failed download's count.
A development or unpublished version sends that counted copy without trying a download.
Two minutes without bytes moving stops a download or send; a slow transfer that keeps moving can finish.
The first empty observation stays silent until bytes or a known total arrive.
After checks and unpacking, the summary reads "Starting Infinitary on Mac mini…" only when the remote script is about to run the update.
A failed check or unpack keeps its definite failure; sending the last byte alone never means the app started.
Silent start work uses its existing backstop, not the transfer's two-minute deadline.
If the outcome is lost after starting, the warning says the computer may already have updated and to check Devices before starting another update.
Another user on this computer uses its local copy and makes no public download lookup.
Updated over your network, a computer that is sent this computer's copy - an older one, or one whose download failed - counts it the same way, "Sending Infinitary to Mac mini… 42.3 MB sent", and once it answers that it starts again, its row reads "Starting Infinitary on Mac mini…" until it is back on this computer's version.
A download over your network goes on when the connection drops: once that computer is back, the row picks its count up again and follows it until it runs this computer's version, never saying it was out of reach while it may still be downloading.
A stop names inactivity, not a failure to reach the computer.
A stop by the thirty-minute time limit, before Infinitary starts there, names that limit the same way: "Updating Infinitary on Mac mini stopped at its 30-minute time limit." and "Nothing changed there.
Ask again.", never "Could not reach".
It stays above the list until the next action, as any refusal but a computer that did not answer does.
The row keeps its existing type, spacing, focus and disabled controls.
Remove on a computer that takes no new work asks as for one out of reach, with its own first line: "Remove Mac mini?
It takes no new work." over "Its unmerged work on website is still there.
Update it, and its work comes to this computer before Mac mini is removed.", with a secondary "Remove once it is updated" and a danger "Remove now".
Waiting adds the first strip, "It is removed once it is updated.", with "Keep it".

**Addresses in the inspector.**
Home shows Preferred address first when present, then Local address and Over the internet, each with a dot, one plain line and a mono state on the right.
A selected peer shows its saved Remote Login destination once in its details, separate from its saved takeover addresses.
Map and List show when a connected device cannot take work, when SSH is connecting or reconnecting, and known setup or update progress.
Use the warning color and the explicit Out of reach label when neither contact nor an attempt is present; a computer being updated counts as an attempt and reads "Updating".
A way this computer has reads a green dot, its address in mono, and ready, or "1 computer" in accent when a device reached it there.
A way it lacks reads idle, with what gives it, and off.
Over the internet always reads idle: "Never.
Infinitary does not open this computer to the internet.
A private network covers that."
With no network at all, one line says a link works only on this computer, and the copy buttons stay off.
A foot line says a link or command carries every way at once, so there is nothing to choose, and Copy a link and Copy a command stand under it.
One click makes one, copies it and opens the panel at the top reading Copied.
When this computer moves to another network, the rows follow within seconds, with the tab open, and a computer that still looks at an old address takes its line ("Bringing a computer back").
The app lists only this computer's own interfaces and never reads another program's settings.

**Addresses your devices gave.**
Under home's ways, after a hairline, a home that a window gave an address shows the `--text-sm` weight 600 label "Addresses your devices gave" and the `--text-sm --fg-2` line "Your devices try these after the addresses of this computer, which does not listen on them: each reaches it through something in between, such as a forwarded port.", then one row per address in the Devices list's shape: an `ok` dot, the address in mono, "added by MacBook Air today 14:06" under it, and a small secondary "Remove" named "Remove 10.0.0.5:47623".
It holds at most two; with none, nothing shows.

**A home's firewall.**
A Linux desktop or a Windows PC may turn on a firewall that drops a computer dialing this one, and nothing would say why it never joins.
A Linux or Windows home looks at its own firewall, reading only what any user may read and never asking for a password, and when it may keep devices out the tab says so in one place, as one `--text-sm` line in `--warn` with the way to let them in under it in a mono `--text-xs` box on `--bg-0`, the panel's own box:
- ufw on, whose rules only an administrator may read: "The firewall on this computer may keep your other computers out.
  To let them in, run this once in a terminal:" over `sudo ufw allow 47623/tcp`.
- firewalld running, unless it answers that the port is open or its zone is Fedora Workstation's own, which lets every port from 1025 in: "The firewall on this computer may keep your other computers out.
  To let them in, run this once in a terminal:" over `sudo firewall-cmd --permanent --add-port=47623/tcp && sudo firewall-cmd --reload`.
- NixOS's own firewall on: "The firewall on this computer may keep your other computers out.
  To let them in, add this to your NixOS configuration and rebuild it:" over `networking.firewall.allowedTCPPorts = [ 47623 ];`.
- Windows Defender Firewall keeping the port closed on a network profile in use, as it does where its person did not let Infinitary in when Windows asked: "The firewall on this computer may keep your other computers out.
  To let them in, run this once in PowerShell as an administrator:" over one line that adds a rule letting Infinitary's program in at the port on those profiles, first removing a rule that blocks it, or letting rules apply where the profile blocks every incoming connection.

It stands in the open link or command panel while one for another computer is open, under the panel's line, since that is when the person adds one; otherwise under the Address row.
A command for another user on this computer never takes it: that user dials this computer itself, which no firewall stops.
Once the firewall lets devices in, or is turned off, the line goes the next time the tab reads where devices find this computer.
A Mac never shows it: macOS asks its person before a firewall keeps Infinitary out.

**Asking the first mate.**
Each card's button is the captain's own click on the card's chrome; it opens this tab and acts on arrival, the way a sign-in action opens Integrations and starts that sign-in.
- "connect my MacBook Air so it can control you" yields one decision from the first mate, "Connect your MacBook Air": "Your first mate stays on this computer.
  Your MacBook Air will show it and can run work for it.", "Make a link here, then paste it into Infinitary on your MacBook Air." and "It works once, for ten minutes.
  Only your click can make it, so I never see it.", with "Make a link" and "Not now".
- "add my mini by a command" yields "Add a computer by a command": "Make the command here, then run it once in Terminal on that computer." and "It works once, for ten minutes, or thirty when it downloads Infinitary there.
  Only your click can make it, so I never see it.", with "Make the command" and "Not now".
- "run work as another user on this computer" and "add my mini at sam@mini.local" are in `AddAMac.prompt.md`.
- "remove the mini" yields "Remove Mac mini?": "Its task on website stops, and its unmerged work comes to me first." and "Then I remove what I set up there, with its sign-ins.
  Only your click can remove a computer.", with a danger default "Remove Mac mini" and a ghost "Keep it".
  The click opens this tab and removes it on arrival.

The link, the command and the removal stay out of every card: a card carries only the button.

**Feed lines** at this computer: "MacBook Air joined.
It can control your first mate and run its work.
Your first mate's tasks and conversation stay on this computer.", "Mac mini joined your devices.
It has git and Claude Code, and no sign-ins yet.", "Mac mini found this computer again.
It runs work as before.", "MacBook Air left.", "Removed MacBook Air." and "Removed Mac mini. website and api run on this computer now."
Never the words pair, grant, client, server, host, primary, machine, helper, runner, socket, port, key, pin, certificate or QR code (`copy/Vocabulary.prompt.md`); an address stays in mono where it is the thing itself.
