# Secrets

Settings → Secrets follows Settings' shared column, row gaps, type and tokens.
It sits after Integrations and before Devices, with a command-search entry and no conflicting default key.
A build without protected storage has neither the tab nor the command: nothing a person can open and not use.
That command focuses the section heading, which stays present while loading, when storage is locked or unavailable, and when the list is empty; Tab reaches its controls.
The page is built around the two things a person does: keeping a secret here, and deciding a use on the exact-use card.
A footer opens Access, history & recovery without clearing the protected list’s search.

## The first line

Protected secrets counts the secrets kept on this computer and says the crew uses them but never sees them, unless the person copies one.
On Linux, where any program the person runs can read the unlocked secret store, it says instead that the crew uses them only with the person's approval and that such a program can reach them.
A badge appears only when something is wrong (storage locked, unavailable or needing recovery), beside a notice that says what to do; a working store says nothing about itself.
Locked or unavailable, the notice offers Unlock or check again, and any message, such as an Unlock that left storage still locked, sits on its own full-width line under that button in `--warn`, never above the notice.
Needing recovery, the notice says Infinitary can no longer read what this computer keeps, so no use is allowed, and offers Recovery options, which opens Backup and restore, beside Start over.
A muted line under the buttons, full width, says what Start over clears and that it cannot be undone.
Start over asks for fresh system confirmation, then leaves an empty list with saved decisions and phone approvals cleared and history kept; it is never offered while the store works.
Nothing calls an unavailable value protected.
A request waiting for an answer is one line naming its secrets, with Review request, which opens the host's exact-use card.

## Secret rows and secure entry

A search field searches names, places and the task that last used each secret, beside Add secret.
Each row leads with the secret's name and its place (the optional environment) in quiet mono text, and ends with what last happened, in muted words: Used today by Deploy the site, Used Nov 3, Copied by you on Nov 3, Copy authorized on Nov 3, Not used yet, Waiting for your answer or In use now.
The task is named by its own title; a request no task made names only when.
A request timestamp is never called proof that a value was used.
A reference appears only when another secret has the same name and place; the row never shows a saved version or a raw timestamp.
Opening a row offers Copy value, Replace, Forget and that secret's saved decisions, Copy value first.
Copy value asks for fresh system confirmation on each press, then puts the value on this computer's clipboard; it never shows the value on the page.
In a paired window it is off unless the window is an enrolled Mac with Touch ID and its home supports signed copy; Use history then names the Mac.
Where this computer cannot confirm, it is off, with a note saying so.
After a copy, the opened row ends with one muted line, Copied.
It leaves the clipboard at 3:04:05 PM., with the seconds, beside a small secondary Clear now; on Linux the line adds that a clipboard history tool may still keep it.
The line is announced politely, sits at the row body's own padding, and leaves when the value is cleared; Clear now returns focus to Copy value.
Forget asks on the row, never on a card, and the window stays on Settings: Replace and Forget turn into the question, "Forget the Website deployment secret?", its two sentences ("Infinitary removes it from this computer, and no task can use it after this." and "This does not turn it off where it was made, and it cannot take back a copy a program already received.") in `--fg-2`, then a small secondary Keep secret, which has focus so Enter never forgets, and a small danger Forget secret.
Keep secret changes nothing and returns focus to Forget; Forget secret removes that exact secret, the status line says "Secret forgotten locally." and focus moves to the next secret, or Add secret when none is left.
Remove, Stop approvals and Delete history ask the same way on their own rows, with their own words; one question is open at a time, and closing its row or area, leaving Settings or starting another Secrets action drops it.
Each answer is a one-time pass the app made for that question, so the page never forgets or removes by itself.
A sign-in the app keeps for one of its own services, such as Google's, opens to one line saying Infinitary keeps it for a sign-in made in Integrations and uses it without asking, and one secondary button, Manage in Integrations, reached with Tab after the row; it has no Copy value, Replace, Forget or decisions.
A server's key opens the same way and also offers Copy value before Manage in Integrations.
A key the app keeps for one of its own settings opens the same way to its own line and the button to manage it where it was added: a search service's key in Web search says it is sent without asking and offers Manage in Intelligence, and a decision model's key says turning the model on with it was the consent and offers Manage in Intelligence, which opens the Decisions row's actions.
A temporary read shows on the secret's own row as Reading until a time, beside End access; there is no separate temporary-access section.
Discovery is global: crew can find the names without receiving the values or permission to use them.
There is no project/computer linking control.
Add and Replace open an app-authored inline form, never an agent card or contributed frame.
The form asks for a name, the masked value and an optional place, and never for a reference: saving creates a readable, stable reference from the name.
The value field is `SecretField`, a password input with no reveal button, autocomplete or clipboard action (Copy value on the saved row is the only way a value comes back out); submission clears the field before awaiting the response.
It keeps the line breaks of a pasted multi-line value, such as a private key, each shown as one more dot.
The form labels every field, explains that the value stays hidden, and keeps Cancel beside Save.
Opening focuses Name; closing returns focus after the saved list has rendered, to the original control or Add secret if a renamed row no longer matches the search.
Nothing shows an existing value, prefix or encoded substitute; Copy value puts it on the clipboard and never on the page.

## Access, history & recovery

The footer opens a page with Saved decisions and Approving devices under Access, and Use history and Backup and restore under History and recovery.
Each opens in place.
Back restores focus to the footer or Recovery options.
Saved decisions are the existing Never, Ask and Allow rules, each in one plain sentence that names its secret and the run it covers, such as Always give Website deployment (Staging) to /bin/sh deploy.sh --staging. or Never give Planning calendar to anyone., with Remove.
A task's allowance shows on its secret's row while it lasts, one muted line, sh may use it for “Upload the release build”, with a small End access button that ends it at once; a run it covered reads Allowed for its task in Use history.
Remove asks on that decision's row, quoting that sentence, with Keep it and Remove decision, and Remove decision needs fresh system confirmation; a click alone grants nothing.
The page has no rule editor, dropdowns or program rehearsal form: a decision is made only on a request's approval card, and the crew checks a run before asking.
Approving devices lists each enrolled phone or Mac with the code compared when it enrolled, beside Stop approvals; with none, it says "No phone or Mac approves uses." and to turn on Approves secret uses beside it in Settings → Devices, where approvals are set up (`components/devices/DevicesTab`, "Approving secret uses").
Use history reports metadata, storage use and export, with explicit deletion asked in place, Delete Secrets history? with Keep history and Delete history, and no automatic retention cutoff; each record names its secrets, state, time, reason and recipient, except a copy, which has no program or reason.
A home copy reads Copied by you; a paired copy reads Copy authorized on and names the authorizing Mac, not whether the clipboard write happened.
History labels imported records as recovered history, with their source and recovery time under a disclosure, never as live approvals.
Backup and restore uses native file choices; a separately held recovery key never enters a card, a conversation or an agent-readable reply.
It says in short sentences that the copy and the key are kept apart, that there is no key reset, and that restoring replaces values, clears saved decisions, phone approvals and temporary access, and keeps history.
Each operation requires fresh system confirmation after file choice, and cancellation grants nothing.
An interrupted save reports partial files without deleting an earlier working pair; an unknown restore asks the person to inspect the selected entries rather than replaying it.

## Signed-in sites

The main page ends with the sites the captain signed in to in task browsers (`components/cards/TaskBrowser`, "Signed-in sites"), after Protected secrets and in every storage state: loading, locked, unavailable, needing recovery and empty.
Its lead adds that they stay in that computer's browser profile, not in protected storage, so nothing reads them as secrets.
Each row uses the same Projects list styling as Protected secrets and names the rule before opening.
Opening the row offers the same rule control and Remove as in General.
Lists still group by computer, with Remove all and the empty or unreachable line per computer.
A build with no task browsers draws nothing there.

## The exact-use card

The title asks in one sentence: Give the App Store Connect key to python3?, naming one or two secrets (or a count) and the program that receives them, the task that asked staying in the meta line; a service's use names the task that asked in quotes instead, or Infinitary when no task asked.
Every card names a secret as the page does: its place only when another saved secret shares its name, and its reference only when name and place both repeat.
The body is labelled rows, one fact per row, label on the left in muted small type and value on the right, at one width of at most 44rem so it has one right edge.
Secret names each secret and the variable it goes in as; Runs shows the command in a dark code well as a shell reads it (the checked program's own path, so a look-alike script shows where it is, then its arguments, in single quotes and never with backslashes), the working folder staying in the fold; a service shows Sends to and Request instead.
Crewmate's reason quotes the crewmate's reason in secondary color, so it reads apart from the checked facts; when no task asked, the row reads Its reason, with a muted line under it saying Infinitary itself asked.
Every checked fact (each secret's environment, reference and saved version, then each check in words: the program, interpreter and files by path with how each is bound and a short fingerprint, the arguments, the folder, which variable gets which secret, that output stays private, and what is not checked) folds under one quiet Everything that was checked disclosure, whose rows stack on a narrow card and which ends with the sentence that allowing approves no separate action.
Just above the footer, the choice line (`ResponseCard.prompt.md`) gives one row per allow button, its name and how far it reaches: Only this time, This run; Allow for this task, python3 with this secret, running any script; Always allow, This exact run, from any task, until removed in Settings; or Allow for 10 minutes, the exact read it repeats on this computer.
A muted line ends the body: What receives it can keep it.
Each yes asks for your fingerprint or password.
On a card 480 pixels wide or less, each label sits above its value and nothing scrolls sideways.
The person fills in nothing: the crew checked the run before asking.
The shared approval body describes confirmation without naming a device, and clearly labels temporary access as computer-only; an enrolled phone keeps its own pinned identities and confirmation instructions.
Its answers are Only this time, Allow for this task (on this computer, for a task's ask with no saved rule), Always allow (Allow for 10 minutes and twenty uses for an eligible read instead) and Not now, drawn left to right as Not now, Always allow, Allow for this task, then Only this time as the default; every allow needs fresh system confirmation.
Always allow runs the shown use and saves that exact run as a decision under the same confirmation.
Allow for this task runs the shown use and lets the same program use the same secrets again for that task with any arguments or script, until the task closes, the app restarts, the secret changes or End access on the secret's row ends it.
Not now sends nothing and saves nothing, raises no other card, and the next run asks again.
No card asks for a secret value.

## Availability and keyboard

An unavailable store shows its reason and refuses use rather than offering a plaintext fallback.
Locked storage leaves approval cards waiting and does not change the system's locking policy.
Each control is a Tab stop with the shared focus ring; labels, status and errors are read by assistive technology.
Disabled actions use the shared off state and explain why; enabled actions carry no stale disabled-reason label.
Narrow windows wrap rows without horizontal scrolling.
Use `settingRows.tsx`'s section, row and label gaps rather than inventing spacing.
