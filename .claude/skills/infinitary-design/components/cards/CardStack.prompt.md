Wraps the one visible ResponseCard; ghost edges peek above when more cards wait, with prev/next + "2 / 5".
```jsx
<CardStack index={i} count={5} unreadBefore={0} unreadAfter={1} onPrev={p} onNext={n}><div style={{position: 'relative'}}><CardPeeks count={5}/><ResponseCard …/></div></CardStack>
```
The default stack width is 800px; each card keeps its own width while paging.
The arrows' labels carry the keys that page the same way from anywhere in the window (`prevKeys`, `nextKeys`: `⇧⌘[` and `⇧⌘]`).
The arrows go round past either end (INF-4541): while two or more entries are on the pager, neither is ever greyed out, › on the last entry shows the first and ‹ on the first shows the last.
Going round is an arrow page: the card slides in from the arrow's side, and the page number slides the arrow's way (`turn`) at the press, so 20 → 1 by › slides as a step forward.
An arrow that holds keyboard focus keeps it at either end.
Cards are prioritized by importance; only one is ever shown.
The stack is as wide as the shown card (`ResponseCard.prompt.md`, widths): its peeks follow that card, while the stage pager occupies a stable lane below the maximum-height envelope, with separate room for the last turn above the input.
A maximized card stands without peeks, and the pager keeps a 40 px lane of its own under it (`ResponseCard.prompt.md`, "Maximize").
Its optional `envelopeHeight` supplies that stage-only envelope.
In the card overlay (`docs/card-overlay.md`) the pager instead hangs 10px under the card and moves with it, on the overlay's pill surface (`--bg-1`, `--line-1`, `--radius-pill`, `--shadow-2`) with its dots ringed in `--bg-1` and the badge on an opaque ground beside it; the envelope stays, as the card's cap.
A replacement uses its final width immediately, with no width easing.

A new card never steals the shown one - it lands on the stack unseen, and the pager says so: an `--accent` dot (6px, `--radius-pill`, ringed in `--bg-0`) on the arrow that leads to it, and one accent mono Badge "1 new" beside the pager, positioned outside the centred arrow group so the arrows never move under the pointer.
While a new card other than the shown one is on the pager, the badge is a button (`onNew`, `newKeys`: `⌥⇧⌘]`): a press shows the first of them in the pager's order, most important first, and each later press the next, passing over the cards earlier presses left or showed, whether or not those sightings came back, and never going round to them again; once it has shown each, it comes back once to a card it passed before that card's body drew, and then the badge goes away (`newLeft` false), leaving the arrows' dots; it is a jump, one crossfade, and the page number changes at once.
A card the window reported seen reads as read at once, before the owner's mark comes back (the intent table's `seen`, `src/shared/intents.ts`), so quick presses walk on rather than back to a card already shown; a sighting the owner refuses makes the card new again.
When the only new card is the shown one, its sighting not yet confirmed, the badge is a button too (`onSeeShown`), with the same look and no key of its own: a press sends that card's sighting at once, the press itself saying someone is there, and its rest label and description say "Mark this card as read"; Tab reaches it like any button.
A dot sits on an arrow while a new card lies that way before the pager's end; going round lights no dot.
A reply never moves a card (INF-770): the shown card stays in its place with its thread, and when its author answers it redraws there, with the released update marked new until a foreground view draws it.
An author leaves `holds_place` unset unless the use case requires continuous attention on the card.
With that declaration, a newly arriving marked card comes forward even over another card.
A choice still closes immediately, with no held page or working line; paging away is respected by subsequent revisions and thread answers.
Cards without the declaration keep the rules above.
The exact released update counts as seen only after it actually draws in a foreground view; the owner shares that mark with every updated desktop window, iPhone and iPad.
A released revision or final author answer is new again, even with the same body and offer; redraws and ordinary pushes are not.
Selection alone and a prepared successor never count, and reading changes neither membership nor another view's selection.
No animation on the badge; the page number slides only when an arrow pages, and a change of count is immediate.
While cards are up the character frame is hidden, so the pager’s dot and count are the notice; once the fade ends the figures' animation loops stop until it shows again.

Notes never hide automatically after reading, elapsed time or paging away.
Close, Put aside, restoration, author withdrawal and ordinary task lifecycle rules retain their meanings.
Project filters and selection remain local, while ordinary card status and exact-update seen marks are shared.
An older home retains legacy local unread behavior; older desktop windows can retain their old hiding rule until updated.

The shown surface (card or card-and-thread pair) fades from 0 to 1, rises `--move-arrive` (12px) and grows from `--scale-arrive` (98%) over `--dur-arrive` (420ms) with `--ease-out` only when it appears on an empty stage.
Boot's initial card snapshot is static.
A revision, resize or unread push never restarts it, and the shared reduced-motion token makes it a cut.

Replacing one shown entry with another is one move, never an empty card (FI3-596; the moves are FI3-747's).
While the captain reads, the stage prepares the card a close would bring up - invisibly, at its final width, its body only - and a close promotes that same drawn body in place.
Any other destination is drawn first while the previous card stays in sight, inert, in exactly the rectangle it had, its corner buttons as they were; a click on that leaving drawing does nothing.
During that hold, the numerator previews the selected position at 40% opacity, while the total stays full strength and the dots and New badge describe the visible card.
At reveal the numerator returns to full opacity and the unread cues use the incoming card's position.
Once the incoming card has drawn, it appears by the move that took the previous card away, and the shell height eases to the incoming card's natural height over `--dur-med` / `--ease-out`, centre fixed:

- An arrow: the incoming card slides in from the arrow's side as the leaving drawing slides out the other way, both `--move-page` (32px) over `--dur-page` (300ms).
- A card that left the stack (a close, a closing action, a withdrawal): the leaving drawing drops `--move-drop` (10px) to `--scale-stack` (97%) and fades over `--dur-quick` (200ms), drawn over the incoming card, which comes forward from `--move-stack` (8px) up and `--scale-stack` at half opacity over `--dur-page`, while the peeks move up one place.
  The last card drops away the same way before the stage is empty.
- Anything else (a jump to a record): one crossfade over `--dur-fast`.

Title and body arrive together; there is no separate surface or body entrance, and width never eases.
Selection, actions and drafts change at once; a close never waits for the drawing.
Measurement never consumes animated shell height; corrections share one deadline.
Same-entry growth is immediate.
Resize, drag, focus inside the card and reduced motion cancel geometry; a press while the height eases holds the card still until the release, so the control under the pointer stays put.
Reduced motion makes every move and the easing cuts.
Scripted previews, task records, past cards, browser views and panels' cards are drawn when shown, not prepared.
A card whose thread opens, closes or moves keeps its body, its scroll and its reply field: only the surface's columns change.

Task records join this same stack as shell-held front entries, one per task, shown at once on open.
Hide or Esc closes only a shown record, and an accepted Start closes the record it started; no other card closes on Esc.
New cards never steal it.
Past cards (`components/cards/ResponseCard`, "Past card") join the stack the same way, one per saved card; Hide or Esc closes only a shown past card.
A task's browser view (`TaskBrowser.prompt.md`) joins the same way, one per task; Hide or Esc closes only a shown view and the browser keeps running.
A panel's cards (`PanelCard.prompt.md`) join the same way, any number per panel: one the captain asked for at the front, one a panel raises on its own behind the shown entry, marked new; Hide or Esc closes only a shown one.
A view a card's live attachment opened (`ResponseCard.prompt.md`) returns to that card on Hide or Esc while the card is still on the stack.
Only the shown entry supplies the turn hint.
Any entry hides the character, crew and labels over `--dur-slow`, snapping under reduced motion; all loops keep running.

Peeks use the same solid surface at full opacity: depth comes from their offset and hairline, not transparency.
Each entry drawing owns its peeks, so they share its readiness, fade, movement and retirement; the pager's envelope paints no separate decoration.
A closed drawing drops away immediately with its peeks even when its successor cannot draw yet.

Cards sort by priority; within each band, cards about more urgent tasks come first, then the oldest.
Whenever the shown card leaves (close, Put aside, closing action, merge, withdrawal or task closure), reveal the first unread card in that order (the captain's FI3-711 rule), else the card after it, else at the last card the one before it (INF-3155), on the Mac, iPhone and iPad alike; a reply moves nothing.
A withdrawal of a card the user had seen moves nothing: the card stays in its place, ended, until the user closes it (`ResponseCard.prompt.md`).
The initial stack restores unread cards from the card owner's saved seen observations, without an arrival pulse or a continuity jump.
Paging alone clears only a legacy window-local mark; an exact-update mark remains until a foreground window draws it, and that window's sighting reads at once while the owner confirms it.
The badge includes the shown update while it remains unread, but arrow dots count only updates before and after it.
Hiding a record reveals the first card.
Open task records remain ahead of cards for paging; if only records remain, show the first record.
An unseen departure moves nothing.
Explicit jumps still show their target, and the arrows keep stack order.

## Cards put aside

Live messages put aside stay open but leave the stack, its pager count and new dot.
They leave by the put-away navigation rule without a confirmation or any message.
Their reading place, picked answers and reply draft stay for this run.
A revision or author answer returns one unread; a pointed-at card returns at the front, focused at the default size.
Their put-away state is saved and shared by desktop and native views.

One command puts every card on the stage aside or brings them back (`Put every card aside or bring them back`, default ⌥⇧⌘M in every preset, INF-4002).
With a card shown, it puts every card in the stack aside in one move, the window's panels hide, and focus lands in the main message with its words kept.
Cards held back by the project focus stay held back, not put aside.
On an empty stage the same key brings back every card put aside to its place in the stack, with its picks and drafts; hidden panels stay hidden.
A ⌥-click on any card's minus is the same put-aside move.

## Held back by the project focus

While the window is focused on a project (`components/core/ProjectFocus`), cards about other projects' tasks are held back: they stay open but leave the stack, its pager count and new dot, with no marker of their own.
They leave by the put-away navigation rule without a confirmation or any message.
Cards about no task stay, and so does anything the captain opened: a task record, a past card, a task's browser, a panel's card.
The pill's tail is the one notice: it counts what waits on the captain in other projects, held cards among them.
A card that arrives while held back stirs nothing; picking its project or All projects returns it to its place, unread if it arrived while held, seen if it had been seen.
A pointed-at card returns at the front without moving the focus, and stays until the focus changes.
The Conversation's Waiting on you holds back the same cards, and its rounds keep to the focus too (`components/cards/Conversation`, "Under a project focus").
Holding is this window's view, never saved; another Mac's view and the phone's Home hold by their own focus, the phone's from its Filter.

## The list view

The stage shows the waiting cards as a stack (the default) or as a list (`appearance.cardView`, `docs/renderer.md`, "The list view").
The view switch ("The view switch" below) changes it.
On the resting list the pager's arrows and number give way to the count of cards in mono `--text-xs` `--fg-3`, drawn in the same cell so the switch and the New badge never move, and the New badge is a plain count.
With one entry waiting both views show it open, and the switch offers no List segment.
The list is one acrylic surface, the card's own (`--acrylic-bg`, `--acrylic-border`, `--radius-l`, `--acrylic-shadow`), 800 px wide, 1,040 px when cards open full or maximized, giving way to the docks as a lone card does.
At its top sits a fixed 48 px head (`20 px` inline-start, `12 px` inline-end, matching `ResponseCard`'s head) over a 1 px `--line-1` hairline: "Waiting on you" on the left (`--text-md`, weight 500, `--fg-1`, `--tracking-display`, single line with ellipsis) and a 32 px neutral `IconButton` minus on the right (the card corner's 16 px Lucide minus, labelled "Put every card aside" with rest words "Put every card aside · each waits in Tasks, back when it changes" and the installed `cards.minimize-all` key).
The whole surface, its put-aside line included, grows no taller than 528 px, 60% of the window, or the room the stage gives a card, so on a short window it never reaches the pager under it; the rows scroll under the head.
A row is 44 px: a 6 px dot (`StatusDot` tone `busy` in `--hot` while its task's crewmate is working, else `--accent` while new; resting on the orange dot shows "Crewmate working"), the kind chip as the card head draws it (in a column as wide as the widest chip, so keys and titles line up), the task key in mono `--fg-3` or "first mate" (in a column at least 72 px wide and as wide as the widest key drawn, so a first mate row's projects stay whole and every title starts in line; a card put aside draws no row while folded, so it widens nothing), the card's title (`--fg-1` and weight 500 when new, `--fg-2` once read, even while the orange dot replaces the blue one), the task's title in `--fg-3`, and the time it arrived.
The lit row - the stack's shown entry - takes `--accent-dim`, as command search lights its row; the pointer's row a 5% `--fg-1` fill.
Under the pointer the time fades out over `--dur-fast` and the quick actions fade in in its place, a cell two buttons wide so nothing shifts: the entry's own minus on every row (its corner words, so Put aside on a waiting card, Close on an ended one, Hide on a held view), and a check named by the note's own word on a note whose only action is its acknowledgement.
A held view's row shows its own heading as its title, with no chip, new dot or time (a task's record, crewmate tab or browser still shows the orange working dot while its crewmate works); its quick action is its own minus, named Hide.
Cards put aside fold at the list's foot under one "N put aside" line and still show the orange working dot while their crewmate works; a press on one brings it back.
Open, they scroll past four rows, so the waiting rows above keep room.
A card opened from the list stands alone: no peeks, the arrows again.
Opening a row and Esc back are Depth: opening, the list steps back to `--scale-stack` and fades while the card comes forward from it, both over `--dur-page`; going back is the reverse, and a handled card leaves at once as the list comes forward.
The card keeps its place under the list, so it comes forward where it was, and zero durations make each move a cut.
The switch and its keys slide instead (below).

## The view switch

The stage has three views in one row, List, Stack and Conversation (`components/cards/Conversation`; `docs/renderer.md`, "The center views").
The switch is a quiet control hung left of the centred pager, `--space-2` from it and outside its flow as the New badge is on the other side: a `quiet` icon button (`IconButton`) per view offered, in the row's order, each the icon's 16 px plus 8, 2 px apart (INF-10906's plan).
Nothing in it draws in `--accent`, which the row keeps for a new card.
At rest it shows only the lit segment, the view on the stage, `--fg-3` and pressed (`aria-pressed`), with no outline or fill; the others keep their room unseen, so nothing moves.
The pointer over the switch, or the keyboard's focus in it, brings the others in at `--fg-3` over `--dur-fast`, draws a 1 px `--line-1` hairline track at `--radius-pill` with 1 px inside it, and turns the lit segment `--fg-1` on a `--bg-3` circle; a press with the pointer leaves it closed once the pointer goes.
Each icon is drawn on a 16-unit grid in 1 px round-ended lines on half-unit coordinates, so every line fills whole pixels at one device pixel per point: a dotted list, a card with one behind it, and a chat bubble with its tail at the bottom middle.
The floating card window draws no switch: it always shows the stack, and ⇧⌘U does nothing there.
Each segment's label is its view's name; an unlit List or Stack segment carries ⇧⌘U where that key goes, and Conversation carries Open the conversation's key.
List leaves with fewer than two entries; the switch shows whenever the stage is up, the conversation alone included.
A card opened in front of the list or the conversation lights Stack; its List or Conversation segment goes back to the view it came from.
A change by the switch, ⌥⌘← and ⌥⌘→, the strip or Esc out of the conversation slides by the row's order, `--move-page` over `--dur-page`, as paging does: the view on the right comes in from the right.
A card a conversation tile opens comes forward by Depth, and Esc returns the same way.
While the conversation is on the stage the pager shows the count of cards, and its arrows step to the stack.
Reduced motion makes every move a cut.

## Side by side

On a wide window the views stand as columns in the row's order, the list 440 px, the card at its own width up to 1,040 and the conversation 560, `--space-4` (16 px) apart, the group centred on the stage with the room left over as even margins (`docs/renderer.md`, "Side-by-side views").
Columns stand only where the stage would otherwise sit empty beside a full-size card: the card and the list from 576 px of room beside it, the conversation swapping in for the list when it opens; all three from 1,032.
Each column rests vertically centred on the stage, as the card does, and keeps its own surface: the list as in the list view, the conversation as its card, with Hide only where it gives the list back and no size control.
The pager hangs under the card's column, and the main message and the strip of the last turn stand centred under it too.
The switch lights every view on screen, each shown at rest, and marks the one whose column holds the keyboard with a 12 by 1 px line 2 px above its button's foot, in the segment's own color (`aria-current`); a press on any segment puts the keyboard in its column.
A maximized card covers the columns in the room between any open side panels, and restoring it brings them back.
Moving among the columns slides nothing: focus moves, and the switch's underline follows it.

