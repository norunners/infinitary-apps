---
title: Your other computers
description: Add your other computers so you can control your first mate from any of them, let them run your projects' work, and keep a copy that can take over.
---

If your organization turns off remote access on a managed computer, only its own window and command line can reach its first mate and crew. Paired devices stay listed and can reconnect when the policy lifts.

Your first mate lives on one computer.
Its tasks, cards and conversation stay there.
From any computer you add, you can control your first mate, and any computer you add can run a project's work.

You find all of this in Settings → **Devices**, under **Your devices**.
Open Settings with ⌘, (Ctrl+, on Linux and Windows).

## The computer where your first mate lives

Pick a computer that stays on as much as possible.
Your other computers and your phone need it awake, with Infinitary open.

While it sleeps or is out of reach:

- Another computer shows the last it saw, and says "Changes are off".
  A message you type there is not sent, and your words stay in the message box until that computer is back.
- Automation runs only while Infinitary is open there and the computer is awake.
  A run missed meanwhile happens once when it returns.

## Add a computer

1. On the computer where your first mate lives, open Settings → **Devices**.
2. Press **+ A computer**.
3. Type the other computer's address and press **Add it**.

Adding a computer by its address is the way to start with: this computer then keeps the other one updated and reaches it by itself, with no visit there after setup.
Type the address you use with SSH for the other computer, such as `you@mini.local`.
Remote Login must be on there; on Linux, its SSH server.
Computers on the same network are listed under **On this network**, so you can pick one.
You can also ask your first mate to add a computer, and it recommends the address.

On a new Mac or x64 or ARM64 Linux computer, Infinitary's first launch shows the address to type: choose **Set up from your first mate's computer**.
It shows this computer's private network address first, such as Tailscale's, then its address on the local network, each with **Copy**.
Once the computer where your first mate lives adds it, that window opens your first mate by itself, as long as nothing was set up in it yet.
A window where you already signed in, added a project or talked to its first mate keeps its own first mate, and so does a window beside an Infinitary you started yourself from Terminal.
If Infinitary was closed on that computer when it was added, it opens your first mate the next time it starts, whatever was set up in it.
A Windows PC joins with **Paste its link** instead.

Under the address, **Can't turn on Remote Login there?** offers two other ways.
Each adds a computer that can do what the switches above them say (see [Add a computer that only takes work](#add-a-computer-that-only-takes-work)).

**Paste a link into Infinitary there**, when you are at that computer, or it is a Windows PC.
Copy the link, then open Infinitary on the other computer for the first time.
Under **Your first mate is on another computer**, choose **Paste its link**, paste it and press **Continue**.
Infinitary asks once whether to control your first mate from there; press **Control it from here**.

**Run a command there**, when you can type in Terminal there but Remote Login is off.
Copy the command and run it once in Terminal on the other computer, as the user who should run its work.
It gets Infinitary from this computer, so both need the same network.

When your first mate lives on a Windows PC, **+ A computer** offers only the link and the command.

A link or command works once, for ten minutes, and you can press **Stop it** before then.
You can also join from the other computer: on its first launch, choose **Join by its address** and type the address of the computer where your first mate lives.

## Control your first mate from another computer

Once a computer has joined, opening Infinitary there shows your first mate.
The top of the window shows that computer's name after a dot; rest on the dot, or reach it with Tab, to read "Controlling" and that name.
Your cards, tasks and conversation stay on the computer where your first mate lives.

Each computer keeps its own Appearance, Keyboard and Panels.
Your own themes and music styles are the exception: every computer shows the same ones, kept on the computer where your first mate lives, and each computer still picks which one it wears and plays.
When you ask your first mate to change one of those settings from a computer, it reads and changes it on that computer unless you name another.
Other Settings sections are read and changed on the computer where your first mate lives.
A panel that changes settings, such as **Batches**, works there too: your first mate's settings change on the computer where it lives, and this computer's own look changes on this computer.
Settings only the computer where your first mate lives has, such as starting at login, are left out there.

To stop, open Settings → **Devices** on that computer and press **Leave**.
To cut a computer off from the computer where your first mate lives, open its menu, the three dots on its row, and choose **Remove**.
A computer that only controls your first mate needs a new link to come back.

## Keep several first mates

A computer can keep several first mates, such as its own and one on another computer, and its window shows one at a time.
To add one, open Settings → **Devices** and, under **Add another first mate**, choose **Paste its link** or **Join by its address**.
Your other first mates stay, and a first mate on this computer keeps running.
At a first launch where nothing was set up yet, joining replaces this computer's own first mate instead, and the question before the join says which it does.
A computer that has its own first mate, or runs work for one, only controls the first mates it adds, and their work does not run there.

With more than one, the top left of the window names the first mate shown.
Press it, or ⌘I (Ctrl+I on Linux and Windows), to switch: the menu lists each first mate and whether it answers from here, then **Add another first mate** and **Manage first mates**.
Every first mate you keep that is not shown sends its cards here as notifications, each named for its first mate; click one to show that first mate and its card.

Each first mate's row in Settings → **Devices** offers **Leave**, whether it is shown or not.
Leaving the one shown shows the one you showed before it.

## Rename a computer

Every computer you add, your phone and the computer where your first mate lives can go by a name you choose.
Open the menu on its row, the three dots, and choose **Rename**, or ask your first mate to rename it.
Type the name and press Enter: every place in Infinitary then shows it, and its own name still selects it when you ask for it.
Leave the name empty to go back to its own name.
A name another of your devices already shows is refused.

## Choose what a computer can do

Each computer on your list has switches under **What it can do** on its row in Settings → Devices.
**Can control your first mate**: Infinitary open there shows your first mate and its cards.
Turn it off, and that computer's windows are cut at once; it stays on your list and keeps running work.
**Can take work**: new tasks can start there.
Turn it off, and the tasks already there finish there, no new task starts there, and its projects run on the computer where your first mate lives.
Turning a switch off asks first, and turning off the last of **Can control your first mate**, **Can take work** and **Can run your first mate** (below) asks to remove the computer instead.
A switch a computer cannot use stays off and says why: a phone only controls, for one.

On the computer where your first mate lives, a computer that runs work has two more switches:

- **Can run your first mate**: it keeps a live copy of your first mate, so it can [take over](#take-over).
- **Runs your first mate**: your first mate runs there.
  Only one computer runs it, and that computer can always control and run it.
  Turn it on for another computer to [move your first mate](#move-your-first-mate) there.

No switch waits on another.
On the computer that runs your first mate, turning off **Runs your first mate**, **Can run your first mate** or **Can control your first mate** first asks which computer your first mate moves to.

### Add a computer that only takes work

**+ A computer** shows the same two switches under **What it can do**, both on, above the address, the link and the command.
To add a computer that only runs your projects' work, turn off **Can control your first mate** there, then add it by its address, a link or a command.
To add one that only controls your first mate, turn off **Can take work** instead.
You cannot turn both off: turning off the one still on turns the other on.

The computer joins with no more than you chose.
Its link says so where you paste it, and **Take work for it** replaces **Control it from here**; the command says so in Terminal; Activity says so when it joins.
A computer that already has a first mate of its own can only join to control yours, so a link that only takes work does not work there.
Whether your first mate moves to that computer is not chosen here: once it has joined, you choose that on its row.
You can also ask your first mate for a computer that only takes work; its card opens **+ A computer** with that switch already off.

## A computer that runs work

Any computer you add can run a project's work, with no window open there.
It signs in to its own subscriptions, and a task that runs there uses only those.
Sign it in to a subscription in Settings → **Intelligence**, where each computer's sign-ins are listed under its name.
Then give it a project.

In Settings → **Projects**, open a project and set **Runs on**: **Automatic**, **This computer**, or one of **Your computers**.
While that computer is out of reach, the project's tasks wait, and never run on this computer instead.

A computer can also run work as another user on the computer where your first mate lives.
Press **+ Running as another user** to make its command.

Removing a computer that runs work brings its unmerged work back first.

A joined Linux computer that runs Infinitary from a package can update by itself if it can run a copy without turning off the sandbox.
Devices then says it runs a copy of Infinitary of its own.
The package and the `infinitary` command stay at their installed version; removing the computer deletes the copy and leaves the package.
A computer that cannot keep its own copy still needs a click and the account password to update the Ubuntu package.

**Restart Infinitary** on a computer's row starts Infinitary there again, as quitting and opening it would, with nothing changed there.
Its crew's work is saved first, for at most a minute, and **Restart later** lets the restart go while it saves.
A computer you added by its address restarts over your SSH, which works even when Infinitary there is stuck.
Your first mate can restart one too when you ask.

Your first mate knows which of your computers it reaches with your SSH key: those you added by their address.
A computer where Infinitary had to let its own key in with a password is not among them.
On one of them, it uses Settings actions such as updating or restarting first.
For a step no action covers, such as reading a log there, it starts a task on the computer where it lives, which does that one step over your SSH and leaves everything else there alone.

## Disk space on a computer that runs work

Activity warns once when a disk is filling fast enough to run out within two hours or has less than 20 GiB free, even while the crew is idle.
Your first mate contacts the crewmate whose task is writing the file, or asks you when the crew cannot handle it.
A warning does not prevent new tasks from starting.
If free space drops below 10 GiB on a Mac, Infinitary can pause one task program whose file keeps growing and would fill the disk within 30 minutes.
Activity and the task record tell you which program paused. Other tasks keep running, and a disk that is low but steady does not pause anything.
The crewmate can end or continue the paused program. Infinitary never resumes it automatically.

## Move a task to another computer

A started task can move to another computer that runs work.
Open its record and press **Move to a computer**, then pick where it goes.
It keeps its key, branch, files and record.
The task moves once its crewmate finishes what it is doing; until then you can press **Cancel move**.

## Files on another computer

A crewmate can copy a file from another of your computers into its task, to read it.
It only reads: nothing is written onto another computer.
Each copy adds one line to the task's Activity, naming the file and the computer it came from.

## Move your first mate

Turn on **Runs your first mate** on the row of a computer that runs work to move your first mate there.
A list first shows anything that stands in the way, and only **Move now** starts the move.
The list also checks that your other devices could reach your first mate there: that computer listens a moment at each address it would give them, and this one dials there.
With built-in Tailscale on there, it listens on Tailscale too, and this computer tries that address through its own built-in Tailscale; once an address answers, the list names it and says when it answered over Tailscale.
When none answers, the list names each address and why, and **Move now** stays off; if that computer's firewall may keep your devices out, the list shows the command that lets them in.
If you know another address for that computer, such as a forwarded port, choose **Give another address**, enter it, and select **Check**.
If the new computer answers there, your devices try that address first after the move.
On a Mac where macOS has not let Infinitary use your local network, the list says so and names where to allow it: System Settings › Privacy & Security › Local Network.
Your other computers, windows and phones that are connected dial there too, each through its own built-in Tailscale when it is on, and the list names those that reached it; one that could not is named with each address it tried, as a warning, and **Move now** still goes, since you may reach your first mate another way after the move.
Once it runs there, that computer can control and run your first mate.
The computer it left keeps taking work, and keeps **Can control your first mate** and **Can run your first mate** on, unless you turned one of them off to start the move.
It keeps the subscriptions and other sign-ins your first mate had there, so it takes work without asking you to sign in again.
Your [Secrets](/secrets/#when-your-first-mate-moves) go along once you confirm on the computer it leaves, and you sign in again there only to the subscriptions it lacks.
What that computer already ran for you becomes your first mate's own: its subscriptions, its other sign-ins and its tasks, so it stays one computer in your list.
When the list says a computer lacks the disk space the move needs, **Look for space to free** under that line asks your first mate to look there; its card lists what can go, and nothing is deleted unless you pick it.

## Keep a copy on another computer

A computer that runs work can keep a live copy of your first mate's record.
If the computer where your first mate lives is then lost, or out of reach for long, that computer can [take over](#take-over).

1. On the computer where your first mate lives, open Settings → **Devices** and pick the other computer.
2. Turn on **Can run your first mate** on its row.

It takes one full copy, then each change your first mate saves.
Under that switch, its row says where the copy stands, such as **Copy in sync** or **Copy catching up · 3 changes**, and while it is out of reach, **Copy from** a time.
You can keep a copy on more than one computer.

The copy holds your first mate's tasks, cards, conversation, knowledge and automations.
That computer never opens it until it takes over.
On its own, the copy holds none of your projects, sign-ins or Secrets:

- When it takes over, each project is cloned again from where it lives.
  A project kept only on the computer that was lost starts there empty.
- **Ready to take over**, under the switch, lists what that computer would still need, such as a sign-in of its own to each subscription your first mate uses, and to where your projects live.
  A button for each, such as **Sign in to GitHub there**, starts that sign-in from this window.
- **Keep Secrets there**, in the same list, keeps your Secrets with the copy once you confirm on that computer itself.
  See [Secrets](/secrets/#when-your-first-mate-moves).

Turning **Can run your first mate** off, or **Stop keeping a copy** in that list, ends it, and that computer deletes its copy once it is in reach.

Before a merge, a push or a use of a secret, your first mate waits until each copy in reach has every change so far.
A computer that takes over then knows what was already done, and does not do it again.

## Take over

While the computer that runs your first mate is out of reach, a computer that can run your first mate can take over: your first mate starts there from its copy.
Nothing takes over by itself, and no timer decides: only your click does.

Open Infinitary on a computer that can run your first mate, and open Settings → **Devices**.
If that computer cannot control your first mate, **Take over** shows in the middle of its window instead.
If its window shows another first mate instead, **Take over** shows on the row of the first mate it cannot control, in the menu at the top of the window and in Settings → **Devices**.
Under **Controlling**, **Take over** says when this copy is from, and whether your first mate's computer said it was going to sleep or that Infinitary quit there.
It lists each other copy too, marked **may be newer** when it may hold more changes.
If a newer copy is in reach, this computer brings it in first.

1. Press **Take over**.
2. Press **Take over** again to confirm, or **Stay** to keep things as they are.
3. On a Mac, confirm with Touch ID or your password; on a Windows PC, with Windows Hello or your Windows password.

Your first mate then starts on this computer, which now runs your first mate.
Your other computers and your phone find it there by themselves, with no new link.
A card there asks for each sign-in it lacks, and you add your Secrets again unless it kept them.

Your phone can also ask a computer to take over.
While your computer is out of reach, tap the line under the phone's top bar that says so, or open the phone's Settings and tap **Your computer**.
It offers **Take over** for each computer that can run your first mate, then asks for Face ID or your passcode.

### If the lost computer comes back

When the computer that was lost comes back, it stops running your first mate and keeps a copy instead.
Under **Stepped down**, its Settings → **Devices** lists what it saved after the copy, which never reached your first mate.
It keeps that record set aside, and nothing opens it again.

If two computers both say they run your first mate, Settings → **Devices** asks under **Two first mates**: **Keep this one**, or keep the other.
Merges, pushes and uses of a secret wait until you choose, and the one you do not keep stops running your first mate and keeps a copy of the other.

## How computers find each other

Settings → **Devices** shows **How other devices find this computer**: **On this network** and **On your private network**.
**Over the internet** reads "Never. Infinitary does not open this computer to the internet."
To control your first mate from somewhere else, put both computers on the same private network.

### Reach your first mate at another address

A computer can pass one of its ports on to another, as a Windows PC can for a Linux system it runs.
Your first mate then answers at an address its own computer does not know.
On a computer that controls it, while it is out of reach, open Settings → **Devices** and press **Reach … at another address** under its row.
Type the address, or the address and port, and press **Try it**.
Infinitary keeps the address only if your first mate answers there with its own key, and then connects there.
Your first mate then offers that address to your other devices after its own, under **Addresses your devices gave**, where **Remove** takes it off.

## Built-in Tailscale

You can also join a computer running Infinitary directly to your Tailscale network without installing the separate Tailscale app on it. Open **Settings → Devices** and turn on **Tailscale**, then sign in on Tailscale’s page. From the computer where your first mate lives or any controlling computer, you can also turn built-in Tailscale on, sign it in, and sign it out on each connected computer’s own row in **Settings → Devices**.
On a computer that controls your first mate, this computer's own switch is on its own row in **Your devices**, titled **Tailscale on this computer**. It stays there while your first mate's computer is out of reach, on this computer's row alone.

**Your devices** shows which of your devices are on Tailscale. Each line between two devices reads **No Tailscale** in orange when either end is off Tailscale, and the bar counts how many of your devices are on it. A computer that is off says on its row that, from another network, it cannot reach the computer where your first mate lives. A computer on the separate Tailscale app counts as on. An iPhone or iPad says whether it is on Tailscale, in Infinitary or through the Tailscale app, and one that is off says on its row to turn it on in Infinitary there, under **Settings → Devices**. A phone on an older Infinitary never warns of its own.

While built-in Tailscale is on, this computer appears in your tailnet as `infinitary-<computer>`, new pairing links include its Tailscale address, and a controlling or work computer with built-in Tailscale turned on dials it directly through its own device when local addresses do not answer. Admission still requires Infinitary’s own pairing and pinned device keys; the Tailscale caller name is shown only for context.

Tailscale sees only that this computer is online on your tailnet and relays encrypted WireGuard packets when direct peer-to-peer cannot connect; it never sees your tasks, messages, files, or keys, and Tailscale log upload is compiled out.

See also [iPhone and iPad](/iphone-and-ipad/) and [Troubleshooting](/troubleshooting/).
