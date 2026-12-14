# Administrator policy

An organization's administrator can turn parts of Infinitary off, or limit them to a list, on a computer they manage, with a policy that the person using it and the repositories it works in cannot loosen.
Each computer reads its own policy, and the home reads every computer's through the computer port (`docs/helper.md`, "A new feature").
The shape and the merge are `src/shared/managedPolicy.ts`; the reader is `src/core/policy/`.

## Keys

| Key | Kind | What it does |
| --- | --- | --- |
| `disableBrowser` | switch | `true` turns off the crew's browser (`docs/task-browser.md`). |
| `disableRemoteAccess` | switch | `true` turns off remote connections in both directions, including joins, built-in Tailscale, SSH, standby and the phone push relay (`docs/connection.md`, `docs/devices.md`). |
| `allowRemoteAccess` | allow list of `phones`, `computer-windows`, `work-computers` and `this-computer-users` | The kinds of remote connection that stay allowed, in both directions; every other kind is closed ("Remote access by kind", below). |
| `requireLocalApproval` | switch | `true` keeps remote access on but asks first: no other device drives this computer until the person at it says yes ("A yes on this computer", below). |
| `restrictLoopbackMcp` | switch | `true` limits an MCP server, or its sign-in, on this computer to `localhost` or `127.0.0.1` with a written port from 1024 to 65535 (`docs/integrations.md`, "MCP servers"). |
| `disableDiagnostics` | switch | `true` turns off Diagnostics: its install ID, the events waiting and every paired phone's events are dropped, and nothing is kept or sent (`docs/sharing.md`, "The administrator's policy"). |
| `disableUsageConnection` | switch | `true` turns off the person's own reporting connection in Settings > Intelligence: none can be added or edited, and a saved one sends nothing and drops what waits, while it stays saved with Remove still offered (`docs/usage-report.md`, "Under an administrator's policy"). A company's Claude Code reporting setup is not this connection and keeps reporting. |
| `disablePersonalResources` | switch | `true` turns off the person's own global instructions and skills, and their own runbooks, copies of built-ins included (`docs/personal-resources.md`, `docs/runbooks.md`). |
| `disableClaudePluginSkills` | switch | `true` turns off skills from the person's turned-on Claude Code plugins (`docs/personal-resources.md`, "Claude Code plugins"). |
| `disableRepositorySkills` | switch | `true` turns off skills from a working copy's own folders; its `AGENTS.md` or `CLAUDE.md` still loads (`docs/claude-client.md`, `docs/antigravity-client.md`). |
| `disableBuiltInBrowserEngine` | switch | `true` turns off the crew's browser's built-in engine: it opens only in an installed Chrome or Edge, each browser in a fresh profile, under that browser's own managed policy (`docs/task-browser.md`, "Installed browser engines"). `disableBrowser` wins when both are set. |
| `disableBrowserDownloads` | switch | `true` keeps the crew's browser from saving any file a page offers ("The crew's browser", below). |
| `disableBrowserHttpOverride` | switch | `true` removes Open over http, so the crew's browser never opens a public website over plain http ("The crew's browser", below). |
| `browserBlockedUrls` | block list of address filters | Addresses no page or frame of the crew's browser opens at ("The crew's browser", below). |
| `browserAllowedUrls` | allow list of address filters | The only addresses a page or frame of the crew's browser opens at; a blocked one is still refused ("The crew's browser", below). |
| `browserRequestHeaders` | records of `{urls, name, value}` | Headers the crew's browser adds to every request to the addresses each record names, such as a sign-in provider's tenant restriction ("The crew's browser", below). |
| `allowedApprovalModes` | allow list of `full`, `auto` and `ask` | The crew's approval modes a person may pick in Settings > General, Crew actions ("Approval modes", below). |
| `autoReview` | named lists `environment`, `allow`, `soft_deny` and `hard_deny` | The rules the reviewer decides each crew action by under Automatic review, in Claude Code's `autoMode` shape: each list holds rules in prose ("Approval modes", below; `docs/action-gate.md`, "The reviewer"). |
| `updateChannel` | choice of `stable` or `alpha` | Locks the update channel of the computer that updates ("The update channel" below, `docs/alpha.md`). |
| `runbooks` | locks by runbook id | `true` keeps a runbook on and `false` keeps it off, with no switch to change it ("The runbooks key" below, `docs/runbooks.md`). |
| `hooks` | hooks, in Claude Code's `hooks` shape | The organization's hooks, which run before the person's at every crewmate call on every model, whether or not the person's Hooks is on; on Claude, one Claude Code's own managed settings also hold is run by Claude's client under Claude Code's rules instead (`docs/hooks.md`, "An organization's hooks"). Each command is an absolute path the administrator installs. |
| `allowManagedHooksOnly` | switch | `true` keeps only the organization's hooks: the person's and projects' hooks are off, and the Hooks list cannot change them (`docs/hooks.md`). |
| `allowedMcpServers` | match list of `{serverUrl}` or `{serverCommand}` entries | The only MCP servers that may run, Google's services and the presets included ("MCP servers", below). |
| `deniedMcpTools` | block list of `{serverUrl or serverCommand, tools}` entries | Tools no first mate or crewmate may call on the servers each entry names ("MCP servers", below). |

Each key declares its kind beside its schema in one table, `POLICY_KEY_RULES`, and a key is added there only with the part it limits.
A key is one of nine kinds:

- A switch is a boolean; a source that leaves it out, or sets it to `false`, turns nothing off.
- An allow list names the only things that stay allowed; while no source names it, nothing is limited.
- A match list names patterns, and a thing is allowed only where every source's list has one that matches it; while no source names it, nothing is limited.
- A block list names things that are blocked; while no source names it, nothing is.
- Named lists are an object of lists, each of rules in prose; while no source names the key, every list is empty.
- A choice is one of the values its key lists, strictest first; while no source names it, the person chooses.
- Locks map each item to `true`, kept on, or `false`, kept off; an item no source names stays the person's to switch.
- Hooks map each event to a list of matcher groups, each `{ "matcher": "...", "hooks": [{ "type": "command", "command": "...", "timeout": 30 }] }`, as Claude Code's settings write them; while no source names the key, the organization sets no hook.
- Records are a list of rules that each add something, such as a header; while no source names it, nothing is added.

A list's item is one of the values its key knows, such as a mode; a list item the key does not know is listed in Settings with its source and allows or blocks nothing.
A named list's item is any text that is not blank; a list name the key does not know is listed the same way and adds nothing.
A choice the key does not know is listed in a row of its own, which says it counts as the strictest choice, so a later version's stricter value is never read as a looser one.
A locked item is a runbook's id; an id no runbook here has is listed in the key's row in Settings, and locks nothing until such a runbook is installed.
Every other key a source names is listed in Settings and does nothing, so a policy written for a later version of the app is never half-applied by an earlier one.
A Mac profile's own `Payload…` keys belong to the profile and are not listed.

This page covers reading, reporting and showing the policy; a part that a key turns off says on its own page how it reads the effective policy below.
Diagnostics and the usage report leave only from the computer that keeps the first mate, so `disableDiagnostics` and `disableUsageConnection` follow that computer's own policy alone.

## Sources

Each source is a place an administrator controls.
Nothing under the person's home folder or the app's data is ever a source, and no place is found through the person's own environment alone, since they can change it without an administrator.
The one thing kept in the app's data that counts is a policy address's last good copy ("A policy address" below), and only while a key a source on the computer pins still verifies its signature.
A source that is added can only turn more off, because the strictest value wins, so the one way to loosen the policy is to delete a source; the administrator keeps each policy folder read-only for standard users so no one else can.

| Computer | Source | Kind in the report |
| --- | --- | --- |
| Mac | A configuration profile for the preference domain `com.getinfinitary.infinitary`, read from `/Library/Managed Preferences/com.getinfinitary.infinitary.plist` | `mac-profile` |
| Mac | The same profile installed for this account, read from `/Library/Managed Preferences/<account>/com.getinfinitary.infinitary.plist` | `mac-profile-user` |
| Windows | Values under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` | `windows-machine` |
| Windows | Values under `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | `windows-user` |
| Every system | `managed-policy.json` in `/Library/Application Support/Infinitary`, `C:\ProgramData\Infinitary` or `/etc/infinitary` | `file` |
| Every system | Each `.json` file of `managed-policy.d` beside it, read in name order | `drop-in` |

A source on the computer may also name a policy address, which is read and merged as one more source ("A policy address").

## How each source holds a value

| Source | A switch | A list | Named lists | A choice | Locks | Hooks | Records |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mac profile | `<true/>` or `<false/>` | An `<array>` of `<string>` items | A `<dict>` whose keys are the list names, each an `<array>` of `<string>` items | A `<string>` | A `<dict>` of `<true/>` or `<false/>` by item | A `<dict>` by event, each an `<array>` of matcher-group `<dict>`s | An `<array>` of `<dict>` items |
| Windows key | A `REG_DWORD` of 0 or 1 | A `REG_MULTI_SZ`, or a subkey named for the key holding `REG_SZ` or `REG_EXPAND_SZ` values named `1`, `2`, `3`... in their number order, as Chrome's policies write one | A subkey named for the key holding one `REG_MULTI_SZ` value per list, named for the list | A `REG_SZ` or `REG_EXPAND_SZ` | A subkey named for the key holding a `REG_DWORD` of 0 or 1 named for each item | A `REG_SZ` holding the hooks' JSON text, as Chrome's policies hold a dictionary | A list, as for a list, whose items are each record's JSON text, or one `REG_SZ` holding a JSON array of records |
| JSON file or drop-in | `true` or `false` | An array of strings | An object whose keys are the list names, each an array of strings | A string | An object of `true` or `false` by item; an empty array is no locks | An object by event, as in Claude Code's settings | An array of objects |

A list, and a key's locks, hold at most 256 items of at most 2,048 characters each, as does a choice; a longer list is not cut, since a shorter block list would loosen it, so the source is unreadable.
A source's hooks hold at most 256 hooks in all, 256 events and 256 matcher groups per event, an event name of at most 64 characters, a matcher of at most 1,024 and a command of at most 8,192; past them, or a hook that is not an object with a string `type`, makes the source unreadable rather than dropping a hook.
A hook keeps only `type`, `command`, `timeout`, `args` and `if`; other fields Claude Code knows, such as `statusMessage`, are left out.
Infinitary does not read `if`, Claude Code's permission-rule filter: the hook runs on every call its matcher covers, and Settings shows the rule beside it saying so.
An item a list repeats counts once.
A list whose items are entries (`allowedMcpServers`, `deniedMcpTools`) holds each as an object where the source can, a profile's `<dict>` or a JSON object, or as that object's JSON text in any source, the registry's one way; either is read as one canonical text (`policyEntryText`, `src/shared/mcpPolicy.ts`), so an entry written both ways counts once, and an entry of a shape the key does not know is listed as an unknown item.
A Windows list item is read without the spaces around it, through `reg` and PowerShell alike; PowerShell expands an expandable string's `%NAME%` variables where `reg` keeps them as written, so a list item holds none.
A choice is read without the spaces around it.
A Windows subkey whose values are all `REG_MULTI_SZ` is read as named lists, each value's items without the spaces around them.
Any other subkey whose values are neither all numbered `REG_SZ` or `REG_EXPAND_SZ` nor all `REG_DWORD` of 0 or 1, or a key set both as a value and as a subkey, is neither a list nor locks; deeper subkeys are not part of the policy, and a key's default value is never read.

## Reading each source

A Mac profile is read as a file with `plutil -convert json`, never through the person's own preferences domain, which they can write.
A profile value of a type JSON cannot hold, such as a date or data, makes that profile unreadable.
The registry is read with Windows' own `reg.exe` in `C:\Windows\System32` in its 64-bit view; only on a PC with Windows installed elsewhere is it found through `SystemRoot`.
`reg` answers a missing key and a refused one with the same exit code, in the system's language, so it first lists the key's parent `SOFTWARE\Policies`: a hive whose Policies does not list the key has no source, at the cost of one `reg` a hive on a PC with no policy.
Where `reg` cannot list Policies or read a listed key - an organization can block registry tools, `reg` among them, for every account - Windows PowerShell from `C:\Windows\System32` reads every hive `reg` could not answer, in one start, through its registry provider's cmdlets, which that block leaves open; a key neither can read is unreadable.
The script calls only cmdlets and type checks, so it runs in Constrained Language Mode, where AppLocker or WDAC script rules put PowerShell, and it starts without the .NET profiler variables and with its module path pinned to Windows' own modules folder, since a standard user can set either.
Once `reg` has refused, later reads go to PowerShell alone.
A hive with no `SOFTWARE\Policies` key has no source; `reg` cannot list it, so PowerShell answers that, and any other error it meets stays unreadable.
Every program runs with the environment `hostEnv()` gives, and every source is read side by side.

On Windows, `C:\ProgramData\Infinitary` is always read; when `ProgramData` names another folder, that folder's `Infinitary` is read beside it, so a changed environment can only add a source.
`C:\ProgramData` lets every account make a folder in it, and the account that makes a folder owns it and can delete what is put there, so the administrator creates `Infinitary` and its `managed-policy.d` themselves, with standard users allowed only to read.

## The strictest value wins

Each key comes to the strictest value of every source, by its kind (`strictestOf`, `src/shared/managedPolicy.ts`):

- A switch is on - its part turned off - when any source sets it `true` or any source is unreadable.
- An allow list holds only what every source that names it lists, and nothing when any source is unreadable.
- A match list keeps each source's list apart, since a pattern from one and a pattern from another can both match a thing neither names alike; an unreadable source adds an empty list, which matches nothing.
- A block list holds what any source lists; an unreadable source adds nothing to it.
- Named lists hold, list by list, every rule any source names; an unreadable source adds nothing to them.
- Records hold every record any source names; an unreadable source adds nothing to them.
- A choice comes to the strictest value any source sets, the first its key lists, and to that first value when any source is unreadable; `stable` wins over `alpha`.
- An item of a key's locks is off when any source sets it `false`, and on when every source that names it sets it `true`; an unreadable source locks nothing.
- Hooks join: every hook any source names runs, each once however many sources name it, in one order whatever order the sources came in; an unreadable source adds none (`joinedHooks`).

So adding a source never loosens any key, and no order of sources can turn back on, allow again, unblock, choose a looser value or unlock what another source set.

A source is unreadable when it is present but could not be read whole: a file that is not JSON or not an object, a known key whose value is not of its kind (a registry value other than the forms above), a list past its caps or holding an item that is not a string, named lists that are not an object of lists, a profile `plutil` cannot convert, a file or folder the app may not open, or a registry key neither `reg` nor PowerShell may read.
An unreadable source turns every switch on, empties every allow list, adds an empty match list, locks the update channel at Stable and is named in Settings, so the administrator sees which source to fix.
A source that is not there is not a source; a computer with no source at all is unmanaged.

A report carries at most 128 sources, and 64 unknown keys and 64 unknown list items per source; what the keys come to is worked out from every source before the list is cut.

## A policy address

An administrator can serve the policy from an HTTPS address of their own, so a change reaches every computer without pushing a profile or a file again.
A source on the computer names it with three keys, which only such a source reads; in the address's own answer they are listed as keys this version does not apply, so an answer never names another address or its own keys.

| Key | Holds |
| --- | --- |
| `policyAddress` | The address, `https` only, with no user name or password in it; a `#` part is dropped. A Windows value is a `REG_SZ`. |
| `policyKeys` | One to four Ed25519 public keys that may sign the policy, each in base64 as its raw 32 bytes or as its DER public key info, as `openssl pkey -pubout -outform DER` prints it. A Windows value is a `REG_MULTI_SZ`, or a numbered subkey as any list. |
| `policyRefreshMinutes` | How often it is read again, in whole minutes from 15 to 1440; 60 when left out. A Windows value is a `REG_DWORD`. |

A source whose address keys are not of these forms, or that names an address with no keys, is unreadable.
An empty `policyKeys` pins no key, as one left out does, so beside no `policyAddress` it names no address and the source's other values apply: the Windows template's Read the policy from an address set to Disabled leaves the key so, since Group Policy deletes the address and the minutes and empties the keys' subkey, which it keeps.
Two sources naming the same address read it once, with only the keys every one of them pins and as often as the most frequent asks.
Staged rollout gives each group of computers, such as an MDM group, a profile naming its own address; the app sends nothing about the computer that would let one address serve groups differently.

### What the address answers

The address answers a JSON object `{ "policy": "<base64>", "signature": "<base64>" }`: `policy` is the policy's exact bytes, a JSON object, and `signature` the Ed25519 signature over those bytes.
The policy holds `serial`, a whole number of 0 or more, an optional `expires`, an ISO time, and any key of the table above but the three address keys; any other key is listed and applies nothing, as in any source.

To make a key and sign a policy with OpenSSL 3:

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

The signing key stays off every computer the policy manages; a second pinned key lets the administrator move to a new key without a gap.

### How it is read

Each computer reads it at its start and every `policyRefreshMinutes` (`src/core/policy/policyAddress.ts`): one GET with no cookie, sign-in or anything else naming the computer or person, `Infinitary/<version>` as its User-Agent, certificates checked against the computer's trusted list (`computerRoots`, `src/core/trustedRoots.ts`), redirects refused, no conditional header such as `If-None-Match` (an ETag is a token the server chooses, which could tell computers apart), and the whole read held to 10 seconds and 1 MiB.
The read connects to the address directly and goes through no proxy, so on a network that only reaches the outside through a proxy the address gives no answer: the last good copy applies until its `expires`, and the address is unreadable after it or with none.
While it has no good copy and gets no answer, it is tried again each minute.

A copy is accepted only when a pinned key verifies its signature, its serial is not below the last one accepted and it has not expired; it is then applied, and kept as the last good copy in the app's data, in `policy-address/` under the app's folder, one file per address, which the address's long-running reader writes.
A window beside a run and short-lived link, join, maintenance, and reset commands can read the kept copy but do not write it.
A work run writes the copy only while it holds the worker folder, and finishes any write before releasing the folder.
With no answer - no connection, a certificate the computer does not trust, a timeout or a status other than 200 or a redirect - the last good copy applies until its `expires`.
With no good copy, or an answer with a bad signature, an older serial, an expired copy, a redirect or a body that is not a signed policy, the address is unreadable: every switch on, every allow list empty, the update channel locked at Stable, named in Settings with why.
At its expiry a held copy turns unreadable at once, without waiting for a read.
A kept copy is checked again against the keys pinned now each time it is read, so a copy no pinned key signed, or one edited in place, is not applied; deleting it leaves the address unreadable until it answers, which only tightens.
A person who keeps an older signed copy can put it back in place of a newer one, so `expires` bounds how long an older copy can apply.

At the start, an address with a good copy applies it at once and is read in the background; with none, the owner waits up to 10 seconds for its answer, then starts with the address unreadable and applies the answer when it comes.
An address added while the app runs is read the same way before the policy counts it.

## Approval modes

How much the crew does without a person's yes is one of three modes, least strict first (`src/shared/approvalMode.ts`):

| Mode | In Settings | A command, a web request or an edit outside the working copy |
| --- | --- | --- |
| `full` | Full access | Runs |
| `auto` | Automatic review | Runs when the reviewer allows it, under `autoReview` |
| `ask` | Ask first | Runs only on the captain's yes on a consent card naming that exact call, once |

The action gate applies the mode to every crewmate call on every model (`docs/action-gate.md`); reads and edits inside the working copy run in every mode.

Everyone gets the Crew actions setting in Settings > General, Full access by default, saved on the first mate's computer (`crew-approval-mode`).
The crew runs in the person's pick when the policy allows it, and otherwise in the nearest allowed mode stricter than it, or, when none is stricter, the nearest less strict one (`crewApprovalMode`).
A task's mode reads its effective policy, the strictest of its home's and its computer's (`taskPolicy`; `crewApprovals`, `src/core/policy/crewApprovals.ts`), so a computer that allows only `ask` keeps its tasks there whatever the home allows.

The policy allows every mode while no source names `allowedApprovalModes`, and otherwise only those every source lists.
When nothing is left - sources that share no mode, or an unreadable source, which empties the list - only `ask` is allowed, so a broken policy fails closed.
Automatic review is not allowed while the merged `autoReview` lists hold more than 64 rules in one list or 16,000 characters in all, since Claude's client takes them on its command line where a Claude Code policy forces its auto mode, which Windows caps at 32,767 characters with everything else a session passes; the rules are never cut, as a cut deny rule would loosen the review.

Every model takes crew work in every mode: routing leaves none out for it.
A conversation keeps the mode and rules it opened under in its instructions, and a Claude conversation in its client too, so when they change, either way, it is let go at its next turn and opens again under them (`approvalLeftOut`, `src/core/orchestrator/useOnHold.ts`).
A crewmate's instructions name the mode when it is not Full access (`crewApprovalNote`, `src/core/pi/piResources.ts`).

The home works out each crewmate's mode and rules and sends them to the computer that runs it, at the open and with each prompt (`crew-approval.md`); that computer holds them to its own policy ("A session's own computer", below), and its Claude client asks for the mode that gives.
A computer that does not list the change would run its crewmate with full access, so outside Full access, or under review rules, the home sends a crewmate there no message, and the task waits, started, for that computer to update or for the crew to return to Full access with no review rules (`approvalRefusal`, `src/core/placed/placedSpecs.ts`); its conversation still opens there, with no approval, and runs nothing until a message is sent.

## Remote access by kind

`allowRemoteAccess` lists the kinds of remote connection that stay allowed, and `disableRemoteAccess` allows none; `src/shared/remoteAccess.ts` holds the kinds and what each part asks of them.

| Kind | What it allows |
| --- | --- |
| `phones` | A phone's link and the phone door, a phone's connection, built-in Tailscale for a phone away, and the phone push relay (`docs/phone-push.md`). |
| `computer-windows` | Another computer's window controlling this first mate, and this app as a view of another (`docs/view.md`). |
| `work-computers` | Another computer that runs work, paired by a link, a command or its address, its work connection, Bonjour, built-in Tailscale, standby copies, take-over and moving the home (`docs/helper.md`, `docs/devices.md`). |
| `this-computer-users` | Another account on this computer running work, from this computer itself (its loopback or its own address), so it alone opens no network listener; from anywhere else its work counts as `work-computers`. |

A kind is allowed while no source turns `disableRemoteAccess` on and every source that names the list lists it; an unreadable source empties the list, as it empties every allow list.
On Windows, the Local Group Policy Editor keeps a disabled list policy as a lone delete-every-value entry for its list's key, which leaves no key where none was and empties the key a list applied earlier left; the reader takes the emptied `allowRemoteAccess` key as no list, as Chrome's policies do, so the template's **Disabled**, like an enabled list with no line, limits nothing, as **Not configured** does, and an organization closes every kind with `disableRemoteAccess` (`policySamples.test.ts`).
A connection's kind is its device's and its role's: a phone's is `phones`, a computer's window `computer-windows`, and a computer's work `this-computer-users` when the home's list found it joined from this computer, otherwise `work-computers`.
The home admits a device only while some role its kind has is allowed, and holds each connection's hello to its role (`allowListAdmits`, docs/connection.md, "Who gets in"); a phone is known by its kept system, or by its hello's where none is kept.
While no network kind is allowed, the home listens on loopback alone and takes no Tailscale forward.
The phone door and `infinitary link` stay while any network kind is allowed, since a computer's link comes from them too, and each link they make is refused unless its kind is allowed: a phone's link is `phones`, a computer's link the parts it gives (`computer-windows`, `work-computers`), a computer added by its address `work-computers`, and another account's command `this-computer-users` (`inviteKinds`).
While no network kind is allowed, `infinitary link` refuses before asking and prints the kinds the organization still allows, as Settings names them (`remotePolicyLine`).
The home announces itself on the local network for the paired devices the list still lets in over the network, and looks for computers nearby only while `work-computers` is allowed.
A device's Can control and Can take work switches of a closed kind read off, fixed with the reason `policy`, and Settings → Devices names the allowed kinds and offers only their ways to pair.
When the policy changes while the app runs, each connection of a kind no longer allowed closes at once, the work held for that kind is cancelled (`remoteAccessSignal`), and listening follows.
A computer that runs work reads its own kind from its grant (`workKindsOf`, `src/core/helper/homePlace.ts`), so its run waits while that kind is closed, and before it joins reads the kind from the link's own address (`linkWorkKinds`), refusing a link whose kind is closed before it dials.
Refusals on the command line name the kinds the organization allows, as Settings → Devices does (`remotePolicyLine`, `src/shared/remoteAccessWords.ts`).
`src/shared/remoteAccess.bounded.test.ts` checks, on the real merge and admission, every list of up to two sources, each in any of nineteen states, and every list of three whose third is unreadable, off, an empty list or every kind, against every kind of connection.

## The crew's browser

Five keys limit what the crew's browser does, on whichever engine it runs (`docs/task-browser.md`, "An organization's rules").
A computer that runs work holds its browsers to the strictest of its own effective policy and its home's for these keys, as a task's policy is for every other key (`rules`, `src/core/browser/taskBrowserOptions.ts`; `strictestBrowserRules`, `src/shared/managedPolicy.ts`), and an unreadable source there turns `disableBrowser` on before any of them is read.
It reads the home's five keys in the home's answer to `inf:work:browser-policy`, asked as each browser opens, before each address the crewmate or the captain opens by name, and again when the home's policy order comes, which the home sends each time its `disableBrowser` or any of the five keys changes (`watchHomeBrowserPolicy`, `src/core/browser/homeBrowsers.ts`), and saves that answer, which stands while the home is out of reach and across a restart (`homeRules`, `src/core/helper/browsers.ts`).
While a home that has the keys never answered for this grant, every address is refused, downloads are off and Open over http is removed; a home without the `home-browser-rules` change has no such keys, so the computer's own policy alone holds (`home-browser-rules.md`).

An address filter in `browserBlockedUrls`, `browserAllowedUrls` and a record's `urls` is written as Chrome's `URLBlocklist` writes one, so a list kept for Chrome is pasted as it is (`src/shared/urlFilters.ts`): `[scheme://][.]host[:port][/path]`.
A host matches itself and every name under it, a leading `.` only itself, an IP address only itself, and `*` every host; `https://*` is every https address; a port must be the address's, its scheme's default counting; a path is a prefix, compared as written.
`*.example.com`, a query, a `file:` or `data:` address and anything else Chrome would not match is listed in Settings as an item this version does not read, and matches nothing.

- Blocked beats allowed: an address a blocked list names is refused even where an allowed list names it too.
- An allowed list keeps the crew's browser from this computer's own pages too, such as a development server or a preview a task serves, unless it lists `localhost` and `127.0.0.1`.
  Chrome's common pair of a `URLBlocklist` of `*` with `URLAllowlist` exceptions, pasted as is, refuses every address here, since blocked beats allowed: the exceptions go in `browserAllowedUrls` alone.
- Blocked lists add up across sources, and an allowed list keeps only what every source that names it lists, item by item, so a second source's allowed list narrows, never widens, and two sources' lists that name the same site differently may leave nothing allowed.
- The lists judge pages and frames only, as Chrome's `URLBlocklist` does: a picture, script or request a page makes from a blocked address still loads, and the connection guard does not read them.
- A record is `{"urls": [...], "name": "...", "value": "..."}`: its header goes on every request to an address its `urls` names, replacing one of the same name the page set, in the built-in engine and in Chrome and Edge, the kept profile included.
  A name the browser owns (`Host`, `Cookie`, `Content-Length`, `Connection` and their kin), a name that is not a header token, or a value with a line break makes the source unreadable.
  Records from every source add up; where two give one header different values for the same address, the browser opens nothing there and Settings names the header and its sites.
  A Mac profile writes a record as a dictionary, a JSON file as an object, and a Windows policy value as the record's JSON text, as Chrome's own list-of-objects policies are written.
- `disableBrowserDownloads` refuses each file a page offers before it is saved, and the crewmate's next answer says the organization turned downloads off.
- `disableBrowserHttpOverride` removes Open over http from the view and refuses the captain's typed http address for a public website; a page on this computer and a private site the captain allowed still open over http, as they do without the key.

Certificate errors are refused whatever the policy says: no key opens a website whose certificate does not verify.

## Read before anything starts, then kept current

`createManagedPolicy` (`src/core/policy/managedPolicy.ts`) reads every source before it answers, and the home's `createServices` awaits it before it builds the services that start a browser or a listener; a computer that runs work's `startHelper` awaits it before it opens its connection to the home.
Its owner then watches each source's folder and reads them again every 30 seconds, since the registry has no watch and a folder made later is only watched once a read finds it.
A change is applied at once, whichever way it goes: turning a key off and turning it back on both take effect without a restart.

## On every computer

The owner is built once for every computer (`docs/helper.md`, "A new feature").
The home's own adapter answers `Computer.policy()` with its owner's current policy.
While remote access is allowed, a computer that runs work says its policy over `inf:work:policy` when it reaches the home and on every change, once both sides support the `managed-policy` contract change; the device adapter answers with what it last said, or null before it said anything.
When remote access is disabled, the computer closes the connection without sending a final policy report.
A report carries its policy addresses in `addresses`, beside `sources`, so a side that reads only the six kinds of `sources` still reads it, and `effective` counts them either way (`policy-address.md`); a report carries at most 16 addresses, with what they come to worked out from every one.
To a home that does not list the `managed-policy-lists` change it says only its switches, in the shape that home reads (`policyForHome`, `src/core/policy/reportPolicy.ts`), so a list key there is applied by that computer alone; a home reads an older computer's report as no allow limit, nothing blocked and no unknown list items.
A task's effective policy is the strictest of its home's and its computer's, key by key by the same rules (`taskPolicy`, `src/core/policy/computerPolicies.ts`), so a home's policy reaches work it sends to other computers, and a computer's own policy holds for work sent to it.
MCP servers run only on the home, so `restrictLoopbackMcp` reads the home's own policy, followed as it changes (`startHomeIntegrations`).
`allowedMcpServers` and `deniedMcpTools` read the home's policy too for what starts, what Settings shows and the first mate's calls, and a task's policy for that task's calls, so a computer's own policy holds for work sent to it ("MCP servers", below).
A side built before that key sends no value for it, which reads as off (`restrict-loopback-mcp.md`).
A crew session's approval mode and runbooks are worked out once more where it runs ("A session's own computer", below), so a computer's own policy holds even before its home has read it.
Diagnostics and the reporting connection leave from the computer that keeps them, so each key reads that computer's own policy (`startHomeSharing`, `usageReportRoutes`); a side built before them sends no value, which reads as off (`policy-locked-switches.md`).

## A session's own computer

One function gives every crew session its approval mode and runbooks: what the home sent, held to the policy of the computer that runs the session, the strictest winning (`sessionPolicy`, `src/core/policy/sessionPolicy.ts`).
The home calls it with the task's policy as it opens a session (`crewSessions.ts`), and a computer that runs work calls it with its own policy at each open, and for the mode at each prompt (`sessionHost.ts`).

- The mode is the least strict one at least as strict as the home's that the computer's own policy allows, or `ask` when none is; the review rules are both sides' together, and Automatic review leaves when they are past their caps.
  A home that sends no approval, as an older home does, or as any home sends Full access, gets the computer's own policy that way, never Full access the policy does not allow.
- While its own policy keeps the crew outside Full access, a session whose model is not Claude's opens there only when its home lists the `action-gate` contract change, since that home decides each of its calls ([action gate](action-gate.md)); with an older home it is refused, at its open and at each prompt, since only Claude's client enforces a mode itself, and the home's next open routes it again (`approvalModelRefusal`).
  Each call that computer asks the home's gate about carries the approval it holds the call under, and the home decides and records it under the stricter of that and its own, so the computer's mode holds before the home has read its policy; the computer runs a call only by a step its own mode allows (`gateCall`).
- The home names each runbook it serves a session, by id and source, in the open's `runbooks` (`session-policy.md`).
  The runbooks' text is already in the instructions the home wrote, so a runbook the computer's own policy keeps off, by a lock or by `disablePersonalResources` on a person's own runbook, cannot be taken out there: the open is refused with words naming the runbooks (`SessionPolicyRefusal`), and it opens once the home serves it without them, which it does as soon as it has read that policy.
  A home without the change names no runbooks, and the computer refuses its crew sessions only while its own policy locks a runbook off.

## A yes on this computer

Where a computer's own policy sets `requireLocalApproval`, another device drives nothing there until the person at that computer says yes.
Only that computer's own policy asks: a home's policy does not ask its computers that run work, and the yes is never the task's strictest-of-both.
One owner keeps it on every computer, `LocalYes` (`src/core/policy/localYes.ts`), built by `createLocalYes` in the home's services and in `startHelper`, and only that computer's running process writes its file, `local-yes.json` in its data folder.

What waits for it:

- a home's order to a computer that runs work, read in `startHelper`'s `onInvoke` before it reaches its owner (`gateHomeOrder`, `src/core/policy/localYesOrders.ts`): opening a crew conversation and giving it words (`inf:session:open`, `prompt`, `steer`), every file order but letting a copy go, and each of the four update orders;
- a home's update over Remote Login (`update --from-home`, `docs/helper.md`, "Started by the home"), which asks through the running work's door with the version the home sent, on Ubuntu before the home saves the work there or installs the package, and refuses `local-yes-waiting` or `local-yes-refused` until its one update is allowed, or `local-yes-no-run` while no Infinitary runs there to ask; the home says the same words as for an order, or that Infinitary must be started there first (`remoteLoginWords.localYes`); the question is asked by the program the home brings - the copy it sends a Mac, the `--ask` a home of this version runs on Ubuntu - so a home from before this rule updates such a computer, or puts an older version on it, without asking;
- a paired window or phone controlling this computer's first mate, read where Can control your first mate is read (`waitsForLocalYes` and `mayNoLongerControl`, `src/core/connection/controlOff.ts`): one that connects without a yes raises the ask and is cut as control-off, as is one whose yes ended or ran out.

Every other order runs as it did.
The local door, the home's own window and its own command are the person's own and never ask.

A yes names the device that asked and lets it drive the computer for 8 hours (`LOCAL_YES_MS`), or until the person ends it early, by one device or every one, in Settings or with `work end`; it is kept across a restart, and its asks are not, since their orders went with that run.
The running process ends a yes at its end time on its own and tells its listeners and its file, so the window, `work status` and a connected phone stop counting it then (`LocalYes.endNext`).
An update asks every time, naming that computer's version and the home's, which the home's welcome now says (`appVersion`); its yes lets that one update run.
Not now refuses the asks it answers, and an order or connection from that device for the same kind is refused at once for 10 minutes (`LOCAL_NOT_NOW_MS`) without asking again, so a phone that dials again or a home that tries again does not raise the same question over and over.
At most 32 asks wait at once (`LOCAL_YES_ASKS_MAX`); an order past it is refused.

A refused order carries `refusal` in its `result` frame beside its words (`local-yes.md`): `waiting` while the person has not answered, `refused` after Not now, each naming the computer.
The home reads it as `LocalYesRefusal`:

- a task's start on that computer goes back in line with the refusal's words, so its row reads Waiting for a yes on that computer, and starts again on a later sweep (`starts.ts`);
- after Not now, Automatic placement leaves that computer out for that task while this run lasts (`AutomaticPlacement.refusedThere`), and its kept placement is let go, so the next start may choose another; a task named for that computer instead goes back to the backlog, on request, and its row reads Not now with This task waits in the backlog until you start it (`localYesHeldOn`), so nothing asks that person again until the captain's Start (`StartReturn` `retry` with `backlog`); a Start while that Not now still stands meets it unasked, so the task stays in line, reading Waiting for a yes, and starts again at each sweep until the Not now ends and the person is asked (`Starts.heldAfterNotNow`);
- a conversation that waits to open holds its lane with the words, as an open that was not accepted does, and opens on a later pass.
- a running task whose turn that computer refuses - its yes ran out or was ended, or its policy began asking mid-task - stays open: its words go back to its lane unspent, its lane holds them (`LaneHold` `local-yes`), its timeline says Waiting for a yes on that computer once per change, and the lane's next sweep gives them again (`crewTurns.ts`, `CrewFacts.waitForYes`); after Not now, the host moves the task to the backlog with that line instead, its words wait there whatever sweeps, wakes or steers it, since only a Start releases that hold (`CrewFacts.startedAfterYesWait`), and the captain's Start gives them again, which asks the person there again (`TaskStarts.setQueued`, `HostOps.startFromBacklog`); a Start while that Not now still stands meets it unasked, so the words stay out of the backlog and go again at each sweep until it ends and the person is asked, and a Not now said to that ask holds them in the backlog again.

Only the person at that computer answers:

- a sheet in Infinitary's window there, over everything, naming the device, what it asks and for how long, with Not now focused first and Allow a Tab away (`LocalYesSheet`); the home's own asks come over `inf:local-yes` and `inf:local-yes:get`, answered with `inf:local-yes:answer` and ended with `inf:local-yes:end`, which only this computer's own window asks (`reach: "home"`), a command never reaches (`PERSON_HERE_CHANNELS`) and the local door refuses to a program the crew started (`crewAtDoor`); a computer that runs work for another first mate shows that run's asks too, read from its file and answered through its door (`WorkLocalYes`, `src/main/localYesWork.ts`);
- a system notification with Allow and Not now, posted by the process that keeps the yes and answered there (`localYesNotices`): Electron's on macOS and Windows, `notify-send --action` on a Linux desktop;
- on a computer with no screen, `work allow [name]`, `work allow --update [name]` for an update, and `work end [name]`, which answer through the running work's loopback door (`LocalYesDoorServer`, `src/core/policy/localYesDoor.ts`), and `work status`, which names each ask waiting and each yes standing.

The door listens on a loopback port of its own and writes its port and a random key to `local-yes-door.json`, readable by this account alone, and like `infinitary-axi`'s (`docs/axi-commands.md`, "Never the crew's") it refuses a program the run started, directly or through programs it started, one in a crewmate shell's process group while its task is open, even once the run no longer counts it as its own (`ShellGroups`), and one whose caller it could not read.

## A refused change

Every writer of a part a key turns off refuses with `PolicyLocked` (`src/shared/managedPolicy.ts`), which carries the key and a reason naming the organization and the setting, in the person's language.
The sharing service refuses turning Diagnostics on, while turning it off is the person's own choice and is taken, and the reporting connection refuses a save; a window, the first mate's settings actions and any other caller reach these through the same channels, so they read the same refusal.
Removing a saved reporting connection is never refused, since it only stops sending and forgets.

## The skill and personal-resource keys

These three keys hold crew sessions, read at each session's open from the task's policy, so a key turned on or off applies at that task's next open.
A conversation already open keeps what it read until it opens again.

- `disablePersonalResources`: `crewSessions.ts` opens every crew session without personal resources, and a computer that runs work reads neither the home's kept copy nor its own home folder when its own policy sets the key (`sessionHost.ts`).
  `PersonalSync` sends a computer nothing while the key holds for it.
  Global instructions and skills in Settings > Intelligence is a locked row (see "In Settings"); turning it on, from Settings or the first mate's `personal-resources` action, is refused with `PolicyLocked`.
  The person's own runbooks stop serving: each one's row in Settings > Runbooks is a locked row that also says a built-in its copy replaced is used, and a built-in that a turned-on copy replaced serves in its place, unless a runbook the policy locks on replaces it too (`Runbooks`).
  Copying a built-in is refused.
- `disableClaudePluginSkills`: `personalPluginSource` serves no plugin, so `personalSet` sends no plugin files and no session reads a kept plugin.
  A computer too old to leave plugin skills out is asked for no personal resources at all (`askedSpec`).
- `disableRepositorySkills`: the crew session's spec carries `noRepositorySkills`, and `projectResources.ts` lists no skill from the working copy for Claude's staged project skills, Pi's loader, Antigravity's instructions and the name precedence beside personal skills.
  The working copy's instruction file still loads, the runbook skills the app serves still do, and the crewmate's prompt says that the policy keeps project skills out instead of naming them.
  The personal workspace's seeded skills are the app's, so a task there keeps them.
  A computer whose version cannot leave project skills out takes no turn: the task waits, open, for its update and carries on by itself once it lists `policy-skill-switches` (`docs/helper.md`, "Waiting for its update").
  Antigravity loads a working copy's own Antigravity skills itself, and a crewmate agent with `inheritCustomizations: false` still hands them to its model, so no Antigravity crewmate starts under this key; the refusal names the policy and says Claude models and the other providers' models still run (`docs/antigravity-client.md`).

A computer that says its policy from an earlier version names none of these keys, which read as `false` for it; its home's own policy still holds for work it sends there.

## The update channel

`updateChannel` locks the channel of the computer whose copy updates, read from that computer's own policy (`lockedChannel`, `src/core/update/channelLock.ts`); the person's saved choice stays saved for when no policy locks it.

- A direct Mac copy, a Windows PC and a Linux copy read only the locked channel's releases, and the Update channel row in Settings > General shows its value and sources in place of Stable and Alpha.
  Changing the channel, from Settings or the first mate's settings actions, is refused with `PolicyLocked`.
  A copy on an alpha locked to Stable is offered nothing older: it waits for the next stable newer than itself.
  A lock that changes lets go of what the last channel found, as a person's change would, unless an update is already being installed.
- A Homebrew copy follows its cask, and its row names that cask; under a lock to the other channel it is offered the commands that move it to the locked channel's cask once that cask's release is newer than the copy.
- A Linux copy from a package recipe shows the lock with the command that updates it from the locked channel.
- An app open on another computer reads that computer's own policy beside its window: locked to Stable, it does not follow a home on an alpha, and tells the home why (`policy`, `docs/view.md`, "Following the home's version").
  A home built before `policy-locked-values` hears `installation` with the policy's words as the problem.
- A computer that runs work refuses an update to an alpha while its policy keeps it on Stable (`policy-stable`, `fromHome.ts`), and the home's Update says why: the home checks the policy that computer said before it sends anything (`Computers.update`), and the computer checks its own again when the update arrives, for a home that did not.
  A computer on Ubuntu's package reads no reason and is told nothing by an older home.

A policy that cannot be read locks the channel at Stable everywhere this section names, as an unreadable source does.

## The runbooks key

`runbooks` locks runbooks by id on the home, where they serve from (`Runbooks`, `src/core/runbooks/runbooks.ts`).
A task's runbooks serve under the strictest of its home's locks and those its computer said (`crewServing`), so a runbook a computer that runs work locks off serves to no crewmate there, and one it locks on serves to its crewmates when the home has it; the computer refuses a session the home served a runbook its own policy keeps off ("A session's own computer").
A runbook locked on serves whatever its switch says; one locked off serves nowhere.
A locked runbook's switch is refused with `PolicyLocked` naming that runbook, from Settings, the first mate's `runbook` action and every other caller of `Runbooks.set`; installing a runbook from a plugin leaves a locked one's switch as it is.
A runbook locked on turns off a built-in it replaces that no lock names; that built-in's row names the runbook kept on in its place, with no switch, and `Runbooks.set` refuses it with the same words.
`disablePersonalResources` wins over a lock that keeps a person's own runbook on: the runbook serves nowhere, and its row says the organization turned the person's own runbooks off.
A built-in locked off can still be copied into the person's own runbooks, through the first mate's runbook copy action (`Runbooks.copy`), and the copy is the person's own runbook with the same guidance; only `disablePersonalResources` keeps such a copy from serving, so a policy that keeps a built-in off sets both keys.
The Set by your organization row lists such a personal runbook as kept off while `disablePersonalResources` holds, as its own row reads.

## MCP servers

`allowedMcpServers` and `deniedMcpTools` take the entry shapes of Claude Code's managed settings (`src/shared/mcpPolicy.ts`).
An entry names a server by `serverUrl`, a pattern whose scheme, host, port and path are each matched against the saved address's own, where `*` stands for any run of characters within that part, or by `serverCommand`, the program and its arguments, matched exactly against the saved program line with the `NAME=value` settings before it left out.
A `serverUrl` is matched apart so a host wildcard such as `https://*.googleapis.com/*` never reaches into the path, and one server's spellings match alike: scheme and host in any case, a host's trailing dot and its scheme's default port (`:443`, `:80`) left out, and a user part ignored, while the path keeps its case; a pattern with no path, such as `https://mcp.acme.com`, names every path on that server, a pattern with no port names only its scheme's default port, so `https://*` misses `https://host:8443` and `:*` names any port, and a pattern with no `://`, such as `*`, is matched against the whole address in that one spelling.
A `deniedMcpTools` entry's `tools` are patterns too, matched against a tool's whole name, so `delete_*` denies every tool whose name starts with `delete_`.
Every MCP connection is a server they match: one a person adds, the Notion, Linear and Atlassian picks, Slack (`https://mcp.slack.com/mcp`) and each of Google's five services by its MCP address, such as `https://gmailmcp.googleapis.com/mcp/v1`.
Only these keys apply: Claude Code's own managed `allowedMcpServers` and `deniedMcpServers` limit Claude Code's servers, not Infinitary's.

- A server runs only when every list matches it; with no list it runs, and an empty list, or an unreadable source, allows none.
- While any list holds, a program line that sets `PATH` or a variable that changes what the program loads (`NODE_OPTIONS`, `NODE_PATH`, `PYTHONPATH`, `PYTHONHOME`, `PYTHONSTARTUP`, `RUBYOPT`, `RUBYLIB`, `PERL5OPT`, `PERL5LIB`, `PERLLIB`, `JAVA_TOOL_OPTIONS`, `_JAVA_OPTIONS`, `JDK_JAVA_OPTIONS`, `CLASSPATH`, any `LD_`, `DYLD_`, `NPM_CONFIG_`, `PIP_` or `UV_` name, in any case) is refused, so a line that matches an entry runs that program's own code.
- Adding a server, or changing its command, is refused before anything connects, in words naming the policy and the entries it allows (`McpConnectError`); no key is kept.
- A saved server the lists do not allow keeps its keys and sign-in, never starts, and reads `blocked: true`: Settings → Integrations shows it as Blocked by your organization with Remove, and the crew's list says why (`HELD_ROSTER_WORDS`).
  Every start, call, look and sign-in again checks the lists as it happens, and a policy change stops each running server they no longer allow (`policyChanged`).
- A tool an entry denies stays among its server's actions, marked `blocked` in the action's view and `denied` in the crew's list and `show`, and a call to it is refused at the integrations service, when a kept ask is sent and again at the binding, so nothing reaches the server.
- Google's row reads `blocked: true` while the home's lists allow none of the services its sign-in reaches - all five, or Gmail and Calendar for a sign-in without Drive - and a new Google sign-in is refused before the browser opens; the sign-in already made is kept, and a list allowing any of them leaves the row as it is.
- Google's binding checks each request its actions make, the tool list it reads first included (`googleIntegration.ts`): an action that calls several tools stops at the first one refused, after the requests before it were sent, and Google's actions are not marked, since one action can call several tools.

## In Settings

Settings > General shows a Set by your organization section only on a computer some source manages, with one read-only row per key a source names: what a switch turns off or limits, what a list allows only or blocks, how many review rules each named list holds, or each header the records add and the sites it goes to, with any header two records give different values on one site, and the sources behind it.
While `disableBrowser` is on too, the Built-in browser engine row says the crew opens no browser at all, since that key wins, so it never offers an installed Chrome or Edge beside a Task browsers row that reads Off.
The A yes on this computer row says a yes is required, and while a yes stands, a Yeses given on this computer row lists each with when it ends, beside End every yes.
An unreadable source, a source with unknown keys, a source with unknown list items and a source with unknown choices each get a row naming the source.
Where the organization's managed Claude Code settings name a collector the app can send to, the section shows on that computer too, with a row naming its host as where usage and error reports go (`usage.reporting`'s `managed`; `docs/usage-report.md`, "Errors, the heartbeat and kept batches").
Each policy address gets a row naming the address, the serial of the last copy accepted and when it last answered, marked Applied or Unreadable, and while it is unreadable, why.
The rows have no switch; nothing a person does in the app changes them.
The Kinds of connections allowed row names the remote access kinds every source leaves open, or Off when none is, as Settings → Devices names them.
The Update channel row names the channel and what it means, and the Runbooks row names the runbooks kept on and off, and those not installed here by their ids.
The MCP servers allowed row names each entry, saying when several sources each limit them that a server must be on every one, and Nothing is allowed when any list is empty; the MCP tools blocked row names each entry's server and tools.
The window reads the policy over `inf:policy:get` and follows the `inf:policy` push.

A setting a key locks also changes where it lives: its row shows its value, such as Off, in place of its control, with a line under it naming the sources that set it, as a value a repository's own settings file sets does (`docs/project-files.md`, "In Settings and on the phone").
The pieces are `useManagedPolicy`, `PolicyLockedValue` and `PolicyLockedLine` (`src/renderer/src/settings/policyLock.tsx`), so every locked row reads alike.
Settings > General's Diagnostics and Update channel rows, Settings > Intelligence's Usage reporting and Global instructions and skills rows, and each personal or locked runbook's row in Settings > Runbooks use them, the Update channel row with the sources its update status carries (`PolicySourcesLine`); the reporting row keeps Remove beside its value while a connection is saved, the one button Tab reaches there, and offers no Add or Edit.
No phone page shows Diagnostics, Usage reporting or the update channel, and the phones' Settings shows no Global instructions and skills row; the phone's Runbooks page carries the personal runbook's policy words on that row's line, and keeps a locked runbook's switch with the organization's words under it while the home refuses its change (`phonePages.ts`).
Settings > General's Crew actions row offers the three modes in a select, with a mode the policy does not allow shown but not pickable, a line naming the mode the crew runs in when the pick is not allowed, and the sources behind the limit; setting a mode the policy does not allow is refused with `PolicyLocked`, from the window and the first mate's `crew-actions` action alike.

## Samples

The docs site serves an administrator's samples from `docs-site/public/policy/`, laid out as a policy folder, and its page "Manage Infinitary in your organization" (`manage-in-your-organization.md`) explains them:

- `infinitary.mobileconfig`, a Mac configuration profile whose settings payload has the type `com.getinfinitary.infinitary`, with the remote access list, the organization's hooks and the policy address keys each in a note an administrator deletes to use them;
- `Infinitary.admx` and `en-US/Infinitary.adml`, Group Policy templates for `Software\Policies\Infinitary`, each policy for the computer and for each account: `allowRemoteAccess` and `allowedApprovalModes` each as a list of numbered values in its own subkey, `autoReview` as a subkey of one `REG_MULTI_SZ` per list, and `hooks` as a text field Group Policy writes as one `REG_SZ` of JSON text, whose explanation gives the example hook as that text;
- `managed-policy.json`, `managed-policy.d/hooks.json` with the organization's hooks and `allowManagedHooksOnly`, `managed-policy.d/policy-address.json` with the policy address keys, and `managed-policy.d/remote-access.json` with a list of kinds of remote access;
- `claude-code/managed-settings.json` (a Mac or Linux) and `claude-code/windows/managed-settings.json`, Claude Code managed settings naming the organization's collector over OTLP/HTTP with protobuf, the tool-details switch on and a header command, the two differing only in that command, for the usage report, errors, heartbeat and audit stream (`docs/usage-report.md`, `docs/audit-stream.md`), which the reader never reads;
- `otel-collector.yaml`, an OpenTelemetry Collector configuration whose SIEM pipeline keeps only the audit stream's events, by the names they are sent under.

Each sets `disableBrowser`, `disableRemoteAccess`, `requireLocalApproval`, `disableDiagnostics` and `disableUsageConnection`, offers `allowRemoteAccess` (a note in the profile, a list policy in the templates and `managed-policy.d/remote-access.json`), allows the `auto` and `ask` approval modes, gives one example rule in each `autoReview` list, and names a placeholder address whose key's private half was thrown away, so a sample deployed unchanged never applies a copy.
Each also offers `hooks` with `allowManagedHooksOnly` set to `true` (a note in the profile, a text policy and a switch policy in the templates, and `managed-policy.d/hooks.json`): one `PreToolUse` hook on `Bash` that runs a placeholder program at an absolute path, under `/opt` on a Mac or Linux and `C:\Program Files` on Windows, so it is offered apart from the rest, since deployed before the administrator installs a program there, it would stop every shell command.
`src/core/policy/policySamples.test.ts` reads the folder through the reader and the templates as the registry values Group Policy writes for them, and `policySamples.plist.integration.test.ts` reads the profile on a Mac as macOS installs it; each holds that every key a sample sets is one this version knows.
`src/core/usageReport/reportingSamples.test.ts` reads both managed settings samples as the managed tier through `readManagedReporting` and holds that the collector sample's SIEM filter names exactly the audit events the app sends, so a new event kind fails it until the sample forwards it.
A key added to the samples is added to the page in every docs site language.

## In a journey

An unpackaged run with `INFINITARY_MANAGED_POLICY_DIR` set reads every source from that folder instead of the system's places: its `Managed Preferences/` folder stands in for the Mac profiles, and the folder itself holds `managed-policy.json` and `managed-policy.d/` (`src/core/standIns.ts`).
A packaged app never reads it.
Every journey's launch (`tests/e2e/launch.ts`), every Vitest run (`tests/helpers/vitestGlobalSetup.ts`) and every phone test run (`scripts/test-phone.ts`, `scripts/phone-test-home.ts`) set it to a folder no source is in unless the test names its own, so no test reads the computer it runs on.
