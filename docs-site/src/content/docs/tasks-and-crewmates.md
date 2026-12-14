---
title: Tasks and crewmates
description: What a task is, how it moves from backlog to done, where to follow it, and how to steer the crewmate doing it.
---

A task is one piece of work your first mate is tracking, with a key such as `WEB-12`.
A crewmate is the AI helper that does a task's work, in its own working copy of your project.
Every task keeps a record of what you asked, what changed and what you decided.
A crewmate's evidence and other working files stay a week after the task closes, or longer if you choose so in [Settings](/settings/#general).

## Where a task stands

Tasks, on the right of the window, lists your tasks by where they stand:

- **Waiting on you**: a card on the task needs your decision.
- **Working**: a crewmate is on it now.
  A task only someone else can move, such as another project's maintainers, lists last under **waiting on others**, and one you put off until you say lists under **put off by you**; neither counts as working.
  A task you put off leaves **put off by you** once it goes back to work on its own.
- **Queued**: it starts by itself once what it waits on is done, such as another task.
- **Backlog**: it waits for you to start it.
  Press **Start** on its row when you want it to begin.
  A task assigned to your first mate, such as a step it does itself after a merge, waits here too: its **Start** hands it to your first mate instead of a crewmate. Once your first mate has it, it moves to **Working**, reads *With your first mate* and has no **Start**, and it stays until your first mate closes it.
- **Done · 7d**: finished this week.

A row may add a word after its title, such as "blocked", "held", "checks" or "could not start".
A task that could not start offers **Try again**.

Click a row to open the task.
If a card on it waits for you, that card comes forward first.

### The mark beside each task

Each row in Tasks starts with a small mark.
Its shape says where the task stands, and its color backs that up.

- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg> **Backlog**: it waits for you to press **Start**.
  A task a crewmate filed while working on another task says, when you rest on it or on its board tile, whether your first mate has looked at it yet, and once it has, why it waits for you.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg> **Queued**: it starts by itself when it can.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-track" cx="8" cy="8" r="5" fill="none" stroke-width="1.5"/><path class="task-mark-ring" d="M8 3a5 5 0 1 1-5 5" fill="none" stroke-width="1.5"/></svg> **Starting**: Infinitary is getting its crewmate ready.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Working**: a crewmate is working on it now.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Working, on background work**: something its crewmate started, such as a long build or test run, is still running.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Working, waiting for checks**: its crewmate waits for the checks on its change to finish.
  The row adds "checks".
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.441 3.085 A6 6 0 0 1 11.441 12.915 M4.559 12.915 A6 6 0 0 1 4.559 3.085" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Working, waiting for the batch**: its approved change waits for the checks on the batch it joined.
  The row adds "batch".
- <svg class="task-mark task-mark-ok" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Idle**: it started, but its crewmate is not working right now, and its work is kept.
  When it waits on another task, the row adds "waiting".
- <svg class="task-mark task-mark-lava" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Interrupted**: its crewmate's turn stopped before it finished.
  Tell it what to do next.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Waiting on you**: a card on the task needs your decision.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8 6 12 14 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg> **Done**: it is finished.
- <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 13 13 M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> **Dropped**: it was dropped.
  Dropped work shows on the task board, not in Tasks.

When the computer a task runs on is out of reach, its mark keeps its shape and turns orange, and the row ends with "out of reach" ([Your other computers](/your-other-computers/#a-computer-that-runs-work)).
For example, a Backlog task on that computer shows <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>.

A task split into parts lists its parts under it.
Once one of its parts starts, the task lists under Working, with its open parts under it.
A queued task keeps its Queued mark there, while a task in your backlog whose parts do the work takes the mark of its most pressing open part, such as Waiting on you while a part's card waits.

To read a task's status and its reason in words, rest the pointer on its row, or move to the row with the keyboard.

## The task board

For a fuller view, press **Open task board** in the Tasks header.
The board shows Waiting on you at the top, then three columns: Backlog, Queued and Working.

<img class="picture-dark" src="/pictures/task-board-dark.webp" alt="The task board: a row of the project's tags, one task waiting on you at the top, then the Backlog, Queued and Working columns." width="876" height="493" />
<img class="picture-light" src="/pictures/task-board-light.webp" alt="The task board: a row of the project's tags, one task waiting on you at the top, then the Backlog, Queued and Working columns." width="876" height="493" />

Its views also list the whole backlog, Done · 7d, and work dropped this week.
Type a key or title in **Find a task** to narrow every lane, including older done work.
When your project has tags, the board shows a row of them, and pressing one narrows the board to its tasks; see [Tags](#tags).

To move a task, drag its tile to another column, or use its ⋯ menu:

- To **Queued**, it starts by itself when it can.
- To **Working**, it starts now.
- Back to **Backlog**, it waits for your word again.
  A task that already started keeps its work.
- To the **Drop task** tray, it is dropped.

A move that would start work or drop it asks once first.
The board never merges anything: a merge happens only on the task's merge card.

## A task's card

Open a task to see its card.
Under its title is a row of tabs:

- **Info**: what you asked, where it stands, its tags, and how it is delivered.
- **Cards**: the cards the task has shown you, with how many.
- **Files**: every file, picture, recording and sound clip on the task's cards, each once, with how many. Save or open the files, save them all at once, and open the pictures and recordings in the picture viewer. A file that is a PDF, a recording, a picture or a sound has **View**, which opens it in the app's own viewer.
- **Activity**: every line the task has written, in order.
- **Crewmate**: the crewmate's own session, line by line, as it works.
- **Browser**: a page the crewmate opened in its own browser, when it has one.
  See [The crew's browser](/the-crews-browser/).

A tab appears only once the task has something to show there.

## A task split into parts

On the **Info** tab of a task split into parts, the **Parts** row counts the closed parts and lists every part with its status, in the order they were filed.
Press the count to fold the list away, and press it again to open it.
Past eight parts, the closed ones fold behind one line you can open.
To open a part's card, click the part, or move to it with the keyboard and press Enter; start it or answer it there.

A task in your backlog whose parts do the work never asks for its own **Start**.
The top of its **Info** tab says what its parts wait on instead, such as "Its last part waits for your Start", and the task closes by itself once its parts close.

## Tags

A task can carry any of its project's tags, such as bug or feature.
You make a project's tags in Settings → Projects; see [Projects](/projects/#tags).

To tag a task, open its **Info** tab and press **Edit tags** on the **Tags** row.
A menu lists the project's tags, and each tick is saved at once.
The **Tags** row shows once the project has tags.
You can also ask your first mate to tag a task.

You can find tasks by tag in three places:

- **Search tasks**, in the Tasks header, shows a row of the project's tags.
  Press a tag to list only the tasks that carry it, **No tag** for the tasks that carry none, or **All tags** for every task again.
- **Group tasks**, beside it, lists your tasks **By tag** instead of **By status**.
  Each tag is a group, folded until you open it.
  A task waiting on you lists first in the group of each tag it carries, and stays listed even while that group is folded.
- The task board has a row of tags of its own, and its **By tag** view counts each tag's tasks by where they stand.

Tags show for one project at a time: the project in focus, or your only project with tags.
To focus on a project, see [Projects](/projects/#focus-on-one-project).

## Steering a crewmate

You can tell a crewmate something three ways:

1. Type under one of its cards, and press **Chat**.
2. Type in the box at the foot of its **Crewmate** tab.
   You can also paste, drop or add pictures and files there, and send them with nothing typed.
   A working crewmate takes your words in while it works; an idle one starts again from them.
   A crewmate doing an independent review takes them in only once its current turn ends; until then its **Activity** tab shows them as waiting to be delivered.
3. Tell your first mate, in the message box.

To stop a crewmate's turn, press **Stop** on its Crewmate tab.
The task stays open, and you can tell it what to do next.

## Rigor

Rigor is how thoroughly work is checked before it reaches you.
It has three levels:

- **Quick**: the checks pass, and little more.
- **Default**: the crewmate shows the change working, with pictures, and runs the tests that matter.
- **Careful**: Default, then an independent review and proof that the change works, before the merge card.

Each project has its own Rigor, in Settings → Projects.
For one task, say how careful to be when you ask, such as "be careful with this one".
On a merge card, **Review carefully** raises that task to Careful.

### When a new review runs

At Careful, the independent review and the proof cover the version they read.
A later push keeps both when its files are the same, such as a push that only rewords, reorders or squashes commits.
The task's **Review** fact then reads "same files as this version".
A push that brings the task up to date with its main branch keeps the code review when the change itself reads the same, and the reviewer judges whether the proof still holds.
A push that rebuilds the change on other approved changes merging with it keeps the code review the same way: only the change's own lines count, and files the project marks as generated are left out.
A push that changes files gets a review of what changed, and the crewmate runs again the checks that change reaches.
Each step between the review and the crewmate reads on the task's **Activity** as one line, such as "Review round 2 at 7551832 found 8 things to fix; the app sent them to the crewmate.", and the words the crewmate was sent stay in its **Crewmate** tab.

### Which model reviews

An independent review runs on a model from another provider than the one that built the change, at the same level, so a second family of models reads it.
When no other provider you signed in to has a model at that level, the review runs on the builder's provider.

Your allowance is the one exception.
When every other provider's model at that level has 10% or less left, or is spending credits, and the builder's provider has a model there with more than 10% left, the review stays on the builder's provider.
Another provider's model whose allowance has not been read yet still takes the review.

The task's **Why this model** says which model reviews and names the one it passed over.

To choose the model yourself, tell your first mate:

- "Review my changes with" and the model's name: your first mate keeps it as a standing direction for later reviews, used while that model can take the review.
- "Move" a review's key "to" a model: your first mate moves that one running review.

## Asking before merging

Each project either asks before merging or merges on its own.
The **Ask before merging** switch in Settings → Projects sets it.
When it is on, finished work waits for your merge card.
When it is off, work that passes the checks may merge without asking you, and you get a card with its story afterwards.
To change it for one task, tell your first mate.

## A step that waits on work

When you ask for something outside your project once work is done, such as closing an issue or posting an update, your first mate files that step as its own task.
It waits on every task that does the work, including parts added later.

- It starts only once each of those tasks has merged its change, or finished with nothing to merge.
- If one of them is dropped, the step does nothing and your first mate tells you.
- If you asked for the step once the work is in a release, it waits until one of your project's tags holds the work; see [Automation](/automation/#when-it-runs).
  Infinitary reads your project's tags itself every 5 minutes, so the step starts soon after a tag holds the work; a project that never tags its releases has nothing for it to wait on.

Infinitary adds no closing words to a merged change, so an issue closes through that step's own task.

## Closing a task

Most tasks close by themselves:

- Merging its change closes the task.
- **Discard** on its merge card drops the work.
- **Done** on a note that answers your question closes it as answered.

You can also close one from its card:

- **Drop task** ends it.
  A crewmate that is working stops, and its unfinished work is kept.
- **Close as done**, on a task that started, says the work is done.

A closed task keeps its record.
Dropped work stays on the board for a week, read only.
