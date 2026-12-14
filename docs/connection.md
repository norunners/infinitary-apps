# The connection

How a paired device, and the window on the home itself, reach the home's core: the same requests and pushes, over one WebSocket on TLS.
The home is the Mac that holds the record (`docs/architecture.md` §9).
The connection is the core's adapter for its clients: it sits on the two seams, `core.dispatch` in and `core.events` out (§17), and names no channel (`src/core/connection/connection.ts`).
Its options, pairing seam and returned handle are defined in `src/core/connection/connectionTypes.ts` and exported by `connection.ts`.
The internal state of each client and listening run is defined in `src/core/connection/connectionState.ts`.
The window on the home is one of them, through the local door below (`docs/view.md`, "The window on the first mate's own computer").
The envelope around the contract's own requests and pushes is `src/shared/connection.ts`, which every client parses; both are published as JSON Schema in `docs/contract.json` with the version rule (`docs/contract.md`).
How a device pairs, and the keys both sides prove themselves with, is `docs/devices.md`.

When the administrator sets `disableRemoteAccess`, only the local door listens.
The connection closes existing device sockets, unbinds every device address, and refuses forwarded sockets, including Tailscale, without touching the local door.
With `allowRemoteAccess` it admits only the kinds the list allows ("Who gets in"; `docs/managed-policy.md`, "Remote access by kind"), and while no network kind is allowed it listens on loopback alone and refuses forwarded sockets.

## When and where it listens

- **For devices, only while something is paired, a link is open, or a reset's computer out of reach has yet to hear it was removed.**
  `startConnection` follows the pairing seam (`PairedDevices`, below) and listens for devices while `any()` holds.
  When the last pairing goes and no link is open it stops listening for them at once and closes every device.
  The desktop app composes it with the real pairing (`core.services.devices`), answered through a reset's record (`docs/reset.md`, "Computers out of reach"), so with nothing paired, no link and no record waiting the shipped app listens for devices on no address.
- **On the local door, always.**
  Given `localDoor`, a folder, it also listens on a loopback port the system chooses, from start to quit, whatever is paired ("The local door" below).
  A change to where devices are listened for restarts only the devices' listeners and closes only devices; the door and its clients stay.
- **TLS 1.3 only, on every address.**
  Each listener serves the home's own key (`docs/devices.md`, "Keys") and asks the device for its own; it accepts no older protocol, resumes no session, and has no plain listener, loopback included.
  Its key exchange is the hybrid X25519MLKEM768 (X25519 plus ML-KEM-768), with X25519 for a peer that lacks it: the app sets that as the default for every TLS connection it makes or accepts when it starts (`src/main/hybridKeyExchange.ts`), and no listener or dial names a curve of its own.
  A seam with `identityFor(address)` picks the key per connection instead, before the handshake, by the address it comes from, since a device that dials an address names no key: the app's does so to show a reset's old key to a computer that reset could not reach (`docs/reset.md`, "Computers out of reach").
  It hears each handshake that finished (`noticed`) and each that ended before it did (`abandoned`), as a device's does when it was shown a key it does not expect, and listens anew when `identityTag()` names another key.
  A handshake, the request headers and a whole request each have 10 seconds, behind that per-address choice too.
  Node holds a connection to those limits by checking the server's connections on an interval, which wakes the process whether or not one is open; only a connection still waiting on its request can pass them, so the server checks once a second only while one is open and at Node's longest interval otherwise (`checkWhileWaiting`, `src/core/connection/requestChecks.ts`).
  A connection is done waiting once it is upgraded or closed, so devices connected and at rest wake nothing.
- **Loopback plus every address a link may carry.**
  It always listens on `127.0.0.1`.
  `listenOn` (`src/core/connection/addresses.ts`) adds each offered address, and `listenAddresses` admits one only when it is an address (never a name to resolve), private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, the shared `100.64.0.0/10` a private network service such as Tailscale hands out, IPv6 `fc00::/7`), and on one of this Mac's own interfaces right now.
  A wildcard, a public address and a link-local one are refused.
  What a pairing link advertises is pairing's own value (`docs/devices.md`, "Where devices find this Mac"), read each time listening is reconciled; when the set changes, the connection stops and listens anew, so connected devices come back and reload.
  Pairing follows this Mac's network and tells its listeners when an address moves, so the connection listens where this Mac is now rather than where it was.
- **It says where it listens.**
  `listening()` answers each address it listens at as `host:port`, and `onListening` hears that answer each time it changes - a new listening run at another address, the first link or pairing, the last one gone; a new run at the same addresses says nothing.
  Settings -> Devices reads it, through `WorkDevices`, to say a computer still looks for this Mac at its old address (`docs/devices.md`, "Finding the home again").
- **One port and two paths:** pairing's port on each address, `CONNECTION_PORT` (47623) unless a development run stands in its own (`docs/devices.md`, "Where devices find this Mac").
  WebSocket upgrades go to `CONNECTION_PATH` (`/connection`); a request there that is not an upgrade is answered 426.
  A device uses its link once at `PAIR_PATH` (`/pair`, `docs/devices.md`, "Joining").
  Any other path is 404.
- A refused address or a failed bind is one log line; the connection stays off and tries again on the next change to what is paired.

## Who gets in

Every refusal happens on the upgrade, before the device can send a frame:

| The request | Answer |
| --- | --- |
| Carries an `Origin` header (every browser sends one, so no web page reaches the home) | 403 |
| Asks for another path | 404 |
| Is not admitted by the pairing seam, or its device's pairing went while it was asked | 401 |

The pairing seam admits a device only while the organization's policy allows some role its kind has, by the device and the way its socket came: from this computer itself (loopback or its own address), a Tailscale forward or the network (`remoteMayConnect`, `docs/managed-policy.md`, "Remote access by kind").
Its hello is then held to its role: a role whose kind the policy leaves out is closed at its welcome, and a policy change closes every connection whose kind it no longer allows.

The pairing seam is `any()`, `subscribe(listener)`, `identity()` (the home's TLS key and certificate), `admit(request)` (the paired device the upgrade request's TLS socket proves to be, or null), `holds(deviceId)` and `claim(body, request)` (a device using its link at `/pair`).
Pairing decides how a device proves itself; the connection never reads a secret from an address.
A change to what is paired reaches the connection before the change returns: every connected device whose `holds` no longer answers true is closed in that same call (`unpaired`), or, when its hello lists `removal-notice`, told so in that call and closed once it closes itself or the grace passes ("Closing"), and a frame from a device no longer held is dropped and the device closed.

Beside `/connection` and `/pair`, the listener answers two plain requests from a computer that runs work, admitted by the same seam: `/firstmate`, this app (`docs/devices.md`, "Getting Infinitary by its own key"), and `/infinitary-source`, the committed tree of the commit a home run from source runs (`FETCH_SOURCE_PATH`, `docs/devices.md`, "Matching the home's build").

A device has a `kind`, set at the home (`docs/devices.md`, "The shape"), and each of its connections is a `view` or its `work`, as its hello says within what its kind may be: a `view` is Infinitary open on another Mac showing this one, and is sent every push, with pictures of the task browsers it watches as unnumbered `live` frames ("Live pushes" below); a `work` connection is a computer's work (`docs/helper.md`), sent no push, which asks only the work requests and is asked the home's orders (below).
A `mac` may hold one of each at once; a `view` device is only ever a view, and a `work` device only ever its work.

## The local door

How a client on the home itself, as the same account, reaches the connection with no pairing: the window there, and any second local client, such as a command (`src/core/connection/localDoor.ts`).
It follows the phone door's pattern (`docs/devices.md`, "A phone that joins by its address").

- **Its files.**
  When the connection starts it empties the door's folder (`<userData>/local-door`, `paths.localDoorDir`), makes it again only its owner can open (0700), and writes three files only their owner can read (0600): `address` (`127.0.0.1:port`), `pin` (the pin of the door's own TLS key) and `key` (256 random bits, hex), the key last.
  Each start is a new port and a new key; quit removes the folder, so a key from an earlier run opens nothing.
  A run started by a command also writes `run` (0600) before the key: its process and start, as its run record names them (`localDoorRun`).
  Only that run's door admits the key beside it, so a client that read both knows which run admitted it; `readLocalDoor` keeps the run only where a reading before the key and one after it agree, and `localDoorRunOf` names the run a socket `dialLocalDoor` returned reached.
  The window beside a command tells a restarted run from the one it replaced by it (`docs/view.md`, "Joining").
  `localDoor()` answers the address while the door is open.
- **Reading the key is the permission.**
  Only the account the home runs as can read it, and that account could already read the home's record.
  Another account on the same computer reaches the loopback port but not the key.
  Every program of that account can read it, a crewmate's shell included, so the captain's command also refuses a request from the crew's programs (`docs/axi-commands.md`, "Never the crew's"); the connection's path admits by the key alone.
- **Its listener.**
  The same TLS 1.3, with a key of the door's own, made in memory each run and never written, so pairing still writes nothing, not even the home's key, until the first link (`docs/devices.md`).
  The client pins it as every dial is, and shows no key of its own.
  An upgrade on `CONNECTION_PATH` carrying the key in `x-infinitary-local-key` (`LOCAL_DOOR_KEY_HEADER`) is admitted; a wrong or missing key is 401, an `Origin` 403 and another path 404, before any frame.
  It answers no pairing and no download of the app: every plain request is 426 on `CONNECTION_PATH` and 404 elsewhere, except a POST on `COMMAND_PATH` (`/command`) carrying the same key, which goes to the captain's own command, `infinitary-axi`, while the app wires one (`docs/axi-commands.md`, "Infinitary from your terminal"); a wrong key there is 401 and an `Origin` 403.
- **What a local client is.**
  Every local client shares one id, `local` (`LOCAL_CLIENT`), and any number may be connected at once with the same key.
  It is no device: it is on no list, is never heard coming or going (`onViewDevice`), never says its system or version, is never told a version is waiting, and has nothing to `leave`.
  It is this computer's own build, so it changes things whatever contract either side says (`access: "full"`).
  It is a view, sent every push, and asks as the captain himself (`{ kind: "captain" }`, no `view`), the actor the window always had: every core request, what stays on the home (`reach: "home"`, a Secrets use's rehearsal included) too, but a computer's work, which is refused as asked only by a computer that runs work.
  Pages it would open open on the home (`docs/view.md`, "Pages it would open").

## Copying a secret to a paired Mac

`paired-secret-copy` sends a one-time challenge and returns the value only in the result to the requesting paired desktop main process after it signs and the home journals the copy.
It is not a push, a renderer IPC channel, a local-door request, a phone request or a command surface.
The requesting Mac writes the item to its own concealed clipboard and keeps only its clear time and secret reference in the window state (`docs/secrets.md`, "Copying a value").

## The handshake and the numbering

A device's first frame is `hello`, carrying the contract version it speaks (`PROTOCOL_VERSION`), the version of Infinitary it runs (`appVersion`: a computer's work from `WORK_UPDATE_SINCE` on, the app open on another computer and the phone since `copy-versions`; `docs/devices.md`, "Each copy's version"), when it was connected before its cursor, for a `mac` what this connection is (`as`: `view` from its window, `work` from its work mode), for a view the oldest home major it can still change things on (`viewFloor`, its build's `VIEW_FLOOR`; `docs/contract.md`, "The version rule"), what the device is (`system` and `chip`, from protocol 2.15; `docs/devices.md`, "The shape"), which the home keeps beside its kind (`PairedDevices.noteSystem`), the spellings of channel names it reads (`spellings`, from protocol 8.2; below, "Two spellings"), the name of each contract change it has (`changes`, and in `laterChanges` each name added after the 256 every older build reads; `docs/contract.md`, "Changes by name" and "Two lists of names"), for a computer that runs work that went back from a copy an update brought, `failedUpdate` (`docs/helper.md`, "A copy that does not start"), and for a Linux computer that runs work from its system package with no copy of its own, `systemPackage` (`docs/devices.md`, "Updating").
A system or chip this version has no word for is a later major's, so its hello is closed as `protocol`; a device on a system the record has no word for leaves the field out.
Absent, a connection is what its kind is, and a `mac`'s is its work; a hello whose `as` its kind may not be is closed as `protocol`.
The home answers `welcome` with its own contract version, its journal's `epoch` and newest `seq`, what the version rule lets the device ask (`access`, below), its own `name` when it can read it (`computerName`, `src/core/devices/computerName.ts`; a view says the Mac it controls by it), the spellings of channel names it reads (`spellings`), the name of each contract change it has (`changes` and `laterChanges`, read as one list), and how the device catches up:

- `replay`: the pushes the device missed follow the welcome, in order, before anything else (below, "Catching up").
- `reload`: the device reads its state again through ordinary requests.
  A first connection is always a reload.

A `work` connection's welcome also carries `takesWork`: whether its version may take new work from this home, which needs the home's own major and `PLACED_WORK_SINCE` or later (`takesWork`, `src/shared/contractFeatures.ts`; `docs/helper.md`, "Versions").
It carries `onHomeMac` too, from protocol 9.1: whether that computer joined from this Mac itself, as the home's list found it (`onThisMac`, `docs/devices.md`, "Where a computer joins from"), which the computer keeps on its grant and its work's priority follows (`docs/helper.md`, "In the background"); absent while the list does not say.
Whatever it says, the home hears what a `work` device said of its versions and its changes (`onWorkVersion`), and may ask it the update order, and from protocol 8.15 the download order and how far that download got (`docs/devices.md`, "Updating over the connection" and "Downloading over the connection").
A `view` connection's welcome carries `startedByCommand: true` only when that view is older than major 16 and its hello does not list `every-view-asks`, so a view from before one rule for every view still asks what every view now may; a major that breaks views removes the field.
A computer's join dials once only to hear the home's name and `onHomeMac`, and its hello says so with `nameOnly`: the home welcomes it as any device, and tells nothing of it - never that computer in reach, its version, or a connection to ask (`docs/devices.md`, "Held on the local network").

A device allows 10 seconds for the pinned TLS dial (`HOME_DIAL_TIMEOUT_MS`), then another 10 seconds for the WebSocket upgrade and welcome (`HOME_WELCOME_TIMEOUT_MS`).
These waits are sequential, not a single 10-second first-connection limit.
A pairing's request and a fetch of Infinitary on the pinned socket end once that socket has been quiet for the dial's limit, or for an update's own quiet stretch of a minute, each with its own words (`src/core/devices/dial.ts`): Node arms a request's own limit only on a socket it makes itself, so the request arms it on the pinned socket.
A journey waiting for first contact allows both phases, rather than failing a still-pending attempt after the default 5-second poll.

After a reload the device's cursor is the welcome's `epoch` and `seq`.
After a replay it stays at the push the device held and moves with each replayed push, so a connection that drops mid-replay replays the rest.

`access` is `full` when the hello's major is the home's own.
A `view` connection is also `full` from the home's view floor (`VIEW_FLOOR`) up to the home's major, and on an older home when the `viewFloor` its hello said reaches that home's major, provided its hello says a floor or it is a phone (`system: ios` or `android`); a `work` connection is `read` on any other major (`contractAccess`, `docs/contract.md`).
Both sides ignore a frame's fields they do not know, so a later minor can add one.

Every core push but a `live` one ("Live pushes" below) is numbered once, at the connection, by one journal per listening run (`EventJournal`, `src/core/connection/journal.ts`): `seq` counts from 1 in a fresh random `epoch`, and every welcomed device is sent the same frame under the same number.
The journal keeps the newest 4,096 pushes or 16 MiB of frames, whichever is smaller, and the newest push whenever it keeps any.
It keeps them only while something is paired or a pairing link is open: otherwise only the local door's clients dial, on the same computer, so each push is numbered and nothing is kept, and a local client that dropped reloads unless it missed nothing.
A cursor is replayed when its epoch is this journal's and its `seq` is no newer than the journal's and no older than the push before the oldest one kept; anything else is a reload.
A home restart, or a pause in listening, starts a new epoch, so every returning device reloads.
While the local door is open the run never pauses: a change to the addresses devices are listened on closes their connections but keeps the run and its epoch, so they come back and replay.
Pushes made while nothing listens are not kept.

### Catching up

A replay sends only what the newest whole list leaves (`replayOf`, `src/core/connection/journal.ts`; INF-3750's option C).
A card list (`inf:cards`) is pushed whole, so a later card list in the same replay replaces every earlier one.
A whole board (`inf:tasks`) replaces every earlier board and every change to one (`inf:tasks:delta`).
Each replaced push goes as an empty push under its own number, on `inf:replaced` (`REPLACED_PUSH_CHANNEL`, `src/shared/connection.ts`) with a null payload, so a device's numbering stays whole, as the phone requires, and it reads nothing from it.
A device from before the change ignores that push, as it does any push on a channel it does not read.

A device counts the numbers: a push whose `seq` skips one after the place it holds was lost on the way.
The phone reconnects and reads everything again (`ReadOnlySession.swift`).
A computer's link (`HomeLink`, `src/core/devices/homeLink.ts`) logs the hole, hands on nothing more from that connection and dials again at once from its place, so the home replays what it missed or answers `reload` by the weighing below; the drop never says the home is out of reach.
A replay that itself skips a number would skip it again, so the link drops its place and the next welcome is a reload.
A push outside the numbering, which a view that reads only numbered ones gets under the newest number again ("Live pushes"), skips nothing and leaves its place where it is.
A replay from a home before major 16 is not counted, since such a home left a replaced whole list out; its live pushes are.

The home then weighs the replay against a reload and answers `reload` when the replay would send more bytes.
A reload is weighed by what a view reads first on one (`RELOAD_READS`, `src/core/connection/connection.ts`): the card list, Activity, the whole board, the last reply, the conversation's state and the computers in reach.
Each is weighed by the newest answer to it the home wrote to any device in this run, or by the newest card list or whole board it pushed since, so the welcome never waits on a read.
A phone is weighed by the shape it reads instead: its reload reads the board without its closed rows (`refresh`, `ReadOnlySession.swift`), which on a long record weighs a fraction of the whole board, so its board weighs as the newest such answer, and a whole board pushed never sets it.
While any of them has not been answered in this run, the device replays, as before the weighing.
A computer's window reads more than those on a reload, such as each thread it had read, so the weighing can choose a reload slightly heavier than the replay for it.

### The catch-up log

The home logs one line for each phone that comes back (`src/core/connection/catchUpLog.ts`), so a slow catch-up can be told apart from the home's own work.
It starts at the phone's hello and says:

- whether the phone was sent the updates it missed or read everything again;
- why: no place held (a first connection), the home restarted (another epoch, a restart or a pause in listening), kept updates too short (a place older than the journal keeps), a place ahead of the home, missed updates heavier or lighter than a reload, or a reload not weighed yet in this run;
- the bytes the home wrote for the catch-up: the welcome and the replay, or the welcome and its answers to the reads in `RELOAD_READS`, each read's first answer after the welcome;
- how many updates it missed and what they weigh as a replay sends them, or that they are no longer kept, and the reload weight they were measured against, or that it is not weighed yet;
- the route its socket came from: the same network as one of this computer's own, a private network service's shared range, this computer itself (a relay here, say) or another route, never the address;
- the time from its hello until the phone acknowledged every byte of the catch-up (`Outbox.whenAnswered`), or until it went before acknowledging it all;
- the time from its hello until its catch-up showed, by the phone's own clock, when the phone said it;
- the app version its hello said.

A replay's catch-up is written with the welcome; a reload's once the home has answered each read in `RELOAD_READS`, which the phone asks first on a reload, the board last (`initialReads`, `ReadOnlySession.swift`).
The outbox names the catch-up's last byte with a ping once it is written, so the acknowledgment never waits for the heartbeat.
A phone reads ahead of what it is handling, so the acknowledgment says when the bytes arrived, not when the phone had read them; the phone says that itself.
A phone whose hello lists `catch-up-shown` (`CATCH_UP_SHOWN`, `src/shared/connection.ts`) sends `{"t":"shown","ms":N}` once per connection, once its replay is read or its re-read's first reads are answered, and only to a home whose welcome lists the change, since an older home closes a connection on a frame it does not know.
For such a phone the line waits for that word after the acknowledgment, and is told without it if the connection goes first; the time stays in this line, and nothing else the home keeps or sends carries it.
A computer's window and the local door's clients log nothing.
The line goes to the home's console as `[connection] phone catch-up: ...`; `onCatchUp` hears it instead where the connection is started with one.

## Requests

A device asks with `invoke` (`id`, `channel`, `args`) and gets one `result` per `id`, either `ok: true` with the answer or `ok: false` with the reason, in whatever order the answers finish.
`args` leaves off empty arguments at its end (`invokeArgs` in `src/shared/connection.ts`), since JSON would write each as null and a request's optional last argument refuses null.
An empty argument before a given one still goes as null, so a request that can have one reads null there as absent, as `inf:task:run` does for a panel's move with no review.

- A view's request for a core channel whose `reach` is `views` is forwarded.
  It goes to `core.dispatch` as the captain, naming the view - the actor the window on the home asks as, because a paired view is the captain at another Mac - and the core parses the arguments itself, so its own refusals (a malformed request, a refused action) come back as the reason.
  Words a view types (`inf:converse`, `inf:cards:reply`) are therefore the captain's own words, own-words changes included (`docs/devices.md`, "The requests").
- A computer that runs work's request for a core channel whose `reach` is `work` is forwarded as that device (`{ kind: "device", deviceId }`), by the pairing its socket proved, once its welcome said it takes work (`src/shared/work.ts`, `docs/helper.md` "Holding a conversation").
  The core answers a work request only for a device, and a device nothing else.
  A view asking one is refused as asked only by a computer that runs work.
- A core channel whose `reach` is `home` is refused as answered only on the computer where the first mate lives, and a host channel or an unknown name as not a request this home answers.
  Neither reaches the core.
- A device whose `access` is `read` is answered its reads and sent every push; a channel whose `effect` is `change` is refused, until the device is updated, and does not reach the core.
  The one exception is `READ_ONLY_ASKS` (`src/shared/contractFeatures.ts`): a view's `inf:converse` with a single non-blank string, the captain's plain words, is forwarded as above, which a home on major 16 or later does by its version and an older home announces by listing `messages-while-reading` (`docs/view.md`, "Read only").
  So are a view's `inf:home-update:install` and `inf:home-update:later` with no arguments, the home's own update (`home-update`, `docs/view.md` "Updating the first mate's computer").
- A device may send `leave` instead of a request: the home takes it off the list, as Remove does, and closes it as `unpaired`, telling it first when its hello lists `removal-notice` ("Closing"; `docs/devices.md`, "Leave").

The home asks a computer that runs work the same way, with `invoke` and one `result` per `id` (`HomeConnection.ask`): only a connected `work` device whose welcome said it takes work, and only the orders in `src/shared/work.ts`, `src/shared/workBrowsers.ts`, `src/shared/signIns.ts` and `src/shared/resources.ts`.
In the core it reaches them through `WorkDevices` (`src/core/placed/workDevices.ts`), to which the shell attaches the connection once it starts it and from which it takes it back before it closes it.
Asked of anything else, or of a device whose connection goes before it answers, the request is refused as out of reach (`DeviceOutOfReachError`) and never asked again by the connection; the asker asks again under the same order id once the device is back.
`onWorkDevice` hears each such device come into reach and go.
`onViewDevice` hears each view come into reach, once welcomed, and go once its last connection goes; `WorkDevices` holds which are connected for Settings -> Devices (`docs/devices.md`).
The shell attaches the connection only once its window opened, so a computer or view that reconnected while the home started was welcomed before `WorkDevices` listened: `welcomedNow` answers what those listeners and `onWorkVersion` were told and still holds, and the attach hears it once, each version before its contact, as a welcome tells them.
A computer that runs work asks its work requests again after a drop under the same call id, which its home answers from what it kept; a view never asks again.

Every core channel of the contract (`src/shared/ipc.ts`, with its groups of channels in `src/shared/channels/`) declares its `reach`, and the type of the contract refuses one that does not.
A view of any first mate, with its window or started by a command, asks everything but what stays with that first mate's computer (`reach: "home"`): a Secrets use's rehearsal, and what is only ever that computer's own (look, dictation, voice model, Observe, release notes, Dock and update), with what only the window on that computer may ask of a first mate a command started (`docs/run.md`, "The window opened beside it").
The captain's panels, their files and data, and the SQL they read reach every view (`panels-in-every-window`, `docs/view.md`, "Panels in every window"), and so does the panel library their files import, for a phone (`panels-on-the-phone`, `docs/view.md`, "Panels on the phone").
A panel's setting change reaches every view too (`panel-settings-from-a-view`): the home runs a setting that lives with it, asks a window's own of the window of the computer that pressed it, and refuses one that stays with its computer (`docs/ui-plugins.md`, "Changing settings").
Its computers and phones, the addresses they find it at, and its Knowledge reach a view (`devices-from-a-view`, `docs/devices.md`, "Settings -> Devices"), and so does Settings → Secrets for a computer's window that lists `secrets-from-a-view`, never a phone, whose controller checks which window asked (`docs/secrets.md`, "From a window on another computer").
An approving Mac window and home that both list `signed-secret-removals` exchange a short-lived authority challenge and signed answer through those Settings requests; only a removal can be saved.
A page the first mate would open in a browser for a view's request goes to its views as the push `inf:app:open-page`, and a first mate started by a command, with nobody at its computer, sends every such page that way.
A sign-in whose browser returns to the first mate's own loopback address goes as `inf:app:sign-in-page` instead, and the view passes the return back with `inf:integrations:sign-in-return` (`docs/view.md`, "A sign-in that returns to the first mate's computer").
`src/shared/ipc.test.ts` pins the list, so widening it is deliberate.

## Live pushes

A picture of a task's browser goes only to the view that watches it, as a `live` frame (`{"t":"live","channel":"inf:browser:frame","payload":...}`), never through the journal: it has no `seq`, a replay never sends it again, and a welcome after a drop sends none (`browser-from-any-view`, `docs/task-browser.md` "The view").
A view's request to watch, size or stop watching a task's browser reaches the core with that connection as its viewer (`BrowserViewer`, `src/core/browser/browserViews.ts`), and the core sends that viewer's pictures down that connection alone.
The connection ends every watch it holds when it closes, so a view watches again after each welcome (`ViewBackend`, `docs/view.md`, "A task's browser on a view").
Per task, one picture is written at a time through the outbox; a newer one that comes meanwhile replaces any still waiting, so a slow link shows the page as it is now rather than a queue of old pictures, and `behind` still cuts a device that stops reading.
A view older than major 16 whose hello does not list the change is sent no `live` frame, since it never watches; a home older than major 16 that does not list it answers no watch, and its views say to update it.

What is happening in a turn now is live too (`streamed-events-live`): a streamed piece of a reply or its thinking (`assistant_delta`, `thinking_delta`), the first mate's words so far (`firstmate_writing`), and a tool's start or an end that reports no usage (`tool_start`, `tool_end`), go on `inf:event` as `live` frames (`isStreamedEvent`, `src/shared/events.ts`).
They take no place in the journal, so a stream of them never pushes a dropped device's place out of what is kept, and a short gap still replays.
A view reads each again whole on its next event (the crewmate transcript and what it is writing now), so a replay that skips the ones it missed leaves it current at the next one.
A tool's end that reports usage, or requests Observe alone records (`observed`), stays numbered, since the usage reads follow it.
A phone is sent none of them, since it never reads them.
A view older than major 16 whose hello does not list the change is sent each as a `push` under the newest number already sent, which moves its cursor nowhere, so it reads them as before; a major that breaks views removes that.

The computers' processor and memory readings are live the same way (`computer-readings-live`): `inf:computers:resources` goes as a `live` frame, every two seconds while crew work runs or a screen asks (`docs/helper.md`, "Shared live readings").
Each reading is whole and the next one replaces it, so a replay that skips the ones a view missed leaves nothing behind.
A phone is sent none of them, since it never shows them, so they never wake it while crew work runs.
A view older than major 16 whose hello does not list the change is sent each as a `push` under the newest number already sent, as with streamed events; a major that breaks views removes that.

An open card's unsent draft is live too (`card-drafts`, `docs/card-authoring.md` "Unsent picks follow you"): each change the home took goes on `inf:cards:draft` as a `live` frame, the card's whole draft.
A window reads every draft again at each welcome (`inf:cards:drafts`), so a frame it missed while out of reach leaves nothing behind.
A device whose hello does not list the change is sent none; the phone lists it (`docs/ios.md`, "Unsent picks on the phone").

## Closing

| Code | Name | When |
| --- | --- | --- |
| 4400 | `protocol` | A frame that is not JSON text of the wire's shape, a request before `hello`, a second `hello`, or no `hello` within two heartbeats |
| 4401 | `unpaired` | The device's pairing went - Remove, or the device's own `leave` - or the last one did |
| 4408 | `behind` | More than 32 MiB waits to be sent to it; it comes back with its cursor |
| 1001 | `closing` | The home is quitting |

A device whose hello lists `removal-notice` (`REMOVAL_NOTICE`, `src/shared/connection.ts`) hears `unpaired` as a frame, `{"t":"unpaired"}`, before any close.
The outbox writes it right after the frame it is writing, which still ends whole, drops every frame not yet begun, and writes nothing after it.
The device closes the connection itself on reading it; the home closes it as `unpaired` once the device answered for the frame and one second more passed (`removalGraceMs`), if it has not.
A phone's socket loses a close that arrives while one of its own sends is still going, such as a read answering the frame before the removal, and reads that as a lost connection; a frame ahead of the close it always reads.
A computer's link to its home (`src/core/devices/homeLink.ts`) lists every change its build knows, this one too, so it reads the frame as it reads the `unpaired` close: it closes the connection, and that close, however it ends, reads as `unpaired`, a removal or a Leave the home heard.
Waiting for the home's close instead would read the removal a second late, or as a lost home when the home cuts the connection as it stops listening.

Stopping a listening run stops accepting connections and forwarding pushes at once, then waits for every device socket to close before resolving.
The close handshakes run concurrently, with one two-second grace for the whole run; any sockets still open at its end are terminated.
This lets a connected view hear `closing` before the app exits or its SSH connections stop, rather than mistaking a quit for lost contact.
A repeated `close()` waits behind the same drain, including one already underway for a changed address or the last pairing leaving.
HTTP requests do not extend this grace.

The home pings every device every 30 seconds and drops one that has answered no ping since the previous one (see "Pacing and liveness").
A frame may be up to `CONNECTION_MAX_FRAME_BYTES` (64 MiB); a request longer than that goes as several (see "A request longer than a frame").

### A request longer than a frame

A message's whole set of pictures, its attached files, and its four pasted files can together run past one frame: 25 MB of pictures are about 33 MB as base64, 25 MB of attached files are about 33 MB as base64, and four 5 MB files of quotes and backslashes about 40 MB once JSON escapes them, staying under the 128 MiB staged limit together.
A view whose home lists `message-picture-sets` sends such a request behind one Send as several frames (`src/core/connection/stagedText.ts`).
Only a request that carries a message goes this way (`STAGED_CHANNELS`: `inf:converse`, `inf:cards:reply`, `inf:cards:act`, `inf:cards:note-done` and `inf:task:steer`), and the window's answer that carries a panel's picture (`inf:own-window:answer`, `docs/personal-panels.md`, "Placed on the rail").
When the request's frame would pass `STAGE_ABOVE_BYTES` (half a frame), it first sends each string of at least 1 MiB in a `stage` frame of its own naming the request's id, `{"t":"stage","id":…,"key":…,"text":…}`, then the request marked `"staged":true` with `{"$staged": key}` in each one's place.
The home keeps only a view's staged strings, for one request at a time and at most twice a frame and 64 of them; strings naming another request replace them, and a computer that runs work has none kept.
The request with that id takes them whatever its outcome; only when it is marked and carries a message does the home put them back before reading it, each read once.
A marked request naming a string that never arrived is refused, so nothing is sent; an unmarked request is read as it came, whatever its arguments hold.
What a connection kept goes when it closes.
A view refuses a request whose frame would still pass the limit itself, or whose staged strings would exceed `STAGED_MAX` (64) or `STAGED_MAX_BYTES` (128 MiB) (`stagedFitsLimits`), before sending anything, in words naming what to send less of, so the connection and every other request on it stay up; an older home gets that refusal.

### A read the view already holds

A view on a slow link asks the same reads again on every push that might change them, such as a task's record on each board, card and turn push, and most answers are the one it already holds.
A view whose home lists `held-answers` keeps each read's newest answer, by channel and arguments, with its digest: the unpadded base64url SHA-256 of the answer's value as JSON text (`HeldAnswers`, `src/core/connection/heldAnswers.ts`).
It keeps only reads (`effect: "read"`), answers of at least `HELD_MIN_BYTES` (256 bytes), and at most `HELD_LIMITS`, 128 answers and 8 MiB of their text, dropping the least recently asked first.
Asking a read it holds an answer to, its `invoke` names that digest as `held`.
The home builds the answer as it always does, for that view, and when the digest of the value it would send is `held`, it sends `{"t":"result","id":…,"ok":true,"held":true}` with no value (`resultText`); otherwise it sends the whole answer, which replaces the one the view kept.
The view hands back the answer it held, parsed again from its kept text, so a held answer is exactly the value a whole one would have carried.
The home's reload weights still count the whole answer's bytes.
A home without the change reads no `held` field and answers whole; the phone names no digest.
`src/core/connection/heldAnswers.test.ts` holds an unchanged record crossing in under 200 bytes, a changed one whole, no digest to a home that does not list the change, and a seeded property, with reads of the same keys in flight together, that every read resolves the JSON the home would have sent.

### Holding for a move

While the first mate moves to another computer (`docs/devices.md`, "Moving the first mate"), `hold(why)` holds the connection: a change a view asks is refused with `why`, and a request a computer that runs work asks is left unanswered, so it is asked again of the new home.
One change passes the hold: `inf:home-move:start-here` (`HOME_MOVE_START_HERE`), the captain's Start my first mate here again, which a window beside a command asks over the local door (`docs/devices.md`, "A destination that never answers").
The hold lasts until the process ends: a move that did not finish starts the first mate here again by starting the app again, whose connection holds nothing.
`moved(payload)` then sends every welcomed client, the local door's included, the live frame `inf:home:moved`, and resolves once each was sent or a short wait passed; the connection ends with the old home's process.
The welcome carries `homeNumber` from `devices/home-number.json`.

## Pacing and liveness

What the home writes to a device goes through that device's outbox (`src/core/connection/outbox.ts`), never straight to its socket.
The outbox writes each frame in pieces, as one WebSocket message in several fragments, and follows each piece with a ping whose payload names it.
A device's pong echoes that payload, so it says how much has arrived; a pong answers for its ping and every one before it, and one naming no ping answers for the oldest.
Only a window goes ahead of the newest answer, and the rest waits in the outbox.
The window starts at one piece (`pieceBytes`, 4 KiB) and follows the rate the answers measure: two of the link's round trips of it (`aheadTrips`), about what keeps the link full, growing by at most what was answered, as a TCP connection's start does.
A round trip is the time from a ping to the pong that names it, and the shortest lately is the link's own, never taken as less than 25 ms (`LEAST_TRIP_MS`), the clock's and the event loop's own grain.
A longer round trip replaces the shortest only once that is ten seconds old and the ping went with at most `pieceBytes` ahead of it, since a ping behind a full window times the queue as well as the link; so a link whose round trip grows, such as a VPN that moves to another path, is measured again, and a stall of a few milliseconds is not taken as the link.
The rate counts what the device answered for since that ping went, so it spans about a round trip however close together pongs come, and the window follows the highest rate of the last ten round trips, so one slow answer does not shrink it.
A reading over bytes that never filled the window measures what there was to send, not the link, so it may grow the window but never shrinks it: a small frame or a quiet stretch does not start the window over at one piece.
The end of what the window held back is named by a ping as soon as it is written, so its answer measures the link rather than the quiet that may follow.
However fast the link, the window never passes half of the 32 MiB `behind` limit (`aheadBytes`), so what goes ahead and the one order that waits beside it stay under the limit together.
A piece is a quarter of the window, never smaller than `pieceBytes`.
The heartbeat's own ping is a mark too, and any pong counts as an answer for the heartbeat.

Frames wait in the order they were sent, with one exception, so a click's answer does not wait behind long reads queued before it.
The sender says what each frame is (`FrameAbout`): a numbered push, a `live` frame, or a `result`.
A push, a live frame or a result of at most one piece goes ahead of the results longer than one piece at the end of the queue that have not begun; a long result lets at most its own length go ahead of it, so a stream of pushes never keeps it waiting for good.
A frame already begun ends whole before anything else, frames that go ahead keep their order among themselves, so pushes keep their numbered order, and nothing goes ahead of a frame sent with nothing said of it, such as a welcome or an order.
A newer whole list (`WHOLE_LISTS`: a card list, or a whole board) replaces each older push it covers that is still waiting and has not begun, as a replay does ("Catching up"): that push goes in its own place as the empty push on `inf:replaced` under its own number, so the device's numbering stays whole.
Results already come in whatever order the answers finish ("Requests"), and a view takes a push that lands before an older read's answer as newer than it (`src/renderer/src/plugins/reads/executor.ts`; `readCardsAgain`; Settings' device list and allowance snapshot; the phone's `supersede`).
Waiting for the device to answer for what was sent (`Outbox.whenAnswered`, which the phone's catch-up log times) waits for the frame last in line when it is asked, however frames go ahead of it later, and a frame a newer whole list replaced is answered for as its empty push.

So a device on a slow link answers every piece while a long catch-up arrives, instead of only once all of it has, and is not cut while it is still receiving.
Before the outbox, the home's ping waited behind everything it was sending: at 1 KB/s a catch-up over about 30 to 60 KB was cut 60 seconds in and started over.
The window bounds the other direction too: a ping a device sends, and the home's pong to it, wait behind about one window rather than the whole catch-up, so a Mac's link (`src/core/devices/homeLink.ts`, a ping every 10 seconds) and the phone's own ping are answered while it arrives.
At 1 KB/s that is about 8 seconds.
A device that stops reading still answers nothing, and is cut within two heartbeats.

A device on major 15 or later, or an older device whose hello lists `frame-parts` (`src/core/connection/frameParts.ts`), gets a frame longer than one piece as parts instead of fragments.
The outbox first sends `{"t":"parts","bytes":N}`, the frame's length in UTF-8 bytes, then each piece as a whole text message, and nothing else comes between them; a frame no longer than one piece still goes whole.
The device joins the parts into the frame and reads it as if it had come whole (`FramePartsReader`; on the phone, `PhoneParts` in `PhoneFrame.swift`).
A phone hears the computer only once a whole message has arrived, since its socket says nothing of a message still arriving, and gives up on a read when nothing has arrived for 40 seconds (`ReadOnlySession.answerWait`, `docs/ios.md`).
So before parts, an answer that took longer than that to arrive was cut every time: at 1 KB/s, a card list of about 80 KB read on reload was cut about 45 seconds in and read again from the start.
With parts the phone hears a part every piece, at most about 4 seconds apart at 1 KB/s, and a computer that answers its pings but sends nothing for a read it holds is still cut.
A device that does not list the change, such as an older phone or computer, gets every frame whole, and an older home sends no parts.
Every build of the app lists every change of its own (`homeLink.ts`), so it reads parts too; a device never sends parts to the home.

The kernel's send buffer and anything between the home and the device read eagerly, so the socket's own `bufferedAmount` says nothing about what a device has received; only its answers do.
`behind` counts what waits in the outbox and in the socket together.
An order the home asks a computer that runs work waits its turn outside the outbox until nothing waits in it (`Outbox.whenClear`), in the order asked, and only then is checked against `behind` and sent.
Each order that carries a piece of a file - a source file, a seeded workspace, an artifact - carries up to 4 MiB of it, about 5.6 MB as text, and many tasks may each send one at once.
Only one order waits in the outbox, so what waits never passes one order and the window, which stay under the limit together.
An order may still be larger than half the limit, up to a whole frame: the personal set travels whole in one order (`docs/personal-resources.md`), about 42 MiB of text for a set of 31 MiB.
So `behind` counts the order waiting in the outbox (`Outbox.waitingOrder`) for at most the half the window leaves it; the home holds that order whole either way, and an answer or push sent behind it is counted in full.
A computer that stops reading is cut by the heartbeat.

## Where a device dials

A device reaches the home through one function, `pinnedSocket` (`src/core/devices/dial.ts`), and every dial goes through it: the check before a join, using a link, finding the home again, every connection after, and getting Infinitary from the home (`fetchFirstmate`).
Where a dial physically goes is apart from who must answer it.
The target (`DialTarget`) is an address, `host:port`, or a Unix-domain socket on the device's own Mac.
The authority is the home's pin and the device's own key, checked the same way whichever the target is: TLS 1.3, both certificates, no session resumed, and the pin checked before a byte of a request is written.
A socket gets no shortcut, as loopback gets none.
On macOS a dial to another computer's address goes through the system's own nc (`docs/devices.md`, "Through macOS's own nc"); a socket is dialed directly, since it is no dial to the network.
A link or grant is dialed at its own address unless a dial names another target.
One marked `via: "ssh"` reaches its home only through the private socket the home's own SSH connection forwards to its Mac (`docs/devices.md`, "Through the home's SSH"): with no socket to dial it is out of reach (`HomeRouteMissingError`), and it never dials its address instead.
When built-in Tailscale is on (`src/core/tailscale/tailscaleService.ts`), incoming connections from the computer's own `tsnet` device arrive over a token-authenticated private loopback channel into `HomeConnection.acceptSocket` and enter the exact same TLS 1.3, pinned-key and admission path as direct connections; Tailscale's caller identity is display-only and never decides admission.
A controlling or work computer with built-in Tailscale on also falls back to dialing the home's Tailscale address through its own `tsnet` device (`dialTailscale`) when saved direct addresses do not answer, still checking TLS 1.3 and the home's pinned key.

## Two spellings

The Infinitary rename renames every code name and keeps the old names as aliases (the captain's answer on FI3-1780), so a channel's name has two spellings: Firstmate 3000's `fm:cards` and Infinitary's `inf:cards` (`src/shared/codeNames.ts`).
Each side's `hello` or `welcome` says which spellings it reads (`spellings`); this build reads both and says so.
A side writes a channel in its own spelling when the other side said it reads it, and in `fm` otherwise, which every version reads: a side that says nothing is from before the rename and reads only `fm` (`spellingFor`).
Each side reads either spelling as its own at the edge (`ownChannel`), so the core, a view and the work mode see only their own names, and a request in a spelling it does not know is refused as any unknown name is.
This build writes `inf` (step 8 of the rename), so it writes Infinitary's names to every side that said it reads them - Firstmate 3000 from the bridge release on says so - and Firstmate 3000's `fm:` names to a side from before the rename; it reads both.
A push is numbered once and written once in the journal, and respelled for a device that reads the other spelling at the moment it is sent (`pushFrameIn`), so every device still gets the same push under the same number.
The update order, `fm:firstmate:update`, keeps its one name in every spelling (`FROZEN_CHANNELS`), as do the download order, `fm:firstmate:update-download`, and `fm:firstmate:update-progress`, and as the paths `/connection`, `/pair` and `/firstmate` keep theirs, so a home on either side of the rename can still update a computer on the other (`docs/devices.md`, "Updating over the connection").
A spelling covers channel names alone: a shape's fields and values - an event's type, a work outcome's `firstmate` key, an SSH message - are the contract's, and change only under the version rule (`docs/contract.md`).
A development run may stand in either spelling for the home's connection with `INFINITARY_WIRE_SPELLING` (`fm` or `inf`), so two development runs rehearse a home and a device on two sides of the rename; a packaged app ignores it.

## Capabilities

`inf:app:healthcheck` carries `capabilities`, the names of what this home serves beyond its channel set (`HOME_CAPABILITIES`), so a client hides what a home lacks instead of reasoning about versions.
The names are open strings: a client ignores one it does not know, and a newer home's list still parses.
`connection` means paired devices reach this home over the connection as this page describes.

## Tests

- `src/core/connection/connection.test.ts`: admission, pairing, the numbering and catch-up, and where it listens said only when that changes, against a stand-in core, the real event bus and the real pairing; `connection.reach.test.ts`: which requests a view may ask; `connection.work.test.ts`: the work requests and the home's own requests to a computer that runs work, the versions it reports, and a view heard coming and going.
- `src/core/connection/connection.weighing.test.ts`, "weighing each device's re-read by the shape it reads": a phone whose replay outweighs its light re-read reloads while a window replays, and a whole board pushed leaves the phone's weight alone.
- `src/core/connection/localDoor.test.ts`, "the local door": its folder and files, its key admitting the captain with no device row and two clients at once, its refusals, no pairing on it, an earlier key refused, no pushes kept while nothing is paired, and its clients kept while devices' listeners restart.
- `src/core/connection/journal.test.ts` and `addresses.test.ts`: the numbering and the listening rule on their own.
- `src/core/connection/livePushes.test.ts`, "keeps streamed reply pieces and tool events out of the numbering" and "sends the computers' readings outside the numbering, and none to a phone": a returning device replays past a stream that outgrew the journal, a current view reads the stream and the readings live, a view from before the change under the newest number, and a phone none of it.
- `src/core/connection/outbox.test.ts`: the outbox's pieces, window and marks on their own, the parts it sends a device that reads them, the order frames are written in and the whole lists a newer one replaces, the window over a simulated link, with answers now and then late, after its round trip grows and after a quiet stretch, waiting for the device to answer when frames go ahead or a whole list is replaced, and a check over every sequence of up to four sends, answers, waits and closes that pushes arrive in their numbered order, no frame's pieces are split, and a wait hears the device's answer only once every frame sent before it was read whole and answered for, and before the close; `frameParts.test.ts`: parts joined back into frames, and parts past their length refused; `connection.pacing.test.ts`, "pacing and liveness": a device receiving a long push through a slow link kept on one connection, one that stops reading still cut, and a long push sent in parts to a current device or an older one that lists `frame-parts`, and a short read's answer ahead of a long one that has not begun.
- `tests/browser/devices-tab-read-overtaken.test.tsx` and `tests/browser/allowance-read-overtaken.test.tsx`: Settings' device list and allowance snapshot keep a push that overtook their read.
- `src/core/core.connection.test.ts`, "the connection serves the core to paired devices": the real core, two devices, a dropped one caught up exactly, and every no-argument read a view may ask parsed against its own schema after the wire.
- `src/core/core.contract.test.ts`, "a client that knows only the published contract": `scripts/contract-client.ts`, which reads only `docs/contract.json`, answers a card and reads the feed over the connection, and the version rule's window from both sides (`docs/contract.md`).
- `src/core/devices/homeLink.test.ts`: the device's own side as the app as a view runs it (`docs/view.md`): catching up, a push lost on the way caught up before the next is handed on, a replay that keeps skipping a number ending in a reload, a major-15 home's replay followed and its rest replayed after a drop partway through, a seeded loop of lost pushes and drops that checks each push is handed on once and in order, refusing while out of reach, Remove and Leave, a long push read whole from its parts, a message longer than a frame sent as several to a home that reads them and refused whole to one that does not, and strings sent ahead read only into the one marked request that names them, from a view; and a home and a device on two sides of the Infinitary rename, read on the wire.
- `src/core/connection/heldAnswers.test.ts`, "a read the view already holds": the real link against the real home connection, with the real task record behind `inf:tasks:detail` ("A read the view already holds").
- `tests/helpers/connectionClient.ts`: a device written against the wire alone (`connectClient`), dialing with a real grant through the device's own side of pairing (`src/core/devices/dial.ts`), at any target, and able to change its upgrade for refusal tests.
- `src/core/devices/dialAnswerEnd.test.ts`: a Firstmate fetch whose sink closes after the first piece, as tar's input does once tar has the whole app, still reads the home's answer to its end.
- `src/core/devices/dialTarget.test.ts`: the same join and connection through a private socket, and a grant that reaches its home only through the home's SSH never dialing its address.
- `src/core/devices/dialQuiet.test.ts`: a pairing whose home takes the request and never answers, and a fetch of Infinitary whose home stops sending part way, each ended after its quiet stretch with its own words, the part that came left unfinished.
