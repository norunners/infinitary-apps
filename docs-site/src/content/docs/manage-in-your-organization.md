---
title: Manage Infinitary in your organization
description: For administrators. Turn off the crew's browser, remote access, Diagnostics and a person's own usage reporting, limit the sites the crew's browser opens and the accounts it signs in to, ask for a yes before another device drives a computer, limit how much the crew does on its own and run your own hooks before each crew action, on the computers you manage, with a Mac profile, Windows Group Policy or a policy file, and send usage, errors and an audit log to your own collector.
---

This page is for the administrator of computers that run Infinitary.
A policy you set turns parts of Infinitary off on a computer you manage, and neither the person using it nor the projects it works in can turn them back on.
Infinitary needs no account and no server of ours for this: each computer reads the policy from places only an administrator can write.

## What you can turn off

Each setting is a switch: `true` turns its part off, and `false`, or leaving it out, turns nothing off.

| Key | What `true` turns off |
| --- | --- |
| `disableBrowser` | The crew's browser. No task opens a web page in a browser of its own, and a task has no **Browser** tab. A browser already open closes. |
| `disableRemoteAccess` | Every connection from or to another device. Phones, tablets and other computers cannot pair or connect, and built-in Tailscale, connections over SSH, copies of the first mate kept on another computer, and phone notifications stop. Only this computer's own window and command line reach its first mate. |
| `disableDiagnostics` | Diagnostics. Infinitary keeps and sends no Diagnostics from this computer or the phones paired with it, and forgets its install ID and the events waiting to be sent. |
| `disableUsageConnection` | The person's own usage reporting. No reporting connection can be added or edited in Settings, and one already saved sends nothing, while **Remove** is still offered. A company reporting setup in Claude Code's managed settings is not this connection and keeps reporting. |

Each computer reads its own policy.
When a task runs on another of the person's computers, it follows the strictest of the two computers' policies, so a policy on the computer where the first mate lives also holds for work it sends elsewhere.
Diagnostics and the usage reporting connection send only from the computer where the first mate lives, so `disableDiagnostics` and `disableUsageConnection` apply there.

A version of Infinitary that does not know a key lists it in Settings and turns nothing off for it.

## Allow only some kinds of remote connection

Instead of turning every remote connection off, `allowRemoteAccess` lists the kinds that stay allowed, and every kind it leaves out is closed in both directions.

| Kind | What it allows |
| --- | --- |
| `phones` | Phones and tablets: pairing them, their connection, built-in Tailscale for a phone away from the computer, and phone notifications. |
| `computer-windows` | Another computer's window controlling this first mate, and this computer's window controlling another's. |
| `work-computers` | Other computers that run work: pairing them by a link, a command or their address, finding computers nearby, built-in Tailscale, copies of the first mate kept there, taking over and moving the first mate. |
| `this-computer-users` | Another account on this computer that runs work. It connects over the computer's own loopback, so this kind alone opens nothing to the network. |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

An empty list allows no kind, the same as `disableRemoteAccess`.
When several places set the list, only the kinds every one lists stay allowed, and `disableRemoteAccess` wins over any list.
A place that cannot be read allows no kind.
A connection of a kind that leaves the list closes at once.

Each sample carries the list: in the Mac profile, delete `disableRemoteAccess` and the two lines of the comment around the list; on Windows, enable **Allow only some kinds of remote access** and put one kind on each line; with files, delete `disableRemoteAccess` from `managed-policy.json` and add `remote-access.json` to `managed-policy.d`.
On Windows, setting that policy to **Disabled**, or enabling it with no line, limits nothing, the same as **Not configured**; to allow no kind there, enable **Turn off remote access** (`disableRemoteAccess`).

## Ask the person before another device drives a computer

One more switch, `requireLocalApproval`, keeps remote access on but asks first.
On a computer whose own policy sets it to `true`, no other device drives Infinitary there until the person at that computer says yes:

- the first mate on another computer opening a crew conversation there, giving one words, copying a file from it, or updating Infinitary there;
- a window on another computer, or a phone or tablet, controlling the first mate that lives there.

The person answers in Infinitary's window on that computer, in a system notification with **Allow** and **Not now**, or, on a computer with no screen, with `work allow` and `work end` in a terminal.
A program the crew started cannot answer.
A yes names the device that asked and lasts 8 hours, unless the person ends it sooner in Settings or with `work end`.
An update asks every time, naming the version there and the version it would become.
In a terminal, `work allow --update` lets that one update run.
While a computer waits, the other device's task reads **Waiting for a yes on** that computer.
After **Not now**, a task Infinitary placed on its own goes to another computer, and a task you put on that computer waits in your backlog until you start it.

## Approval modes and automatic review

Each person picks **Crew actions** in Settings → **General**: how much their crew does without their yes.
`allowedApprovalModes` limits the modes they may pick, and `autoReview` gives the automatic reviewer your organization's rules.

| Mode | In Settings | A command, a web request, or an edit outside the crewmate's own copy of the project |
| --- | --- | --- |
| `full` | **Full access** | Runs. |
| `auto` | **Automatic review** | Runs when the reviewer allows it. |
| `ask` | **Ask first** | Runs only after the person's yes on a card that names that exact action, once. |

Reading files, and editing inside the crewmate's own copy of the project, run in every mode.
The mode holds for every model the crew uses, whichever provider runs it.

While no place sets `allowedApprovalModes`, every mode is allowed and **Full access** is the default.
Once a place sets it, a mode stays allowed only when every place that sets it lists that mode.
When none is left, or a place cannot be read, only `ask` is allowed.
A mode the policy does not allow is shown in Settings but cannot be picked, and a crew whose pick is not allowed runs under the nearest allowed mode that is stricter.

### The reviewer's rules

Under **Automatic review**, a reviewer checks each such action before it runs.
It reads the action, the task's goal, the person's own words, the crewmate's recent work and the rules, and it trusts the project's own remotes and the host where the project lives.
On its own, it stops customer or personal data, secrets or credentials going anywhere it does not trust, and a sign-in, password, code or multi-factor step the person did not ask for.
A stopped action runs only after the person's yes on a card.
A review that fails, or takes longer than 20 seconds, stops the action too.
The reviewer is the decision model the person picked in Settings; when none answers, every reviewed action waits for the person's yes.

`autoReview` adds your rules, written in plain words, in the four lists Claude Code's `autoMode` setting uses:

| List | Its rules |
| --- | --- |
| `environment` | Tell the reviewer about your organization, such as the repositories, domains and services it trusts. |
| `allow` | Name actions the reviewer lets run. |
| `soft_deny` | Name actions it stops unless an `allow` rule or the person's own words cover them; the person's yes can still let one run. |
| `hard_deny` | Name actions it always stops; no yes lets one run. |

The rules of every place are joined.
Each list holds at most 64 rules, and all the lists together at most 16,000 characters; past that, **Automatic review** is not allowed, because a rule is never cut.

## Run your organization's hooks

A hook is a command that checks each action a crewmate takes, before or after it runs, and can stop it.
`hooks` sets your organization's hooks, in the same shape as Claude Code's own `hooks` setting, so you can copy over the hooks your organization already gives Claude Code.
They run before each person's own hooks, at every action they cover, on every model the crew uses, whether or not the person turned **Hooks** on.
`allowManagedHooksOnly` set to `true` keeps only your organization's hooks: each person's own hooks and their projects' hooks stop running, and **Hooks** in Settings reads **Off** and cannot be changed until the key goes.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "/opt/example-org/bin/command-guard",
            "timeout": 30
          }
        ]
      }
    ]
  },
  "allowManagedHooksOnly": true
}
```

Each event holds groups of hooks, and each group's `matcher` names the actions it covers on every model, such as `Bash` for shell commands or `Edit|Write` for edits and new files.
Infinitary runs `command` hooks at `PreToolUse`, before an action, and at `PostToolUse`, after it; Settings lists a hook of any other event or type as not run.
A hook answers as it does in Claude Code: before an action, exit code 2 or `deny` stops it, and `ask` holds it for the person's yes; after an action, exit code 2 or `block` fails its result.
A hook that cannot start, or runs past its `timeout` in seconds (60 when left out), stops the action, or fails its result after it.

Install each program a hook runs at an absolute path, in a folder only administrators can write, since whoever can change the program decides what the hook does.
A hook Infinitary cannot run as written stops every action it covers, so a mistake never lets an action through: a program or script named without its absolute path, a file from the project's folder, a `matcher` that is not a regular expression, or a `timeout` that is not between 1 and 600 seconds.
Infinitary does not read Claude Code's `if` filter, so a hook with one runs at every action its `matcher` covers.

The hooks of every place are joined, each hook running once however many places name it.
A place that cannot be read adds no hook and turns `allowManagedHooksOnly` on.
When a task runs on another of the person's computers, that computer's own policy's hooks run there too.
On Claude, a hook that Claude Code's own managed settings also hold is left to Claude Code, which runs it once by its own rules, beside the person's hooks rather than before them.

Each sample carries both keys: in the Mac profile, delete the two lines of the comment around them; on Windows, enable **Run your organization's hooks**, with the hooks as JSON text on one line, and **Run only your organization's hooks**; with files, add `hooks.json` to `managed-policy.d`.
Replace the sample's command with the path of the program you installed, since until a program is there the sample hook stops every shell command.

## Allow only some MCP servers

`allowedMcpServers` lists the MCP servers that may run, and `deniedMcpTools` lists tools the crew may not call on them, in the entry shapes of Claude Code's managed settings.
An entry names a server by `serverUrl`, an address in which `*` stands for any run of characters, or by `serverCommand`, the program and its arguments exactly as they run.
A `serverUrl` matches its scheme, host, port and path apart, so a `*` in the host never reaches into the path, and a host's case or a written default port such as `:443` changes nothing.
A pattern with no path covers every path on its server, and one with no port covers only the scheme's default port, so write `:*` for any port; a pattern with no `://`, such as `*`, is matched against the whole address, so its `*` reaches into the path.

```json
{
  "allowedMcpServers": [
    { "serverUrl": "https://mcp.notion.com/*" },
    { "serverUrl": "https://*.googleapis.com/*" },
    { "serverCommand": ["npx", "-y", "@modelcontextprotocol/server-memory"] }
  ],
  "deniedMcpTools": [
    { "serverUrl": "https://mcp.example.com/*", "tools": ["delete_page"] }
  ]
}
```

When several places set `allowedMcpServers`, a server runs only when every list names it; an empty list allows none, and so does a place that cannot be read.
A tool any place denies is denied.
A tool name may hold `*` too, so `delete_*` denies every tool whose name starts with `delete_`.
Notion, Linear, Atlassian, Slack and Google's services connect through MCP servers too, matched by addresses such as `https://mcp.slack.com/mcp` and `https://gmailmcp.googleapis.com/mcp/v1`.
While `allowedMcpServers` is set, a command that sets `PATH` or a variable that loads other code, such as `NODE_OPTIONS`, `LD_PRELOAD` or `DYLD_INSERT_LIBRARIES`, is refused, so a listed command runs only its own program.
A server the list leaves out cannot be added, and one added earlier stops and shows **Blocked by your organization**, keeping its keys and sign-in, until the person removes it or you allow it.
Google's row shows **Blocked by your organization** when the list allows none of Google's services, and its sign-in is kept; while the list allows some of them, the crew's actions on the others are refused.
On Windows, write each entry as its JSON text on a line of its own, such as `{"serverUrl":"https://mcp.notion.com/*"}`.
Infinitary reads only these keys: `allowedMcpServers` and `deniedMcpServers` in Claude Code's managed settings limit Claude Code, not Infinitary.

## Limit what the crew's browser opens

Five more keys limit the crew's browser on the computer it runs on, without turning it off.
A task on another of the person's computers follows the strictest of that computer's policy and the policy where the first mate lives for these keys too, as for every other key.

| Key | What it does |
| --- | --- |
| `browserBlockedUrls` | A list of addresses no page or frame of the crew's browser opens. |
| `browserAllowedUrls` | A list of the only addresses a page or frame opens. An address both lists name stays blocked. |
| `browserRequestHeaders` | Headers the browser adds to every request to the addresses each rule names. |
| `disableBrowserDownloads` | `true` keeps the browser from saving any file a website offers. |
| `disableBrowserHttpOverride` | `true` removes **Open over http**, so the browser never opens a public website over plain http. |

Write each address as Chrome's `URLBlocklist` policy does, so a list you keep for Chrome can be pasted as it is:

- `example.com` covers that site and every name under it, over any scheme and path;
- `.example.com`, with a leading dot, covers only `example.com` itself;
- `https://*` covers every https address, and `*` every address;
- `example.com:8443` covers that port only, and `example.com/admin` that path and every path under it.

`*.example.com` matches nothing, as in Chrome; write `example.com` instead.
An address with a query, or a `file:` address, is listed in Settings as one this version does not read, and matches nothing.

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

The lists judge the pages and frames the browser opens, as Chrome's list does: a picture or script a page loads from a blocked address still loads.
When several places set a blocked list, every address any of them lists is blocked.
When several places set an allowed list, only the addresses every one of them lists stay allowed, so write the same entries in each.
An allowed list also keeps the browser from this computer's own pages, such as a development server or a preview a task serves; list `localhost` and `127.0.0.1` to keep them.
Chrome is often set with a `URLBlocklist` of `*` and `URLAllowlist` exceptions; here an address a blocked list names stays blocked, so put those exceptions in `browserAllowedUrls` alone and leave `*` out of `browserBlockedUrls`.
A place that cannot be read turns the crew's browser off.

### Keep sign-ins to your organization's accounts

Several sign-in services keep a browser to your organization's own accounts when every request to them carries a header naming those accounts.
Each rule in `browserRequestHeaders` is an object with the addresses it goes to (`urls`, written as above), the header's `name` and its `value`:

```json
{
  "browserRequestHeaders": [
    {
      "urls": ["google.com"],
      "name": "X-GoogApps-Allowed-Domains",
      "value": "example.com,example.org"
    }
  ]
}
```

| Service | Header and value | Addresses | Vendor page |
| --- | --- | --- | --- |
| Microsoft Entra tenant restrictions v2 | `sec-Restrict-Tenant-Access-Policy`: `<tenant ID>:<policy ID>` | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net`, `.login.live.com` and the other sign-in hosts Microsoft lists | [Set up tenant restrictions v2](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Microsoft Entra tenant restrictions v1 | `Restrict-Access-To-Tenants`: your tenant domains or IDs, separated by commas; and `Restrict-Access-Context`: your directory ID | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net` | [Restrict access to a tenant](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`: your domains, separated by commas | `google.com` | [Block access to consumer accounts](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`: your workspace or organization ID; and `X-Slack-Allowed-Workspaces`: the allowed workspace or organization IDs, separated by commas | `slack.com` | [Approve Slack workspaces for your network](https://slack.com/help/articles/360024821873) |
| Dropbox | The header and value Dropbox gives your team for network control | The addresses Dropbox names | [Network control](https://help.dropbox.com/security/network-control) |

Dropbox's network control is part of its business plans, and Dropbox gives the header to each team rather than naming it on its page, so ask Dropbox for both before you write the rule.
A service that needs two headers takes two rules with the same addresses.

Rules from every place add up.
When two rules give one header different values for the same address, the browser opens nothing at that address, since sending either value would loosen the other, and Settings names the header and its addresses.
The browser itself sets some headers, such as `Host` and `Cookie`, and a rule that names one makes its place unreadable.

On a Mac, write each rule as a `<dict>` in an `<array>`; in a file, as the objects above; on Windows, as the JSON text of one rule in each numbered value of a `browserRequestHeaders` subkey, as Chrome's list policies are written, or as one `REG_SZ` holding the whole JSON array.
The blocked and allowed lists are written as any other list: an `<array>` of `<string>` items on a Mac, and a `REG_MULTI_SZ` or a subkey of numbered values on Windows.

## Download the samples

Each sample sets all five switches to `true`, allows only **Automatic review** and **Ask first**, and gives one example rule in each review list.
Delete a key, or set a switch to `false`, to leave that part on, and replace the example rules with your own.
Each also carries an example of your organization's hooks, set apart from the rest until you install the program it runs ([Run your organization's hooks](#run-your-organizations-hooks)).

- [Mac configuration profile](/policy/infinitary.mobileconfig) (`infinitary.mobileconfig`)
- [Windows administrative template](/policy/Infinitary.admx) (`Infinitary.admx`) and [its English language file](/policy/en-US/Infinitary.adml) (`en-US/Infinitary.adml`)
- [Policy file](/policy/managed-policy.json) (`managed-policy.json`), and for its `managed-policy.d` folder a [hooks file](/policy/managed-policy.d/hooks.json), a [policy address file](/policy/managed-policy.d/policy-address.json) and a [remote access list file](/policy/managed-policy.d/remote-access.json) that allows phones and work on other computers

## Where the policy lives

Infinitary reads every place below that holds a policy, on every start and again within 30 seconds of a change, with no restart.
Nothing in the person's home folder or in Infinitary's own data is ever read as a policy.

| Computer | Place | Who writes it |
| --- | --- | --- |
| Mac | A configuration profile with a settings payload for `com.getinfinitary.infinitary`, which macOS keeps in `/Library/Managed Preferences` | Your device management service, or an administrator who installs the profile |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` and `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | Group Policy, or any management tool that imports administrative templates or sets registry values |
| Mac | `managed-policy.json` in `/Library/Application Support/Infinitary` | An administrator |
| Windows | `managed-policy.json` in `C:\ProgramData\Infinitary` | An administrator |
| Linux | `managed-policy.json` in `/etc/infinitary` | An administrator |

Beside `managed-policy.json`, every `.json` file in a `managed-policy.d` folder is read too, so you can add a policy in pieces.

### On a Mac

Upload `infinitary.mobileconfig` to your device management service as a custom profile, and assign it to the Macs you manage.
The profile's settings payload has the type `com.getinfinitary.infinitary`, and its keys are the ones above: each switch `<true/>` or `<false/>`, `allowedApprovalModes` an `<array>` of `<string>` modes, `autoReview` a `<dict>` whose keys are the list names, each an `<array>` of `<string>` rules, and `hooks` a `<dict>` whose keys are the events, each an `<array>` of `<dict>` groups.
To try it on one Mac, open the file, then approve it in System Settings → **General** → **Device Management** with an administrator's password.
A profile installed for one account applies to that account only.

### On Windows

Copy `Infinitary.admx` into `C:\Windows\PolicyDefinitions` and `Infinitary.adml` into `C:\Windows\PolicyDefinitions\en-US`, or into your domain's central store.
The policies then appear under **Administrative Templates** → **Infinitary**, under both Computer Configuration and User Configuration.
**Enabled** writes the value `1`, which turns its part off, and **Disabled** writes `0`, which turns nothing off.
**Limit the crew's approval modes** takes the allowed modes one a line, **Automatic review rules** takes each list's rules one a line, and **Run your organization's hooks** takes the hooks as JSON text on one line, as its explanation shows.
Without the templates, set each switch yourself as a `REG_DWORD` of `1` under either policy key, `allowedApprovalModes` as a `REG_MULTI_SZ` of modes, `autoReview` as a subkey holding one `REG_MULTI_SZ` of rules for each list, named for the list, and `hooks` as a `REG_SZ` holding the hooks' JSON text.

### On Linux, or as a file on any computer

Put `managed-policy.json` in the folder for the computer's system, such as on Linux:

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

The file is a JSON object of the keys above: each switch `true` or `false`, `allowedApprovalModes` an array of modes, `autoReview` an object of the four lists, each an array of rules, and `hooks` an object of events, as Claude Code's settings write it.
Keep the folder and its files writable by administrators only, because anyone who can delete a policy file can lift it.
On Windows, create `C:\ProgramData\Infinitary` yourself and give standard users read access only, since any account may otherwise create that folder and own what is in it.

## The strictest value wins

When more than one place sets a key, the strictest value wins: a part is off when any place turns it off.
A place that sets a key to `false` never turns back on what another place turned off, so the only way to lift a setting is to delete it from every place that sets it.
For `allowedApprovalModes`, a mode stays allowed only when every place that sets the key lists it, `autoReview` joins the rules of every place, and `hooks` joins the hooks of every place.

A place that holds a policy but cannot be read whole, such as a file that is not valid JSON or a value of the wrong type, counts as turning every part off and allows only **Ask first**.
Settings names it, so you can see which place to fix.

## Serve the policy from your own address

Instead of sending a new profile or file each time, you can serve the policy from an HTTPS address of your own, signed with a key only you hold.
A place on the computer names the address with three keys:

| Key | Holds |
| --- | --- |
| `policyAddress` | The address, `https` only, with no user name or password in it. |
| `policyKeys` | One to four Ed25519 public keys, in base64, that may sign the policy. |
| `policyRefreshMinutes` | How often the address is read again, from 15 to 1440 minutes; 60 when left out. |

Each sample carries them: in the Mac profile, delete the two lines of the comment around them; on Windows, enable **Read the policy from an address**; with files, add `policy-address.json` to `managed-policy.d`.
On Windows, setting it to **Disabled** or **Not configured** reads no address, and every other policy you set still applies.
Replace the sample's address and key with your own, since no one holds the sample key's private half and its policy never applies.

### What the address answers

The address answers a JSON object of two base64 values: `policy`, the policy's exact bytes, and `signature`, the Ed25519 signature of those bytes.
The policy is a JSON object holding `serial`, a whole number that never goes down, an optional `expires` time, and any key above:

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

To make a key and sign a policy with OpenSSL 3:

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

Serve `answer.json` at the address, and keep the signing key off the computers you manage.
Pin a second key to move to a new one without a gap.

### How each computer reads it

Each computer reads the address when Infinitary starts, then every `policyRefreshMinutes`, with nothing in the request that names the computer or the person.
It connects directly, without a proxy, and does not follow a redirect.
It applies a copy only when a pinned key verifies its signature, its serial is not lower than the last one applied and it has not expired, and it keeps the last good copy, which still applies while the address cannot be reached, until its `expires`.
Before the first good copy, and when an answer is badly signed, older or expired, the address counts as unreadable, which turns every part off.

To roll out in stages, give each group of computers a profile or file that names its own address.

## What people see on a managed computer

Settings → **General** shows **Set by your organization**, only on a computer you manage, with one row for each key you set and the place it comes from.
Nothing there can be changed in the app.
A place that cannot be read, and keys or values this version does not know, each get a row of their own.

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="Settings, General, with Set by your organization between Reset Infinitary and Sharing: Task browsers and Connections from other devices both read Off, from the configuration profile." width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="Settings, General, with Set by your organization between Reset Infinitary and Sharing: Task browsers and Connections from other devices both read Off, from the configuration profile." width="984" height="492" />

- With the crew's browser off, a task has no **Browser** tab, and a crewmate that asks for a browser is told your organization turned it off.
  Website sign-ins kept from before stay listed in Settings, with **Remove** still offered.
- With remote access off, Settings → **Devices** says your organization turned it off, and offers no way to pair.
  Paired devices stay listed, and connect again once the policy lifts, without pairing again.
  The person's iPhone or iPad shows this computer as out of reach.
- With only some kinds of remote connection allowed, Settings → **Devices** names the kinds your organization allows and offers to add only those.
  A paired computer's **Can control your first mate** or **Can take work** switch reads off when its kind is left out, with your organization as the reason.
- With Diagnostics off, its row in Settings → **General** reads **Off**, with the place that sets it, in place of the switch.
- With usage reporting off, its row in Settings → **Intelligence** reads **Off** in the same way, and offers only **Remove** for a connection already saved.
- With a yes required, its row names the rule, and each yes standing is listed with **End every yes** beside it.
- With approval modes limited, **Crew actions** in Settings → **General** offers every mode but lets the person pick only an allowed one, and says which mode the crew runs under when their pick is not allowed.
  **Set by your organization** lists the allowed modes and how many rules each review list holds.
- With hooks set, **Hooks** in Settings → **General** lists your organization's hooks under **Set by your organization**, read-only, each with its command, time limit, the place it comes from and whether it runs.
  With only your organization's hooks allowed, **Hooks** reads **Off** with the place that sets it, and the person's own hooks cannot be turned on or changed.

See [Settings](/settings/#general) for the rest of General, and [What leaves your computer](/what-leaves-your-computer/) for what each part sends.

## What the switches leave out

- A crewmate's shell can still run a command that opens the person's default browser, such as `open` on a Mac or `xdg-open` on Linux.
- Claude's own web fetch and web search tools, and any network command a crewmate's shell runs, keep working with the crew's browser off.
- Links and sign-ins the person opens keep opening in their default browser.
- The iPhone and iPad app reads no policy of its own: it shows a computer whose remote access is off as out of reach, without naming the policy.
- With remote access off, the computer still reaches the AI providers you use and the hosts where projects live, and still checks for updates.

## Send usage, errors and an audit log to your collector

Infinitary sends your organization's OpenTelemetry collector what you need to run it on many computers: every AI provider's usage, errors, a heartbeat, and an audit log of what the crew did outside the person's projects.
It has no setting of its own for this: it reads the reporting setup in Claude Code's managed settings, the file an administrator already uses to collect Claude Code's own reports.
It reads that file itself, so a computer where no one uses or signs in to Claude Code reports too.
Nothing in the person's own settings overrides it, and they cannot remove it in the app.

Each computer reads its own managed settings and sends its own errors, heartbeat and audit events.
The computer where the first mate lives sends the usage of every task, including tasks it runs on the person's other computers.
Settings → **General** names your collector's host under **Set by your organization**.

### The managed settings file

Put the file where Claude Code reads its managed settings on each system:

| Computer | Place |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

Infinitary reads the same settings when your device management service delivers them another way that Claude Code reads, such as a Mac profile for `com.anthropic.claudecode` or the Windows registry.
Download a sample to start from:

- [Managed settings for a Mac or Linux](/policy/claude-code/managed-settings.json) (`claude-code/managed-settings.json`)
- [Managed settings for Windows](/policy/claude-code/windows/managed-settings.json) (`claude-code/windows/managed-settings.json`)

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.example.com:4318",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_RESOURCE_ATTRIBUTES": "department=engineering"
  },
  "otelHeadersHelper": "/usr/local/bin/otel-headers"
}
```

| Key | What it does |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` turns reporting on. |
| `OTEL_METRICS_EXPORTER` | `otlp` sends usage counts and the heartbeat. |
| `OTEL_LOGS_EXPORTER` | `otlp` sends each AI call's record, errors and the audit log. Without it, no errors or audit events are sent. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, `http/json` or `grpc`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Your collector's address. Each signal's own key, such as `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, works too. |
| `OTEL_LOG_TOOL_DETAILS` | `1` adds whole addresses, commands and integration inputs to the audit log, and error messages to errors. Leave it out to send sites and names only. |
| `OTEL_RESOURCE_ATTRIBUTES` | Labels of your own, such as a team, on every record. |
| `otelHeadersHelper` | A command that prints the headers your collector asks for, such as a token. |

Claude Code's own client reads the same file and sends its own reports, so every provider's work arrives under the same names.
A managed settings file that uses `policyHelper` sends nothing from Infinitary, since what that helper decides is never known to it.

### Keep the collector's token out of the file

The managed settings file must be readable by every account that uses the computer, so a token written in it, such as in `OTEL_EXPORTER_OTLP_HEADERS`, can be read by every local account.
Use `otelHeadersHelper` instead: a command that prints a JSON object of headers, such as `{"Authorization": "Bearer …"}`.
Infinitary runs it as Claude Code does, when it first sends and again every 29 minutes, so it can hand out a short-lived token.
Have the command get its token from a place only the right accounts can read, such as your device management service or the computer's own certificate, rather than from a file every account can read.
Claude Code uses the command's headers only over `http/protobuf` and `http/json`, so keep the samples' protocol if you use one.

### What arrives

Every record carries `infinitary.computer` (`home` for the computer where the first mate lives, `work` for one that runs its tasks), the computer's name as `host.name`, the account Infinitary runs under as `user.name`, and the person's Claude Code sign-in email as `user.email` where there is one.

- **Usage**: the metrics `claude_code.cost.usage` and `claude_code.token.usage` and a `claude_code.api_request` log record for each AI call, each with its `provider`, as Claude Code names its own.
- **Errors**: an `infinitary.error` log record for each failed step of the first mate or a crewmate, each task that ends failed, and each crash of Infinitary's own processes, with `error.source`, `error.kind`, the role, the provider and the model.
  With `OTEL_LOG_TOOL_DETAILS` on, it adds the error's `message`, with keys hidden and cut at 1,000 characters.
- **Heartbeat**: the metric `infinitary.heartbeat` every 5 minutes, and `infinitary.report.waiting` ("Notice a computer that stops reporting" below).
- **Audit events**: log records named below.

### The audit events

Each audit event is a log record whose body is its name, as Claude Code's own events are, with `event.name` and `event.timestamp`.
Each also carries:

| Field | Holds |
| --- | --- |
| `infinitary.audit.id` | One id per event, the same on every collector it reaches, so a repeat can be dropped. |
| `infinitary.task.id`, `infinitary.task.key` | The task it belongs to. |
| `infinitary.role` | `firstmate` or `crewmate`. |
| `infinitary.harness` | `pi`, `claude` or `antigravity`. |

The events and their own fields, and what `OTEL_LOG_TOOL_DETAILS` adds to each:

- `infinitary.browser.page`: each page the crew's browser opened or was refused.
  It carries the site as `url.domain`, `browser.outcome` (`opened` or `refused`) and, for a refusal, why as `browser.refusal`.
  The switch adds the whole address as `url.full`.
- `infinitary.browser.download`: each download, once at its start and once at its end (`download.phase`).
  It carries `url.domain`, `file.size`, `download.outcome` (`completed`, `cancelled`, `interrupted` or `not-saved`) and, at the end of one that completed, the file's SHA-256 as `file.hash.sha256`.
  The switch adds `url.full` and the file's name as `file.name`.
- `infinitary.integration.call`: each integration call.
  It carries `integration.kind`, `integration.connection`, `integration.action`, `integration.effect` (`reads`, `changes` or `sends`), `integration.caller`, the yes that let it run as `integration.approval`, and `integration.outcome` (`ran`, `refused`, `unknown` or `asked`).
  The switch adds the call's input as `integration.input`, cut at 2,000 characters.
- `claude_code.tool_result` with `tool_name` `Bash`: each shell command the first mate or a crewmate asked for, as Claude Code sends its own.
  It carries `tool_use_id`, `success`, `duration_ms`, `tool_parameters` with the program's name as `bash_command`, and the exit code as `infinitary.shell.exit_code` where it is known.
  The switch adds the whole command and its description to `tool_parameters` as `full_command` and `description`, the same as `tool_input`, and the folder relative to the project as `infinitary.shell.folder`; the command is cut at 2,000 characters.
- `infinitary.shell.job_end`: a command that kept running in the background, when it exits.
  It carries `tool_use_id`, `infinitary.shell.job_id`, `infinitary.shell.exit_code`, `success` and `duration_ms`.

Keys, tokens and passwords Infinitary recognizes are hidden before anything is cut, and an address's user name and password are dropped.
A session on Claude sends no `claude_code.tool_result` of Infinitary's: Claude Code's own client sends one for each of its commands, by the same `OTEL_LOG_TOOL_DETAILS`.

### Forward audit events to your SIEM

Your collector can send the audit events to your SIEM by their names and everything else to your observability backend.
This [OpenTelemetry Collector example](/policy/otel-collector.yaml) (`otel-collector.yaml`), for the collector's contrib distribution, does that:

```yaml
processors:
  filter/audit-events:
    error_mode: ignore
    logs:
      log_record:
        - >-
          not (body == "infinitary.browser.page"
          or body == "infinitary.browser.download"
          or body == "infinitary.integration.call"
          or body == "claude_code.tool_result"
          or body == "infinitary.shell.job_end")

service:
  pipelines:
    logs/siem:
      receivers: [otlp]
      processors: [filter/audit-events, batch]
      exporters: [otlphttp/siem]
```

The filter keeps only the audit events in the SIEM's pipeline, while the other pipelines still get every record.
`claude_code.tool_result` also carries the other tools Claude Code's own client reports; to keep only shell commands, write that line as `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`.
Replace the example's addresses with your own, and set `SIEM_TOKEN` where the collector runs.

### Notice a computer that stops reporting

Each computer sends `infinitary.heartbeat` when Infinitary starts and every 5 minutes after, with `host.name`, `user.name`, the version as `infinitary.version`, a digest of the policy it reads as `infinitary.policy.digest` and the parts the policy turns off as `infinitary.policy.on`.
Alert on a computer whose heartbeat stops for longer than you expect a computer to be asleep or off, and on a digest that differs from the rest of its group, which shows a policy someone changed or removed.

When your collector cannot be reached, Infinitary keeps what it would send on the computer for up to 7 days or 100 MB, sends it once the collector answers, and then sends an `infinitary.error` with `error.kind` `report_dropped` counting anything it had to drop.
`infinitary.report.waiting` counts the batches waiting, so a gap followed by a burst means an outage, not a computer that went quiet.
After a minute of failed sends, Settings → **Usage** tells the person that reports are not reaching your collector.

### What the audit log leaves out

- A command's own child processes, such as what a script starts: the log records each command the first mate or a crewmate asked for.
- Anything the person does while they hold the crew's browser, such as signing in to a site.
- Prompts, replies and task titles. Claude Code's own client follows `OTEL_LOG_USER_PROMPTS` as usual.
- A computer whose managed settings use `policyHelper`, and one whose managed settings send no logs.
- A frame inside a page, and a move to `about:blank`.
- An integration call refused before it was checked, such as one for a connection that does not exist.
- The exit of a background command stopped when its task ends.
- Uses of Secrets and merges: Secrets keeps its own history of uses.

## Infinitary is its own harness

Infinitary is the harness its first mate and crew run in.
It runs models through other programs - Pi inside Infinitary, and the Claude Code and Antigravity programs the person installed - but it does not hand the crew to each program's own policy.
You set the crew's rules in one place, the policy on this page, and the same rules hold whichever model or provider a task runs on.

### Carry over a Claude Code or Codex policy

Each control below stands for the Claude Code or Codex setting beside it, so an existing policy can be written again here.

- **Where you set the rules**
  - Infinitary: this page's policy, as a Mac configuration profile, Windows Group Policy, a policy file or a policy address.
  - Claude Code: managed settings, as `managed-settings.json`, a device management profile, the Windows registry or server-managed settings.
  - Codex: `requirements.toml` and managed configuration.
- **How places combine**
  - Infinitary: the strictest value of every place wins, and a place that cannot be read counts as the strictest.
  - Claude Code: the managed tier ranks above every other settings tier.
  - Codex: requirements limit what configuration may choose.
- **Which approval modes are allowed**
  - Infinitary: `allowedApprovalModes`.
  - Claude Code: `permissions.disableBypassPermissionsMode` and `permissions.disableAutoMode`.
  - Codex: `allowed_approval_policies` and `allowed_approvals_reviewers`.
- **When the crew asks a person**
  - Infinitary: **Crew actions**, one of **Full access**, **Automatic review** and **Ask first**, a card for anything sensitive or costly, and a person's click for every merge.
  - Claude Code: permission modes (`defaultMode`) and `ask` rules.
  - Codex: `approval_policy`.
- **The automatic reviewer's rules**
  - Infinitary: `autoReview`.
  - Claude Code: `autoMode`, with the same four lists.
  - Codex: Auto-review's `guardian_policy_config`.
- **Each action a crewmate takes**
  - Infinitary: one check before every action on every model, where reads and edits inside the crewmate's own copy run and the approval mode decides the rest.
  - Claude Code: `PreToolUse` hooks and permission rules (`permissions.allow`, `ask` and `deny`).
  - Codex: the approval policy and the sandbox.
- **Hooks that check each action**
  - Infinitary: `hooks`, in Claude Code's shape, and `allowManagedHooksOnly`, on every model.
  - Claude Code: `hooks` and `allowManagedHooksOnly` in managed settings.
  - Codex: no equivalent.
- **What the crew may touch**
  - Infinitary: each crewmate works in its own copy of the project, and Infinitary has no sandbox of its own.
  - Claude Code: `sandbox` and permission rules.
  - Codex: `allowed_permission_profiles` or `allowed_sandbox_modes`.
- **Which outside tools are reached**
  - Infinitary: integrations, each action allowed always, for one task, once, or asked each time.
  - Claude Code: `allowedMcpServers` and `deniedMcpServers`.
  - Codex: `mcp_servers`.
- **The crew's browser and connections from other devices**
  - Infinitary: `disableBrowser` and `disableRemoteAccess`.
  - Claude Code and Codex: no equivalent.
- **Which model runs**
  - Infinitary: the accounts the person connects, and the models Infinitary picks among them.
  - Claude Code: `model` and `availableModels`.
  - Codex: `model`.
- **Usage records for your company**
  - Infinitary: a Claude Code reporting setup in managed settings keeps reporting, and `disableUsageConnection` turns off the person's own.
  - Claude Code: `env` reporting keys and `otelHeadersHelper`.
  - Codex: `otel`.

Codex's requirements are not read: a Codex model runs inside Infinitary, through Pi, where this page's policy is the only one.
Write an existing Codex policy again here; until you do, a Codex model follows only this page's policy.

### What Claude Code and Antigravity still enforce

Two of the programs Infinitary runs models through are whole programs with a company policy of their own, which they enforce inside every session whatever Infinitary asks.
A model on either answers to two policies, this page's and its program's; a model through Pi answers to this page's alone.

- **Claude Code** reads its managed settings in every session: its `deny` and `ask` rules, its hooks, its sandbox, its MCP server lists, its auto mode's `autoMode` rules and the permission modes it accepts.
  Infinitary asks it only for a mode those settings allow: permission bypass when allowed, otherwise auto mode, otherwise ask-first mode, where every action but a read or an edit inside the crewmate's own copy waits for the person's yes on a card.
  Server-managed settings can reach Claude Code only after it starts: when they turn permission bypass off, a crewmate's Claude Code moves to the mode they allow and the crewmate keeps working.
  An action Claude Code holds for a person runs only after the person's yes on a card.
  When your Claude Code policy forces auto mode, Claude's own reviewer decides each action, with your `autoReview` rules passed to it as its `autoMode` setting, and Infinitary's reviewer is not asked as well, so two reviews never stack.
  Settings → **General** names a Claude Code policy that turns permission bypass off, and says which mode Claude crewmates work in.
- **Antigravity** runs its own agent loop under the person's Google account and Google's terms.
  It asks Infinitary before every action, and Infinitary answers each through the same check as every other model, with its own reviewer under **Automatic review**.
  An action Antigravity refuses on its own stays refused.

Infinitary never loosens either program's policy: it passes no setting that weakens it, and never runs a refused action another way.
