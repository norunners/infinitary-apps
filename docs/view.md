# The app as a view of another Mac

How the app controls the first mate on another Mac: it joins with a link pasted at its own first launch, then runs no first mate of its own, keeps no record, and asks the Mac where the first mate lives for everything it shows (`docs/architecture.md` §9).
That Mac serves it over the connection (`docs/connection.md`) as a paired Mac's view (`docs/devices.md`); a Mac it joins as also runs that Mac's work (below, "A Mac that runs work").
How it looks and reads is the design skill's `components/devices/JoinAnotherMac` and `RemoteControl`.

When the administrator sets `disableRemoteAccess`, this computer cannot become a view or connect to another first mate.
Turning it on closes a remote view already connected; this computer’s own window remains available.
An `allowRemoteAccess` list without `computer-windows` does the same for windows alone: another computer's window cannot control this first mate, this computer cannot become a view, and Settings → Devices offers no other first mate to add (`docs/managed-policy.md`, "Remote access by kind").

## What this app is

`Shell` (`src/main/shell.ts`) is the one place the main process asks what this app is, and it is one of two things:

- **The Mac where the first mate lives**: its own core, served to its window and to paired devices.
- **A view**: no core at all.
  The window's core requests go to the other Mac through `ViewBackend` (`src/main/view/viewBackend.ts`) and its link to that Mac, `HomeLink` (`src/core/devices/homeLink.ts`).

The window's calls, its pushes, its look, its frames' card pictures, its permissions and its focus and wake hooks all go through the shell, so nothing else in the main process reads a core directly.
The window asks `inf:devices:this-mac`, a host channel, for what this app is, and follows its push of the same name: `home`, with the Mac it last left, or `view`, with that Mac's name, its address, when this Mac joined, whether it is in reach and since when it was last heard, whether the two copies of Infinitary are too far apart to make changes, how many times it had to read everything again, and whether the pushes a welcome replays are still arriving (`replaying`).

What a view keeps is `JoinedHome`'s (`src/core/devices/joinedHome.ts`) and the list of first mates' (`FirstMates`, `src/core/devices/firstMates.ts`), the two writers over `userData/joined/` (0700, every file 0600):

| File | Holds |
| --- | --- |
| `home.json` | The grant (`docs/devices.md`, "Joining"), with this Mac's own key, the other Mac's name once it has said it, and when it joined |
| `home-addresses.json` | The other Mac's other addresses, refreshed from each welcome, kept beside the grant so a version that knows only the grant still reads `home.json` (`docs/devices.md`, "Finding the home again") |
| `appearance.json` | This Mac's own look while it controls the other: size, theme, wash, crew model names, default card size and how its panels sit, and the keys a person changed here (`docs/keyboard.md`) |
| `color-theme.json` | The color theme of that look and the base it was chosen on, beside it so an older version still reads `appearance.json` (`docs/themes.md`) |
| `smaller-size.json` | The size of that look when it is below 100%, beside it so an older version still reads `appearance.json`, which keeps 100% meanwhile (`docs/saved-data-compatibility.md`, "Sizes below 100%") |
| `own-color-themes.json` | The person's own color themes that look can wear, beside it for the same reason; since the other Mac keeps them, a copy of the shown first mate's list ("Your own styles and themes" below) |
| `own-list-joined.json` | That this Mac's own styles and themes joined the other Mac's list once, so no later connect joins them again; it goes with the grant |
| `own-list.json` | The other Mac's list of own styles and themes as this Mac last heard it, which says which picks came from it ("Your own styles and themes" below); it goes with the grant |
| `left.json` | The Mac it last stopped controlling, and whether it left or was removed, with the device it left as; a later note about another first mate, or keeping another first mate, keeps that device and drops only the words, so the window never opens it again (below, "Leave and removal") |
| `first-mates.json` | The first mates this computer keeps and the one its window shows (below, "Several first mates"), which `FirstMates` (`src/core/devices/firstMates.ts`) writes |
| `kept/<id>/` | Each kept first mate but the top one: its grant, name and addresses, as `home.json` and `home-addresses.json` hold the top one's, and its own `own-list-joined.json` and `own-list.json` ("Your own styles and themes" below) |

It keeps no record of the other Mac's work: a view never opens the app's database, and its cards, tasks, feed and threads live only in the window's memory and the shell's.
Card pictures and project fonts it has shown are kept in memory for the run, up to 64 MB, by their name.

## Joining

The first-launch stage carries a second group under the provider chips, `YOUR FIRST MATE IS ON ANOTHER COMPUTER` with "+ Paste its link" and "+ Join by its address" (`src/renderer/src/devices/JoinAnotherMac.tsx`).
On a Mac or an x64 or ARM64 Linux computer, which its first mate's computer can add by its address, "+ Set up from your first mate's computer" leads them, and the three chips sit on their own line; a Windows PC keeps the two (below, "Set up from your first mate's computer").
A link joins only by being pasted there and confirmed: nothing on either Mac answers the link's scheme.

1. The window reads the pasted text as a link (`parsePairingLink`) and refuses text that is not one before anything is sent.
2. It asks once, naming the address the link names: "Your first mate stays on the computer at 192.168.1.20.
   Control it from here?", and for a link for a Mac "It can also take work you give it, with sign-ins of its own."
   (`JOIN_RUNS_WORK`), left out for a link that only controls (`can=control`).
   A link that only takes work (`can=work`) asks instead "This link lets this computer take work for the first mate on the computer at 192.168.1.20.
   It cannot control it." with Take work for it, and a computer that would only control, beside a first mate of its own, refuses that link as one for another kind before anything is sent (`docs/devices.md`, "Choosing what it can do").
   It explains that this Mac shows the first mate while cards, tasks and conversation stay on that Mac.
   Cancel and set it up here is the alternative for keeping the first mate on this Mac, not a move of the other Mac's record.
3. `inf:devices:join` uses the link once as the link's kind - `mac`, or an older home's `view` - under this Mac's own name (`computerName`, `src/core/devices/computerName.ts`: the name macOS shows in System Settings, or the network name without `.local`), saying it joins with its window and, for a Mac, the macOS user its work runs as, and saves the grant.
   Paired as a Mac, it also sets its work up (below, "A Mac that runs work").
4. The shell stops this Mac's own core and its connection, becomes a view, and every window starts over as the other Mac's.
   Until a window's new page commits it hears no push (`startWindowsOver`, `src/main/windows.ts`): the page it leaves hears none of the other Mac's pushes, so the other Mac's "in reach" line appears only on the new page.

A refusal changes nothing here and says what happened: not a link, a link for another user on that Mac, used, expired, no longer open, nothing answering at the address, or something answering there that is not the Mac that made the link.
A Windows PC joins a Mac's, a Linux computer's or a Windows PC's first mate the same way, saying its security identifier in place of a user number (`docs/devices.md`, "Joining").
Paired as a Mac is, it also sets up its work there, which runs as this person's own Task Scheduler task while they are signed in (`docs/helper.md`, "In the background").
A home from before pairs it as a computer that only controls, and nothing is set up for work there.
A development run may stand in another name with `INFINITARY_DEVICE_NAME`, so two apps on one Mac read as two Macs; a packaged app ignores it.
The Mac where the first mate lives takes a second app on its own Mac for a view, which only controls; a development run there may stand in another Mac for every device that joins with `INFINITARY_JOINS_FROM_ANOTHER_MAC=1`, so two apps on one Mac join as two Macs.

### Joining by its address

"+ Join by its address" reaches the same question with no link to copy (INF-1827, design skill `components/devices/JoinAnotherMac`, "By its address"), on a Mac and on Linux alike.

1. The person types the address they sign in to that computer with, such as `kun@studio`, and a port when its SSH server listens on another than 22 (`addressAtPort`); or picks a computer nearby, which fills the address from the "Your account" field above the list.
2. `inf:devices:join-at` signs in there with the person's own SSH (`RemoteLogin.linkAt`): the key-line question the first time, kept by address and port, and the password once when that computer refuses the person's key, letting Infinitary's own key in as Settings -> Devices does.
   This computer's own first mate signs in, which beside a command the window started, as at an installed app's first launch, is the command's: the shell asks it each step with `inf:devices:link-at` (`docs/run.md`, "Joining another computer").
   A computer with no first mate of its own, which shows a first mate it keeps, signs in from the shell itself with the same steps (`AddressSignIn`, `src/core/devices/addressSignIn.ts`), keeping its key-line yeses and Infinitary's own key in `userData/sign-in/` (0700, every file 0600), the same files a first mate keeps in its devices folder, which the shell alone writes.
3. That computer's open Infinitary makes a one-use computer link (`docs/devices.md`, "A computer that joins by its address"), which the shell holds; the window gets only whether it runs work and names a private address.
4. The window asks step 2's question above, naming the computer the typed address names (`kun@studio` asks of `studio`), and `inf:devices:join-held` joins with the held link as step 3 above does, dialing first the host SSH reached; Cancel forgets it.

A Windows PC signs in with Windows' own SSH, `ssh.exe` in `System32\OpenSSH`, which reads the remembered key's file by a path written with forward slashes; it signs in with the person's key alone, so a computer that refuses that key answers that it did, with no password step.
Each stop is one warning line with the address kept: Infinitary not open there, which starts nothing there, and on the welcome screen's One already running reads "Infinitary is not open on {address}.
Open it there and ask again, or set it up from here." with **Set it up from here**, which opens Another computer's setup with that address (`docs/first-launch.md`, "Setting it up from here"); too old; controlling another computer; this computer itself; no curl on Linux; or Remote Login's own refusals, where one that could not reach the computer names the step and port it stopped at (`docs/devices.md`, "When it could not reach the computer").
Nothing reaches the feed or the record until the join itself.

### Set up from your first mate's computer

"+ Set up from your first mate's computer" opens an aside with what the person types or compares on that computer to add this one by its address, which then keeps this one updated and reaches it by itself (INF-4931, design skill `components/devices/JoinAnotherMac`).
`inf:devices:set-up-here` reads it all without an administrator (`setUpHere`, `src/core/devices/setUpHere.ts`): the chip asks only whether the way is offered here, and the open aside asks the account and addresses, which answer at once, and the keys beside them, again every few seconds while it is open, so it follows this computer's addresses.
When no address can be read yet, the aside says "Could not find this computer's address yet." and reads again.

- **The address**: the account Infinitary runs as at this computer's private network address (100.64.0.0/10, such as Tailscale's) first, with Copy, and "Its private network address, such as Tailscale's, reaches it wherever both computers are on it."; then "On the same network only:" with its local network name, the one the nearby list fills on the other computer, and its own Copy.
- **Remote Login**: whether this computer's SSH server answers with a key, on loopback or at the address shown first (`readOwnHostKey`), so a server that listens on that address alone reads on; it reads off only where both refuse the connection, and says nothing while it cannot tell, so "Remote Login is on here." or "Remote Login is off here.
  Turn it on, then add this computer.", with Open Sharing settings on a Mac (`inf:devices:open-sharing`); on Linux it names its SSH server.
- **The check line**: while Remote Login is on, the line the other computer's question shows, under "Your first mate's computer asks you to compare this line."
- **The wait**: "Waiting for your first mate's computer to add this one.
  This window then opens your first mate by itself.", over Cancel.

### Following along

While the welcome is open on this computer's own first mate and no sign-in is under way, the window asks `inf:devices:follow-added` whichever choice is showing or before one is picked: every second while the answer promises nothing, so the join chips follow a command the window started within a second of its welcome, and every five seconds once it does (`useFollowAdded`).
Asks overlap when one answers slowly, and an answer to an earlier ask that arrives after a later ask's answer is dropped, so the chips follow the shell's newest answer (`newestAnswers`).
The shell itself decides (`ShellJoins.followAdded`, `src/main/shellJoin.ts`).
When nothing was done on this computer - the gate is still up, with no turn, no saved sign-in or connection, and no ask, task, card or project (`inf:app:first-run`'s `untouched`, `FirstRunService`) - and the work folder holds a grant an address add left there (`windowFromWork`), the window becomes a view of that home with no relaunch: the empty first mate beside it stops, as a pasted link's join stops it, and every window starts over as the other computer's.
A window opened beside a command's first mate follows the same way, and joins at all (`joinable`), only beside the run its starter owns (`ownedRun`): one the window's own run agent started, as that run's own note says.
While no command runs, the shell accepts a pasted link's join alone (`ShellJoins.join`, `followsAdded`'s `pastes`): that join names no run to stop, so the agent is let go with no stop file and no signal, its Mac or Linux job ending only a run it started itself, and a command started by hand meanwhile keeps going; Join by its address and following along wait for the run the starter owns.
That is the shell's answer, not a chip on screen: with no command running, the window draws its stopped notice and no first-launch group, since the group comes from the command's first mate.
A command the window started or restarted that has not welcomed it yet is not one that is stopped, however long it takes, as on Windows, where Task Scheduler accepts the start before the run begins: no join is accepted until it welcomes the window, and a join then stops that run (`BesideWindow.joinState`'s `starting`).
That start ends only on a welcome, on the connection open now, through the local door of the run this app's own agent started, read again at each join reading: a run started by hand that welcomes the window and leaves before the started run writes its record ends nothing (`BesideWindow.settleStart`).
Restart it replaces the run its notice names, and its starter ends that run by its process and start, ending nothing where another run holds the folder.
During Restart it, a welcome from the run being replaced, reconnecting before it ends, is not the run started again, so the join still waits.
The join waits until the starter has answered, a first mate has welcomed the window on the connection still open now, and the records name a run this app's own agent started that is not the one replaced; a welcome on a connection that has since dropped counts for nothing, even while the link dials through the drop at once.
That connection must also have come through the replacement's own local door, which names its run by process and start (`docs/connection.md`, "The local door"): a welcome from the replaced run came through that run's door, which named it, however late the window handles it and whatever the clocks say (`HomeLink.connection`'s `run`).
A replacement whose door names no run, from a version before, is never taken for the run started again.
One reading of the records both ends that wait and names the run a join stops, so the two never describe different runs; records unreadable at the welcome are read again at each join reading, so the join is offered once they recover, with no further welcome.
A restart that did not happen offers the join again only where that same run, by its process and start, still runs, read again once records unreadable at the starter's answer recover; an absent or different run gets no such exception.
Where that run welcomed the window through its own door while the restart was under way, it was the only run there was, so the join comes back at once, as after its first welcome, even when this window started it and Restart it was pressed before that welcome.
While the starter has not answered, every notice says the first mate is starting again, so none offers a second Restart it or Start it here, even past the wait for a reconnected run's answers or after the run replaced ends.
Once the starter answers, the notice asked for meanwhile shows: none for a first mate that answered in the meantime, and Restart it again for one that welcomed and has not answered.
The same holds when the starter could not restart it: a run that answered meanwhile, on a new connection or late on the one it timed out on, keeps the notice its own answer, or its wait for one, gives, so a run that answered is never offered an end by force, and the window stops counting it as silent; one that neither welcomed nor answered meanwhile is still the one that does not answer.
The notice that a first mate does not answer is about the run that timed out, as its door named it: Restart it and Start it here end that run alone, a run that took the folder before the wait was over is not called silent and gets a wait of its own, and a notice redrawn once the starter answers is dropped where its run no longer holds the folder.
Start it here and Restart it are refused while a join is under way.
Which run is the window's own comes from the same reading of the command's records as whether one runs (`ownedRunOf`), and records that cannot be read say neither that a join works nor that a command started outside the window runs.
The agent's definition marks each run it starts with its label in `INFINITARY_RUN_AGENT` (`runAgentEnv`, `src/core/helper/background.ts`), and on Windows, where Task Scheduler sets no variable, the task's `--agent` word (`runTaskXml`); the run takes the variable out of its environment as it starts (`takeRunAgentMark`), so no program it starts inherits it, and notes the mark in its run marker's `agent` (`startedByAgent`).
A command started by hand in Terminal, from inside another run, or by an agent an older version set up, carries no mark, keeps its own first mate, and the window stays beside it, offering neither the switch nor a join that would stop it.
The window reads which run it owns, by its process and the start its note keeps, once for each join or follow (`joinTarget`), so the check and the stop name the same run; following along reads it again after its first mate's answer and follows only when the same run still runs.
Joining or following along then stops that run alone, on every platform by a stop asked through the folder, never a signal, since a signal goes to a process number another program may have taken by the time it arrives: the stop names its process and start in its own file, `run-stop-for.json`, which another run there ignores, a reused process number included, a run from an older version never reads, and a run that cannot tell its own process and start refuses (`requestRunStop`, `watchRunStop`, `BesideWindow.leave`, `stopRunningCommand`'s `only`).
The file any run there reads, `run-stop.json`, is Windows' alone, where Stop asks through the folder; on a Mac or Linux Stop signals whichever run is there, and a run reads only the file that names it.
That stop for one run is separate from letting the run agent go at the join, below.
The run agent is let go as well, and on a Mac or Linux computer its launchd job or user service stops whichever run it holds then, a run it started again during the join included: that job only ever runs the agent's own runs, so none is left holding the data folder beside the view, and a run started by hand, never under the job, keeps going (`stopRunAgent`).
A job the service manager would not end, or a Windows task Task Scheduler would not take away and does not itself answer it holds no longer, is said in the window's log, unless the service manager answers that it holds no such job or shows it stopped (launchd's no such service; systemd's ActiveState inactive or failed, never activating, which a unit waiting to start its run again shows), which is let go quietly; the window still opens as the view, and nothing stops a run it did not name.
On Windows, where the task's stop is a file every run there reads, the agent's stop names the run as above.
A grant waiting decides the window's starter (`keepsStarterBesideGrant`, `src/main/runCommand.ts`): with no command running the window keeps none and opens as that home's view, as below; a window reopened while the command its run agent started still runs keeps that command's starter, so it can stop the command when it follows along; beside a command started by hand the window keeps no starter.
A grant the window kept its own first mate beside counts as no grant here, so that window keeps its starter as ever.
The window asks its first mate whether anything was done only once a grant is waiting in the work folder, so most of its asks read nothing of the profile.
Where something was done, the window notes that it keeps its own first mate beside that grant (`JoinedHome.keepOwn`, `kept-own.json`), so it stays itself after a restart too: neither a reopened window nor a reopened starter adopts that grant.
A window opened with a grant waiting and no such note - the grant came while it was closed, or the note cannot be read - opens as that home's view at once, whatever was done here, as a computer added by a command or its address always has (`Shell.start`, below); it starts no first mate of its own and asks none whether anything was done.
A run with no window never adopts a waiting grant itself (`ShellOptions.headless`): only a window opens one, following along beside it, so the window and the command never both take it, and a run a configured home keeps in the background goes on running after its window quits.
A switch that has saved the grant opens as the home's view even when its own first mate does not stop cleanly (`Shell.switchToView`).
Each answer of `inf:devices:follow-added` says what the window would do (`followsAdded`), all four read from one reading of the command beside it: `follows` when it would follow along, `joins` when Join by its address works here, which beside a command means one its starter owns, `pastes` when Paste its link works, which also holds while no command runs, and `outside` only while the records say a command started outside this window runs, never one it started that is still starting, nor records that cannot be read.
The status line promises only that: the switch where it follows; where something was done, that it keeps its own first mate, naming Paste its link and Join by its address to join after it; and beside a command started outside it (`outside`), that it stays beside that command, with Paste its link and Join by its address unavailable and a line asking to stop that first mate first.
Until the shell first answers, or while it cannot be asked, the status line promises nothing and Paste its link and Join by its address stay unavailable, and the window keeps asking, so they become available once that command stops or the answer changes: within a second where the answer promised nothing, and by the next five-second ask beside a command started outside it.
While a command the window started is still starting, it promises nothing either, with both unavailable and no line naming a first mate started outside it.
A computer whose own first mate has a sign-in, a connection, a project or a turn stays as it is, even while its gate is up.

## Several first mates

A desktop keeps several first mates and shows one at a time, as the phone does (design skill `components/devices/RemoteControl`, "Several first mates", and `components/devices/DevicesTab`, "Your first mates").

**The list.**
`FirstMates` keeps it in `first-mates.json`, written whole in one rename, so a save cut short leaves it as it was before or as it is after: whether this computer hosts its own first mate, which one the window shows, each kept one with when it was added and last shown, and the grant of the top entry it last left.
The first one a computer with no first mate of its own joined is the top entry, which stays in `home.json`, so an older version opened there starts as that one; every other kept one has a folder of its own under `kept/`, which no older version reads.
A computer that hosts its own first mate keeps no `home.json`, so an older version opened there starts as its own.
The list follows what an older version did since it was saved: a `home.json` it does not name is a join, shown at once, and a top entry with no `home.json` is a leave, after which its own first mate starts.
A `home.json` holding the grant the list says was left is a leave cut short, which the next start finishes.

**Joining another.**
At a first launch whose first mate has done nothing yet, a join is as above ("Joining"): its own first mate stops and the joined one becomes the top entry.
Anywhere else - its own first mate was used, it shows another first mate, or it is a view - a join by link or by address keeps every other first mate, and this computer's own keeps running.
The list says which a join will do (`FirstMatesView.keeps`), read again as the join's question opens, so the question says the others stay, or that this computer's own first mate is replaced and its work runs here, as the join then does.
It joins as a computer that only controls (`docs/devices.md`, "A computer that only controls"), the list keeps it, and the window shows it.
An older first mate refuses that field before it spends the link, so the join claims it as before: that first mate lists this computer as one that runs work, nothing is set up here for it, and its row in Settings -> Devices says so.

**Switching.**
`Shell.show` keeps the choice and starts every window over on the chosen one: the link already open to it becomes the shown one, with no new dial, the one shown before stays open in the background, and this computer's own core never stops.
The window opened beside a command's first mate switches the same way (`BesideMode.shown`), and that command's first mate keeps running while another is shown, as an installed app's window usually opens beside one (`docs/run.md`, "The window starts it").
A switch is refused while the app starts or a join or another switch is under way (`busy`), for a first mate no longer kept (`not-kept`), or when managed policy forbids the remote view (`remote-access-disabled`); the answer says which (`ShowFirstMateAnswer`), and the switcher's item or the row in Settings -> Devices says it in place of its reach line until the next switch or the menu closes.
The window opens at its next start on the one it showed last, unless managed policy requires it to show only its own first mate.
Every first mate shows with this computer's own look and keys, and with the shown first mate's panels.
Beside this computer's own first mate, that look is its own first mate's (`OwnLookOver`): the window reads it and the own styles and themes Settings lists there, Remove in Settings goes there (`WINDOW_LOOK`), and every look the window reads or is pushed is `OwnLookOver`'s, never the copy the shown first mate's link keeps.
With no first mate of its own, it is the top folder's look, which every kept first mate shares, and Settings lists the shown first mate's own styles and themes ("Your own styles and themes").
`inf:devices:show-first-mate` asks for a switch, `inf:devices:leave` leaves the shown one or the one it names, and `inf:devices:first-mates` reads the list and pushes it again on each change.

**The switcher.**
With more than one kept, the top bar's left line names the shown first mate and is the switcher (`FirstMateLine`, `src/renderer/src/devices/FirstMateSwitcher.tsx`).
A press or ⌘I (`first-mates.open`, `docs/keyboard.md`) opens a menu in place: each first mate with its reach dot and how it answers from here, the shown one checked, then Add another first mate and Manage first mates, which open Settings -> Devices.
The arrows move, Return or Space picks, and Escape closes it.
With one kept, the line is the one above ("Live, catching up or out of reach").
Command search lists each first mate as "Show your first mate on MacBook Pro", and the shown one refuses; a switch refused from there opens the menu to say why.

**The links in the background.**
While the app runs, it keeps a link open to each kept first mate the window does not show: a `ViewBackend` with `background` set, opened at start and when a first mate is joined, over the same `HomeLink` the window would dial (`Shell.openLinks`, `src/main/shell.ts`).
A link in the background opens no page, catches no sign-in's return, follows no version of the app on its own, writes no look and answers only one kind of window ask: a switch of this computer's own built-in Tailscale, on, off or Sign out, from its row there, since the link pushes that Tailscale's live status (`inf:devices:local-tailscale:*`).
Every other ask of a window goes unanswered there, and the first mate hears the thirty-second answer that the change may or may not have happened ("What the first mate asks of a window" below).
Each tells its first mate that this window is not in front (`inf:window:front`), and whether someone is at this computer (`inf:window:someone-here`) as truthfully as the shown one does, so each first mate holds a card's push to a phone while the captain works here (`docs/phone-push.md`, "When the computer sends").
Only the shown link is told the window is in front.
Update app pressed on this computer's row there still works for a link in the background: it catches up to that computer's version and starts this app again once no words are left unsent, even while another first mate is shown.
A link going to the background lets go of the version it was getting and the pictures it kept; shown again, it reads this computer's one look afresh, since another first mate shown meanwhile may have changed it, and follows the version and the list of styles and themes again.
The window opened beside a command keeps them as the window of its own first mate does; a run with no window keeps none.

**Whether each answers.**
Each kept first mate the window does not show reads Answers now while its link is in reach, Not answering from here once it is out of reach, and Checking while it dials (`Shell.reachOf`).
One whose link it refused because this computer's Can control your first mate is off ("A computer that cannot control" below) reads Cannot control it with an idle dot until it lets the link in again, and the menu, its row in Settings → Devices and command search offer no way to show it.
While its computer is out of reach, the one whose work runs here offers Take over on its row instead (below).
The list and the menu follow each link's changes (the `inf:devices:first-mates` push).

**Its own cards.**
While another first mate is shown, the window shows only that one: what this computer's own first mate pushes about its work - its cards, tasks, streamed turns, drafts, devices, readings, standby copies and home move - stays out of the window, and only its look reaches it.
It posts its cards as notifications instead, with the window in front too; a click shows its own first mate and opens the card.
Every first mate not shown does the same through its link in the background: its cards post under its own Notifications switch, with the window in front too, and a click shows it, then opens the card.
While more than one is kept, each notification names its first mate as the subtitle, by the name its computer gives itself.

**Words in the message box.**
Words typed in the message box stay with the first mate they were typed for, for the run: the window's session storage keeps each one's unsent words by its id across the start over a switch makes, and puts them back when that first mate is shown again (`src/renderer/src/app/firstMateWords.ts`).

**Leave and removal.**
Each acts on one first mate, and every other kept one's grant stays as it was.
Every kept first mate's row in Settings -> Devices offers Leave, shown or not, and Leave of one the window does not show goes over its link in the background and leaves the window as it is.
The window then shows the most recently shown other, else this computer's own, else its own first launch for a computer that hosts none.
After a removal there that falls back to this computer's own first mate, the left note says which one removed it (`thisMac().left`), as a computer removed while closed hears once it opens (`docs/reset.md`, "Computers out of reach"); Leave on this computer notes nothing unless it returns to the first launch.
Leaving the top entry still stops the work this computer runs for it (below, "A Mac that runs work").
A removal heard on any link, shown or in the background, forgets that first mate alone; one not shown leaves the window as it is.

**Work.**
Move, take over and copy stay with the top entry of a computer that hosts no first mate of its own, the only one whose work can run here (`runsWorkFor`), so an account runs work for at most one first mate.
Another kept first mate's state offers no work notice and no Take over; the top entry, while not shown, offers Take over only on its row, and only while it cut this computer's control (below, "A computer that cannot control").

## A Mac that runs work

A Mac (`mac`, `docs/devices.md`) both controls that Mac's first mate from its window and runs its work with no window (`docs/helper.md`, "A Mac that also controls"): one device on that Mac's list, whose window and work keep the same grant, each connection saying which it is (`as`, `docs/connection.md`).

- **Joined here at its first launch**: the grant goes to this user's work folder too, and the work starts in the background from this app (`setUpWork`, below): a LaunchAgent on a Mac, a systemd user service on Linux (`docs/helper.md`, "In the background").
  A Linux computer joins a Mac's or a Linux computer's first mate this way, and a Mac a Linux computer's, each with its own system's Infinitary.
  Nothing runs there until a project is set to run on it.
- **Added by a command or its address**: Infinitary opened here with no grant of its own starts as a view of the home its work runs for, with that grant and no new link (`Shell.start`, `windowFromWork`); one already open at its first launch follows along (above, "Following along").
  It follows where the work's grant dials, and dials through the route the home's SSH keeps when the home reaches it that way.
- **Clicking Infinitary there** while its work runs opens its window as a view of the home, however it joined.
  On a Mac joined here at its first launch the work runs this same app, so macOS may hand the click to the work, which opens the app beside itself as a new copy that becomes this view (`docs/helper.md`, "What it is").
- **Another user on that Mac** only runs work: Infinitary opened as that user is its own.
- `thisMac`'s `runsWork` says it, so Leave says it stops that work too (below).
- **Removed as the entry its window holds** while its work runs for the same home as another entry, the window takes the work's grant at once and carries on, with its windows open as they are (`Shell.removedThere`); `thisMac`'s `carriedOn` makes Settings -> Devices say so (`docs/devices.md`, "One computer, one entry").
- **On the list twice**, the window asks the home to fold its own entry into the one its work keeps once it is in reach (`foldProof`, `ViewBackend`), then carries on as above.

### A computer that cannot control

The captain can turn off Can control your first mate for a Mac that runs work (`docs/devices.md`, "What a computer can do").
The home then cuts its window at once with a `control-off` frame and `controlOff` (4403), and refuses each later window at its hello, while its work keeps running.
The window's link (`HomeLink`) reads that close as not allowed rather than out of reach: it says so on `thisMac` (`controlOff`), the window shows none of the home's board, its cards kept from before included, leaves Settings and shows only the note (`App`, `applyThisMac`), and the link dials again only at its slowest wait, so the window opens again by itself once control is back on.
Its work keeps the home's word in `own-abilities.json` beside its grant (`docs/helper.md`), so Infinitary clicked there opens as its own app rather than a view of that home while control is off (`windowFromWork`).
A window that turned off its own control is cut before its answer comes back, so it says nothing failed (`DeviceAbilities`).
Settings -> Devices' first mates list says of that first mate "Cannot control it · This computer takes work for it", with no Switch, as soon as its work link says control is off there (`Shell.firstMatesView`, `WorkGrant.controlOffThere`).
That word marks only the entry holding the very grant the work keeps, matched by its device id; another entry this window keeps for the same home is a separate device, which still offers Switch.
That own window carries the same words in a strip under the input (`thisMac.workFor`, read by `controlSaidThere` and again as the window comes to the front; `ControlOffNotice`).
Once the switch is back on while it runs, the strip reads "This computer can control your first mate on MacBook Pro again." with Control it from here (`inf:devices:control-from-here`), which follows that grant with no new link, even when this window kept its own first mate beside it, which a launch never adopts.
Meanwhile the pill reads "This computer takes work for your first mate on MacBook Pro.
It cannot control it.
To control it from here, turn on Can control your first mate for this computer in Settings → Devices on MacBook Pro.", and the top line "MacBook Pro cannot be controlled from here" (`pillWords`, `topLine`).
A cut window whose computer keeps a copy (its Can run your first mate is on) still offers Take over while the first mate's computer is out of reach, which control does not change (`docs/devices.md`, "Taking over").
The window cannot ask the home, so it reads the reach its own work writes on each change (`home-reach.json`, `docs/helper.md`) and offers Take over only while that file says out of reach (`ViewTakeOver.offer`, `watchReach`); the section stands alone in the middle of the window, in place of the board (`ControlOffTakeOver`).
While the window shows another kept first mate, that cut window never shows, so the first mate whose work runs here offers the same Take over on its row, without switching to it (`Shell.rowTakeOver`, `FirstMateRow.takeOver`).
The switcher lists "Take over from MacBook Pro" under its row that cannot be picked, with the line saying why, and the keyboard reaches it; it opens that row in Settings → Devices with its question asked.
The row there carries a Take over button beside the same line and the line saying when this computer's copy is from (`settingsTakeOverSay`), which its question keeps, asks in place as the section does, and takes over through that first mate's link in the background (`inf:devices:take-over` with its id); the window stays on the first mate it shows, and any other row's Take over is refused.
Until that computer said what taking over needs (`TakeOverOffer.ready`), the row shows the never-told line (`settingsTakeOverNeverTold`) beside a disabled Take over, and the switcher's item shows the same line and cannot be picked (`aria-disabled`, still reached from the keyboard).
A launch that opens as its own app while control is off shows its own first mate, so its window offers no Take over; a phone can still ask that computer.

The same cut comes from the first mate's computer when its own policy asks for a yes before another device drives it and this device holds none (`docs/managed-policy.md`, "A yes on this computer"): the window reads it as control off, the link dials again at its slowest wait, and once the person there allows it the next dial connects.
That computer's own window shows each ask in a sheet over everything (`LocalYesSheet`): the device, what it asks to do and for how long, with Not now focused first and Allow a Tab away; Escape is Not now.
A window that runs work here for another first mate shows that work's asks in the same sheet, read from the work's `local-yes.json` and answered through its door (`WorkLocalYes`).

### Setting its work up again

The window checks its work half and sets it up again by itself (`setUpWork`, `src/core/helper/workSetup.ts`; `Shell.checkWork`), with no new link, at every connection to the home, the first of each launch included, as its window comes back to the front while its work could not start (`Shell.windowFront`), on the notice's Try again (`inf:devices:set-up-work`) and on the home's Fix it (below).
None runs before a launch's first welcome, which proves the Mac is still on its home's list, so a Mac removed while its app was closed sets nothing up again and hears it was removed instead.
One check runs at a time, and one asked meanwhile runs once more after it.
A window that only controls, or a computer that runs no work, checks nothing; a Windows PC whose window joined runs work and checks it as a Mac does, with Task Scheduler as its background (`docs/helper.md`, "Running").

1. The work folder keeps the window's own grant: a missing one is written again, under the folder's lock.
   Another device's grant there stays as it is and is named, `other-home` for another first mate's and `other-entry` for this one's under another entry on its list, and so does a removal there that has not finished, `removal-unfinished`.
   A grant a newer Infinitary saved, one this version cannot read, is never written over and is named `newer-work` (`docs/helper.md`, "Saved by a newer Infinitary").
2. A live run holds the folder (`folderHolder`), or the data folder's move is about to start one: nothing is touched.
3. Otherwise the background is set up again from the copy of the app the work folder records beside it (`installed.json`, `backgroundFromRecord`), as a command's or an address's join left it, so a removal and the home's updates still find it; with none, from the app that runs now, unless that app runs from a place it cannot be started from later, a disk image under `/Volumes` or a copy macOS moved aside (`placeDoesNotLast`), `app-place`.
   A recorded copy that is no longer there is not used: the app that checks sets the background up from itself, the record is cleared, and the home's feed says so once (`copyGone`).
   The system refusing it is `background-off`, a computer with no background the app can use `no-background`, and a run it started that has not taken the folder within a moment reads as starting.

What the check found (`WorkSetupReport`, `src/shared/workSetup.ts`) is never only logged.
The window keeps it for its own notice and tells its home over the connection (`inf:devices:work-setup`), only when the home lists the `work-setup` change; an older home hears nothing and the notice still shows here.
The home's list says what it reads of this Mac's own row, so the window clears the notice once its work is in reach there, and shows the home's reading, `local-network` or `not-reached`, while its own check found a run; while the home updates or restarts that work, it reads nothing of its reach and the window shows no notice for it (`docs/devices.md`, "A Mac that has not finished setting up").
The notice sits under the input, in the quiet strip the other notices wear (`WorkSetupNotice`, design skill `components/devices/DevicesTab`, "A Mac that has not finished setting up"), with the reason, Not now and Try again, which checks again now.
Not now folds it, for as long as the window runs, into a quiet line at the top bar's left that opens it again; a new reason, or a stop after the work ran, shows it whole again.
A maximized card puts it aside with the main message, its buttons' labels included.
The home's Fix it on this Mac's row reaches the window as a live frame (`inf:devices:set-up-work`), which checks again the same way.

## The window on the first mate's own computer

The window on the computer where the first mate lives is a view of it too, over the same connection: every core request it makes goes to the first mate through the connection's local door, and every push comes back the same way (`LocalWindow`, `src/main/view/localWindow.ts`; `docs/connection.md`, "The local door").
It reads the door's address, pin and key from the door's folder at each dial, as any local client does, so it needs no pairing and is no row in Settings -> Devices.

- **What stays the same.**
  It asks as the captain himself, as before, so it keeps every request and act a view is refused, Secrets' Unlock with the store's own prompt, unsigned Copy value and recovery above all (`docs/secrets.md`, "From a window on another computer"): it stays the trusted surface, with no enrollment.
  Its look, keys, voice, frames and files are this computer's own and never cross; pages it would open open here.
  Its panels are asked of the first mate as every window asks ("Panels in every window" below).
  The first mate still runs in the same process, Quit is unchanged, and journeys start the app as before.
- **A task's browser.**
  It watches a task's browser as a view on another computer does: once over the connection for every window here, its pictures arriving as `live` frames (`BrowserWatches`, `src/main/view/browserWatches.ts`; "A task's browser on a view" below).
- **Card pictures** are read from the first mate's own copy on this computer, as before, never over the connection.
- **A drop.**
  On one computer a drop is only a restart of the connection, so it dials again every tenth of a second for the ten seconds a window waits for a welcome, then once a second, holding reads and refusing changes meanwhile, as every view does ("Reaching the other Mac" below).
  A first mate that starts, or starts again, so welcomes the window within a tenth of a second of opening its door (`DOOR_RETRY_MS`, `src/main/view/localWindow.ts`).
  A welcome that could not replay what the window missed makes the window read everything again, as a view's does; with nothing paired the connection keeps no pushes to replay, so a window that missed any reads everything again (`docs/connection.md`, "The handshake and the numbering").
  Every welcome after the first, replayed or not, counts in `thisMac`'s `linkBack`, and the window asks again what it asks only once and otherwise follows by push: the release notes and whether Devices and Secrets are offered, since a read the drop refused is never retried (`readOnceAgain`, `src/renderer/src/app/store.ts`).
  It also mounts again each panel it could not mount, such as one refused while the first mate beside it was briefly on another version around an update (`linkReturns`, `src/renderer/src/plugins/frames/FrameMount.tsx`).
  A view does the same on each welcome after a drop, counted in its own `linkBack` even when the drop was short enough to keep the other computer in reach throughout, and when the other computer comes back in reach (`linkCameBack`, `src/renderer/src/devices/viewWords.ts`); either asks its panel gates again too ("Panels in every window" below).
- **Beside a command.**
  The window opened while a command runs the first mate in another program is the same view of it, from a process with no core of its own, and the only window that touches this computer's desktop for that first mate: it follows the first mate's look and keys, applies its Dock choice, changes Start at login, posts its notifications and answers what only a program in the person's session can (`docs/run.md`, "The window opened beside it").
  Once the command no longer runs it says so over itself and starts no first mate by itself (`docs/run.md`, "When the command stops").
- **When the door cannot open**, when it never welcomes the window, or when it refuses the window's key, and for a command's first mate, which has no window, the window asks the core directly as before, and the log says why.
  A window that lost the door reads everything again from the core.

## What the window asks

`ViewBackend.dispatch` answers each core channel the window asks:

- A channel whose `reach` is `views` goes to the other Mac, as the captain at another Mac (`docs/connection.md`, "Requests").
  What a person types here is the captain's own words there, so the first mate there may make an own-words change on it, such as removing a project (`docs/devices.md`).
- `inf:shell:preferences` and the appearance and layout reads and writes are this Mac's own (`ViewLook`, `src/main/view/viewLook.ts`), starting from the other Mac's look the first time it is in reach (the captain's pick on FI3-681).
  The panels switch is the exception: it is the other Mac's, read at each welcome and followed when it changes ("Panels in every window" below), while how the panels sit is this Mac's own layout.
  The window's project focus rides that layout, so a Mac that controls another keeps its own focus, and its messages carry it to the first mate there as the project filter (`docs/project-focus.md`, "The first mate").
- The person's own styles and themes are the other Mac's, one list every window shows, while what this Mac plays and wears stays its own ("Your own styles and themes" below).
- The window's keys are this Mac's own too, and never a core channel: the main process's installed map reads and writes them through `ViewLook`, starting on a new profile's keyboard preset, or Legacy for a look kept from before presets, and the other Mac never hears of them (`docs/keyboard.md`, "Changing keys").
- `inf:update:status`, `inf:update:check` and `inf:update:open-release` are this Mac's own: the app installed here, read by the same update checker the Mac where the first mate lives makes for itself (`createInstalledUpdateChecker`, `src/core/update/updateChecker.ts`; `docs/alpha.md`, "Update channels").
  The top bar shows the same update notice, with this Mac's version, channel and upgrade command, and the version in its line opens that version's release page here.
  The other Mac is never asked: its own notice is about its own app.
- A press of Only this time, or of Allow for this task when the home lists the task kind, on a Secrets use card is this Mac's own signed answer (`MacApprover`, `src/main/view/macApprover.ts`): set up as an approver, it asks this Mac's Touch ID or password and signs; otherwise it refuses with where to set it up, or, while the home cannot confirm the person, with the devices that can allow, and never sends the press (`docs/secrets.md`, "Remote decisions").
  Bring into Secrets on a bring that hands kept keys to its program goes the same way (`MacApprover.bring`): it carries this Mac's signed decision in `inf:secrets:bring`, or is refused here with where to set it up, and that bring's card says where while this Mac does not approve; while the home cannot confirm the person, both name the devices that can allow instead, and the card adds nothing when there are none.
- Reset Infinitary in Settings → General is the window's own `inf:app:reset`, a host channel: once the person confirms here, this Mac's program asks the other Mac `inf:home-reset:start`, a program-only channel the window's page never sends, and resets itself only after the other Mac answered (`docs/reset.md`, "From a computer that controls the first mate").
- Anything else is refused here, without being sent: "answered only on the computer where your first mate lives".
  That is what stays with the first mate's computer (`reach: "home"`): a Secrets use's rehearsal (`docs/secrets.md`, "Remote decisions"), and what is only ever that computer's own - its look, dictation, voice model, Observe, release notes, Dock and update, and what only the window on that computer may ask (`docs/run.md`, "The window opened beside it").
  Its computers and phones, the addresses they find it at, and its Knowledge are asked there (`reach: "views"`, the `devices-from-a-view` contract change), as the captain at another computer, and so is Settings → Secrets (`secrets-from-a-view`, "Settings on a view", below), answered only to a computer's window whose hello lists that change, never to a phone.
  Whatever started the first mate, a view asks every other request (`docs/connection.md`, "Requests").

Only the pushes a view shows reach the window (`VIEW_PUSHES`): the feed's events, the cards and their threads, quota, model names, the task board, a sign-in's steps, the sign-ins where projects live, integrations, Diagnostics, and the first mate's computers and phones with their addresses, nearby computers, sign-ins, presence and resources.
Streamed reply pieces and tool starts and ends arrive as `live` frames, outside the numbering, and reach the window as events as they did numbered (docs/connection.md, "Live pushes").
The captain's panels and their data reach it too (`inf:plugins:personal`, `inf:plugins:db`).
The other Mac's look and voice are its own; of its look the view hears only the panels switch.

A file given to the input, a reply or a task's Crewmate tab goes to the other Mac inside the message (`docs/composer.md`, "Files"): pictures and strict UTF-8 text files up to 5 MB always become chips, and once the home's welcome lists `message-any-files` (`thisMac.anyFiles`), any other file (including text over 5 MB or non-UTF-8) up to 25 MB together becomes a chip too, its bytes riding the message as staged strings (`docs/connection.md`, "A request longer than a frame").
On a computer that runs work whose home lists `message-file-references`, a non-picture file over 25 MB up to 1 GB (or one past the 25 MB budget) becomes a reference chip that stays on this computer.
Paths on this Mac still mean nothing there (`takesPaths` stays false), so on a view-only computer a file over 25 MB or past the 25 MB budget is refused with `files-budget` ("A message takes up to 25 MB of files together.").
Against an older home that does not list `message-any-files`, non-text and >5 MB files are not added and the input's line names that Mac: "Only pictures and text files can go to MacBook Pro.
Other files were not added."

Frames are built by this app, as on the Mac where the first mate lives; a card picture's name is asked of the other Mac (`inf:cards:picture`, a `views` read that answers the home's own copy as base64), and the frame scheme serves the answer (`src/main/frames/frameProtocol.ts`).
A project font a preview's `@font-face` names is asked of the other Mac the same way (`inf:cards:typeface`, a `views` read of a minted font name answering the home's own copy as base64), and the frame scheme's `typefaces` host serves the answer; a font the home cannot answer is not served, and the preview draws in the app's own typefaces (`docs/card-authoring.md`, "Fonts by reference").
A data file a card's script asks the bridge for is asked of the other Mac by this window (`inf:cards:data`, a `views` read of a minted data name answering the home's own copy as text), and only for a name the card's body carries; one the home cannot answer reaches the script as a refusal (`docs/card-authoring.md`, "Data by reference").
An app part a card's body names by reference takes this window's own copy of the part's code, as on the window's own computer (`docs/card-authoring.md`, "Parts by reference").
A proof log a merge card names is asked of the other Mac the same way (`inf:cards:log`, a `views` read of a kept log's name answering the home's own copy as base64), and the log reader shows the answer; a log the home cannot answer reads as one that could not be read (`docs/card-authoring.md`, "Proof logs").
A card's file for the captain saves into this Mac's Downloads: the window's own process asks the other Mac for it a piece of 1 MB at a time (`inf:cards:file`, a `views` read of the card's file answering that piece as base64 with the whole file's size and sha256) and saves it here once it arrives whole (`docs/card-authoring.md`, "Files for the captain").
A card's demo recording plays in this app's picture viewer a range at a time (a GIF demo is asked whole, in the same pieces, each time Play is pressed): each range is asked of the other Mac at most one piece of 1 MB at a time (`inf:cards:media`, a `views` read of a minted recording name, an offset and a length, answering that piece as base64 and the whole file's size), never kept, since the player asks again for what it needs.

## What the first mate asks of a window

A window's own settings are its computer's, so the first mate changes them at the window the captain names, never at its own computer's in their place (the captain's pick on the Settings parity review).
`app_state` marks those lines `window: true`: a window's look and layout, its update check and channel, and its key reminder (`WINDOW_CHANNELS`, `src/shared/windowAsks.ts`).
The home's Devices (`DeviceTailscaleHub`, `src/core/tailscale/deviceTailscale.ts`) also asks a connected window its local built-in Tailscale channels (`inf:devices:local-tailscale:get`, `:set`, and `:logout` in `WINDOW_CHANNELS`) when that window lists the `computer-tailnet` change, so Settings → Devices on the home or any controlling app can turn built-in Tailscale on or off, open its sign-in link, and sign out for that computer.
During a move's Ready list, the old home asks each connected window that lists the `home-move-reach-devices` change to dial the computer the first mate moves to (`inf:devices:reach`, in `WINDOW_CHANNELS` and `WINDOW_ONLY_CHANNELS`, waiting ten seconds, `DEVICE_REACH_WAIT_MS`); the window answers from its own process (`answerReachAsk`, `src/core/homeMove/reach.ts`), trying a Tailscale address through its own built-in Tailscale too, side by side within the same 5 seconds (`dialTailscale`), never through `ViewBackend.dispatch` (docs/devices.md, "The Ready list").
A phone whose hello lists `home-move-reach-phone` is asked the same `inf:devices:reach` and answers it from the phone (docs/ios.md, "Moving the first mate").
`app_state` and `app_change` each take the computer by its name or id in `computer`, from the computers that control this one; left out, it means this computer.
The `ambient.own-style` and `theme.own-theme` reads take none: they answer the one list the first mate's computer keeps ("Your own styles and themes" below).
On a captain turn while another computer or phone is paired, `captain_at` names which computer or phone the captain wrote or clicked from (`docs/devices.md`, "Where the captain is"), and `app_change`'s `computer` points at it.
The core sends one live frame (`inf:view:ask`, `ViewWindows`, `src/core/viewWindows.ts`) to one connection of that Mac, the newest that lists the `window-asks` contract change, so the ask's id reaches no other connection and the change runs once.
The window answers as its own Settings would, through the same `ViewBackend.dispatch` and the same key reminder store (`answerWindowAsk`, `src/shared/windowAnswer.ts`), by `inf:view:answer`.
The first mate builds a change to the look or the layout from one reading of the window's value, and the ask carries every field this request sets, each with its value in that reading (`changes`), one it sets to the value read included; a line that owns several fields names those a value sets (`ActionLine.sets`), so music played with no volume named leaves the window's volume alone.
The window reads its own value again: a field that reads as the first mate read it, or already as the change asks, is fine; one its own Settings moved to another value since makes it change nothing and say so (`changedThere`); otherwise it sets only those fields over its value as it is then, so its own edit to any other field stays.
It answers its value after the change and its value just before (`before`).
The core hears the answer only from the window it asked, as the captain at that computer, and uses it only once both values match the contract.
It runs the catalog line's checks, trail and operation as for any change, reading the window's own before and after values rather than the first mate's reading, so an edit made there since is no line of the first mate's, and the trail names the computer ("usage shown in usd on Studio"); Check for updates there is a line of its own too.
A window's changes wait only on that window's other changes, never on this computer's Settings writes.
A panel pressed in that computer's window asks its window's own settings the same way, as the captain there, and the trail names the panel and the computer (`panelChange.ts`, `docs/ui-plugins.md`, "Changing settings").
The key reminder only a window's own program keeps, so the first mate's computer asks its own window for it through the local door (`LocalWindow`, and the window beside a command), and a reminder no window answers reads as unknown in `app_state`.
When no such window is connected, nothing is sent and nothing changes, and the first mate is told so.
When a window was asked but did not answer within thirty seconds (`WINDOW_ANSWER_WAIT_MS`), or answered what the contract does not admit, the change may or may not have been made there, and the first mate is told to look before asking again.
The connection holds each ask's id for the window it went to until that window answers, the same thirty seconds run out or that window leaves, whichever comes first (`heldAsks`, `src/core/connection/heldAsks.ts`); an answer after that reaches nothing.

## The first mate's own words

The first mate's core writes its own computer as this computer (`HERE`, `src/shared/deviceNames.ts`), which on a computer that controls it would name the computer the captain is at.
`ViewBackend.dispatch` names the first mate's computer there instead, by the name the view shows for it (`hereAs`, through `namedHere` in `src/main/view/namedHere.ts`):

- A refusal the first mate's computer answers, in the shapes the contract's refusals take: the answer's `refusal`, its `text` beside `ok: false`, and its `warning` beside `ok: true`.
  A card's page from a task that runs elsewhere reads "This task runs on another computer, so its project's page does not open on MacBook Pro."
- A request it refused with an error (`HomeRefusalError`, `src/core/devices/homeLink.ts`), never an error this computer gave itself.
- A feed line the core marks as its own words (`saidHere`, set by `recentFeed` in `src/core/tasks/taskFeed.ts`): every line but a crewmate's report and the captain's own turn, whose this computer is the computer they were written at.
  The line a view's joining writes ends "Your first mate's tasks and conversation stay on MacBook Pro."
- A line that says this computer or here as a place saves both as places in its fact (`PLACE_SAID`, `src/shared/deviceNames.ts`), and the view names them (`placesAs`) and words the line again: here becomes on that computer.
  A project's Runs on line, a computer gone out of reach and the way to run a waiting task here instead save theirs, so a project moved back reads "harbour-site runs on MacBook Pro now" and its next task "starts on MacBook Pro" there.
- In a task's record (`inf:tasks:detail`), each Activity line the core marks as its own words (`saidHere`, set by `condenseActivity` in `src/core/tasks/recordActivity.ts`), folded lines included: what the host, its own steering or the first mate wrote, never the captain's words or a crewmate's.
  A pull request a line links moves with the words before it.
  The record's Activity draws a line's timeline reading in its place (`timeline`, `src/core/tasks/taskTimeline.ts`), so each reading the same writers wrote is named the same way: its summary, its whole text and its retained details (`speaksAsFirstMatesComputer`, `src/shared/tasks.ts`).
  The brief and a turn's decision are kept exactly as served and stay as written.
  The record's newest problem (`plainProblem`) is named too.
- A card the first mate's computer writes itself (`author: "host"`): its title and body, in `inf:cards:list`, `inf:cards:show`, the past card reads and the `inf:cards` push, before the view's notifications read it.
  The body is markup, so the name goes in escaped, and the change bars' marks move with the words before them.

The window on the first mate's own computer asks over the local door, never through `ViewBackend`, so it shows each sentence as written.
A first mate too old to mark its lines (the `feed-said-here` and `activity-said-here` contract changes) has those lines shown as written, and its refusals and cards still named.
A here outside a saved place (in a refusal, a card or a line saved as English alone), the brief and the phone stay as written.

## Panels in every window

A panel the captain made or added shows the same in every window that shows his first mate: the window on the first mate's own computer, the window opened beside a command (`docs/run.md`), and a window on another computer.
The first mate keeps each panel, builds it and holds its data; a window asks for what it draws and draws it itself, and the panel's own code that runs outside a frame, its server actions, still runs once, on the first mate's computer.

- **What a window asks.**
  The list of panels (`inf:plugins:personal:list`, then the `inf:plugins:personal` push), each panel's data (`inf:plugins:db` and its push), a server action (`inf:plugins:invoke`), a mediated fetch, an integration, SQL, and Try again, Update and Ask again on a panel that stopped: all have `reach` `views` (the `panels-in-every-window` contract change), asked as the captain at another computer.
- **A panel's files.**
  Before a window draws a panel it asks the first mate for that panel's built files (`inf:plugins:files`, `src/shared/personal/panelFiles.ts`), naming the source, the panel and the version its list named.
  The first mate reads them where they are (`readPanelGraph`, `src/core/personal/panelGraph.ts`) and answers the bytes with the version of the app they were built for, or nothing for a panel it does not serve from that source at exactly that version.
  The first mate names no folder, so every window draws from the same answer: the window serves those bytes to the panel's frame by their hashes, under the same bounds the first mate's read keeps (`src/main/frames/frameMounts.ts`; `docs/ui-plugins.md`, "The frame realm").
- **Versions.**
  The files are built for the panel library of the first mate's version of the app.
  A window on that version draws them from its own library; a window on another version asks the first mate for its library at the version the files name (`inf:plugins:library`, "Panels on the phone" below; `Shell.panelLibrary`, `src/main/shell.ts`), as a phone does.
  The window holds that library only whole: every file must match the pin the answer names, or none of it is held.
  It keeps one copy per version in memory, while a panel draws from it, and serves it at a host of that version's own, `app-frame://lib-<16 hex of the version's SHA-256>/`, never at `app-frame://lib/`, whose files only its own build made (`docs/ui-plugins.md`, "The frame realm").
  The app's own panels always draw from the window's own library.
  When the library cannot be had, such as from a first mate too old to answer it, the window draws the panel's place with one line instead: "This panel opens once Infinitary here and on the computer where your first mate lives are on the same version."
- **A panel that cannot open.**
  The mount answers why from a closed set (`PANEL_MOUNT_REFUSALS`, `src/shared/plugins/frameDocument.ts`): `other-version`, `first-mate-out-of-reach`, `not-served-now`, `too-large`, `no-entry` or `too-many-open`.
  The window words each from its catalog (`panelMount*`), with Retry where asking again can clear it, and never shows the main process's own words.
  Any other failure shows "This panel could not be opened." with Retry, and the window's log keeps the detail.
- **A panel being built.**
  A panel a crewmate is still building is drawn out of sight on the first mate's own computer (`docs/personal-panels.md`, "Built apart").
  A window on another computer is told of no such panel and is answered none of its files.
- **Where each panel was drawn.**
  Every window says what it did with each panel (`inf:plugins:personal:mounts`); the first mate keeps only its own computer's window's word, since that is the window a crewmate's capture photographs, and beside a command that window's own program takes the picture (`docs/personal-panels.md`, "Placed on the rail").
- **The switch and the layout.**
  The panels switch in Settings is the first mate's, set at its own computer's window; a view reads it from `inf:shell:preferences` at each welcome and follows it when it changes, and takes nothing else of that look (`ViewLook.heardPanels`).
  A switch heard before this Mac has a look of its own waits for the other Mac's saved look, so the window is never drawn in the default look first (`ViewBackend.heardPanels`).
  How the panels sit is each computer's own layout, except in the window opened beside a command, which follows the first mate's whole look.
  A panel's `settings.current` read follows the same split: a setting this Mac's own look holds, such as the theme or the music, is read from that look, and only the rest, such as notifications or the cost limit, is asked of the first mate (`ViewBackend.settingsNow`).
- **Settings read by a panel, on an older view.**
  A view whose hello does not list `settings-current` reads a panel's reads as a closed list, so the first mate leaves out every panel that reads settings, built or being built, from the panel list it answers, pushes and replays to that view (`lookFor`, `src/core/connection/cardCompatibility.ts`).
- **A gap.**
  A window that missed the first mate's pushes, because the first mate was out of reach or restarted, reads its panels again with everything else (`startPersonalPlugins`, `src/renderer/src/personal/personalPlugins.ts`).
  Each drawn panel and panel card catches up on its store too, whose missed changes no read brings back: its frame controller lists the panel's slice and tells the frame each key whose value differs from what the frame last read and each key it knew of that is gone (`FrameController.resyncStore`), so the panel re-reads only what moved.
- **An older first mate.**
  A first mate older than major 16 that does not list `panels-in-every-window` refuses these requests from a view, as before, and the view shows no panel of the captain's.

## Panels on the phone

The first mate answers Infinitary on iPhone and iPad everything a window on another computer asks for the captain's panels ("Panels in every window" above): the list and its push, each panel's built files, its data, its server actions, its integrations and SQL, all as the captain at another computer.
It answers a phone a panel's files whatever the phone's own version, since a phone never carries the first mate's build.
Infinitary on iPhone and iPad draws them on its Panels tab (`docs/ios.md`, "Panels").

- **The library.**
  A panel's files import the frame realm's library of the version they were built for (`PanelFiles.builtFor`), which a window on that version serves from its own build, so the first mate also answers that library by its version (`inf:plugins:library`, `src/shared/personal/panelFiles.ts`), for a device that keeps one copy per version and for a window on another version ("Versions" above).
  It answers every file of the library its own build made, each with its pin, but the app's own panels under `builtin/` (`readPanelLibrary`, `src/core/personal/panelLibrary.ts`), which it answers one panel at a time ("The app's own panels on the phone" below).
  It answers nothing for another version, and refuses a file whose bytes no longer match its pin, as the shell never serves one to its own frames.
  It reads the library once a run, from where the host says this build put it (`HostCapabilities.frameLib`).
- **Desktop windows.**
  A window on another computer on another version asks for the library the same way and serves it to the panel's frame ("Versions" above).
- **An older first mate.**
  A first mate older than major 16 that does not list `panels-on-the-phone` refuses the library as not a request it answers.
- **A panel's own changes.**
  A panel's task moves and pins (`inf:task:run`, `inf:task:pin`) and its granted setting changes (`inf:plugins:settings:change`, the `panel-settings-from-a-view` contract change) reach the first mate from the phone as from a window, as the captain at another computer: the first mate runs a setting that lives with it, refuses a window's own setting from a phone in words saying it belongs to each computer's own window, and refuses one that stays with its own computer (`docs/ui-plugins.md`, "Changing settings").
  The phone hands a panel only the settings that live with the first mate, and only while the first mate's welcome lists that change and the phone may do more than read (`docs/ios.md`, "Panels").

### The app's own panels on the phone

The first mate also serves a phone the app's own panels it shows now, so the phone draws them from the desktop's own panel code as it draws the captain's.

- **The list.**
  `inf:plugins:app-panels` (`src/shared/personal/appPanels.ts`) names every app panel whose gate is open and whose files this build made, in the order the rails know them, with what the panel list gives one of the captain's panels and a version that is a hash of this build's version and its files' pins, so a device that keeps the files by that version keeps the library they import with them (`appPanelsFor`, `src/core/personal/appPanelsServed.ts`).
  The gates are the window's: Knowledge while this build keeps knowledge and there is some, Automation while a rule is saved or a job is kept running past its task's close, and a built-in runbook's panel, such as Batches, while that runbook is on (`appPanelGates`); the first mate's own surfaces read the same rule.
  The first mate names every panel it shows; which of them the phone already draws as a screen of its own is the phone's call (`docs/ios.md`, "Panels").
- **Its push.**
  The first mate reads the list again after each event that may move a gate and each change to the record of kept jobs, which a task's close writes after its own events, and pushes `inf:plugins:app-panels` when it changed (`watchAppPanels`).
- **A panel's files.**
  `inf:plugins:app-panel-files` answers the panel's files under its `builtin/` folder of the library, each by its path in that folder with the pin the build gave it, and the version of the app they import the library of (`readAppPanelFiles`).
  It answers nothing for a panel not shown now or for another version, and refuses a file whose bytes no longer match its pin.
- **An older first mate.**
  A first mate that does not list `app-panels-on-the-phone` serves none of the app's own panels, and the phone shows only the captain's.

## Pages it would open

A page the first mate would open in a browser for a view's request, such as a sign-in's consent page, goes to the computers that control it as the push `inf:app:open-page` instead of opening on the first mate's computer (`asAView`, `src/core/askedFromAView.ts`), and each of those computers' Infinitary opens it in its own browser once, as it arrives; one a welcome replays after a drop is old news and is not opened (`ViewBackend.openPage`).
A page the first mate's own window asks for opens on that computer, as a command's first mate has none and sends all of them to its views (`docs/run.md`, "Control from another computer").
A Claude sign-in asked from a view runs the client with no browser on the first mate's computer, and the link the client prints opens on the view instead (`loginWithBrowser`, `src/core/claude/claudeAuth.ts`).
A sign-in that shows a code or asks for a pasted answer shows it on this computer as in the window.
A sign-in whose page sends the browser back to the first mate's own loopback address, as Google's does, comes back through this computer ("A sign-in that returns to the first mate's computer" below).

## A sign-in that returns to the first mate's computer

Google's sign-in for an installed app sends the browser back to `127.0.0.1` at a port the first mate's computer listens on, which reaches nothing on another computer (INF-3454's plan, the captain's answer direction=catch-here).
So a sign-in asked from a view hands the view its page and the port, as the push `inf:app:sign-in-page` with a return id, in place of `inf:app:open-page` (`openSignInPage`, `src/core/index.ts`).
The view listens on the same port of its own loopback address, opens the page once, and passes the path and query the browser brings back to the first mate's computer (`inf:integrations:sign-in-return`, `ViewBackend.openSignInPage`).
The first mate's computer hands it only to its own waiting sign-in's port, only with GET, and only once: a return the sign-in took with 200 spends the id, and one that ended or was cancelled refuses it (`SignInReturns`, `src/core/signInReturns.ts`).
Only the one-time code and the sign-in's state cross, and the code is useless without the check the waiting sign-in keeps; Google's keys stay on the first mate's computer.
The browser then shows the sign-in's own page, passed back as it answered, and the view stops listening.

When the view cannot listen on that port, such as when the first mate runs on the same computer, or the first mate's computer refused what it passed on, Settings → Integrations asks for the address the browser ended on (`RETURN_PASTE_WORDS`, `src/renderer/src/devices/viewWords.ts`).
A pasted address gives only its path and query; its host and port are never used, and anything but an `http` loopback address is refused.
The wait ends with the push `inf:app:sign-in-ended`, whatever ended the sign-in, and the field goes with it; a reconnect that reads everything again clears it too, while one that replays what it missed keeps it and keeps listening.
A Google sign-in sends that push only once the sign-in it brought is kept and the connections pushed, so a computer or phone that reads the connections as it hears the push reads the new sign-in, even when its own sign-in request lost its answer (`IntegrationBinding.signIn`).
A browser that comes back while the connection is down is not passed on, since a request that changes something is refused while the first mate's computer is out of reach: the browser shows a page saying it could not reach that computer, and Settings asks for the address.
A first mate older than major 16 that does not list `sign-in-return` sends the view nothing for this sign-in, so the view's Google notice says to update that computer and its accept stays off (`googleUpdateThereWords`).
A view older than major 16 that does not list it is refused before any page opens, with words saying to update the view; the first mate's own window, and a first mate started by a command, sign in as before at home.
A development run may set the loopback address the view listens on with `INFINITARY_SIGN_IN_RETURN_HOST`, so two development runs on one Linux PC each play a computer of their own; a packaged app ignores it.
Infinitary on iPhone and iPad does the same from its Settings (`docs/ios.md`, "Google in Settings").

## A first mate on an older version

A first mate older than major 16 that does not list `every-view-asks` refuses what a view of it could not ask before, so this app says so rather than asking (`needsUpdateThere`, read from its welcome).
A Settings section that needs an answer from it shows "Update Infinitary on Mac mini to do this from here." in place of its rows; Appearance, Keyboard and Automation work as ever, and Devices shows the same words under Leave.
A card's button that opens Settings sends nothing and says the same, so the card stays on both computers; the first launch says it in place of its chips, and Switch Usage units and the allowance recheck refuse with those words.
A first mate older than major 16 that lists `every-view-asks` but not `devices-from-a-view` refuses a view's devices and Knowledge (`devicesNeedUpdateThere`): Devices shows the same words under Leave in place of that computer's list, a card's Devices button says them and sends nothing, and no Knowledge panel shows.
Once a window knows that version, nothing asks it the wider set on its own either: the diagnostics notice and the one-time sharing ask stay away, Automation's When choice lists no integration events, and a task browser's signed-in sites are not read.
A read a window makes as it first opens, before it knows that version, can still reach it, such as the home screen's sharing read, or Automation's list when Settings is opened that early.
A first mate with its own window refuses that read quietly; one started by a command answers it under its old rule, so the diagnostics notice can appear there.

### What the cards there read

A card shown, seen or answered on a view asks the first mate there nothing to learn what it takes.
This app reads it from each welcome into `ThisMac` (`homeCardReads`, `src/main/view/homeCardReads.ts`), since a first mate that comes back may be another version: notes on a card (`cardAnnotations`), a note's place (`notePlaces`), a button that carries the field (`choiceAttachments`), the Crewmate tab's files (`crewmateFiles`), the exact update seen (`seenUpdates`) and shared card drafts (`cardDrafts`).
Each is absent before the first welcome and whenever the latest welcome does not list its change, except that notes on a card hold for a first mate on major 16 or later and the exact update seen on major 13 or later, which no longer list those names; so the window acts as against an older first mate until it hears otherwise.
The window on the first mate's own computer still asks its own first mate's healthcheck for the update seen and card drafts, since a command an earlier version started may run it.

## Updating the first mate's computer

A view can see and start the first mate's computer's own update, so a computer left on an older version is brought up to date without anyone at it (`src/shared/homeUpdate.ts`, the `home-update` contract change).
The home answers `inf:home-update:status`, `inf:home-update:install` and `inf:home-update:later` on every major, and Update and Update later pass the read-only gate (`READ_ONLY_ASKS`, `docs/connection.md`), so they work across the very version split they end.
A view knows the home answers them when its welcome lists `home-update` or speaks a later major (`homeAnswersUpdate`, `thisMac.homeUpdates`); an older home shows no update control.
The home offers only what its own Version row offers: a copy updated through Homebrew, one whose installation was not confirmed, or one whose installer asks for a password says why in the row and offers nothing from afar (`createHomeUpdates`, `src/core/update/homeUpdate.ts`).
Update runs the home's own update unchanged, so the crew's work is saved first, Update later lets it go, and each stopped turn carries on after the restart (`docs/alpha.md`, "Saving work before an update").
A first mate a command started has no window of its own, so it opens the window beside it and asks it to install (`inf:own-window:ask`'s `update` kind); a window that does not open in time says so, and nothing starts.
The home's update notice opens on its own when a view starts the update and names who asked (`inf:update:asked`, `askedFrom`), so someone at that computer can still choose Update later.

On a Mac that controls another, Settings → General shows "Infinitary on Mac mini" under the Version row, with where its update stands and Update or Update later (`HomeUpdateRow`, words in `src/renderer/src/settings/homeUpdateWords.ts`); a section that waits for that computer's update shows the same row under its words.
Update asks first, naming the running work that finishes before the restart, how many background jobs stop, and that nobody can undo it from here if the new version does not start.
While the work is saved the row says when the save's limit stops what still runs; an update an older home let go at its limit reads as an ordinary offer, with Update.
While it moves the row reads again every few seconds; a computer that does not answer once it began restarting reads "Restarting", and one still silent after a few minutes says someone needs to check it at the computer.
The command `updates.home` (`docs/keyboard.md`) opens the row; the phone's own controls are in `docs/ios.md`, "Updating the computer".
A development or end-to-end run stands in a direct Mac copy's update with `INFINITARY_MAC_UPDATE_STAND_IN`, the version its feed offers (`src/main/host/macUpdateStandIn.ts`): the real update controller and the crew's save run, nothing is downloaded or replaced, and a packaged build always uses the real installer (`tests/e2e/home-update.spec.ts`).
It stands in the window's opening beside a command's first mate with `INFINITARY_OPEN_WINDOW_STAND_IN`, a file where each ask is noted instead of asking macOS to open the app, so the journey opens the window as macOS would (`src/main/host/openWindowStandIn.ts`); a packaged build always asks macOS.

## Following the home's version

An app open on another computer follows the version its home runs, so a computer left on an older app catches up with nobody at it (`AppFollowsHome`, `src/core/update/appFollowsHome.ts`; the `app-follows-home` contract change).
At each connection it reads the home's version from `inf:home-update:status`; while that is newer than its own, it gets that exact version through its own updater in the background, even when its own update channel is Stable and the home runs an alpha.
A direct Mac copy reads the home's version's own release manifest (`feeds/versions/<version>.json`, `versionManifestUrl`) and downloads it as its own update would, with no new feed; a version the release source never published answers `unpublished`.
Once it has the version, it starts again on it as soon as nobody uses it here: no window of it is in front and none holds words not yet sent, the message box's words, pictures and pastes or a reply under a card with its words, notes, pastes and pictures typed in that window (`holdsUnsentWords`, `inf:update:unsent`).
A card's words and notes another window typed, which follow the captain into this one, hold nothing here: the first mate's computer keeps them, and changing them here makes them this window's own (`src/renderer/src/app/takenDrafts.ts`); what a card answered or withdrawn elsewhere left here holds nothing either, since no field shows it once the card leaves the stack.
The restart runs the app's own install of that version alone (`installFollowed`), so a running first mate's save and Update later still apply, and a channel change or a newer home version since it got ready refuses it rather than install another.
The install asks again whether nobody uses the app once the work is saved, just before the update is staged and once it is staged, before the app shuts down; someone back at it by then keeps it running, and it waits for the next moment nobody uses it, as an install that answers `later` does.
A staged update is applied at the next start, so a version staged by an install that kept the app running, or whose restart failed, stays the offer while it is still the home's, and the next install quits with no staging.
Once the home runs a newer version the app follows that one, and its install stages it in place of the older one before it quits, only once that version's own archive is downloaded and checked, since macOS's staging names no version; one that stops following offers its own channel's newest the same way, and until another is staged the older one still applies at the next start.
Each connection reads the home's version again, and the moment a welcomed connection closes it ends what that connection started - a read, a download or an install not yet past its next question - so an app waiting on one version follows the home's newer one, and one whose home runs its version or an older one again stops following and offers its own channel's newest, as it does once it no longer controls that home.
Catching up and installing run one at a time: an install resumed by the row's Update or by nobody using the app waits behind work under way, and the home's version is read again once that ends.
It tells the home each step with `inf:devices:app-follow`: `getting` with how far, `waiting` (with `pressed` while a press of Update app waits only for words left unsent), `restarting`, `cannot` with why, and `failed` with the app's own words (`appFollowReportSchema`, `src/shared/appFollow.ts`).
An AppImage gets that exact version's AppImage from the builds file, or the checksum its release publishes beside it, checks its SHA-256, saves the crew's work and renames it into place, then starts it, as its own update does (`versionDownload`, `src/core/update/updateChecker.ts`); a version that published none answers `unpublished`.
A Homebrew copy runs its own cask's upgrade, `brew update && brew upgrade --cask`, once the work is saved, and only while its cask offers exactly the home's version, which the upgrade installs; it looks at the cask again once the work is saved, and a failed upgrade answers `failed` with the command and keeps the copy running (`upgradeCask`).
A copy never goes past the version the home was updated to, which waits for a person's click, so it runs no brew while the cask offers another version: an older one answers `cannot` with `package-manager`, and a newer one answers `cannot` with `home-first`, for which the home's row says to update the home first (`docs/devices.md`, "Updating the app open there"); a home built before `app-follow-home-first` hears `package-manager`.
Homebrew 5.1.12 to 6.0.21 quits the app while it replaces it, even when brew runs inside it, and opens it again itself, so the upgrade runs in a shell of its own that outlives the app and sends brew's output nowhere, where a closed pipe would end brew halfway (`runCaskUpgrade`).
A Homebrew before 5.1.12 or from 6.0.22 does not quit the app, which hears that the upgrade succeeded and starts again itself on what brew installed.
A copy whose installed cask is another channel than the one a policy locks answers `cannot` with `package-manager`, since the locked channel's cask is not installed there.
A deb or an rpm, whose install asks a password, a Windows PC, which installs nothing there since the installer would end the work it runs, an Arch or NixOS package, a copy whose installation is unconfirmed, whose own words say why, and a run from source answer `cannot` and change nothing, so the home's card asks for it to be updated there (`docs/devices.md`, "Updating the app open there").
An app whose computer's administrator policy keeps it on Stable answers `cannot` with `policy` for a home on an alpha, gets nothing and waits for a stable home; a home built before `policy-locked-values` hears `installation` with the policy's words (`docs/managed-policy.md`, "The update channel").
Update app on the home's Devices row sends the live frame `inf:devices:update-app-now`, and the app catches up at once and starts again as soon as it has the version, even with a window in front, but never while a window holds words not yet sent: those keep it waiting, and it starts again once they are sent or cleared (`wordsLeft`), since they were typed in that window and someone may still be writing them there.
The press holds for that catching up and the version it got while that waits, so one that ends short of installing leaves the next one to wait for nobody to use the app.
The app follows any home that answers its version (`homeAnswersUpdate`), and tells its steps only to a home that lists the change: a home from before is followed with no step on its row, and an app from before neither follows nor answers the frame.
A development or end-to-end run stands in its installed version with `INFINITARY_UPDATE_CURRENT_VERSION`, which its connection's hello says too, and its update with `INFINITARY_MAC_UPDATE_STAND_IN` (`tests/e2e/app-follows-home.spec.ts`).

## Notifications

A view posts the other Mac's card-worthy moments to this Mac's Notification Center as that Mac posts them to its own.
`ViewBackend` runs the same `CardNotifier` (`src/core/notifications.ts`) over the same `inf:cards` pushes, so the same card makes the same quiet notification on both Macs, with no sound: what it asks, its name and its first prose (`docs/phone-push.md`, "What is sealed"), except that a view reads no task record, so it names the card by its own title and shows no project.

- It posts only while this Mac's window is in the background or shows another first mate; each Mac reads its own window.
  While more than one first mate is kept, each posts with its first mate's name as the subtitle ("Several first mates" above); on Windows and Linux, which show no subtitle, the name is the body's first line.
- It follows the other Mac's own Notifications switch (Settings → General there), asked with `inf:settings:notifications:get`, a `views` read, before each one.
  A switch it could not ask about posts nothing.
- What the view finds when it reads everything again - at its start, or after a reload - is old news, as restored cards are at a restart: it seeds from `inf:cards:list` and posts only what changes after.
- A replay is news: a card that became ready while a dropped connection was being mended posts when its push arrives.

A paired phone hears the same moments through a second `CardNotifier` on the first mate's computer, sealed through Infinitary's relay (`docs/phone-push.md`).
This Mac says to the first mate there whether its window is in front (`inf:window:front`) and whether someone is at this Mac (`inf:window:someone-here`), at each change and again at each welcome, so that computer holds a card's push to a phone while the captain works here and sends it once they leave (`docs/phone-push.md`, "When the computer sends").
It asks the second only of a first mate that lists the `someone-here` change, and hears `inf:window:captain-on-phone` when the captain acted on a phone.

A click on a notification, a view's or the first mate's own computer's, brings the window forward with that card at the front (INF-4243's plan, piece 5: "Notifications appear and open their card").
The click notes the card in the main process (`noteNotifiedCard`, `src/main/notifiedCard.ts`) and tells the window with `inf:cards:notified`; the window takes it with `inf:cards:take-notified`, which clears it, and reads the cards again first when it does not hold that card yet (`openNotifiedCard`, `src/renderer/src/app/stackActions.ts`).
A window the click had to open takes it once it starts, so it never depends on a push reaching a page still loading.
Each notification on screen is held until it goes, the newest for each card, since one the garbage collector took hears no click.
A run from source started with `INFINITARY_NOTIFICATIONS_STAND_IN=1` posts to a stand-in instead (`src/main/host/notificationCenterStandIn.ts`), which a journey reads and clicks in the main process, since an isolated run posts nothing to the real Notification Center; a packaged build never does.

## Reaching the other Mac

`HomeLink` dials with the grant, says hello with the cursor it holds, and keeps the cursor in memory only.
The grant keeps every address the other Mac offers, refreshed from each welcome, and a dial that reaches none listens for that Mac's announcement on the local network, checking its key at every address (`docs/devices.md`, "Finding the home again"), so a change of that Mac's address leaves the window out of reach only while no route answers.
On macOS it dials through macOS's own nc, as every device does (`docs/devices.md`, "Through macOS's own nc"); the app opened here is the responsible code for that nc, so on a local-network address macOS asks the person at this Mac about the local network once, as it would for a dial of the app's own.

- **Contact** is `reaching` until it has heard the other Mac since it started, `in-reach` once welcomed, `lost` when contact goes, and `closed` when the other Mac said it was quitting (`1001`).
  A dropped connection is dialed again at once, and only when that attempt fails does contact change; then it dials every 1, 2, 3 and then 5 seconds.
  The device pings every 10 seconds and drops a connection whose ping went unanswered.
  `heardAt` is the last moment it heard anything, recorded at each change of contact.
- **Requests** ride only a welcomed connection.
  A change asked while the other Mac is out of reach is refused at once, and a request in flight when the connection drops is refused and never asked again, whether or not the other Mac had done it.
  Only a read asked while the device is still reaching the other Mac - at its start, or in the one attempt right after a drop - waits for that attempt.
- **Catching up**: a welcome that replays sends the missed pushes in order and nothing else is needed.
  A push that skips a number was lost on the way: the link drops that connection and dials again at once from the push it held, so the other Mac replays the rest (`docs/connection.md`, "Catching up").
  `HomeLink` says each welcome to `onWelcoming` before its state turns in reach, with how many pushes it missed, and to `onReplayed` once the last push it sent again is handled; `ViewBackend` says `replaying` from the one to the other, and only when something was missed.
  A welcome that reloads - the other Mac restarted, or this one was away longer than its journal keeps - raises `caughtUp`, and the window reads everything again in place (`resync` in the shell store, and `resyncReads`, `src/renderer/src/plugins/reads/resync.ts`, which every read subscription follows).
  Nothing typed is lost to a reload: the window does not start over.
- **Read only**: a welcome whose `access` is `read` (`docs/contract.md`) means the two copies of Infinitary are too far apart; the window says which one is newer and makes no changes but one.
  A first mate on major 16 or later, one whose welcome lists `messages-while-reading`, or one that speaks a newer major than this view, still hears plain words (`messagesWhileReading`): the input sends them as one string without the hints about what is on screen, a turn with pictures or files stays with "Only words can go until Infinitary is updated." under it, and the pill says the first mate still hears the captain and buttons come back once the older side is updated.
  When the newer one is there, the window asks for this Mac to be updated, and this Mac's own update notice is how.
  A development run may stand in another contract version for the Mac where the first mate lives with `INFINITARY_CONTRACT_VERSION`, and its view floor with `INFINITARY_VIEW_FLOOR`, so a view on the same build reads as too far apart, and leave contract changes out of its welcome with `INFINITARY_CONTRACT_CHANGES_WITHOUT` (names separated by commas), so a view on the same build meets a first mate without them; a packaged app ignores all three.

### When the first mate moves

When the first mate moves to another computer, its welcome's home number goes up by one and every window hears `inf:home:moved` with the new home's addresses (`docs/devices.md`, "Moving the first mate").
The window keeps those addresses and the number beside its grant (`JoinedHome.keepHomeNumber`) and dials the new home with no new link; one that heard a higher number refuses a first mate with a lower one.
The old home's own window starts again as a window of the new home, and a window on the destination starts again as the home itself.
Dictation runs only in the window on the first mate's own computer, so a computer that becomes a window of another loses it; the Ready list says so before the click.

## Live, catching up or out of reach

The top line, at the top bar's left (`RemoteControlLine`), names the other computer after a dot and says how fresh what the window shows is (`freshnessOf`, `src/renderer/src/devices/viewWords.ts`).
The dot's words, on rest and focus, say what the short line leaves out: "Controlling MacBook Pro", or "MacBook Pro is out of reach".

- **Live**: "MacBook Pro" alone after an `ok` dot, once every change there is shown here.
- **Catching up**: "MacBook Pro · catching up" after a ring, while a replay's pushes arrive or a reload's reads are under way (`catchUpOf`).
  The window counts a reload read once `resync` has answered: the store's `rereadThrough` follows `caughtUp` only then.
  A reload is counted in the same word that says the Mac is in reach, so nothing reads live between out of reach and catching up.
- **Out of reach**: "MacBook Pro is out of reach · since 14:32", the time in mono, and "since Nov 11 14:32" when that was not today (`sinceWhen`).

The line carries `data-freshness` and, while catching up, `data-catch-up` (`replay` or `reload`).
Catching up changes nothing about what is refused: changes are on as soon as the other Mac is in reach, and words typed while it was out of reach stay in the input, never sent.

## Out of reach in the window

- **One pill** under the top bar says why changes are off: asleep or on another network, Infinitary closed there, or a newer or older Infinitary there; when contact returns and the catch-up is done it reads "MacBook Pro is back.
  This computer caught up." and fades (`ViewPill`).
- **Changes are off** (`changesOff`, `src/renderer/src/devices/viewWords.ts`) while the other Mac is not in reach or too far apart: card buttons are marked off, still Tab stops whose reason is their description and shows on rest, the pointer's or the keyboard's focus, unless the notice already shows it whole (`docs/keyboard.md`, "Facts shown on rest"), a close says why it did not happen, and sending from the input or a reply refuses at once with "Not sent.
  Your words stay here until MacBook Pro is back." under it.
  The words stay; nothing is queued, and nothing is sent later.
  The notice goes when changes are on again.

## Your own styles and themes

The person's own ambient styles and own color themes are one list, kept by the first mate's computer in its `ambient-own-styles` and `own-color-themes` rows (`src/shared/ownList.ts`; `docs/ambient-music.md`, "Your own styles"; `docs/themes.md`, "Your own themes").
It is INF-9312's approved plan, the captain's pick of one shared list.
Each computer keeps only which one it plays and wears, by id, in its own look.

- **Reading.**
  A view reads the list with `inf:settings:own-list:get` and keeps it in its look's lists (`ViewLook.keepList`), so the window still shows it while the other Mac is out of reach.
  It also keeps it as that first mate's own copy, `own-list.json` in that first mate's folder, written after the look, so a computer that keeps several first mates knows which picks came from which list.
  It follows each change by the `inf:shell:preferences` push, whose look carries the list; of the rest of that look it still takes only the panels switch.
- **Joining once.**
  On its first connect after the update, once caught up, a view sends its own list with `inf:settings:own-list:join` and marks `own-list-joined.json` (`ViewBackend.followOwnList`).
  Each kept first mate marks its own, in its `kept/<id>/` folder.
  Since every first mate shows with this computer's one look (above, "Switching"), one shown for the first time joins the list that look holds: the copy of the first mate shown before it, or this computer's own.
  The first mate's computer keeps every item it holds as it is and adds each joining one under its own name, or, when that name holds different content, under the name and the lowest number from 2 that gives a free id (`joinOwnList`); nothing is dropped.
  A join the view never heard answered is sent again at the next welcome, and one already kept under a numbered form of its name with the same content is found there rather than added again.
  The view takes the joined list, and a pick of a renamed one follows its new id, so it keeps playing and wearing what it did (`ViewLook.joinedList`).
  Until it has joined, the view never takes the list from a push, so a list kept only here is never overwritten before it joins.
- **Saving and removing.**
  Saving or changing one is the first mate's own setting, its `ambient-own-style` and `own-theme` lines; playing and wearing stay a window setting (`ambient-music`, `theme`).
  Remove in Settings sends `inf:settings:own-list:remove`, which the first mate's computer answers with the list without it; out of reach, the view refuses it and keeps the list.
  Every computer playing a removed style plays Infinitary and every computer wearing a removed theme wears its base: the first mate's computer resets its own look's pick, and a view resets its pick when a first mate whose copy held it is heard without it (`withoutGonePicks`).
  A switch to a first mate whose list lacks the pick keeps it, as does a save from that first mate's Settings: the window wears the theme's base and plays the default there, and wears and plays it again when a first mate that has it is shown.
  Settings says so under Yours, for themes and for styles.
- **Older views and homes.**
  A view whose hello does not list `shared-own-list` keeps its own list in its own look, as before (`src/shared/contract-changes/shared-own-list.md`); an `inf:settings:appearance:set` carrying lists changes nothing on the first mate's computer.
  A view of a home whose welcome does not list it keeps its own list too, and Remove takes one off this Mac only.
  The window opened beside an older first mate a command started answers Remove itself, and the appearance save that follows carries the shorter list to that first mate's look (`BesideWindow.dispatch`).
  The phone keeps no own styles or themes and is unchanged.

## Out of reach: another address

While the first mate is out of reach (`lost` or `closed`), Settings -> Devices offers "Reach MacBook Pro at another address" under the Controlling row, a small secondary button (`ReachAnotherAddress`, `src/renderer/src/settings/ReachAnotherAddress.tsx`; design skill `components/devices/RemoteControl`).
It opens a field for a host, or a host and port, with `CONNECTION_PORT` when no port is typed, and Try it; Enter tries it and Escape closes the field, giving focus back to the button.
A window reached through the home's SSH has only that route and is not offered it (`reachesAnother`).
A window whose **Can control your first mate** is off is not offered it either, because the home refuses its hello at every address.
Try it (`inf:devices:reach-at`, this window's own) dials the address once, pinned to the home's key (`reachShown`, `reachAnother`, `src/core/devices/reachAnother.ts`):

- **Reached**: "MacBook Pro answered at 10.0.0.5:47623 with its own key.
  This computer reaches it there now."
  The address becomes the grant's `at`, ahead of every address kept before, in this computer's window grant and in the grant its work keeps for the same home, and the window dials there at once: a dial still trying the old addresses, the local network or Tailscale is cut short (`HomeLink.reachAt`, the dial's `signal`).
  A work already running reads it on its next try (`withWindowKept`, `src/core/helper/run.ts`).
  A grant file that cannot be written is said in the app's log, and the others and the live link still take the address (`eachKept`).
- **Another key**: "Another computer answered at 10.0.0.5:47623, not MacBook Pro.
  Nothing was kept."
- **No answer**: "Nothing answered at 10.0.0.5:47623.
  Nothing was kept."
- **Not an address**: "That is not an address.
  Type a host, such as 192.168.1.20, or host:port."

Once the connection dialed there is welcomed, the window gives the first mate that address, which offers it to its other devices after its own (`docs/devices.md`, "An address a window gave").

## Settings on a view

Settings shows every section of the first mate's computer but Observe, each read and changed there, beside Appearance, this Mac's own look ("Set on this computer only.
MacBook Pro keeps its own."), Keyboard, this Mac's own keys, and Panels, this Mac's own layout; Automation is the other Mac's own automations, read and changed there, where they run (`docs/automation.md`, "On a computer that controls another"), and Devices starts with `ControllingTab` (`src/renderer/src/settings/ControllingTab.tsx`): which Mac this one controls, when it joined and at what address, and Leave.
Under `ControllingTab`, the home's switch and every connected desktop computer's row expose the same built-in Tailscale switch, sign-in link, and Sign out button.
This controlling computer's own row there draws its built-in Tailscale ("Tailscale on this computer", `LocalTailscaleRow`), backed by the host-local `inf:devices:local-tailscale:*` channels, which also answer remote `ViewWindows` asks so another controlling app can toggle it; its switch belongs to this computer, not to the link, so it never stands under Controlling, and it waits with the rest of the list while the first mate's computer is too old to answer it.
While that computer cannot answer the list at all, such as while it is out of reach, this computer's row stands alone with that Tailscale (`ThisComputerAlone`), since built-in Tailscale is how this computer reaches it from another network.
A change to Appearance or Panels that this Mac cannot write is refused, so Settings says why beside the choice and shows the saved look again (`ViewLook.setAppearance`, `setLayout`); the window opened beside a first mate keeps a failed copy quietly instead, since that first mate keeps the look (`followAppearance`, `followLayout`).
Under it is that computer's own Devices, read and changed there through the same pairing owners: its computers and phones with their sign-ins, links and commands made there, a computer added by its address, Update and Remove (`docs/devices.md`).
A link or command made here is the first mate's computer's, so the computer it adds joins that one.
The Notifications switch there governs this Mac's notifications too ("Notifications", above).
Its words name the computer the first mate lives on where they would say this computer (`firstMatePlace`, `useFirstMatePlace`), and a sentence that computer says of itself as this computer is shown with its name (`hereAs`, through `useHereAs`).
An account row under a computer that runs work names that computer instead, since the account is on it (`AccountRow`'s `place`, from `ComputerAccountGroups`).
General leaves out that computer's Start at login, Dock, dictation and panels switch, which are set at its own window (`GeneralTab`); the panels it switches show here all the same.
A project's folder is typed as its path on that computer, since a folder picker here shows only this computer's folders: Choose folder on the projects folder's line under Add project, and Folder on Mac mini in Add project (`FOLDER_THERE_WORDS`, `src/renderer/src/settings/addProjectWords.ts`); that computer checks the path and says why one cannot be used.
Their keyboard commands work there (`src/renderer/src/app/commandRefusals.ts`).
The Name of a project of several repositories and a project's Tags box change the project there too; a first mate's computer without that change (`paired-project-edits.md`) is not sent them, and the press says to update Infinitary there.
Secrets is that computer's Secrets, at the same bar as there: its list, Add secret, Replace, Forget, End access, waiting requests and Use history, with Forget's and Delete history's questions asked in this window only (`docs/secrets.md`, "From a window on another computer").
Backup and restore, Start over and a phone's Approves secret uses are off here, each with a line naming that computer, except Approves secret uses while that computer cannot confirm the person and this one can confirm with its own system confirmation (`docs/secrets.md`, "Setting up from a computer that controls it"), and so is Unlock unless that computer's store is GNOME Keyring, which this window unlocks or sets up with the keyring password typed here; Export history saves on this Mac.
Copy value stays off unless this window is an enrolled Mac with Touch ID and its home supports signed copy.
Remove on a saved decision and Stop approvals work in an enrolled Mac window after its own Touch ID or password (docs/secrets.md, "Signed removals").
A first mate's computer without that change shows the Secrets tab with one line saying to update Infinitary there (`secretsNeedUpdateThere`).
A first mate's card for an act Settings shows only on that computer (moving the first mate, keeping a copy, keeping one of two first mates) sends nothing from here: the card stays up and says to choose it on that computer (`fromHomeWords`).
The first mate refuses the click from a paired window too, an older one included, with the same instruction, so its card stays up (`cardActions.ts`).
A card for a page or a row of Secrets opens it in this window; a window or a first mate's computer without `secrets-from-a-view` keeps it to that computer as before.

## Asking to keep a secret on a view

An ask to keep a secret is answered at any window: this Mac draws the card's masked fields as the first mate's computer does and sends Save secret with the typed values in its own request over the connection, `inf:secrets:keep`, which that computer keeps straight in its Secrets (`docs/secrets.md`, "Asking to keep a secret").
A window on a version that does not list the change gets the card without Save secret and says where to answer it.

## Card buttons that open Settings

A card's button whose click opens a Settings section is sent, and opens that section here, Devices included, with what to do on arrival, such as making a link.
Only a first mate too old to answer it keeps the button from being sent (`doneThereWords`): it says so on the button's rest, the pointer's or the keyboard's focus, and, once clicked, as its inline line, and the card stays on both Macs.
The card's other buttons, such as Move to Grok beside Sign in, are sent as before, and while changes are off every button is marked off.

## Unsent picks on a view

A card's unsent picks, the words in its field and its queued notes are kept at the first mate's computer and follow the captain between every window that shows the card, this one and the window there included (`docs/card-authoring.md`, "Unsent picks follow you").
A pick made while that Mac is out of reach waits here and goes once it is back, unless another window changed the same question meanwhile.
Every welcome after the first, replayed or not and however short the drop, counts in `thisMac`'s `linkBack`, and the window reads every draft again on each, since a draft's live frames are never replayed (`ViewBackend`, `src/main/view/viewBackend.ts`).
A first mate too old to list the `card-drafts` change keeps none, and each window keeps its own as before.

## A task's browser on a view

A task's browser shows its page in any window, wherever the first mate lives: the window asks the other Mac to watch the task, and the other Mac sends its pictures over the connection to this Mac alone (`docs/task-browser.md`, "The view"; `docs/connection.md`, "Live pushes").
`ViewBackend` watches once for every window here that shows the task, hands each picture to those windows, and asks for the room the last maximized window gave the page.
A window that closes or loads another document stops watching, and the other Mac stops sending once the last one has.
A drop ends every watch there, so each welcome watches again, with that room.

- **Taking it over.**
  A crewmate's request card's open-browser action - Open browser and sign in, Sign in myself, Open browser and pay - is sent from a view as from the first mate's own window: the other Mac answers the card on both Macs and hands the browser to the captain, and this Mac opens the view.
  Take control, Return control, Stop and Open again in the view are sent the same way, and the captain's clicks, typing and paste go to the page there (`inf:browser:input`).
  Its words name the computer where the first mate lives (`firstMatePlace`): "Your aurora.example sign-in stays on MacBook Pro.
  Later tasks:", "signed in on aurora.example · kept on MacBook Pro".
- **While changes are off.**
  Take control, Return control, Stop browser, Open again, Back, Forward, Reload, another page's tab and a card's project-page button are marked off with the reason, as every other card button there is, and the browser.control key refuses with it.
  The page takes no clicks or keys, and the line under it gives the same reason unless the pill already shows it whole.
- **A signed-in site.**
  Use my sign-in needs no one at the page, so a view sends it as any other choice: the other Mac opens the browser's page signed in from its own kept profile and hands it back to its crewmate, the card is answered on both Macs, and this Mac opens the view.
  When the sign-in cannot be used, the browser stays paused there and the feed says why, as on that Mac (`docs/task-browser.md`, "Signed-in sites").
- **A first mate too old to send pictures.**
  A first mate older than major 16 whose welcome does not list `browser-from-any-view` answers no watch, so this Mac marks itself `browserNeedsUpdateThere` and asks nothing of a task's browser.
  The take-over buttons send nothing and the card says so (`browserNotHereWords`, through `doneThereWords`), on the button's rest, the pointer's or the keyboard's focus, and, once clicked, as its inline line: "Update Infinitary on MacBook Pro to show this task's browser here."
  The card's door and the record's Open still open the task's browser view, which shows the stopped panel's shape in place of a page (`browserShownThereWords`), with that line over "Until then, only a window on MacBook Pro can show it.", and no Open again.

## Leave, and Remove at the other Mac

**Leave** asks once in place, with Stay focused: "Leave MacBook Pro?
This computer stops controlling it.", and for a Mac that runs its work "Leave MacBook Pro?
This computer stops controlling it and running its work." over "Its unmerged work goes to MacBook Pro first." while it is in reach.
When the other Mac is in reach the device sends the connection's `leave` frame, so that Mac takes it off its list - once its work is there, for a Mac that runs it - and its feed says "MacBook Air left."
(`docs/devices.md`, "Leave"); while it is out of reach it keeps listing this Mac until it is removed there, and the question says so.
Either way this Mac deletes its grant and its key, notes which Mac and which device on its list it left, and returns to its own first launch, which says "This computer left MacBook Pro."
A computer that keeps other first mates, or its own, shows the next one instead (above, "Several first mates").
The work there keeps its own grant until the other Mac's removal reaches it, and this window never opens that Mac again with it (`docs/helper.md`, "A Mac that also controls").

**Removed at the other Mac**: the home's `unpaired` frame and the close after it (`removal-notice`, `docs/connection.md` "Closing"), a connection closed as `unpaired` (`4401`), or two `401` answers in a row to the device's upgrade, means that Mac took this one off its list.
This Mac does the same as for Leave without telling it, and its first launch says "MacBook Pro removed this computer.
Paste a new link to come back."

Returning to its own first launch starts this Mac's core in place when this process never ran it - the app started as a view.
A core already stopped in this process (the app joined in this run) is never started twice: the app starts again in a new process instead, and an isolated run (e2e) quits so its driver starts it.
The first-launch gate stays derived (`docs/first-launch.md`); the line only says what happened.

## Tests

- `src/core/viewWindows.test.ts` and `src/shared/windowAnswer.test.ts`: an ask answered only by the window asked, a window not connected or silent, and a window answering its own ask; `src/core/core.settingsParity.test.ts`: a window's own setting changed at the named Mac's window and not at the first mate's computer, and the key reminder asked of this computer's window.
- `src/main/shell.test.ts`, "names that Mac where its own refusals and feed lines say this computer", and `src/main/shell.localWindow.test.ts`, "shows its first mate's own refusals and feed lines as its core wrote them": a view names the first mate's computer in each refusal shape, a refused request, a line it marked, a task's record and its own cards, in every answer and push they ride, and leaves the captain's and a crewmate's words; the first mate's own window shows each as written.
- `src/main/view/namedHere.test.ts`: what naming changes - a line's fact and its places, a record's own lines with the pull request they link, its timeline readings and problem, a host card's title, body and change bar, and the brief and a crewmate's words left as written.
  `src/core/tasks/taskFeed.test.ts`, "the first mate's own words on the feed", and `src/core/tasks/recordActivity.test.ts`, "marks the lines in the first mate's computer's own words": which lines the core marks.
  `src/core/dispatcher.placement.test.ts`, `src/core/placed/placedReach.test.ts` and `src/core/placed/placedRunsOn.test.ts`: the lines that save here as a place.
- `src/main/view/viewLook.test.ts`: this Mac's own look refuses an appearance or layout save it cannot write and keeps the saved look, while the beside window's copy of its first mate's look stays quiet; and a bounded check that, over every state two kept first mates' lists, this computer's copies of them, the shown one and its pick can reach, with every step from each, what it wears and plays changes only on the person's pick or when a first mate whose copy held it is heard without it.
- `src/core/connection/localDoor.test.ts`, "the local door": the door the window dials (`docs/connection.md`, "Tests").
  Every journey drives the window through it.
- `src/core/devices/homeLink.test.ts`: the device's side against the real connection and pairing - welcome with the other Mac's name, a read held while reaching, a change refused while out of reach and never sent, an exact catch-up after a drop, a request in flight refused and not asked again, Remove seen live and while away, Leave heard and unheard.
- `src/main/shell.test.ts`: the switch - joining stops this Mac's core and asks the other Mac, a view's own look, what is refused without being sent, pushes filtered, starting as a view with no core, Leave in place or by relaunch, Remove there, each join refusal, a second join refused while the first claims its link, and this Mac's own update notice and release page while the other Mac is newer, never asked of it.
  Its notifications: the other Mac's new card and finished report post here as that Mac's notifier makes them, never with this window in front or for what was there at joining, follow that Mac's switch, post after a replay and seed after a reload.
  What it asks of that Mac, its sign-in's steps shown, a page it sends opened here once and a replayed one not.
- `src/core/core.connection.test.ts`, "the connection serves the core to paired devices": every read a view may ask, the first mate's devices listed, linked and removed from a view, a card picture by its name from the real core, a demo recording's pieces with its size, a project font by its name, and Leave named in the feed.
- `src/renderer/src/devices/viewWords.test.tsx`: the words, the top line, the join aside's steps and Leave's question, the card buttons it sends, its browser's words and where its Settings say it lives.
- `src/renderer/src/attachments/intake.test.ts`: on a view, a dropped or chosen picture or text file is applied, a >25 MB file up to 1 GB becomes a reference chip when the computer runs work and its home supports it, and unsupported files are refused by one notice, never a path.
- `src/shared/cards.test.ts` and `src/core/orchestrator/cardActions.merge.test.ts`: which buttons open Settings, and that the core's answer to each click agrees.
- `src/renderer/src/app/cardActions.test.ts`, "card action receipts": on a view, a button that opens Devices is sent and opens Devices here, and sends nothing on a first mate too old to answer it, while its other buttons, those that open other Settings sections included, are sent; a request card's take-over is sent and opens the browser view, and on a view of an older first mate sends nothing and says so, while its saved sign-in is sent.
- `src/main/shell.test.ts`, "shows a task's browser from the other Mac": two windows watch one task through one watch there, only a watching window sizes the page, a drop watches again with its room, and the last window's end stops the pictures; an older first mate is told apart and asked nothing.
- `tests/e2e/view.spec.ts`, "a Mac that controls another takes over a task's browser there": the second app opens a crewmate's page from its card, takes control, and types a town into the page on the first app, whose button, pressed from the second app, answers with it.
- `tests/e2e/panels-every-window.spec.ts`: the window opened beside a command and a window on another computer each draw a panel from the first mate's built files, run its action there and show its data, and draw it anew once it is built again; the second window's own folder holds no panel.
  `src/main/frames/panelMounts.test.ts` holds the mount: the files asked by source, panel and version, a draft asked only as one, the typed reason for each refusal, the bounds held again, and a panel built for another version drawn from the first mate's library at that version's own host, refused when the library cannot be had whole.
  `tests/browser/panel-refused-words.test.tsx` and `tests/browser/panel-mount-failed-retry.test.tsx` hold what the panel's place says for a refusal and for any other failure.
  `src/core/core.connection.test.ts` holds the first mate's side with a real panel: a view is answered the same files as its own window, nothing for another version, and its word on where a panel was drawn is not kept; `src/main/shell.test.ts` the view's side, the files asked there, its panels switch followed, no panel being built heard, and an older first mate's panels left off.
- `tests/e2e/update-channels.spec.ts`, "a Mac controlling a newer Firstmate on another Mac is offered its own update": the other Mac's newer contract named in the top bar, this Mac's own offer there, its release page opened here, and the other Mac offered nothing.
- `src/main/shell.test.ts`, "a Mac that controls another and runs its work": joining with a link for a Mac keeps the grant for its work and sets it up in the background, a refused background named on the window and told to the home and set up again on the home's Fix it, an older home told nothing while the window still names it, a lost grant written again at the first connection after a launch, nothing set up again for a Mac its home removed while its app was closed, a Mac a command added opens as a view with its work's grant and never again as the device it left, and a grant that only runs work stays the work's; `src/core/helper/fromWindow.test.ts` and `src/core/helper/workSetup.test.ts` the work folder's side, each reason on real folders.
- `tests/e2e/devices-work-setup.spec.ts`: a Mac joins by a link while a stand-in service manager refuses its first start; the window's notice and the home's Devices row name the reason, with Fix it on the row, and Try again on the window, pressed from the keyboard, brings its work into reach.
- `tests/e2e/view-home-moved.spec.ts`: the other Mac starts again at another address, which no address the window keeps names; the window refuses another computer announcing Infinitary with a key of its own, comes back by the other Mac's announcement, keeps its new address, and that Mac pairs nothing new.
- `tests/e2e/view.spec.ts`, "a Mac joined at its first launch also runs that Mac's work": the home standing in another Mac for each app, a link pasted at first launch joins a Mac that controls and, its work started, is in reach to run work; a Mac a command added opens Infinitary there and controls with no first launch and no new link, and its Leave says it stops its work too.
- `src/core/devices/firstMates.test.ts`: the list saved whole, `home.json` kept for an older version and none on a computer with its own first mate, an older version's join and leave followed, and the fallback after losing the shown one; its bounded check runs every sequence of up to four steps, each cut short at every write or delete, and holds that a cut-short save leaves the list as before or after, that leaving one never changes another's grant, that work runs for at most one, and that the shown one is always kept.
- `src/main/shell.firstMates.test.ts`, "several first mates on one computer": a join beside a used first mate keeps its core and joins as one that only controls, switching to and from it, its own card's notification showing it, a link kept to the first mate not shown that hears the window is not in front and whether someone is here and is shown with no new dial, that only the shown one hears the window is in front (a bounded check over every order of up to four front changes and switches, from a computer hosting its own first mate and from one with none), one look kept across a switch on a computer with none of its own, whose top entry kept in the background carries on as its work's entry when removed there, a click on a card posted before a switch showing its first mate, its reach read from its link, Update app pressed on its row there catching it up, its switch of this computer's built-in Tailscale answered there while every other window ask is not, its cards posted here under its own switch with its name and a click showing it, its removal forgetting it alone, the window opening on the last one shown, Leave of one keeping the other, an older first mate's refusal of `controls` joining as before with no work set up, its own first mate's pushes kept out of the window while another is shown, its own list, Remove and look kept with its own first mate then, and whether a join keeps the others; `src/main/shell.besideFirstMates.test.ts` the same beside a command's first mate - a link to the other kept first mate that answers, a switch to it and back while the command's first mate keeps running and its pushes stay out, the window opening on the last one shown, Leave of one not shown, a refused switch saying why, and that only the shown first mate, the command's included, hears the window is in front (a bounded check over every order of up to four front changes and switches); `src/renderer/src/settings/FirstMatesSection.test.tsx` Leave on every other computer's row and a refused switch's words on its row; `src/core/devices/pairing.test.ts` the home's side of `controls`; `src/renderer/src/app/firstMateWords.test.ts` the message box's words put back for the first mate they were typed for.
- `src/main/shell.signIn.test.ts`: a computer with no first mate of its own joins another by its address over a real SSH server, signing in with the shell's own store, which keeps the yes in `sign-in/`; the join keeps the first mate it controlled beside it, never starts its own first mate again, and the next ask goes straight to a link.
- `tests/e2e/several-first-mates.spec.ts`: two apps in two homes - one whose own first mate was used joins the other's beside it, the other lists it as a computer that only controls, it switches to its own first mate and back by ⌘I and the arrows, a card from the first mate not shown posts a notification named for it whose click shows it with the card, Leave of the shown one shows its own again and takes it off the other's list, and a removal there while it is not shown forgets it alone; then a window opened beside the first mate its window started, under a stand-in service manager, reads the other first mate as answering, switches to it and back by ⌘I, and leaves it from its row while it is not shown.
- `src/core/devices/remoteLoginLink.test.ts`, "asking a computer for a link by its address", and `src/core/devices/phoneDoor.test.ts`, "the computer link command": the key line then a link, a port kept with its key line, not open, this app's own link, the password once, and the command under each login shell with each reason it makes no link.
- `tests/e2e/join-by-address.spec.ts`: a fresh app, by keys only, joins another app on the same computer by its address over a local SSH server, answers the key line, controls it and is listed as a Mac.
  A second journey does the same from a first launch whose window started its first mate in a command: the command's first mate asks for the link, the window joins with it, and the command stops and is not started again.
- `tests/e2e/view.spec.ts`: two apps on one Mac - a fresh app joins at its first launch, shows the other's cards with their pictures, its feed and its tasks, an answer in either shows in the other, a button that opens Devices opens that Mac's Devices here and makes its link, out of reach says since when and refuses changes and never sends them, a restart there reads out of reach, catching up by reading everything again and live in that order, it restarts as a view with its record untouched, and Leave returns it to its own first launch.
  A second journey drops a picture, a text file and a PDF on a view: the picture and the text reach the other Mac's first mate and are kept there, and the PDF, dropped or chosen, on the input or a reply, is refused with no path of this Mac sent.
