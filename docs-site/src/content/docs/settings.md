---
title: Settings
description: What each section of Settings holds, with General and Appearance explained here and a link for the rest.
---

Open Settings with ⌘, (Ctrl+, on Linux and Windows), the **Settings** button at the top of the window, or **Open Settings** in command search.
The sections are listed down the left.
The up and down arrows move between them, and Escape or **Back** leaves Settings.

You can also ask your first mate to change a setting for you, such as "switch to the light theme" or "turn on ambient music".

When a card asks you to change a setting, its button names where that setting lives, such as **Settings › Integrations › Infinitary command**, when you rest on it or reach it with Tab.
Pressing it opens that section with the setting in view and its control ready, and changing it stays your own choice.

To find a setting by its words, type in **Find a setting** at the top of the section list, or press ⌘K (Ctrl+K on Linux and Windows) and type there.
Words such as inbox, theme or spending find the setting even where its name lacks them; choose one with the arrows and press Enter to open it as a card's button does.

<img class="picture-dark" src="/pictures/command-search-settings-dark.webp" alt="Command search after typing inbox: a Settings group lists Infinitary command, with Integrations, its section, on the line below. A window command whose words hold inbox is listed above it." width="600" height="300" />
<img class="picture-light" src="/pictures/command-search-settings-light.webp" alt="Command search after typing inbox: a Settings group lists Infinitary command, with Integrations, its section, on the line below. A window command whose words hold inbox is listed above it." width="600" height="300" />

<img class="picture-dark" src="/pictures/settings-dark.webp" alt="Settings open on General: the sections down the left, from General to Devices with Observe below them, and the Start at login, Show in dock, notification, Dictation, Your panels, Keep a closed task's working files, Purge task data and Reset Infinitary rows. A Find a setting field sits above the sections, and the Crew actions row sits below the notification row." width="1280" height="866" />
<img class="picture-light" src="/pictures/settings-light.webp" alt="Settings open on General: the sections down the left, from General to Devices with Observe below them, and the Start at login, Show in dock, notification, Dictation, Your panels, Keep a closed task's working files, Purge task data and Reset Infinitary rows. A Find a setting field sits above the sections, and the Crew actions row sits below the notification row." width="1280" height="866" />

## The sections

| Section | What it holds | More |
| --- | --- | --- |
| **General** | Start at login, notifications, dictation, your panels, how long a closed task's working files stay, Sharing, and the version you run | [Below](#general) |
| **Appearance** | Size, cards, theme, fonts, language and ambient music | [Below](#appearance) |
| **Panels** | Where each panel sits on the sides of the window, which ones show, and removing your own | [Panels](/panels/#arrange-your-panels) |
| **Keyboard** | Your set of keys, keys for each command, and **Show key hint when input is out of focus** | [Keyboard](/keyboard/) |
| **Projects** | Your projects, and for each one its rigor, how it merges and where it runs | [Projects](/projects/) |
| **Intelligence** | Your AI subscriptions, your first mate's model, the models your crew uses and a spending limit | [Subscriptions and allowance](/subscriptions-and-quota/) |
| **Runbooks** | Guidance your first mate follows for kinds of work, including your own | [Runbooks](/runbooks/) |
| **Usage** | How much your first mate and your crew have used | [Usage](/subscriptions-and-quota/#usage) |
| **Automation** | Prompts that run on a schedule or when something happens, and jobs kept running | [Automation](/automation/) |
| **Integrations** | Your GitHub, GitLab and Bitbucket sign-ins, services you connect such as Google, and what each may do without asking you | [Integrations](/integrations/) |
| **Secrets** | Values your crew uses but never sees, and the sites you signed in to in a task's browser | [Secrets](/secrets/) |
| **Devices** | Your other computers and phones, and how they find this computer | [Your other computers](/your-other-computers/), [iPhone and iPad](/iphone-and-ipad/) |

On a computer that controls your first mate from elsewhere, Appearance, Keyboard and Panels belong to that computer, and the other sections to the computer where your first mate lives.
See [Your other computers](/your-other-computers/).

## General

- **Start at login** opens Infinitary when you sign in to your computer.
- **Show in dock**, on a Mac, hides the dock icon when it is off, while the window stays.
- **Notify me when my first mate needs me** sends a quiet notification for decisions and reports while the window is in the background.
- **Hooks** runs your own Claude Code hooks before and after each crewmate call, on Claude, Pi and Antigravity models alike.
  It is off at first; turned on, it lists each hook from your Claude Code user settings, your projects' `.claude` settings and the ones you add there, with its exact command and the files it runs.
  None runs until you press its **Turn on**, and a hook can stop a call or fail its result.
  If a hook's command or files change later, it shows **Changed**, and the version you turned on keeps running until you press **Turn on again**.
  Each file a command runs has a **Read** button that shows its text, and the row says hooks run on the computer that runs the crewmate, in its working copy.
  On a computer your organization manages, its hooks list first under **Set by your organization**, with where each was set; they run before yours on every model, whether or not Hooks is on, and you cannot change them.
  On a Claude crewmate, a hook that Claude Code's own managed settings also hold is left to Claude Code, which answers it by its own rules and runs it beside yours.
  If your organization runs only its own hooks, Hooks shows **Off** with where that was set, and yours stay off.
- **Dictation** lets you press or hold a key to talk instead of typing, turned into words on your computer.
  Off leaves the key and the microphone to other apps.
  See [The first mate](/the-first-mate/#talk-instead-of-typing).
- **Your panels** takes down every panel your first mate built for you, and the ones you added, until you turn it back on.
  While it is off, use the list under the switch to remove an own or added panel without turning panels back on.
- **Keep a closed task's working files** sets how long a crewmate's evidence, temporary folder and scratch stay after its task closes: **A week**, **30 days**, **90 days**, **A year** or **Until I remove them**.
  A longer time moves them into a Kept working files folder, apart from the task's record, and deletes them when the time ends.
  **Open folder** shows them, and **Remove** deletes them all after one question; a shorter time says how many tasks' files it deletes and asks first.
  On a computer that runs work, they move into a Kept working files folder on that computer, and the row shows how much each computer keeps.
  A computer that runs an older version still deletes a task's temporary folder at its close, and keeps its other files in place until the time ends.
  Some files go by their own rule whatever you choose: files from Google after 30 days, a task's working copy at its close, and files Infinitary builds for itself.
  Others are beyond Infinitary's reach: the AI programs' own files, scratch they leave in your computer's temporary folder, what AI providers keep, logs on your project's host, and your backups.
- **Purge task data** removes every task, with its working copy, its notes, its cards and its kept working files, and the knowledge your crew recorded.
  Your projects, sign-ins and settings stay.
  Press **Purge**, then **Confirm purge**.
- **Reset Infinitary** takes Infinitary on this computer back to how it was just installed.
  It deletes everything Infinitary keeps here, including tasks, sign-ins, Secrets, settings and paired devices, while projects in your own folders keep every file and commit.
  Press **Reset**, then **Reset Infinitary**, and confirm it is you the way your computer asks.
  See [Reset Infinitary](/update-and-remove/#reset-infinitary).
- **Sharing** holds the **Diagnostics** switch, a line on what the update check tells us whatever that switch says, and **What would leave this computer**.
  **Privacy policy** opens our privacy policy, which is in English, in your browser; the phone's Settings → **General** has it too.
  See [What leaves your computer](/what-leaves-your-computer/#diagnostics-the-one-switch-that-sends-to-us).
- **Version** names the version you run, and opens each release note you were shown again.
  Under it, Infinitary says whether you are up to date, with a button such as **Check for updates**.
  See [Update and remove Infinitary](/update-and-remove/).

On a computer your organization manages, General also shows **Set by your organization**: what its policy turns off, and where each setting comes from.
Nothing there can be changed in the app; see [Manage Infinitary in your organization](/manage-in-your-organization/).

On a computer that controls your first mate from elsewhere, General also lists **Website sign-ins**: the sites you signed in to in a [task's browser](/the-crews-browser/#signed-in-sites) there.
On the computer where your first mate lives, they are under **Signed-in sites** in **Secrets**.

## Appearance

- **Size** makes text and everything around it larger or smaller, at 80, 90, 100, 110, 125 or 150%.
- **Default card size** chooses how cards open: **Usual**, **Wide**, **Full** or **Maximized**.
  You can still resize each card.
- **Keep cards maximized** keeps every card maximized after you maximize one, until you restore one.
- **Show views side by side on wide windows** is on by default and shows the card list, the card and the conversation as columns on a wide window.
- **Crew model names** shows model names while your crewmates use only one orbit.
- **Group crew animation by project** seats each project's crew together in the crew animation, whichever computer runs them.
  It is off by default, and shows while you have two projects or more.
  Command search and your first mate can switch it too.
- **Window wash**, on a Mac, sets how much of the theme color covers the blurred background.
  40% is the default, which keeps words readable over a bright desktop.
- **Theme** is **Dark**, **Light**, or one of thirteen themes under their makers' names, such as **Dracula**, **Catppuccin Mocha** or **Rosé Pine Dawn**.
  A pick recolors the window, its cards and its panels at once, and the arrow keys move between the choices.
  To make a theme of your own, describe it to your first mate, such as "an old green terminal": it saves the theme under **Yours** and puts it on at once, and Infinitary keeps every color easy to read.
  **Describe your own** starts that message, and **Remove** takes away the theme of yours you have on.
  Your themes are on every computer, so **Remove** takes one off all of them, and a computer that had it on goes back to **Dark** or **Light**.

### Fonts

Infinitary has three fonts you can choose:

- **App font**: the words of the window, its panels, buttons and Settings.
- **Reading font**: what the crew writes on cards.
  It stays **Same as the app font** until you choose another.
- **Code font**: code, keys and task keys.

Each offers Infinitary's own font, **This computer's font**, or one of your **Installed fonts**.

### Language

**Language** sets the words Infinitary shows, and the language your first mate and crew write to you in.
English is the default.
The others are Simplified Chinese, Traditional Chinese, Japanese, Korean, Spanish, French, German, Portuguese as written in Brazil, Vietnamese, Arabic, and Russian, each named in its own language.
Some parts of Infinitary still show English.

### Sound

**Ambient music** plays calm music made on your computer as it plays, so it never loops.
It follows the crew, and chimes when something waits for you.
It is off until you turn it on.

- **Style** chooses the music, from ten styles in four kinds: **Space**, **Pirate**, **Nautical** and **Island**.
  It starts on **Infinitary**.
- **Your own music** has **Describe your own**, which starts a message to your first mate.
  Describe the music you want, and your first mate writes it as a style, listed under **Yours** in **Style**.
  **Remove** shows while one of your own styles is chosen, and takes it off the list.
  Your styles are on every computer too, so **Remove** takes one off all of them, and a computer playing it plays **Infinitary**.
- **Volume** sets how loud the music plays.
- **Pause when you're away**, on a Mac or a Windows PC, pauses the music while your screen is off or locked, so it does not keep your computer awake.
  It plays again when you are back, and it is on until you turn it off.

A sound button sits just before **Settings** at the top of the window, whether the music is on or off.
Press it to turn the music on or off; the **Ambient music** switch turns with it.
Rest the pointer on it and it names the music that is playing; rest on the name, or press it, to pick another style from the list below it.
Command search has **Play or stop ambient music** and **Choose ambient music** too.

## Runbooks

A runbook is written guidance your first mate and crew follow for a kind of work.

- **Built in** lists the ones that come with Infinitary.
  **View** reads one, and its switch turns it on or off.
- **Yours** lists the runbooks you added or made with your first mate.
- **Make your own** has **Your runbooks folder**, where they live, with **Open folder**.
  To make one, ask your first mate in your own words.

[What you can ask for](/what-you-can-ask-for/) shows some of the work built-in runbooks guide, such as lessons and small projects for fun.
See [Runbooks](/runbooks/).
