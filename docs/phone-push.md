# Card pushes to a phone

How a paired iPhone or iPad hears a card while Infinitary is closed there: the computer seals each card for that phone alone and posts it to Infinitary's relay, which wakes the phone through Apple's push service.
An Android phone is woken the same way through Google's Firebase Cloud Messaging (FCM) ("An Android phone" below).
Only Apple's push service wakes a closed iPhone app, and Apple takes a push for Infinitary only from whoever holds Infinitary's push key, which never ships inside the desktop app.
So the relay holds the key and forwards bytes it cannot read; only the phone's own key opens them.
This page is the computer's half and the shapes the phone and the relay build on (`src/shared/phonePush.ts`); the phone's half is `docs/ios.md`, "Card pushes".

When the administrator sets `disableRemoteAccess`, the computer closes the phone door and refuses `infinitary link`.
It stops sending phone pushes and relay letters; a paired iPhone or iPad sees the computer as out of reach.
An `allowRemoteAccess` list without `phones` stops the pushes and letters and refuses a phone's link and connection, while the phone door stays for a computer's link as long as another network kind is allowed (`docs/managed-policy.md`, "Remote access by kind").

## What the phone hands its computer

A paired phone asks `inf:devices:push` (contract change `phone-push`) with its registration, or null to stop:

| Field | What it is |
| --- | --- |
| `service` | Optional, `apns` or `fcm`: which push service the address belongs to (contract change `phone-push-fcm`). Without it the registration is Apple's, as every one was before; an Android phone names `fcm`. |
| `token` | The phone's push address: from Apple, in lowercase hexadecimal; from FCM, its registration token, 64 to 512 characters of letters, digits, `_`, `:` and `-`. |
| `environment` | `production` for TestFlight and App Store builds, or `development` for builds signed for development, which Apple serves from its sandbox; always `production` with `fcm`. |
| `grant` | The relay's grant for that address and environment: its expiry, a dot and its signature. The computer only passes it on. |
| `key` | The phone's sealing key for this computer: 32 random bytes in base64url, for AES-256-GCM. |
| `withdrawals` | Optional, `true` when the phone removes the notifications a withdrawal names ("Withdrawals" below, contract change `phone-push-withdraw`). The phone sends it only to a computer that lists that change, since an older computer refuses a registration with a field it does not know. |

The phone gets its grant by asking the relay's `POST /v1/register` with its token and environment: the relay answers 202 and sends the grant to that push address as a background push, never in the answer, so only the phone that owns the address can hand it to a computer.
Each registration costs the phone one of Apple's background pushes, which Apple keeps to a few an hour, so the phone registers only when it holds no unexpired grant for its current push address and environment, when its grant nears its 30-day expiry, or when its computer answers that it did not keep the grant.
It hands the registration it holds on each welcome, which costs nothing.
A phone that keeps several computers hands each the same token and grant but a key of its own, so no computer opens another's pushes; the phone tries each key it keeps and names the computer whose key opened a push (`docs/ios.md`, "Card pushes").
It hands them directly only at each computer's own welcome; a computer the phone does not show learns a new grant or push address from the letter the phone leaves it at the relay ("Letters" below).
Nothing changes on the computer: each one holds one registration for the phone, as before.

The computer answers `{ "kept": true }` when it keeps the registration, and `{ "kept": false }` for null or for a grant the relay already refused this run (a 410 or a 403 below): then the phone registers anew and hands the new grant.
The refused grant is remembered only while the computer runs; after a restart it is kept again, the relay refuses it at the next card, and the phone hears `kept: false` at its next welcome.
The token and grant take the relay's own shapes, so the computer refuses a registration the relay would refuse.

A phone withdraws by handing null: the computer forgets its push address, grant and key, answers `{ "kept": false }`, and sends it nothing more until it hands a registration again.
The phone does this whenever notifications for Infinitary are off in its own Settings, checked each time Infinitary opens there, so a phone that turned them off stops its computer sending at its next open rather than only hiding what arrives.
It hands null on each welcome from its computer while they are off, as it hands its registration on each welcome while they are on, so a phone that opens away from its computer's network still stops it sending as soon as it next connects.

The dispatcher answers it only for the paired phone that asks, named by its connection (`answerPhoneAsk`, `src/core/phoneAsks.ts`): the computer's own window, the local door and a paired Mac are refused.
A computer without the change does not list `phone-push` in its welcome, so a phone asks nothing of it and says that computer needs an update.

## Where it is kept

`DevicePairing` keeps each phone's registration through `PairingPushRecords` (`src/core/devices/pairingPushRecords.ts`) in `devices/pushes.json`, `{ "version": 1, "devices": { "<device id>": { "token", "environment", "grant", "key", "at" } } }`, beside the device list, so a list an older app reads is still the list it knows (`docs/devices.md`, "The saved list").
An Android phone's registration is kept in `devices/push-fcm.json`, `{ "version": 1, "devices": { "<device id>": { "token", "grant", "key", "at" } } }`, never in `pushes.json`: an older app reads `pushes.json` strictly and takes only Apple's addresses there, so an FCM token would make it read the whole file as one it cannot.
The file is written once a phone registers through FCM; a phone that moves from one service to the other leaves the file it was in, and a phone in both after a cut-short write is read by its newer stamp.
Which phones take withdrawals is kept in `devices/push-withdrawals.json`, `{ "version": 1, "devices": { "<device id>": <when that registration was handed> } }`, a file of its own: an older app reads `pushes.json` strictly and would read a new field there as a file it cannot read, pushing to no phone.
It is set by each registration and dropped with it: a registration without the flag, null, the relay's refusal and the device's removal.
What each phone's letters leave is kept in `devices/push-letters.json`, `{ "version": 1, "devices": { "<device id>": { "key", "grant", "withdrawals", "read", "at" } } }`, a file of its own for the same reason ("Letters" below).
Which data folder and computer each phone handed its registration to is kept in `devices/push-home.json`, `{ "version": 1, "devices": { "<device id>": { "folder", "computer" } } }`, also a file of its own beside `pushes.json` (`physicalComputerId`, falling back to the computer's hostname, and the canonical path of the `devices/` folder).
A home running in another folder or on another computer — such as a backup, a copied folder, or a home moved to another computer — or with no matching entry sends no card push or withdrawal and reads no letters until the phone connects there and hands its registration again.
The binding stays after a relay refusal so only the joined home reads its kept letter box, and is forgotten with the device or registration: null, Remove, Leave, a stop letter, and a kept key's 30-day lapse each drop it.
It is forgotten with the device: Remove, the phone's Leave, and a removal once the device is back all drop it.
A home move carries the push files together with the list (`RECORD_ROOTS`, `src/core/homeMove/record.ts`) so a move sets them aside and restores them as one; on the new computer, notifications wait for the phone's next connection.
A `pushes.json` or `push-fcm.json` that cannot be read is never written over, and nothing is pushed until it can be; a `push-withdrawals.json` that cannot be read is never written over either, and no withdrawal goes until it can be; a `push-letters.json` that cannot be read is never written over, and no letter is read until it can be; a `push-home.json` that cannot be read is never written over either, and nothing is pushed, no letter is read, and new registrations are refused until it can be.

## When the computer sends

A second `CardNotifier` (`src/core/notifications.ts`) sits beside the Mac's own on the same `inf:cards` broadcast seam (`cardNotifiers`, `src/core/phonePush.ts`), so a phone hears exactly the moments the Mac's notifications show: a new card on the stage, or a card whose author answered the captain's reply.
A body revision, an ended card and the cards found at start are not news.

- It sends only while the Notifications switch (Settings → General) is on.
- It holds each moment while someone is at a computer that shows this first mate, and sends at once when nobody is (`PhoneHold`, `src/core/phoneHold.ts`).
  When the last word that someone is there ends, it sends each held moment as its own push, oldest first, in its card's words at that time; a card held as new and then answered keeps its place as its newer moment.
  It drops a held moment whose card was seen, ended or left the stage, the same test a withdrawal uses (`withdrawable`), and drops every one while the Notifications switch is off.
  Held moments live in memory only, so a first mate that ends forgets them.
- Someone is at a computer while that computer's window program says so (`SomeoneHere`, `src/core/someoneHere.ts`).
  Each program reads its own computer (`Attendance`, `src/main/attendance.ts`): someone is there while no away reason holds (the screen off, locked, the screen saver or another person's session; `docs/ambient-music.md`, "When nobody is at the computer"), the keyboard or mouse was touched in the last five minutes, and the program would show a card there, in a window in front or a notification it posts itself.
  A computer that cannot tell, such as one on Linux or an isolated run, says someone is there exactly while its window is in front.
- The first mate's own program tells it directly where it runs a window.
  The window opened beside a first mate a command started (`docs/run.md`, "The window opened beside it") and a view on another Mac each ask `inf:window:someone-here` on their own connection, at each change and again at each welcome.
  A computer that keeps several first mates says it to each one, through the shown first mate's link and through the link it keeps open to each one not shown, which also says the window is not in front, since it posts that first mate's cards as notifications of its own (`docs/view.md`, "Several first mates").
  The first mate keeps each connection's latest word and forgets it when that connection drops, so a window closed or ended never holds the phone.
  A view does not ask a first mate that does not list the request (`someone-here`, `src/shared/contract-changes/`).
  A window from before the request says only `inf:window:front`, which counts as someone there while it says it is in front.
- Acting on a phone or iPad counts as having left a computer: when the captain's input arrives from a paired phone (`CaptainPlaces`, `docs/devices.md`, "Where the captain is"), the first mate pushes `inf:window:captain-on-phone` to every window.
  A program whose computer was touched in the ten seconds before keeps saying someone is there; any other says nobody is there until the next touch of that computer.
- Where the first mate's own program reads no computer of its own, as a command's program does not, it holds nothing for itself and keeps the rule from before for its own notifications: nothing goes while they say a window of it is in front.
- It does not read whether this computer can show notifications itself, so a computer with no window, or one on Linux or Windows, still sends.
- It sends to every phone that handed a registration; with none it does nothing.

The phone shows nothing for a push while Infinitary is open, in front and in reach of its computer, and its in-app notice shows the card instead; away from its computer the push shows, and a computer the phone forgot may still show notifications while Infinitary is closed, reading only "A card is ready" (`docs/ios.md`, "Card pushes").

## What is sealed

The sealed text is the JSON `{ "v": 1, "kind": "card" | "reply", "cardId", "title", "body", "push", "glance" }` (`phonePushCardSchema`; `glance` is "What the widget is told" below), holding the same words the Mac's own notification shows, which `CardNotifier` writes in three parts (INF-5030's plan, arrangement A; the design skill's vocabulary page, "A notification's words"):

- The title is the ask line: what the card asks, then " · " and the project of the card's task when it has one, cut at 200 characters.
  The ask comes from typed facts alone: Ready to merge for a card with a merge button, Merges on its own for the story note of a task that merges by itself, Reply for an author's answer to the captain's reply, and otherwise the card's kind chip, Decision, Attention or Note.
- The body's first line names the work: for a card that shows its task's saved change story, whose title is a story revision's, the task's title; for every other card, its own title.
- After a line break, the body says what the card does: on a body with the completion headings, the first prose under What changed; on a reply, the author's newest thread message since the captain's reply; otherwise the body's first prose, found by its structure, never a heading, a drawing, a table, a folded section, a form control or the app's own facts strip, follow-ups or merge line.

The body is cut only at a whole word, with an ellipsis, at 600 characters (`NOTICE_BODY_LIMIT`): with a 200-character title of three-byte characters and a long card id, the relay's payload to Apple stays inside Apple's 4,096 bytes, and so does FCM's data for an Android phone.
The phone and the Mac shorten what they draw themselves.
A view of another Mac reads no task record, so its notifications show the card's own title and no project.
`kind` says New card or Reply, and `cardId` is the card a tap opens.
The computer seals it with AES-256-GCM under the phone's key and a random 12-byte nonce, and sends base64url of the nonce, then the ciphertext, then the 16-byte tag.
The phone opens it in its notification part and shows the title and the body as they are; a push it cannot open keeps the relay's own words, "A card is ready".

## What the relay receives

The computer posts `{ "token", "environment", "grant", "sealed", "service" }` as JSON to `PHONE_PUSH_RELAY` (`https://push.getinfinitary.com/v1/push`), with redirects refused and ten seconds to answer (`PhonePushes`, `src/core/phonePush.ts`).
`service` is the registration's, `apns` for one that names none; the relay reads a request without it as Apple's, so a relay from before Android phones takes an iPhone's push as before.
The relay reads no card's words and no key: it checks the grant names that push address and environment and has not expired, and sends the sealed text to Apple as an alert the phone opens.
The relay's own contract is its project's push relay page; the answers mean:

- 204: Apple took the push.
- 410: Apple no longer takes that push address.
  403: the grant expired or does not name it.
  Either way the computer forgets the registration, unless the phone handed a new grant since, and the phone hands a new one at its next welcome.
  The computer also reads that phone's box of letters once more at once, and sends the refused card once more if a newer letter renewed the registration ("Letters" below).
- 429: over the relay's per-minute limit, or Apple asked it to slow down.
  That phone hears no push for a minute.
- 503: the relay holds no Apple key yet.
  No phone hears a push for a minute.
- 502: Apple refused the relay or could not be reached.
  413 or any other answer, or no answer: nothing more is done for that card.

Every answer but a 2xx, a 410 and a 403 is one log line naming the status, and no answer one line naming the error's kind, never a card's words.
Nothing is tried again and a card skipped while waiting is not sent later, since Apple keeps only the newest push for an app and the card stays on the stage for when the phone opens.

## Withdrawals

A notification for a card the captain has since seen, answered or closed is withdrawn from a phone that takes withdrawals (INF-5209's plan, piece 3), so the phone removes it while Infinitary is in the background there.
`PhonePushes` remembers which cards it pushed to each such phone, in memory only for this run, and reads each cards broadcast beside the notifiers (`PhonePushes.observe`).
A pushed card is withdrawn once its newest version was seen anywhere (`currentUpdateSeen`), or once it left the stage: gone, ended, or waiting on its author's answer to the captain's reply.
The record does not say which window or device saw a card, so a card seen on the phone itself or in a view of another Mac is withdrawn too.
A card seen before the relay answered its push is withdrawn once the relay takes it, against the newest cards broadcast; a push whose card was seen or left the stage while the relay had not answered is withdrawn alone once it does, even if a newer update of the card now waits unread; and only while the phone keeps the push address and key that push went to; a phone that hands the same ones again still shows it, while a new address or key forgets the pushes sent to the old ones.
Each card push carries its own random name (`push`), never given to another push, which the phone's notification part keeps with its notification (`PhonePushSeal.userInfo`), and a withdrawal names, for each card, every push of it the relay took, whichever answer came first.
The phone removes only notifications of the pushes named, so a card pushed again, as its author's answer, keeps its new notification even when Apple delivers it before an older, slower withdrawal, and a notification that names no push, from a computer without this change, is never withdrawn.

One withdrawal names every card withdrawn to the phone's push address and key, newest first, as many as fit Apple's 4,096-byte payload once the relay wraps it (`fittingWithdrawal`), because iOS keeps only the newest silent push for an app.
It names first the pushes no withdrawal named yet, then those that went before, each newest first, so a card's long history never crowds out a push still to go; a push still to go that does not fit goes in the next withdrawal, a spacing later, while history that does not fit is dropped.
A phone handing the same address and key again keeps its list and any withdrawal waiting for its spacing: a push the phone already removed on reaching its computer matches nothing there.
The first withdrawal to a phone goes at once, and a later one goes `WITHDRAW_SPACING_MS` (20 minutes) after the one before, so a phone hears at most three an hour, as Apple asks of background pushes; a card withdrawn meanwhile waits for that one.
FCM sets no such cap, so a later withdrawal to an Android phone goes `FCM_WITHDRAW_SPACING_MS` (10 seconds) after the one before, within a minute of its card being seen; the cards seen within 10 seconds of the last withdrawal go together in the next.
Withdrawals go while a window is in front, since that is where the captain sees the cards, but only while the Notifications switch is on and only to a phone whose registration set `withdrawals`; one held while the switch was off goes when it is turned on (`PhonePushes.switched`).
A phone that keeps several computers hears each one's withdrawals, sealed under that computer's own key and spaced by that computer alone, so it may hear up to three an hour from each; it opens each with the key that seals it and removes only that computer's notifications, and since iOS keeps only the newest silent push for an app, one computer's withdrawal may replace another's that Apple still holds, which that computer's next withdrawal or the phone reaching it makes up for.
Which phones set the flag is kept in `push-withdrawals.json`, apart from `pushes.json`; a write of it that fails is one log line and never stops the registration or removal it rides on; a phone that stops taking withdrawals stops at once and the file is written again with the next change or hand-over, while one that starts takes them only once the file is saved; the file names the stamp of the registration that asked, each registration's stamp later than any handed or saved before even when the clock repeats or goes back, so a flag whose later registration came without it is not taken up after a restart.

The sealed text is the JSON `{ "v": 1, "kind": "withdraw", "cards": [{ "cardId", "pushes": [...] }, ...], "glance" }` (`phonePushWithdrawalSchema`), sealed as a card push is (`sealWithdrawal`).
The computer posts `{ "token", "environment", "grant", "sealed", "service" }` to the relay's withdraw request beside `PHONE_PUSH_RELAY` (`https://push.getinfinitary.com/v1/withdraw`, `phoneWithdrawRelay`), which checks the grant as for a card push and sends Apple a background push with `content-available` and the sealed text, at the lowest priority and with expiration 0, so Apple never stores it for an offline phone in place of a card push it holds.
The relay's answers mean what they mean for a card push: a 410 or a 403 forgets the registration, a 429 holds that phone's withdrawals and card pushes a minute and a 503 every phone's, and any other answer is one log line.
A relay without the withdraw request answers 404, which is one log line; card pushes go on as before.

The phone's `PhoneAppDelegate` takes the silent push, opens it with the key it holds (`PhonePush.withdrawal`) and removes the delivered notifications whose card and push the withdrawal names (`PhonePushSeal.shown`, `PhonePushes.withdrawArrived`); the notification part never sees it, since it shows nothing.
Apple does not promise to deliver a silent push, and delivers none to an app the person swiped away, so removal is best effort; the phone also removes notifications for cards no longer on the stage or already seen once it reaches its computer (`docs/ios.md`, "Card pushes").

[Infinitary’s privacy policy](https://getinfinitary.com/privacy) describes what the relay receives; `docs/sharing.md` explains the app’s controls.

A development or end-to-end run may post to a stand-in instead with `INFINITARY_PUSH_RELAY_URL` (`src/core/standIns.ts`); a packaged app reads no stand-in.

## Letters

A phone keeps several computers but reaches one at a time, so a computer it does not reach cannot hear a renewed grant or a new push address from it, nor that the phone forgot it (INF-5275's plan, piece 2).
The phone leaves each computer it keeps a sealed letter at the relay instead, and each computer reads its own box (`PhoneLetters`, `src/core/phoneLetters.ts`).
A box and a letter's seal both come from the sealing key the phone handed that computer, by HKDF-SHA256 with no salt: the box is the 32 bytes for `infinitary-push letter box v1` in base64url (`letterBox`), and the seal is AES-256-GCM, as a card push is sealed, under the 32 bytes for `infinitary-push letter seal v1` (`sealLetter`, `openLetter`).
So only that computer and the phone can name the box or open its letter; the relay sees neither the key nor whose box it is.

The sealed text is `{ "v": 1, "kind": "renew", "service", "token", "environment", "grant", "at" }` or `{ "v": 1, "kind": "stop", "at" }` (`phonePushLetterSchema`), where `at` is when the phone wrote it, in milliseconds, each letter later than the one before, and `service` is optional, a renew letter without it being Apple's, as in a registration.
The phone writes a renew letter to every computer it keeps once a new grant arrives, and when it opens to each computer whose last letter it wrote under an older grant.
It writes a stop letter to a computer it forgets, the last one included, before it lets go of that computer's key, and keeps it until the relay answers it.
The phone posts `{ "token", "environment", "grant", "box", "sealed" }`, with `service` from an Android phone, to the relay's letter request beside `PHONE_PUSH_RELAY` (`https://push.getinfinitary.com/v1/letter`), which keeps the newest letter in each box; the phone's half is `docs/ios.md`, "Card pushes".

The computer posts `{ "box" }` to the relay's read request (`https://push.getinfinitary.com/v1/letter/read`, `phoneLetterReadRelay`) for each phone it keeps a registration or a kept key for, at most once a day (`LETTER_READ_EVERY_MS`), at start and from an hourly pass, neither of which runs while the home is paused for a move, and once more right after the relay refuses that phone's grant with a 410 or a 403.
The relay answers 200 with `{ "sealed" }`, or 204 for an empty box; a relay without letters answers 404, which means the same.
Any other answer is one log line, and the box is read again at the next hourly pass.
A letter that does not open with that phone's key, or names nothing the computer knows, is one log line and changes nothing.

The computer takes only a letter later than the last it took from that phone (`PairingPushRecords.takeLetter`).
A renew letter replaces the registration's service, push address, environment and grant, and keeps its key and whether it takes withdrawals; it is taken only when its grant ends later than the one the computer holds and was not refused this run, so an old letter never replaces a grant the phone handed it directly.
A card the relay refused is sent once more under the renewed registration.
A stop letter forgets the registration and the key.
When the relay refuses a phone's grant and no newer letter renews it, the computer forgets the registration as before, but keeps its key, the grant and whether it took withdrawals in `push-letters.json`, reads the box daily, and forgets the key 30 days after that grant ended.
A registration the phone hands, null, Remove and Leave each forget a kept key, and `pushes.json` keeps the shape an older app reads.

## An Android phone

An Android phone is woken through Google's Firebase Cloud Messaging, by the same relay, with the same seal, the same answers and the same letters (contract change `phone-push-fcm`).
What differs:

- Its registration names `service: "fcm"`, its FCM registration token and `environment: "production"`; the computer refuses one with any other environment or a token outside FCM's form.
  It hands that registration only to a computer whose hello lists `phone-push-fcm`, since an older computer refuses a field it does not know; such a computer gets none, and the phone says it needs an update.
- The relay checks the grant as for an iPhone, its signature naming the service, and sends FCM HTTP v1's `messages:send` a data-only message whose data holds only the sealed text and a format number, `{ "sealed", "v": "1" }`: a card push at high priority and a withdrawal at normal priority, each kept for a day, since FCM drops a normal message with no time to live for a phone in Doze, and a grant at normal priority kept ten minutes.
  FCM shows nothing of a data-only message itself: opening the sealed text and showing the card is the Android app's, as the notification part's is on an iPhone.
- One fitted notice goes to every phone, each sealed under its own key, so it is sized for the larger of Apple's wrapping and FCM's data (`plainRoom`), each within 4,096 bytes; FCM's data, counted as its JSON, is the smaller.
- Withdrawals go within a minute rather than 20 minutes apart ("Withdrawals" above).
- Its registration is kept in `push-fcm.json`, apart from `pushes.json` ("Where it is kept" above).
- The relay's answers mean what they mean for an iPhone: 410 for a token FCM no longer takes, 429 when FCM asks to slow down, 502 when FCM or Google's sign-in for the relay failed.
- On the phone, the app's messaging service opens each message with each kept computer's key and posts the alert itself, and FCM's word that it dropped the messages it kept starts a read of each kept computer instead (`docs/android.md`, "Card alerts").

## What the widget is told

Each card push and each withdrawal also carries what the phone's Home Screen widget shows of this computer (`glance`, `phonePushGlanceSchema`; INF-7404's approved plan, piece 3), so the widget stays current while Infinitary is closed on the phone (`docs/ios.md`, "The Home Screen widget").
It holds the same facts the phone's app writes to the widget's record from the same board and cards (`glanceOf`, `src/core/phoneGlance.ts`, beside `PhoneGlance.of`): `at`, when they were true in milliseconds by the computer's clock; the waiting and working totals; how many cards are open on the stage, minimized, ended and author-awaited ones left out; up to four of those cards in the broadcast's order, each with its id, task, key, title, what it asks and its project; and up to three tasks of crew working now, the ones the working total counts (`workingLightOf`), so none idle under Working or resting at its end, the most recently written first.
A row's title is cut at 100 characters (`GLANCE_TITLE_CUT`).
The facts are read from the board and the newest cards broadcast as each push or withdrawal goes, never kept from an earlier one.

The glance takes only the room the push's own words leave inside Apple's 4,096 bytes (`fittedGlance`): it keeps its counts and drops rows from the end, working tasks first and then cards, and is left out only when even its counts do not fit.
A withdrawal fits the pushes still to go first, then the glance, then the pushes that went before, so the glance never crowds out a push still to go.
A board that cannot be read is one log line, and the push goes without a glance.

On the phone, the notification part writes a card push's glance to the widget's push slot, and the app's `PhoneAppDelegate` a withdrawal's, each named for the computer whose key opened it, only while the app shows that computer, since the widget follows it, and only when its facts are newer than the slot holds of that computer, since Apple may deliver an older push after a newer one (`PhoneGlanceStore.keepPushed`); either then asks iOS to draw the widget again.
A push opened by a record from before a key per computer names no computer and writes nothing, and a glance a phone cannot read leaves the card's words and the withdrawal as they are.
An older phone ignores the field, and an older computer sends none, so its phone's widget changes only while the app runs.

## Tests

- `src/core/phonePush.test.ts`: each phone's post carries only its grant, its push address, its service (`apns` for a registration that names none) and the card sealed under its own key, which only that key opens; an Android phone's names `fcm`; a bounded check over every character width, glance, kind and card id length, and over withdrawal lists from one card to past what fits, finds each sealed text within both Apple's payload and FCM's data; a long title is cut and a reply stays a reply, and the largest notice fits Apple's payload; a 410 or a 403 forgets the registration and a refused grant handed again is not kept, and the refused card goes once more, and only once, under a newer letter's renewed registration; a 429 holds that phone back a minute and a 503 every phone; a refused or unreachable relay is one line with no card words; beside a window with the focus, a card goes at once while the first mate's own program reads nobody at this computer, waits while it reads someone, and stays quiet where that program reads nothing.
  Its withdrawals: an Android phone hears each within a minute of its card being seen while an iPhone beside it waits out Apple's spacing; a pushed card seen, answered, ended or gone is withdrawn only from the phone that set the flag, sealed for it alone and newest first, never an unseen card; withdrawals go at most three an hour, none while the switch is off, and a held one goes when it is turned on; a card seen before the relay took its push is withdrawn once it does, unless the phone handed a new address or key meanwhile, and only that push when a newer update of the card waits unread; each names every push of a card the relay took, whichever answer came first; a card's newer push stays off the list, the same address and key handed again keep the list and a waiting withdrawal, and a new address or key forgets the pushes sent to the old one; a long list keeps its newest cards that fit Apple's payload, a card pushed too often names its newest pushes that fit and the rest in later withdrawals, and pushes still to go come before a card's long history; the relay's 410 and 403 forget the registration; and a 429 holds only that phone and a 503 every phone for the relay's minute, while other phones' withdrawals and card pushes go on, and an older relay's 404 is one line.
- `src/core/notifications.test.ts`: a card that arrives is `card`, one that returns with its author's answer is `reply`; over real card bodies (a merge card the host drew from a saved story, a story note behind the app's merge line, a crewmate's question, a note that opens with a heading and a drawing, and a reply with a thread answer) each notice reads its ask line, its name and its gist, a merge card's with no heading Why and no pull request title, and a long body is cut at a whole word.
- `src/core/phoneLetters.test.ts`: the computer opens the letters the phone sealed (`Fixtures/PhonePushLetters.json`) in the box both name, and nothing sealed under another key; it reads each box at most daily and once more on a refusal; it takes only a newer renew letter, which keeps the key and the withdrawals flag and leaves `pushes.json`'s shape, while a stop forgets the phone; after a refusal it keeps the key for a later letter and forgets it 30 days after the grant ended, or when the phone hands a registration or null; an empty box or a relay without letters is read, any other answer is tried at the next pass, and a `push-letters.json` that cannot be read reads no box.
- `src/core/devices/pairingRecords.test.ts`, "keeps where a phone's cards are pushed beside its entry": only a phone keeps one, it survives a restart outside the list an older app reads, null and Remove forget it, and the relay's refusal forgets only the grant it was sent with, which is not kept when handed again.
  Whether a phone takes withdrawals is kept in a file an older app never reads and forgotten with the registration, and a write of it that fails leaves the registration and a removal finished and is tried again on the next hand-over; a flag left by a lost write after a registration without it is not taken up after a restart, even when both were handed within the same millisecond.
  "keeps whether a phone takes withdrawals in a file an older app never reads": `pushes.json` keeps the shape an older app reads, the flag survives a restart, and a registration without it, null and the relay's refusal drop it.
- `src/core/devices/pairingPushRecords.test.ts`, "an Android phone's registration (phone-push-fcm)": a bounded check over every service, environment, token form and withdrawals flag keeps exactly the registrations the contract allows, reads each back after a restart and posts it naming its service, with `pushes.json` holding only Apple's in its old shape; an Android phone's registration lives in `push-fcm.json` and leaves it when the phone moves to Apple's; an unreadable `push-fcm.json` pushes nothing and is never written over; a renew letter naming `fcm` renews an Android registration and one naming none is Apple's.
- `src/core/devices/pairingPushRecords.test.ts`: a phone's push registration and kept letter key are active only when both the canonical data folder and the computer match `push-home.json`, including through a symlink to the same folder; a copied folder, another computer, a missing or corrupt `push-home.json`, an unwritable `push-home.json`, or an unknown computer each send no pushes and read no letters until the phone hands its registration there; a relay refusal keeps the binding on the joined home while null, stop, remove, and 30-day lapse clear it; includes a bounded check over all 72 combinations of recorded home, running home, and registration state, and a seeded multi-step sequence check across two phones, folders, and computers.
- `src/core/core.connection.phonePush.test.ts`, "a phone's cards reach it sealed through the push relay": over the real core and connection, with a stand-in phone and relay, only the phone hands its registration, each new card reaches the relay sealed while the switch is on and no window is in front, a card waits while a view on another Mac says someone is there or an older window says it is in front, the ones still unseen go once that ends or its connection drops, a window in front with nobody at it holds nothing, the captain's input from a phone is told to each window and input from a Mac is not, and Leave, Remove, the phone's withdrawal and a 410 each stop its pushes; a card whose grant the relay refused reaches the phone under the renewed grant from the letter the phone left in its box, with `pushes.json` in its old shape; a card pushed to a phone that asked for withdrawals and then marked seen in a view is withdrawn from that phone alone, naming only that card; and a second core booted on a copy of the paired data folder sends no push and reads no letters until the phone connects and hands its registration there.
- `src/core/core.connection.phonePush.test.ts`, "an Android phone's cards reach it sealed through the relay's FCM path": over the real core, with the stand-in relay (`tests/helpers/phonePushRelay.ts`) standing in for FCM too, the computer lists `phone-push-fcm`, an Android phone gets its grant through FCM's path and hands a registration naming `fcm` (refused with development), and the computer posts each card and each withdrawal naming `fcm`, the phone's token and the grant it handed, sealed under its key with no card words in the clear and small enough that FCM's data of that text and a format number fits 4,096 bytes, the second withdrawal within a minute of the first.
- `src/core/phoneGlance.test.ts`: over the desktop's recorded project-filter board (`Fixtures/PhoneProjectFocus.generated.json`), the glance counts what the Filter counts and lists Home's open cards, as the push sealed for the phone's own tests says (`Fixtures/PhonePush.json`, `glanced`); minimized, ended and author-awaited cards are left out and a card sent back returns; the newest working task comes first, and an idle crewmate or a task resting at Working's end takes no row; each card says what it asks and a long title is cut; a card push carries the glance whole, and the largest notice keeps its counts and drops rows to fit Apple's payload; and a withdrawal carries the glance as it is when it goes, after every push still to go.
  `src/core/core.connection.phonePush.test.ts` also shows, over the real core, each push and withdrawal carrying the board's counts and a running task's row as the push goes.
- `src/core/phoneHold.test.ts`: held moments go oldest first, in their cards' words at that time, once each.
- `src/main/attendance.test.ts`: on a set clock, nobody is there once five minutes pass untouched or at once on a lock, someone again at the next touch, nobody after an act on the phone unless touched in the ten seconds before, and only the window in front counts where the computer cannot tell or the program posts no notification.
- `src/main/shell.localWindow.test.ts`: the window's program running the first mate itself tells it directly whether someone is at this computer, and nobody after the phone acted.
- `src/main/shell.beside.test.ts` and `src/main/view/viewBackend.test.ts`: the window beside a command's first mate and a view on another Mac say when they are in front and whether someone is there, at each change and again at each welcome, and hear when the captain acted on a phone; a view never asks a first mate that does not list the request.
- `InfinitaryKit/Tests/InfinitaryKitTests/PhonePushTests.swift`: the phone opens what `sealCardPush` and `sealWithdrawal` sealed for it (`Fixtures/PhonePush.json`) and nothing sealed for another key, opens two computers' pushes and withdrawals each under its own key and names the computer, a withdrawal removes only the notifications it names and only its own computer's, the registration says it takes withdrawals only to a computer that lists `phone-push-withdraw`, hands a computer only its own key, clears and forgets one computer's notifications alone and keeps the address while another stays, a card push's and a withdrawal's glance read as the app's own record of the same board, named for the computer whose key opened it, and an older computer's push or a record from before a key per computer gives none, a tap finds its card after In reach, on the stack or in Past, a push shows in front only away from its computer, forgetting a computer gives up the address, makes a new key and removes its notifications, asks the relay only when no grant lasts for its address and service, hands its registration on every welcome and open, asks again after `kept: false`, and hands null while notifications are off.
  Its letters: the phone's seal opens in the box the computer names (`Fixtures/PhonePushLetters.json`); after a new grant each kept computer gets one renew letter in its own box, and an open writes only to a computer whose last letter predates the grant; none goes while notifications are off or with a minute or less left on the grant; forgetting a computer, the last one included, leaves it a stop letter kept until the relay answers; a busy box gets the same newest letter again a second later, three tries at most; and a refused letter asks for a new grant while a relay without letters ends the pass.
- `android/kit/src/test/kotlin/com/getinfinitary/kit/PhonePushesTest.kt`: the Android app opens the computer's sealed card, reply, second computer's push and withdrawal (`Fixtures/PhonePush.json`) with the key that sealed each and names its computer, leaves a push under another key unopened, cancels only the alerts of the pushes a withdrawal names from its own computer, hands an FCM registration only to a computer that lists `phone-push-fcm` and null once alerts are off, asks the relay for a grant for a new token and leaves a renew letter, leaves a forgotten computer a stop letter and gives up the token with the last, opens the letters in `Fixtures/PhonePushLetters.json`, and after FCM dropped its messages cancels the alerts of cards seen or gone and posts one for each due card that shows none.
- The Android check's push part (`PushJourney`): over the real core with the stand-in relay, the app asks once, hands its registration naming `fcm` and leaves its letter, reads its kept record back through the Keystore, Settings says alerts are on, a card push while Home shows that computer posts nothing, the card push the relay recorded for FCM shows the card's own words in an alert, a withdrawal after a view sees a second card cancels only that card's alert, the first alert's tap opens its card, and a relaunch hands the held grant again with no second ask.
- The phone check's push part (`PhoneJourney+Push.swift`): over the real core with a stand-in relay that pushes to the simulator, the phone's grant and registration reach the computer, the phone leaves the computer a letter in its own box, and a new card's push arrives once Infinitary is in the background and its tap brings Infinitary back; a simulated push runs no notification part, so the notification keeps the relay's words, and opening the card it names and where a tap finds it are `PhonePushTests`'s.
