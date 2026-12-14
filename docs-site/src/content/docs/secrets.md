---
title: Secrets
description: Keep the passwords and keys your crew needs, allow each use on a card, and see what used them.
---

Secrets keeps the passwords and keys your crew needs for its work, such as the key that publishes your website.
A crewmate uses a secret by its name, and only once you allow that use.
Each value goes straight into Secrets on your computer: neither the first mate nor the crew gets it, and it stays hidden unless you copy it yourself.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Settings, Secrets section: three protected secrets, Newsletter mail key for Production, Shop database password for Staging and Weather service key for Personal, none used yet, the Shop database password row open on Copy value, Replace and Forget, with Search secrets, Add secret, Move from another tool and Access, history &amp; recovery, and an empty Signed-in sites list below." width="1164" height="596" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Settings, Secrets section: three protected secrets, Newsletter mail key for Production, Shop database password for Staging and Weather service key for Personal, none used yet, the Shop database password row open on Copy value, Replace and Forget, with Search secrets, Add secret, Move from another tool and Access, history &amp; recovery, and an empty Signed-in sites list below." width="1164" height="596" />

## Where your secrets live

Open **Settings**, then **Secrets**, or search for **Open Secrets** in command search.

**Protected secrets** lists each secret by its name and place, and says which task last used it, and when.
**Search secrets** finds one by its name, its place or the task that last used it.

On a Mac, the line under the list reads "Kept on this computer. Your crew uses them but never sees them, unless you copy one."
On Linux and Windows, it says your crew uses them only with your approval, but any program you run can reach them while your system's secret store is unlocked.

Secrets stay on the computer where your first mate lives.
On a computer that controls your first mate from elsewhere, **Settings**, then **Secrets** shows the same secrets.
There you can add, replace and forget a secret, end access, review or cancel a waiting request, and export or delete **Use history**.
**Unlock or check again**, **Backup and restore**, **Start over** and setting up approving devices stay on the computer where your first mate lives.
Where your first mate's secret store is GNOME Keyring on Linux, you can also unlock it or set it up from there ([When Secrets cannot open](#when-secrets-cannot-open)).
**Copy value** also works in a linked Mac window set up to approve, after that Mac’s Touch ID.
A linked Mac or Windows PC window already set up to approve can remove a saved decision or stop a device’s approvals with that computer’s Touch ID, password or Windows Hello.
Changes to secrets, access and use history from another computer show in **Activity**, naming that computer.

## Keep a secret

1. Choose **Add secret**.
2. Give it a **Name**, such as "Website deployment".
3. Paste the value into **Secret value**.
4. If you keep two secrets with the same name, tell them apart with **Place (optional)**, such as staging or production.
5. Choose **Save secret**.

The value stays hidden after saving.
Only a use you allow receives it, unless you copy it yourself.
Open a secret's row to [copy its value](#copy-a-value), **Replace** it or **Forget** it.
Forget removes it from the computer where your first mate lives, but it does not turn the key off where it was made.

### When a crewmate needs one you have not kept

A crewmate that needs a secret you have not kept asks for it by name, never for its value.
Infinitary then puts up its own card, such as "Add Website deployment secret to Secrets?", with the crewmate's reason in its own words.
When you have to make or find the secret yourself, the card also shows **How to get it**: the steps, names or places the crewmate laid out for this case, and a line saying who wrote them.
Check each address it shows before you sign in there.

Type or paste each value into the hidden field Infinitary draws on the card, then choose **Save secret**.
**Don't save** saves nothing.
The crewmate gets the secret's name, never its value, and each use still asks you.

Type a secret only into a field Infinitary draws, never into a card's reply field or your message box.

## Copy a value

When you need a value yourself, such as to paste a key into a website, open the secret's row and choose **Copy value**.
At the first mate’s computer, macOS accepts Touch ID or your password, Linux asks for your password, and Windows accepts Windows Hello or your Windows password.
In a linked Mac window set up to approve, the Mac you are using requires its own Touch ID; a password does not approve that copy.

The value goes only onto the clipboard of the computer where you confirmed the copy.
On a Mac and on Windows, it does not travel to your other devices.
On Linux, a clipboard history tool may still keep it, and the row says so.

The row then says "Copied. It leaves the clipboard at" a time, 90 seconds after the copy.
Infinitary clears it then, or when you choose **Clear now**, or when you quit Infinitary.
If you have copied something else since, it leaves your clipboard alone.

At the first mate’s computer, the secret's row and [Use history](#use-history-and-backups) say **Copied by you**. For a linked Mac, the row records when you authorized the copy, and Use history names the Mac that authorized it, not whether the value reached its clipboard.
Where your computer cannot confirm it is you, the button is off and the row says why.

Your first mate never copies a value.
Ask it for one, and it brings you a card, such as "Open Website deployment in Secrets", whose **Open Secrets** button opens that secret's row for you.

## Allow a use

When a crewmate wants to use a secret, Infinitary puts up a card, such as "Give the App Store Connect key to python3?", with the task that asked above the title.
The card says exactly what would receive it:

- **Secret**: each secret, and the name the program gets it under.
- **Runs**: the exact command.
- **Crewmate's reason**: the crewmate's reason, in its own words.

**Everything that was checked** lists what Infinitary checked about the program, and what it could not check.
Then choose:

- **Only this time** gives the secret to this run only.
- **Allow for this task** gives it to this run, and lets the same program, such as python3, use the same secret again for that task with any arguments or script.
  It lasts until the task closes, Infinitary restarts, you replace the secret, or you press **End access** on the secret's row in Settings → Secrets.
  It is offered only in the window of the computer your first mate is on, and never for a secret set to ask every time.
  When the program runs on another computer that runs work, it covers that program's runs from that task on that computer only, and the line beside the button names the computer.
- **Always allow** gives it to this run and saves this exact run, for any task: the same program, files, arguments and folder.
  A run inside a task's working copy is saved by its place in the project, so another task of the same project can run it unchanged.
  Anything different asks again.
- **Not now** refuses, and the next run asks again.

A line above the buttons says how far each one reaches.

Each allow asks you to confirm first: on a Mac with Touch ID or your password, on Linux with your password, and on Windows with Windows Hello or your Windows password.
What receives a secret can keep it.
Allowing never approves a separate action, such as deploying or sending something.
The crewmate hears when its program starts, so it carries on, and whether the run finished, never what it printed.
A request waits for you as long as its task is open, so you can answer it hours later.
If anything it would use changed meanwhile, such as the program or the secret, Infinitary runs nothing and the crewmate asks again.
A crewmate that asks again for the same secret updates the waiting card instead of adding one.
If Infinitary closes while a request waits or its program runs, the crewmate hears how it ended when Infinitary opens again.

While a request waits, Settings → Secrets shows it at the top, with **Review request** to open its card.

## Saved decisions

Open **Access, history & recovery** under the list of secrets, then **Saved decisions**.
Each decision you saved with **Always allow** is listed as one sentence.

You save a decision only on a request's card.
Here you can **Remove** one: your computer asks you to confirm, and the crew asks you again before its next use.

## Approve from your phone

You can allow a use from your iPhone or iPad while you are away from your computer.

1. In Settings → **Devices**, turn on **Approves secret uses** on your phone's row.
2. Open Infinitary on the phone, which then shows its code.
3. Choose **Compare codes**, and check that the code on your computer's card matches the one in the phone's Settings.
4. Choose **Confirm and allow** on your computer, which asks you to confirm.

From then on, a request's card on the phone offers **Only this time** and **Not now**.
Each Allow asks for Face ID, Touch ID or the phone's passcode.
A decision that always allows a run, or allows it for a task, is made only on your computer.
A Mac that controls your first mate from elsewhere can approve uses too, set up the same way from its row.
So can a Windows PC, with Windows Hello for each Allow.
If Windows Hello is not set up on that PC, its row says to set it up there first; your Windows password never approves in its place.

To stop, turn the switch off, or choose **Stop approvals** under **Approving devices** in **Access, history & recovery**.

## Move secrets from another tool

If you keep secrets in another tool, such as Automic Vault, a .env file or your Mac's Keychain, a crewmate can bring them into Secrets without seeing a value.

1. Choose **Move from another tool** in Settings → Secrets, or **Move secrets from another tool** in command search.
2. Your message box starts the request to your first mate; name the tool and send it.
3. The crewmate puts up a card, such as "Bring 3 secrets from Automic Vault?", naming the command it runs or the file it reads, and why.
4. Tick each secret to keep, then choose **Bring into Secrets**, or **Don't bring**.

Infinitary runs the command or reads the file itself, and keeps only what you tick.
For a file such as a .env file, **Read it** first lists the names it holds.
The crewmate gets names, never a value, and the copy in the other tool stays as it is.
You can pick them in Infinitary's window on the computer where your first mate lives, or on the card on your iPhone or iPad.
When the command needs a key Secrets keeps, such as your vault's unlock key, **Bring into Secrets** asks you to confirm where you choose it, as an Allow does: a phone, Mac or Windows PC needs **Approves secret uses** turned on first.

When the tool is on another of your computers that runs work, name that computer in your request, and a crewmate working there brings from it.
The card still appears on the computer where your first mate lives, with an **On computer** line naming the computer the command runs on.
When you choose **Bring into Secrets**, that computer runs the command and sends only the secrets you ticked, once, over the connection between your computers.
**Read it** sends every value the file holds once, so the card can list their names, and Secrets still keeps only what you tick.

## Keys for your integrations

When you sign in to Google or to an MCP server, or add an MCP server with keys, in Settings → **Integrations**, Infinitary keeps those keys in Secrets.
It keeps the secret of the Google client you set up there too.
Secrets lists them with **Manage in Integrations** in place of Replace and Forget.
A server's key also offers **Copy value**; a sign-in's entry does not.
Infinitary uses them without asking, because signing in, or adding the server with its keys, was your consent.
Your crew cannot see them or ask to use them.
Sign out, or remove the server, in Integrations to forget them.
See [Integrations](/integrations/).

## Use history and backups

**Use history** lists each use: which secrets, the reason, the program, how it was allowed and how it ended, never a value.
It stays until you delete it, with **Export history** and **Delete history**.

**Backup and restore** has **Save encrypted backup**, which saves an encrypted copy and a separate recovery key.
Keep them apart: anyone with both can read the saved values, and there is no key reset.
**Restore from backup** replaces your stored values, and clears saved decisions, phone approvals and temporary access.

## When your computer cannot confirm you

Some computers have no way to confirm it is you, such as a Linux computer running the AppImage.
There, Secrets still keeps the sign-ins in **Integrations**, but no new use by your crew can be allowed.
A notice at the top of the Secrets section says so, and how to change it, such as installing the .deb, .rpm or Arch package.
**Add secret** and **Move from another tool** are off, and so are **Approves secret uses** in Settings → **Devices**, **Remove** in **Saved decisions** and **Stop approvals**.
A use you saved with **Always allow** still runs.
If a phone, Mac or Windows PC already approves secret uses, the section names it, and so does each waiting use: allow each use once from there, and **Add secret** and **Move from another tool** stay on.
If a linked Mac or Windows PC window is already set up to approve, **Remove** and **Stop approvals** are available again in the first mate’s **Secrets** settings.
After answering the question there, open **Secrets** on the named computer and confirm with its own Touch ID, password or Windows Hello.

## When Secrets cannot open

If your computer's secret store is locked, Secrets shows **Storage locked**, with **Unlock or check again**.
Requests keep waiting until it opens.

On Linux, a secret store with no keyring yet shows **No keyring**, with **Set up keyring**: your system asks, on the Linux computer itself, for the new keyring's password; choose your login password so the keyring opens each time you log in.
With no secret store running, Secrets shows **No secret store**: install GNOME Keyring, or turn on the secret store in KWallet or KeePassXC, then press **Check again**.
A card asking you to add a secret shows the same step in place of **Save secret**.

If your first mate lives on a Linux computer with no screen, the secret store's own prompt has nowhere to show.
Where that store is GNOME Keyring, open **Settings**, then **Secrets** on the computer you control your first mate from: **Set up keyring** asks for a new keyring password twice, and **Unlock** asks for the keyring password.
The password goes to the computer with no screen once and is kept nowhere.
With another secret store, Secrets says that only that computer's own screen opens it.

If Infinitary can no longer read what it kept, Secrets shows **Recovery needed** and allows no use.
**Recovery options** opens **Backup and restore**, to restore from a backup.
**Start over** clears your stored secrets, saved decisions, phone approvals and temporary access, and it cannot be undone.
On a computer that cannot confirm it is you, **Restore from backup** and **Start over** are off, and the notice says what to change so that computer can confirm you.

## Signed-in sites

The foot of Secrets lists **Signed-in sites**: the sites you signed in to in a task's browser.
They stay in that computer's browser profile, not in protected storage.
See [The crew's browser](/the-crews-browser/#signed-in-sites).

## When your first mate moves

When your first mate moves to another computer, your secrets go along.
Press **Move now** and confirm once on the computer it leaves: on a Mac with Touch ID or your password, on Linux with your password, and on Windows with Windows Hello or your Windows password.
They cross sealed so only the new computer can open them, and nothing is asked there.
If that computer's keychain is locked when your first mate starts there, a card there asks you to unlock it and press **Try again**.
Your approving devices go along too, and a Mac your first mate leaves becomes one of them.
Saved choices start empty on the new computer.
If you do not confirm, your first mate stays where it is.
An older computer, or one that cannot keep them, gets none: your secrets then stay on the computer your first mate leaves, and you add them again on the new one.

A computer that [keeps a copy of your first mate](/your-other-computers/#keep-a-copy-on-another-computer) can keep your secrets too.
Choose **Keep Secrets there** in its **Ready to take over** list in Settings → **Devices**, then confirm on that computer itself.
If your first mate later moves there, or [starts from that copy](/your-other-computers/#take-over), it brings the values along.
If that computer already keeps secrets of its own, a card there asks which set to use.
It brings no saved decisions and no approving devices, so each use asks you again and each phone is set up again.

See also [Your other computers](/your-other-computers/#move-your-first-mate) and [What leaves your computer](/what-leaves-your-computer/#secrets).
