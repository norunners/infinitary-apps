Where a card's file is read without leaving the app: a PDF's pages, a recording, a picture or a sound a crewmate handed over on its card's files.
It is the picture viewer's twin (`PictureViewer.prompt.md`) - the same surface, header, motion and leave - for a file rather than a picture in the body.

**What opens it.**
View, a small `ghost` Button before Save on a card file's row (`ResponseCard.prompt.md`, "Files for the captain"), on an open card, a past card and a task's Files tab.
A row shows View only when the file's own bytes say it is a PDF, a recording (MP4, MOV, M4V or WebM), a picture (PNG, JPEG, WebP or GIF) or a sound (MP3, M4A or WAV); a PDF past 256 MB and every other file keep Save alone.
`Enter` or `Space` on View opens it as a click does.

**The surface.**
The picture viewer's: `--bg-0` at 80% under `--blur-overlay`, over the whole window, `role="dialog"`, `aria-modal`, named for the file; focus moves into it on open and Tab stays inside it.

**Three rows, top to bottom.**

- **Header**, 52 px: the file's own name in mono `--fg-1`, one line with an ellipsis; then, pushed right, what it shows in mono `--text-xs` / `--fg-3` - a PDF's page and zoom, `2 / 3 · 75%`, a recording's or a sound's length, `0:12`, a picture's size, `480 × 270`; for a PDF, `IconButton`s "Zoom out" and "Zoom in"; an `IconButton` "Save to Downloads", the download glyph; and an `IconButton` "Close the viewer".
  The header drags the window as the picture viewer's does.
- **The file**, the rest of the height, `--space-8` from the window's sides: drawn in a sandboxed frame of its own, which the captain's click may focus but which holds no words, buttons or keys of its own.
  A PDF shows one page at a time on white, fitted to the row by default, with `--shadow-2`; zoomed past the row it scrolls inside the frame.
  A recording is contained in the row, never cropped, resting on its first picture; a picture is contained the same way but never past 1:1; a sound shows the music glyph in `--fg-3` at the row's centre.
- **Foot**: for a PDF, previous and next `IconButton`s around `Page 2 of 3` in mono `--text-xs` / `--fg-3`, each disabled at its end; for a recording or a sound, the demo's player row (`PictureViewer.prompt.md`, "A demo"): Play, Pause or Replay, a seek slider in `--accent`, the time `0:04 / 0:12`; under it one status line in mono `--text-xs` / `--fg-3` for what Save did, `saved in Downloads as boiler-service-report.pdf`.

**Keys**, while it is open, wherever focus stands in it, the frame included:

- A PDF: `→` `↓` `Page Down` next page, `←` `↑` `Page Up` previous, `Home` `End` first and last, `+` zoom in, `-` zoom out, `0` fit to the window.
  A zoom step moves at least 5%, so a press always changes what is seen.
- A recording or a sound: `Space` plays or pauses, `←` `→` seek five seconds, ten with `Shift`; a focused button keeps its own `Space` and the slider its own arrows.
- `⌘S` saves, as Save to Downloads does; `Esc` closes.

**Save to Downloads** is the row's own Save: it lands in Downloads on the computer whose window it is, never writes over a file, and turns the row's button to Open.

**Playing.**
Nothing plays on opening, on hover or on arrival; only the captain's press of Play or `Space` plays it, one pass, never looping, ending on Replay.
Its playing stops any card's sound clip, so one sound plays at a time, and the ambient music steps aside while it sounds.
The window hidden pauses it, and only a press plays it again; closing the viewer stops it.

**When it cannot draw.**
The words take the file's place, centred, `--text-sm` / `--fg-2`, and Save stays: the picture viewer's words for a recording or a sound that will not decode, "This file could not be shown.
Save it to open it." for one that cannot be read, "This file is not a PDF, recording, picture or sound the viewer can show.
Save it to open it." when its bytes say another kind than its row offered, and "This PDF is too large for the viewer.
Save it to open it." past 256 MB.

**Leave.**
`Esc` or Close; focus returns to the row's View that opened it.
The card leaving the stage closes its viewer with it.

**Motion and theme.**
The picture viewer's: a `--dur-med` `--ease-drift` fade, none under reduced motion; dark and light through the tokens, with a PDF's page always drawn on white as printed.

In the app this is `src/renderer/src/cards/FileViewer.tsx` around `ViewerShell`, opened from `useFileViewing` (`src/renderer/src/cards/CardFiles.tsx`); its frame is `app-frame://view-<id>/` with the viewer's own scripts (`src/renderer/src/frameRealm/viewer/view.ts`), reviewed in `docs/live-prototype-security.md`, "The file viewer's frame".
