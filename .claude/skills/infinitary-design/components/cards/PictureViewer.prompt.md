Where a card's picture is read.
The card shows which picture; the viewer shows it large, at the size the window allows.
It is host chrome over the whole window - the stage and any docked rails, which it covers like the rest - never inside the card, because the card's body is a sandboxed frame exactly the card's size.
Held between two docked rails it would leave a picture less than half the window on the default window.

**What opens it.**
A click on any picture in any card body.
The viewer pages every picture in the body, in reading order, opening at the one pressed, so a merge card's Before and After, each in a cell of its own, are one arrow key apart.
Pictures past a group's thumbnails and in a closed section are in the set; a picture in a control, a demo's poster and the other theme's hidden copy (`data-inf-theme`) are not.
A click on a group's mono `+N` tile opens the set at the first picture the strip does not show.
A picture inside a link, a button, a `summary`, a `label` or a `data-inf-action` element belongs to that control and opens nothing, and a body's own script that handles the click first keeps it.
A click on a diagram opens it the same way, alone, as a set of one, never in the pictures' set: the outermost inline drawing in a figure, or one drawn the width of what holds it.
A small mark beside words, a drawing in a control or a `figcaption`, and a playable preview's drawings open nothing.
A mouse drag that selects words in a diagram keeps exactly those words selected and opens nothing, even when it ends on the box past the last letter.
A double- or triple-click on a diagram's words selects them and opens nothing, so a mouse click on its words - its drawn text or a text box - opens it only once half a second, the Mac's double-click time, has passed with no second click and no words selected since.
A click anywhere else on the diagram opens it at once, and either click opens it even right after words were selected in it or elsewhere.
The diagram opens as it stands at the press, in the card's colors and type, with no script; its caption is the figure's `figcaption`, else its label.
In the body a picture or a diagram that opens the viewer shows the `zoom-in` cursor, and so does the `+N` tile.
The keyboard reaches the same pictures and diagrams: each is a Tab stop with the body's `:focus-visible` ring, and `Enter` or `Space` opens it as a click does; a group's pictures past the fifth thumbnail are reached in the viewer.
A picture opens only from the card the captain is in: the body's frame holds focus, which a click or a key gives it, never a card's own script.

**The surface.**
The design system's modal-level surface, which command search shares (`components/core/CommandSearch.prompt.md`): `--bg-0` at 80% under `--blur-overlay`, over everything in the window.
`role="dialog"`, `aria-modal`, named "Pictures from <card title>"; focus moves into it on open and Tab stays inside it.

**Three rows, top to bottom.**

- **Header**, 52 px (the top bar's height, which it covers): the card's title in `--fg-1` at `--text-base`, one line with an ellipsis; then the count in mono `--text-xs` / `--fg-3`, `2 / 6`, as the card pager counts, followed by the picture's place where the card names one - the header cell above its table column, else the nearest heading before it, at most 60 characters - as `2 / 6 · After`; a set of one shows the picture's size instead (`2800 × 520`); then, where the picture takes a mark, Point at ("Pointing at a place" below); then an `IconButton` "Close the viewer".
  The header drags the window like the top bar, and clears the window controls as it does, the Mac's at its left and Linux's at its right; its controls do not drag.
- **The picture**, the rest of the height: contained in the row minus `--space-8` at each side, never cropped, never upscaled past 1:1 (one picture pixel per CSS pixel, as the browser draws a picture of its own size), `--radius-s`, `--shadow-2`.
  A set of more than one puts previous and next `IconButton`s (36 px, `--fg-1`, a `--line-2` ring) in the row's side gutters, `--space-3` from its edges and centred on its height, disabled at the ends.
  The picture itself is the zoom control (a button, `aria-pressed`): a click, `Z`, `Enter` or `Space` toggles 1:1.
  At 1:1 the picture fills the row, clipped to it, opening centred; dragging or the wheel moves it, and it stops where an edge meets the row's edge; an axis narrower than the row stays centred.
  A picture that already fits at 1:1 does not zoom and keeps the default cursor.
  Paging to a picture of the same natural size keeps 1:1 and its place, so a flip shows only what changed; a picture of another size, and every picture the viewer opens on, opens fitted.
  A diagram is a drawing, sharp at any size, so fitted it fills the row, larger than its own size where there is room; a click, `Z`, `Enter` or `Space` toggles its own size, one unit to a pixel, wherever the two differ.
  It is drawn on `--bg-1` with `--radius-s`, as a picture is in the card.
- **Foot**: the picture's `alt` as its caption, `--text-sm` / `--fg-2`, centred, at most 70ch; under it one hint in mono `--text-xs` / `--fg-3` - `2800 × 520 · fitted · click or Z for 1:1`, `2800 × 520 · 1:1 · drag or scroll to move`, or `640 × 400 · shown at its own size`; under that, for a set of more than one, its thumbnails: 64 × 44 buttons, each picture cropped to its top on `--bg-1`, a `--line-1` border, `--radius-s`, at 70% opacity, each labelled "Picture N: <alt>", or "Picture N, <place>: <alt>" where the card names its place.
  The current one is at full opacity with an `--accent` border - the viewer's only accent at rest; the marks of "Pointing at a place" are the other.
  When a set outgrows the row, the row scrolls sideways and keeps the current thumbnail in view.

**Keys**, while it is open: `←` `→` previous and next, `Home` `End` first and last, `Z` `Enter` `Space` toggle 1:1 (`Enter` and `Space` on a focused control press that control instead), `⌘C` copies the picture and `⌘S` saves it ("The picture's menu" below), `Shift+F10` or the menu key opens its menu, `Esc` closes.
They never reach the card stack: the stack's own paging stays a click.

**Leave.**
`Esc`, the close control, or a click on the backdrop - anywhere in the picture row that is not the picture or an arrow.
Focus returns to the picture in the card body that opened it.
The card leaving the stage closes its viewer with it.

**Pointing at a place.**
Feedback on a picture is about a place in it, so the viewer is where a place is marked (`docs/card-threads.md`, "Pointing at a place").
The header carries Point at, the card's own control and key (`PointAtButton`, the same arrow glyph), on a picture of a card that takes a reply, when its frame named the picture's part; a demo, a held record and a card that takes no reply show none.
On, it reads pressed in `--accent` on `--accent-dim`, the cursor over the picture is a crosshair, and two tools appear before it in the header, pressed the same way: "Box or spot" and "Freehand line".
With the box tool a drag draws a box and a press with no drag marks a spot; with the line tool the pointer draws one freehand line, as wide as a pen presses where the pointer reports its pressure.
With Point at on the pointer only marks: it does not zoom, drag or close, and the wheel still moves a picture at 1:1.
A mark is drawn in the picture's own pixels, so it keeps its place fitted and at 1:1: `--accent` ink two units wide over a `--bg-0` halo that keeps it legible on any picture, a unit being the picture's longer side over 500.
Each mark carries its number in a filled `--accent` badge with the number in `--bg-0`, beside the box's top left corner or where a line starts, up and to the left so it covers none of what is marked, and kept inside the picture; the mark being written is lit, its box filled with the accent at 14%.
A mark takes both tokens from the theme the window shows, and is drawn again when the theme changes.
Marks are numbered in the order queued across the whole reply, and the viewer shows a picture's queued marks whenever it shows that picture.
Letting go opens the note popover (`docs/card-threads.md`) just under the mark, over the viewer, with the picture's caption as its excerpt; Point at turns off once it has marked, as it does in a card.
While a note is being written, a press beside it keeps its words and leaves the viewer open.
The foot's hint says what Point at does instead of the size line: `Drag a box or press a spot · arrows move a box, Shift sizes it, Enter writes the note`, or `Draw on the picture · a line needs a pointer`.
**Its keys**, while Point at is on: the arrows show a box in the picture's middle, a quarter of each side, and then move it a hundredth of the longer side a press; `Shift` with the arrows sizes it from its top left corner; `Enter` opens the popover on it; `Esc` turns Point at off and leaves the viewer open.
Turning Point at on moves focus from its control to the viewer itself, so `Enter` writes the note and never presses Point at again.
The picture keys - paging, `Z` - wait until Point at is off; a freehand line needs a pointer.
When a message already carries its four pictures, Point at on a picture not yet marked is off and says why on rest, as Actual size does.
A queued note shows a small copy of its marked picture in the thread, at most 220 px wide, with its mark drawn in; a press on the note opens the viewer at that picture with the mark lit.

**The picture's menu.**
A right-click on the picture, a diagram or a recording opens the row menu's right-click opening at the pointer (`components/core/RowMenu.prompt.md`, "A right-click opening"); a right-click on the dark space around it opens nothing, and a left click there still closes the viewer.
Its items, in order, each with its key at its end:

- **Copy picture** (`⌘C`, `Ctrl+C` on Windows and Linux): the picture shown now on the clipboard at its own pixels, never the fitted view and never the Point at marks; a diagram is copied as a PNG at twice its own size, on the `--bg-1` it is drawn on in the card.
  `⌘C` copies the picture whenever no words in the viewer are selected; with the caption selected it copies those words.
- **Save to Downloads** (`⌘S`): the picture's own file into Downloads, named for the card's title, with its number in a group (`Card title 2.png`); a diagram or a picture the body carries itself is saved as a PNG.
  It never writes over a file: a name already taken gets the next free one, as a card's files do.
- a separator, then **Actual size** (`Z`), which reads **Fit to window** at 1:1; where the picture already fits it stays listed, dim, with "Shown at its own size" under it.
- **Point at**, with its key, only where the header offers it, dim with its reason where it is off.

A recording offers Save to Downloads alone, its own MP4 or GIF.
What happened shows for a few seconds where the foot's hint is, in the same mono: "Picture copied", "saved in Downloads as Card title.png", or that it could not be done.
`Esc` closes the menu and leaves the viewer open; the viewer's keys wait while the menu is open, and a right-button press never starts a drag at 1:1.

**A demo.**
A demo is a recording of the app being used, shown in the body as its poster (`ResponseCard.prompt.md`, "A demo"); the viewer is where it plays.
Its Play button opens the viewer playing it, one pass from the start; a press on its poster opens the viewer resting on the poster, paused.
It opens alone, a set of one: no arrows, no thumbnails; the dialog is named "Demo from <card title>".
The header's count is its length in mono, `0:12`.
The recording takes the picture's place, fitted the same way - never cropped, never upscaled, `--radius-s`, `--shadow-2` - resting on the poster until it plays; it does not zoom, and a press on it does nothing.
The foot holds the caption - the demo's `figcaption`, else the poster's `alt` - and under it the player, one row centred and at most 480 px wide: an `IconButton` that reads Play, Pause or Replay (`--fg-1`), a seek slider filling the row in `--accent` (the viewer's only accent), and the time in mono `--text-xs` / `--fg-3`, `0:04 / 0:12`.
A demo that keeps its sound plays it with its pictures, and its playing stops any card's sound clip, so one sound plays at a time.
At its end it stops on its last picture and the button reads Replay; nothing loops, and nothing plays on arrival, on hover or on a scroll.
Focus starts on the play control; Tab moves between Close, the play control and the slider, each with the focus ring; `Space` or `Enter` presses the focused button; on the slider `←` `→` seek a second and `Home` `End` go to the start and the end; `Esc` closes.
The picture keys - the arrows elsewhere, `Z` - do nothing on a demo.
The window hidden pauses it, and only a press plays it again; closing the viewer stops it, and it opens again on its poster.
A recording that cannot be played leaves its poster and says "This recording could not be played." where the time was.
Under reduced motion it still plays on a press - the press is the choice - and the viewer itself does not fade.

**A GIF demo.**
A demo whose recording is a GIF - the single-play fallback when no MP4 could be made - opens the same way and rests on its poster in the same place.
The GIF itself is drawn only once Play is pressed, laid over the poster, from its first frame; nothing of it loads before.
It cannot seek or pause, so its player row holds no slider: the `IconButton` reads Play, Stop or Replay, beside the time, the two centred.
Stop (a filled square) takes the animation away and leaves the poster, at `0:00`; a press on Play draws it again from its first frame.
Once its length has played the animation is taken away, the poster returns and the button reads Replay, at the end time, `0:03 / 0:03`.
The window hidden stops it the same way, and only a press plays it again.
Focus, Tab, `Space`, `Enter`, `Esc`, reduced motion and a recording that cannot be played are as for any demo; a GIF that cannot be played says so on the press that tried.

**A proof log.**
A merge card names each log a live validation run kept by one line in its table: the log's words as a button, its size beside it in mono `--text-xs` / `--fg-3` (`24 KB`); the card never holds the log's text.
A press on the line, by click, `Enter` or `Space`, opens the log reader, the viewer's twin for text, over the whole window on the same surface; it is named "Log from <card title>".
Its header is the viewer's: the line's words in `--fg-1` at `--text-base`, one line with an ellipsis, the size in mono `--text-xs` / `--fg-3`, and an `IconButton` "Close the log".
The rest of the height is the log: mono `--text-xs` at 1.6 line height in `--fg-1`, on `--bg-1` with `--radius-s` and `--shadow-2`, at most 120ch wide and centred, `--space-8` from the window's sides and foot, wrapping long lines and scrolling inside itself.
It takes focus once its text is there, so the reading keys scroll it at once; it is the one Tab stop besides Close, with the focus ring.
While it reads it says "Reading the log…" in `--text-sm` / `--fg-2` where the text will be, and a log the computer no longer keeps says "This log could not be read.
Your computer may no longer keep it."
`Esc`, Close or a click on the backdrop leaves, focus returning to the line that opened it; the motion and theme are the viewer's.
On the phone the log opens in a sheet with the line's words as its title, its size, the text selectable, and Done.

**A part full screen.**
A part of a card's body that asks to open full screen - the map part's Full screen button or `F` - opens on the same surface: the same header, named "<card title>, full screen", with no count, and Close.
Under it the body opens again, live, in a frame of its own filling the rest of the window, `--space-4` from its sides and foot, `--radius-m`, `--shadow-2`; the part fills that frame and the rest of the body stays out of sight.
It opens where the part in the card stood - the map's place, comparison and choice - and focus goes into it once it is drawn.
The part's own keys and gestures work in it; Tab moves between Close and the copy; `Esc`, from the copy or the surface, or Close closes it at once.
On close the part in the card goes where the copy was left, and focus returns to its Full screen button.
It fades in and out as the viewer does, and the card leaving the stage closes it with it.

**Motion.**
A `--dur-med` (360 ms) `--ease-drift` fade in and out; none at all under reduced motion; never a slide, and nothing moves between pictures.

**Theme.**
Dark and light through the tokens alone.

A card's files - a PDF, a recording, a picture or a sound handed over on its rows - open in its twin, the file viewer (`FileViewer.prompt.md`).

In the app this is `src/renderer/src/design/cards/PictureViewer.tsx`, opened by the card layer (`src/renderer/src/app/stage/CardLayer.tsx`) from the frame bridge's `image` message (`src/shared/plugins/bridge.ts`).
The viewer shows only what the host accepts (`viewablePictures` in `src/shared/cardPictures.ts`): the host's own `app-frame://images/` copies, `data:` PNG, JPEG, GIF or WebP pictures, and a diagram the bridge wrote out as an SVG picture (`isDrawingSource`), nothing else.
A diagram's typefaces go inside it before it opens (`withDrawingFaces`), since a picture loads nothing.
It plays only the host's own `app-frame://media/` copy of a recording the card's body names (`isPlayableDemoSource`), opened from the bridge's `demo` message; the copy's kind (`playableDemoKind`) picks the MP4 player or the GIF one.
It opens the log reader (`src/renderer/src/design/cards/LogReader.tsx`) only for a kept log's `app-frame://logs/` address that the card's body names (`isReadableLogSource`, `logSources`), from the bridge's `log` message.
