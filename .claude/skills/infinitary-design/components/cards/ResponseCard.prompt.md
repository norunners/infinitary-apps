How the first mate communicates: a card, never a chat bubble.
ONE card shape; the chip is derived from what the card is, never declared: `decision` (chip "Decision", accent) has actions and asks the user to choose; `note` (chip "Note", neutral) has none and states a fact; `attention` (chip "Attention", danger) is the app's own card when no agent can act on it - a provider needs sign in, the first mate is out of quota or hit an error, or a crewmate has stayed stuck through a nudge and two unanswered wakes (the stall card: "<task> has been stuck for 1h 20m", with Nudge, Back to backlog and a danger Discard); every attention card has a reply row the first mate answers, and one shown while the first mate is down keeps the reply and stays up until the first mate is back and answers it; plus `record` - a task's record (status pill in the task record card; body `TaskRecord`; never any card actions - its footer is the host's action bar, a lead sentence then Drop task and the one next step, Start / Continue / Show the card, and put in, discard and keep stay on cards).
A card the first mate writes is its own: its head says “first mate”, even when its buttons act on a task, and it names the tasks it is about in its words, where each key is a link.
Before “first mate” its head names the projects of those tasks as project parts, `INF · DOP · first mate`, the first two then `+1` (`../core/TaskKey`, "The card's own key"), so its project reads at a glance as a crewmate card's does.
A card the app writes about a task - a required action, a closing note, a stuck task - names that task after its key.
An independent reviewer's own decision card on its review task carries that review task as `reviewTaskId`, which the host sets; the host draws a “Review finding” badge in `warn` beside the kind badge.
Its foot keeps only the reference of its builder's task beside the buttons - the project, the change, its lines and the rigor level - with no status line states and nothing under them: the checks and the review verdict stay on the merge card, so they never pull the eye from the question.
A working preview is a decision whose body is interactive, not a kind of its own.
An ended card (chip "Ended", neutral) is a card its author ended after the user had seen it: it keeps its place, its body as last seen and its field, and its choices give way to one primary Close on ⌘1, where a note's button sits; the corner minus reads Close too, and its thread ends with the app's line saying who ended it and why (`CardThread.prompt.md`, "An ended card's line").
Every agent card is the head of a thread with its author and carries one field above its buttons, with Chat after them (but the welcome, which takes none, `CardThread.prompt.md`); the thread's own rules are `CardThread.prompt.md`, and a card with a thread open is one column of a single container rather than a surface of its own.
A card whose author ran on a model names it as the model chip (`ModelChip`, `../core/Badge.prompt.md`) right after the meta line: the meta line and the chip share the room between the kind chip and close, and the meta line is the one that gives way (ellipsis); the chip keeps its whole name, never cut and never pushed past close, wrapping inside itself only when the name is longer than all the room there is.
In a narrow card, where the kind chips leave too little room for the key and the whole chip, the meta line moves under the chips as one line that starts at their left edge, while close and the other corner buttons keep the top right, level with the chips.
On that line of its own, a chip that still does not fit after the key and the place moves under them, so the chip never breaks its name letter by letter and nothing in the head is drawn over anything else.
The model rides as its own field, never inside the meta text.
On a first mate-authored card the chip adds that version's known reasoning level, and the short “first mate” author label keeps its width like a task key: the chip wraps rather than hiding who wrote the card.
A crewmate's card from a task sorted as a quick answer wears the Quick answer mark, "Quick answer", right after the kind chip (INF-4344): `<Badge tone="outline">` in the UI face, a quiet outline chip that is never cut short, never a control and no Tab stop, so it says the card is a quick answer and Look deeper gives a fuller one.
The app sets it from the task's recorded kind, never the author and never the card's words; the crewmate's own closing line, beginning "Quick answer.", says what it did not check and what Look deeper adds.
On the phone the same words sit right after the kind label, in the model chip's outline capsule.
A card about a task leads its meta line with that task's key as a quiet key link, then a middle dot, then the meta words (`../core/TaskKey`, "The card's own key"): the key keeps its whole width and is two Tab stops between the kind chip and Maximize, its project part at full strength and its number dim, so the card's project reads at a glance when several projects send cards (`../core/TaskKey`, "Two parts").
The meta words beside it give way.
Resting on the project part opens the project's summary and on the number part the task's, and a click or Enter on either opens the task's record in front of the card, which Hide returns to.
Every card about a task has it the same way, and a card about no task draws none; the key rides as its own field too, never inside the meta text.
A card from a task that runs on another computer names where it runs right after the meta line, in the meta line's voice, "Fix the footer · on Mac mini" (`../devices/RunsOn.prompt.md`).
The place rides as its own field too: the meta line gives way first, and the place keeps its whole words, cut only when they are longer than all the room there is.
A card revised since the captain last saw it says so under its title, in one quiet line - `--font-mono` `--text-xs` `--fg-3`, the meta line's voice, `--space-1` under the title - reading "Revised 14:02 · 2 parts new · 1 removed": the time the shown version was written, then how many of its parts are new since then and how many parts of the version last seen are gone, each clause only when it is not zero.
A part is a paragraph, a list item, a table row, a figure or a question; the app compares the two versions itself and the author marks nothing.
Beside each new part the body draws a change bar: a 2 px `--accent` rule at `--radius-pill`, the part's height, in the margin 8 px left of the body's text, all bars in that one column whatever the part - nothing inside the part changes, so a figure, a table row and a question are marked the same way as a paragraph.
When more than half the parts are new the line reads "Rewritten 14:02" and nothing is marked: marking nearly everything says nothing.
A playable preview (a body with its own style sheet, canvas, or a script outside every figure) gets the line and no bars, since its own code draws it; a figure whose script sits inside it moves within a prose body, which is marked like any other.
Seen means shown on the stage while the window is visible and focused, so revisions that land while the captain is elsewhere accumulate - two unseen revisions are marked as one change from the version last seen - and a card never seen before it was revised is simply new, with no line.
The line and the bars stay until the next revision or until the card leaves; removed parts are only counted, there is no switch to read the previous version, and there is no setting.
The comparison ignores the host's own picture-copy names and the host's fact strip and follow-up rows, which the host rewrites on every call.

### The conversation

The conversation is the one read-only card that reads like a chat, a narrow exception to cards-not-chat for people who still think in threads.
It keeps the Note shell, stack and close behavior; its own treatment is in `Conversation.prompt.md`.
The iPhone and iPad open the same conversation as a sheet with the same two views.

### The unsafe data line

A crewmate's card from an unsafe data reader carries one quiet sentence under the title's lines, after the You asked line (described next) and `--space-2` below it: "This crewmate reads words anyone can write, so a link or request on this card may come from a stranger."
It uses `--font-ui` `--text-xs` `--fg-3`, wraps rather than cuts, and is never a control or a Tab stop.
The app sets it from the task's recorded shape, never the author and never the card's words; the iPhone and iPad draw the same sentence at the end of the head in caption type and the secondary color.

### The You asked line

A card about one of the captain's messages carries the "You asked" line under its title and the revised line, `--space-2` below them, so every card about that message, from a plan to a merge, names what the captain asked (INF-1610).
It reads "You asked · 9:10 AM" in the meta line's voice (`--font-mono` `--text-xs` `--fg-3`), then the captain's words without added quotation marks in regular-weight `--font-ui` `--text-sm` `--fg-2` (INF-1958, D Bubble).
The words sit in the soft grey bubble used above the input: `--fg-1` at 8%, padding 3 px vertically and 10 px horizontally, corners 4/11/11/11 px clockwise from the top left.
On desktop the label and the bubble share one row, the bubble `--space-2` after the label on its baseline; the bubble moves under the label, `--space-1` below it, only when less than 240 px is left beside it, such as after a long "You chose on" label (#627).
The bubble fits its words up to the room it has; a message that was only pictures reads "A picture".
The iPhone and iPad use the same label, unquoted regular-weight words and bubble treatment, with the bubble on its own line under the label: their cards scroll as one page.
The time has no leading zero (1:03 PM, not 01:03 PM), on this line and the revised line.
It is the captain's local time of day, with the date in front when it was not today, as the revised line writes it.
The app draws the line from the saved message the card's task leads to, never from the card's words, and work handed over to another task keeps the first message.
The line says where the card's work came from, nearest first (INF-2326): "You asked" for the captain's message that filed or started it, "You replied on “card title”" for a reply typed under an earlier card, "You chose on “card title”" for their card click, naming the card it was on, with the button's words and anything they wrote, "Run by an automation" for an automation, and "You said" for a message of theirs aimed at that work alone.
When a "You replied on" or "You chose on" line carries its source card's id, the label itself is a quiet underlined link button in the same mono voice (a Tab stop with `--focus-ring` and `--accent` on hover or keyboard focus on desktop, and a tappable label on iPhone and iPad) that brings that source card forward or opens it as a past card.
Only the captain's own words sit in the bubble: an automation's name, and a task's title under "From INF-2081", sit without it in the same `--font-ui` `--text-sm` `--fg-2`, beside the label by the same 240 px rule.
A source on another task adds "· through 3 tasks" to the label, in its voice.
A long message never fills the card: folded, its lines run together and are cut after two lines with an ellipsis.
Only when the words are cut, the bubble itself is the control: click or tap it to open the whole message with its paragraphs as written, and again to fold it; no separate Show all or Show less link is drawn (INF-1963).
On desktop it is a Tab stop with the focus ring, and Enter or Space activates it.
`QuestionBubble` on desktop and `PhoneQuestionBubble` in the native app own the same treatment for the asked line; callers provide the words and expansion state, keeping their own label and time.
The line keeps clear of the risk chart as the title does, and a card about no message of the captain's draws none.

Every card has one top-right leaving control, a neutral Lucide minus after Maximize, that only puts the card away and never ends a task (INF-1879).
The shared `src/shared/cardLeave.ts` table owns each kind’s icon, label, rest words and operation; live cards carry the core’s corner and the window’s own panels read their table row.
Every live note carries one host footer button at the bottom right, the card's only primary, pressed by ⌘1 (INF-2794).
It reads Done when the click will close the task, on the answer note of an active answer task: Done closes its task as answered, and the task record offers the same Done after the note is put away.
It reads Got it otherwise, on a note on an open or finished task, a note with no task and an app notice with no buttons: Got it closes the note, its record keeps it, and an open task's crewmate hears it was read.
The phone draws the same button in the pinned row under the hairline.
Card actions acknowledge before the next paint: while the host accepts a request, the selected Button is pending and the entire action row is disabled.
Embedded body actions use the same request guard.
Acceptance closes the card before background work settles; the durable feed carries the outcome, including refusal reasons.
A close is a receipt for the choice, not proof of success.
See `../core/Button.prompt.md` for pending and inline request-error treatment.
A decision's footer reads left to right: the other choices (secondary; a destructive one such as Discard in `danger`), and the emitter's one default (primary) - the only primary on the card, unless the default is itself destructive, in which case danger wins.
The footer draws the default at the right edge whatever order a card lists its actions in, so a card the app writes itself, such as the stall card's Back to backlog, Discard and Nudge, reads the same as an agent's.
A decision whose author declared no way to say no carries the app's Decline, a quiet (ghost) button first in the footer, to the left of the choices; it answers no to every choice and closes the card like any other choice (INF-3108; merge cards and the app's own cards never carry it).
Every action closes the card: the captain asks for a revision by replying, so there is no Revise or Explain more button, no automatic Later and no Keep button - closing the card is keep.
Keep `--space-3` above the action row so the body and buttons stay distinct.
The choices are one non-wrapping group in a right-aligned wrapping row: when the card is too narrow for one row they move down together, and the default never sits alone on a row.
On a card with its own field (not under an open thread's), when the queue group, Decline and the choices with Chat would not fit one row, the queue group and Decline move into the field's row after the field, `--space-3` apart and vertically centred, keeping their order and keys, and the choices with Chat take the action row alone (#627).
They move only while the field keeps at least 280 px beside them, so the field's row keeps room for words (INF-9039); otherwise the footer wraps as above.
The card decides from each group's own one-row width and the rows' widths, which the move changes none of, so the footer never flips back and forth; Tab still reaches the field, the count, Decline, the choices and Chat in that order.
Each live footer choice shows its direct key inside the button, after its label on the same line, the button six pixels wider than its label alone. ⌘1 is always the default, so a person learns one key for the recommended step; ⌘2 through ⌘4 take the other buttons from the right edge leftward, quiet actions included, and a footer with no default starts ⌘1 at its rightmost button.
The key is quiet mono at `--text-sm` in the button's own text color, set on the label's baseline near the button's right edge; the label moves left to make most of the room, the button widens by six pixels, and its height does not change (`Button.prompt.md`).
A key too long for that room, such as Ctrl+1 on Linux, widens the button only by what it still needs.
A fifth choice has no key.
Notes, past cards and buttons inside the body show none.
The drawn key is hidden from assistive technology; the button names it in `aria-keyshortcuts`.
Hints follow the installed keys and this computer's key words.
Migration 73 removes saved non-closing actions from open cards and returns cards left streaming to ready.
Every remaining footer action closes its card; changes come by reply.
A decision may ask several questions in its body, each inside the section it is about and never gathered in one list at the end, as ordinary named form controls the author presents as it likes (a radio group, checkboxes, a select, a text field; the question worded in its `fieldset`'s `legend`, or a lone field's bound `<label>`; short, stable names and values; radio, checkbox and select questions arriving unpicked - a select opening on an empty `Choose` option - with the recommended input or option marked `data-inf-recommended`, while a text field keeps its prefilled text; `required` on a must-pick, a bound `<label>` per option; `docs/card-authoring.md` "Questions in the body").
A pick never sends anything: the footer's queue group - the first thing in the action row, pushed left (or beside the field, below), `--font-mono` `--text-xs` `--fg-3`, `aria-live="polite"` - counts them on every card, a preview included, as "1 to answer" while a required question lacks an answer, else "2 of 3 picked" (a preview's staged setting counting as picked), then " · 2 defaults" for the skippable questions left untouched (INF-4425) and " · 1 changed" once an answer differs from the proposal, and is absent on a card whose body asks nothing.
When the frame reports reachable questions, the count is a stepper through them, whether the body is a preview or not (INF-3963; `docs/keyboard.md` "Moving between a card's questions"): the count itself is a quiet button, unboxed in the same type, that goes to the next question with no answer, and from two questions on a 24-pixel ghost arrow sits on each side of it, previous to the left and next to the right, drawn with the card pager's stroke.
A pointer's step goes round past either end, brings the question into view with the revision highlight for a moment, and leaves focus where it was; the arrows' rest labels name their keys, ⌘J and ⇧⌘J. Only the default closing choice waits until every required question has an answer: it is muted (`--bg-2`, `--fg-3`, `--line-1`) but focusable, and click or Enter focuses the first unpicked question without sending.
Other closing choices, and a saved card's ghost action, send what there is.
Options marked `data-inf-recommended` get an app-drawn Recommended tag (`--accent`, `--accent-dim`, `--radius-pill`, `--font-mono`, `--text-xs`); a select gets a Recommended label below it, leaving its value untouched.
On a question the captain may skip - not `required`, on any card, a preview included (INF-8777) - the same pill reads Default, the option a skip sends, and a select's label reads "Default:" (INF-4425).
While nothing in that question is picked, written in or changed, its Default radio or checkbox is drawn as a 13-pixel hollow ring in a 1.5px `--accent` stroke (a 3px-radius square for a checkbox); any pick in the question removes it, and a past card shows a skipped question's Default picked, as the answer it sent.
An option marked `data-inf-current`, what the project does now (always offered on a review finding), gets an app-drawn As built tag: the same pill in outline only (`--fg-2` words, a 1px `--line-2` border, no fill), placed before Recommended when one option carries both; a select gets an "As built:" label below it.
A question's tradeoff table, a `<table data-inf-tradeoff>` under its options (`docs/card-authoring.md`, "The tradeoff chart"), is drawn by the app as a chart where each option appears once, as a mark in its option's own words the captain presses to pick it; the option rows it stands for leave view, never drawn twice, and the mark shows the keyboard's focus with `--focus-ring`.
Two headings draw one plane: the first heading up and the second across, a 1.5px `--fg-3` axis on the left and bottom with an arrow and the heading in `--font-mono` `--text-xs` capitals, a 3 by 3 field of 1px dashed `--line-1` cells, and each option a `--bg-1` mark with a 1px `--line-1` border and `--radius-m` in the cell its two levels name, its words wrapping.
Three or more headings draw a small radar on each option: tiles at least 210 pixels wide that wrap to one column in a narrow card, three `--line-1` rings with spokes, the headings in 11-pixel `--font-mono` `--fg-3` capitals, and the option's shape in `--fg-1` over a 20% `--fg-3` fill, the outer ring being high.
The recommended option's shape or mark takes the accent (`--accent` stroke, `--accent-dim` fill or border); the mark's words carry the same As built and Recommended or Default pills as its option, and an 11-pixel ring before them, `--line-2`, fills with `--accent` and the mark's border turns `--accent` while its option is picked.
The table as written folds under the chart, The tradeoff as a table.
A card asking to confirm new wording for something already in force carries a `<figure data-inf-wording>` with the wording in force in `<blockquote data-inf-before>` and the proposed wording in `<blockquote data-inf-after>`, plain text (`docs/card-authoring.md`, "Old and new wording"); the app labels each quote in the `.inf-quote-k` micro label, Current wording and Proposed wording, sets them side by side in columns of at least 20rem, stacked below that, and marks removed words as a `del` struck through on `--danger-dim` and added words as an `ins` on `--ok-dim`, both `--fg-1`.
Every radio group, select and group of two or more checkboxes, a preview's included, ends with the author's own row worded "Something else" and marked `data-inf-write-in` - a select's last option - and never carries the Recommended tag (FI3-1002).
Picking it opens a text field under it, focused: one line growing to three, `--text-sm`, indented to the row's words (full width under a select), placeholder "Say what you want instead", at most 500 characters.
Picking another option hides the field and keeps its words, which are sent only with the row; an empty field is no answer, so a required question's default still waits and its click focuses the field.
What the captain writes there counts as picked and changed, and reaches the author as the captain's own answer.
A question whose options are the only possible answers carries `data-inf-options-only` instead, a mark for the card check that the app does not draw.
Putting a decision away preserves its picks and unsent words without a popover; its picks also come back after a restart.
The frame stylesheet dresses a plain `fieldset` as a hairline `--line-1` box at `--radius-m` with its `legend` in `--fg-1` weight 500, each radio or checkbox label a row with `--space-2` between control and text (`accent-color: --accent`, a checked row's text `--fg-1`), and a `textarea` full width under its label.
Every ready card body is semantic HTML in a sandboxed iframe.
The host owns the chip, title, size control, minimize corner, pager, and footer actions.
Follow the card contract the models read (`CARD_AUTHORING` in `src/core/prompts/cardContract.ts`, mirrored by the readme's Card bodies bullet): a card leads with its answer in one sentence (finished code-work merge cards are the exception: the title alone carries the answer, and the body opens at Why, then What changed, Before and After; `docs/card-authoring.md` owns that loose outline), and an answer that explains how something works, compares options, or shows state, shape or layout is drawn - that sentence, then the figures carrying it.
Each part of an explanation gets its own figure, never one crowded drawing, and a figure carries its own names and numbers, the deciding one at display size.
The open body is the answer, the figures, one sentence beside each, and any questions; the rest - reasons, steps, caveats, a builder's spec, evidence, paths - folds in a `<details>` whose `<summary>` names what is inside.
Figures are free-form and all of SVG renders.
No shape is prescribed.
Give each SVG a `viewBox`, 750 units wide with `width="100%"` when it is full width, or its pixel width when it is smaller so the card only shrinks it; use theme tokens so it follows light and dark, `--accent` for the single most-current or lit element within each figure - one accent per figure, not one per card - non-accent tokens for everything else it draws, and `--ok`, `--warn`, or `--danger` only for real state.
A picture never reaches past the body's width; one that would stand taller than 360 px shrinks to fit 360 px, whole, letterboxed on `--bg-1` - never cropped.
Several in a `figure.inf-pictures` are a group, lead and strip: the first leads, the rest are 88 x 60 thumbnails cropped to their top, five shown and a mono `+N` tile for the rest, the `figcaption` under them; the frame stylesheet draws all of it, so a group of the body's own `data:` pictures looks the same.
A click on any picture, or on a group's `+N` tile, opens the picture viewer over the window, paging every picture of the card (`PictureViewer.prompt.md`).

**A demo.**
A `figure[data-inf-demo]` is a recording of the app being used, where the motion is the point: a body shows only its poster, a still from the recording, sized like any picture, with its `figcaption` under it.
Between the two the frame draws one Play button: `Play · 12 s` with a small play triangle before it, in the body's own button look (`--text-sm` in `--fg-1`, a `--line-2` border, `--radius-m`) on `--bg-2`, `--space-2` under the poster, at its content's width, with the body's focus ring.
Its name says the length in words: "Play the demo, 12 seconds".
A demo that keeps its sound - only one about something that needs to be heard - says so before the press: `Play · 12 s · sound`, named "Play the demo with sound, 12 seconds".
The button opens the viewer playing the recording; the poster, as a picture would, opens the viewer resting on the poster.
Nothing in the body moves: the recording plays only in the viewer, and only on that press.
A GIF demo, the fallback when no MP4 could be made, shows the same poster and the same Play button; the GIF itself never loads in the body.
A card carrying a settle effect or a validated review shows the host-rendered `.inf-facts` strip that the body never repeats: the card's foot (INF-3709's plan, after the captain found eleven equal cells beside the buttons too much, with no arrangement).
The foot is at most three parts, each the card's full width: the status line, what needs the captain, and the buttons row.
The status line holds one state per fact the task has - Checks, each requested run, Batch check, Review, Override - each a `StatusDot`-language mark, its label and its words on one line, in `--text-sm`.
The states are sorted failing, warning, running or waiting, passed, so what needs the captain reads first; a failing or warning state is `--fg-1` at medium weight, and the rest are `--fg-2`.
A state says one word in the open (`passed`, `failed`, `running for 15m`, `findings`), with how long ago finished checks finished in `--fg-3` (`· 5m ago`); words that say the whole state stand without a label (`No checks`).
Check counts, how long the checks took, when they started and were read, a review's version and risk, and the batch's words while nothing is wrong wait for rest: the pointer's rest shows them, and a state with such words is a Tab stop that draws the focus ring and shows the same words on a `--text-xs` `--fg-3` line under the states while it holds focus.
At the line's far end stands the reference in quiet mono (`--font-mono`, `--text-xs`, `--fg-3`): the project, the pull request link, the change's lines as `+316 −13`, and the rigor level only when it is not Default (`Careful care`).
The reference wraps under the states as a whole when the card is narrow.
The foot names no model and no computer: the card's top line shows both.
What needs the captain stands under the status line in body color, and only under a state that is not passing.
A batch check that failed or paused says its batch's own words there, wrapped whole, followed by its link, "Open the run"; checks the app could not read say why there.
A failed reading adds a quiet, full-width disclosure row per failed check: the crewmate's recorded verdict first in `--fg-1`, then the check's name in mono `--text-xs` `--fg-3`, on one line with the name cut by an ellipsis, so no verdict breaks inside a word at any card width; the whole name and the evidence, in `--fg-2`, are one click or Enter deeper.
The row preserves the reader's open state during time refreshes, and resets when its version or evidence changes.
Unknown or undiagnosed causes say so, and a suspected intermittent failure never reads as proven.
A check recorded failed at this version that the newest reading no longer shows failing gets no row.
A change that merges in a batch keeps its place in the batch out of the Checks state, which counts only the change's own checks (INF-3208).
Each requested run the app watches for the version on offer, such as a phone check, gets a state of its own named by the run, saying `queued for 1h 27m` or `running for 5m` linked to the run's page; its dot is idle while queued and running while running (INF-3220).
The batch check gets no verdict row, and no Merge anyway stands beside a failed batch check, since no checks override passes a batch.
Its states carry the same state dot and words as the task's own fact strip on its record and its crew summary (`../now/NowPanel.prompt.md`, Shared task facts), and its pull request link is every pull request link's: `--accent`, underlined only while the pointer rests on it (`TaskRecord.prompt.md`, "Pull request links").
A batched change has no pull request of its own; its branch's name links its compare page where the project lives the same way (INF-4196).
The strip draws in a frame of its own across the card's foot, above the buttons, so it stays in view however long the body is; its hairline shows only where it follows a body, on a past card.
The buttons row starts with the line on what the merge does to the task, "Merging closes this task" or "The task continues after this merge", in `--text-sm` `--fg-2` at its left end, beside the buttons it describes; it takes a line above them when the row is too narrow, and on a past card and the phone it is the strip's last line.
The merge card's merge says what a click does and follows its actual check hold (captain INF-1555 F12).
It reads "Merge the pull request" when its checks pass ("Merge in the next batch" on a batched project, where the click puts the change in line for its next batch, INF-4196), "Merge when checks pass" while its checks are pending or unreadable, and "Merge after fixing errors" when its checks fail (captain INF-1555 F20).
The merge offer itself expresses the crew's judgment that the work is ready; its separate captain click authorizes the merge and can keep that approval while checks hold it.
While the captain's override passes the checks at the card's version, it reads "Merge the pull request" (or "Merge in the next batch") whatever the checks read, because a click then merges at once (INF-756).
A card whose click keeps nothing, such as a first mate's, keeps its words.
The click takes the card away and nothing takes its place (INF-2913): Activity's one line says what the merge waits for, and a card comes back only when a stopped merge needs the captain's choice.

**The risk chart.**
A crewmate's merge card carries its risk as a radar the app draws at the card's top right, level with the title's top and flush with its content edge (FI3-1127's plan; the app's `docs/card-authoring.md`, "The risk chart").
The story note of a task that merges on its own carries it the same way, with the merge card's fact strip above Chat, and opens with its merge line in an `inf-panel` that keeps clear of the chart (INF-1219).
It is 128 px tall - from the title's top through What changed when each section has one line - and as wide as its labels need, 216 px for the seven names, with rings 80 px across; the box keeps each label's width at its axis end, so a label on the outer ring never leaves it.
Seven axes run clockwise from the top: Blast radius, Behavior, Undo, Evidence, Sensitivity, Novelty, Dependencies.
Three faint rings and the axes are `--line-1`; the shape of the seven levels is filled `--accent-dim` and stroked `--accent` at 1.25, and answers to nothing; each vertex is a 4 px dot in its own level's color from the checks - low `--ok`, medium `--warn`, high `--danger` - with a 1.5 `--bg-2` ring.
No word sums it up: no overall level on the chart, the strip, the record or the feed.
The title and the revised line give way by the chart's width plus `--space-4`; the body's first lines flow around its lower part, and from the body's third heading on - Before, After and below - everything clears it and takes the body's whole width.
It scrolls away with the top of the body, clipped at the title's top.
Each dot is a target of its own with a 20 px hit circle and a Tab stop, in the axes' order, right after close, drawing the focus ring.
Resting on a dot, or focusing it, grows it to 6 px, lights its label on the outer ring (`--font-mono` `--text-xs` `--fg-1`; hidden otherwise) and opens its note: 236 px of `--bg-2` with a `--line-1` hairline, `--radius-m`, `--shadow-2`, `--space-2` `--space-3` padding, 10 px left of the chart and level with the dot, never rising more than 8 px above the chart.
The note's title row reads in `--fg-1`: the dimension at weight 500, then its level in words after a `·`.
The crewmate's one line sits `--space-2` under it in `--fg-2`, so the two read as separate parts.
Leaving, Esc (which closes nothing else) or a scroll of the body closes it; a dot reached by the keyboard while the body is scrolled brings the chart back.
A past card draws the chart its version had, at its title's top right.

**Files for the captain.**
A crewmate's card may carry files for the captain - a form to fill in, a document to attach and send.
Each is one row of host chrome in the same place and style as a live attachment, above it when a card has both: the micro label `FILE`, the file's own name in mono `--fg-1` (`BIR_FORM_USA_filled.docx`), then in `--fg-3` its size after `·` (`48 KB`), then, pushed right, a small `secondary` Button `Save`.
On a merge card each row then says where its file came from, in `--fg-2` after `·`: `in the change`, `made from this version` or `made from an earlier version`; the rows come from the change's story, never from the card's own files.
The name gives way with an ellipsis and the whole name on hover; the button never does.
When the file's own bytes say it is a PDF, a recording, a picture or a sound the viewer draws, a small `ghost` Button `View` sits before `Save` and opens it in the app's file viewer (`FileViewer.prompt.md`); every other row keeps `Save` alone.
`Save` is reached with Tab like every button and draws the focus ring.
While it saves, the button reads `Saving` and is off; once saved, the line after the size reads `· saved in Downloads as <name>`, the name the file took there, and the same focused button becomes `Open`.
`Open` opens the saved file on this computer and stays across restarts.
If the file is gone, the line says to save it again and the button returns to `Save`; if the system cannot open it, the line says it is shown in its folder.
When the file cannot be saved, the line reads why in `--fg-2` instead, one line with an ellipsis and the whole sentence on hover, until the next click.
A click saves into Downloads on the computer whose window was clicked and is never a card action: it runs no effect, answers nothing, stays enabled while the card's buttons wait on a request, and the body's script can neither see nor press it.
In a card whose body would scroll with its file rows whole, two or more files fold to one row so they never squeeze the body (#627): the micro label `FILE`, the count in `--fg-1` (`3 files`), then in `--fg-3` the total size after `·` (`7 KB`), then after `·` the files' names in mono `--fg-2` as one list in the app's language (`issue-380-notes.txt, issue-597-notes.txt, issue-614-notes.txt`), cut with an ellipsis and the whole list on hover, then, pushed right, `Show all` and `Save all` as on the counting row below.
`Show all` opens every row as below and `Show fewer` folds back to the one row; one file keeps its own row.
The card decides from the body's own content height against the room the body would have with the rows whole and the card grown to its cap, so the fold never unfolds itself; it decides again when the window, the body or its revision changes.
In a card whose body fits, with five or more files the rows fold so they never squeeze the body: the first three in the crewmate's order, then one counting row in the same style - the micro label `FILE`, the count in `--fg-1` (`13 more files`), then in `--fg-3` their total size after `·` (`10.7 MB`), then, pushed right, a small `ghost` Button `Show all` and a small `secondary` Button `Save all`; folded, the strip is never taller than four rows.
`Show all` opens every row in a list that scrolls after six rows; the counting row stays below it reading every file (`16 files · 14.8 MB`) with `Show fewer` and `Save all`, and the focus stays on the toggle; one to four files show whole, with no counting row.
`Save all` saves every file into one new folder in Downloads named for the task; while it saves it reads `Saving` and is off; once saved the line reads `saved in Downloads in the folder <name>` in place of the count, the whole line on hover, and when a file could not be saved the line reads how many were saved and which file was not, and why, in `--fg-2`.
After `Save all`, each saved row reads `saved in the folder <folder>` with `Open`, and the counting row offers `Open folder`.
Rows that were not saved still offer `Save`.
On the phone each file is the same row with `Open` in place of `Save`, folding the same way with no `Save all`: while it reads, the line reads `1.2 MB of 3.4 MB` with a progress bar under the row and `Cancel` in place of `Open`, and a failure keeps the name and size and reads its words on a line under them in `--fg-1`; folded, a file still opening keeps its row; the file then shows in the system viewer, with Share.
A past card draws the same rows from the card's latest version, on the desktop and the phone.

**A refused press.**
When the app refuses a button's press, its reason reads in `--danger` at `--text-sm` with `role="alert"` at the top of the strip of host chrome between the body and the action row (below), so it stays in view beside the buttons however far the body is scrolled.
The card keeps its buttons; a card with no body (`bare`) reads it in place of the body.

**A live attachment.**
A card may carry one live thing the app owns and its author labels: a crewmate's door to its task's own browser (`TaskBrowser.prompt.md`, "From a card"), which may open a page from its task's project, such as a finished game's `Play`.
It is a strip of host chrome between the body and the action row, on a decision and a note alike: a `--line-1` hairline above it, `--space-2` above and below, 16 px at its sides like the action row, `--text-xs`.
It reads the micro label `BROWSER`, then the line - the site in mono `--fg-1` (`localhost:5173`), then in `--fg-3` who is driving or what stopped it after `·`, the same words as the record's Browser line - then, pushed right, the author's label as a small `secondary` Button: `Try it`, `View search`, `View booking`.
The line is one line and gives way with an ellipsis; the button never does.
When the browser the card was emitted with has stopped and a newer one took its place, or Infinitary has quit since, the line reads `this card's browser has stopped` with no site, and the button still opens the view, which says the same.
A click opens the task's browser view at the front of the stack; the card stays behind it, unanswered, with its buttons, its answers and its merge as they were, and its author is told nothing.
When the task's browser has stopped and may be opened again, the click also opens it again, as the view's Open again would (`TaskBrowser.prompt.md`, "From a card"); when nothing answers at its page, its author is woken once ("When nothing answers").
It is navigation, never a card action: it runs no effect, the body's script can neither see nor press it, it stays enabled while the card's buttons wait on a request, and a past card does not draw it.
A browser button may instead open a page from the task's project, such as a finished game's `Play`: the same strip, the micro label `BROWSER`, then the file's path in mono `--fg-1` (`index.html`) and in `--fg-3` `· opens in this task's browser`, then the author's label as the small `secondary` Button.
It needs no browser open when the card goes up, and it stays on a note whose task has closed.
A click opens the task's browser view at the front of the stack with that page loaded and the captain already in control (`TaskBrowser.prompt.md`, "A page from the project"); the card stays behind it as it was, unanswered, its author told nothing.
When the app does not open it - the file is not in the project yet, its path goes through a link, the project is gone - the line reads why in `--fg-2` instead, one line with an ellipsis and the whole sentence on hover, until the next click.
A crewmate's card that asks the captain to take over its browser (`TaskBrowser.prompt.md`, "Asking for help") is an ordinary decision whose body names the site and why, with one action such as `Open browser and sign in` that opens the view with the captain taking control, and one such as `Leave waiting`; its strip is always drawn, with no button: that action is the card's one way into the browser.
When the browser's computer keeps the captain's sign-in for the card's site and the browser may not use it yet, the host adds `Use my <site> sign-in` as the card's default, last in the row, and the crewmate's open-browser action reads `Sign in myself` beside it (`TaskBrowser.prompt.md`, "Signed-in sites").
A final payment is asked the same way, on a review card (`TaskBrowser.prompt.md`, "A final submission"): its title is the step and the amount on the site, `Ready to pay €312.00 on aurora.example`; its body leads with one sentence, then a two-column table of what the captain commits to - route, dates with time zones, passenger, seller, total and currency, baggage, fare rules, still uncertain - with the change since the captain's last choice in a `<mark>`; its actions are `Stop here` and `Open browser and pay`, the default.
When the site never confirms, the crewmate's decision says the outcome is unknown and that it did not pay again, with `Treat as not booked` and `Open browser and check`, the default; its strip is the same request strip.
While that request stands the strip is attention: `--warn-dim` behind it with `--radius-m`, `--space-2` inside it, and the line reads `paused for your help`; while the captain has control it is the captain's violet (`--captain-dim`) and reads `you have control`.
The card's open-browser action does not answer it: the card docks beside the page while the captain has control (`TaskBrowser.prompt.md`, "The request beside the page"), and the captain's Return control takes it down, as it does when the captain took the browser from the task's record, so the captain never comes back to a request the captain has already answered.
**A sound strip.**
A card body may carry sound clips (`docs/card-authoring.md`, "Sound clips"): in the body each is its figure with a Listen button the bridge draws at its start, the demo Play button's look with the clip's length (`Listen · 2:10`), above the author's caption; a surface that plays no sound draws no button.
A press plays the clip in a strip of host chrome in the live attachment's place and style, above any file rows: the micro label `SOUND`, a 28 px icon Button for Play, Pause or Replay, the caption in `--fg-2` that gives way with an ellipsis and the whole caption on hover, a seek slider in `--accent` that takes the rest, and the time in mono `--fg-3` (`0:42 / 2:10`).
The slider moves five seconds an arrow press; the button reads Play, Pause or Replay like the picture viewer's and carries the `cards.sound` key hint.
One sound plays in the whole window, at normal speed: a new press replaces the strip, it keeps playing while the window is hidden, and the strip goes when its card leaves the front, which stops it.
A clip that cannot be played turns the time into `This sound could not be played.` and switches the controls off.
A past card does not draw the strip.
At the end of the body on a card whose button merges, the host draws "Filed while working on this" (`.inf-followups`): one row per open follow-up filed from the task - key in `--font-mono`, title cut with an ellipsis, and one word at the end, which moves to a line of its own under the title when the card is too narrow to keep the title 8em wide beside it (must close first in `--warn` with the warning mark, starts once this merges, “after this merges, waits for your Start” for an on-request one, working, queued, backlog), the full sentence on hover, followed for a crew filing by the first mate's verdict or that the first mate has not looked at it yet.
In the body of a plan card that declares parts, after the plan's own words and questions and before its trailing folded sections, the host draws "When each part and step starts" (`.inf-plan-parts`, `planPartsStrip`): a `--line-1` / `--radius-m` panel with that micro label in `--fg-3`, then a chart whose rows touch, split by `--line-1` rules, each in three columns shared through a subgrid.
The first column holds a part's number in mono `--fg-3`, or "You" in `--captain` for a step; the second its title in `--fg-1` at weight 500, and in `--text-sm` `--fg-2` the moment it starts (when the captain approves the plan, after one need, or after all of a short list of them, an outside event the part waits for counting as one in its own words), "Only if you choose" its condition's option words, "Plans first" for a part that plans, and the part's careful review tick ("Build part 2 with a careful review", an ordinary option row in `--text-sm` `--fg-2`, ticked and tagged for a part its planner recommends, the planner's reason under it in `--fg-3`), or, for a step, when its card asks the captain; an outside event or existing task a part waits on gets a row of its own in `--fg-3`.
The third is the track, hidden from screen readers: a 1 px `--accent` line where the captain approves, labeled "You approve" in `--text-xs` `--accent` above the first row, a 10 px bar of one length on `--bg-3` with a `--line-2` border where the row starts (a step's on `--captain-dim` with a `--captain` border, a part with a condition dashed), a 2 px `--fg-2` tick partway along a bar another part starts at the approval of, a 10 px `--fg-2` diamond for an outside wait, and 1 px dashed `--fg-3` lines from where each wait clears down and across to the bar it starts.
Positions are percentages on logical sides, so a right-to-left language mirrors the chart.
Under the rows a `--text-xs` `--fg-3` key (`.inf-gantt-key`) names only the marks the chart draws, each beside a small copy of its mark: "Waits for" by a dashed line, "Approved to merge" by the tick, "Only if you choose it" by a dashed bar, "Outside the plan" by the diamond.
Under the key a `--text-xs` `--fg-3` line says every bar is drawn the same length.
When every part and step starts as the captain approves, the bars would all start at one place, so the host draws no track, key or bar note: the rows sit in a plain list of two columns, the number and the words, `--space-2` apart with no rules between them, and an existing task already done gets no row of its own.
Each line is a saved fact, so the Mac and the phone word it in their own language.
Right after it, the plan's steps only the captain can do sit in their own `--line-1` / `--radius-m` panel (`.inf-plan-steps`) under "Steps only you can do" in `--warn`, each step's title and target in `--fg-1`, its consequence in `--fg-2`, and under it, when the step names one, its “Why only you” line in `--fg-2`.
At the end of the body on a card whose button sends something where the project lives, the host draws what the click sends, once (`.inf-call`): a `--line-1` / `--radius-m` panel with the `h6` micro label naming where it goes, the call in `--font-mono`, and one `--text-sm` line in `--fg-3`.
For a merge past the branch rules it reads the pull request, its version and squash, then one row per rule it may skip with its rule set in `--fg-3` and one `--warn` row per failed check, and the host names the button `Merge, skipping the rules`; the author's `Not now` stays beside it.
For a write a crewmate asks to send (`request_write`) it reads the method and path, then the JSON body in a `pre` on `--bg-1` with `--radius-s`, at most 240 px tall and scrolled inside, and the host names the button `Send it to GitHub` after the host's own name, or `Submit feedback` for a `/feedback` draft; the author's `Not now` stays beside it.
A crewmate's single integration ask that offers Allow for this task leads with its answer beside the footer: a label grid (`dl.inf-grants`) names the Project in mono, the Request in plain words with the path inside the project in mono (“Add or change contents/total.txt”), and the Crewmate’s reason; the exact call, the action's description and the sign-in line sit in a closed native disclosure under the Request, “The whole request” (`details.inf-grants-more`), so no method name or request text shows until it opens.
Under the grid a two-column legend (`dl.inf-asks-buttons`) gives each yes one line on how far it reaches, in the order of a change card's keys (⌘1 to ⌘3) - Only this time, Allow for this task, Always allow here (Always allow where the card keeps the whole action; none where it offers no lasting yes) - and one muted line (`.inf-grants-note`) names what the task's yes leaves asking, such as “Deleting anything in it still asks.”
The title names the kind of change (“Allow a change on GitHub?”, “Allow a removal on GitHub?”).
When one card lists several integration asks of a task to one connection, each ask is a row (`.inf-ask`): its number in mono `--fg-3`, the action name, a `--accent-dim` tag when it joined while the card waited, a 3 px `--ok` bar on the row's left, and on the right an Allow checkbox, ticked as the card comes: a selection reads positive, and no state word repeats what the box says.
Under the head sit the input on `--bg-0` with `--radius-s`, a flat object one field per line with its name in `--fg-3`, and the crewmate's reason in `--text-sm` `--fg-2`.
An unticked row loses its bar and fill and its name, input and reason are struck through at reduced opacity; a tally under the rows reads how many of them are ticked to run on the click, and a two-column legend says what each button does to the rows.
When every row offers Allow for this task, the single ask's muted line (`.inf-grants-note`) follows the legend and names what the task's yes leaves asking.
That legend is the choice line, which also closes a Secrets use card: it sits at the end of the body, where only short muted notes follow it, such as the task yes's line on what still asks or the line saying calls run oldest first; each button's name is `--fg-1` weight 500 and its reach `--text-sm` `--fg-2`, such as Secrets' “This run”; a button that only says no or does what its label already says has no line, and the lines follow the footer's order right to left, so the default comes first.
A crewmate's rows asked ahead of its calls sit on a card of their own, titled with the connection (“Allow this task to use GitHub?”), in the same label grid (`dl.inf-grants`): the Crewmate’s reason once when every row shares it, then “The job needs” over the rows (`ol.inf-asks`).
Each row is an `.inf-ask` whose line says in the task yes's own words what its yes covers (“Any add or change in octo/meterlab”), the project in mono, with the joined tag and the ticked Allow box as above; a row of a different reason carries its own in `.inf-ask-why`, and the example request folds in a closed native disclosure, “The example request”.
A row that removes something (`.inf-ask-removes`) takes a `--warn` bar and a `--warn` line in place of the `--ok` bar, so a deletion stands out before the click.
The card has no tally and no legend: its one muted line (`.inf-grants-note`) says the yes covers the ticked lines until the task closes and anything else still asks, and its buttons are Not now and Allow for this task.
A live validation gap decision ends in the same `.inf-call` panel, without a heading: its micro label reads “<approval button label> lets this go ahead without live proof of”, followed by the scenario in the call line.
The muted line reads “This version and later ones while this gap stays the same.
It records no live pass and merges nothing.”
A closed native disclosure, “The recorded gap”, holds Version, Missing, Why it cannot run, Tried instead and Ways to close it.
Each alternative and each way to close is its own list item, with record labels in the micro-label style and the version in mono.
The disclosure is reachable by Tab and toggles with Enter or Space using the frame's existing focus ring.
The Validation action panel for approving effects stays unchanged and fully open.
A body's own inline script may add behavior (a canvas, a toggle, a figure that moves on a press, `components/viz/Viz.prompt.md` Motion) but loads nothing; if it stops answering, the body becomes one `--fg-3` / `--text-sm` line, "This card stopped responding.", with a `secondary` `sm` Retry Button on the same row - no icon, no danger color, chrome unchanged.
A card defaults to wide (800 px).
Only a text-only body under 600 visible characters stays regular (560 px): paragraphs, lists, headings, links and folded details, with no drawing, picture, table, code block or question.
Full stays the stage up to 1040.
Width is decided from the resolved author's body on every emit and revision, excluding host facts.
Stored `regular` means short and plain; absent width means default-wide; explicit `wide` or `full` means content-required room.
Existing cards with no width become default-wide until revised.
A table of 4+ columns, a `<pre>` line over 60 characters, a picture 900 px or wider, a picture group or a preview requires wide; a picture 1,600 px or wider or a table of 6+ columns requires full.
Author hints only widen.
Settings → Appearance adds a Default card size row after Size, using GroupedPills: Usual, Wide, Full and Maximized.
Usual is the initial choice and keeps the content-based sizes above.
Wide and Full set a minimum opening width of 800 and 1040 px respectively, without narrowing content-required cards; available room still bounds them, and the captain's edge drag overrides them.
Maximized opens each card brought forward in the existing maximized view; Restore, Escape and Go to the main message still restore that visit, without changing the saved choice.
A Keep cards maximized row follows it, a Switch, off by default: "After you maximize a card, every card stays maximized until you restore one."
With it on, a maximize or restore (Restore or Escape) carries to every card brought forward, including those already in the stack, and lasts through a restart; Go to the main message still restores only that visit, and an edge drag stays on its own card.
The setting belongs to this computer's persisted appearance, including on a computer controlling another computer's first mate.
Each card keeps its own width while paging.
A default-wide card gives way to docked panels, taking available room up to 800; panels fold only below 560 px of available room.
Regular cards fold panels when the stage cannot keep their requested width, including a drag of 560 px or less (FI3-489); folding is temporary and never changes saved panel choices.
The prompt remains 560 px.
The captain drags either edge, 480 to full, and the card grows from its centre by twice the pointer's travel; the drag holds while the card is up and through its revisions, and a double click returns the decided width.
Each edge is a 12 px `role="separator"` strip ("Resize card", arrow keys move 16 px, Home and End to the ends, Enter returns the decided width) whose grip - a 4 x 32 `--accent` pill, `--radius-pill` - shows only while the edge is hovered, held or focused.
A lone card stays centred on the window, reserving equal clearance on both sides from the larger expanded rail.
Collapsed panel headers reserve no card width, except a panel folded only because its rail ends above the input, which reserves it as an expanded one does; one the input would stand on steps aside while a card is up (`../voice/VoiceInput.prompt.md`, "Short windows").
A header-only rail's held panels reserve it the same way (`docs/renderer.md`, "The header-only fallback").
When the docked stage cannot give a content-required or dragged card wider than regular 720 px (or what it asks, if less) and a dock is occupied, the docks fold as they do for a thread and unfold when the card leaves.
A lone card offers the Show panels edge tabs only when returning the card to regular would unfold the docks; otherwise it keeps its width without offering a dead action.
A tab click returns the lone card to regular.
Replacement width and rail folding resolve immediately before the body is born; width is never tweened.
A drag follows the pointer, and a resized window or dock is followed at once.
Only the presentation shell height interpolates on replacement after initialized first draw; its intrinsic iframe height stays immediate and independent.
Height: a card is at most the stage's room for it, and only its reading space gives way to a short window.
Before the body scrolls, the chrome takes its compact form: two or more files fold to one named row, and the count and Decline sit beside the field when the buttons would need two rows (#627).
The body shrinks and scrolls first; when even the title and the body's box no longer fit together, the title scrolls up out of the body's way, so the head with close, the attachment, the action row and the reply row are never cut.
The body's 12 px of air above its words sits outside its scroller, so a scrolled line stops 12 px under the line above it (the title, the revised line, the You asked line) and is never cut flush against it; while the body is scrolled from its top, its top 12 px fade from transparent, and while the title has scrolled up under the head, the card's reading area fades its top 12 px the same way.
The focused body drops the fade so its inset ring draws whole.
The body keeps 12 px of air under its last line.
A card too short even for those scrolls as a whole rather than cutting them.
Inside the body, prose (paragraphs, lists, headings, captions, summaries) keeps a 66-character measure in any width while tables, code, picture groups and figures take the room, and a `width="100%"` drawing is capped at its own viewBox units, so a 750-unit figure draws 1:1 in a wide card rather than growing with it.
The body's document carries `data-width` (`regular`, `wide`, `full`) for the size it is shown at.

**Point at.**
A card that takes a reply carries Point at first in its head's corner, before the magnifying glass, Maximize and the minus: an `IconButton` with the outline pointer arrow, labelled `Point at` with its installed key hint (default ⇧⌘A) on rest, and no native tooltip (`docs/card-threads.md`, "Pointing at a card").
It joins the head's other tools for the card's body, so the field's row keeps the room for words (the captain's ask, INF-9039).
While it is on, its face fills `--accent-dim` and its arrow turns `--accent`; it is off, with the same look as any off icon button, while a reply sends.
It stays while the find field is open, and keyboard focus comes back to it after Queue, Remove or a press outside a note's editor.
It shows wherever the card's field does: on a card alone, with its thread open beside it, in the in-place thread, where a press first turns the control back to the card, and on an ended card still taking a reply.
A request docked beside a task's browser page draws no corner, and Point at sits alone at its head's top right.
A card with a secret's masked fields has no field under them until its thread opens, and Point at with it.

**Find in this card.**
A card, a past card, a task's record and its Crewmate tab carry a magnifying glass just before Maximize: an `IconButton` with the app's search icon (Lucide `search`), labelled `Find in this card`, with its installed key hint (default ⌘F); a panel's card and a task's Browser tab carry none; the conversation carries one, which finds words in the rounds it has read.
Pressed, or on ⌘F, the head's meta line, the task's key and the model chip give their place to a find field: the search icon, the words, a count such as `2 of 7` or `No matches` in `--font-mono` at `--text-xs`, then Previous (Lucide `chevron-up`), Next (`chevron-down`) and Close (`x`) as 26 px icon buttons with their key hints.
The field is 28 px tall on `--surface-input` with a `--line-1` hairline and `--radius-m`, and draws the focus ring round all of it; no row is added and nothing under the head moves.
Every match is lit in `--accent-dim` and the current one in `--accent` with `--bg-0` words, drawn as highlights over the words and never into them, so they never look like Point at's marks.
Enter goes to the next match and Shift+Enter to the previous one; the current match comes into sight and a closed folded section holding it opens.
One Escape, or Close, closes the field back into the magnifying glass, clears the highlights and gives focus back (`docs/keyboard.md`, "Finding in the shown card").

**Maximize.**
Every card on the stage - a decision, a note, an attention card, a task's record, a past card, a panel's card such as the task board, and a task's browser where the build offers it - carries one size control immediately before its minimize minus, after the magnifying glass where there is one: an `IconButton` with outward diagonal arrows (Lucide `maximize-2`), labelled `Maximize card`.
While the card is maximized the same control reads `Restore card`, with inward arrows (Lucide `minimize-2`); the minus keeps its presentation-only meaning.
Maximized, the card takes the window's height and the room between the open side panels: the window's width less the docked panels' room and 16 px at each side, with no width of its own and no drag, from 16 px under the top bar to 16 px above the window's bottom, less a 40 px lane for the pager when there is one.
The panels stay beside it while that room keeps a Full card's 1,040 px; under it they fold, as for a wide card on the stage, and the card takes the window's width less 16 px at each side, as it does with no panel open.
Its surface fills that room however short its body; the window and its top bar do not change.
The main message steps aside, hidden and out of the keyboard's reach, with its words kept; the stack's peeks and the edge grips go too, the pager stays in its lane, and with no panel expanded the rails fold away with their collapsed headers.
The head, title, body, attachment, facts strip, action row and reply keep their places, and the body scrolls inside as ever; nothing scales, and in a window wider than the card the body reads in a centered column of the 66-character measure, drawings in the reading flow centered at their own width and tables, code and pictures there centered up to 2,400 px, while each in a folded section, panel or other box keeps to that box; a preview stays at the Full card's 1,040 px, centered.
A thread already open beside the card stays its right column at its own width and the card takes the rest (`CardThread.prompt.md`); maximizing opens no thread.
It is the same card, never a copy: its page, answers, open details, script and reply stay as they were through any number of changes of size, and the reading place in its body holds.
Restore, or an Escape nothing in the card used, gives it back its usual width, or the width the captain dragged, and any folded panels as they were; the card's own controls, the picture viewer and command search use their Escape first, and a record or a panel's card restores on Escape before a later Escape hides it.
Under a key preset with plain keys, such as Vim, Escape on a maximized card goes to the card and stops there instead; Restore or Maximize or restore card's key gives the size back (`docs/keyboard.md`, "Cards and frames").
A click outside the card does nothing.
The keyboard's focus lands on the size control after each change; while maximized, Tab and ⇧Tab go round the card, its thread and its pager, and the window's parts are the card and the side panels open beside it.
Command search lists "Maximize or restore card", with no key of its own (`docs/keyboard.md`).
With Keep cards maximized off, a manual maximize or restore belongs to the shown card alone and is never saved: a revision keeps it, a lone card's reply keeps it and opens its thread as usual, and an arrival waits on the pager as ever.
Paging, closing, a withdrawal, a reply that sends the card back, another card brought forward, Settings and a restart end that override, and the next shown card follows Default card size, unless Keep cards maximized is on.
Going to the main message restores the current card until another card comes forward.
A change of size is a cut: no width tween, no scaled text, no blur.
```jsx
<ResponseCard kind="decision" title="Two ways to fix the flaky test" meta="just now"
  actions={<><Button variant="secondary">Mock the clock</Button><Button>Await the queue</Button></>}>
  <iframe title="Two ways to fix the flaky test body" sandbox="allow-scripts" srcDoc={bodyDocument} />
</ResponseCard>
```

The shared surface is opaque `--bg-2`, no backdrop blur, a `--line-1` border and the unchanged card shadow, in both themes.
Legacy `--acrylic-*` tokens alias these values.
A task record supplies its host header and lifecycle footer to the same surface and scroller, with no thread/reply row.

## Task keys in a body (FI3-594)

A task key a body writes as text - `FI3-572` in a sentence, in `inf-mono`, or in the "Filed while working on this" rows - is a link to that task, with no markup from the author, by the core rule (`../core/TaskKey`): which words link, its two parts, how a key reads in words, the keyboard, closing and the click.
The body's bridge links each key as its two parts (#311), `FI3` and `-572`, on one line, each a Tab stop named by the whole key; it tells the window only the key and the part a gesture was on, and the window reads the task and its project itself.
The same rule links the keys in a card's title, its action error line and every line of its thread, the card's own task's key included in all of them.

- **Rest.**
  Resting on a key's number part opens the crew summary for its task, and resting on its project part the project's summary (`../projects/ProjectSummary`), in the same place: outside the card, level with the key, on the side facing the stage's middle, 14px clear of the card's edge, with the `--line-2` hairline running from the card's edge on the key's line - never across the card's words.
  A card with its thread open is one card for this: the summary sits outside the pair.
  It stays inside the window under the top bar with 8px of air and clear of the input and the rails' panels; where neither side of the card has room it sits 14px under the key's line, centred on the key (or over it, where under has no room), its hairline dropping from the key, so it may cover the card's other words but never the key.

## Knowledge references in a body (FI3-1150)

In a build with knowledge to show, a concept's or a finding's id a body writes as text - `f-ejtt2f`, usually in `inf-mono` beside the claim it backs - is a compact reference to that entry, with no markup from the author.
Which findings an answer relies on is the author's call: the app links what the body writes and adds nothing of its own.

- **How it reads.**
  The id stays as written, in mono, as a link in `--accent` with the body's underline, led by a 6px dot in its standing's state color: `--ok` for a finding checked with evidence, `--warn` for one that needs rechecking or has differing evidence, `--fg-3` for the rest and for a concept.
  Its name for a screen reader, and on hover, is what it is, its id, its words and its standing: `Finding f-ejtt2f: A retry keeps the original message identity · Checked`.
  Resting on it gives it the row hover surface (`--bg-3`, `--radius-s`); it opens no summary.
- **Which words.**
  Only an id that names an entry in a collection the window reads: an id-shaped word that names nothing, an uppercase one, or part of a longer word (`f-abc1234`) stays text, as do ids inside links, controls, drawings and `data-inf-action` elements.
  A stable build links none, and the body reads as written.
- **Click.**
  A click or Enter brings the Knowledge browser to the front with its inspector on that entry at its current revision and the keyboard on the inspector's section (`../knowledge/KnowledgeBrowser`); Hide returns to the card.
  It is navigation, never a card action: it records no use, checks nothing, sends nothing to the author, and works on a past card too.

## Pull request numbers in a body (FI3-1307)

A pull request a body names by its number is a link to its page, as every pull request the app names is (`TaskRecord.prompt.md`, "Pull request links").
The author writes the link - `<a class="inf-mono" href="its page">PR #N</a>` - with the page a tool answered; the app links no number on its own, and a number with no page stays plain mono.

- **How it reads.**
  The number stays in mono, in `--accent`, underlined only while the pointer rests on it, so it reads as the merge card's PULL REQUEST cell beside it.
  It is a Tab stop with the focus ring.
- **Click.**
  A click or Enter opens the pull request in the browser, through the same safe opener as every link in a body.

**The card's one field (INF-680, INF-924).**
Every card whose author can read a reply - a crewmate's card about its task and the first mate's, merge cards, previews and notes included - carries the app's own field, pinned between the body (and any live attachment) and the action row, so it stays in view however long the body is.
It is host chrome, never the author's: a `--line-1` hairline above it, `--space-3` above, 16 px at its sides like the action row; it is the reply pill (`CardThread.prompt.md`) reading `anything to add?`, with the clip beside it, no send arrow and nothing else on its row: Point at sits in the head ("Point at").
The action row ends with **Chat** at its right edge, after the default: the design rule is that the default is the right-most closing choice, and Chat, which closes nothing, sits after the choices.
In a card too short for the body and the field, the field gives way first: the middle keeps `--space-4` of room, so the body stays in sight, and the field's row shrinks and scrolls.
Enter or Chat sends its words as a reply; any other button carries them with the captain's choice, and the footer's picked count never counts them.
While a file, picture or queued note waits, every choice and a note's own Done, Got it or Close stay lit, and one line at the row's left in `--text-xs` `--fg-3` names what goes with the press, `1 picture and 2 notes go with your choice`; the press sends them all with the choice (INF-5608), and the press that closes an open note editor only queues that note.
The app's own cards, the welcome, a task's record and a panel card draw no field; a past card draws what went with its choice under its dimmed buttons: the words as one quiet `--text-sm` `--fg-3` line, "Sent with your choice: …", then the notes as a sent reply draws them, each picture as a thumbnail that opens in the picture viewer and each text file as a row with its name and size (`SentRows`, docs/composer.md "Pictures you sent"), and nothing when none went; a past card whose home kept no link to its pictures names them in the same tone.

## Past card (FI3-579, direction A)

A closed card can be read again on the stage, exactly as the captain last saw it, and does nothing.
It is a shell-held entry like a task record: one per saved card, opened at the front and shown at once, paging with the stack, never persisted or emitted as a card, and gone on Hide or Esc (the shared top-right minus, label `Hide`).
Hide only hides; the saved card, its thread and its record keep everything.

- **PAST strip.**
  The first row, `--text-xs` mono `--fg-3`, uppercase: a `PAST` mark in `--accent`, the task key where the card has a task, then how it ended and when: `You chose Approve and build`, `Closed without choosing`, `Withdrawn by its author`, `Taken down when the task ended`, `Taken down by the app`, `Closed as a duplicate`; the time reads absolute (`2 Oct, 18:14`).
  `You chose` is only the captain's own click on a footer button; a choice the body's own script made reads in its card author's name, `Your first mate chose Keep this chart` or `Its crewmate chose Keep this chart`.
  The strip carries no button but Hide.
  A first mate card with a recorded writer shows its saved model chip below this strip, above its title; the strip itself does not change.
  Words: past card, never version, lifecycle or resolution.
- **The body is the version the captain last saw**, in the normal card frame, with its figures and pictures.
  A newer saved revision the captain never saw is not shown.
  The submitted answers to the body's own questions are filled back in and the controls are disabled; a body's script runs but every action it raises is refused, and nothing it does is saved.
- **Buttons are history, not controls** (the captain's 1A: read-only everywhere).
  The footer shows the actions the card offered, in their place, all `disabled` and dimmed to `--fg-3`; the one the captain chose is marked `✓` with the `--accent` hairline and stays at full contrast.
  A card that ended without a choice marks none.
  No button on a past card runs an effect or resolves the card; its file rows still Save or Open from the kept copy, and acting on the card itself means talking to the first mate while it is shown.
  So a draft starter in the body (`data-inf-draft`) still puts its words in the message box, unsent, as on a live card, while every other body button is disabled and dimmed to `--fg-3` with a `--line-1` border, as the footer's are.
- **The thread is read-only beside the card** when it has messages (the same pair placement as a live thread) and has no reply row; a card with no thread draws no column.
  Closing the thread column is not offered.
- **Keyboard.**
  Esc hides the shown past card; focus returns to the stage.
  Disabled buttons are not focusable; Hide is the card's one tab stop before the body, but for the risk chart's dots on a merge card, which only open their notes.
- **Turn context.**
  Only the shown entry supplies the turn hint: while a past card is shown, the captain's words reach the first mate with that card (its ending and task) as context.
- **Doors.**
  A task record's Cards row (`TaskRecord`), the Tasks filter's results and the first mate all open the same entry through the one shared show-card action.
  Nothing about a past card is a new stored card or a notification; its own opening is not a feed line either, except the first mate's pointing, which leaves one.

A merge card's after-merge strip ends its body, inside the body's scroller, so the captain reads it after the change's own account, just above the field and Merge, and it never takes room from the body, the field or the buttons.
The host writes it as the body document's own last part, an `inf-panel` below the author's words and above the fact strip a past card's body still carries, never as chrome around the body's frame: a frame scrolled wholly out of sight never draws.
Beside the risk chart it keeps its border clear of the chart, as any panel does.
The strip draws nothing when the card has neither required captain actions nor after-merge steps.
The required captain actions come first, under the lead “After merging, you need to…” in `--warn`, the only tinted words in the strip: they are work only the captain can do.
A card that merges nothing, such as a plan card, draws its steps for the captain in the same strip at the start of its body under the lead “Steps only you can do” in `--warn`, since no merge comes first; a merge card keeps the merge lead and the end of its body after its buttons go, read from its risk chart (`stepsWaitForMerge`).
A plan card that declares parts draws those steps in its body instead, beside when each part starts, and the strip leaves them out.
Each names its action, target and consequence in the normal body size, followed by its “Why only you” line when available, with no count, disclosure or truncation.
After successful merging, each independent obligation gets a decision card that repeats the reason beside its inert instructions, with a specific confirmation and Not now.
Deferred obligations remain under Waiting on you in Tasks with Show the card; manual results read Confirmed by you and observed results Checked by your first mate.

A merge card whose story lists after-merge steps draws them in the same strip, below the required actions when both appear.
Their lead reads “After merging, the crew starts” in `--fg-1`, and lists each step as its task title, “Continue: ” and the step's title, with the step's goal beneath in `--fg-2`.
A step that names an existing task leads with its key in mono, then that task's own title and goal.
A step that waits for other work adds a line beneath in the goal's style, “Starts once INF-2779 merges too”, naming each task it waits for.
It names work the crew does, never the captain, so it carries no count, disclosure or confirmation, and never truncates a step.
A story with no steps draws no crew part.
When the merge goes through, each step becomes its task, or starts the task it names, and starts on its own once nothing it waits for holds it; no card follows for it.

## Put aside

Every card has one leaving control, the neutral Lucide minus after Maximize, with its installed key hint (default ⇧⌘M).
`src/shared/cardLeave.ts` owns its label and rest words, and `docs/card-authoring.md` carries the checked table.
Decisions, attention cards and notes stay open under Waiting on you, and the window’s own panels hide.
The minus never decides, reads a note, refuses consent or ends a task; ending is a named button.
A note leaves through its own footer button, Done or Got it; the host never completes an answer by time.
The separate Close command retires; unsent picks and words stay on a put-away decision without a warning question.
The body primitive accepts an owner-supplied bodyRef for keeping an in-session reading place.

With ⌥ held, the minus puts every card on the stage aside at once: its label reads `Put every card aside` with the installed key (default ⌥⇧⌘M), it turns accent, and a ⌥-click does it (INF-4002).
The label changes where it stands when ⌥ goes down over the minus; a modifier held alone never takes a shown label away.
