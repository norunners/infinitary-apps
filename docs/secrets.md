# Secrets

The [Secrets primitive](../primitives/secrets.md) defines shared credential custody and exact-operation authority.
The code provides the protected owner, `ProtectedSecrets` in [`../src/core/secrets/protected.ts`](../src/core/secrets/protected.ts), behind the request coordinator and the optional AXI command seam.
It also provides native custody and fresh system authentication for macOS, Linux and Windows in `src/main/host/`.
The app supplies that custody and confirmation as its Secrets host capability on the person's own data folder on macOS, Linux and Windows ("In the app"), so the core builds the protected owner, Settings → Secrets and the task command.
A run on an isolated or chosen data folder, and every other platform, gets no capability and offers no Secrets.
The explicit host seam lets disposable checks exercise the real controller, trusted cards, secure entry and sealed files without opening a native credential store.
The Google integration's sign-in, the keys and sign-ins of MCP servers a person adds in Integrations, the headers of the reporting connection, the keys of the search services a person adds to Web search and the keys a person gives native decision models are the consumers migrated so far ("App services"); every other consumer in the register keeps its own store.

## Threat model and the accepted boundary

Ordinary shells remain unrestricted.
Task and project context can organize discovery, requests and history, but cannot authenticate a requester.
It widens secret authority in one place only: the task record's project and working copy decide which copies a saved Always allow covers ("A decision that follows the project"), so a same-user program in another copy of that project, on this computer or on any computer that runs work, can run the same unchanged program, files and arguments; each of those computers binds the program's path and content, as it already must for Only this time.
One task-sized grant exists, Allow for this task ("Allow for this task"): the person, in the first mate's computer's own window under its fresh system confirmation, or on an approving phone, Mac or Windows PC under that device's confirmation and signature, lets one program use exactly these secrets for one task, with any arguments or script, on the computer the program runs on: the first mate's computer, or one computer that runs work.
Its task is the app's own channel's word for who asked, never an authenticated identity, so a same-user program holding that task's channel file can use the allowance while it lasts; the person accepts that when they press it.
It widens what that program may run, never which secrets, which program or which computer: the program's own path and content stay bound, while the script, its arguments and the files it reads are not checked.
On a computer that runs work, that computer binds the program's path and content and checks them again before the start, as it already must for Only this time, so a yes for a run there trusts that computer as much as one use there does, and no more.
One protected owner must independently validate the exact recipient and operation against fresh human approval or protected saved rules.
Protect custody and the authority-producing state, not just an encrypted file.
The approved recipient receives a value and is trusted with it; this is not arbitrary-program containment or protection against every same-user malicious program, a compromised OS or an administrator.
Direct and encoded output must not flow to the requesting agent merely because a masking pass found no familiar string.
The default result is state and exit status; any typed projection or artifact needs its own reviewed rule.
Secret permission remains separate from consent for an external action.

`ProtectedSecrets` refuses whenever custody, protected rules, the recipient's checked inputs or the durable journal is unavailable; there is no plaintext, environment or unprotected fallback.
It never accepts an agent-written rules file or a script digest supplied by the requester as proof of approval.
The disposable adapters under `tests/helpers/` are fixtures, not a fallback for real credentials.

## Current command seam

`infinitary-secrets-axi` is shipped through the shared launcher and isolated command process.
It runs only where the host explicitly supplies a Secrets capability; the supervisor then grants its closed facade to local tasks and to a task on a computer that runs work whose app takes such uses, and the catalog alone to a task on any other computer.
The app supplies one on macOS, Linux and Windows ("In the app"), an isolated run supplies none, and a computer that runs work receives a use grant only when its app lists the change that takes such uses ("On a computer that runs work").
Discovery is global: every task's command lists the same secrets the captain added, whatever its project or computer, and the task's name selects nothing.
Bare invocation and `list` return that metadata and current receipts; `show <reference>` describes one entry.
A listed secret carries its environment label when it has one, as context beside its name, never as a filter.
Listing or naming a reference grants no access: each use still needs that entry to be agent-visible and an exact approval or Allow rule.
A task on another computer lists and shows the same catalog: its command there asks the home over the authenticated work route (`inf:work:secrets`), whose answer holds each secret's reference, name, version and environment label and nothing else.
On a computer whose app lists the contract change `secret-uses-elsewhere`, the same command also checks and asks for uses ("On a computer that runs work").
One that also lists `secret-asks-elsewhere` asks the home to keep a secret too, and its crewmate reads the same line as one here; one without it reads `CREWMATE_SECRETS_THERE_LINE`: the same words without the ask to keep a secret, which that command does not offer.
On an older one, `inject`, `status` and `cancel` answer `unavailable` with a fixed explanation, no value, receipt, approval or custody reaches it, and its crewmate reads `CREWMATE_SECRETS_CATALOG_LINE`.
`inject --env '{"SERVICE_TOKEN":"s1"}' --reason 'Check staging' --id staging-check -- /bin/sh ./scripts/check-staging.sh` submits references and an explicit argument vector.
The example neither approves that script nor reads a secret.
The channel adds the calling shell's working folder as the request's working directory, which the recipient binds like any other fact and which never grants authority.
A request may name a slash-rooted folder or a fully qualified Windows drive path; the recipient checks the folder on the computer where the program would run.
`status <request>` reads a receipt and never executes again, or a bring's or an ask's state by the id it was made with; an id the task never used answers `unknown` with words saying so, never a bare `unavailable` (`SECRETS_STATUS_WORDS`, `commandWords.ts`).
`cancel <request>` withdraws unused authority.
`check --env '<references>' -- <program> [args...]` is the crew's pre-check (see "The crew's pre-check").
Help and version use the ordinary runtime; unknown flags and unsupported commands refuse.
`ask` asks the captain to keep a secret by name, place and reason ("Asking to keep a secret").
There is no `get`, `approve`, raw-output mode or session-wide environment export.
The command has no brokered-operation, private-file or private-input-stream delivery yet.
No command may turn a reference into an agent-readable value.

## The crew's pre-check

Every request is checked before its card, and the crew can run the same checks itself first, so the person fills in nothing (INF-1690's plan, piece 3).
`check` takes the run `inject` would take, from the same shell folder, without a reason or an intent, and `ProtectedSecrets.check` makes the checks `prepare` makes: every named secret is one the crew can use, the working folder exists, no variable is one a recipient keeps from the host, the program is a file from the working folder or on the search path, and a script's `#!` line names an interpreter that resolves.
It answers the first failed check as a typed `problem` (`secret`, `folder`, `variable`, `program`, `interpreter`, `unavailable` or `confirmation`, `UseCheckProblem` in `requests.ts`), or the checked run: the program and interpreter by real path, each file argument, the working folder, and the saved decision the exact run meets (`never`, `ask` or `allow`), where an `ask` the asking task's Allow for this task covers answers `allow`, as its use runs with no card, here and on a computer that runs work alike.
An unknown and a hidden secret answer alike, and an answer names no value.
It journals, approves, keeps and runs nothing, and removes the private copies it made while checking.
The channel adds the host's words for the answer (`SECRETS_CHECK_WORDS`, `commandWords.ts`): what failed and what to change, or whether asking raises a card, runs at once under a saved decision or the task's allowance, or is refused under a saved Never.
An `inject` that failed its checks still raises no card and answers `unavailable`, now with words that say so and point to `check`; its intent stays spent, so the next request takes a new `--id`.
The older `inf:secrets:rehearse` request evaluates the same way for Settings, which no longer calls it; it goes with the contract's next major.

## Native custody

Custody holds only what the owner cannot protect on its own: a 32-byte random root key, the head of the protected rules record, and the selected directory of a recovered home.
Values never live in custody.
An existing home keeps its two native items unchanged.
A recovered home carries its root, authority head and directory identifier together inside the native root item, so their activation is one native write rather than a file-controlled pointer or a multi-item transaction.
Each app flavor uses its own custody name, so the local dev bundle and an isolated run from source never read the release root.
`pnpm dev` on the person's own data folder is the release flavor for its folders and reads the release root, as the installed app does (`docs/saved-data-compatibility.md`, "A run from source").
On a Mac every Electron signed with the local development identity shares one designated requirement, so an Always Allow the person gives `pnpm dev` on the release root lets every such build on that Mac read it.
Every adapter reports what the platform answered (`value`, `absent`, `locked` or `unavailable`) and never falls back to a file, an environment variable or another store.
Each adapter can also remove a slot's item, which only Reset Infinitary asks (`docs/reset.md`), answering `removed`, `absent`, `locked` or `unavailable`.
The standby lock's custody, under its own name, uses a third slot, `post-quantum`, for its ML-KEM half (`docs/devices.md`, "The post-quantum half").

On macOS, [`../src/main/host/darwinSecretCustody.ts`](../src/main/host/darwinSecretCustody.ts) keeps each slot as a generic password item in one keychain file it opens by its path, through Security.framework in the app's own process.
The app aims it at the account's own login keychain, and a check at a scratch keychain file it made.
An item the app creates trusts only the program that created it, so another program asking for it meets the Keychain's own dialog.
That is the operating system's program identity, not a promise that a reusable development runtime distinguishes every script it can load.
Production custody proof must use the packaged, integrity-checked app with its code-loading and debugging fuses, not infer that boundary from a scratch runtime's successful Keychain calls.
Every read and write is silent unless the caller asks for interaction: a locked keychain answers `locked`, never a dialog the person did not ask for.

On Linux, [`../src/main/host/linuxSecretCustody.ts`](../src/main/host/linuxSecretCustody.ts) keeps each slot as an item of the schema `app.infinitary.Secrets`, creating it in the default collection through libsecret on the session bus and replacing an existing item in its original collection.
It refuses libsecret's file backend.
With no store on the session bus it keeps nothing, so the Ubuntu and Fedora packages recommend one, GNOME Keyring first, and the Arch recipe lists them as optional ([Linux packages](linux-packages.md), "A secret store").
Reads search for unlocked and locked paths separately: a locked match returns `locked`, without calling Unlock or Prompt.
Writes check the collection before creating an item, never run a returned creation prompt, and replace existing items through SetSecret, which cannot request an unlock.
Only two explicit capabilities may unlock: `LinuxSecretCustody.unlock()` invokes the service's unlock flow and its prompt, and `keyringPassword.open` sends a password typed in a window to GNOME Keyring's own password methods ("Opening GNOME Keyring with its password"); each checks the resulting lock state rather than treating a dismissed prompt or a sent password as success.
The same gesture makes the default keyring when the store has none ("When the store needs setting up").
Potentially blocking service calls run in Koffi's native worker pool; local memory allocation, decoding and release do not make service calls.
Each operation owns a fresh service proxy, rather than keeping a process-wide encrypted session whose daemon may have restarted.
The fake-store tests cover locked reads and writes, racing locks, explicit and refused unlocks, native-item replacement and buffer lifetime; a separate native-thread test checks worker identity without opening a credential store.
The native probe (`linuxSecretCustody.test.ts`) drives a real gnome-keyring on a private session bus: a locked login keyring opened by its password and left locked by a wrong one, and a login keyring made with a typed password where the store had none, with no prompt process started.
Live locked-store verification requires the prepared disposable Linux desktop, a private session bus and a scratch keyring; it never uses the person's store.
The [Secret Service specification](https://specifications.freedesktop.org/secret-service/latest/ch10.html) does not require per-program access control; implementations may add it, and its [unlocking contract](https://specifications.freedesktop.org/secret-service/latest/unlocking.html) allows either per-client or shared unlocking.
The GNOME Keyring backend used by the Linux proof trusts the user's session: while the collection is unlocked, another same-user program can read these items, an agent's ordinary shell included.
With the root and the sealed files, such a program can read every value and bypass Infinitary's approval path.
Other providers differ: KeePassXC's Secret Service integration offers selected-group exposure and optional access-confirmation dialogs, but this adapter does not establish a portable app-bound custody guarantee from them.
Linux custody therefore protects the sealed files and mediates requests through Infinitary, without promising to stop an unrestricted same-user program that directly reaches an unlocked GNOME Keyring.
A stronger boundary needs a separately proven custody design; a sandboxed app's per-application Secret portal alone does not isolate Infinitary's unrestricted crew shells.
The app composes Linux custody with this boundary ("In the app").

On Windows, [`../src/main/host/windowsSecretCustody.ts`](../src/main/host/windowsSecretCustody.ts) keeps each slot as a generic credential in Windows Credential Manager, named for the flavor's custody name and the slot (`Infinitary Secrets/root`, `Infinitary Secrets/authority-head`), through advapi32 in the app's own process.
Each is kept for this person on this PC alone (`CRED_PERSIST_LOCAL_MACHINE`), so a roaming profile never carries the root to another PC.
Credential Manager opens with the person's Windows session and has no lock of its own: it never asks the person anything, and there is no Unlock gesture.
A credential that is not there reads `absent`; any other refusal, such as a run outside a signed-in session where Windows keeps no credentials, reads `unavailable`, never `lost`.
Credential Manager trusts the person's session as GNOME Keyring does: any program running as this Windows user can read these credentials, an agent's ordinary shell included, and with the root and the sealed files read every value and bypass Infinitary's approval path.
Windows custody therefore protects the sealed files and mediates requests through Infinitary, as Linux custody does, without promising to stop an unrestricted same-user program.

#### When the store needs setting up

A first key needs the store's default keyring, and on Linux two common setups have none: a store started on demand that has never made a keyring, as with automatic login or a desktop other than GNOME, and a session where nothing serves the Secret Service at all.
Custody's optional `setup()` reads which, without a prompt (`CustodySetup`): `no-keyring` where the store answers and its `default` alias reads `/`, `no-store` where the session bus has none running and none it can start, or there is no session bus.
It works from the bus's own facts (`NameHasOwner`, `ListActivatableNames`, `ReadAlias`), never a library message, and a reading it cannot make answers nothing rather than a guess. macOS and Windows answer no reading: their stores always have somewhere to keep a key.
`ProtectedSecrets.setup()` asks only while the owner reads `uninitialized` or `unavailable`, so a store already holding the root is never asked, and the Secrets view carries the answer as its optional `setup`.

The Linux Unlock gesture makes a missing keyring with libsecret's asynchronous `secret_collection_create` under the alias `default`, which runs the store's own prompt to choose the new keyring's password on the Linux computer itself.
It names the keyring login, the exact id GNOME Keyring's login unlock looks for, so it opens at each login when the person chooses their login password, as the words suggest.
It answers unlocked only when the alias then names an unlocked keyring; a dismissed prompt leaves it missing.
The prompt runs outside the custody's queue, and Unlocks pressed while it is open share it rather than opening another.
The create call is made on the main thread and answered on the default GLib main context that Electron's main thread runs, so it holds no worker thread and nothing, Quit included, waits on it.
After `KEYRING_PROMPT_LIMIT_MS` (three minutes) Unlock cancels it and stops waiting at once, whether or not the store answers the cancel, because KWallet never answers a cancelled new-wallet prompt; the card then still offers Set up keyring, and the next press opens a fresh prompt.
With no store it runs nothing and answers no.
The ask card ("Asking to keep a secret") and Settings then hold Set up keyring, or Check again with words naming what to install (GNOME Keyring, or the Secret Service of KWallet or KeePassXC), in Save's or Unlock's place.
Check again only reads the store again, so a store installed since it was raised is found without a prompt.

#### Opening GNOME Keyring with its password

GNOME Keyring also opens without its prompt: custody's `keyringPassword` (`KeyringPassword`, `src/core/secrets/custody.ts`) unlocks or makes the login keyring with a password typed in a window on another computer ("From a window on another computer"), for a first mate's computer with no screen.
It is offered only where the Secret Service answering now is GNOME Keyring, read from the bus without a prompt: the owner of `org.freedesktop.secrets` is the owner of `org.gnome.keyring`.
KWallet, KeePassXC, macOS and Windows offer none.
It calls GNOME Keyring's own password methods on `/org/freedesktop/secrets` (`org.gnome.keyring.InternalUnsupportedGuiltRiddenInterface`): `UnlockWithMasterPassword` on each locked keyring holding a custody item, or the default keyring where an item is still missing, and `CreateWithMasterPassword` for a keyring named login, set as `default` when the store did not make it so.
The password crosses the bus as a Secret Service secret, encoded by libsecret for the store's session, and custody never keeps it.
The store's own lock state, read afterwards as Unlock reads it, is the answer: a wrong password leaves the keyring locked, which reads `still-locked`.
It never makes a second keyring: where one already exists it answers `changed`, as it does for an unlock where no keyring is left.

A first mate's computer with no screen shows no store prompt, since nobody would see it (`HostCapabilities["secrets"].screen`, `src/main/host/sessionScreen.ts`).
It reads the screen at each Unlock and each ask: a yes when the app started with `DISPLAY` or `WAYLAND_DISPLAY`, otherwise whether the person's desktop session names one in `systemctl --user show-environment`, since a desktop start by systemd hands the app neither, and a no where no user manager answers.
The display a run starts for itself is never a screen, because no one sees it.
Its own Unlock and Set up keyring answer with a line saying so, naming a window on another computer where the store is GNOME Keyring, and the ask card draws no Unlock or Set up keyring, saying the same.

The root opens once per owner start and is read again at every use, so a locked or replaced root stops a use that was already approved.
Only the trusted controller's first Add creates a root, and only where nothing was ever sealed.
A missing root beside sealed records is `lost`, never silently replaced; only a restore, the captain's Start over ("Starting over") or a copy's or a move's sealed values a first mate takes on a new home replace it ("Sealed for each computer that keeps a copy").

### In the app

[`../src/main/host/nativeSecrets.ts`](../src/main/host/nativeSecrets.ts) composes the capability the app hands its core (`startApp`, `src/main/app.ts`).
Only a run on the person's own data folder gets it: a run on an isolated folder (`INFINITARY_USER_DATA_DIR`) or a folder Chromium was given (`--user-data-dir`) gets none, so no check opens a native store unless it injects its own capability.
The custody name is one per flavor (`SECRETS_CUSTODY_NAMES`): `Infinitary Secrets` for the release and for `pnpm dev` on the person's own data, and `Infinitary Secrets (development)` for the local dev bundle and every isolated run from source.
Renaming one loses every secret that flavor kept, because its sealed files then sit beside no root.
On macOS the app composes the Keychain custody on the account's own login keychain, LocalAuthentication and an Unlock gesture in two parts.
First a silent Keychain process reads that file's lock, and when it is locked, or its lock cannot be read, a fresh one unlocks that same file by its path with macOS's own dialog: the app's own process touched the store silently first, so it can never show that dialog itself ([architecture](architecture.md), "The latch").
Unlock never searches for the store holding an item, so it opens the file custody uses even when another keychain holds an item of the same name.
Then one read of each slot in the app's own process, with the Keychain's dialog allowed, lets the person trust the app with an item again, a dialog the latch does not cover.
Only the dialog's Always Allow trusts the app from then on: its default Allow hands the value once and changes nothing, so Unlock then reads each slot silently, as Secrets opens, and answers unlocked only when both reads work.
An Unlock that answers locked keeps Unlock on the ask card ("Asking to keep a secret") and in Settings, with a line saying to unlock again and choose Always Allow on each Keychain dialog.
That read waits until the person answers, on one of Koffi's native worker threads, so the app's main thread keeps running while the dialog is up; silent custody calls take a few milliseconds and stay on the main thread.
Whether the Keychain may show a dialog is one setting for the whole process, so every custody call in the process, of every custody name, Reset's removal of Chromium's window key included, waits for the one before it (`inKeychainTurn`): no silent call turns the dialog off under a waiting read or is allowed a dialog of its own, and each waits until the person answers.
The Keychain trusts the app that created an item by its signature, so a release signed by another team reads the items as locked until that gesture.
The login keychain's lock is kept per session, so the store is unlocked only for a run in the account's logged-in session, where the log in unlocked it.
`start-at-boot` starts the run there, as a login agent, at boot too once the Mac logs the account in automatically ([run](run.md), "Starting at boot").
Where an installed Mac app's window starts that same run through that agent and opens beside it ([run](run.md), "The window starts it"), Secrets, their confirmations and the Unlock dialog come from the run, in the logged-in session; where the window runs its first mate itself, as when the command cannot start or after Start it here, they come from the window's own process.
A run outside that session, such as one typed over a remote connection or a system job an earlier version set up, reads Secrets as locked, never lost, even after the account logs in at the Mac.
Unlock cannot help it: the window opened beside it asks the run's own process, which cannot show either dialog ([run](run.md), "The window opened beside it").
On Linux it composes the Secret Service custody, polkit and the custody's own unlock.
On Windows it composes the Credential Manager custody and Windows Hello with the password behind it ("Trusted approvals"), with no Unlock, the confirmation's dialog belonging to the app's focused window (`confirmationWindow`, `src/main/windows.ts`) or standing on its own in a run with no window.
Where the platform's native store cannot load (no Security framework, no libsecret, or no Credential Manager), the app supplies no capability rather than a tab that cannot open.
The custody opens the login keychain by its path under the home folder the account's user record names, never the default keychain, because a run outside the logged-in session, such as a system job, can get the Mac's System Keychain as its default.
That path ignores `HOME`, so a check that injects this composition reaches the account's real login keychain even under a throwaway home folder; only the data-folder rule above keeps end-to-end launches off it, and a check names a scratch keychain file instead.
A data folder removed while its flavor's custody items remain opens as `tampered` (Reset Infinitary removes those items with the folder, `docs/reset.md`), the same reading as a rolled-back rules record, and offers a restore from recovery files or Start over ("Starting over").

## The vault

Each value is a record under the selected Secrets home's `values/` directory, sealed with AES-256-GCM under a key derived from the root (HKDF-SHA256) and bound to its own metadata.
The existing home is `<userData>/secrets`; a recovered home is `<userData>/secrets/recovered/<generation>`, selected only by its native custody item.
Each record's metadata carries a check under a separate derived key, so a relabelled or re-versioned file is left out rather than shown or repaired.
Adding or replacing a value writes a private temporary file, syncs it, renames it over the old record and syncs the folder, and raises the version.
There is no reveal: the owner opens a value only to deliver it to an approved recipient, or for the person's Copy value ("Copying a value").
The protected owner serializes replacements and compares both the displayed version and an opaque revision derived from the exact sealed record before writing.
The Settings form and a Forget offer carry that revision, so removing and re-adding the same reference cannot make an old form or offer apply to its replacement.
The revision is derived when metadata is read, without changing existing records' authenticated encoding.
Metadata includes an environment label, which grants no authority.
A record an earlier version sealed with project/computer discovery links keeps them inside its authenticated bytes: it still opens, its revision is unchanged, and the links are never read as metadata or written again.
Replacing such a value writes the record without them.
Removing or replacing a value invalidates the prepared program uses of that secret, including a reference removed and added again under the same displayed version (`secretWrites`, each secret's own count of writes); another secret's write leaves them.
A prepared service use still ends on any secret's write or any saved change (`authorizationCurrent`), within its own 300-second end.
Prepared uses compare the sealed-record revision before consumption and after opening each value; an authentic record substituted at the same version cannot change an already reviewed use.
A prepared use keeps each secret's name, environment label, reference and version from the record it read, so a later replacement never renames what its approval shows.
This binds an edit or use to its record; it does not turn the value files into a rollback-proof store.

## Protected rules

The authority record (`<userData>/secrets/authority.json`) holds the rules, the enrolled approval devices and the home they bind to, under a revision number.
Its check is keyed by the root, and its head (revision and digest) lives in custody, so an agent-written, edited or older valid record is refused.
A refused record makes the rules `tampered`, and every use answers unavailable until the captain restores a recovery backup or starts over ("Starting over"), each under fresh authentication.
Saving needs a fresh local confirmation of that exact revision; it writes the next record, moves the head in custody, then renames, so an interruption leaves one record that matches the head.
A rejected native write keeps its pending record and retires the live owner; reopening reconciles a matching head without repeating the write.
An old or absent head beside a pending record remains unavailable while the process that attempted its native write is still running, even after reopening the owner.
A fresh process first reads custody: a matching pending head finishes the save, a readable old head keeps the last committed authority and discards the unconfirmed candidate, and an absent first head discards that candidate and initializes empty authority.
Locked or unreadable custody discards nothing.
Restart recovery never retries the discarded proposal, needs no backup and permits a new freshly authenticated save.
Rules apply to every required secret together: Never precedes Ask, then Allow, and no match asks.
An Allow rule always names one operation key; there is no wildcard Allow.
The crew's `check` evaluates a run against the rules without journaling, approving or running anything (see "The crew's pre-check").
A person calls a rule a saved decision, and makes one only on a use's approval card (see "Saved decisions").

## Trusted controller

`SecretsSettings` in `src/core/secrets/settings.ts` is the app's Settings/controller interface, constructed without access when the host supplies no Secrets capability.
The core dispatcher composes its routes from `src/core/secrets/handlers.ts`, retaining request validation and authority checks in the dispatcher before calling the controller.
Its channels serve its metadata and captain controls to every window that controls the first mate, and the controller checks which window asked for each action ("From a window on another computer"); the native export dialog writes metadata history through the private-file owner on the computer the window is on.
Settings → Secrets is built around keeping a secret; deciding a use happens on the exact-use card.
The Protected secrets section counts the secrets when storage is available, and a badge appears only when storage is locked, unavailable or needs recovery.
Where storage needs recovery, the notice says Infinitary can no longer read what this computer keeps and offers Recovery options, which opens Backup and restore, and Start over ("Starting over").
A line under its buttons says what Start over clears and that it cannot be undone, because a platform's own confirmation may not say: Linux's polkit shows only the installed policy's message.
A waiting request shows as one line naming its secrets, with Review request, which brings the exact-use card forward in that window alone without replacing its live choices, and Cancel request, which cancels that use.
While confirmation is in progress, Review request does not open another card.
Searchable rows lead with each secret's name and its place (the optional environment) in quiet text, and say which task last asked for it and when, or that it is waiting, in use or not used yet.
The view's `lastTask` carries that task's title: the controller reads it from the task its own coordinator saw, or from the task a crewmate's intent names in the history (`taskIntent`), so it survives a restart; a request no task made, or by a task the home no longer knows, names only when.
A reference appears only when another secret has the same name and place.
Opening a row offers Copy value, Replace, Forget and that secret's saved decisions; a temporary read shows on the row as Reading until a time, beside End access.
A hidden entry's row (the view's `kept`, "App sign-ins") instead says Infinitary keeps it for a sign-in made in Integrations and offers Manage in Integrations; the controller refuses Replace and Forget on it.
A server's key (the view's `kept` with `forProgram`, "Programs that keep running") says Infinitary keeps it for a server added in Integrations and gives it to the server each time it starts, without asking, and offers Copy value and Manage in Integrations with no saved decisions; the controller refuses Replace and Forget on it too.
Secure entry asks for a name, the masked value and an optional place, never a reference: the controller makes one from the name when saving.
Both places that take a value, secure entry and an ask's fields, draw it in `SecretField` (`src/renderer/src/design/core/SecretField.tsx`): a password input that holds the value itself, so a pasted key or certificate keeps its line breaks, which a plain password input drops, while the value stays as hidden from accessibility as any password field.
The form locates the returned entry through the controller's `saved` receipt; replacements keep their existing reference and exact-record checks.
The Access, history & recovery footer opens a page with Saved decisions and Approving devices under Access, and Use history and Backup and restore under History and recovery.
Back returns to the footer or Recovery options without clearing the search.
The main page ends with Signed-in sites in every storage state (`docs/task-browser.md`, "Signed-in sites"): they keep their own storage, outside the protected owner, and the section says so (the consumer register's Remembered websites row).
A task's allowance shows on its secret's row as the program and the task, beside End access, which ends it at once ("Allow for this task").
Saved decisions are the existing Never, Ask and Allow rules, each as one plain sentence with Remove, which proposes the rules without it and asks on that decision's row ("Asking in place"); the page has no rule editor and no rehearsal form: the crew checks a run before asking.
A decision is saved only from an approval card: Always allow saves an Allow for that exact run, and Not now saves nothing.
A Never or Ask an earlier version saved keeps applying and is listed with Remove, but nothing makes a new one.
The exact-use card's title names the secrets and the program that receives them, such as "Give the App Store Connect key to python3?", and the task that asked stays in the line above the title; a service's use names the secrets and, in quotes, the task that asked.
Its body is labelled rows, one fact each, at one width of at most 44rem (`secretApprovalBody` in `approvalCard.ts`, words in `SECRET_APPROVAL_CARD_WORDS`).
The rows are Secret (each secret's name and the variable it goes in as), Runs (the command as a shell reads it, in single quotes and never with backslashes) for a program, with the working folder in the fold, or Sends to and Request for a service, then Crewmate's reason in quotes, or, when no task asked, Its reason with a line saying Infinitary itself asked (INF-7339's approved card).
On a narrow card, 480 pixels and under, each label sits above its value.
Every checked fact, reference and version folds under one disclosure, what is not checked among them, ending with the sentence that allowing approves no separate action.
Last, just above the footer, one line beside each allow button's name says how far it reaches (the design skill's choice line, `inf-asks-buttons`): Only this time "This run", Allow for this task "python3 with this secret, running any script", and Always allow "This exact run, from any task, until removed in Settings", or, for a run inside the asking task's working copy, here or on a computer that runs work, "This exact run in this project, on any of your computers, from any task, until removed in Settings" (`alwaysProject`), and for any other run on a computer that runs work "This exact run on <computer>, from any task, until removed in Settings" (`alwaysOn`); then one muted line says what receives a secret can keep it and each yes asks for the person's fingerprint or password.
Each line carries `data-secret-allow`, `once` or `lasting`, so a window that offers fewer answers leaves the others' lines out.
A failed or unavailable confirmation's status stays the body's first line.
That disclosure, Everything that was checked, says each check in words, one line each (`checkedFacts` in `approvalCard.ts`, words in `SECRET_CHECKED_WORDS`): the program, its interpreter and each file argument by path, whether each runs from a private copy or where nothing the person runs can change it, and the first characters of its fingerprint; the arguments as a shell reads them; the working folder; which variable gets which secret; that output stays private; and what is not checked.
A service's request lists where it goes, what it asks, its result, whether it only reads, and its fingerprint.
The card names each secret among every saved one exactly as Settings does (`secretNames.secretName`): its place when another secret shares its name, and its reference only when name and place both repeat.
A program run starts with the checked program's own path, never the requester's word for it, so a look-alike script shows where it is.
Use history offers export, explicit deletion and storage use.
Adding a secret needs no reference: the controller makes a stable one from its name, never one an existing entry, a saved rule or the history names, and answers with it.
A replacement names its reference; one without a reference is refused.
The command-search entry focuses the Secrets heading in every availability state, and the forms and their actions use the ordinary keyboard controls.
Enabled controls carry no disabled-reason label; unavailable actions keep their current explanation.
Secure entry passes a value directly to the protected owner and returns metadata, never the value, its prefix or an encoded substitute.
It raises app-authored cards for exact uses, and asks in place for forgetting, removing a saved decision, stopping a device's approvals and history deletion ("Asking in place").
A card's private offers are spent once through host chrome; a saved card from a previous process is inert, and an agent-written card cannot mint one.
An Allow click still requires fresh system authentication; a failed or unavailable confirmation leaves the request waiting and reopens its card.
Remove only proposes a change, and native confirmation covers the exact proposed revision.

### Copying a value

Copy value on a secret's row puts its value on the clipboard of the computer where the person confirms the copy: it is the one way a person reads a saved value back.
It covers the person's own secrets and a server's key; a sign-in's hidden entry ("App sign-ins") offers none, and the owner refuses one.
At the first mate's computer, each press asks that computer's own confirmation (Touch ID or the password on a Mac, Windows Hello or its password, polkit on Linux); on a Mac and a Windows PC its dialog names the secret, while polkit shows only its installed policy's message.
A copy never rides an earlier confirmation, a saved decision or a phone approval.
Where this computer cannot confirm, the button is off with a line saying why (the view's `copy` `no-confirmation`).
The owner (`ProtectedSecrets.copyValue`) checks the row's version and revision before and after the confirmation, journals the copy as requested, approved and consumed before it opens the value, and refuses when the journal cannot be written.
For a home copy, it hands the opened value to the host's writer and zero-fills it afterward; no answer, view or saved file holds it.
A writer that throws ends the use `unknown`, since the clipboard may have changed, and one that writes nothing ends it `unavailable`.
The row then says until when it stays (the view's `copied`), with Clear now; the controller clears it after `SECRET_COPY_SECONDS` (90), on Clear now and when the app quits, and only while the clipboard still holds this copy, so something the person copied since stays.
A second copy replaces the first and starts the time again; a copy that fails to write leaves the first one's clear in place.
For a home copy, the row's status says Copied by you and when, and the history lists the copy as Copied by you, with no program or reason.

The host's writer (`HostCapabilities.secrets.clipboard`, `src/core/secrets/clipboard.ts`) is composed in `src/main/host/electronHost.ts`, for a run on the person's own data folder only.
On macOS (`darwinSecretClipboard.ts`) it writes through NSPasteboard for this Mac alone (`NSPasteboardContentsCurrentHostOnly`), so Universal Clipboard never carries it, with the nspasteboard.org Concealed and Transient markers that clipboard history tools skip; the clear compares the pasteboard's change count.
On Windows (`windowsSecretClipboard.ts`) it writes through user32 with the formats that keep the text out of clipboard history and off the cloud clipboard and that clipboard monitors skip; the clear compares the clipboard's sequence number.
On Linux (`linuxSecretClipboard.ts`) it writes through Electron's clipboard, which carries no such marker, so the row says a clipboard history tool may keep it, and a tool that shares the clipboard with other devices may carry it there; the clear compares a keyed digest of the clipboard's text.
A value that is not UTF-8 text writes nothing on any of them.
What the person pastes it into can keep it; the clipboard's time limits only how long it waits there.

In a paired Mac window set up to approve, each copy needs that Mac's own Touch ID, without password or watch fallback.
The home makes a single-use challenge for the shown version and revision, verifies it against the current key enrolled for that pairing, and journals the copy before opening the value.
Only the signed request's reply carries the value, over the paired connection to the requesting Mac's main process; there is no renderer or command reply with the value.
That Mac uses its concealed, current-host-only writer, not the home clipboard, and owns the 90-second clear and Clear now.
The row records when the copy was authorized.
Use history says Copy authorized on and names the Mac that signed the copy.
The journal's completion records the home preparing the reply, not confirmation that the value reached the Mac's clipboard.
A paired window without Touch ID, enrollment, or a home that supports signed copy cannot copy there.

### Asking in place

Forget on a secret's row, Remove on a saved decision, Stop approvals on an approving device and Delete history ask on the row they are about, never on a card, so the window stays on Settings.
The row's buttons turn into the question: its title, its sentences, Keep and the danger answer, as Remove project asks in Settings → Projects (`SecretQuestion.tsx`).
Keep takes focus once the answers are ready, even if a change notification shows the question before the request finishes, so Enter never confirms by default.
The controller still makes a one-time pass for each answer, as it does for a card, and carries the open question on the view (`question`, `secretQuestionSchema`): what it is about, its words and both passes.
The page answers with the `answer` action on `inf:secrets:action`, naming the pass; the controller spends it once and runs that answer, checking the secret's exact version and revision, or the authority revision, as the card did.
A pass the controller did not make, one already spent, one from before a restore, Start over or restart, and a card's offer sent as an answer do nothing; a question's pass sent as card chrome does nothing either.
One question is open at a time in each window: starting another Secrets action there drops it and its passes, and so does closing its row or area or leaving Settings, which answers Keep.
Remove and Stop approvals ask the system to confirm after the answer and save nothing when it is cancelled or fails; Forget and Delete history never ask it.
When the first mate cannot confirm locally, its row starts a handoff to a reachable approving Mac that negotiated signed removals.
That Mac shows the confirmation on its Secrets page, outside the originating row; if it already has a question, the handoff does not start and leaves that question intact.
Keep returns focus to the button that asked; after Forget, focus moves to the next secret, or Add secret when none is left.
Each window that controls the first mate asks its own: the view it reads carries only the question that window asked, and only that window can spend its passes (`askingWindow`, `src/core/secrets/fromAWindow.ts`).
A paired phone never sees these questions: it has no Secrets page.

### From a window on another computer

Settings → Secrets opens in every window that controls the first mate, at the same bar as on the first mate's computer: the list and its search, Add secret, Replace, Forget, End access, Review request and Cancel request on a waiting request, Use history, Delete history, and Export history, which saves on the computer the window is on.
`inf:secrets:shown`, `inf:secrets:view`, `inf:secrets:entry`, `inf:secrets:action` and `inf:secrets:history` reach views (the contract change `secrets-from-a-view`), and `SecretsSettings` checks which window asked through the connection's `askingView`, never a value the window sends.
The connection answers those five only to a computer's window that lists the change: a phone keeps its own approval requests and is refused them, as an older window is.
The window hears `inf:secrets:changed` as the first mate's computer does, and reads the page again each time its link comes back, since a change made while the link was down sends nothing.
The controller refuses, from another window, what only the first mate's own window does (`ONLY_IN_ITS_OWN_WINDOW`): unsigned Copy value and Clear now, which otherwise use that computer's clipboard; Backup, Restore and Start over; and a phone's Approves secret uses, which can add authority, except while the first mate's computer cannot confirm the person ("Setting up from a computer that controls it").
Each answers with one status line naming the first mate's computer and changes nothing, and the window's page shows those buttons off with the same line.
Unlock and Set up keyring from another window never run the store's prompt, which shows only on that computer's screen.
Where the first mate's store is GNOME Keyring, the view says so (`keyringPassword`), and the window takes the keyring password instead (`KeyringPasswordForm`), twice when it sets up a new keyring; Unlock carries it once inside the request (`password`, the contract change `secrets-keyring-password`), and the controller opens the keyring with it ("Opening GNOME Keyring with its password"), zero-fills its copy and records nothing of it.
A password that leaves the keyring locked answers that it was wrong, and one sent for a keyring that no longer needs it answers that the keyring changed.
For any other store the window shows Unlock off, with a line saying only that computer's own screen opens it.
Add secret from another window never sets storage up: setting it up asks that computer's own system, so it answers with the same line until Secrets is set up there.
Typed values cross only inside the request, as on the first mate's computer, and nothing logs them.
The question open on a row and the status line under the list are kept for each window, so a Forget asked in one window never shows, or answers, in another.
Each secret or use-history change a window on another computer makes - adding, replacing or forgetting a secret, ending access, cancelling a waiting use and deleting history - adds one feed line naming that computer and the secret (`secretChangeLine`), and End access from there writes no Activity line of its own beside it; a change from the first mate's own window adds no such line.
A window whose first mate's computer does not list the change shows the Secrets tab with one line saying to update Infinitary there and sends none of the five requests (`secretsNeedUpdateThere`, `viewBackend.ts`).
The first mate's card for a page or a row of Secrets opens it in the window it was pressed in; an older window still refuses it there.

### Asking to keep a secret

An agent that needs a secret the captain has not kept asks for it by name, place and reason, never a value, and Infinitary draws its own masked field for the captain to type it (INF-4239, the captain's direction A).
A crewmate runs `infinitary-secrets-axi ask --name '<name>' [--place '<place>'] [--how '<HTML>'] --reason '<why>' --id <ask>`; `--replace <reference>` names a kept secret that stopped working, and `--secrets '<JSON list>'` asks for several on one card.
The name is short, and a place is only a label that tells two secrets of one name apart, such as staging, never where to get it.
When the captain must make or find the secret, `--how` says how ("How to get it" below).
A crewmate on a computer that runs work asks the same way (INF-4239's piece 2): its command sends the ask, or the withdrawal of a waiting one, to the home with one work request, `inf:work:secret-ask`, which carries names, places, references, a reason, the ask's id and its how-to, and never a value (`placedSecretAskInputSchema`, `workSecrets.ts`).
The home must take such asks (`takesSecretAsks`: the computer takes uses and lists `secret-asks-elsewhere`), and the task's spec then carries `secretAsks`; `SecretsSettings.askElsewhere` answers it as the same ask as one here, for the task the work route names, never the request's words, so the card goes up on the home, the captain types the value there or wherever the card is answered, and the task hears the outcome once through its inbox.
A home that does not list the contract change `secret-ask-how` gets the ask without its how-to (`offerAsks`, `secretUses.ts`), and the ask's answer says so (`without: "how"`), so the crewmate puts the steps in its report.
A computer without the change keeps its `ask` answering `unavailable` with words telling it to name the secret and its place in its report, so the first mate can ask with `ask_secret`.
The first mate asks the same way with its `ask_secret` tool, whose `how` is the same how-to.
`SecretsSettings.askToKeep` answers at once: `waiting` while the card asks, `kept` with each reference when every secret it names is already kept under that name and place, so no card goes up, or `unavailable` with words where Secrets is not offered or the secret it replaces cannot be read.
Asking again with a waiting ask's id raises nothing new, and `cancel <ask>` (or `ask_secret` with `cancel`) withdraws it.
`status <ask>` reads the task's own ask by that id (`SecretAsks.askStatus`): `waiting`, or how it ended, `kept` with each reference, `not-kept` or `withdrawn` with why, never a value.
An ended ask's outcome is remembered only until the app restarts, since it already reached the asker's inbox once.
A task on a computer that runs work reads it from the home with the work route's `status` order when the home lists `secret-ask-status`; with an older home, `status` answers that an ask's state cannot be read from that computer.
A waiting ask is kept in `<userData>/secret-asks.json`, which holds names, places, reasons, how-tos and references and never a value (`SecretAskBook`, `asks.ts`); after a restart each comes back with new passes, and a closed task's ask ends.
`SecretsSettings` answers each ask through `SecretAsks` (`askToKeep.ts`), which raises the ask's card and spends its Save with the controller's own passes and protected owner.

The card is Infinitary's own (`askCard.ts`, INF-5516's plan), one column at one measure.
Its title names one or two secrets short, or counts more, and says Replace when every secret on it replaces a saved one.
Its body is the asker's reason in quotes with who wrote it, then, when the asker gave one, the "How to get it" part.
Its answers are Don't save, an ordinary one-time pass, and Save secret (Save secrets for several), a host effect `secrets-keep` whose argument names the fields (`SecretKeepOffer`) and whose id is a pass only `keep` spends.
The window draws one masked field per secret below the body, at the body's measure and left edge (`SecretAskFields.tsx`), outside the card's frame, so the body's own script never reads it.
Each field's name sits above it, with its place and, for a replacement, the version it replaces, and one line under the fields says where the values go.
Tab reaches each field, Enter moves to the next, and Enter in the last saves.
Save sends the values with the pass in their own request, `inf:secrets:keep`, never as a card choice, so a value never reaches a card answer, its thread, the task record or a log; a Save sent as a card choice does nothing.
The controller spends the pass before it writes, puts each value straight into the protected owner as Add secret does, zero-fills its copy and records nothing of it.
A missing value, a spent or stale pass, or a closed task's ask keeps nothing.
A Save that cannot finish leaves the card up with new passes, and the window or phone that pressed it says why once, outside the card's body (a window above the body, the phone beside the card's buttons, kept through the card's new passes), while a card a restore changed says why above its rows: storage that needs recovery points to Settings, and a replaced secret that changed since the card asked names its current version.
While storage is locked and the computer has an Unlock, Unlock is the card's one step: a warning heads the body saying storage is locked and what to do, Unlock takes Save's place and no field is drawn, so nobody types a value Save cannot keep.
The card reads the lock when it is raised, again after a restart, and when a Save finds it locked, which then answers only that nothing was saved.
Once Unlock opens storage the card comes back with its fields and Save; an Unlock that leaves it locked keeps the warning and says to unlock again, on a Mac choosing Always Allow on each Keychain dialog.
A Linux store with no keyring, or no store at all, does the same with its own step ("When the store needs setting up"): Set up keyring, or Check again with what to install, holds Save's place, read when the card is raised, after a restart and when a Save meets it, and a press that leaves it missing says so on the card; no answer for these says to try Save again.
What was kept stays kept, and the card asks again only for the rest.
When the ask ends, its asker hears once, through its inbox (`secrets-ask-ended`), each kept secret's name, place, reference and version, that the captain chose Don't save, or that it was withdrawn; never a value.

#### How to get it

When the captain must make or find a secret themselves, the asker says how in an HTML fragment it designs for that case (the captain's write-in on INF-5516's plan: freeform, guided by instructions, never one form for every case).
Numbered steps suit a sign-in and a few presses, a grid of exact names in `<code>` suits scopes to tick, a table suits several places, and `<details>` folds what most people need not read; the command's help and `ask_secret`'s `how` parameter say so.
`secretAskHow` (`askHow.ts`) checks closed facts about it and draws it again from its parsed elements, never the asker's own string: only text, headings, paragraphs, lists, tables, details, figures, code, kbd, mark and links; a class only from the frame's layout classes (`inf-mono`, `inf-muted`, `inf-row`, `inf-grid`, `inf-panel`); no script, style, field, picture, id, `data-` or `on` attribute; and every link a safe address (`isSafeCardHref`) holding only text, which is that address with or without its `https://`, so the captain sees where a link goes before signing in there; and no list `start`, since the card numbers each list's steps from one.
A refused how-to asks nothing, and the asker hears why in words it can act on.
The card draws it under the heading How to get it, with steps numbered in circles, and a line under it says who wrote it and to check each address.
The masked fields stay outside the frame, so nothing in the how-to can read them.

Another Mac's window and the phone answer the same card: each lists the contract change `secrets-ask` in its hello and sends Save through the same request over the connection.
A view that does not list it gets the card without Keep in Secrets (`frameWithoutUnreadActions`, `taskAllow.ts`) and shows the card's line saying where to answer it, which a view that draws the fields hides (`data-inf-secret-elsewhere`); its Don't save still works.
The card lint refuses an agent's own card that holds a password field and points the agent to the ask (`PASSWORD_FIELD_REFUSAL`, `cardLint.ts`).

### Bringing secrets from another tool

A captain who keeps secrets in another tool, such as Automic Vault, a `.env` file or the macOS Keychain, brings them into Secrets without any agent holding a value (INF-4718's plan): the reverse of `inject`.
A crewmate runs `infinitary-secrets-axi bring --from '<JSON>' --reason '<why>' --id <bring>`, where `--from` names the tool in its own word, the source, how its output holds secrets and the names it wants (`SecretBringRequest`, `bring.ts`).
The source is a program to run, `{"run": [argv], "folder"?}`, or a file to read, `{"file": "<absolute path>"}`.
`reads` says how the output holds them: `value` is one secret (exactly one named), `lines` is `NAME=value` lines as a `.env` file writes them, and `env0` is entries ended by a zero byte, as `/usr/bin/env -0` prints; `trim: "newline"` drops one line end from a `value`.
`json` reads exact, case-sensitive field names in one top-level object; it never discovers names from the output, follows paths or coerces non-string fields.
A missing field is `not-found`, a non-string field is `not-text`, and malformed JSON or a repeated requested field keeps nothing.
Each named secret may take another name (`as`) and a place, or replace a kept secret by its reference; `lines` may leave the names out, and Infinitary then reads the source first and lists every name it found before anything is kept.
A shape with any other field is refused, and the command answers at once: `waiting` while the card asks, or `unavailable` with words, and `status` and `cancel` take the bring's id.

The command binds its source before the card goes up (`bindSource`, `bringSource.ts`): a program by its real path and digest, found from the folder (the shell's own when none is named) or on the search path, the interpreter its `#!` line names by path and digest, and the folder by its real path; a file by its real path and digest.
Without `uses`, unlike `inject`, the program runs where it is installed, never from a private copy, because a tool often works only from its own place and a system program such as `/usr/bin/env` will not start from a copy at all.
Just before it runs, the press checks every digest again; a program, interpreter, folder or file that changed ends the bring `changed` with nothing run or kept.

The card is Infinitary's own (`bringCard.ts`): its title names how many secrets and the tool, and its body the tool in the asker's word, the exact command line or file, the folder, the asker's reason in quotes, and what the press does and never does.
The window draws one tick box per secret between the body and the buttons (`SecretBringPicks.tsx`), from the Bring into Secrets button's host effect `secrets-bring`, whose argument names the rows (`SecretBringOffer`) and never a value.
A name Secrets already keeps under that place arrives unticked and says which version it would replace; a value the source holds as empty, larger than 1 MiB or not UTF-8 text arrives unticked and cannot be ticked.
Tab reaches the rows, the arrows move between them, Space ticks and Enter brings.
Bring into Secrets sends the pass and the ids of the ticked rows in their own request, `inf:secrets:bring`, never as a card choice; Don't bring, and Read it for a `lines` source with no names, are ordinary one-time passes (`secrets-decision`).
The phone draws the same rows on the card's face, between the body and the buttons, outside the card's web view (`PhoneSecretBring.swift`, `PhoneCardBring.swift`): Bring into Secrets stays on the face, never under the thread's field, waits for a tick, and sends only the pass and the ticked ids through the same request.
A Bring the home refuses, such as one while storage is locked, leaves the card up with its ticks, and the phone says why beside the buttons; the words stay if the home raises the card again with new passes, as a Save's do.
The phone presses Don't bring and Read it as it presses any choice, since they hand nothing out; the other Secrets cards' one-time choices, except an ask's Don't save, still wait for the computer (`PhoneSecretBring.isDecision`, by the bring card's id).
An iPad's keyboard reaches the rows as the window's does: Tab reaches them, the arrows move between them, Space ticks and Return brings.
A bring that hands kept keys to its program (`uses`) is approved where Bring into Secrets is pressed: a phone, Mac or Windows PC set up to approve signs the press as it signs an Only this time ("Remote decisions"), and the first mate's computer confirms only a press made in its own window.

On the press the controller spends the pass, journals the bring, and runs the program with only the recipient's base variables and none of Infinitary's secrets by default; it discards error output and reads standard output through a pipe into this process's memory, never a file (`readSource`).
For a trusted command that needs an unlock key, `uses` maps environment variable names to discoverable kept references, for example `{"VAULT_SESSION":"vault-session"}`.
This requires explicit names to keep; it is not allowed on a file source or for commands with file arguments.
The card names each reference, version and receiving variable, and the system separately confirms delivery for this run only.
A press from a paired view carries that view's signed decision in `inf:secrets:bring` (`decision`), which the home checks as it checks a use's Allow, in place of its own confirmation; a press from a paired view with no decision, such as a phone not set up or one from before this, is refused with words and runs nothing, and a decision that does not pass ends the bring `failed` with nothing run or kept.
The same protected recipient checks, snapshots, version checks and saved Never decisions as `inject` apply; a saved Allow does not skip confirmation, and a bring never creates a saved rule.
Only the named command receives the supplied keys; it is not sandboxed and must be trusted to handle them.
The key-use journal names the approved program and the input references, not values.
A source that prints more than 8 MiB is stopped and keeps nothing, and one that ends with an error ends the bring `failed` with only its exit code or signal.
The readers (`bringReaders.ts`) parse the output's bytes, and each ticked value goes straight into the protected owner as Add secret does, checking a replaced secret's exact version.
Every Infinitary buffer that held output or a value is filled with zeros once the press ends; a read held for the captain's picks is filled with zeros on Don't bring, at expiry or when the bring ends any other way, and nothing is held across a restart.
A waiting bring is kept in `<userData>/secret-brings.json`, which holds the bound source, names, places and the reason and never a value, so a restart ends it `expired` and tells its asker.
A bring waits the request lifetime from its card, and again after a read.

When the bring ends, its asker hears once through its inbox (`secrets-bring-ended`): each secret's name, place and outcome (kept with its reference and version, skipped, not-found, empty, too-large, not-text or changed), or that it was not brought, failed with its exit code, changed, expired or withdrawn; never a value.
The journal records each run or read of a bring's source, Read it included, as a use whose `requested` line names the tool (`brought`) and the references it would keep, and Settings → Secrets → Use history shows it as brought from that tool.

#### A tool on a computer that runs work

A crewmate on a computer that runs work brings from a tool there the same way (INF-4718's plan, piece 4): the source is bound there, by that computer's command (`SecretBringsThere`, `src/core/helper/secretBrings.ts`), and the card goes up on the home.
The home must take such brings (`takesSecretBrings`: the computer takes uses and lists `secret-brings-elsewhere`), and the task's spec then carries `secretBrings`; every step rides one work request, `inf:work:secret-bring`, for the task and computer the work route names, never the request's words (`SecretBrings.elsewhere`).
`bring` sends the bound source, names, places and the reason, and the home's card adds the computer's name ("On computer") above the command, and the journal names it on the bring's use.
That computer then waits with `next`, which answers once the captain presses: the source exactly as the card showed it, how to read it and which names to read, the ticked rows' names for Bring into Secrets or every name for Read it.
It checks every digest again, runs or reads the source as a bring here does, reads only those names, fills every buffer with zeros, and sends them once with `deliver`, each value in base64, or how the source ended (`failed` with its exit code or signal, `changed`, too large or invalid JSON).
The home judges each value again (empty, larger than 1 MiB or not text), seals the ticked ones and tells the asker as it does for a bring here; a delivery for another run, computer or a bring that ended keeps nothing.
The values cross only the authenticated work route, as base64 strings that JavaScript cannot fill with zeros, and the home answers `inf:work:secret-bring` outside the call ledger, so no delivery is kept there.
A press waits at most the request lifetime for the delivery and then ends the bring `failed` with words saying the computer did not send it; once the home hears that the task's conversation there closed or restarted, each of its waiting brings ends `withdrawn`.
A bring with `uses` works there too when the home lists `secret-bring-uses-elsewhere` (INF-11366's plan, part 7): that computer binds the program as a bring here binds one, from private copies in its app's `secret-runs` folder with its output captured and no file argument, and sends the bound recipient with `bring` (`unlock`), whose `env` is the mapping.
The home prepares the same one-time use with those facts (`ProtectedSecrets.prepareBringElsewhere`): the same card rows, saved Never decisions on that computer's run, a saved Allow that never skips the confirmation, and the same approval where Bring into Secrets is pressed.
After that confirmation, the home's last authorization check hands the keys to the press's run (`SecretBrings.handThere`), and the next `next` call receives them once, in base64 beside the run (`keys`), after the check holds once more; the same call asked again after a cut-off receives them again, and any other call receives none.
That computer starts only the program it bound, with the keys in its environment, after checking every digest again, fills the key buffers with zeros, reads only the asked names from what it printed, and delivers them as any bring there does; its private copies go when the bring ends.
The home journals the keys' use as ended by what was delivered, as a bring here records it: read output as exit 0, a failed run by its code or signal, a changed program as invalidated, and a bring that ended after the keys left with nothing delivered as unknown.
A computer whose home does not list the change refuses a bring with `uses` before anything is asked, and a home sends `keys` only for a bring that came with `unlock`, so an older computer never receives them.
A computer whose app or home does not list the change keeps its `bring` answering `unavailable` with words telling it to name the tool and secrets in its report.
Another Mac's window and the phone list the contract change `secrets-bring` to draw the rows and send Bring; a view that does not, such as a phone from before it, gets the card without Bring into Secrets, and with a line, hidden in the card's body until the host leaves the button out for that view, saying to pick in Infinitary's window on the first mate's computer.

#### How a move starts

A move starts from the captain's words to the first mate, or from Settings → Secrets' Move from another tool, beside Add secret, and the command of the same name (`secrets.move`), which go home and start the ask in the message box for the captain to name the tool (`startSecretsMove`, `src/renderer/src/settings/secretsMove.ts`; INF-4718's plan, piece 2).
The drafted ask asks for one crewmate on the first mate's own computer; a captain whose tool is on a computer that runs work names that computer in their words instead, and a bring is offered there too ("A tool on a computer that runs work").
The first mate's `ask_secret` description says, in one sentence, that secrets already in another tool are never asked for: a crewmate moves them with the `bring-secrets` skill.
That skill is the built-in runbook Moving secrets in (`resources/runbooks/bring-secrets/`), which holds the skill and nothing else, so no session is served any of its guidance: every crewmate's skill list carries its name and one-sentence description, and a crewmate opens it only when its task is a move.
The skill holds the rules - never run a command that prints a value, never open a secrets file, names only, one bring per source, the source left untouched - and each tool's recipe is its own file beside it, read only for the tool being moved: Automic Vault (`av list --json` for names, then one `av inject +NAME ... -- /usr/bin/env -0` read as `env0` for the value used everywhere and one per project folder with the project's name as the place), a `.env` file (read as `lines`, its names listed on the card first) and the macOS Keychain (`security find-generic-password ... -w` read as a `value`).

### Saved decisions

The approval card's answers are Only this time, Allow for this task (for a task's ask), Always allow (Allow for 10 minutes for an eligible read instead) and Not now, drawn as Not now, the lasting allow, Allow for this task, then Only this time, so the refusal stands apart from the allows.
A computer that cannot confirm the person (`canConfirm` false, such as a headless start, a Linux install without the polkit action, or a Linux session polkit refuses or that has no polkit authentication agent) offers no allow it cannot carry out, read when the card goes up (`SecretAllowsWhere` in `approvalCard.ts`).
With an enrolled phone, Mac or Windows PC, the card keeps Only this time, Not now and, for a task's ask no saved rule covers, Allow for this task, because that device signs those from the card's own actions, and its fine print says to allow from those devices, each named by its label (`secretApprovers`), so the person knows which one the use waits on; a press of Only this time or Allow for this task in this computer's own window asks the system nothing and brings the card back with that same line.
An enrolled Mac or Windows PC whose Can control your first mate is off is left out of that list and of the count `SecretAllowsWhere` reads (`ProtectedSecrets.approvers`, which asks `approvesSecretUses` of each key's paired device), because its window is refused; a computer whose only enrolled device is such a computer reads as one no device can allow.
While this computer cannot confirm the person, `inf:secrets:approvals` sends the same labels as `approvers` (`secret-approvers.md`), so another Mac's window and the phone name those devices under the card too, and never send the person to this computer or to an approver setup it would refuse; with no enrolled device they add nothing, since the card already says so.
With no enrolled device, a fresh use raises no card at all ("On a computer that cannot confirm you"); a card already up when the computer stops confirming offers only Not now, and a line in place of the allows says this computer cannot confirm the person and that on Linux the .deb or .rpm package installs that confirmation where an AppImage cannot.
`LocalApprovals.confirmEach` itself never asks the system to confirm while it answers that it cannot.
Always allow asks the system once for two proofs (`LocalApprovals.confirmEach`): one for the shown use and one for the next authority revision with an Allow rule naming that use's operation key for each of its secrets.
The use starts first, because the new Allow meets this run and a saved decision that meets a waiting use ends it; the rule is saved as soon as the program has started (`approve` with `until: "launched"`), while the confirmation is fresh, so a run of any length keeps its decision.
Because Never outranks Ask and Ask outranks Allow, every Ask rule on one of those secrets that covers the run is dropped: one naming any of the run's keys ("A decision that follows the project"), and one with no operation, which covered every run of that secret.
If the decisions changed in between, the run stands and the rule is not saved, and Settings says so.
The rule's note holds the run in words (`runWords`), and the page and its cards say a decision in one sentence (`decisionWords`), such as "Always give Website deployment to /bin/sh deploy.sh --staging."
Not now denies the use without a confirmation and raises no other card; it saves nothing, so the next run asks again.
Removing a decision from Settings asks on its row, naming it in the same sentence, and saves the remaining rules under fresh confirmation; a question asked against an older revision saves nothing.
Settings can only remove: a `save-rules` request that adds or changes a rule, or removes more than one, asks nothing and saves nothing.
The command facade exposes the agent-visible entries' metadata, injection, status and cancellation, not this controller or a broker result reader.
It namespaces command intent IDs by task to prevent accidental collisions; the namespace is not an authenticated identity or an access grant.
A requester that received a waiting or executing receipt hears the terminal metadata through its task's existing durable inbox, once, after cleanup and journaling settle.
A requester whose receipt said waiting also hears once, through the same inbox (`secrets-use-started`), when the approval starts the program: Only this time, Always allow or a phone's Allow.
It goes when the program has started (`SecretRequests`' `began`, which the recipient calls at its spawn, or a computer that runs work calls when it takes the values), never at the click, so a use whose last check fails before its program starts sends only its end; the start always comes before the end, and its new turn clears the task's report that it waits on the captain.
A use a saved decision starts at once sends no start: its first receipt already says it runs.
Terminal requests invalidate their private offers and withdraw any obsolete approval card.
The caller receives its own cancellation directly and hears neither the start nor the end, while other waiting requesters still hear the result.
Pending approval and notification registrations remain process-local (`UseRequesters`); after a restart, the requester reads the durable receipt before continuing, never repeats an unknown effect and never reuses an old card.
A use card an earlier run left on the stack comes down as Secrets starts (`endEarlierCards`, called from `startSecrets`), since its passes ended with that run and its use with the restart.
A use the restart ended is told to the task its intent names, while that task is open, as Secrets opens again (`secrets-use-ended` with `restarted`, see "Journal and reconciliation").

### A waiting ask

A task's ask waits for the captain: it ends when it is answered, withdrawn, a bound fact changes or its task closes, never after a lifetime of its own (`SecretRequests`, a `Kept` whose `expires` is null).
Each confirmation still binds a fresh 300-second window from when it is asked (`SecretRequests.pending`), and the click re-checks every fact the use binds before anything is asked (`SecretRequests.recheck`) and again before the program starts, so an ask answered an hour later runs only if nothing it binds changed.
A waiting program use binds only its own facts (INF-7339's plan, piece 4, the captain's answer): its program and files, its secrets' exact records, and the saved decisions that meet its run, evaluated again at each check; another secret's write, such as a sign-in renewing its token, or a decision for another run leaves it waiting.
One whose facts changed ends `invalidated` at the click without asking for a confirmation, and its card is withdrawn saying something it would use changed, so nothing ran.
A phone's challenge is reused only while it is unspent and inside its own window; a phone that reads the use after that signs a fresh one.
A use no task asked for, such as an app service's, keeps its 300-second end.
A new ask from the same task for the same program (a script's interpreter included) and exactly the same secrets revises its waiting row in place (`UseCards` in `src/core/secrets/useCards.ts`): the new use takes the row's place, the card's body and passes are drawn again, and the earlier ask ends `cancelled`, which its crewmate hears.
Any other ask, such as the same task running another program or the same program with other secrets, joins as a row of its own ("Uses that wait together").
A use's card id then names the use that first raised it, so a window reads which use a card is from the approvals' `card` field, never from its id.
When a task closes, each use still waiting that only closed tasks asked for ends `cancelled` (`SecretsSettings.taskClosed`, called from the task record's changes in `src/core/secrets/wiring.ts`).

### Uses that wait together

Crew uses waiting on this computer at the same time share one Secrets card, whatever task asked (INF-10968's plan, part 1, for the outside request #901, and its answer that the card is shared by every task).
A crew use that finds a card of crew uses up joins it as a row; a use no task asked for, such as an app service's, keeps a card of its own, and so does a crew use while a press on that card is still being answered (`UseCards.joinable`).
One card lists at most `SECRET_CARD_ROWS` (8) rows; a use that finds every card full raises its own, which later uses join.
A card with one row is the one-use card above; with more, it draws the integration-ask shape (`secretRowsBody` in `approvalCard.ts`, the `inf-asks` frame classes): a numbered row per use naming its program, its secrets, the reason in the requester's words, its task and this computer, a box named `inf-secret-allow-<request>` that comes ticked, and a tally counting the ticked rows.
The card belongs to its task while one task asked every row, and to no task otherwise; then every task it lists waits on the captain while it is up (`ListedTasks` in `src/core/tasks/listedTasks.ts`, which `asksAbout` reads for every reader of the cards about a task: the idle ladder's captain gate, a report's wait on the captain, and the merge and close holds), so no listed task's crewmate is woken as idle, no listed task merges or closes past its waiting use, and the card files no operation row of its own; the card's every exit, an answer included, releases them.

A press answers exactly the rows its drawing listed (`answersForRows` in `answersForRows.ts`).
A use that joins, a use that leaves and a revised row draw the card again with new passes, so a press on an older drawing spends nothing, and `CardActions` refuses it as `action-changed` and brings the current card forward.
Only this time, Allow for each task and Always allow check every ticked row first (`SecretRequests.recheck`), then ask the system once for every ticked row still waiting (`ProtectedSecrets.confirmUses`, one `LocalApprovals.confirmEach`): each row gets its own proof bound to its own digest, or to its digest and task for Allow for each task, each spent once inside its own 300-second window, and each row keeps every fact its one-use card binds.
The rows then start oldest first, each awaited only until its program begins, so a long first run never holds a later row's proof past its window; every row the press read unticked ends `denied`, which its crewmate hears.
A press that ticks no row is refused (`nothing-ticked`) and the card stays; a box read as anything but ticked or unticked runs nothing.
A row a window sends no reading of, as from a window that draws no box, counts as ticked, as on an integration card.
Allow for each task grants each ticked row its own task's allowance ("Allow for this task"); Always allow saves one Allow per run and secret for the ticked rows in one authority revision under the same confirmation, once every ticked row has started.
Allow for each task and Always allow show only when every row offers them, and the card's line says each row keeps its own.
Not now refuses every row it listed without asking the system.
A row that ends, by a cancel, its task closing or a fact it binds changing, leaves the card, which is drawn again with the rest or taken down with the last.
In Settings, Review request on any row brings its shared card forward, and Cancel request ends only that row.

An approving phone, Mac or Windows PC answers the card with one press, one confirmation there (Face ID or Touch ID, Touch ID or the Mac's password, or Windows Hello, never a password) and one signature over every row its press did not read unticked, in the card's order (`infinitary-secrets-decision/2`, "Remote decisions"; INF-10968's plan, part 2).
Before that confirmation the device shows the card with its rows, boxes and tally, and the phone's system prompt names how many programs it gives secrets to.
The rows the press read unticked go beside the signature, and the home refuses those once it allows the signed list.
Its Allow for this task, offered only where every row offers it, signs the same list as a task yes, and the home grants each row's task its allowance ("Allow for this task").
A device sends that list only to a home whose approvals answer lists the format (`formats`); with an older home, and from an older device, each press signs one row, the oldest the press did not read unticked, under its own confirmation (`MacApprover.act`, `PhoneSecrets.use(card:answers:)`).
Its Not now on such a card is the card's own, as a Mac window's always is (`PhoneSecrets.shares(card:)` on the phone), which refuses every row the card listed.
The history lists each row as its own use, approved as the card approved it.

### Allow for this task

Allow for this task lets the program that runs, the binary itself or the interpreter a script's `#!` line names, use exactly the use's secrets again for that task with any arguments or script (INF-7339's plan, piece 4, the captain's answer).
It is offered only for a task's ask, and only when no saved rule covers the run, so never for a secret set to ask every time.
It is pressed in this computer's own window, under its fresh confirmation, or on an approving phone, Mac or Windows PC, under that device's own confirmation and one signature whose last line names the task kind (`decision:allow-task`, "Remote decisions"; INF-10968's plan, part 3, for the outside request #901).
Either way the home grants the same allowance below, bound and ended the same way, so a task's series of runs of one script takes one press wherever it is made.
On a computer that cannot confirm the person it is the one lasting allow, pressed on an enrolled device ("On a computer that cannot confirm you"); Always allow and Allow for 10 minutes stay on the computer.
It covers a run on this computer, or on a computer that runs work whose build lists `secret-task-yes-elsewhere` ("On a computer that runs work"); a computer without that change keeps a card with Only this time and Always allow, since it would run the next run from private copies.
One press asks the system once (`ProtectedSecrets.confirmTaskUse`), for a proof bound to the use's digest and the task, or a device's task decision gives a proof spent only as a task yes (`RemoteApprovals.spendTask`), and either grants the allowance once the use is approved (`TaskUses` in `src/core/secrets/taskUses.ts`).
The allowance is held only in the protected owner's memory and binds the task, the computer the program runs on (this one, or a computer that runs work by its device id), the program by real path and content, and each secret at its exact version and record, so a yes for one computer never covers another, and a task moved to another computer asks again.
Those records are the ones the use prepared and the card showed, still saved by version and revision when the confirmation returns; a secret removed and added again meanwhile, at the same version, grants nothing.
It ends when the task closes, the app restarts, a secret it covers is replaced or forgotten, Secrets is restored or started over, or the person presses End access on the secret's row.
The use on the card runs as the exact run it showed; a later run of the same program with the same secrets from that task needs no card and runs the script where it is, so the files beside it load (`prepareRecipient`'s `inPlace`).
Such a run binds the program and the interpreter by digest and re-checks them before it starts, and it passes every saved rule first, so a Never or an Ask saved later still applies.
Its script and file arguments are read as they are when it starts: they run in place and are not re-checked, which is the any-script reach the person allowed.
Each run under it goes to the history as allowed for its task (`forTask`), with no approval line, since the person confirmed it on the earlier card.
For a run on a computer that runs work, the card's line beside the button, the End access row in Settings and the history name that computer.

### A decision that follows the project

A run inside the asking task's working copy is saved by its place in the project, so Always allow in one task covers the same unchanged run from a later task of that project (INF-7339's plan, piece 5).
The host names the working copy from the task record, never from the request (`workingCopyOf` in `src/core/secrets/wiring.ts`): the task's folder, only when the app made it in its working copies' folder (`createTaskWorktree`), and the repository the task works in; a task with no repository, or one built in place, has none.
When the working folder, the program, its interpreter, a file argument or an argument naming an absolute path lies inside that copy, the run's key (`operationKeys` in `recipient.ts`) names each such path by the repository and its path inside the copy.
Every digest, the arguments as named, the variables and the delivery bind as before, so an edited script, other arguments or another repository is another run and asks.
A run that names nothing inside the copy keeps the folder-bound key, the digest of its facts as bound.
A run inside the copy also answers to that folder-bound key (`PreparedRecipient.operations`), so a decision saved before this keeps matching the same run in the same folder, and a Never or Ask saved on either key still outranks an Allow on the other.
Always allow saves the project key and drops an Ask on either key that covers the run.
The card, the history and a rule's sentence still name the paths as bound in the task that asked.
A run on a computer that runs work follows the project the same way (INF-10598's plan, part 2, for the outside request #532).
The home names the task's copy there from its own record, never the request (`placedCopy` in `ProtectedSecrets`' options, from `placedCopyOf` in `wiring.ts`): the task's repository, only for a task recorded on that computer, and the folder that computer's roster names for its working copies, with the task's id (`PlacedSessions.copyFolder`); a computer whose roster names no such folder keeps none.
The run's key (`elsewhereOperations` in `recipient.ts`) is then the same project key a run here gets, with each path inside that copy read by that computer's path rules: a Windows PC's, which the roster's folder shows by its drive letter or share, ignores case and takes either slash.
The key names no computer (the captain's answer to that plan's question 1, "Every computer where the run is identical"), so Always allow covers the same unchanged run from any task of that project, here or on any computer that runs work, and a project key saved here before reaches those computers too.
The computer-bound key, the digest of that computer and the bound facts, stays second, so a decision saved for that computer before keeps matching the same run in the same folder, and a Never or Ask on it still outranks an Allow on the project key.
The bound facts are real paths, so a copy whose real path is not the folder the roster names, such as one reached through a link, keeps only the computer-bound key.
Nothing changes on that computer, which binds and sends the same facts.
The card's Always allow line says how far a project key reaches (`SECRET_APPROVAL_CARD_WORDS.alwaysProject`): this exact run in this project, on any of the person's computers, from any task; a run with no project key keeps the line naming its computer, or none here.

## Brokered uses and bounded reads

Trusted consumer code registers a `SecretBroker` through `SecretsSettings.registerBroker`; a command, saved record or general request cannot register an adapter.
Registration reaches an owner already open or its next lazy open, and a registered identifier cannot be replaced by another adapter.
A broker binds its checked destination, operation, input digest, secret references and result handling before approval, then uses the same custody, protected rules and journal as a process recipient.
`httpSecretBroker` supplies bearer/header and form delivery without adding a token reader or another protocol owner; its consumer retains transport policy and renewal.
It refuses redirects and omits ambient HTTP credentials.
A raw response remains private for that trusted consumer to take once; neither the command facade, the Settings view nor history receives it.
The owner keeps its registered adapters, their waiting uses and their untaken responses in `BrokeredUses` (`brokeredUses.ts`), behind its own methods.
A completed brokered operation reports completion without inventing a process exit code.

Only an adapter-declared supported read without an explicit Ask or Never rule offers the optional bounded permission.
It covers the exact checked operation and sealed-record revisions for 600 seconds or 20 uses, whichever ends first, including the approving read.
Consumption reserves one count synchronously.
After awaited custody and entry checks, the owner rechecks material and authority revisions, End access and expiration synchronously at the broker handoff, with no intervening await.
It never covers a program launch, renewal or write, and disappears on restart, secret replacement, a protected rule change or End access.
End access stops unused authority, not an already-sent request or a copy a recipient kept.

## App services

An app service keeps its own keys here as hidden entries, through `SecretsSettings` (`keepHidden`, `forgetHidden`, `reference`, `programKeys` and `use`, the `IntegrationKeys` interface in `src/core/integrations/secrets.ts`).
`SecretsSettings` serves these, and the brokers it registers ("Brokered uses and bounded reads"), through `SecretAppServices` (`appServices.ts`).
A hidden entry is written with `discoverable: false`: Settings → Secrets lists it by its label, while the crew's catalog, a task's request and a program launch never reach it.
`keepHidden` writes under a reference the service names, or a fresh one no entry, rule or history names; it never replaces an entry the captain added, and it zero-fills the value it was handed.
A fresh reference, from `keepHidden` or `reference`, stays reserved until its entry is written, and its write lands only where no entry stands, so two keeps under one label at the same moment get two references, and a secret saved meanwhile under the picked one sends the keep to the next.
With `forProgram` it marks a key the service hands a program it starts ("Programs that keep running"), and `programKeys` lists those references, so the service can forget one no saved setting names.
It forgets one only after reading every saved setting whole: a damaged file, or one a newer build wrote, names nothing the service can see, so it forgets nothing.
`forgetHidden` forgets only a hidden entry.
`use` runs through the service's own registered broker and waits for the use to end with the broker's private result.
The Google integration's sign-in, MCP servers' keys, the sign-ins of MCP servers at an address ([Integrations](integrations.md#keys)) the reporting connection's headers ([The usage report](usage-report.md#the-persons-reporting-connection)), the keys of the search services a person adds ([Web search](web-search.md#services-you-add)) and the keys a person gives native decision models ([Decision models](decision-models.md#egress-and-opt-in)) are such services today.

### App sign-ins

A sign-in the person makes in the app itself is their consent to the app's own use of it, so that use asks nothing.
A broker declares it with `signIn` (`SecretBroker`, `httpSecretBroker`): its adapter spends a sign-in made in the app, sent only to an address its own code names or, for an MCP server's sign-in (`mcp-sign-in`), the token or revocation address that sign-in's own documents named when the person signed in, saved with it and checked again on each send.
`prepareBrokered` allows a use with no card, no system confirmation and no saved decision only when the adapter declares `signIn` and every secret it names is a hidden entry not marked `forProgram`; the journal records the method `sign-in`, and history marks the use `signIn` with no approval ("Your sign-in" in Use history).
Anything else is evaluated as before: an undeclared broker, a declaring broker that names a crew-visible secret, and every crewmate run.
Signing out where the sign-in was made withdraws the consent: the service forgets its hidden entry.
A saved decision naming a sign-in's hidden entry no longer applies and is not listed, and the next decision the captain confirms leaves it out of the record (`withoutKept` in `settings.ts`), since every authority write needs a fresh confirmation and none is made silently.
Settings → Secrets keeps listing a sign-in's hidden entry, with no Replace, Forget or decisions: it is replaced by signing in again and removed by signing out, in Settings → Integrations.
A header the person saves on the reporting connection is the same consent: its `usage-report` broker declares `signIn`, sends only to the saved address, and the connection's Remove forgets the entry.
Its hidden entry carries the typed `consumer` `usage-report`, so its row says Infinitary keeps it for the reporting connection and offers Manage in Intelligence instead of Integrations.
The broker also names which entries the connection still uses (`keeps`); a marked entry it no longer names, left by a save that could not forget the old header, shows the view's `unnamed`, says no connection uses it, and offers Forget, which the controller allows on such an entry alone.
When the protected owner opens, or the broker joins an open one, `SecretAppServices` forgets each such leftover; a connection file that cannot be read names nothing for certain, so nothing is forgotten until it reads again.
A search service's key the person adds to Web search is the same consent: its `web-search` broker declares `signIn`, sends only to that service's own address, and the service's Remove forgets the entry.
Its hidden entry carries the typed `consumer` `web-search`, so its row says Infinitary keeps it for a search service and offers Manage in Intelligence, and the broker's `keeps` names the entries the saved list still uses.
A key the person gives a native decision model, Jev or Gemini Decision 1, when turning it on in Settings → Intelligence is the same consent: its `decision-models` broker declares `signIn`, sends only to that model's own address, and the model's Remove forgets the entry, so each decision asks nothing, and Use history counts it ("History").
Its hidden entry carries the typed `consumer` `decision-models`, so its row says Infinitary keeps it for a decision model and offers Manage in Intelligence, which opens the Decisions row's menu, and the broker's `keeps` names the entries the saved `decision-keys` setting still uses.

### Programs that keep running

A protected launch owns a program's whole run, so it cannot start a program its consumer keeps talking to, such as an MCP server over its pipes.
`programSecretBroker` (`src/core/secrets/programBroker.ts`) serves that consumer instead.
Its facts bind the program and the interpreter its `#!` line names by real path and digest, each argument naming a regular file by its real path, the arguments, the folder, and which variable gets which secret; the operation key a rule names is the digest of those facts.
A file argument is bound by its path alone, because a server's own data file changes while it runs.
Right before the start every path and digest is checked again, and a change answers `changed` and starts nothing.
The consumer's own transport starts the program with the values in its environment, and the broker deletes them from the environment it handed over once the start returns.
The program's handle goes privately to that consumer, and a failed start's words come back with every value replaced.
The keys are hidden entries marked `forProgram` in the vault, the view and the recovery archive.
The person gave them with the program, such as the values on an MCP server's Runs line, and that is the consent to every start of it, as signing in is to a sign-in's use ("App sign-ins").
The broker declares it with `givenWithProgram`, and `prepareBrokered` allows a use with no card, no system confirmation and no saved decision only when every secret it names is a hidden entry marked `forProgram`; a crew-visible entry or a sign-in named for a program asks like any other use, and so does a program's key that a `signIn` adapter would spend.
The journal marks the use's request `given` and writes no approval line, and history marks the use `given` with no approval ("Added with the program" in Use history).
A saved decision naming such a key no longer applies and is not listed, as with a sign-in's (`withoutKept`).
Unlike the recipient, the program runs in place rather than from a private copy, with its consumer's environment rather than the recipient's short list, and its output goes to the consumer, which keeps talking to it.
The rest of its environment, what its files hold, other files it reads, programs it starts and what it does with the secrets are not checked.
No card or record tells the person so at each start: adding the program with its keys trusts it as added, and Use history lists each start by its secrets, its reason and its program, marked "Added with the program", with nothing about what was or was not checked.
An interpreter its `#!` line names in a form the recipient refuses (more than one argument, or a name the search path does not resolve) is not bound, and the program still starts.
The MCP transport may start the program a second time while connecting, to learn which protocol it speaks; both starts belong to the one use.

## The recipient

[`../src/core/secrets/recipient.ts`](../src/core/secrets/recipient.ts) binds the program, its interpreter and every argument naming a regular file by digest.
A file this user could change, by writing it or any folder above it, is copied into the use's private folder and runs from there; one it cannot change runs in place and is hashed again right before it starts.
A script's interpreter is started directly with the script's copy, so neither its `#!` line nor the search path is read again at launch.
A `#!` line needs an absolute interpreter and at most one argument; `#!/usr/bin/env NAME` resolves NAME on the search path when the use is prepared, and any other form is refused.
The working directory is bound by its real path.
The recipient's environment is a short list of base variables from the host environment plus the approved values; a mapping onto a base variable is refused.
Its output stays private and is removed with its folder when the use ends; removal is not secure erasure.
Opening private output files and rechecking the bound recipient finish before the owner's final synchronous authorization check, with no await between that check and process spawn.
The operation key a rule names is the digest of these facts, except inside a task's working copy ("A decision that follows the project").
Sibling files a script reads while it runs and programs the recipient starts are not bound, a recipient's own children may outlive it, and a program that cannot run from a copy cannot be served this way.
A run under a task's allowance is the exception, here or on a computer that runs work: its script and file arguments run where they are, as they are when it starts, so a script finds the files beside it ("Allow for this task").

On Windows the same rules hold, with four differences.
A program (`.exe` or `.com`) runs where it is, because it needs the libraries beside it: it is bound by digest and hashed again right before it starts, and the card says so ("runs where it is and is checked again right before it starts") wherever it is read, by its path's drive letter, rather than claiming nothing the person runs can change it.
Windows starts only a program directly, so anything else needs a `#!` line, and a batch file, which only a shell runs, is refused.
A name is found as that name with `.exe` or `.com`, looked up in Git Bash's own order: the Git for Windows the app uses (its `mingw64\bin`, then its `usr\bin`) before Windows' search path, so a typed `bash` or `#!/usr/bin/env bash` is Git's bash, never WSL's `bash.exe` in System32.
The program starts with that same order as its `PATH`, so a script finds `cat`, `grep` or `sed` as it would in Git Bash.
A `#!` line's POSIX interpreter names Git Bash's own program in that Git (`/bin/sh` and `/usr/bin/bash` are its `usr\bin\sh.exe` and `usr\bin\bash.exe`), so a script written for Git Bash runs as it would there.
The base variables add what a Windows program needs to start and find its folders (`WINDOWS_RECIPIENT_VARIABLES`: `SystemRoot`, `PATHEXT`, `USERPROFILE`, `APPDATA`, `TEMP` and the rest), read from the host in any case, and a mapping onto one of them in any case is refused, since Windows reads a variable's name in any case.

## On a computer that cannot confirm you

A computer that keeps Secrets but cannot confirm the person, with no phone, Mac or Windows PC set up to approve secret uses, can allow no new crewmate's use; a saved Allow and a task's own allowance still run, and with one set up, that device's Only this time and Allow for this task are the allows it offers (INF-7715's plan, the captain's pick "Keep it for your sign-ins; turn off the crew's part and say why").
Such a computer is a Linux AppImage install, a NixOS install only in a user profile, a Linux system without polkit, a Linux package install whose app runs in a session polkit refuses (a remote desktop, an SSH start or a session in the background) or in one with no polkit authentication agent (a console, or a desktop that runs none), or a start outside the logged-in session; the typed fact is `secretAllowsWhere` (`approvalCard.ts`), which answers `nowhere`, `elsewhere` with an enrolled phone, Mac or Windows PC, or `here`.
Secrets stays on there, because its storage also keeps the app's own sign-ins, which need no confirmation ("App sign-ins"); only the crew's part turns off, and each answer reads the fact when it is asked.

- Settings -> Secrets leads with a notice that no new secret use can be allowed on this computer, that saved Allows still run, and the way out, chosen by how the app was installed (`install` on the view, `secretsInstall` in `wiring.ts`): an AppImage or an install Infinitary cannot name names the .deb, .rpm and Arch packages, a NixOS user profile names the system configuration, a deb, rpm or Arch install says to start it from the desktop session at that computer, where polkit can ask, and where it already runs there to start polkit and the desktop's polkit authentication agent or reinstall it, and any other run says to start from the person's own desktop session.
  A deb, rpm or Arch install whose own desktop polkit cannot reach names the route that works there instead (`desktop` on the view, read only for this notice by `linuxDesktop` in `linuxFreshAuthentication.ts`, from logind without a prompt): where no seat can show a desktop (`none`), setting up a phone, Mac or Windows PC to approve secret uses from a computer that controls the first mate ("Setting up from a computer that controls it"); where the session polkit asks for the app is remote (`remote`), as an SSH login or a remote desktop is, logging in to the desktop at that computer's own screen or that same setup.
  It reads `CanGraphical` on each of logind's seats and `Remote` on its `auto` session, the session the agent check also reads; a reading logind does not answer keeps the install's own words.
  Add secret and Move from another tool, in Settings and as a command (`secretsMoveRefusal`; the window's store reads the fact from `inf:secrets:shown`'s `crewOff`, again on each Secrets change), are off with a note, the controller keeps no new secret (`put`), and the custody line says what is kept is for the sign-ins in Integrations; replacing and forgetting a kept secret still work.
- The crew's `check` answers `confirmation` for a run only the captain's card could allow (`ProtectedSecrets.check`, given the asking task, refuses exactly what `offerUse` would); a run a saved decision allows still answers `allow` and runs, and one the task's own allowance covers, matched by `allowanceFor` against the checked program's digest, answers as before.
  `prepare` refuses such a use with the typed `UseRefused`, so `inject` answers `unavailable` with `reason: "confirmation"` on its receipt, the crew hears the same reason, and no card goes up.
  A computer that runs work and lists `secret-use-confirmation` hears the same `confirmation` problem and receipt reason; an older one hears `unavailable` with no reason (`usesForComputer` in `crewToolHooks.ts` asks what that computer listed, and `forOlderComputer` in `elsewhere.ts` writes the older answer).
- A new ask to keep a secret, from a crewmate, a computer that runs work or the first mate's `ask_secret`, and a new bring answer `unavailable` with words to say so in a report (`SECRET_ASK_WORDS.cannotConfirm`, `SECRET_BRING_WORDS.cannotConfirm`), and raise no card; asking again for one already waiting answers that it waits, since its card can still finish.
- Settings -> Devices in this computer's own window turns off Approves secret uses with the same note, and Remove on a saved decision and Stop approvals are off too, because each saves under this computer's own confirmation; a phone's offered key raises no code card (`enroll`) unless a window on a computer that controls this one turned its switch on, and that computer then confirms it ("Setting up from a computer that controls it").
- Where storage needs recovery (lost or tampered), Restore from backup and Start over each need this computer's own fresh confirmation, which no phone, Mac or Windows PC gives (`secretsRecoveryCannotConfirm`).
  The recovery notice says so in place of offering them, followed by the same way out by install kind, never the approving device, which restores nothing; both buttons are off with the same note, which in a window on another computer names the first mate's computer.
  The controller refuses either one before it opens a file chooser or asks the system (`SECRETS_RECOVERY_WORDS.cannotConfirmRefused`), so nothing answers that the confirmation was not accepted.

With an enrolled phone, Mac or Windows PC that may still approve (not a computer whose Can control your first mate is off), such as one a move carried over, every use can still be allowed once from that device: Settings names it in a quieter line, and Add secret, Move from another tool and the crew's asks stay on, while Approves secret uses stays off in this computer's own window.
If an enrolled Mac or Windows PC window can confirm the person, Remove and Stop approvals in this computer’s Secrets settings ask on the row, then direct the person to that computer’s Secrets page to confirm.
Without such a window they stay off.
The use card that offers only Not now ("Saved decisions") remains for a computer that stops confirming while a card waits.

## On a computer that runs work

A crewmate on a computer that runs work asks for a use as one here does, and Secrets on the home decides it (INF-4207's plan, piece 6).
The home must take such uses (`takesSecretUses`: the computer takes secrets and lists `secret-uses-elsewhere`), and the task's spec then carries `secretUses`, which grants that computer's command `SecretUsesThere` (`src/core/helper/secretUses.ts`).
It binds the recipient there, where the program runs, in a private folder of that computer's app (`secret-runs`), and sends the bound facts to the home with `inf:work:secret-use`: `check`, `inject`, `status`, `cancel` and how a run `ended`.
The home answers through `SecretsSettings.elsewhere`, served by `SecretUsesElsewhere` (`elsewhere.ts`), for the task and computer the work route names, never the request's words.
`ProtectedSecrets.prepareElsewhere` makes the same checks, journal lines, card, saved decisions and history as a use here, and the card and history name the computer ("On computer", `computer` on a history use).
A run inside the task's working copy there has two keys (`elsewhereOperations`): its project key first, which Always allow saves and which follows the project to every computer ("A decision that follows the project"), and the computer-bound key second, so a decision saved before keeps matching.
Any other run has only the computer-bound key, the digest of the computer and the bound facts, so a decision saved for it never covers the same program on another computer, and its intent is named by computer too.
Once the use starts, the home's last authorization check hands its values to `SecretHandoffs`, and the computer takes them once with `inf:work:secret-take`: the take checks the saved decisions again at that moment, answers the values once, and answers `taken` to any other call after that.
The work route asks a call cut off by a dropped connection again under the same call id, so that one call receives the same values again until the use ends or its lifetime passes.
That computer checks its bound files again, starts the program with the values in its environment from its private copies, fills the value buffers with zeros, and reports the exit code or signal with `ended`.
A change before the start ends the use `invalidated`, values never taken within the request's lifetime end it `unavailable`, and a start that failed or was lost after the take ends it `unknown`.
A program keeps running when its task closes, and a report of how it ended counts only until the home hears that its conversation there is gone, so a program that outlives its task almost always records `unknown`; once the home hears that computer closed the task's conversation for good, or that computer restarted, a use whose values were taken and that has not reported ends `unknown`, one started but not taken ends `unavailable`, one still waiting is cancelled, and a take still waiting from before answers `unavailable`.
The values cross only the authenticated work route, as base64 strings that JavaScript cannot fill with zeros, and the ledger of work requests keeps neither channel.
The home must be in reach to start a new use: a take that cannot reach the home starts nothing, and the home ends the use when no take arrives.
That computer keeps each task's receipts in the task's folder (`secret-receipts.json`, written by `PlacedTasks`, never a value), so its command lists them after it starts again.
`status` asks the home first, which still answers a use whose conversation there closed or restarted while the home runs; when the home no longer knows it as that task's there, such as after the home started again, the command answers the kept receipt, read as the journal reads a restart (a use still waiting is `invalidated`, one executing is `unknown`), unless this process still follows its program.

Allow for this task reaches a run there too (INF-10598's plan, part 1, for the outside request #532), when that computer lists `secret-task-yes-elsewhere`: the work route marks it (`UseComputer.inPlace`, set by `usesForComputer` in `crewToolHooks.ts` from that computer's listed changes, never from the request), and only then does the card offer the button.
The press is the same as one for a run here: this computer's own window, its fresh confirmation (`confirmTaskUse`), and an allowance that also binds that computer's device id.
A later use from that task there meets the saved decisions on its keys first, then the allowance (`allowanceFor` in `prepareElsewhere`), by the program's path and digest that computer bound and the secrets' exact records.
A covered use is journaled and runs with no card, and the home answers its `inject` with `inPlace: true` beside the receipt.
That computer then binds the run again in place (`SecretUsesThere.bindInPlace`), starts nothing unless every fact equals the one it sent, takes the values once, and starts the script where it is, so the files beside it load; the program, or a script's interpreter, is checked again right before it starts.
The crew's pre-check there (`checkElsewhere`) answers `allow` for a run the asking task's allowance covers, as the pre-check here does.
A computer without the change hears no `inPlace` and keeps today's card.

## Journal and reconciliation

The journal (`<userData>/secrets/history.jsonl`) records each use's request, approval, consumption and end, one line per event, synced before the call returns.
Each line carries a check chained to the line before it, so a forged or edited line ends what is read.
Consumption is written before the recipient starts; a journal that cannot be written refuses the launch.
Quitting Infinitary neither waits for a running recipient nor stops it: the program goes on with its values until it ends by itself, so the quit ends as promptly as one with nothing running (the restart journey in `tests/e2e/secrets.spec.ts` quits during a run and asserts it).
At the next start, a use consumed with no recorded end is `unknown`, because its effect may have happened, and a use still waiting is `invalidated`.
The app opens Secrets once as it starts (`SecretsSettings.resumeUses`), as the Settings page does, which reads custody without any dialog; the uses that opening ended (`UseJournal.cutOff`) are told to their tasks then, each once, rather than at the task's next Secrets read.
A Settings refresh reads the journal history once and uses that snapshot to supply details for restored receipts.
Where custody is locked at start, they are told when it next opens.
The same intent ID then answers its earlier receipt instead of running again, so a restart never replays a use.
Private folders a previous process left are removed at start.
Truncating the journal's last lines is not detected.
A fold (`UseJournal.foldIfDue`) runs in the journal's writer turn, at open and after a line that ends a use, once `FOLD_SIGN_IN_USES_AT` uses wait to be counted ("History").
It replaces the counted uses' lines with one `counted` line for each service, secrets, reason and day, adding up any such line already there, keeps every other line as written, and chains the checks again from the first line.
It writes the result to `history.jsonl.folding`, syncs it and renames it over the journal, so a stop at any point leaves either the old journal or the new one whole, and the next open removes a left-over `history.jsonl.folding`.
A fold that cannot be written leaves the journal as it was and is not tried again until the journal next opens, while uses go on being journaled.
A counted use no longer answers its intent ID after a restart, and none needs to: an app service names each use with a new ID.
A `counted` line names no request, so a build that predates it reads past it and lists only the whole uses; the counts come back when a build with them opens the journal again.

## Trusted approvals

A human Allow needs the operating system to confirm the person now, for that one use.
On macOS, [`../src/main/host/darwinFreshAuthentication.ts`](../src/main/host/darwinFreshAuthentication.ts) asks LocalAuthentication's device-owner policy (Touch ID, a paired watch or the login password) through a new context every time.
On Linux, [`../src/main/host/linuxFreshAuthentication.ts`](../src/main/host/linuxFreshAuthentication.ts) asks polkit for the action `app.infinitary.secrets.approve`, whose policy is meant to keep no confirmation (`auth_self`).
Only `pkcheck`'s exit 0 confirms, and `pkcheck` and `pkaction` run only from a root-owned system folder with an environment of their own, so a program on the person's search path cannot answer in polkit's place.
The computer counts as able to confirm (`available`) only where `pkaction` lists the action and a `pkcheck` for this process without `--allow-user-interaction`, which shows no dialog, answers exit 2 (a password would confirm it) or 0; the policy's `no` for a remote, SSH, inactive or session-less process answers exit 1, so such a start reads as unable to confirm rather than offering allows that come back unconfirmed.
`pkaction` lists an action it has by printing its id and prints nothing for one it lacks, and `available` reads that listing rather than its exit code, because `pkaction` before polkit 0.111, such as Ubuntu 22.04's 0.105, exits 1 even after listing an installed action.
On exit 2 the computer also needs an authentication agent in that session, because polkit asks for the password only through one and answers a press in a session without one with exit 2 again.
Nothing in polkit says whether an agent is registered, but it refuses a second agent for a session with fixed words, so `available` asks it, through a root-owned `busctl`, to register one for logind's `auto` session (the caller's own, else the user's display session, as polkit finds a process's session): refused with "An authentication agent already exists", there is an agent; accepted, there is none, and the registration ends a moment later when `busctl` exits, having served nothing.
Any other answer, or no `busctl` (a system without systemd), leaves the session counted as able to confirm.
The trusted app card names the exact use; the native dialog uses the installed policy's fixed message because polkit refuses request details from an ordinary app process.
The app does not acquire root privileges or grant itself action-owner authority to supply those details.
The [Linux packages](linux-packages.md#secrets-confirmation) carry the polkit policy, whose active-session default is `auth_self`, with inactive and other sessions refused.
Where that action or a desktop authentication agent is unavailable, a human Allow cannot obtain fresh confirmation; the app offers no fallback.
An AppImage cannot install system policy, and a Nix user-profile install alone does not register an action with the system's polkit.
On Windows, [`../src/main/host/windowsFreshAuthentication.ts`](../src/main/host/windowsFreshAuthentication.ts) asks Windows Hello (a PIN, a fingerprint or a face) through `UserConsentVerifier` every time, its dialog belonging to the app's window through `IUserConsentVerifierInterop`, or standing on its own in a run with no window.
Where Hello is not set up, is turned off by policy, or has no device, it asks for the person's Windows password in Windows' own credential dialog, offering only this Windows user; Windows itself checks the password (`LogonUserW`), and only a password of this same user confirms, compared by security identifier.
A Hello the person dismissed, failed or that is busy confirms nothing and never falls back to the password.
The password stays in a buffer filled with zeros once Windows checked it, and the dialog's own answer is filled with zeros before Windows frees it.
A confirmation becomes an in-process proof bound to one use's digest and expiry, spent once and never saved, so no approval survives a restart.
A confirmation's window is 300 seconds from when it is asked; a task's ask itself waits for the captain ("A waiting ask"), and any other use ends after 300 seconds.
A computer that cannot confirm the person, such as a headless start, refuses local approval and waits; it still serves saved rules and remote decisions.

## Remote decisions

A device approves from elsewhere only with a key enrolled for this purpose, never its paired-view identity, and each re-enrollment raises its generation.
The key is a P-256 key on a phone or Mac, and on a Windows PC the RSA-2048 key, exponent 65537, that Windows Hello holds; the home reads no other kind (`approvalKey`).
Each waiting use gets one random nonce, and a decision passes only when the device, at its current generation, signed the home, request, digest, nonce, expiry and decision.
Racing decisions spend the nonce once, and challenges live in memory only.

The signed bytes are `decisionMessage` in `src/core/secrets/approvals.ts`: the format line, one `binding:value` line per entry of `DECISION_BINDINGS` in order, then `decision:allow`, joined by newlines.
The signature is ECDSA P-256 over SHA-256, DER, or for a Windows Hello key RSASSA-PKCS1-v1_5 over SHA-256, the only scheme Windows Hello signs with, in base64, checked by `verifyDecision`.
The phone builds the same bytes from `PhoneDecision`, which `scripts/generate-phone-contract.ts` writes from those constants, and InfinitaryKit's `Fixtures/secrets.json` holds a real challenge the phone signed, which `approvals.test.ts` checks with the home's verifier.
A refusal is never signed: any paired view that may change things can deny a waiting use.

One signature can allow several rows of one shared card ("Uses that wait together").
Its bytes are `rowsDecisionMessage`: the line `infinitary-secrets-decision/2`, the `home`, `device` and `generation` lines, a `uses:<count>` line, then for each use in the card's order its `request`, `digest`, `nonce` and `expires` lines, then `decision:allow`, or `decision:allow-task` for Allow for this task, checked by `verifyRowsDecision` with the same two schemes.
The home lists the format in `formats` on its approvals answer, and `infinitary-secrets-decision/2:allow-task` beside it when it reads the task kind (`ROWS_DECISION_TASK`); the device sends it as `allow-rows` on `inf:secrets:decide`: the card, the Only this time or Allow for this task pass pressed with `allows: "task"` for the latter, the device and generation, each signed use's request and nonce, the requests read unticked, and the signature.
The home allows it only while that pass is still the card's current Only this time, or Allow for this task for a task yes, which every row must offer, so a press on a drawing that a later row joined allows nothing, as a press on the home does; the device reads the waiting rows after the press, and a row with no box in the press would otherwise count as ticked.
It also needs the signed and unticked requests together to name exactly the rows still waiting on that card, each once; it rechecks every signed row (`SecretRequests.recheck`), then `RemoteApprovals.consumeRows` checks every nonce, the expiry and the signature and spends every listed nonce at once or none.
Each signed use then gets its own proof, bound to its request and digest and spent once inside its own 300-second window, as Only this time (`RemoteApprovals.spend`) or, for a task yes, only as the grant of that use's task allowance (`RemoteApprovals.spendTask`); a use outside the list, a changed list, a reused signature or a signature of the other kind allows nothing.
The rows start oldest first as a press on the card starts them, and every unticked row ends `denied`.
InfinitaryKit's `Fixtures/secrets-rows.json` holds three real home challenges the phone signed once, which `approvals.test.ts` checks with the home's verifier, and `approvals.rows.test.ts` runs every signed list and every sent list of up to three uses through the real `RemoteApprovals`.

A paired view reaches this through three channels, answered in `SecretsSettings` by `SecretRemoteDecisions` (`remoteDecisions.ts`), except `inf:secrets:enroll`, which `SecretEnrollments` (`enrollments.ts`) answers with `inf:secrets:enroll-confirm`, and signs a bring that hands kept keys to its program through a fourth, `inf:secrets:bring` ("Bringing secrets from another tool"):

- `inf:secrets:approvals` reads one device's enrollment and the uses waiting now, described as their approval cards describe them; a use's challenge goes only to an enrolled device.
  It also lists each waiting bring that hands kept keys to its program (`brings`): its card, pass, prepared request, digest, expiry, program and the kept keys it gives, with its challenge only for an enrolled device; an older home sends none.
  Each requested secret comes with its name, environment label, reference and version as the use prepared them, never its value, so two secrets with the same name stay apart.
- `inf:secrets:enroll` offers a device's key.
  A Windows PC asked to approve whose Windows Hello is not set up sends `cannot: "windows-hello"` instead of a key (`secret-approver-windows-hello.md`), and its waiting row then says to set Windows Hello up on it.
  It raises a host card only while Secrets is set up and open and the key is one the home reads that it does not already hold for that device, or the key it holds offered from a paired phone it has not linked that key to.
- `inf:secrets:decide` carries one signed Allow, one signed list of a shared card's rows (`allow-rows`), or one Deny.
  A signed Allow that moves the use to executing closes its approval card on every view without waiting for the program to finish.

A computer that controls a first mate asks these three, `inf:secrets:bring` with the picked rows and any signed decision ("Bringing secrets from another tool"), `inf:secrets:keep`, which carries the values typed on an ask's card with its one-time pass ("Asking to keep a secret"), and Settings → Secrets' own requests ("From a window on another computer"); a use's rehearsal stays on the home (`docs/view.md`, "What the window asks").
Recovery and Start over stay on the home, and so does Unlock, except a GNOME Keyring's password typed in a window ("From a window on another computer"), and enrolling new approvers, except while the home cannot confirm the person ("Setting up from a computer that controls it").

### Signed removals

In Settings → Secrets, an enrolled Mac or Windows PC window offers Remove on saved decisions and Stop approvals on approving devices even when the first mate's computer cannot confirm locally.
Keep has focus first; confirming asks the Mac window's own Touch ID or password, or the Windows PC's own Windows Hello.
Linux windows, and Mac and Windows PC windows without a current approval key, leave both buttons off.
When the first mate cannot confirm locally, confirming the question in its own window hands it to the named approving Mac’s or Windows PC’s Secrets page, where it asks again with Keep focused.
The other window receives only that question, not the first mate window’s regular Settings questions.

`SecretsSettings` asks and saves each removal through `SecretAuthorityChanges` (`authorityChanges.ts`), which also saves the devices an enrollment adds.
The home holds the exact next authority revision with the row's one-time question and offers its digest and a random challenge for 300 seconds (`signed-secret-removals`).
The Mac or Windows PC signs the home, its device and generation, request, digest, nonce and expiry using the same signed format as a use, with a separate authority request and challenge store.
The home checks the revision and its current approval key for that paired window, spends the code once and saves under the authority writer's lock.
The proposal can remove one decision or device, never add or edit one; stale or cancelled attempts change nothing.

Enrollment is the captain's on this computer, or, while it cannot confirm the person, on a computer that controls it ("Setting up from a computer that controls it").
It is set up where the phone is listed: Settings → Devices shows a switch, Approves secret uses, on each paired phone's row while Secrets are set up and open (`PhoneApprovals.tsx`).
Turning it on (`ask-phone`) asks that phone, and only that one, to offer its key: its next `inf:secrets:approvals` answers `asked`, and the phone offers its key by itself.
The row then says it waits for the phone, then that the phone offered its key, with Compare codes, which shows the card.
Turning it off before the card is confirmed (`cancel-phone`) stops asking and takes the card down; turning it off once the phone approves asks Stop approvals under the switch ("Asking in place").
The asking is process-local, like the cards it leads to, and enrolls nothing by itself.
A restart ends both: a code card an earlier run left on the stack comes down as Secrets starts (`SecretEnrollments.endEarlier`), so its Confirm and allow can never close as chosen with nothing saved, and turning the switch on again asks the device to offer its key anew.
The home records the paired device whose request offered the key (`paired` on the enrolled device, named by the connection through `askingView`), so the switch reads on for that device’s row.
For signed removals that binding limits eligible keys to the authenticated paired window; pairing is not a substitute for the enrolled key.
The same key offered again from a paired phone the home has not linked it to, such as a key enrolled before the home recorded which phone it came from, raises the same card, and confirming it links the key at the next generation.
The card shows eight digits from SHA-256 of the offered key (`approvalCode`), which the phone computes from its own key and shows in its Settings; the captain compares them, and only Confirm and allow on this computer, with this computer's fresh confirmation, saves the device into the authority file at its next generation, except while this computer cannot confirm the person ("Setting up from a computer that controls it").
The phone's own copy of that card says to do it on the computer.
Settings → Secrets → Access, history & recovery → Approving devices also lists each enrolled device with its code and Stop approvals, which asks the same question on its row and the same system confirmation.
A change of devices moves the authority revision; a program use already waiting stays, and each approval of it is checked against the devices saved at that moment, so a removed device can no longer approve it.
A waiting service use ends with any saved change.
A restore from a recovery backup keeps no enrolled device ("Recovery boundary"), so each phone sets up approvals again.
A move of the first mate that seals the Secrets for its destination keeps them: the new home starts with every device that approved on the old one, at the same generation, and the old computer approves there with its own key (`docs/devices.md`, "Approving devices in a move"); a move to a computer that already keeps the Secrets with its copy starts with none.
The signed home is the new home's id, which a phone and the old computer read in each `inf:secrets:approvals` answer, so their next Allow binds it.

### Setting up from a computer that controls it

While the first mate's computer cannot confirm the person (`canConfirm` false, as on a Linux computer with no screen), a computer that controls it confirms setting up an approving device there with its own system confirmation - Touch ID or the Mac's password, Windows Hello or the Windows password, or polkit - as Reset from a controlling computer does (`docs/reset.md`, "From a computer that controls the first mate").
A Mac, Windows PC or Linux window that controls the first mate turns Approves secret uses on for a paired phone's, Mac's or Windows PC's row in Settings → Devices while its own confirmation is available; its own program says so on the Secrets view (`setUpHere`, `viewBackend.ts`), and Stop approvals stays the home's.
The home answers `ask-phone` and `cancel-phone` from a window only then, and only from a paired computer that controls it and lists `secret-approver-from-controller` (`controller` in `src/core/secrets/homeSecrets.ts`), never a phone or a computer that only runs work; otherwise both answer with the line naming the first mate's computer.
The asked device offers its key as before, and the home raises the same code card, whose last line says the first mate's computer cannot confirm the person and names the computer to confirm on; on the home and every other surface the card offers only Not now.
The home keeps the card's one-time pass for the window that turned the switch on (`SecretEnrollments`), and `inf:secrets:approvals` answers it to that window alone, as `confirmHere` with the card and the label of the device it sets up.
That window's program (`MacApprover`, in its main process) adds Confirm and allow to the card there; a press asks that computer's own confirmation, naming the device and the first mate's computer, and only once the person confirms does it send the pass with `inf:secrets:enroll-confirm`.
That channel is program-only (`PROGRAM_ONLY_CHANNELS`): neither the page nor `infinitary-axi` reaches it, and a phone has no program that sends it.
The home checks through `askingView` that the window it kept the pass for sends it, that its computer still controls the first mate, and that the first mate's computer still cannot confirm the person; it spends the pass once, and `ProtectedSecrets.saveEnrollmentConfirmedOn` saves only a revision that adds or replaces that one device at its next generation with every rule and every other device unchanged (`ProtectedAuthority.enrollment`).
The saved device records the paired id of the computer that confirmed it (`confirmedOn`), and the feed adds one line naming that computer and the device (`secretsWindowApprover`), worded on every surface.
Once the pass is spent the home takes the card down on every surface with the line the save gave, saved or unchanged.
A declined or failed confirmation there sends nothing and the card stays; turning the switch off takes the card and its pass down; a first mate's computer that can confirm the person keeps its own card's Confirm and allow, after its own confirmation.

On the phone (`ApprovalKey.swift`, `PhoneSecrets.swift`), the key lives in the Secure Enclave with `.privateKeyUsage` and `.userPresence`, on a device with a passcode, and never syncs or leaves it.
A device refuses a software key, whether kept or loaded, and signs with none; without a Secure Enclave it keeps no key rather than falling back to one.
A new key keeps the phone's device name and replaces the kept record in one write, so the earlier key stays when that write fails.
A Keychain the phone cannot read now stops the replacement, rather than counting as no key.
The phone's Settings shows the same switch, Approves secret uses, which turning on offers its key as the computer's asking does; while it approves the switch stays on and says to turn it off in Settings → Devices on the computer, which confirms that too.
Offering the key (`setUp`) reads the kept key again before it makes a new one, so a key the phone could not read while it was locked keeps its enrollment; only a record the phone refuses, a software key on a device (`PhoneError.unusableApproval`), is replaced.
A record the Keychain gives back whole but the phone cannot decode is damaged (`PhoneError.damagedApproval`), never a read that failed: loading, offering the key and a new key all refuse it and write nothing.
Settings then says the phone's approval setup is damaged and offers Set up approvals again, the only choice that replaces it.
It reads the record again, and only while it is still the same damaged bytes does it make the supported key and replace the record in one write.
A failed read, a device that cannot keep a key, a changed record or a failed write leaves those bytes as they were; nothing deletes the record first or falls back to a software key on a device.
The damaged record's device name cannot be read back, so the new key takes a new one, which the computer enrolls only after the ordinary code comparison and its own confirmation.
An enrollment the computer holds under the earlier name stays until the captain stops it in Settings → Devices or Settings → Secrets; nothing it allowed carries over.
Each Allow evaluates a fresh `LAContext` with no reuse, naming exactly what it gives, before the key signs; a failed confirmation sends nothing.
A use's approval card on the phone shows every choice the computer's card carries, in its footer order, and reads which answer each gives from the start of its pass (`allow-once:<id>`, `SECRET_USE_ANSWERS`).
Only this time confirms and signs on an enrolled phone holding the use's challenge; on a phone that is not enrolled it stays drawn, sends nothing, and its press says to turn on Approves secret uses or allow on the computer, as the note above the choices does; while the computer cannot confirm the person, both name the devices in its `approvers` instead (`PhoneSecrets.note`).
Allow for this task confirms and signs the same way, as a task yes over the card's rows, for a computer whose `formats` lists the task kind; from an older computer it stays a choice made on the computer.
A saved decision or a short read allowance is made only on the computer: Always allow and Allow for 10 minutes stay on the phone as a small link after the card's note, so the choices made here keep one row; they send nothing, and their press says to do it on the computer, as the phone's other computer-only choices do.
Not now refuses from any phone.
Only an executing or completed Allow, or a denied Not now, marks the phone's choice accepted; waiting, refusal and uncertain outcomes retain their explanation instead.
A later successful key read clears an earlier locked-store problem without replacing the key.
The computer's card title names one secret as "the X" and the program, or two as "the X and Y secrets", or, for a service's use, the secrets and the task that asked.
The phone names each secret by the `name` the computer sends with it, the one its card uses, so the title, the foot and the confirmation agree; from an older computer it names a secret from its label and environment.
When the title holds that exact phrase, the foot above the choices names no secret again, rather than saying them twice beside a title that runs to three lines on an iPhone.
Otherwise, with three or more secrets or an older computer's title, the foot names each requested secret, one line each: its name, then its environment label, and its reference only when another secret of the use shares its name and environment.
The system's confirmation names the same secrets and the task (`task`), or the recipient when no task is named.
On Android the confirmation names a recipient that is a program's path by its file name, since on a phone 320 dp wide a long sentence leaves the system's confirmation without its PIN field; the card names the whole path.
The shared approval body names each secret the same way, describes confirmation without assigning it to a particular device, except that a computer that cannot confirm names the enrolled devices that can, and labels temporary read access as available only on the computer.
Like every card's choices, these take a press only once the card's body is revealed at its drawn height (`docs/ios.md`, INF-1574).
The simulator has no Secure Enclave, so there the key is a software key behind the simulator's own Face ID.

A Mac that views the first mate's computer approves the same way (`MacApprover`, `src/main/view/macApprover.ts`), set up once on the home like a phone, or from a computer that controls it while the home cannot confirm the person ("Setting up from a computer that controls it").
Settings → Devices shows Approves secret uses on a paired Mac's row too (`approvesSecretUses`); turning it on asks that Mac, which makes a P-256 key and offers it from its window.
Its key lives in that Mac's login Keychain under its own name (`SECRET_APPROVER_NAMES`, apart from that Mac's own Secrets), only on the person's own data folder, and its public half is all that leaves.
The home's enrollment card shows in that Mac's window with the code that Mac computes from its own key added beneath, and the captain confirms on the home, or, while the home cannot confirm the person, in that Mac's window with its own confirmation.
Each use card's action passes name their answer (`allow-once:`, `deny:`, `allow-short:`, `allow-always:`, `allow-task:`, `secretUseAnswerOf`), a fact the home declares, so the Mac knows which press is an Allow.
An Only this time pressed in that Mac's window never reaches the home as a press: the Mac reads the use's challenge, asks its own LocalAuthentication (Touch ID or its password), signs, and sends `inf:secrets:decide`.
Allow for this task goes the same way as a task yes over the card's rows, offered only by a home whose `formats` lists the task kind; an older home's card shows only Only this time and Not now there.
A Bring into Secrets on a bring that hands kept keys to its program goes the same way: the Mac reads that bring's challenge, confirms, signs and sends its decision with the Bring (`MacApprover.bring`), and while it does not approve, that bring's card says where to set it up, as a use card's does, or, while the home cannot confirm the person, names the devices that can allow, and adds nothing when there are none.
A Mac never set up, or one whose key the home does not hold, refuses with where to set it up, or, while the home cannot confirm the person, with the devices that can allow; Always allow and Allow for 10 minutes are refused with words that send the captain to the home, and Not now goes to the home as pressed.
The home leaves any Allow pass a paired view presses unspent (`askingView`), so its own confirmation never rises for a press made elsewhere.
The phone check's `testSecretsApprovals` enrolls the simulator, allows one brokered read with its Face ID and denies another, against the real controller with disposable custody; before enrolling it presses Bring on a bring that hands a kept key to its program and reads that nothing ran, and after enrolling it brings one with Face ID and reads the key's use as the phone's approval.
It then has three tasks run a script with a key at once, so their uses share one Secrets card, and allows all three with one Face ID (`tests/helpers/phoneSecretUses.ts`).
Before it allows, it reads the shared body's prepared environment and computer-only temporary scope, scrolling to that scope and then to the choices.
Then one task runs a script seven times: the phone presses Allow for this task on the first run's card with one Face ID, the other six run with no card, and the computer asks no confirmation of its own.

A Windows PC that controls the first mate approves as a Mac does, through the same `MacApprover` with Windows Hello's signer (`createWindowsHelloSigner`, `src/main/host/windowsHelloKey.ts`), set up once on the home, or from a computer that controls it as a Mac is.
Settings → Devices shows Approves secret uses on its row too; turning it on asks that PC, which asks Windows Hello (`KeyCredentialManager`) for an RSA-2048 key under its own name (`SECRET_APPROVER_NAMES`) and offers its public half.
The private half stays in Windows Hello, and the PC keeps only its approval device id, in its own Credential Manager item, only on the person's own data folder.
Each Allow, Bring or signed removal there asks Windows Hello (a PIN, a fingerprint or a face) for that one signature over the exact decision bytes; a dismissed or failed Windows Hello signs nothing, and the card in that PC's window names the use, since Windows Hello's own dialog names none.
A PC whose Windows Hello is not set up keeps no key and never asks for the Windows password in its place, because any program running as the person can read Credential Manager, so a key kept there would sign without the person.
It tells the home it needs Windows Hello, and the home's row for it says to set Windows Hello up on that PC; once Windows Hello is set up, the PC's next read makes the key and the row moves to comparing codes.
A key Windows Hello lost, as after Windows Hello was reset, counts as none, so the PC offers a new one for the captain to confirm again.
Copy value stays a Mac's, under Touch ID, and a move carries only a Mac's approval key ("Approving devices in a move").
Linux windows do not approve: the Secret Service hands a key to any program running as the person.

## History

History is the journal read as metadata: what was asked, which secrets, the bound program, the requester's reason shown as theirs, how it was approved and how it ended.
A run a task's allowance covered (`forTask`) says so in place of an approval.
A copy (`copied`) is the person's own and carries no program or reason.
It never holds a value, an environment or a full request body.
A use an app service makes on an app sign-in ("App sign-ins") is counted rather than listed once it is older than the newest ten of its kind: history keeps the newest `WHOLE_SIGN_IN_USES` (10) settled uses of each service, secrets and reason whole, and counts the older ones on one line per day in the home computer's time zone (`counted`, `historyCounts.ts`), saying how many ended each way and when the first and the newest were asked.
Such uses run many times a day with no question - a decision, a search, a report batch, a renewal - so a line for each one would bury the uses the person decided on.
Every other use stays whole: the crew's uses, copies, brings, and the starts of a program with the keys given with it ("Programs that keep running"), which are rarer and run a program the person added.
A use still waiting or running is never counted, and a count never drops a use: the whole uses and the counts add up to every use asked, by how each ended; a recovery archive holds the whole uses alone ("Recovery boundary").
The journal folds counted uses on disk once `FOLD_SIGN_IN_USES_AT` (100) wait ("Journal and reconciliation"); history counts them the same way meanwhile, so a fold changes nothing a person reads.
It stays until the captain deletes it, counted lines included, and the owner reports its storage use and exports it, with each counted line's count by end; deleting it refuses while a use is running.
It is local evidence, not an immutable audit log.

## Not yet proven

These remain unproven in the app:

- Saved decisions, phone approvals, history export and storage use, and End access against native custody, beyond the journeys' disposable custody.
- An Allow from a real iPhone or iPad, whose Secure Enclave key and Face ID, Touch ID or passcode only a device has.
- An Allow from a second Mac's real Touch ID and Keychain, and a program run on a real computer that runs work over its work route.
- An Allow on a real Windows PC through Windows Hello or the Windows password, which only a person at the PC can answer.
- An Allow or signed removal from a Windows PC set up to approve, through a real Windows Hello press: the checks reach `KeyCredentialManager` on the Windows check's machine, which has no Windows Hello, and drive the signer through a stand-in holding a real RSA-2048 key; whether Windows Hello's dialog stands in front of the app's window, which no interop for `KeyCredentialManager` can name, is unproven too.
- Copy value's writers on a real Windows PC and a real Linux desktop: their checks drive the writing and clearing rules through stand-ins of user32's calls and of Electron's clipboard, not Windows' clipboard history and cloud clipboard or a desktop's clipboard.
- Each consumer migration in the register below.

No real keychain or signing access occurs in a check without the captain's separate consent.

## Saved product settings

Rollout is staged: finish each migrated owner together with all readers and tests before the next cutover.
Existing lock behavior stays unchanged; an approval request becomes a card waiting for the captain to return.
The first protected rollout covers macOS and Linux together; Windows follows with the same owner.
History stays until the captain deletes it, with export and a clear storage-use display, never an arbitrary record-count cutoff; an app sign-in's uses past the newest ten of each service are counted by day, never dropped ("History").
History records metadata, not values or full request bodies, and is not immutable audit evidence.
Shell support includes exact one-off commands/scripts and reusable reviewed scripts, never implicit evaluation of an arbitrary command string.
New secret policy is Ask; Never overrides Ask, then Allow, with all required secrets evaluated conjunctively.
Fresh human authentication, a 300-second window on each confirmation and one-use program approval remain required; a task's ask waits for the captain, and Allow for this task is the one program yes beyond one use, held in memory for one task ("Allow for this task").
The optional 600-second/20-use permission applies only to supported brokered reads through the protected owner, not unrestricted commands or renewal.
Settings → Secrets exposes searchable metadata with each secret's last use, saved decisions, phone approvals, history and recovery, trusted Add/Replace, End access and export/storage display through the host seam, which the app fills on macOS, Linux and Windows.
Without that capability, Settings offers no Secrets tab and command search no Open Secrets: nothing a person can open and not use.
The window asks `inf:secrets:shown` at start and again on each Secrets change.
`shown` answers from the host seam without opening storage.
Where Secrets is offered, `crewOff` opens it as Infinitary's start does, with no dialog, and keeps no store that reads locked or unavailable (`SecretsSettings.crewOff`).
Asked to show a page of Manage, the first mate's `secrets-page` offers a card whose Open Secrets opens Settings → Secrets on that page (`item` `decisions`, `phone`, `history` or `copy`); every act there stays the captain's, and no value reaches the first mate.
Asked to read a saved value back, it names the secret instead: the card opens that secret's row (`item` `secret:` and its name or reference), where Copy value stays the captain's press.
Copy value is the only way a value comes back out ("Copying a value"): there is no reveal or partial-value display, and an agent never draws a field for a secret: it asks, and Infinitary draws the field ("Asking to keep a secret").

## Consumer register

Every row not marked migrated remains unmigrated; this is the maintained source-to-owner contract, not an assertion that direct readers are retired.
A migration includes writers, every reader, replacement/renewal, interruption, rollback and old-app compatibility, without permanent dual writes or plaintext backups.
The current owner retains protocol and lifecycle decisions; Secrets supplies custody, scoped use and atomic versioned replacement.
Public certificates, host pins, fingerprints, token counts and non-secret metadata do not become vault values.

| Area | Current entry points | Adapter and required preservation |
| --- | --- | --- |
| Google sign-in (migrated) | `src/core/integrations/secrets.ts`; `providers/google/{googleIntegration,movedKeys,store}.ts` | The lasting key is a hidden entry used through the `google-sign-in` broker ("App services"); the access key stays in memory, one renewer at a time replaces the entry in place, and an earlier version's key file moves once and is removed. A person's own Google client keeps its secret as a second hidden entry, labelled Google client, which the same broker adds to the sign-in's code exchange, each renewal and the renewal to revoke; removing the connection forgets both. |
| MCP server sign-ins (migrated) | `src/core/integrations/providers/mcp/{signIn,store,mcpIntegration}.ts` | The lasting key, and any key the sign-in gave the app or the secret of the person's own app, are hidden entries used through the `mcp-sign-in` broker ("App sign-ins") to renew and revoke, and to trade a sign-in again's code for keys with the person's own app's secret; the access key stays in memory, one renewer per server replaces the lasting key in place, and removal forgets both. |
| Connected programs (migrated) | `src/core/integrations/providers/mcp/{runs,store,mcpIntegration}.ts`; `src/core/secrets/programBroker.ts` | Each `NAME=value` on a server's Runs line but `PATH` is a hidden `forProgram` entry the line names as `NAME={secret:REF}`, handed to the server's program at each start, with no question, through the `mcp-server-keys` broker ("Programs that keep running"); an earlier version's line moves once at launch, and a computer without Secrets keeps the values on the line as before. |
| Reporting connection (migrated) | `src/core/usageReport/usageConnection.ts` | Each header value is a hidden entry the saved file names by reference, sent with each ten-minute batch through the `usage-report` broker ("App sign-ins"); Remove and a replaced header forget theirs, and a computer without Secrets saves no headers. |
| Web search services (migrated) | `src/core/search/{searchKeys,keyedSearch}.ts` | Each added service's API key is a hidden entry the saved Web search list names by reference, sent with each search through the `web-search` broker ("App sign-ins"); Remove and a key added again forget theirs, and a computer without Secrets offers no service to add. |
| Pi accounts | `src/core/pi/{accountVault,piAccountBackend,piAuth,modelRuntime}.ts` | Inject a Secrets-backed CredentialStore for account and base auth stores; retain serialized refresh and account lifecycle. |
| Usage, Copilot and models | `src/core/quota/{auth,fetchQuota,http}.ts`; `src/core/pi/copilotMeter.ts`; model/account readers | Use the same account adapter; remove direct-file routes without confusing unavailable with signed out or adding renewal. |
| Custom APIs | `src/core/pi/{customApiAccounts,customApiTransport,customApiPi}.ts` | Keys and secret headers in custody; credential-free Pi configuration and existing destination policy; Settings-approved Custom connection shell token commands retain their renewal and output isolation, outside the protected-recipient boundary. |
| Decision model keys (migrated) | `src/core/decisions/{decisionKeys,decisionModel}.ts`; `jev/jevKeyStore.ts` | Each native decision model's key is a hidden entry the saved `decision-keys` setting names by reference, sent with each decision through the `decision-models` broker ("App sign-ins"); a key an earlier version kept in its 0600 file moves once at launch and answers from that file until Secrets takes it, a replaced or removed key forgets its entry, and a computer without Secrets keeps the key in that file. A provider's decision model answers on the person's Pi account (`providerDecisionModel.ts`), which the Pi accounts row covers. |
| Claude | `src/core/claude/{claudeAuth,claudeQuota,claudeStoreLease,session}.ts`; `src/main/host/{darwinKeychain,claudeKeychainTool}.ts` | Delegated vendor custody through one access adapter; installed client and renewal remain vendor-owned, with no copied permanent token store. |
| Forge and Git | `src/core/forge/signIns.ts`; `providers/`; `src/core/workspace/forgeAuth.ts`; `resources/git-askpass` | One per-host credential route for APIs, attachments and exact Git use; retire askpass's direct file read. |
| Remembered websites | `src/core/browser/{webSignIns,taskBrowsers,savedSignInGrants}.ts`; `src/core/placed/placedBrowsers.ts`; `src/main/host/taskBrowser.ts` | Each computer's kept browser profile, its explicit grants and per-site rules, with no sign-in copied to a file or between computers. |
| Desktop identity | `src/core/devices/{identity,ownKey,joinedHome,dial,ssh}.ts` | System-only keys/signing/connection adapters, preserving bootstrap and pairing; no agent discovery. |
| Phone card pushes | `src/core/devices/pairing.ts` (`devices/pushes.json`, `devices/push-fcm.json`); `src/core/phonePush.ts`; `src/core/homeMove/record.ts` | Each paired phone's sealing key and relay grant, kept in plain text in the record beside its device entry, so a home move and standby copies carry it as they carry the record (`docs/phone-push.md`); a migration keeps `DevicePairing` as the one writer, forgets the entry with its device and on the relay's refusal, never writes over an unreadable file, and keeps both values off logs and the relay's view of the card. |
| iPhone/iPad identity | `PhoneIdentity.swift`; `JoinLink.swift`; `PinnedTransport.swift` | Device-only native custody; separate fresh-authenticated exact-approval capability, not ordinary paired-view authority. |
| Temporary capabilities | `src/core/axi/channel.ts`; `src/core/devices/pairing.ts`; `src/core/browser/connectionGuard.ts`; OAuth state/proof keys | Explicit ephemeral lifetime and recipient, not generic durable vault entries or protected task identity. |
| One-use passwords | `src/core/devices/sshPassword.ts`; remote login and system installer authentication | No persistence; exact recipient or delegated system authentication, not reusable captured passwords. |
| Shell and remote work | `src/core/hostEnv.ts`; `src/core/jobs/jobManager.ts`; `src/core/claude/claudeSessionOptions.ts`; `src/core/helper/` | Audit inherited credentials, separate recipient environments and reference-only task/session specifications. |
| Development evaluations | `scripts/evals/runner.ts`; `scripts/check-account-models.ts`; `scripts/bench/attempt.ts` | Same service/account adapters and live-check consent, no parallel credential reader or renewer. |
| Build, signing and release | `.github/workflows/`; `scripts/phone-{certificates,release}.ts`; local signing/release scripts | Explicit delegated CI/platform custody and short-lived recipients; no copying signing material or organization credentials into a desktop vault. |

## Recovery boundary

The private archive codec in `src/core/secrets/recoveryArchive.ts` encrypts values, their metadata and historical use metadata with AES-256-GCM under an independent random recovery key.
An archive an earlier version wrote with discovery links still opens; its links are dropped after authentication, and a new archive never carries them.
The file header is authenticated, and both authentication and strict schema validation precede any restore staging.
The archive contains no native root, rules, enrolled devices or live approvals.
Its history holds the whole uses alone: a build that predates counted lines reads an archive strictly, and a computer that keeps a copy may run one, so the counts stay with this home's own journal, which a restore here keeps, while a restore, a copy or a move on another computer recovers the whole uses without them.
Its separate key has no reset, and possession of both files permits reading every archived value.
The owner seals this archive in `RecoverySealing` (`recoverySealing.ts`), for a backup and for a copy or a move below.
`ProtectedSecrets.backupRecovery` asks for fresh native confirmation and delivers the archive and key only to a trusted native writer callback, never through a general IPC, agent command, card or return value.
It refuses damaged or unreadable entries instead of silently making an incomplete backup, clears its buffers after the writer returns and reports a thrown write as unknown rather than retrying it.
The private native writer in `src/main/host/secretRecoveryFiles.ts` creates the two chosen files exclusively with private permissions, syncs their contents and directories, and never overwrites an existing archive or key.
A partial save leaves its newly created files in place and reports that the pair is incomplete; two destinations cannot commit atomically.
Native file dialogs choose both destinations or source files without sending their paths or contents through renderer, task or general IPC channels.
The reader accepts only regular files and an exact-length recovery key, refuses final symbolic links, and never prints a parse error containing archived data.
Settings → Secrets → Access, history & recovery → Backup and restore explains separate key storage, replacement of values, reset permissions, retained history and incomplete or unknown outcomes.
The Settings controller runs Backup, Restore and Start over, and takes a copy's sealed values, through `SecretsRecovery` (`settingsRecovery.ts`), one at a time.
Cancelling file choice or native confirmation grants nothing and changes no stored values.

`src/core/secrets/recoveryHome.ts` provides the private activation boundary for a durably staged generation with a fresh root and empty authority.
Its caller must finish authenticating and syncing every staged file before activation.
The native root write atomically selects that generation and its authority head; reopening before that write sees the previous home, and reopening after it sees the selected home.
A lost write response is reconciled by reading native custody, not by repeating the write.
An unreadable result stays unknown and its staged files must remain.
A thrown native write also stays unknown when readback still sees the old root: an unchanged observation is not a refusal, and the already-sent write may finish later.
A missing or malformed selected generation refuses instead of falling back to legacy files, and a missing root beside any prior protected records refuses initialization.
Older builds that cannot read the native envelope refuse its non-root-sized item rather than creating a new root.
This boundary does not itself authorize restoring or delete previous history.
`ProtectedSecrets.restoreRecovery` authenticates the archive, obtains fresh native confirmation, then pauses its request coordinator before staging.
The pause refuses an executing effect, drains unfinished preparation and confirmation, invalidates unused approvals and blocks new submissions until it is released.
Undelivered broker results also refuse recovery; already delivered values and external effects cannot be recalled.
`recoveryStage.ts` creates a fresh root and empty authority, re-seals the values, and verifies their reads before syncing the value directory, generation directory, recovered parent and base.
Its authority starts empty for a restore and a copy's takeover; only a move's destination stages it with the approving devices the move carried, never with saved decisions ("Sealed for each computer that keeps a copy").
Only then does it attempt native activation, once.
A committed or unknown activation retires the old owner, clears its mutable derived keys and invalidates earlier Settings offers; reopening selects only the native-selected home.
Temporary permissions end before staging, while saved permissions change only on activation.
A failed stage never replaces the selected home, and an unused encrypted stage may remain if cleanup fails.

The journal re-keys authenticated local history with its original timestamps and stores imported archive history separately with authenticated source and recovery-time metadata.
Damaged authority does not discard history that the readable root still authenticates; recovery opens that journal independently of the unusable authority.
Imported request identifiers are namespaced, pending imports become invalidated or unknown, and imported records never become receipts or live approvals.
Earlier history files remain across generations, including records that cannot be authenticated after root loss, until explicit history deletion.
Storage use counts those retained files; deletion removes history across generations but never recovery archives or exported copies.
Deletion shares the journal's append writer and refuses while any request is pending or running, so it cannot erase the identity a later outcome still needs.
If deletion fails partway, new journal writes refuse until deletion completes or the owner reopens, rather than extending an uncertain on-disk chain.
Mutable working buffers are cleared, but immutable JavaScript strings remain subject to garbage collection rather than a claimed secure erase.

### Sealed for each computer that keeps a copy

The same archive also travels with the first mate's copy on another computer, but only sealed to that computer's own lock, which it made once the captain confirmed there (`docs/devices.md`, "Secrets on a computer that keeps a copy").
`ProtectedSecrets.sealForStandbys` makes the archive under a fresh key and hands it, with the home's id, to a callback that seals the key to each lock and keeps only what it returns; it asks no confirmation of its own and clears the archive, the key and the contents once the callback returns.
`ProtectedSecrets.sealedState` says what the values are now without opening one, each record's opaque revision, so the copy is sealed again only when one changed.
`ProtectedSecrets.adoptStandby` is restore's path: the same authentication of the archive, the same pause and the same one native activation of a fresh generation, with no saved decisions and no approving devices.
A move's sealed file may also hold the approving devices, sealed apart from the archive under a key derived from its key and naming the move's lock (`carriedApprovers.ts`); `adoptStandby` stages the fresh generation with them only when the lock that opened the archive is that one, so a copy's takeover and a restore stay empty.
Where Secrets on that computer hold no value of their own it asks no confirmation of its own, since that computer's lock already holds the captain's confirmation.
The Settings controller replaces values a computer already keeps only when the captain chose the copy's on that computer's card, and then `adoptStandby` asks a fresh confirmation there first, as a restore does; a refusal keeps both sets as they are.
A move seals the same archive to the computer it moves to (`docs/devices.md`, "Secrets in a move"): `ProtectedSecrets.confirmMove` asks this computer's fresh confirmation, naming that computer, and a yes keeps one pass in the owner's memory, bound to the move and that computer's lock; `sealForMove` spends it, only for its own move, and hands the lock to the callback with the archive and the devices that approve now, so no file or other caller can name a lock to seal to.

### Starting over

A data folder removed while its flavor's custody items remain opens as `tampered` (Reset Infinitary removes those items with the folder, `docs/reset.md`), the same reading as a rolled-back rules record: the owner cannot tell a removed folder from an agent hiding one, so it never treats leftover items as a fresh start.
A root missing beside sealed records opens as `lost`, and a damaged rules record as `tampered`, with the same way out.
`ProtectedSecrets.startOver` is that way out when no recovery backup exists: Settings → Secrets offers Start over only where storage reads `lost` or `tampered`, and an available, uninitialized, locked or unavailable store is left as it is without asking anything.
An owner that opened without its records keeps that opening's reading, so the Settings controller opens the store again before asking, as Unlock does: a data folder or root item that came back while the app ran is used, never replaced.
It asks for fresh native confirmation with its own reason, then runs restore's path with no archive: the same pause of the request coordinator, a fresh root and empty authority in a new generation, the readable history re-keyed, and one native activation that replaces the leftover custody.
The values the old root sealed stay where they were, unreadable for good; nothing is imported and no history row is marked recovered.
Refused confirmation, running uses or uncollected results change nothing, and a changed or unknown activation is never repeated.
A started or unknown outcome retires the old owner and invalidates earlier Settings offers, exactly as a restore does.

## Migration and recovery

Coordinate each old writer, journal the migration, verify values/versions and switch all readers atomically before retiring the old value.
Test interruptions around each transition, concurrent refresh, replacement, rollback and old-app encounters.
Stop before cutover when native protection or recipient compatibility is unavailable; do not silently remove the feature or mislabel legacy custody.
Preserve account labels, existing explicit grants and sign-in lifecycle without widening access or unnecessary sign-ins.
Google invocation consent, injection/exfiltration safeguards and deletion obligations remain separate from encrypted custody and from INF-958's readiness work.
Recovery uses a separately held recovery key; restore invalidates transient permissions and re-establishes device trust.
Non-exportable keys use their owner's recovery or re-enrollment.
Ending future use, local forgetting and provider revocation are distinct, and backups may retain old records.

### Packaged Mac proof fixture

`tests/fixtures/native-secrets/entry.ts` is a separate, opt-in packaged entry, never the production entry.
After the ordinary build, `node scripts/prepare-secrets-fixture.mjs <output> <runtime-root> <evidence-folder>` prepares an unsigned Apple silicon package configuration in a new output folder without signing, creating a Keychain, launching or uploading.
The configuration keeps the release's hardened runtime, entitlements, fuses and archive integrity; signing remains a separately consented operation.
The runtime and evidence paths are compiled into the fixture, so a signer on another Mac supplies the destination computer's paths.

The runtime folder is disposable, resolves to its exact path and contains a regular `fixture.json` with `{"purpose":"infinitary-native-secrets-fixture"}`.
Before a separately consented launch, its `home/Library/Keychains/secrets-proof.keychain-db` must be a newly created test store, and the evidence folder must exist.
The launcher sets `HOME` and `CFFIXED_USER_HOME` to that `home`, and `PI_OFFLINE=1`; the fixture refuses any other home or an unpackaged launch.
The unrelated sign-in backend returns absent through the desktop Keychain seam, while Secrets uses the actual Keychain custody and LocalAuthentication.
The fixture's `unlockMain.ts` uses the shared private child lifecycle and unlocks only its compiled-in disposable store after checking the runtime marker, private home and unlinked regular file.
It never searches the default Keychain list, reads a saved sign-in or accepts a store path from a control.
Recovery uses two fixed disposable destinations through the real private-file reader and writer, exercising native custody and recovery but not the file-picker UI.

`node scripts/secrets-fixture-control.mjs <runtime-root> <command>` sends one closed command through an owner-only Unix socket, using a relative socket path for Darwin's path-length limit.
The client exits unsuccessfully on an explicit refusal, a connection without a reply or an unreadable reply, and never prints a partial response as a result.
An answered control is not proof of a completed native action: read its durable outcome before another action, and never repeat an uncertain use or recovery write.
The commands inspect metadata, prepare one invented recipient, navigate the app's Secrets controls, capture its own renderer or request a clean quit.
The fixed `decisions`, `phone`, `history` and `copy` controls open those quiet rows of the shown Secrets page; they accept no selector, path or editable value.
There is no evaluation, text-entry, generic click, desktop capture, password input or authentication command.
The fixture refuses controls and captures while native confirmation or an initiated native action is pending; metadata status remains available.
It also refuses a picture when any frame contains a password entry control, without reading that control's value.
Pictures use Electron's own-page capture, not screen-recording or accessibility permission, and never include system authentication dialogs.
A click receipt means only that the app received the click, not that authentication or an effect completed.
Preparation records its attempt exclusively before starting; a restart or lost reply cannot prepare another use, and uncertain outcomes are reconciled rather than replayed.
Native confirmation remains the person's action; the fixture grants no permission to create a test store, use signing material or touch existing data.

## Isolated desktop journey entry

`tests/e2e/secretsHarness.ts` supplies disposable custody and confirmation through the existing host-capability seam.
It imports `out/main/app.js`, the same built app owner the normal main entry imports, from the ordinary `electron.vite.config.ts` build.
Only fixture capabilities are bundled separately; the harness owns no duplicate main aliases, contract defines, frame pins or font modules.
Leak assertions read every saved file through `savedText`, not only encrypted value files.
