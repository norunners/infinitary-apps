# Ambient music

The desktop window can play calm music it composes itself, following the crew, in one of ten styles or a style of the person's own ("Your own styles" below).
It is the captain's choice from INF-4741: rules in the app, off until someone turns it on, and the desktop app only.
Nine styles are the ones the captain kept from INF-5056's prototypes; the tenth, Infinitary, is the piano style the captain kept from INF-4749's, and the default.
Its id is `cold-sleep`, its earlier name, so a pick saved under that name keeps playing, and the first mate is told the app names that id Infinitary.
Nothing is downloaded and no recorded sample plays: every sound is an oscillator made on the computer, and nothing leaves it.

## Turning it on

Settings → Appearance has a Sound group: an Ambient music switch, off on a fresh install, a Style picker on Infinitary, and a Volume slider at 40%.
Both are part of the window's look (`ambientMusic` and `ambientVolume` in `src/shared/preferences.ts`), which the core keeps in a row of their own, `ambient-music`, so an older build never meets them (`src/core/storage/settingsStore.ts`).
The style is `ambientStyle`, kept in its own row, `ambient-style`, for the same reason; a style this build does not know, saved by a newer one, is kept and plays as Infinitary.
A Mac controlling another keeps its own, as it keeps the rest of its look (`docs/view.md`), and a view from before the change is never sent them (`src/shared/contract-changes/ambient-music.md`, `ambient-style.md`).
A 32 px sound button sits 6 px before Settings on the main screen, on or off; the Settings screen does not show it.
The button, its key and the switch are one on/off: pressing the button turns the switch on or off, and the switch shows what the button did.
Off, its mark is four still dots in the muted foreground; on, it is the moving bars below ("How it plays").
Rest the pointer on it or Tab to it, on or off, for its rest pill: the playing style's name, then the shared volume slider; the left and right arrows change the volume by 5 percentage points from the button and the slider.
The name is the captain's choice for INF-5610 ("Name in the pill").
Rest on it for half a second, press it, or press ↓ on it, and the style list drops under the pill: the same names and groups as Settings' Style picker, your own styles under Yours, both read from one list (`src/renderer/src/ambient/styleList.ts`).
A pick plays at once, as a pick in Settings does, and a pick while off turns the music on; the list stays open, so another style is one more pick; a volume change never turns it on.
The list's foot shows the line of the style under the pointer or focus, the chosen one's otherwise, and its last row is Describe your own, which starts the ask in the message box as Settings' button does; Remove stays in Settings, so no pick in the list deletes a style.
By keys, Tab goes from the button to the name, the slider and Settings, and the open list is one Tab stop on the chosen style; ↑, ↓, Home and End move in it, Enter and Space play, and Esc closes the list, then the pill, giving focus back to where each opened.
The list's height stops 8 px short of the window's foot and scrolls inside.
The top bar drags the window, and on a Mac a pointer over a drag point leaves the page, so the open pill, the gap before it and the list are marked `-webkit-app-region: no-drag` at the button's full height; once the pill closes, that strip drags the window again (`tests/e2e/dragRegions.ts` reads the regions by Electron's rule).
Choose ambient music (`ambient.style`), with no default key, opens the pill and the list on the chosen style from command search, turning the music on first if it was off.
Play or stop ambient music (`ambient.toggle`, `docs/keyboard.md`) is ⌥⌘P, Ctrl+Alt+P on Linux and Windows, which the button's label shows; command search lists it too.
It turns the switch on or off, as the button does.
The button once paused the music without turning the switch off, and kept the pause in an `ambient-paused` row and `ambientPaused` in the look; the captain's choice on INF-6406 made the button the switch's.
A look still saved paused reads as off, without the pause, wherever a look is read (`foldAmbientPause`, `src/shared/preferences.ts`): the core's saved look and a Mac's own look while it controls another, so music paused before the update stays silent.
Reading rewrites nothing; the next save of the look writes it off and removes the row, and an older view that sends a pause has it saved as off.
`ambientPaused` stays in the look's shape so an older build's look still parses, and the panels' `ambient-music` value keeps its `paused` key, now always false.
On a Mac or a Windows PC the group's last row is a Pause when you're away switch, on until turned off ("When nobody is at the computer" below).
The first mate turns it on or off, sets its volume or picks its style when asked, through its `ambient-music` setting (`src/shared/ambientActions.ts`), and turns Pause when you're away on or off through `ambient-away` (`src/shared/appearanceActions.ts`), with no tool of its own.
Each change to the music, the captain's own or the first mate's, leaves one Activity line naming the style as Settings names it, an own style by its saved name, in the reader's language (`docs/i18n.md`, "Saved facts").

## The styles

The picker lists them under the four kinds of journey they come from (`src/renderer/src/ambient/styles/`):

| Kind | Style | Sound |
| --- | --- | --- |
| Space | Star cruise | A soft repeating pattern echoing left and right over a slow low pulse |
| Space | Deep drift | No drums: slow wide chords and high pings with long echoes |
| Space | Infinitary | Mostly piano: a felt piano in a vast, cold room over a low drone and soft wind; a slow heartbeat and a broken chord as the crew works, a high answer with three or more; the default |
| Pirate | Quiet cove | A slow rocking rhythm: concertina, plucked lute, a whistle tune |
| Pirate | Tavern embers | A quiet minor-key waltz: plucked strings, accordion, a fiddle tune, soft rain outside |
| Pirate | Moonlit deck | A low drone, a music box tune, a slow harp, a distant whistle, a night wind |
| Nautical | Harbor dawn | Soft brass chords, a harp, a ship's bell struck in pairs, a distant bugle |
| Nautical | Fair winds | A shanty rhythm on guitar; a whistle calls and a concertina answers |
| Island | Wayfinder night | Humming voices, a thumb piano, a slow two-beat drum, a falling flute |
| Island | Island morning | The brightest: a marimba pattern, a lilting bass, a flute tune |

Picking another style while it plays fades the old one out and starts the new one from its first bar.
Every style was rendered one layer at a time and each layer's level set in dB, so all ten play as loud as each other.
The pirate, nautical and island styles play soft waves under the music, at 40% of the wave level the prototypes allowed.
Three add soft rain or wind where it fits the scene, the captain's choice for INF-5569: Tavern embers rain at 50%, outside the one indoor scene, and Infinitary and Moonlit deck wind at 60%.

## How it plays

`src/renderer/src/ambient/composer.ts` composes: pure, seeded and time-injected, like the notice pulse.
A style is data and one function (`Style` in `player.ts`): its tempo, key and scale, the chords and which may follow which, how loud each layer plays at each crew level, its voices, and a `compose` function that writes each bar's notes.
From a seed and the crew level the composer gives each bar's chord, the pad's notes, the layers' loudness and every note in beats, and the style's tunes repeat and vary short motifs, so a phrase comes back.
Each session starts from a new seed, so the music does not loop; one seed gives the same bars.
`src/renderer/src/ambient/player.ts` turns the bars into sound with Web Audio, about a second ahead, in any audio context, so the same code renders offline for a check; `instruments.ts` holds the instruments, each made of oscillators alone.
Its piano is three voices per note: a bright strike that fades first, and a pair of string tones a few cents apart, one falling fast and one ringing on, through a filter that closes as the note rings.
A style may tilt its whole mix darker or brighter above 1.4 kHz (`tilt`); Infinitary is 6 dB darker, the tone the captain set.
The window plays it at 24 kHz, half the usual rate, which halves what it costs; the mix is cut at 11 kHz, so nothing it plays is lost.
A bar whose start already passed, after a stalled window or slowed timers, is skipped, leaving a short gap rather than starting its notes all at once.
`src/renderer/src/ambient/ambient.ts` follows the switch, the style and the volume and runs the player in the window, marking where it stands on the document as `data-ambient-music`: `off`, `away`, `playing` or `hushed`, and `playing` or `hushed` only once its audio context runs; while its player runs, `data-ambient-style` names the style.

The mark reads four frequency bands from the music before the volume gain and measures each against its own quietest and loudest level of about the last 3.3 seconds, so every bar uses its full height.
It is the captain's Calm look from INF-5053: on the 24-unit icon a bar rests at 4 units and peaks at 16, rising slowly and falling more slowly, at the same height at any volume above zero, and still at zero.
It samples up to 30 times a second only while visible, holds still under reduced motion, dims while hushed and becomes four still dots while off.

The crew level is the number of crewmates working on every computer, read from the crew ring (`workingCrew` in `character/crew/crewSignal.ts`):

| Working | Level | What plays |
| --- | --- | --- |
| none | 0 | The style's pad, its main instrument and bass, unhurried, with no drums |
| one or two | 1 | The music warms; the style's soft drum comes in |
| three or more | 2 | The rest of its rhythm and its tune come in |

A layer's loudness ramps over about a bar when the level changes.
Two moments get a cue in the style's own instruments, heard from the character's own signals (`onCharacterCue` in `character/emoteSignal.ts`):

- A card landing unseen, the notice pulse's moment, plays the waiting chime on the next beat, at most once every two bars: three notes up the home chord, then a held note on the notice pulse's own curve (`noticeFrame`), spreading from the center to both sides.
- A task merging, the celebrate emote's moment, plays a rising run of sparks on the next beat and steers the next chords through the style's cadence home.

The shipped styles' only noise is the sea styles' waves, a dark wash cut well below the treble, and the soft rain or wind of the three styles that bring it.
They have no crackle or hiss, and every drum, tick and rim is made of tones alone.
A person's own style may also bring soft rain or wind, the captain's choice for INF-5541 ("Your own styles" below); nothing else plays noise.
Loudness is one fixed gain and a gentle compressor, never a step that lifts quiet parts.
Every note's nodes are disconnected when it ends, so memory stays flat however long it plays.

## Your own styles

It is INF-5541's approved plan: a person describes the music they want, and the first mate writes it as a style for the app's own instruments.
Asked "play lofi beats to code to", the first mate saves a new style and plays it in the same reply, saving through its own setting and playing through the window's `ambient-music` line; asked "make it slower", it saves the same style again under its name, and the music starts again from its first bar.
The first mate does it through its `ambient-own-style` setting (`src/shared/ambientActions.ts`), whose line teaches what the instruments can make: tones, the sea's waves, soft rain and wind, and never voices singing words, recorded instruments or sounds such as birds, so asked for those it says so and offers the nearest it can play.
No code judges the person's words; the line is the whole of that teaching.
The line's current value names the saved styles by id and name alone, so however many are saved they cost the first mate only their names; to change one, it reads that style whole through `app_state`'s read `ambient.own-style` (`src/core/pi/appReads.ts`) and saves it changed.

A style is settings, never code: `ownStyleSchema` in `src/shared/ambientOwn.ts` holds every value to a range, and `ownStyleFaults` checks what a range cannot, such as a part playing a voice the style never defines, a step past the bar, a preset its instrument lacks, or more than 96 notes a bar.
A faulty style is refused with each fault in words the first mate can act on, and nothing is saved.
A style may start from a shipped one (`like`) and change only what the words name, such as its tempo, key or the loudness of a layer, keeping its waves, rain and wind unless the words change them; or it writes every field: its chords and which may follow which, its hands' range, its pad, its room, its voices from the app's own instruments and their named presets, its three crew levels, its cue, and its parts.
Each part kind is one fixed way of writing a bar's notes (`src/renderer/src/ambient/own.ts`): a held note, steps on the grid, a pattern over the chord, a strum, random pings, or a tune of repeating motifs, each with a condition on the crew level, a layer, the bar or chance.
Every style keeps the waiting chime and the merge sparks, so a style that defines its own voices must define `chime` and `spark` on the cue bus.

The app sets the loudness, never the model (`src/renderer/src/ambient/balance.ts`).
The first time a style plays in a session, the window renders it silently, faster than it plays: each layer alone at the crew level where it plays loudest, moved to that layer's median across the shipped styles, and then the whole mix at level 1 moved to theirs and lowered if its loudest moment at level 2 would pass -1 dB.
A style that brings no voices of its own keeps the shipped style's layers and has only its whole mix measured.
The meter is the broadcast standard's (ITU-R BS.1770, `loudness.ts`), so each crew level plays within about 1 LUFS of the shipped medians, -18.1, -16.8 and -16.0.
The measurement takes one to nine seconds in the window, and the music starts once it ends; a style that cannot be read or measured plays Infinitary.
The person's own `mix` tilts a layer louder or quieter on top of the balance, and -60 silences it.

Rain is a dark, pink hush with many faint, rounded drops, some ringing as they land in water, kept between 250 Hz and 4.2 kHz, and wind a band of noise whose pitch and loudness drift in slow gusts (`player.ts`).
At its fullest each reads about -32.5 LUFS alone, 2 dB above the sea's waves, and the style sets how much of it plays.

The styles are `ambientOwnStyles` in the look, as many as the person saves, kept in a row of their own, `ambient-own-styles`, so an older build never meets them.
They are one list with the person's own themes, kept by the first mate's computer and shown by every window, while each computer plays its own pick (`docs/view.md`, "Your own styles and themes").
A view from before the change, or from before the look could hold more than 12, is never sent them (`src/shared/contract-changes/ambient-own-styles.md`, `ambient-own-styles-uncapped.md`).
Each has an id made from its name, `own-` and a few lowercase words, which `ambientStyle` names while it plays.
Settings lists them under Yours in the Style picker, with the person's own words as the chosen style's description.
The Your own music row below it has Describe your own, which goes home and starts the ask to the first mate in the message box, and Remove while a style of the person's own is chosen, which deletes it from every computer, so each one playing it plays Infinitary; its description then says so.

## When it goes quiet

It fades to silence over 20 ms, so it is silent within 150 ms even with the audio's own delay through the window, while voice input listens, since the microphone would hear it, and while a card's sound clip or a demo recording with sound plays (`useCardSound`'s `playing` and `demo`), and comes back over about a second after.
It keeps playing while the window is hidden, and stops when the window closes or the app quits.
It does not take the keyboard's media keys or show in the system's Now Playing.

## When nobody is at the computer

It is INF-5528's answer and the captain's choice: by default the music stops while nobody is at the computer and starts again once someone is back, and turning off the Pause when you're away switch in Settings → Appearance keeps it playing instead.
Nobody is there while the screen is off or locked, the screen saver runs, or another person's session is in front; someone is back only once every one of those ended, so on a computer that asks for a password the music comes back at the unlock, not when the screen wakes.
`src/main/presence.ts` hears it in the main process and tells the window over `inf:window:presence`, `{ away, watched }`; `src/main/presenceWatch.ts` combines the reasons.
The lock and unlock arrive only as changes, so at start the app reads a lock already in place once: on a Mac from the console session's own flag (`CGSSessionScreenIsLocked` in `ioreg -n Root -d1`), because Electron's idle state reads such a lock as idle there, and elsewhere from that idle state.
Every reason ends at its own event, and the screens' wake and the screen saver's stop also end at the first touch after they began, since either event can fail to arrive and the screen saver's is not in Apple's documents.
While either holds, `PresenceWatch` reads the idle time every 2 seconds, and a reading lower than the one before means the keyboard or mouse was touched in between, which wakes the screens and stops the screen saver.
Comparing two readings needs no clock of the app's own, which counts a sleep the system's idle time may not.
An unlock ends both too, since someone just used the lit screen.
A touch unlocks nothing and brings no other session back, so the lock and another person's session end only at their own events, and a wake from sleep alone ends nothing, since a Mac also wakes with its screens off to check for mail and updates.
The same reasons, with the time since the keyboard or mouse was last touched (`inf:window:idle`), decide when a card counts as seen (`docs/card-authoring.md`, "Seen"); the music never reads that time, so it plays on while someone reads without touching anything.
An isolated run reads no presence, as Linux reads none, so a journey's music and seen marks behave as on a computer that cannot tell; `INFINITARY_PRESENCE=system` reads the computer's own there.

| Computer | What the app hears |
| --- | --- |
| Mac | the screens sleeping and waking (`NSWorkspaceScreensDidSleepNotification`, `NSWorkspaceScreensDidWakeNotification`), the lock and unlock, the screen saver starting and stopping (`com.apple.screensaver.didstart`, `didstop`, not in Apple's documents) and another session taking the screen (`user-did-resign-active`, `user-did-become-active`) |
| Windows | the lock and unlock, and the display's own state, which Windows tells only a window that asked: `RegisterPowerSettingNotification` with `GUID_SESSION_DISPLAY_STATUS` through koffi, read in `WM_POWERBROADCAST` (`src/main/windowsDisplay.ts`); a dimmed display still counts as on, and the screen saver has no event of its own |
| Linux | nothing: Electron hears no lock or screen there, so `watched` is false, the music never stops for this and Settings does not offer the switch |

While nobody is there it ends its player as turning it off does, closing its audio context, and starts a new one on the way back, from a new seed.
A hush would not do: a silent player still keeps the computer from sleeping on its own, and a closed audio context lets it go, so a computer set to sleep when idle sleeps by its own setting once nobody is there.
This pause is never saved.
Keep playing is `ambientPlaysWhenAway` in the look, in a row of its own, `ambient-away-plays`, kept only while on, and a view from before the change is never sent it (`src/shared/contract-changes/ambient-away.md`).
