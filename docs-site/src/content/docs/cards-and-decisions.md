---
title: Cards and decisions
description: How your first mate and your crew bring you answers and decisions as cards, and how to answer them.
---

A card is how your first mate or a crewmate brings you something.
It carries one answer, one finding or one decision, with the evidence behind it.
Cards come up in the middle of the window, over your first mate.

## The stack

When more than one card is waiting, they form a stack, and you see one at a time.
A new card arrives without pushing aside the one you are reading.

- **Show the next card**: ⇧⌘] (Ctrl+Shift+] on Linux and Windows).
- **Show the previous card**: ⇧⌘[ (Ctrl+Shift+[ on Linux and Windows).

To find a card directly, open command search with ⌘K (Ctrl+K on Linux and Windows) and type part of its title, project or task key.
Select the card under **Cards** and press Enter to bring it forward, even if you put it aside or your project focus holds it back.
Choose **Go to a card** in command search to list all open cards without typing a filter.

A task with a card waiting for you is listed under Waiting on you in Tasks.
The keys on this page are the standard ones; [Keyboard](/keyboard/) lists every key, for each set of keys you can choose.

## Which project a card is about

A card about a task leads its top line with the task's key, such as `WEB-12`.
Its project part, `WEB`, is brighter than its number, so you can tell which project sent a card at a glance.
Point at the project part, or move to it with Tab, to see the project's name, how many of its tasks wait on you, work now or sit idle, and its repositories when it has more than one.
Point at the number to see the task's summary.
Clicking either part, or pressing Enter on it, opens the task.
A task key in a card's words, in its thread or in the Activity panel splits the same way, and its parts work the same.
A card your first mate writes names no task in its top line. It names the projects of the tasks it acts on or mentions instead, such as `APP · WEB · first mate`, and a count such as `+1` for any projects past the first two.
Point at a project, or move to it with Tab, to see its summary; clicking it opens the task from that project.

## The list

To see every waiting card at once, press **List** in the switch to the left of the card numbers, or ⇧⌘U (Ctrl+Shift+U on Linux and Windows).
The switch has three parts, **List**, **Stack** and **Conversation**, and lights the view you see; ⌥⌘← and ⌥⌘→ show the view on its left or right.
Each card becomes one row, in the same order as the stack, with its kind, its task key, its title and when it arrived; a blue dot marks a card you have not read, and an orange dot marks one whose crewmate is working now (replacing the blue dot while its title stays bright and bold).
Press a row, or move to it with ↑ and ↓ and press Enter, to open its card.
Once you answer or put the card aside, the list comes back with the next card selected; Esc or **List** in the switch returns without answering.
Under the pointer, a row offers **Put aside**, and a note also offers its own check, so you can handle it without opening it.
The minus at the top right of the list's title bar puts every card aside at once, as ⌥⇧⌘M (Ctrl+Alt+Shift+M on Linux and Windows) does, to clear the middle of the window.
Cards you put aside are folded at the foot of the list.
Press **Stack** to go back to one card at a time; the app remembers your choice.

## Notes and decisions

<img class="picture-dark" src="/pictures/window-dark.webp" alt="A decision card in the middle of the window, above the message box: a question with two options, the reply field, and the Decline, Save and defer, and Approve and build buttons." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="A decision card in the middle of the window, above the message box: a question with two options, the reply field, and the Decline, Save and defer, and Approve and build buttons." width="1280" height="720" />

A card is one of two kinds, marked at its top:

- A **Note** tells you something and asks nothing.
  Its one button is **Got it**, or **Done** when reading it closes the task it answers.
- A **Decision** asks you to choose.
  It offers two or three choices, and the one its author recommends is the main button.

Most decisions also have a quiet **Decline** button, to end the card with none of its choices; type in the field below if you want to say why.

## Answering a decision

Press a button to choose.
⌘1 (Ctrl+1 on Linux and Windows) presses the main button, and ⌘2 to ⌘4 the others.

Some cards ask more than one question in their body, beside the part each question is about.
Pick an answer for each, then press a button to send them all together.
Clicking inside the card never sends anything on its own.

- Nothing is picked for you.
  The option its author recommends carries a **Recommended** tag.
- A question you may skip tags that option **Default** instead.
  If you leave the question untouched, your answer is the default.
- A count by the buttons says how many questions still need an answer.
  When the buttons would not fit on one row, the count and **Decline** sit beside the reply field.
- Each question with options ends with **Something else**.
  Pick it and write your own answer in the field that opens.

## The reply field and the thread

Every card has a field under its body that reads "anything to add?", except the welcome.
A reply under a card shown while your first mate is down waits until it is back, and the card stays up until your first mate answers there.

- Type in it and press **Chat** to send a reply without choosing.
- Type in it and press a choice to send your words with that choice.

A reply goes to whoever wrote the card.
On a card Infinitary puts up itself, a reply goes to the crewmate that asked for it, or otherwise to your first mate.
The first reply opens a thread beside the card, and the author answers there.
The field and the card's buttons move to the foot of the thread, with **Chat** still last after the main choice.
When the author changes the card in answer, the card is revised in place, and the thread says so.
To fold the thread back into the card, press ⌘\ (Ctrl+\ on Linux and Windows).

The card stays in its place while its author works on your reply.
A crewmate redraws its card once, when it has finished.

## Pointing at part of a card

To say which part of a card your words are about, point at it.

1. Press **Point at**, the pointer at the top right of the card, before the magnifying glass, or ⇧⌘A (Ctrl+Shift+A on Linux and Windows).
2. Click a part of the card, or move to it with the arrow keys and press Enter.
3. Type a comment, or leave it empty, and press **Queue**.

You can also select words in the card and press **Annotate** under them.
**Copy** sits beside it and copies the selected words whole, as ⌘C does (Ctrl+C on Linux and Windows).
A right-click on selected words in Infinitary's main window opens a menu with **Copy**; in a text field it also has **Cut**, **Paste** and **Select All**.
A web page on a task's Browser tab, an opened picture and the knowledge graph keep their own right-click.

You can also move a cursor through a card's words and select or answer from the keyboard, like Vim's normal and visual modes.
With the Vim or Tmux keys, pressing a move key on a card (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Home or End) shows the cursor where you clicked or at the first words in view, while ↑, ↓ and Space still scroll and carry the cursor along.
With other keys, search commands for **Move a cursor in the card** (or **Select words in the card** to select straight away).
On a decision card, use `{` and `}` with Vim or Tmux (or **Next question** and **Previous question** with other keys) to step between questions and onto the footer buttons past the last one; Space picks an option, Enter picks a radio choice and moves to the next question, `1` to `9` pick an option by number, and `i` or Enter opens a text field to type with Escape returning to the cursor.
From the cursor, press Shift with an arrow (or `v` with Vim or Tmux) to select words, grow the selection with the move keys (`o` swaps its ends under Vim or Tmux), and press Enter to write a note, `y` to copy, or `V` (Shift+V) under Vim or Tmux to point at the whole part.
Escape leaves selection back to the cursor and a second Escape hides the cursor; after you queue a note, the cursor returns to the end of those words.
A strip at the bottom of the window lists the active keys for each mode.

Each note waits in the thread, marked **Not sent**, with **Edit** and **Remove**.
**Point at** turns off after each note, so press it again for the next part.
With two notes waiting, **Chat** reads **Send 2 notes**, and sends them together as one reply.
The card's author reads each note with the part it points at.

### Pointing at a picture

Click a picture on a card to see it larger.
There, press **Point at** to mark a place on it.

- With **Box or spot**, drag a box or press a spot.
- With **Freehand line**, draw one line.
- From the keyboard, the arrow keys move a box, Shift with an arrow sizes it, and Enter writes the note.

Each mark gets a number, and its note waits in the thread with a small copy of the picture.
When you send, the author gets the picture with every mark drawn on it.
A reply carries pictures up to 25 MB together.

## Putting a card aside

Each card has a minus in its corner, **Put aside**.
It hides the card without answering it.
Your picks and anything you typed stay with it.
The card waits under Waiting on you in Tasks, and comes back when its author changes it.
On a decision, the work waiting on that decision stays held until you answer or press **Decline**.

- **Put card aside**: ⇧⌘M (Ctrl+Shift+M on Linux and Windows).
- **Put every card aside or bring them back**: ⌥⇧⌘M (Ctrl+Alt+Shift+M on Linux and Windows).

To bring a card back, click its task in Tasks.

## When a card no longer fits

Each reason you want a card gone has one way:

- **No, none of these**: press **Decline**. The card closes, and its author goes on without those choices.
- **Settled elsewhere**: type where it was settled and press **Decline**. The card closes, and its author reads that work and goes on from it without redoing or undoing it.
- **No longer applies**: type why and press **Decline**. The card closes, and its author drops the question.
- **Not yet**: press **Put aside**. The card hides, and its work still waits on you.
- **Talk it over**: type your words and press **Chat**. The card stays open while its author answers, revises or withdraws it.
- **Seen and done with**: press **Close** on an ended card, or **Got it** on a note. The card leaves your screen and the record stays unchanged.

## Finding words in a card

Press ⌘F (Ctrl+F on Linux and Windows), or the magnifying glass at the card's top, to find words in the card on screen.
Type in the field that opens, and the matches light up as you type.
Capital letters and accents make no difference.
A count such as "2 of 7" says which match you are on.

- **Next match**: Enter or ⌘G (Ctrl+G on Linux and Windows).
- **Previous match**: Shift+Enter or ⇧⌘G (Ctrl+Shift+G on Linux and Windows).
- **Close find**: Escape.

With the Vim or Tmux keys, / opens find on the card on screen, Enter leaves the field for the card with the matches still lit, and N and Shift+N go to the next and the previous match.

It looks through the whole card: its title, its body, its folded sections and its thread.
A folded section opens when the match is inside it.
It works the same in a past card, in [the whole conversation](/the-first-mate/#the-whole-conversation) and on a task's card, except on its Browser tab.

## Links in a card

A web address in a card opens in your default browser when you click it, tap it or press Enter on it.
That includes an address a crewmate wrote as plain words, such as a step that says to open a sign-in page, on your computer and on your iPhone or iPad.
It takes addresses that start with https://, and http:// addresses on your own computer.
A long address wraps inside the card.
An address in a card's thread, in your replies and in the crew's, opens the same way.

## Merge cards

When a change is ready, its crewmate brings a merge card.
It tells the change's story: why, what changed, and what was checked.

**Before and After pictures.**
Each screen the change touches shows how it looked before and how it looks after, side by side.
A new screen shows only After.
Click a picture to see it larger, and to [point at a place on it](#pointing-at-a-picture).
In the larger view, the arrow keys or the arrows at its sides go through every picture on the card, so a screen's Before and After are one key apart.
A demo recording has a play button.

**The risk drawing.**
At the card's top right, a small drawing rates the change on seven things: Blast radius, Behavior, Undo, Evidence, Sensitivity, Novelty and Dependencies.
Each is low, medium or high, and the shape grows toward the higher ones.
Rest on a dot to read the crewmate's reason.
There is no overall score.

**Files to save.**
A change can bring files for you to keep, such as a document it edits or a picture made from it.
Each has a row with **Save**, and nothing reaches your computer until you press it.
When the card's words need the room, two or more files fold to one row that names them, with **Show all** and **Save all**.
A PDF, a recording, a picture or a sound also has **View**, which opens it in the app's own viewer over the window: page or zoom a PDF with the arrow keys and + or -, play a recording with Space, save it from there, and press Esc to close.
A file in the change comes from the version on offer, and the row says when a file was made from an earlier version.

**The buttons.**
**Merge the pull request** merges it, **Review carefully** asks for an independent review first, and **Discard** drops the work.
When the project's host still needs a person's review, the button reads **Merge once approved**: your click is kept, the task waits on the reviewers it names, and the change merges once they approve. If GitHub lets your sign-in merge without the review, the button keeps **Merge the pull request**, the Approval line says your sign-in may merge without it, and your click merges at once.
When a project's merges need a review, its pull request opens as a draft, and the button reads **Send for review**: your click marks it ready for the reviewers the card names, or says who may approve where the host asks no one, and the change merges once approved.
See [Your first task](/your-first-task/) for what each button does while the checks run or after they fail.

## Things only you can do

Sometimes a change needs something after it merges that only you can do, such as updating an app on another computer.
The merge card then lists it after its account of the change, under "After merging, you need to…", with what happens if you wait.
A plan can need such a step too, such as a purchase or a request in your name.
Its card lists it under "Steps only you can do", and once you approve the plan, the parts that need the step wait for it.
A plan split into parts shows "When each part and step starts" as a chart after its own words and questions, with these steps right after it; any other plan lists its steps at the top.
In the chart, each part and step is a bar where it starts, such as when you approve the plan or once an earlier part merges, with a dashed line from each thing it waits for.
Every bar is the same length: the app knows the order parts start in, not how long each takes.
A key under the chart names each mark it draws, and a part's careful review tick sits in that part's row.
When every part and step starts as soon as you approve the plan, the card lists them without the chart, each with its start, its condition and its careful review tick.
A step's card comes only once the crew has finished the work the step needs.

The offer and the step’s own card explain why the crew cannot do the step for you.
After you merge the change or approve the plan, each of these comes back as a card of its own.
Do what it says, then press its button to confirm.
If it did not work, paste what you saw into its field and choose **It failed**, and your first mate arranges a fix.
**Not now** leaves it under Waiting on you in Tasks.
**Decline** says you will not do it: the card closes, the step is dropped, and your first mate hears your no with anything you typed.

## Past cards

A card you answered is kept.
Open its task and choose the **Cards** tab to read it again, with what you chose.
If the card carried files, they appear under it again with **Save** (or **Open** once saved) and **Save all** when they fold, from the card's latest version; nothing is copied until you press them.
A PDF, a recording, a picture or a sound there has **View** as well.
[The whole conversation](/the-first-mate/#the-whole-conversation) lists the cards you answered too, in its **Cards** view.
