# Infinitary on Android

The Android app is the second phone app beside the iPhone and iPad app (`docs/ios.md`), built from INF-10335's approved plan.
Like the iPhone app, it is a view of a computer, not a separate first mate or a place that runs work: it reads a computer through the published connection contract (`docs/contract.md`, `docs/connection.md`).
Its code lives in `android/`, which Phase 0 adds, and it reaches parity with the iPhone app in four phases, each ending at a gate the crew checks before the next phase starts.
The parity ledger at the end of this page names, for every part of the iPhone's check, its Android journey or the phase that builds it.

Each piece of this work is either an app change, which every Infinitary user meets, or a repo rule, which changes only how this project is built, checked and released.
The Android app, the desktop's knowledge of an Android phone and the phone generators' Android outputs are app changes.
The written rules, the Android lane in CI and the Play release workflow are repo rules.

## The rules both phone apps keep

The captain's phone principles hold on both phone apps (`docs/principles.md`):

- The phone apps add no feature the desktop app lacks unless the captain approves it first; the approved exceptions below hold on both.
- The center crew animation changes on the desktop app, the iOS app and the Android app in the same change.
- VoiceOver, TalkBack and other accessibility work waits until the captain asks for it.
- From the Phase 3 gate, every phone change edits both phone apps in the same change ("The two phone apps stay equal").

### Approved exceptions

Each feature the captain approved for the iPhone beyond the desktop has an Android form, built in Phase 3, except the sample, which Phase 1 builds so Play's reviewers can see the app without a computer:

| iPhone | Android |
| --- | --- |
| The Home Screen widget (`docs/ios.md`, "The Home Screen widget") | A home screen widget in Jetpack Glance that shows the same record: waiting and working totals, up to four waiting cards and up to three working tasks, with the same `infinitary://open/...` links. |
| Shortcuts: Message your first mate, Check what's waiting and Open a waiting card (`docs/ios.md`, "Shortcuts") | The same three actions as app shortcuts, with the same send limits and the same answers when the computer is out of reach. |
| The sample (`docs/ios.md`, "The sample") | The same sample cards and tasks on the first screen, before the phone joins a computer. |

## Phases

| Phase | What it builds | Where people get it | Gate |
| --- | --- | --- | --- |
| 0 · Foundations | The desktop recognises an Android phone; the phone generators write the Android app's files; the Android lane in CI; these rules; an answer on issue #201 | Nowhere yet | A bare app builds, runs its logic tests and takes its pictures in CI |
| 1 · MVP | Joining by camera code, pasted link, `infinitary://join` and nearby computers; Home cards with answers, replies, threads and drafts; Tasks, Activity, Stop, Steer and Continue, and the project filter; the message box with photos; the crew scene; 11 languages, themes, color themes and text size; Settings basics; compact and wide layouts and a hardware keyboard; the sample | Google Play's internal track, then a closed test | Every ledger part Phase 1 owns has a passing emulator journey, the emulator tiers hold their scene levels, Play's pre-launch report shows no crash or ANR, and an install from the internal track joins a computer |
| 2 · Away from the computer | Card alerts through Firebase Cloud Messaging, sealed end to end; several computers; joining by address over SSH; Tailscale inside the app; panels, files on cards, take over and secrets approvals; Google in Settings; updating the computer | The closed test | Alerts arrive on an emulator held idle in Doze, and the relay sees only sealed bytes |
| 3 · Parity | The widget and app shortcuts; every Settings page; tablets, foldables and stylus; the Play listing in 11 languages | Google Play production, on the captain's ask | Every part in `PHONE_PARTS` has an Android journey and the parity ledger is empty; "The two phone apps stay equal" takes effect |

Phase 2 and Phase 3 each start with a plan of their own, which the captain approves before its building starts.
The crew builds Phase 0 and Phase 1; outside contributors take later parts the crew lists as open for them (the captain's community answer on INF-10335).
Android 10 is the lowest version the app supports.

## Architecture

The app is native Kotlin with Jetpack Compose screens and Material 3 components (the captain's toolkit answer on INF-10335).

- **The kit.**
  The iPhone's `InfinitaryKit` is ported to plain Kotlin: the session (hello, replay and catch-up, frame parts, pings, silence watch, dial rounds and reach states), pinned TLS 1.3 with a client certificate, the push seal and the task rules.
  The phone's private key stays in Android Keystore, in StrongBox where the phone has it.
  The kit's tests replay the same fixtures the iPhone kit reads, so both phones read the computer alike.
- **Generated parts.**
  Each phone generator (`generate-phone-contract.ts`, `generate-phone-theme.ts`, `generate-phone-scene.ts`, `generate-phone-conversation.ts`, `generate-phone-cards.ts`, `generate-phone-settings.ts` and the phone's message files from `generate-messages.ts`) writes an Android output beside its iPhone one, and `pnpm check` holds both fresh.
  Words go to `strings.xml` with plurals in every catalog language, Arabic right to left.
- **Cards and panels.**
  Card and panel bodies run the generated card runtime in a sandboxed Android System WebView, with a page for the card shown and its neighbours, capped by the phone's memory class.
- **The crew scene** is described below.
- **The device system.**
  The desktop knows an Android phone as its own device system in the connection contract, through a named contract change that keeps older views reading a phone (`docs/contract.md`).

### Joining

A phone joins a computer five ways, each ending in the same join link: scanning the code under A phone in the computer's Devices with the camera (CameraX frames read by ZXing), pasting that link, opening an `infinitary://join` link, picking a computer that announces `_infinitary._tcp` on the network (Android's network service discovery), which then asks for its link, or joining by its address (below).
The join keeps the iPhone's order: a pinned `GET /connection` that must answer 426, then one `POST /pair` that is never retried, so a pairing the computer may already have taken is never sent twice.
Every request rides TLS 1.3 through OkHttp with the app's own trust manager, which accepts only the computer key pinned in the link, and its own key manager, which presents the phone's certificate.
The phone's P-256 key is made once in Android Keystore, in StrongBox where the phone has it and its trusted environment otherwise, and the phone names its system `android` when it joins.
The joined computers are saved in the app's no-backup folder, so a backup or a move to a new phone never carries one along.

### Several computers

One phone keeps every computer it joined and shows one at a time, as the iPhone does (`docs/ios.md`, "Several computers"), and a computer is named by its pin, so joining one again replaces its record.
`JoinedStore` keeps the list in one file, `kept.json`, written whole and renamed into place, with the shown computer first and the others in the order they last showed; a phone that joined one computer before reads its `joined.json` as that computer, shown, until the first save replaces it.
Your computer, from Settings, Ctrl+I or the reach line while out of reach, lists the computer shown with Leave, or Forget while it is out of reach, the other kept computers, and **Add another computer**, which opens the first screen's ways in (scan, paste, join by its address and nearby) with Cancel back to the computer shown; an `infinitary://join` link opened while a computer shows opens the same screen.
A press, or Enter on the focused row, closes the sheet and shows that computer: the phone never switches by itself.
Each time Your computer opens, the app comes to the front or the network changes, the phone sends each other kept computer the pinned `GET /connection` a join sends first, which opens no session, and marks the ones that answer 426 as Answers now and the rest as Not answering from here.
Each kept computer keeps its own session while the app runs, so its cards and card drafts wait for it while another shows, and its own tab, open record and message draft, kept by its pin; only the shown computer's connection stays open.
Leave and Forget act on the computer their question named; forgetting the shown one shows the computer shown most recently next, or the first screen when none is left.
A computer that removes the phone is forgotten alone: while another is kept, that one shows with a line saying the removed one removed this device; otherwise the removed screen shows as before.
The Settings button tells TalkBack the computer shown and its reach, as Your computer's row in Settings reads, such as Test Mac mini · Live.
The `homes` part (`HomesJourney`) joins the test home and a second real home (`tests/helpers/phoneSecondHome.ts`) by its pasted link, checks each shows only its own cards, follows the other computer's mark as its home goes offline and back with no switch, switches with Enter, keeps both through a relaunch and leaves each in turn to the first screen; `PhoneKeptMacsTest` checks the list's order across every sequence of up to five joins, shows and forgets of three computers, and `JoinedStoreTest` the saved list and the move from `joined.json`.

### Joining by its address

**Join by its address** on the first screen signs in to a computer over SSH, as the iPhone's does (`docs/ios.md`), for a computer the phone cannot scan or reach by its announcement.
The sheet takes an account and computer, such as `kun@studio`, and an optional port, 22 unless said; under them it lists the computers on this network announcing `_ssh._tcp` (Android's network service discovery, at most 32), each filling the whole address once the account is typed, and only on the person's yes it tries each other address of the phone's own private IPv4 network on its Wi-Fi or Ethernet, never cellular or a VPN (at most the 254 around it) on port 22 for an `SSH-` banner, 24 at a time.
The phone signs in through JSch (`com.github.mwiede:jsch`), a pure Java SSH client, with Bouncy Castle for its X25519 and Ed25519, which Android's Java does not name.
Its own SSH key is a second P-256 key in Android Keystore (`PhoneSshKeys`), in StrongBox where the phone has it, that signs there and never leaves it; JSch asks it for each signature, and its public line, `ecdsa-sha2-nistp256 … infinitary-phone`, is what the computer's `authorized_keys` holds.
A computer's key is trusted on first use: the first sign-in stops before anything is sent and shows its `SHA256:` fingerprint, and only the person's Trust keeps it, by address and port, in `TrustedHomes.json` in the no-backup folder; a kept key is never replaced, and any other key there stops the sign-in.
Signed in, the phone runs only the generated `PhoneSSHCommand` (`src/shared/phoneLink.ts`), which asks the open Infinitary there for a one-use phone link, and joins with that link, the typed address first at the link's port; the link is never shown.
When the computer does not let the key in and takes a password, the person types it once: the phone signs in with it only to run the generated command that appends its key line to `authorized_keys`, keeps none of it, and signs in with the key again; Copy this phone's key puts the same line on the clipboard instead.
Only the attempt on the sheet acts on its sign-in's answer, so Cancel or a new attempt makes an earlier answer change nothing.
The app targets Android 16 (API 36), where `INTERNET` covers the local network; targeting Android 17 (API 37) needs `ACCESS_LOCAL_NETWORK` declared and asked for at run time before the list, the sweep or a sign-in to a local address works, and its refusal then gets words of its own, as the iPhone's Local Network refusal has.
The `address` part (`AddressJourney`) signs in to the test home's own OpenSSH server, reached from the emulator at 10.0.2.2, through the sweep's yes, Not this one, Trust, a wrong password and the copied key; `SshJoinTest` runs every refusal against an SSH server in the test, `SshSweepTest` the network a sweep tries, and `AddressJoinStepsTest` checks the two rules above on every sequence of up to seven taps and answers.

### Tailscale in this app

Your computer in Settings holds **Tailscale in this app**, off by default, as the iPhone's Settings → Devices does (`docs/ios.md`, "Tailscale in this app"; `TailscaleSection`, `PhoneTailscaleController` in the kit).
Turning it on joins the person's Tailscale network from inside Infinitary with an embedded Tailscale device (`android/tailscale`, `tsnet` in user space, BSD-3-Clause, with Tailscale's log upload compiled out), so a phone needs neither the Tailscale app nor Android's one VPN slot.
Sign-in opens Tailscale's own page in a Custom Tab, never a typed key, and names the device `infinitary-` plus the phone's name; its state lives in the app's no-backup folder, `InfinitaryTailscale`, so a backup or a new phone never carries the device along.
A person without an account sees that a free Tailscale account is needed with a link to `https://login.tailscale.com/start`, and an expired key shows **Sign in again**.
Tailscale's coordination server still learns device names, addresses, and when devices are online.
The device runs while the app is in front and stops 30 seconds after it leaves, unless a sign-in page is open over it.
The dropped-messages job ("Card alerts") also dials through it while it reads the kept computers with the app closed, and stops it when the reads end.
On an ABI the library is not built for (32-bit x86), the section says Tailscale is not available on this phone.

A dial round dials saved and nearby addresses directly first; when Tailscale in this app is on, it asks for the device's loopback SOCKS5 port after a 1.5 s lead (`PhoneTailscaleRoutePolicy.TAILSCALE_LEAD_MS`), waiting for a starting device until the round's 10 seconds end, and dials the computer's Tailscale addresses (`100.64.0.0/10` or `.ts.net`) through it; the first to open wins.
The SOCKS5 port is shared by every app on the phone, so the device asks for the user `tsnet` and a password made for each start, which `PhoneSocks5Sockets` sends; TLS 1.3, the phone's client key and the computer's pinned key ride inside it unchanged.
When connected through it, the reach line reads **Live over Tailscale**.
A join by link that fails before any route answers its preflight, from a link carrying a Tailscale address while Tailscale in this app is not running, offers **Turn on Tailscale in this app** under the error, which turns it on, opens the sign-in when needed, and retries the unspent link once the device runs; a link whose preflight answered on any route is never sent again, through Tailscale or otherwise (`PhoneTailscaleJoin`).
Coming back from the sign-in page without signing in, while no computer is kept, turns it back off and forgets the link.

The phone tells the computer it shows whether it is on Tailscale (`PhoneTailscaleReporter`; `docs/devices.md`, "Who is on Tailscale"): whether Tailscale in this app runs, and whether the phone holds an address in `100.64.0.0/10` on a VPN tunnel interface (`tun*`), which only the Tailscale app gives it.
It sends `inf:devices:phone-tailscale`, a read, so a view-only phone sends it too, at each welcome of a computer whose welcome lists `phone-tailscale`, then again whenever its reading changes, looking every 15 seconds, and nothing while the device is still starting.
`PhoneTailscaleTest` and `TailscalePairingTest` in the kit hold the status mapping, the address rule, the dial round's lead, the report, and the never-twice join rule: every combination of the direct join's outcome, whether its preflight answered, whether Tailscale is on and running, the link's addresses and the Tailscale pairing's outcome, and, through the real transports, a link whose direct pairing reached the computer and then broke; the `tailscale` part (`TailscaleJourney`) joins the test home through a stand-in device (`PhoneTailscaleStandIn`) whose SOCKS5 port is real, and checks the offer, Live over Tailscale, the device list, the section's states and a direct route winning over Tailscale.

### The sample

The first screen says the app works with Infinitary on a computer, links the downloads page, and offers **Look around a sample**, which opens a made-up computer, as on the iPhone (`docs/ios.md`, "The sample").
`PhoneSampleHome` in the kit answers the same connection a joined computer answers, in this process, through a `PhoneSocket` that stands in for the pinned WebSocket; the app's own views draw its cards, tasks and Activity.
Its words are the catalog's `phoneSample*` messages in the phone's language, its data is the iPhone's three cards and four tasks, and it dials nothing and keeps nothing: no key in Android Keystore, no saved computer and no notification ask.
Answering a card takes it off the stack and moves its task to Done; a reply under a card joins its thread; a message to the first mate gets one fixed reply saying it stayed on the phone; a started task's Crewmate tab reads an empty session; any other ask is refused with a line saying the sample cannot do it.
A line under the bar says it is a sample with **Leave the sample**, Settings' Your computer row reads Sample computer · Sample, and Your computer shows only the sample with the same control, which has focus as the page opens from a keyboard, while Enter or Space on the sheet itself leaves after a tap has put the phone in touch mode; leaving, or joining a computer, returns to the first screen, and opening it again starts over.
The first screen itself holds focus as it opens, so a hardware keyboard's first Tab rings the downloads link, then the three ways in (scan, paste and join by its address) and the sample row.
Play's reviewers open the sample from the first screen, since the app needs no sign-in.
The `sample` part (`SampleJourney`) drives it from the first screen, by keys, through a message, a card, Tasks, a refused move, a task's Crewmate tab, Activity, Settings and both ways out; it reads the downloads link's address without visiting the site.

### Home

Home is the row of cards: one card shown with its neighbours' edges beside it and a pager under it.
Each card's body runs the generated card runtime in its own Android System WebView page, served from the app's assets with no network; the card shown keeps its page, and its neighbours keep theirs only on a phone whose memory class is 192 MB or more.
Those pages stay loaded while another tab shows on a compact window, as the iPhone keeps its card bodies, so each card comes back with what it drew (`CardBodyKeeper`); a page whose card leaves the stage or the row's window closes.
A sideways swipe anywhere on the card pages the row, except one that starts on the body's own sideways controls, as on the iPhone (`docs/ios.md`, INF-3110): a document-start script in the body's frame reports the rectangles of sliders, canvases, draggable elements, elements whose `touch-action` keeps sideways panning or whose cursor grabs, and sideways scrollers, which the trusted page passes on in the view's pixels (`CardBody`).
A drag that starts inside one of them and goes sideways stays the body's, so the control moves and the row stays; one that goes up or down still scrolls the card.
Chromium sets a range input to wherever a touch lands on it as the touch starts, while the iPhone's WebKit moves a slider only for a touch that starts on its thumb, so a touch that lands on a slider reaches the body only once its drag goes sideways or the finger lifts, and a drag up or down from it scrolls the card and leaves the slider's value (`CardBodyTouches`, INF-13060).
Android has no content world of its own for that script, so it runs beside the body's scripts, which can change only the rectangles and slider marks it reports.
A native watchdog removes a body that stops answering, as the iPhone's does (`PhoneCardWatchdog`, `docs/ios.md`): every two seconds it pings the body, and three looks in a row that heard nothing since the one before stop it.
It counts only while the card is at the front of the row, its page loaded and its view in a window on the screen, and only once the page has run something, the card's mount or an answer; until the body's bridge says ready, the page answers each ping for it.
WebView runs a body's frame on its page's thread and every page of the app on one renderer, so a body whose script loops stops its page answering, and so can another page's long script.
In the body's place the stopped card says it stopped responding, says its choices use the last saved answers when the body gave any, and offers Retry, which builds the body again from the card's draft; it stays stopped through a new look or a renderer Android ended until Retry or a new version of the card, as the iPhone keeps a body by its offer.
A stopped card keeps no page while another tab shows on a compact window, so its body is built again when Home comes back.
A choice or reply on a stopped card carries the body's last answers as a fallback reading with the gap `no-fresh-reading`, and a stopped body that gave none says the card is not ready and sends nothing until Retry.
While an accessibility service such as TalkBack is on, a body starts its WebView's accessibility before its page loads: Android System WebView 133 remembers which nodes it shows as leaves by their memory address and forgets them only when a node's children change in a WebView whose accessibility has started, so a body started later could take a closed body's answers and read as its title alone (`CardBody`; the Android check's `card-body-read` part).
A card's choices sit at its foot in the iPhone's footer order, quiet ones such as the app's Decline first and the default last at the trailing edge, wrapping onto another line when they do not fit, and a label wider than the row wraps inside its button; a live note has only its one button, Done or Got it.
While a required question in the body has no answer, the default is drawn muted, a faint hairline with muted words, and a press on it says to answer each required question first.
A decision whose body asks questions starts its choices' first line with the count of its answers, in the iPhone's words (`CardAnswersCount`): the questions still to answer, then the picks once every required one has one, with the changed answers and those left to their default after them.
The count keeps its whole line beside the choices, which go on to the next line when it leaves them no room, as the iPhone's choice row places them.
From one question a person can reach, the count is a stepper as on the iPhone (`docs/keyboard.md`, "Moving between a card's questions"): a tap on it goes to the next question with no answer, from two questions an arrow before it goes to the previous question and one after it to the next, each going round past either end, and the card's scroller brings the question to the middle of its view, or to its top when the question is taller, as it does for the body's own Enter or Shift+Enter.
A preview's staged settings, which a person cannot step to, show only the words.
A choice, a note's button, a reply and Put aside are shown at the tap, as on the iPhone: the card leaves the row before the computer answers, and a refusal brings it back with the computer's words in the change notice.
One tapped while the computer is out of reach comes back with the session's changes-off words, which say nothing will be sent later, as on the iPhone (`PhoneSession.shown`), never the join screen's.
A scroll still in progress takes the next press to stop itself, and a swipe that moves nothing leaves one behind for a frame or two: the card's fling at its edge, then the row's pager settling the leftover speed.
The minus hears a press its card or the row took that way as its own tap once the finger lifts where it pressed (`tapThroughScroll`), so a tap on it right after a swipe still puts the card aside or shows the refusal.
A change runs on the session's own scope, so a card that leaves at the tap still hears its outcome.
Critique on a ready plan card (#426) answers nothing, as on the Mac: its tap sends the choice with no intent (`PhoneSession.pressInPlace`), so the card stays on the row and the computer redraws it in place, and a refusal shows in the change notice.
Replies keep their drafts per card, and changes are off with the session's words while the computer is out of reach or lets the phone only read.
A card's field takes photos from the library through Android's Photo Picker, its Add photos button inside the field's leading end, within the pictures the computer takes; they wait as chips above the field, kept per card while the app runs.
A reply sends its words, photos and queued notes together, and a photo or note alone is a reply.
A footer choice or a note's button carries the field's photos and queued notes in its value beside its answers (`choice-attachments`), and a line over the buttons names what goes in the Mac's words, such as "1 picture and 1 note go with your choice"; the field lets them go once the computer accepts.
On a computer whose welcome leaves `choice-attachments` out, every button waits while a photo or note does, and the line says in the Mac's words to send it as a reply first (`PhoneChoiceCarry`, as the iPhone's).
A card with a thread shows its latest line at the face's foot, as the iPhone does (`ThreadCue`): who wrote last and the newest words on one line, then working while the author is at work, the lines new since the back last showed, or how many lines there are.
A press on it, or Ctrl+backslash, turns the card over to its back (`CardBack`): Card turns it over again, with a dot while the face was revised behind the thread, then the thread's count, the minus, the card's title, the thread, and the same field and choices at its foot, except Save secret and Bring into Secrets, which stay with their fields on the face.
The back's foot keeps the answers count and its stepper, and a step from the back turns the card to its face, where the question is; Ctrl+J and Ctrl+Shift+J step only while the face shows, as on the iPhone.
Each line of the thread names who wrote it in their color and the time it came, or Sending… while the computer has not carried a reply yet, then its words, the app's own in the quiet color, as the iPhone's `PhoneThreadMessage` draws it.
A card its author ended carries the computer's own line saying so among its thread's lines by when it ended (`PhoneCard.messages`), so a line written after it reads under it.
A live ask to keep a secret has a back from the start: its face holds no plain field beside the masked ones, and Chat leads its choices and turns it to its back with the caret in the back's field, as Chat opens the Mac's thread.
A caret in the reply field of the side turning away goes on to the other side's field, and so does a hardware keyboard's focus anywhere on that side; a touch turn with nothing focused leaves the keyboard down.
When the room between the back's head and foot is shorter than a floor of a few lines, as on a small phone under its last turn or with the keyboard up, the head goes above the card's top edge as on the iPhone, the thread takes its place, and the back scrolls as a whole to bring the head down.
A reply sent from either side turns the card to its back with the keyboard down.
The back's thread keeps the reader's place by the rule of `docs/card-threads.md`, "Keeping your place" (`ThreadPlace`): it opens at its foot and follows there, new lines taller than the view open at their first line, the reader's own reply goes to the foot, and once the reader scrolls up nothing else moves it, while the jump down over its foot counts the lines that came below.
Lines that come while the reader's own scroll is under way, a finger still dragging the thread up from its foot included, are counted too and the view stays under the finger; the scroll ends once the finger is up and the view has come to rest, in either order.
While the reply on a card's face or a text box in its body holds the on-screen keyboard, the pager and the message box step aside, the box keeping its draft and photos, and the card grows down to the keyboard; they come back as the keyboard closes.
The card's scroller keeps the field wholly in view with 16 dp under it wherever its shown height holds both (`PhoneTyping.rest`), and a person's own scroll while typing stays where they put it; the reply sits under the card's choices, so it always rests by that margin.
A reply holding the keyboard grows no taller than the card shows, scrolling its own lines past that.
While a field types in a card that runs past its scroller, the card runs 16 dp further at its end, so a field at the foot can rest with that margin too.
The body's focused text box comes from a script WebView starts in every frame of the card's page, as the iPhone's `CardFocus` reads it (`CardBody.FOCUS`); the trusted page adds where the frame sits and passes it to native code.
On a phone on its side the keyboard leaves Home about two lines, so while it is up there the status bar, the bar, the reach line and the focus row step aside too, as an iPhone on its side shows no status bar, the pager steps aside, the card drops the 8 dp above and under it, and the message box drops its update controls and grows to two lines at most; a swipe from the screen's edge shows the status bar for a moment.
Turning the phone makes the window again, and a reply that held the keyboard as it turned takes it back in the new window.
While a card's reply or the message box holds the software keyboard, a keyboard-down button sits inside the field just before send, on send's center line, as the iPhone's does (`PhoneHideKeyboard.swift`, INF-3106).
That button, a flick or pull down anywhere on the card, a tap on the card's head and Back each put the keyboard down and keep the typed words; only a finger's drag counts, never the card following the caret, and a press held for text selection or a sideways swipe to the next card is no pull (`KeyboardDown.kt`).
The focus then returns to the workspace, so its keys keep working.
The shown card reads its thread once the computer is in reach, again each time it comes back.
A card is read once its body drew while it was shown at rest with the app in front, or once it rests on a phone whose WebView cannot draw a body; a card a press or a swipe passes before it draws was never read.
A body kept while another tab showed hands back what it drew as its page takes it, so it counts as drawn again at once.
A read card's sighting goes once the computer is in reach and counts at once, so the card leaves the new count before the computer's mark comes back; one the computer did not take leaves the card new with no notice and goes again the next time the computer comes back in reach (`PhoneSession.markSeen`), as on the iPhone (`docs/ios.md`, "Changes show at the tap").
"N new" sits beside the pager, outside the chevrons' centred group so they never move under a finger, and counts the new cards besides the shown one (`PhoneNewWalk`).
Each press shows the first new card in the stack's order that it has not shown or left, and once it has shown them all it goes away, whether or not their sightings reached the computer, rather than going round again; before it goes, it comes back once to each card it passed before that card read; a card update that arrives later is new to it again.
The walk starts over, as the row's place does, when Home's row is built again, such as after another tab showed on a compact window.
When the shown card leaves the row, an unread card comes up first, else the card after it, else the one before it, by the Mac's rule (`PhoneCardDeparture`).
A closed card the computer opens again (`inf:cards:show-past`, heard as `past_card_shown`), or one a task record opens ("Tasks, Activity and the record"), is read with `inf:cards:past` into `PhoneSession.pastCards` and then shown, standing alone on Home, read-only, as the iPhone's past card does (`PastCard.kt`): the Past mark, how it ended and when, the answers and the words its closing choice sent, its thread as it closed, and its choices with no press, the one chosen drawn with an accent edge.
It has no reply field and is not marked seen; its minus is Hide, which gives the row back on the card it covered, and it also goes once another card is shown or the stack holds it again.
A window made again, as for a new appearance or language, keeps it, or keeps it hidden.
A message sent while it stands names it as `pastCardId`.
A card's pictures, project fonts, recordings, sound clips and proof logs come through the pinned connection by their minted names alone, as the iPhone's `CardAssets` reads them (`PhoneCardAssets`); any other address a body asks for loads nothing.
A read waits until the computer is in reach and asks again after a reconnect, so a card drawn before its pictures could be read still shows them.
A recording or clip arrives in 1 MB pieces up to 16 MB, any other file up to 8 MB, and a body keeps up to 32 MB of what it read, in memory only.
A body's `inf.data(src)` reaches native code only for a data file the body names; native code checks the minted name again and reads the computer's copy as text, up to 8 MB, each time it is asked (`inf:cards:data`, `docs/card-authoring.md`, "Data by reference").
A card's own script reads live what its crewmate declared, as on the iPhone (`docs/ui-plugins.md`, "A card's reads"): native code grants the card's `reads` and `sql` to its body only while the card is neither past nor ended, and never to a cover (the kit's `PhoneCardReads`).
The page's `ask` goes to the computer only on a read's channel (`PhonePanelRequest.cardReads`) through `PhoneSession.panelAsk`, and while the body grants any read it hears the session's pushes and reloads (`PhoneSession.hearReads`), so it redraws as the record changes.
A card its author ended keeps its offer, so its body stays, shown or beside the shown card: each read it no longer grants ends with `read_not_declared` and the body keeps what it drew; a past card's body is granted nothing.
A tap on a picture or a diagram opens it full screen in a web view with no script and no message listener: fitted, a pinch up to eight times fitted, a double-tap to its own size centred where tapped and back, and Done, a swipe down while fitted, Back or Escape to close; a diagram carries the bundled faces it names inside it.
A part that opens live, such as the architecture map, opens instead in a full-screen cover titled Card diagram (`CardDiagramCover`, INF-3881): in the card one finger on the map scrolls the card, and a tap on it or on its Full screen asks for the cover with where the map stands.
The cover is a second host of the same body, with no choices, draft or sound, opened at that place with its frame filling the cover; a drag moves the map, a pinch zooms and a tap chooses a box, and Done, Back or Escape hands the last place back to the card's map, which goes there.
The cover and its last place are kept in the activity's saved state, so turning the phone or a change to dark rebuilds the cover where its part stood instead of closing it.
The card's body under the cover is drawn again then too, and a place handed back before that body is ready waits for it: the card body keeps it until its page mounts, and the page until the body first draws (`cardHost.ts`), since the bridge finds the part only once the body is in.
A recording plays in its sheet with Android's media player from memory, writing nothing to disk.
A sound clip plays in the strip under the body (Play, Pause or Replay, a seek slider and the time), pauses when the app leaves the screen, and stops when its card leaves the front or can no longer be answered.
A proof log opens in a sheet of its own, in the mono face and selectable, drawn in blocks of whole lines so a half-megabyte log scrolls.
Home says Out of reach and Catching up as the iPhone does, and gives one soft haptic when the computer accepts a footer choice, a note's button or a reply, or comes back after Out of reach; a choice made inside a card's body plays none.
A trip away keeps the connection for 30 seconds after the app's last window stops (`PhoneSession.AWAY_KEEP_MS`), about the background time iOS gives the iPhone app (`docs/ios.md`, INF-1528), so a short trip comes back in reach on the same connection with what changed meanwhile already read, and a longer one closes it and catches up on the return.
The app counts its windows' starts and stops (`PhoneOnScreen`), since Android can start a window made again, such as a relaunch over the shown one, before the old one stops; only the last stop sends the connection away.

### Tasks, Activity and the record

The bar's strip is Material 3's connected button group: Home, Tasks and Activity, each an icon with its name read aloud.
On a compact window the strip switches the screen; on a wide one (`PhoneLayout.wide`) Home stays on the right and a sidebar on the left holds Tasks or Activity.
Tasks draws the kit's `PhoneTaskList` sections with their marks, words and wait lines, a search that also reads older closed work from the computer, and the tag row; Backlog and Done fold.
An urgent, high or low open or active task adds the Mac's priority mark between the status mark and the key (`TaskPriorityMark`, read by `PhoneTaskList.priority` as the Mac's `taskPriorityMarkOf` reads it), and its word ends the row's spoken label.
The board follows the computer's deltas (`PhoneBoard.applying`) and reads it whole again past a gap; closed rows are read only when Done is opened, a search runs or a closed task's key is pressed.
Pressing a row follows `PhoneBoard.opening`: a card waiting on the captain comes forward on Home, otherwise the task's record opens.
A row's Start sits on it as on the Mac (`PhoneRowMoves.rowStart`), and a long press, or the keyboard's context-menu key, offers the Mac's row moves (`PhoneRowMoves.longPress`), asking first where the Mac asks.
Start and Continue show at the tap and go back if the computer refuses them; every other move follows the board, and a refusal says why.
The record draws `PhoneRecord`'s bar, status, attention, facts and tabs: Info, Timeline, Cards, Files, Activity and Crewmate.
Its top row is the Mac's status pill, then the pill's reason, the priority mark of an urgent, high or low open or active task named by its word, and the key.
Timeline draws the detail read's `time` (`PhoneTaskTime`) as the iPhone's does: one row per lane on one shared track with its total, and a press on a lane lists its stretches; a home that sends no `time` shows no Timeline tab.
Info folds the captain's words, why the task was filed and why it has no plan under the goal, shows its tags, and closes the crewmate, branch and policies in a More row.
Its bar offers Drop, Dismiss and the next step (Start, Try again, Continue, Start again, Show the card or Done), and the Crewmate tab shows the transcript, Stop and the Steer box with photos; a steer's sent pictures and files show under its words.
A steer shows at the end of the transcript marked Sending… as its draft clears (`PhoneIntentFold.crew`), until the transcript read carries it, as the iPhone's does.
The Crewmate tab opens at its end and follows it while the reader stays there, keeping the newest line in sight as the keyboard shortens the record, and stays where the reader scrolled otherwise; the other tabs open at their top.
Predictive back draws the record following the gesture and closes it when the gesture commits.
A press of a Back key, on the navigation bar or a keyboard, closes the record when the key is let go and leaves the app open, however long it was held.
A record opened from Tasks takes the list's place, and the list comes back as it was, as the iPhone's does under its record: its open groups, its search's words and tag, and its place, which it also keeps while another tab shows (`PhoneWorkspace` keeps them in a `SaveableStateHolder`); only the search's button or Ctrl+Shift+F puts the keyboard in the search.
Cards lists every card the task showed, newest first, as the iPhone's record does: an open card's row shows it on Home, one put aside comes back first, and a closed one's row reads it again and opens it on Home as a past card ("Home").
Files shows when the task's cards carry any, with their count (`PhoneTaskFiles.list`, as the Mac's `TaskFilesView` lists them): one group per card, newest first, under a link that shows that card on Home as its Cards row does; a group's files are its card's rows with Open, its pictures and recordings thumbnails that open the picture viewer or play, the viewer paging every picture of the list, and its sound clips rows whose Listen plays in a strip that stops when another tab shows.
Activity lists the computer's lines, newest at the bottom, follows new lines while the reader is at the bottom, and opens a line's summary or its task's record.
The project filter (`PhoneProjectFocus`) narrows Tasks, Activity and Home's cards to one project, lights that project's crew in the scene and dims the rest, is saved on the phone per computer, and says how many tasks wait elsewhere.
A card that arrives while the app is open raises the iPhone's new-card notice once the computer's Notifications switch reads on (`PhoneSession.notice`): a pill at the top of a compact window's Tasks and Activity, under the reach line and the focus row, with New card and the card's title.
Its tap, or Enter once Tab reaches it, opens the card on Home, letting a card the project filter holds back through until the focus changes, as a Tasks row's card does, and a swipe up or to the side dismisses it.
The first read after joining or a reload learns the cards without announcing them, a card put aside is not news, and the notice stays until its card is read on Home, the pill is tapped or swiped, or the connection stops; Home and a wide window show no pill.

### The message box and the Conversation

The message box floats over Home with the last two rounds above it, the older one dimmed and fading once the newest round is complete: a completed reply, or any card round; while a card is on the stage only the newest round shows, as on the iPhone.
As on the iPhone (`docs/ios.md`, "Talk and tasks"), a round is a message, the captain's press of a card's own button or a line typed under a card: the session reads the newest two from the computer's paged conversation (`inf:conversation:thread`, limit 2) on reach, when the cards, a card's thread or the last turn change, and when the project focus moves, and takes each message's reply line from the last turn (`PhoneSession.stripRounds`, `PhoneConversation.strip`); a computer that refuses the read gets the last turn's two messages.
A round's bubble reads as the iPhone's and the Mac's (`docs/composer.md`, "The last turn"): a message that sent only pictures reads "A picture", and one that sent only files names its first file.
A card round is one row, clear of the first mate's 24 dp mark column: the card mark and title, 8 dp, then Chose “…” or the typed words in the bubble, which keeps up to 55% of the row; while the first mate works on a newest card round that was no message, its ember mark stands in that column with no words.
Home's stage draws above the message box, so a round's touch area, which Android widens to 48 dp, never takes the bottom of the card pager's own.
On a phone on its side the message box draws no rounds, as an iPhone on its side shows none, so the card keeps the little height there is.
It sends the words and up to the picture budget's photos, from the system Photo Picker or pasted, as JPEG of at most 2,048 px with 12 MB a set (`PhonePictureBudget.SET_BYTES`) rather than the iPhone's 25 MB: a message goes as one frame, and OkHttp closes the socket rather than send more than 16 MiB (`PhoneSocket.MOST_BYTES`), so a longer message is refused before it is sent and stays in the box.
The app asks for Android's large heap, since encoding such a frame holds several copies of it at once; dictation is the keyboard's own.
A paste, from the box's menu, Ctrl+V or the keyboard's own clipboard, adds each copied picture that carries no words as one more photo, weighed by the same budget, and pastes the rest as words, as the iPhone's box does; a picture dropped on the box or sent by the keyboard joins the photos the same way, and a computer that lets the phone only read takes words alone.
The words and photos stay while Tasks or Activity is shown and when Android makes the window again, for a turn on its side, a new appearance or a new language: the words and an Edit's mark in its saved state and the photos retained in memory (`MessageDraft`), since a photo can pass what saved state holds, so only the process ending lets them go.
A message is shown at the tap and comes back into the box when the computer refuses it.
The newest message may be taken back for its first minute by the Mac's rules, as on the iPhone (`docs/ios.md`, "Talk and tasks"; `docs/task-capture.md`, "Taking back a message"), once the computer lists `take-back-message` and while changes are on (`PhoneSession.canTakeBack`, `PhoneTakeBack` in the kit).
While it may, a revert icon with no words of its own stands just left of its bubble in a 44 by 32 dp touch area, labeled Revert your last message, and a long press on the bubble, or the context-menu key or Shift+F10 on its round, offers Revert your last message and Edit your last message; both leave when the minute ends, and never stand on the older round, a card round or a message still sending.
Revert sends `inf:conversation:take-back` and the round reads Reverted at the tap (`PhoneIntent.Kind.TakeBack`, folded over the last turn by `PhoneIntentFold.lastTurn`), settling on the last turn the phone then reads again, since no push follows; a refusal takes it back and says why.
Edit puts the message's words in the box, in front of anything typed and with the cursor after them, marked Replaces your last message with a cross that drops the mark and keeps the words, so the next send goes as a new message; an emptied box drops the mark too, and a mark already shown stays past the minute until that message is no longer the newest or is taken back (`PhoneTakeBack.replaces`).
The send carries `replaces` (`PhoneSession.replace`), so the computer takes the old message back as it keeps the new one, and the strip shows the old one Reverted under the new one at the tap.
A message taken back reads Reverted before its faint bubble, its words struck, on the strip and in the Conversation, where a replacement folds the words it replaced under Edited.
A message names the computer's card shown on Home as `visibleCardId`, a hint and never its topic, as the iPhone's does (`docs/ios.md`, "Talk and tasks"; `PhoneMessageHint`); a panel's own card names nothing.
While a task's record shows beside Home on a wide window, the message names that task as `taskId` instead, the task a related key opened in the record included, and no card goes.
On a computer that lets the phone only read, the box sends plain words to a home that hears messages while reading, and stays closed otherwise.
Pressing the rounds opens the Conversation sheet: Everything reads the computer's pages of 30 rounds oldest first, with day and time marks, and Cards lists the cards waiting on the captain and those they answered.
While it is open it reads its newest page again each time the session reads a newest page for the message area unlike the one it held (`PhoneSession.conversationRevision`, the iPhone's `conversationRevision`), so a card answered meanwhile shows there.
A computer from before the Conversation answers no read, so the last turn stands in and the sheet says so.
The pictures and files the captain sent show under their words in the Conversation, a card's thread and a steer (`SentRows`, `docs/composer.md`, "Pictures you sent" and "Files you sent"): each picture is read small with `inf:pictures:sent` once its row draws, and again each time contact comes back In reach (`PhoneSession.reachCount`) for a picture whose read failed; a read a reconnect cuts off is asked again on the next reach, as a card's own files are, even when the reach line never left In reach; a press opens the picture viewer titled Pictures you sent, which reads each picture in full only while it is open and pages the pictures read when it opened, so one read later joins the next time it opens; a copy that is gone draws a dashed tile that says so once the viewer closes, and a paste is a row named Pasted text with its size, never its words.

### Files on a card

A card draws its latest version's files for the captain (`docs/card-authoring.md`, "Files for the captain") as the iPhone does (`docs/ios.md`, "Files on a card"; `CardFileRows`): the micro label, the name in mono and its size, folding at five files into three rows and a counting row with Show all and Show fewer, and no Save all; a reference's `kind` is the desktop's, which the phone ignores (`card-file-kind`).
A past card draws them too.
Open reads the file a piece of 1 MB at a time through `inf:cards:file`, with a progress bar and Cancel, and a folded list keeps the row of a file still opening; each piece and the whole file are checked against the card's size and sha256, and a mismatch, a refusal or Cancel removes everything written, the row saying why in the refusal's own words (`PhoneCardFileFetch`, `PhoneCardFileOpening`).
The copy waits in a folder of its own inside `card-files` in the app's private cache (`PhoneCardFileStore`) and is shown through the app's FileProvider with a read grant, in the app that views its type or, where none does, the share sheet (`CardFileViewer`).
The viewer is started for a result, so its return removes the copy.
The share sheet's close sends the app no signal it can trust, since it starts through launchers that answer, pause and refocus the app before it shows, so its copy stays until the next open or until the rows go, and the rows are free again at once.
A card revised, answered or removed while its viewer shows finishes the viewer and removes the copy, the share sheet staying until the person closes it, and each start of the app removes the whole folder.

### Panels

The captain's panels show on a fourth tab, Panels, by the iPhone's rules (`docs/ios.md`, "Panels"): the same panels in the same order, the computer's own panels with Tasks and Activity left out, the header row with its title in capitals, owner word, status mark, header buttons and fold kept per computer, a self-deciding panel counted once it says it shows, the tab leaving with its last panel, and a panel's own cards on Home after the computer's (`PanelsModel`, `PanelsColumn`; the kit's `PhonePanels`, `PhonePanelCards`).
Each panel is one System WebView (`PanelPage`) holding the trusted parent page that runs only the generated `PanelHost.generated.js`, which frames the panel's own code in a sandboxed frame at its own host.
A System WebView frame at a custom scheme runs no module script, so Android serves each host the iPhone names `app-frame://<host>/` at `https://<host>.appassets.androidplatform.net/` instead, through the WebView's request interception and never the network; the page is told that site and maps the panel's addresses, its import map, pins and frame policy there.
Every other address answers not found, the WebView reads no file and no content address, and only the panel's own frame may navigate, to its own host.
The parent page reaches native code only through a web message listener (`WebViewCompat.addWebMessageListener`) limited to the page's own origin and its main frame, never a JavaScript interface, and native code passes an ask to the computer only on the channels `PhonePanelGate` allows: the iPhone's `PhonePanelRequest` list, an ask that names a panel naming this one, `inf:plugins:settings:change` only for a panel handed a setting, and task moves only for a panel that moves tasks; the channels native code asks for itself, `inf:plugins:kept-file` among them, are refused to the page.
A phone whose System WebView cannot carry web messages draws no panel, so the tab never shows there, as it draws no card body.
Every WebView of the app shares one renderer process, and every page's client claims its end (`WebRenderer`), so a renderer Android ends never ends the app: a panel's page is drawn afresh as a page that stopped answering is, and card bodies and pictures are drawn afresh at once.
A panel as tall as its drawing counts toward the GPU's limit on the frost as a card body does ("Floating surfaces").
A panel's taps point at the phone's own things as on the iPhone; Android's Settings has Appearance, Integrations and Devices as its section pages, so `openSettings` opens the list for `general`, Appearance, Integrations while the computer's Google row shows, or Devices while its row shows, and any other section, Automation included, or a page whose row is hidden, opens nothing and answers false.

### Files a panel shows

A panel's `files.show` opens a kept file as the iPhone's does (`docs/ios.md`, "Files a panel shows"): native code reads it through `inf:plugins:kept-file` a piece of 1 MB at a time, the first piece naming the file the panel asked for, each piece and the whole file checked against its size and sha256 (`PhonePanelKeptFile`, `PhoneCardFileOpening.startKept`).
The strip under the panel, or under its card on Home, shows Waiting for your computer with Cancel, then the file's row with how much arrived, a progress bar and Cancel, and a refusal or mismatch in the computer's own words; the copy is kept, shown and removed as a card's file's is ("Files on a card").

### Settings

Settings opens from the bar's leading button: your computers with Leave and Forget and Add another computer ("Several computers"), Appearance, Notifications ("Card alerts"), Integrations once the computer in use answered its connections, Devices while the computer offers Secrets approvals ("Secrets approvals"), and General, with the app's version and that computer's own update under it.
General ends with **Privacy policy** (`phoneSettingsPrivacy`), which opens the published policy (`PhoneContract.privacyPolicyPage`) in the phone's browser, as the iPhone's General does (`docs/ios.md`, "Native shell and component ownership"); Google Play's Privacy policy declaration asks for that link inside the app as well as on the listing.
Appearance offers Device, Dark, Light, the built-in color themes and the computer's own themes, set on this phone only.
Above them it shows the computer's own Group crew animation by project switch, as the computer's Appearance does, once the computer reads that switch (`crew-grouping`) and two projects of the person's own are on its board, or once it is on; turning it changes the computer's setting with `inf:settings:crew-grouping:set`, so the computer's scene and every phone's follow, and a computer that cannot group the crew leaves it out and groups by computer.
Text size follows the system font scale into cards through `text-scale`, and the language is Android's per-app language on Android 13 and later and the phone's language before that.
Appearance's Language row names the language the app speaks in that language's own name (`English`, `日本語`, `العربية`), as the iPhone's does, and opens the app's own language page in Android's Settings, or the phone's languages before Android 13.
The name is the catalog language Android picked the app's words from, so a phone language the catalog lacks reads `English` (`docs/android-build.md`, "Words").

#### Google in Settings

Settings → Integrations has the computer's Google row, the iPhone's (`docs/ios.md`, "Google in Settings"): who is signed in there, the person's own client set up from its file, Google's notice before anything is asked, Sign in, the client's states with Google Cloud's steps, and Sign out (`PhoneGoogle`, `GoogleSection.kt`).
The sign-in runs on the computer and its keys stay there.
On `inf:app:sign-in-page` the phone listens on the same port of its own loopback address (`PhoneSignInReturnListener`) and opens the page in a Custom Tab, the phone's own browser over the app, since Google refuses its sign-in in an app's own web view; a phone with no browser that offers Custom Tabs opens it in the browser it has.
The listener passes only GET, as its path, to `inf:integrations:sign-in-return` and answers the browser with the page the computer said; when it cannot listen, or the return could not reach the computer, the row asks for the address the browser ended on.
The browser sends the app away, so while a sign-in waits the session keeps its connection past its away wait (`holdsWhileAway`), until the computer stops waiting for the browser after 15 minutes (`SIGN_IN_WAIT_MS`, carried as `PhoneGoogleWords.signInWaitMs`); the row stops waiting then too, since a computer that restarted never says the sign-in ended.
The row belongs to the joined session in `PhoneHome`, not to a window, so a waiting sign-in outlives a rotation or theme change that makes the window again.
Back from Google Cloud the app's next resume asks the computer to check Google again, as the iPhone's scene does.

#### Updating the computer

Settings → General shows Infinitary on the computer, with where its update stands and Update or Update later, and the line under the message box shows the same while the versions differ, an update moves or the last one failed, as on the iPhone (`docs/ios.md`, "Updating the computer"; `PhoneHomeUpdate`, `HomeUpdateControls.kt`).
Update asks first, naming the running work that finishes before the restart; a phone that only reads still sends Update and Update later.

### Card alerts

A new card or reply on a kept computer reaches the phone as an alert while the app is closed, sealed end to end as the iPhone's card pushes are (`docs/phone-push.md`, "An Android phone"; `docs/ios.md`, "Card pushes").
The app carries `firebase-messaging` alone, with no Analytics: its public Firebase config is in `res/values/firebase.xml`, as the google-services plugin would write it, so Firebase starts with no network call, and FCM starts only once the person turns alerts on (`firebase_messaging_auto_init_enabled` is off).
The config's API key is restricted to the app's package with the committed debug keystore's certificate (`android/app/debug.keystore`) and each certificate Play App Signing lists ("The one-time Play setup", step 7), and to the Firebase Installations and FCM registration APIs; a build signed under any other certificate gets no FCM token.

- **The ask.**
  The first welcome from a computer that takes alerts shows one sentence, naming Google as the relay's way to the phone; Turn on then asks Android's own question on Android 13 and later, once.
  Not now stays until Settings' Turn on.
- **The registration.**
  `PhonePushes` keeps one FCM token and the relay's grant for every kept computer, and a sealing key of its own for each; each welcome hands that computer `inf:devices:push` with `service: "fcm"` only when its hello lists `phone-push-fcm`, and null while alerts are off.
  A new token asks the relay for a grant, which arrives through FCM, and each kept computer gets a renew letter; leaving or forgetting a computer writes it a stop letter, and forgetting the last gives up the token.
  The keys, token and grant are kept in one file in the no-backup folder, sealed under an AES key Android Keystore makes and never lets out (`CardAlertStore`).
- **An alert.**
  `CardAlertService` opens each data message with each kept computer's key and posts the card's title and words on the one Cards channel, naming the computer under the title while the phone keeps more than one; a card push no kept key opens posts "A card is ready", and nothing makes a network call.
  Nothing is posted while the app is in front with that computer in reach, since Home shows the card; a tap shows that computer and opens the card.
  A withdrawal cancels the alerts of the pushes it names, and each welcome, and each change to the shown computer's cards, cancels its alerts for cards seen or gone.
- **Dropped messages.**
  FCM keeps at most 100 messages for a phone it cannot reach and then drops them all, card pushes and withdrawals alike, and the relay keeps each withdrawal a day, so they count toward that limit; `onDeletedMessages` schedules a job that reads each kept computer afresh once a network is there, cancels its alerts for cards no longer due, and posts one for each due card that shows none.
- **Without Google Play services.**
  The app works, alerts stay off, and Settings says they need Google Play services.
  Alerts through UnifiedPush, for phones without Google Play services, are a later part open to contributors.

Settings' Notifications says whether alerts are on for the computer shown, offers Turn on or Android's own notification settings for the app, and names a computer whose hello lacks `phone-push-fcm` for an update.
The `push` part (`PushJourney`) joins the test home, turns alerts on, reads the kept record back through a fresh `CardAlertStore`, hands the app the stand-in relay's FCM messages as FCM's service would, sees no alert while Home shows that computer, sees a withdrawal cancel only the seen card's alert, opens the other alert's card and relaunches with no second ask; every other journey leaves alerts out (`CardAlerts.isolated`), as the iPhone's isolated checks do, and the benchmarks' join answers Not now; `PhonePushesTest` checks opening, withdrawing, the registration, letters and the resync against the computer's own sealed fixtures.

### Secrets approvals

The phone approves secret uses as the iPhone does (`docs/secrets.md`, "Remote decisions"; `docs/ios.md`, "Settings").
Its approval key is a P-256 key in Android Keystore, made for this one purpose, in StrongBox where the phone has it and its trusted environment otherwise, with a small record of the device's id and the key's alias in the app's private preferences, which no backup carries; one key serves every computer (`ApprovalStore.kt`).
Each signature needs the person now: a Class 3 fingerprint or face, or the screen lock, through androidx.biometric's prompt, one prompt per decision.
Android 10 cannot tie the screen lock to one signature, so there the key signs only within a few seconds of the screen lock's own question, asked for that decision.
A phone with no screen lock keeps no key and says to set one; removing the screen lock makes Android drop the key, and turning approvals on again offers a new one.
Settings → Devices, shown while the computer's Secrets are set up and open, holds the Approves secret uses switch, the eight-digit code to compare with the computer's card, or that this phone can allow uses; turning it off is the computer's, so the phone says where.
The enrollment card's Confirm stays the computer's: the phone says to do it there and sends nothing (`PhoneSecrets.onComputer`).
On a use's card the phone keeps Only this time, Not now and Allow for this task, signs every row its press did not read unticked in `infinitary-secrets-decision/2`, and a cancelled prompt leaves the use waiting with a line saying nothing was confirmed.
An ask to keep a secret draws one masked field per secret on the card's face, and a bring card one tick row per secret, sending only the pass and the ticked ids; a bring that hands kept keys to its program is signed as an Only this time is (`PhoneSecretAsk.kt`, `PhoneSecretBring.kt`).
The phone lists `secrets-ask` and `secrets-bring` in its hello, so the computer keeps Save and Bring into Secrets on its cards.
The `cards-secret` part (`CardsSecretJourney`) keeps a secret from a stale and then a fresh ask, after Chat turns the ask to its back with the caret in the back's field and a reply shows in the back's thread, `cards-secret-bring` (`CardsSecretBringJourney`) ticks and brings one row and ends a `.env` read without bringing, and `secrets-approvals` (`SecretsApprovalsJourney`) turns approvals on, compares the code, allows one use with the emulator's screen lock PIN, refuses one, cancels the prompt and allows three rows with one press, all against the test home's real Secrets; the kit's `ApprovalTest` checks the Kotlin `PhoneDecision` bytes against the iPhone's signed fixtures.

### Take over

Out of reach, Your computer offers Take over with each computer that keeps a copy of the record, as the welcome lists them, read live over that computer's own `/phone` link pinned to its key (`inf:standby:offer`), as on the iPhone (`docs/devices.md`, "Taking over from a phone"; `TakeOverSection.kt`, `PhoneTakeOver.kt`).
Take over asks once in place, then the fingerprint, face or screen lock, and sends `inf:standby:take-over`; the phone then finds the home on that computer with no new code.
The `take-over` part (`TakeOverJourney`) starts a standby with `tests/helpers/phoneTakeOver.ts`, stops the home, takes over and checks the phone is live at the new home while the old one and a second new one are refused; the journey runner forwards each port the standby lists in `standby-state` while the class runs.

### Keyboard

| Keys | Does |
| --- | --- |
| Ctrl+1, Ctrl+2, Ctrl+3 | Home, Tasks, Activity |
| Ctrl+4 | Panels, while the computer has one to show |
| Ctrl+Shift+F | Search Tasks |
| Ctrl+Shift+C on Home's crew scene | Browse the crew: Tab selects each crewmate in turn, Space opens its summary, Escape stops |
| Ctrl+Shift+P | The project filter, on its checked row: the arrows move and Enter picks |
| Ctrl+Shift+] and Ctrl+Shift+[ | The next and previous card on Home, going round past either end; held, each turns one card |
| Ctrl+, | Settings |
| Ctrl+I | Your computer: the arrows move among the kept computers and Enter shows one |
| Ctrl+J, Ctrl+Shift+J | The shown card's next or previous question, with focus on it so its keys answer it |
| Ctrl+Enter | Send the message box or the Steer box |
| Ctrl+backslash | Turn the shown card over to its thread, or back to its face |
| Ctrl+C in the Crewmate tab | Stop |
| Context-menu key on a row | Open record, Pin and the row's moves |
| Arrow keys on the theme tiles | Pick a theme |
| Arrow keys, + and -, 0 on the crew scene | Pan, zoom, and back to the opening size |
| Escape | Close the record or the sheet on top |

The Meta key works in place of Ctrl, except for Stop, and every control is reached with Tab and pressed with Enter or Space.
The shortcuts keep working after the control holding the focus goes away, such as the Tasks search after Close search or Escape: Compose then focuses nothing, so the workspace takes the focus back (`PhoneWorkspace.kt`), while an open record keeps its own.
A tap in a card's body gives its page the focus, and on a touch screen a body drawn again, as when one of a run card's rows leaves, hands it to no field: Compose would otherwise search down from the page it is removing and focus the reply field, opening the keyboard with nothing pressed (`focusLeavesPageOnPress`).
A press on a field still takes the focus, and a hardware keyboard's arrow keys, which leave touch mode first, still move it out of the page.

### The crew scene

The crew scene draws on its own `SurfaceView` with its own render thread and `Choreographer` clock, so a slow scene frame never stalls a swipe or a tap on the Compose screens.
Its painters port the iPhone's (`PhoneCharacter`, `PhoneCrewPainter`, `Character*`, `PhoneScene*`) and keep replaying the desktop's traces from `generate-phone-scene.ts`.
A GLES 3.0 pen ports the iPhone's GPU pen and its shaders, and an `android.graphics.Canvas` pen is its reference; the two agree on at least 99.5% of pixels within 4/255, as on the iPhone.
The scene asks for its frame rate with `Surface.setFrameRate`, reports its work to an ADPF performance hint session on Android 12 and later, and reads the thermal headroom on Android 11 and later, or the thermal status on Android 10 and on a phone that gives no headroom forecast.
Home shows the scene under the whole window while no card is on its stage, as the iPhone does; `SceneRenderer` owns the thread, `CrewSceneHost` keeps it for as long as Home lives, and `SceneRendererThreadTest` holds that a stalled main thread never stops it.
The first second after the surface arrives is never judged late, while the pen builds its programs, and neither is the first frame after the scene rested.
The first mate's state reaches accessibility as the iPhone's does: idle or working once the computer has said which, and Activity unknown until it has, such as on an older computer that sends no scene state.
Each crewmate and program the last frame drew is a part a person can press, this computer's and another's: a tap finds the one the frame on screen drew under the finger as it landed, and while an accessibility service listens each also stands as a button named by its key and title and read with its state (`crew-task-<id>`), refreshed ten times a second; with none listening, no control is laid out per crewmate.
A press opens the crewmate's summary in a sheet, as the iPhone's `PhoneCrewSummary` (`CrewSummary`): the board row at once, then the task record's own read polled each second, in the desktop's words, with a program's parts counted; a key in it shows that task in the same sheet, and Open task opens the task's record over Home, or in the sidebar on a wide window.
While a summary is open the scene stands still, its brackets on the crewmate, and the scene lights that crewmate's project.
With more than one group on the scene each computer's name sits under its formation, Activity unknown under one out of reach, and a press on the name lists that computer's crew.
A pinch shows more of the scene and stops at the opening size, and Ctrl+Shift+C browses the crew from the keyboard, as Shift-Command-C does on the iPhone ("Keyboard").
As on the iPhone, the first character a person sees after joining greets them, the scene a person's own presses uncover by emptying the stage fidgets once, and every shown character plays the emotes the computer's first mate plays.
The level it settles at is kept in the app's preferences for the next start and handed to the computer's diagnostics where sharing is on (`docs/sharing.md`).

The scene steps through four quality levels by measured frame time and heat, never by a list of phone models.
A level changes softness and smoothness, never the crew's formation, paths or state colors.

| Level | Frame rate | How it draws |
| --- | --- | --- |
| Full | up to 120 Hz | Every effect, as on the iPhone |
| Light | 60 Hz | Glow blurred at half size |
| Lean | 30 Hz | Glow from pre-drawn sprites, no blur passes; Battery Saver caps the scene here |
| Still | one frame | One settled frame, when animations are removed, the scene is hidden or the app is in the background |

It steps down after 3 late frames in 2 seconds, or when the thermal headroom passes 0.75.
It steps up after 20 seconds with no late frame and headroom under 0.5, and each phone starts at the last level it held steady.
A level that held 20 seconds is settled before that moment's step up can move it, so a phone that drops back from each try at the level above still settles at its own.
A frame is late against the level's interval or the display's own current one, whichever is longer, so a fast display held at 60 Hz does not step Full down.
These thresholds are starting values that the emulator tiers tune.

### Floating surfaces

The iPhone draws Liquid Glass on four surfaces: the top strip, the floating message box, the notices (a change taken back and a new card) and sheets.
On Android those four are frosted, blurred and tinted, on Android 12 and later while the scene holds Full or Light; everywhere else, and whenever Android turns window blur off, they draw the solid panel the iPhone draws before iOS 26 (the captain's glass answer on INF-10335).
The strip, the message box and the notices blur the screen under them with Haze; a sheet blurs what lies behind its window with Android's window blur.
A view cannot blur a `SurfaceView`'s pixels, so over the crew scene the scene's own pen blurs and tints the region under each floating surface, which then draws only its border.
Home and Panels also draw the solid panel while they keep a card body or a panel's page taller than the GPU's largest texture (`PhoneGpu`): the frost draws the screen under it in an offscreen layer, where Android cannot fit such a WebView and ends the app.
Both looks are pictured in the checks.
The app keeps Infinitary's own tokens, fonts and color themes and does not use Dynamic Color; the design skill's `components/devices/PhoneView.prompt.md` gains an Android section before the first screen is built.

## Quality without a phone of our own

The crew owns no Android phone, so the app's quality rests on emulators and Google Play's free pre-launch report (the captain's devices answer on INF-10335).
No paid cloud phone lab runs; adding one waits for a new answer from the captain.

1. **Logic tests** run on the JVM and replay the iPhone kit's fixtures and the Android outputs of the phone generators, on every Android change.
2. **Screen pictures** are taken with Roborazzi in light and dark, in Arabic, at 200% font size, and at compact, wide and folded sizes, on every Android change; they are the before and after pictures each changed view needs (`docs/testing.md`, "Capturing pictures of a change").
3. **Emulator journeys** drive whole flows with Compose UI tests against a disposable desktop home launched through `tests/e2e/launch.ts`, on request, dealt into jobs by the parts a change reaches.
4. **Emulator tiers** stand in for a low, mid, high, foldable and tablet phone by memory, screen size and refresh rate, and hold the scene to its level and frame budget; an emulator draws with neither a real phone's graphics driver nor its heat, so these budgets catch regressions, not every phone's behavior.
5. **Play's pre-launch report** installs every uploaded build on Google's own phones and reports crashes, ANRs, accessibility warnings and screenshots.
6. **The closed test** brings people from issue #201 onto the app from Phase 1, and Android vitals report their crash and ANR rates.

## CI and releases

The Android lane is `android.yml` on GitHub's free `ubuntu-24.04` runners: it runs on request and from releases, never on pull requests, as `phone.yml` does.
It takes no time from the phone Macs, and Android jobs never go to their queues.
`android/**` stays out of the desktop's branch check and `main`'s full check, as `ios/**` does.
The swept batch runs the logic tests and pictures when a batch member changes `android/` or a phone generator; journeys stay on request.
How a task requests it and how its journeys are chosen is `docs/testing.md`'s, "The Android check on request".

## Releases on Google Play

`.github/workflows/android-release.yml` is dispatched from merged `main` with a numeric Android `version`, such as `0.1.0`; a dispatch from a branch is refused before anything is built.
Every job runs on GitHub's free `ubuntu-24.04` runners and checks out the commit the dispatch recorded; none takes a Mac.
The version code is the workflow's run number, so every upload has a new one, and Play refuses a version code it already holds.
A rerun of an upload is refused, as `ios-release.yml` refuses one, by the bundle job itself before it lays out the upload key, since rerunning failed jobs keeps the first attempt's request checks.
An upload whose outcome is unknown is never sent again: Play Console's internal track shows what it holds, and a new request uploads under a new version code.
`scripts/android-release.ts` runs each step.

An upload runs four jobs in order, each only after the one before passed:

1. **Android checks.**
   The whole Android lane, `android.yml`, at the recorded commit, with every emulator journey part.
2. **The bundle.**
   `:app:bundleRelease` builds the release app bundle with R8 in full mode and resource shrinking, and with the Baseline Profiles the libraries ship, such as Compose's, and the app's own once it writes one.
   The build signs it with the upload key, and a check refuses a bundle that `jarsigner` does not verify, or one without a Baseline Profile or the R8 mapping Play needs to read its crash reports.
   Gradle Play Publisher then uploads it to Play's internal track through the service account.
   The signed bundle is kept as the run's artifact for 14 days; it holds no secret.
3. **The internal track.**
   The job reads Play's internal track back and passes only when it holds the build's version code in a completed release.
   Play offers no API for the pre-launch report, so the run's summary says where to read it: Play Console, Test and release, Pre-launch report, about an hour after the upload.
4. **The tag.**
   The build's source commit is tagged `android-v<version>`, apart from the desktop's `v<version>` and the iPhone's `phone-v<version>`, as "The phone's tag" in `docs/ios.md` says; it is the only job whose token may write.

Play App Signing holds the key the installed app is signed with, so the upload key only proves that an upload came from this project, and Google can replace a lost one.
The upload key and the service account's key are kept in Infinitary's Secrets and copied to the `android-release` environment, which only `main` may use; only the bundle, internal track and move jobs name it, and the bundle job reads `main`'s Gradle cache without writing one.

A move sends a build the internal track already holds to the closed test (Play's `alpha` track) or to production: dispatch with `move` and `build`, the upload run's number.
Each move asks the captain first, as TestFlight's external groups and the App Store do.
The move job checks the listing, publishes it from `packaging/play-store/` and moves the build in one committed edit; Play reviews the build before testers or people get it.
The closed test's testers are the people from issue #201, as a Google Group the crew makes and adds to the closed track in Play Console in the task's browser, after the captain signs in and on their yes.

A view-breaking desktop release waits for the Android build as well as the iPhone's (`docs/alpha.md`, "The phone goes first").

### The one-time Play setup

The crew does the setup after merge; the captain gives only the sign-ins and the consents each step names.

1. The captain signs in to Play Console and Google Cloud in the task's browser.
2. In Play Console, the crew creates the app **Infinitary** with the package `com.getinfinitary.app`, and accepts Play App Signing on the captain's yes.
3. The crew makes the upload key, a PKCS #12 keystore whose one key has the alias `upload` and the same password as the store, inside an `infinitary-secrets-axi bring` run, which keeps the keystore and its password in Infinitary's Secrets without any agent seeing them.
4. In Google Cloud, the crew makes a service account and keeps its JSON key in Secrets the same way, then invites it in Play Console's Users and permissions for this app only, allowed to release to testing tracks and production and to manage the store presence, since a move publishes the listing.
5. On the repository, the crew creates the `android-release` environment through GitHub's API, allows deployments only from `main`, and sets `ANDROID_UPLOAD_KEYSTORE` (the keystore in base64), `ANDROID_UPLOAD_KEY_PASSWORD` and `PLAY_SERVICE_ACCOUNT_JSON` from Secrets with `infinitary-secrets-axi inject`.
6. Play takes a new app's first bundle only from Play Console: the crew dispatches with `hand_upload`, which builds, checks and keeps the signed bundle without sending it, and uploads that bundle to the internal track in the task's browser.
   Every later upload goes through the workflow.
7. Once Play App Signing holds the app's signing key, the crew downloads its certificates from Play Console's App signing page and adds each one's SHA-1, beside the debug certificate's, to the Firebase Android API key's Android app restriction in Google Cloud's Credentials page, so builds Play signs get FCM tokens ("Card alerts").
   A quantum-ready signing key brings more than one: the deployment certificate, which the Digital Asset Links snippet names, and the hybrid key's classical and post-quantum certificates.

### The listing

`packaging/play-store/` keeps the store listing in the layout Gradle Play Publisher reads: each catalog language's title, short description and full description, and the icon and feature graphic.
`packaging/play-store/README.md` says where each part comes from.
A move refuses a listing with fewer than two phone screenshots; they join the listing with the Phase 1 screens.
Once a production move is live in Play, `GOOGLE_PLAY_PAGE` in `src/shared/sitePages.ts` gets the listing's address, so the desktop's Get the app step and `infinitary link --phone` name Google Play beside the App Store.

## The parity ledger

Every part of the iPhone's check (`PHONE_PARTS` in `scripts/phone-test-plan.ts`) has a row here.
The Android column names the part's Android journey once it exists, or the phase that builds it until then.
A part the iPhone gains adds a row in the same change, and a part the Android app gains replaces its phase with its journey.
If the journey needs a feature another task has not built, keep the phase first in the Android cell, then write `pending` and the owning task's key.
That task adds the passing emulator journey with its feature and replaces the pending entry with the journey's class name.
The ledger is empty when every row names a journey, which is the Phase 3 gate.
A row marked pending names the feature tasks that build what its journey checks; the journey's test class waits on the branch `inf/android-journeys-pending-features` and returns with its feature, in the same change that replaces the row's pending mark with its name.
A journey back without some of its iPhone part's cards names them here with the task that owns them, which brings them back from that branch: `CardQuestionsJourney` waits on INF-12328 for its plan and batch setup cards.

| iPhone part | iPhone test | Android |
| --- | --- | --- |
| `join-read` | `testJoinAndRead` | `JoinAndReadJourney` |
| `join-activity` | `testActivityAndCatchUp` | `JoinActivityJourney` |
| `join-away` | `testAwayLeaveAndRemoved` | `JoinAwayJourney` |
| `task-updates-bottom` | `testTaskListStartAtBottom` | `TaskListStartAtBottomJourney` |
| `task-updates-middle` | `testTaskListStartInMiddle` | `TaskListStartInMiddleJourney` |
| `task-updates-finish` | `testTaskListFamilyFinishes` | `TaskListFamilyFinishesJourney` |
| `task-updates-start` | `testTaskListFamilyStarts` | `TaskListFamilyStartsJourney` |
| `task-updates-finish-middle` | `testTaskListFamilyFinishesInMiddle` | `TaskListFamilyFinishesInMiddleJourney` |
| `task-updates-open-done` | `testTaskListOpensDoneAtBottom` | `TaskListOpensDoneAtBottomJourney` |
| `task-updates-short` | `testTaskListShortListKeepsPosition` | `TaskListShortListKeepsPositionJourney` |
| `task-updates-finish-short` | `testTaskListFamilyFinishesToFit` | `TaskListFamilyFinishesToFitJourney` |
| `talk-drafts` | `testDraftsAcrossHomes` | `TalkDraftsJourney` |
| `cards-merge` | `testMergeCard` | Phase 1, pending INF-11812 |
| `cards-files` | `testCardFiles` | `CardsFilesJourney` |
| `task-files` | `testTaskFiles` | `TaskFilesJourney` |
| `cards-form` | `testCardForm` | `CardsFormJourney` |
| `cards-media` | `testCardMediaAndBody` | `CardsMediaJourney` |
| `address` | `testJoinByAddress` | `AddressJourney` |
| `pick` | `testMenuPickSurvivesAWorkspaceRedraw` | `PickJourney` |
| `cards-revise` | `testRevisionKeepsTheThreadShowing` | Phase 1, pending INF-11812 |
| `cards-top-bar` | `testCardTopBar` | Phase 1, pending INF-11812 |
| `cards-revised-scroll` | `testRevisedCardScrollsToItsChoices` | `CardsRevisedScrollJourney` |
| `project-filter` | `testProjectFilter` | `ProjectFilterJourney` |
| `project-filter-cards` | `testProjectFilterCards` | Phase 1, pending INF-11856 |
| `tasks-rest` | `testTasksRestAtWorkingsEnd` | `TasksRestJourney` |
| `scene-drift` | `testFirstMateStaysWhereDraggedAfterCards` | `SceneDriftJourney` |
| `cards-new` | `testNewCardsWalk` | `CardsNewJourney` |
| `cards-reader` | `testReaderCardUnsafeLine` | `CardsReaderJourney` |
| `cards-edges` | `testCardRowEdges` | `CardsEdgesJourney` |
| `cards-swipe` | `testCardsSwipeToDecide` | Phase 3 |
| `cards-place` | `testThreadKeepsItsPlace` | `CardsPlaceJourney` |
| `cards-notes` | `testCardNotes` | Phase 1, pending INF-11845 |
| `cards-diagram` | `testCardDiagramCover` | `CardsDiagramJourney` |
| `cards-secret` | `testSecretAskKeptFromPhone` | `CardsSecretJourney` |
| `cards-secret-bring` | `testSecretBringFromPhone` | `CardsSecretBringJourney` |
| `cards-drafts` | `testCardDrafts` | Phase 1, pending INF-11845 |
| `cards-run` | `testRunCard` | `CardsRunJourney` |
| `cards-reads` | `testCardLiveReads` | `CardsReadsJourney` |
| `keyboard-pinned` | `testKeyboardOverPinnedCard` | `KeyboardPinnedJourney` |
| `keyboard-scrolling` | `testKeyboardOverScrollingCard` | Phase 1, pending INF-12220 |
| `keyboard-ways-out` | `testKeyboardWaysOut` | Phase 1, pending INF-11812 |
| `body-field` | `testCardBodyFieldKeyboard` | `BodyFieldJourney` |
| `card-questions` | `testCardQuestionSteps` | `CardQuestionsJourney` |
| `google` | `testGoogleSignInAndOut` | `GoogleJourney` |
| `settings-pages` | `testSettingsPages` | Phase 3 |
| `languages` | `testLanguages` | Phase 1 |
| `sample` | `testSample` | `SampleJourney` |
| `panels-files` | `testPanelFiles` | `PanelFilesJourney` |
| `panels` | `testPanelsTab` | `PanelsTabJourney` |
| `fold` | `testLayoutFollowsTheFold` | Phase 3 |
| `take-over` | `testTakeOverFromThePhone` | `TakeOverJourney` |
| `move-reach` | `testMoveReachFromThePhone` | Phase 2 |
| `push` | `testCardPushes` | `PushJourney` |
| `homes` | `testSeveralComputers` | `HomesJourney` |
| `weak-link` | `PhoneWeakLinkTests` (kit tests) | Phase 1, as JVM kit tests |
| `sent-rows` | `testSentPicturesAndFiles` | `SentRowsJourney` |
| `tailscale` | `testTailscaleInApp` | `TailscaleJourney` |
| `talk-tasks` | `testTasksAndSteer` | Phase 1, pending INF-11893, INF-11856 |
| `cards-carried` | `testCardChoiceCarries` | Phase 1, pending INF-11845 |
| `talk-compose` | `testComposeAndSend` | Phase 1, pending INF-11857 |
| `rest` | `testCharacterAndPastChoices` | Phase 1 |

The approved exceptions have no part in `PHONE_PARTS` beyond `sample` and `cards-swipe`: the widget and app shortcuts are checked by their own tests in Phase 3, as `PhoneGlanceTests` and `PhoneShortcutTests` check them on the iPhone.
