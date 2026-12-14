# Administrator policy

An organization's administrator can turn parts of Infinitary off on a computer they manage, with a policy that the person using it and the repositories it works in cannot loosen.
Each computer reads its own policy, and the home reads every computer's through the computer port (`docs/helper.md`, "A new feature").
The shape and the merge are `src/shared/managedPolicy.ts`; the reader is `src/core/policy/`.

## Keys

| Key | Type | What `true` turns off |
| --- | --- | --- |
| `disableBrowser` | boolean | The crew's browser (`docs/task-browser.md`). |
| `disableRemoteAccess` | boolean | Connections from other devices, and built-in Tailscale (`docs/connection.md`, `docs/devices.md`). |

A key a source leaves out, or sets to `false`, turns nothing off.
Every other key a source names is listed in Settings and does nothing, so a policy written for a later version of the app is never half-applied by an earlier one.
A Mac profile's own `Payload…` keys belong to the profile and are not listed.

This page covers reading, reporting and showing the policy; a part that a key turns off says on its own page how it reads the effective policy below.

## Sources

Each source is a place an administrator controls.
Nothing under the person's home folder or the app's data is ever a source, and no place is found through the person's own environment alone, since they can change it without an administrator.
A source that is added can only turn more off, because the strictest value wins, so the one way to loosen the policy is to delete a source; the administrator keeps each policy folder read-only for standard users so no one else can.

| Computer | Source | Kind in the report |
| --- | --- | --- |
| Mac | A configuration profile for the preference domain `com.getinfinitary.infinitary`, read from `/Library/Managed Preferences/com.getinfinitary.infinitary.plist` | `mac-profile` |
| Mac | The same profile installed for this account, read from `/Library/Managed Preferences/<account>/com.getinfinitary.infinitary.plist` | `mac-profile-user` |
| Windows | Values under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary`, as `REG_DWORD` 0 or 1 | `windows-machine` |
| Windows | Values under `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary`, as `REG_DWORD` 0 or 1 | `windows-user` |
| Every system | `managed-policy.json` in `/Library/Application Support/Infinitary`, `C:\ProgramData\Infinitary` or `/etc/infinitary` | `file` |
| Every system | Each `.json` file of `managed-policy.d` beside it, read in name order | `drop-in` |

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

A key is on - its part turned off - when any source sets it `true` or any source is unreadable.
No source and no order of sources can turn a key back on that another source turned off.

A source is unreadable when it is present but could not be read whole: a file that is not JSON or not an object, a known key whose value is not a boolean (a registry value other than `REG_DWORD` 0 or 1), a profile `plutil` cannot convert, a file or folder the app may not open, or a registry key neither `reg` nor PowerShell may read.
An unreadable source turns every key on and is named in Settings, so the administrator sees which source to fix.
A source that is not there is not a source; a computer with no source at all is unmanaged.

A report carries at most 128 sources and 64 unknown keys per source; what the keys come to is worked out from every source before the list is cut.

## Read before anything starts, then kept current

`createManagedPolicy` (`src/core/policy/managedPolicy.ts`) reads every source before it answers, and the home's `createServices` awaits it before it builds the services that start a browser or a listener; a computer that runs work's `startHelper` awaits it before it opens its connection to the home.
Its owner then watches each source's folder and reads them again every 30 seconds, since the registry has no watch and a folder made later is only watched once a read finds it.
A change is applied at once, whichever way it goes: turning a key off and turning it back on both take effect without a restart.

## On every computer

The owner is built once for every computer (`docs/helper.md`, "A new feature").
The home's own adapter answers `Computer.policy()` with its owner's current policy.
A computer that runs work says its policy over `inf:work:policy` when it reaches the home and on every change, once both sides support the `managed-policy` contract change; the device adapter answers with what it last said, or null before it said anything.
A task's effective policy is the strictest of its home's and its computer's (`taskPolicy`, `src/core/policy/computerPolicies.ts`), so a home's policy reaches work it sends to other computers, and a computer's own policy holds for work sent to it.

## In Settings

Settings > General shows a Set by your organization section only on a computer some source manages, with one read-only row per key a source names: what it turns off and the sources that set it.
An unreadable source and a source with unknown keys each get a row naming the source.
The rows have no switch; nothing a person does in the app changes them.
The window reads the policy over `inf:policy:get` and follows the `inf:policy` push.

## In a journey

An unpackaged run with `INFINITARY_MANAGED_POLICY_DIR` set reads every source from that folder instead of the system's places: its `Managed Preferences/` folder stands in for the Mac profiles, and the folder itself holds `managed-policy.json` and `managed-policy.d/` (`src/core/standIns.ts`).
A packaged app never reads it.
Every journey's launch (`tests/e2e/launch.ts`), every Vitest run (`tests/helpers/vitestGlobalSetup.ts`) and every phone test run (`scripts/test-phone.ts`, `scripts/phone-test-home.ts`) set it to a folder no source is in unless the test names its own, so no test reads the computer it runs on.
