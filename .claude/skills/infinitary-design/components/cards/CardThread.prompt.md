A card is the head of a thread between the captain and the card's author, and the thread is host chrome - never the author's HTML.
The body's sandboxed frame is untouched by it.

**Before the first message** the thread does not exist and nothing is drawn for it.
The card has one field - a pill reading "anything to add?" with the clip inside it at its left end - above the action row, under one `--line-1` hairline after the body, and a quiet **Chat** button at the right edge of the action row, after the default (INF-924, the captain's Approve and build: "i meant always showing the text input. after typing, pressing "chat" or "enter" will send the reply without making a choice. pressing any other choice will send the text along with the choice").
Chat is a ghost button with a speech bubble before its label and ⏎ as its key; it takes no number key, never closes the card, puts the caret in the field when there is nothing to send, and lights (`--accent-dim` fill, `--fg-1` label) once there is.
While notes from Point at or Annotate wait, the same button reads **Send 1 note** or **Send 2 notes** as a small primary button, with no speech bubble or drawn key (Enter in the field still sends), and reads Chat again once none wait (INF-3786): the notes and the field's words still leave together as one reply.
Words selected in the body with Point at off show two small secondary buttons under them, on one `--bg-2` holder with the card shadow: **Copy**, showing the copy key (⌘C, or Ctrl+C off a Mac), then **Annotate**, showing ⏎.
Copy copies the selected words whole and reads **Copied** for a moment; its press leaves the selection and the frame's focus in place.
Annotate opens the note editor on the words.
The empty field's key gives way before it would run into "anything to add?" in a narrow column.
Enter or Chat sends the field as a reply; any other button carries its words with the choice (`ResponseCard.prompt.md`, "The card's one field").
A card with no buttons ends with the field and a lone Chat.
While a file, picture or queued note waits, the choices and a note's own Done, Got it or Close stay lit, and one line at the row's left names what goes with the press ("1 picture and 2 notes go with your choice"); the press that closes an open note editor only queues that note.
The empty field shows Go to the card's reply (⇧⌘L) at its far end on the placeholder's line, as quiet mono text in the placeholder's color, not a keycap; it goes once the field has focus or words, it is hidden from assistive technology, and the field names that key in `aria-keyshortcuts`.
A picture pasted into the field rides with the send the same way the main input does; a chip above the pill previews it.
A refused picture shows the composer's shared notice under the reply field.
The row takes files like the main input (`components/voice/VoiceInput.prompt.md`, "Files"): an "Add files to this reply" icon button inside the field at its left end, as the main input holds it, the row's only control (Point at sits in the card's head, `ResponseCard.prompt.md`, "Point at"), the whole row (chips included, in the foot-of-card and thread-column layouts) as the drop target with an `--accent` inset border, named chips for pictures, text, and other files up to 25 MB, and reference chips ("Stays on this computer") for non-picture files over 25 MB up to 1 GB.
Every card has the field and Chat except the welcome (FI3-1164), whose words send a new person to the message box under it, where a second box on the card was too much.
A card shown while the first mate is down has both too: a reply there waits until the first mate is back, and the card stays until it answers in the thread.

The reply field is the composer's own field (`components/voice/VoiceInput.prompt.md`) at `--text-sm`: one line is a pill `--reply-height` tall, and it grows upward one line at a time to 5 lines inside the card, then scrolls; its radius stays `--reply-radius` (half the pill) at every height.
The clip sits inside it at its left end, centred in the pill as the main input's is.
The keys are the composer's: Enter sends, Shift+Enter or Option+Enter adds a line, Cmd+Enter always sends, Enter inside an open ``` code block adds a line, an Enter that confirms an input-method candidate neither sends nor adds a line, and the shell keys (Ctrl+U, Ctrl+K, Ctrl+W, Ctrl+Y) edit as they do in the task prompt.
Every paste over 20 lines or 2,000 characters becomes the same remove-only file chip as the task prompt, up to four files of 5 MB each.
Files are written only on send; previews and pointers appear as plain words in the thread.
The limit is a reply's 4,000 typed characters (file previews do not count), with the composer's count and refusal: from 80% the mono count ("3,200 / 4,000") sits under the field on the right; over it the count turns `--warn`, Chat is off, Enter does nothing, and "Too long to send.
Trim it, or paste the long part so it goes as a file." sits on the left in `--fg-2`.
A reply that did not send keeps its draft and file chips.
The field keeps the focus through a send, by Enter or by Chat, so the next reply is typed straight away; on send the words and chips clear immediately; while the core takes the reply, the empty field stays read-only and never goes disabled.
When not-typing keys are installed, an unused Escape follows the window's Escape chain and its last action leaves the reply for the shown card, preserving its draft.
Without such keys, Escape stays isolated in the reply as before.
The dictation key records into the reply while it has focus, the only key that passes the reply's isolation: the dictation mark and any voice line hang under the field (`../voice/VoiceInput.prompt.md`, "Dictating into another field"), and Esc while it records abandons the recording and keeps the draft.

**The first sent message opens the thread beside the card**, and the field moves to the thread's foot, the clip still inside it and nothing else on its row.
The card's choices move with it, under the field at the thread's foot, in the same order, with Chat after the default at the row's right edge as on a card alone, so a click on one plainly carries the field's words (the captain: "move that action buttons to the safe place below the reply input box so it's clear that the reply text will be taken by any of the action buttons", and later "i wonder why the chat button is not on the right side of the close button?").
The column is narrower than the card, so there the buttons wrap as one row rather than squeezing their labels: the default and Chat never part, sharing the last line at the trailing edge, and a label never breaks inside a word.
Where no choices come under the field - a card with a secret's masked fields, or a request docked beside a task's browser page - Chat sits alone at the right edge of a row under it.
A settle card's fact strip stays at the card's foot, where its row was, and its line on what the merge does to the task moves with the choices it describes.
A card with a secret's masked fields keeps its choices under them while its thread is open, so Save sits with the fields it sends and never under the thread's plain field; words left in the thread's field still go with a press.
When the thread collapses, the choices go back under the field at the card's foot.
The field keeps its draft, chips and focus across the move, and the card body is the same one, never rebuilt: what the captain did in the body (a preview's state, an open disclosure, scrolling) is still there beside the thread.
A reply never moves the card (INF-770): it stays shown beside its thread whatever waits behind it, the pager and the arrows do not change, and the waiting line says who answers next and the way on.
The card's minus puts the card and its thread away together without answering the question or ending work (`ResponseCard.prompt.md`, "Put aside").

The pair is ONE container, not two (the captain's tweak: "the card and chat should feel like just one single container with a border in between, not two disconnected containers").
One opaque `--bg-2` (`--acrylic-bg`) with no blur (`--acrylic-blur`), one `--line-1` (`--acrylic-border`), one `--radius-l`, one `--acrylic-shadow`, and a single `--line-2` hairline dividing the two columns.
There is no gap between them and no second shadow.
The pair is centred on the window as one object, and it carries the card stack's pager under it exactly as a lone card does.

For card and thread sizing, stage width is the window minus twice the larger expanded rail, so one-sided panels never shift the pair.
Widths: thread `clamp(0.4 × stage, 288px, 360px)`, card `min(requested card width, stage − 32px − thread)` (normally 800px, or 560px for short plain notes).
When that card would fall under 400px the docked panels **fold** - the rails give their width back, the stage becomes the whole window, and the pair is placed again; a 4px `--accent` edge tab at each folded side says the panels are one click away, and clicking one collapses the thread so they return.
Headers of panels the person collapsed stay visible but reserve no card clearance; one the input would stand on steps aside while a card is up (`../voice/VoiceInput.prompt.md`, "Short windows").
A panel folded only because its rail ends above the input reserves clearance as an expanded one does.
So does one held on a header-only rail (`docs/renderer.md`, "The header-only fallback").
The create-your-own-panel slot reserves it as an expanded panel does, so a wide card never covers it.
A maximized card (`ResponseCard.prompt.md`, "Maximize") keeps its open thread as the right column at the same width rule, on a stage that is the room between the open side panels, or the whole window where they fold or none is open, and the card takes the rest; there are no edge tabs while it is maximized.
Only if the pair still does not fit does the thread go **in place** - a segmented control in the card's head (`card` · `thread · N`) swaps the body for the message list - which needs a stage under 720px: out of reach at the window's 960px minimum, and the case in the card overlay's panel on a narrow display or at a large Size.
A line that arrives after the thread's first read, the captain's own reply or its author's answer, turns the control to `thread`.

The thread column, top to bottom: a mono micro-label head (`THREAD` alone, `--text-xs`, `.08em` tracking, uppercase, level with the card's head), the message list, the reply row, and the card's choices at its foot.
The head never repeats the card's author, model or corner: the card beside it already carries them (the captain: "this thread panel should not repeat the task title and model name and the close button, because the attached card already has all of that"), and the card's own minus puts the card and its thread away.
Its one control is **Collapse thread** at the head's right end, a 28px `IconButton` that is never an ×: a 16px rounded square with a panel line on its right and a chevron pointing LEFT, into the card, because the arrow says where the thread goes (Lucide's `panel-right-open` glyph, whose name is the reverse of its meaning here; the captain found arrows the other way round "the opposite of what user would expect").
Its drawn label reads "Collapse thread" with the command's key (⌘\), and it names every key in `aria-keyshortcuts`.
While its author is actively working, the message list ends with the muted mono text `working`, without a crewmate glyph or author prefix; derive this from task activity, never reply-in-flight state.
On a crewmate's card the captain replied under, what the crewmate did last since the captain's newest line follows it on the same row - its task record's Now line, the description it gave the command it runs - in the host line's voice, sans `--fg-3` at `--text-xs`, one line cut with an ellipsis, changing with each command (INF-990 friction 3: "no sign of work" for 41 minutes); before its first command since that line, `working` stands alone.
A crewmate's interim line - one sentence it posts before long work, declared as interim - is an ordinary author message; the captain's reply still waits, so `working` or the waiting line follows it.
While the captain's line is the newest on a crewmate's card and its author is not working, the list ends instead with the waiting line: one sentence in the host line's voice - `--fg-3` at `--text-xs`, body leading, sans, with no who and no accent - saying the reply is saved, what holds it and who goes next, and for a held account the way back ("Saved, not sent yet: your Claude plan's allowance is used up and resets 1:10pm.
It goes to crewmate 7 then, on its own.").
It is derived from the task's state, never a thread message, so it changes or leaves with that state and the card beside it does not change; `working` replaces it while a turn runs.
`working` and the waiting line share one **status line**, the live list's last row, one `--text-xs` body-leading line tall even with nothing in it, so a turn starting or ending never changes the thread's height and never moves the card beside it (the captain on INF-7551: "this causes the card to thrash up and down").
The status line never gives back height it reached while the same card version shows at the same width: a two-line waiting line followed by `working` keeps both lines; a new version, a new width or a window resize starts it again.
A past card's thread keeps no status line.

A message is a two-column grid: a mono `--fg-3` who in a column as wide as the longest of the language's four whos and never under `34px`, then the text at `--text-sm` / `--leading-body` in `--fg-1`, its line breaks kept (`pre-wrap`), with the time trailing in mono `--fg-3` on one line.
The time takes no selection (`user-select: none`), so words copied from a line, by a drag or a triple-click, never end glued to its time.
The who column is the same width on every row, so the words start at one edge, and a long who such as Spanish `tripulante` never runs into them; the width comes from the words themselves, never a count of characters, so it holds in any font and script.
The captain's who takes `--captain`, the author's `--accent`.
A host line - "Changed “Checked”; the question and its choices are unchanged", what the author changed instead of answering - is the whole row in `--fg-3` at one step down, with no accent: it is the app speaking, not a party to the conversation.
The settings a card sent with a captain's reply are never shown as the captain's words (the captain: "captain's message should not visibly show the appended settings value").
Under the captain's words sits one quiet line, collapsed by default: a mono `--fg-3` button at `--text-xs` with a right-pointing caret and "settings · N values", `--fg-2` on hover, the caret turning down when open.
It is a real button with `aria-expanded` and `aria-controls`.
Opened, it shows a boxed panel below it - `--bg-1`, a `--line-1` border, `--radius-s` - labelled "Settings sent with your reply at" its time.
The panel holds readable rows in mono `--text-xs`: the key in `--fg-3`, the value in `--fg-1`, and for a question " · changed" or " · as proposed" in `--fg-3`.
A staged JSON snapshot opens into one row per leaf, keyed by its dotted path; a picked option reads as its label, and words written under a question's Something else row follow in curly quotes.
Where the panel is under 250px wide each key stacks over its value.
The rows scroll past 240px, and a quiet `--fg-3` note closes the panel: "Sent to the author as context.
A reply never approves building."
Opening it near the foot of the list scrolls the panel into view only as far as keeps its own line visible.
The list scrolls, newest at the bottom, and keeps the reader's place: it follows new messages, the working row and the waiting line only while the reader is within 24px of its bottom, and once they scroll up nothing but their own scroll moves it.
At the bottom, new messages taller than the list open at their first line; the reader's own reply always takes the list to its bottom.
While the reader is above the bottom, a jump down floats `--space-2` above the list's bottom edge, centred: a mono `--text-xs` uppercase pill, `--radius-pill`, opaque on `--bg-1`, reading a plain `↓` in `--fg-2` until messages arrive below, then `↓ 1 new` in `--accent` on `--accent-dim`, the pager's "1 new" badge with a down arrow.
It never animates, is a Tab stop with the focus ring, and a press goes to the first new message, or the bottom, cut under reduced motion; it leaves at the bottom.

Nothing in the thread resolves the card.
The footer's buttons stay pinned and enabled while a thread is open and while a reply is in flight; a reply is not an answer to the decision.

**A collapsed thread** goes back into the card (the captain's FI3-1130 plan): the card returns to its lone width, and the field, with its draft, pictures, chips and focus, returns above the card's buttons under the hairline, reading "anything to add?", with Chat back at the row's right edge.
The body is the same one, never rebuilt, and the cut is the move: no tween, as the thread opens.
Between the hairline and the field sits the **latest line**, one button row that opens the thread again:

- who wrote last in a mono column at least 34px wide that grows to fit its who, in the who's own color (`you` in `--captain`, `crew` or `mate` in `--accent`, `app` in `--fg-3`);
- the newest message on one line at `--text-sm` in `--fg-2`, cut with an ellipsis; a host line, or in its place the waiting line's sentence when it applies or the crewmate's Now line while it works on the reply (with no who), is `--fg-3` at `--text-xs`;
- on the right in mono `--text-xs` `--fg-3`, "N messages", or `working` while the author's turn runs;
- a 14px icon ending the row whose chevron points RIGHT, toward where the thread opens (`panel-right-close`).

It is `--radius-s`, transparent, `--bg-3` on hover, and named "Show thread, N messages" (or ", author working").
A click or Enter on it, or ⌘\ ("Show or hide the card's thread", which command search lists), opens the thread; ⌘\ also collapses it.
A focused reply field keeps the focus through either move; otherwise collapsing focuses the latest line and opening focuses the collapse, ringed when a key moved it.
In a narrow window collapsing brings the folded panels back, and opening folds them again.
Any new line - the author's, the app's, or the captain's own reply sent from the collapsed row - opens the thread beside the card again, so nothing written goes unseen; a read that brings nothing new leaves it collapsed.
The collapse is this window's view of this card while it is up, like a dragged width: nothing is saved or sent to the author.

In the app this is `src/renderer/src/cards/CardThread.tsx` (`CardThread`, `ThreadCue` and `LatestLine` for the collapsed cue, styled in `cardThread.css`), with the ladder's arithmetic in `threadGeometry.ts` and the prototype the captain reviewed at `board/thread-prototype.html` of `fm3000-card-close-decision-model-s1`.

A newly born message and a newly appearing working row or waiting line fade in and rise 4px with `--dur-med` / `--ease-out`.
Persisted history is static even if fetched after the initial card paint, and re-pushing or remounting a message does not replay it.
The working row's busy state commits immediately; its removal is a cut, and the status line it leaves keeps its height.
No list-height tween, delay or transition-end listener.
The shared reduced-motion rule disables these entrances, including the drift.

Reply sharing and the 400px folding threshold stay unchanged.
A 750-unit drawing can shrink below its linted 11px size beside a thread; no new reply-folding policy is introduced.

## Revision links

Every revised row keeps its own ordered named-area links immediately below its existing title and timestamp, with no comparison caption.
A row compares its revision with the immediate predecessor, not the last-seen bars.
Links are `--text-sm` in `--fg-2`, underlined, with `--space-1` vertical and `--space-2` horizontal gaps; hover is `--accent`, and keyboard focus uses `--focus-ring`.
Three links show initially, then N more; Show fewer folds that row alone.
A removed count and an unavailable-area notice use the host row's quiet voice, with the notice under its originating row.
Legacy rows say Change links unavailable.

An area link opens ancestor disclosures and scrolls only the card's reading area, leaving `--space-6` of context above its first changed part.
Its destination briefly carries `--accent-dim` and the inset focus ring; reduced motion cuts the scroll.
Keyboard activation focuses the destination and Escape returns to the originating link without closing the card.
Unrelated disclosures, drafts, thread position and choices stay unchanged.
Older links locate their areas in the current card, preferring the surviving changed part and otherwise the same area's heading.
An unavailable or ambiguous area retains its link, says so quietly on activation, and moves nothing.
Whole card covers rewrites or excessive part counts; a reworded line counts as edited in its section, never as new, so a card whose lines were reworded names those sections.
Preview updated covers interactive previews, and Title and Buttons target those actual regions.
Go to the next revised area is in command search without a default shortcut, follows the selected revision's list and defaults to the newest released list.
No incoming revision scrolls the card automatically; a collapsed thread keeps its existing opening control.

## An ended card's line

When its author ends a card the user has seen, the thread opens beside it with one app line, in the app's quiet row: who ended it (`Its crewmate` or `Your first mate`), the reason it gave, and "Nothing on it waits on you.", with its time.
Under it sits a small secondary `Close card` button, a Tab stop, which closes the card as the footer's Close does.
No waiting line follows it, and the line is never saved on the thread: the card's past view reads "Withdrawn by its author".
The line sits among the messages by when the card ended, so a line written after it, such as the one below naming the work the reply started, reads under it.

## The line naming the work a reply started

When the first mate starts work from the user's reply under a card, the thread gets one app line in the quiet row: "Your first mate started INF-12 from your reply here."; for work that waits it says "filed" and adds "It starts when its wait ends."
The task's key is a link to that task, as every key the window draws is.
It is written on an open card, an ended one and a closed one alike, and it stays on the thread, so the past card shows it too.

### Pointing at a card

The canonical annotation behavior is in `docs/card-threads.md`, “Pointing at a card”.
Follow that section for selection, native Copy, focus, queuing, keyboard behavior, highlighting and unavailable views.
