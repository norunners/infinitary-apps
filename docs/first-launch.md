# The first launch

The captain's decisions of 2026-09-19: a brand-new user gets a model before they can try anything, the app does not teach itself with a tour of the window, and personalize is left to be discovered by asking.
The captain's decision of 2026-10-06 (FI3-1124) adds one door to personalize: the create-your-own-panel slot, once a task has finished.

## Before the first-launch shell

Saved work from an unsupported newer database or persisted format stops startup before sign-ins, launch counters or agents start.
A standalone window explains that a compatible alpha or stable is needed; no normal shell or first-launch gate is initialized.
Supported old/current state opens normally.
See `docs/saved-data-compatibility.md` for the guard.

## What a fresh install shows

The null state is unchanged - the character greets, the pill sits below - except for one caption under the character while **no model can answer the first mate**: "Welcome aboard Infinitary, Captain", then the first mate's own line.
That line reads "I'm your first mate.
I'll help you manage the rest of the crew."
Under it the first mate asks where it lives before anything opens (the captain's approval of INF-6207, "ask first"): "Where should I live?
Pick a computer that stays on as much as possible."
Three equal cards follow in one row, each a button whose line says how that setup works:

1. **This computer** - "Sign in to a subscription here.
   I live and work on this computer." - opens the provider chips below.
2. **Another computer** - "Let me run on another computer.
   You control me from here." - opens the setup over SSH, with the commands route one press away ("Setting it up from here" below).
3. **One already running** - "Connect to me where I already run on another computer, and control me from here." - opens the chips that join a first mate on another computer.

Tab reaches each card, the arrow keys move between them, and Enter or Space opens one; a narrow stage stacks them.
`tests/browser/first-launch-choices.test.tsx` drives the cards by keys, the commands route to the paste box, and Where I live back.
Under the cards, "You can move me to another computer later, in Settings → Devices." says the move after setup stays the fallback (`docs/devices.md`).
An opened choice shows "‹ Where I live" above it, which returns to the three cards; a gate that closes and comes back asks afresh.
A subscription that is connected and still cannot answer keeps the older heading, "Set up your first mate on this computer", and its remaining-need line, and opens on This computer, where that account shows.
A computer that controls another's first mate, and a fresh check (below), ask nothing: they show their chips at once.
The same provider chip row the Intelligence tab has sits under This computer, in catalog order, one group.
Sign-in happens right there: a chip runs the provider's own flow (Pi's select, a browser bounce or a device code, a pasted key) through the same aside the tab renders, anchored under the row.
While a sign-in step is up (`data-sign-in-step`), the band takes the held input's room, the input is hidden, and a window under 720 pixels tall hides the heading, so a code step fits the smallest window without scrolling (INF-842).
The input is disabled meanwhile, with its own line ("connect a subscription first") and at full opacity so the line reads over a bright desktop, and hold-to-talk is ignored in the same state.
Before the window's first read of the gate settles, nobody knows yet whether it is up, so a send waits (`mainSendWaits`, `src/renderer/src/app/composer.ts`): words sent in that moment would reach a first mate that cannot answer and skip the stage greeting.
The input itself is open and focused from the window's first frame, so letters typed at launch stay in it (`docs/composer.md`, "At launch"); when the read says the gate is up, the input is held from then on with those words in it, and a send pressed meanwhile is dropped.
The input keeps its usual hint at full strength, as the gated input does, so nothing fades in or out when the gate's caption arrives.
A first read that fails still settles it, and a send goes as it would with no gate rather than waiting for a read that may not come.
An answer that would let a send go applies only after the window's fence (`docs/architecture.md` section 17), so every push the core sent before answering reaches the window before the send.
A newer read wins over an older one still waiting at the fence.
An account connected while the gate is up - one that cannot answer yet - shows in place of its chip, with a hollow dot and why when the app knows ("install Claude Code first" when the Mac has no Claude Code, "not signed in" for a login not signed in yet), and the caption restates the one remaining need: "Your first mate still needs a subscription that answers - Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter with an API key, or Amazon Bedrock with your AWS sign-in."

When the gate is up only because the custom connection the first mate was chosen on needs one fresh check, the caption asks for that check instead of a subscription.
That happens after an upgrade whose check profile is new, which makes every saved check an earlier version's (`docs/custom-api.md`, "Protocol and storage profile").
The core says so as `freshCheck` on `inf:app:first-run`: the enabled connection holding the first mate's chosen model, and its models whose saved check no longer counts.
The caption names the connection ("Check Operator gateway again to begin"), then one sentence on the models the check covers and that checking may use billable tokens, then a primary **Check again**.
The words live in `src/renderer/src/app/firstRunGateWords.ts`, and the input reads "check your connection first" (`GATED_CHECK_PLACEHOLDER`).
**Check again** runs the check right there (`inf:accounts:custom:recheck`); a failure takes the sentence's place above the button, and a passing check closes the gate without a restart.
A short window keeps that sentence, since it says what the check may cost before it is pressed, and the band scrolls.
The provider chips stay below it for a person who would rather connect a subscription, and a Mac that controls another's first mate runs the same check there.

A person with only Claude on this Mac completes the first launch on it: the Claude chip goes straight to the Mac's own login (Claude signs in one way), the gate closes, the stage greets them, and the first mate - seated on Claude (`docs/architecture.md` §16.1) - answers the first turn.
`tests/e2e/first-launch.spec.ts` runs it against the mock provider through the SDK's own client, as a user the Keychain holds no Claude login for, so the sign-in never reaches the person's own (`tests/e2e/claudeSeat.ts`).

The gate is **derived, never flagged**: `FirstRunService` (`src/core/ firstRun.ts`) reads it as "no routable model can answer the first mate" - its provider's role and an account the seat can stand on (`Flagship.servesFirstmate`), the exact pre-flight `resolveModel` (`firstmateModelPick.ts`) performs before a session can be built.
The routing ladder it reads walks only the providers that can answer the first mate (`ModelSlots.firstmateRoutable`), so Antigravity, which runs crewmates only, never hides another subscription with its starter levels: an Antigravity account beside an OpenRouter key closes the gate on the key alone.
It is true on a fresh install, false the moment an account that can serve the first mate signs in - Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter with an API key, or Amazon Bedrock with your AWS sign-in (or a custom provider in the app's `models.json` exists, which is how dev and every other e2e run, or the dev-only local seat of `docs/local-orchestrator.md` is set) - and true again if the last such account is ever removed or cannot run (a Claude login with no Claude Code, which the stage names).
A provider outside the catalog counts only when the app's `models.json` defines it or the app's auth file saves its key (`PiAuthService.customProviderModels`): Pi also serves a built-in provider whose key it finds in the process environment, such as `OPENAI_API_KEY`, and a Windows app keeps its whole environment (`hostEnv.ts`), so such a key, which outlives an uninstall and a data wipe, never closes the gate on its own.
A seat that is only paused - its account refused, signed out or out of allowance by a typed cut-off the vault holds (`Flagship.standsOnCutOff`) - keeps the gate down: the pause card speaks for it, the input stays open, and the captain's words wait on the inbox (`docs/architecture.md` §16.8).
The renderer reads it over `inf:app:first-run` (a core channel on the frozen `app` namespace; `window.infinitary.app.firstRun`), at boot, on every quota push (one follows each account change), on every model change, and after the gate's own sign-in or fresh check; `FirstRunGate` (`src/renderer/src/app/FirstRunGate.tsx`) draws it and dissolves over `--dur-slow` when it closes.

## Joining the first mate on another Mac

One already running opens a group, a hairline apart, that offers the other way in: `YOUR FIRST MATE IS ON ANOTHER COMPUTER` with "+ Paste its link" and "+ Join by its address", which join the first mate on a computer the person already has instead (`docs/view.md`, "Joining").
On a Mac or an x64 or ARM64 Linux computer "+ Set up from your first mate's computer" leads them, with the three chips on their own line: its aside shows this computer's address, private network first, whether Remote Login is on, and the line to compare, and waits for that computer to add this one (`docs/view.md`, "Set up from your first mate's computer").
Once it does, this window opens that first mate by itself, with no relaunch, while nothing was done on this computer yet: no sign-in, connection, project or turn (`docs/view.md`, "Following along").
Another computer's "Set it up with commands", under its address form and on each of its stops, sets the first mate up there by commands instead (`docs/run.md`), in numbered steps under "Set me up on another computer with commands": install Infinitary there; start it, with `infinitary start-at-boot` ("Starting at boot"); make a link for this computer, with `infinitary link` ("A link by command"); and paste the link it prints here.
Each command sits in a mono box with its own Copy, and a line under the steps says a Mac types `/Applications/Infinitary.app/Contents/MacOS/Infinitary` in place of `infinitary`.
The last step's "Paste its link" opens One already running at its paste box, so the link joins as any pasted link does; its Cancel leaves One already running's chips.
When a connected subscription still cannot answer, the first mate's line keeps "Pick a computer that stays on.
Other computers need it awake."
These explanations stay visible in a short window, where the band scrolls.
After this app stops controlling that Mac it returns here, and one line under the three cards says which Mac it left, or that the Mac removed it.
The gate itself stays derived; the line only says what happened.

## Setting it up from here

Another computer opens "Set me up on another computer" (the captain's approval of INF-6207, part 2; design skill `components/devices/SetUpThere`, `src/renderer/src/devices/SetUpThere.tsx`): the address form Join by its address has, with its port field and the computers nearby, and "Set it up with commands" under it.
Continue runs seven steps in a list under "Setting up your first mate on studio", the one under way lit, each done step with what it found beside it:

1. **Read its SSH key** - the key line to compare, asked once before any sign-in, as Join by its address asks it; the step names the port where one was typed, and its stop names the port the person's SSH settings resolve.
2. **Sign in with your SSH key** - the person's own SSH, or that account's password once where the computer did not let the key in, which lets Infinitary's own key in.
3. **Check its system** - what it is, what it lacks, whether a Linux computer has systemd to start it at every restart, and who signed in.
   An account that already runs work for another first mate, or whose closed window joined one, stops with "studio already runs work for another first mate.", checked again as `infinitary` after a root sign-in, so two first mates never share that account's record.
   A root sign-in on Linux asks once whether to make an ordinary account named `infinitary` there; a yes makes it with root's SSH keys and linger on, and the setup goes on as that account, whose system is checked again as that account; the Ubuntu package still goes in over root's sign-in, since the new account may not install software.
   Infinitary open there already for that account stops the setup with "Infinitary already runs on studio." and **Connect to it instead**, which opens Join by its address with that address.
   Only an account where no Infinitary is open goes on: one that controls another computer, or an answer with no link, stops the setup, so a second copy never starts beside it.
4. **Send Infinitary** - the Ubuntu package where it applies (24.04 and 26.04), otherwise the copy for its system, kept in that account's own `~/Applications`, with the megabytes sent beside the step.
5. **Start your first mate there** - the kept copy's own `start-at-boot` (`docs/run.md`, "Starting at boot"), which starts the record that account already has, never a new one in its place.
6. **Connect from here** - port 47623: Join by its address's two requests, asked again every two seconds for up to a minute while the first mate there opens, or for as long as a Mac account that is not logged in waits for its login, which a line says.
   Its key line was said yes to at step 1, so it joins without asking again.
7. **Connect a subscription for it** - joined, the window starts over as that computer's, whose own first launch signs in from here.
   This computer joined it from its own first launch as a Mac that runs work, and that first mate's "Finish setting up" card for this computer (`docs/devices.md`) waits while no subscription answers it, so the subscription step shows first; once one answers, the stage greeting is recorded and the card follows it.

The first five are one core request, `inf:devices:home-at`, asked again with each answer as Join by its address asks (`src/core/devices/homeAt.ts`, `docs/devices.md`, "Setting the first mate up from a first launch").
A stop marks its step and says what stopped it and what to try (`homeAtRefusalLines`, `src/shared/homeAt.ts`), with **Ask again**, **Set it up with commands** and **Back** (to the address form, its fields kept), and a footer such as "4 more steps not started · nothing changed on studio", or that the first mate keeps running there once it started; once an account was made or the Ubuntu package went in, neither the footer nor the stop's own words say nothing changed, and the stop ends with Ask again or the commands instead.
The Ubuntu package's install asks for that account's password with the install question, as Settings' add does; the `infinitary` account made after a root sign-in has no password, so a password question there stops as the key not taken.
After it started, connecting is always tried, and Ask again tries it again; when it fails, a computer with no private-network address, a firewall that may keep it out, or a port that did not answer says so, with the one command to run there where there is one; a Linux account that does not linger shows the administrator's `loginctl enable-linger` line with its Copy.
Cancel stops at the next step: before step 5 the copy sent is deleted and nothing was started there; pressed during step 5 or after it, the first mate keeps running there, the stop says so without connecting, and Ask again connects to it.
Once an account was made or the package went in at that address, no later stop there says nothing changed until Continue asks a new address.
Leaving the screen while a step runs cancels the same way.
Every control is a button or field in tab order; the key line's question puts focus on Cancel, so Enter never says yes to a key unread, and each other question and stop puts it on its first button.

## The Diagnostics notice

A release build (one with a diagnostics destination) also shows, under the input, the disclosure the captain asked for on 2026-09-22: anonymous usage events with a random install ID, reset when Diagnostics is turned off and on, never what the person types - with "Turn off" beside "OK".
It is independent of the gate - it shows whether or not a model is connected - and it stays until its answer is saved; every event waits for it.
A refused Turn off or OK keeps the reason and last saved Diagnostics state beside the choices (`docs/sharing.md`).
The input reserves the notice's full height, and the gate stays above it in a scrolling band, including when refusal feedback needs more room.
The first-run steps themselves (the gate shown, the first sign-in, the first turn, the first crewmate's start, report and close) are Diagnostics' `ftue_*` events, each sent once per install.
`docs/sharing.md` is its home.

## The stage greeting

The captain's approved plan on INF-9573 (2026-12-05) replaces the five-page “How we work” welcome card for new profiles with an empty-stage greeting, so a new person's first card is the answer to their own ask rather than arriving behind a welcome card.
On an eligible new profile, the host commits no How we work card: when a usable model closes the gate, `FirstRunService` records `welcomeState: "consumed"`, `welcomedAt`, and `greetingState: "stage"` (`src/shared/firstRun.ts`).

While the gate is closed, `greetingState` is `"stage"`, no captain message has been accepted (`firstTurnAt === null`), and no card is up (`showsStageGreeting`), the empty stage shows the greeting in the gate caption's place under the first mate (`StageGreeting`, `src/renderer/src/app/StageGreeting.tsx`), and on iPhone and iPad on the empty Home stage (`PhoneStageGreeting`, `ios/Infinitary/InfinitaryApp/PhoneStageGreeting.swift`):

- Heading: “What should we work on first?”
- Line: “Tell me in the message box.”
  (Under the captain's `lesson: note` answer, how a crewmate works is taught in the first crewmate's note alone.)
- Starters lead: “Or start with one:” and four outcome starters:
  - **Build something new** drafts “Build me ” in the message box.
  - **Work in a folder on my computer** on the first mate's own computer opens the system's folder picker (`inf:app:choose-folder`), adds the chosen folder as a project (`pickProjectFolder`, `src/renderer/src/app/projectFolder.ts`), and drafts “In `<project>`, ” in the message box; Cancel changes nothing, and a refusal shows on the greeting's error line.
    In a view (`docs/view.md`) or on iPhone/iPad it drafts “Work in the folder ” instead.
  - **Clone a project** drafts “Clone the project at ” in the message box.
  - **Find something out** drafts “Find out ” in the message box.
- Under the four starters, behind a thin `--line-1` divider, sits the quieter `kunchenguid/firstmate` line from INF-9450: “Used kunchenguid/firstmate in a terminal before?” with **Move my projects over** (`startFirstmateMove`, `src/renderer/src/settings/firstmateMove.ts`), which opens the folder picker on the first mate's computer and drafts “Move my projects over from the kunchenguid/firstmate folder at `<path>`” (or the words alone in a view or on iPhone/iPad).

Every starter press drafts through `beginDraft`, sends nothing, and is refused while the message box is held (`mainMessageRefusal`).
Focus stays in the message box; Tab reaches each starter and Enter or Space activates it.
The greeting fits the smallest window without clipping or overlapping the message box, and leaves immediately at the first accepted message (`markFirstTurn` / `noteCaptainTurn`).
The first mate's context carries the stage greeting's English words (`STAGE_GREETING_TITLE`, `STAGE_GREETING_ANSWER` in `src/shared/stageGreeting.ts`) in `introduction` (`surface: "stage"`), without a composition wake.

An existing profile whose How we work welcome card (`welcomeCardId`) already exists keeps that card, rendered via `appBodyOf` and `wordedTitle` (`src/shared/welcome.ts`), and never shows the stage greeting.
On a first installation no What's new card follows it: the version is recorded quietly as the baseline once the greeting ends at the first accepted turn, or once an existing welcome card is closed (`docs/release-notes.md` "A first installation").

### Eligibility, commit and publication

Migration 58 distinguishes new app-data profiles from older installations.
Only a new profile initially needing a model persists `pending`.
Legacy profiles (even without a welcome stamp), fresh preconfigured starts, and prior captain activity, tasks, cards or user-registered projects are terminally `skipped`; the built-in personal workspace is not prior activity, and neither is an `operation` row (`hasPriorActivity` in `src/core/firstRun.ts`): the settled trail of an app change - during setup, the captain's own Settings changes (connecting, resuming, a crew slot, the first mate's model), which are how a new profile gets ready - or a host card's gate row, whose card already counts.
The delivery record is durable; the gate itself remains derived.

Pending reconciliation runs at boot, on readiness reads and account, serving/catalog, quota/liveness and local-seat changes.
The actual pinned model, or the normal initial automatic selection, must be available on the selected serving binding, with the required client and no known pause.
A pause-only closed gate does not qualify.
Unknown allowance is not zero; there is no paid health probe and no guarantee that the next request will succeed.
A supported local seat qualifies only an already pending setup.

On fresh readiness, `FirstRunService` records `welcomedAt`, `welcomeState: "consumed"`, and `greetingState: "stage"` in the first-run record without creating a card or waiting for inference, wake grouping, caption fade, or a quiet period.
No active task, crewmate or project work starts.
Profiles that already saved a `How we work` welcome card on an earlier install keep their `welcomeCardId` intact and do not receive `greetingState: "stage"`.

### Recovery and first input

Before commit, a write failure leaves `welcomeState` as `pending` for the next reconciliation or boot; otherwise usable input is not held.
After commit, restart restores `greetingState: "stage"` (or an existing profile's saved welcome card).
Dismissal, cleanup, copy changes, upgrade and reconnection never clear consumption or reissue the greeting.
`welcomedAt` means committed delivery for new installs, not viewing; old values remain compatible and still mean scheduling.
`welcomeCardId` retains identity for existing profiles that already had a saved welcome card.
This is at most one automatic greeting per app-data profile, not proof of reading.
Reset app data deliberately to start anew; release and development profiles stay separate.

Captain-turn acceptance and greeting delivery run synchronously before session work can yield.
An accepted ask first terminally skips a pending greeting; a committed stage greeting leaves the screen as soon as `firstTurnAt` is stamped.
Never delay, rewrite or co-batch an ask for the greeting.
Main-input and first-mate-thread turns stamp `firstTurnAt`; both end the stage greeting and the introductory hint.
The first mate's context carries the stage greeting's title and words (`STAGE_GREETING_ANSWER`) when `greetingState` is `"stage"` (or a saved welcome card's identity and body for an existing profile), without a composition wake.
Reconciliation never overwrites authored changes.
Obsolete typed welcome inbox requests are retired before draining; unrelated work and legacy cards remain intact.

The input's hint follows the record: the gated line while the gate is up; “give your first mate a task, or press/hold right ⌥ to talk” from creation until the captain's first accepted turn; then the standard hint.
`src/shared/firstRun.ts` is the one home of the unchanged strings and hint rule.

## The first turn

A new user who asks something for the first time sees the character spin and run hot, which reads as activity only once you know it.
So the first turn shows what every turn shows: the captain's message above the input, and under it the first mate's line with its spinning ember mark and "Working…" until its reply takes their place (`docs/composer.md` "The last turn").
Nothing is written above the character.

## The crewmate's state words

The captain's call of 2026-10-01 (task FI3-436, on a reviewed plan): ember and cyan mean working and idle, but nothing said so until a person pointed at a crewmate.
So for someone new, the first crewmate on the home stage carries its state in a word directly under it - "Working" while it is ember, "Idle" once it is cyan - and each word is taught once per profile.
No tour, legend, setting or dismiss control; colors, motion, the hover summary, the Tasks dots and the welcome note do not change.

`src/renderer/src/character/crew/stateWords.ts` is the pure, time-injected rule (like the character machine); `CrewOrbit` reads the painted frames on a 200 ms clock of its own (so it works while reduced motion holds one still frame, and its seconds are real seconds whatever the stage rate) and draws the one word on the anchors the model names use, 4 px under the solid: `--text-xs`, `--fg-2`, never the state's color.
The clock runs only while the crew can be seen (`figuresSeen` in `character/motion.ts`, `docs/renderer.md` "When the figures can be seen"); a stretch unseen longer than 1.5 s is a stalled clock, so each crewmate holds its state for 1 s again once shown.

- **When a word appears.**
  Only on a crewmate settled on its orbit (frame phase `orbiting`, never spawning or leaving) whose working blend has settled, after it has held that state for 1 s.
  The earliest crewmate in the state carries it.
  It hides while that crewmate's summary is open.
- **When it counts.**
  Only when shown in full: 6 s at full strength (fade in `--dur-med`, out `--dur-slow`) with the stage visible - the home view, no card over it, the window not hidden, someone at the computer.
  Any interruption (the crewmate closes or leaves, its color changes, a card opens, the summary opens on it, the window is hidden, nobody is at the computer or the clock stalls) cancels the showing, writes nothing, and the word is offered again on the next crewmate that qualifies.
  A crewmate idle for an instant before it is closed shows nothing and teaches nothing.
  The two words are independent.
- **Record.**
  `workingWordAt` and `idleWordAt` join `firstTurnAt` in the first-run record (`src/shared/firstRun.ts`), written through the core (`inf:app:first-run:crew-word`, `FirstRunService.noteCrewWord`) only when a showing completes, never overwritten.
  The first read of the record marks both as taught when the profile already has crew history (a `work` task on the board), so the decision is made at boot, before a new profile's first crewmate exists; an absent value reads as taught on the stage.
- **Reduced motion.**
  The fade is opacity alone over `--dur-fade`; with no blend to wait for, state alone settles a crewmate.

`stateWords.test.ts` pins the rule on a fake clock (an idle of a few frames before leaving, showings cut short by a card, a color change, a departure, the summary and a stalled clock, and one full showing); `firstRun.test.ts` the record.

## The first crewmate's note

The captain's call of 2026-11-20 (task INF-5532, on a reviewed plan): the moment the first mate hands an ask to a crewmate is where the app differs most from a chat, and nothing said what was happening.
So when a new person's first crewmate starts, the app shows one note, once per profile, titled “A crewmate is on it”.
Everything in it is app copy in `src/shared/firstCrewmateNote.ts`, never a model's, and no model is asked.

The body says the ask went to a crewmate that works in the background and can take a while, then draws two panels side by side: Now, “A crewmate works” and “No need to watch it”, beside the crewmate's tetrahedron in ember; Later, “A card comes back here” and “An answer or a choice”, beside a card in `--accent`.
Under them it says that an answer or a choice comes back as a card like this one and that cards are the only part that needs the person, and that the card can be put away while the work goes on.
The panels are boxes of text that wrap, not a drawing, so every language fits; on a narrow card the second panel moves under the first.
Between the first sentence and the panels, a send-off stage 180 px wide shows the real first mate sending a crewmate off into its orbit, as the center does when a crewmate starts, and Now's crewmate is the real one, 40 px, working (INF-5609).
Both are the app's own stage part (`docs/card-authoring.md`, "The app's own stage"), in the calm motion the welcome uses; a reader without the part shows no stage and Now's still tetrahedron.
Every run of words is a saved fact (`saidMark`) and the title's fact rides `cardWordsMark` (docs/i18n.md, "Saved facts"), so the window and the phone word the note in their own language when they draw it.
Its record keeps the note's sentences in English as its answer, without the panels.

It is a first-mate note committed with its completed answer through `CardService.addRecordedFirstmateNote`, the regular width, and one button, Got it, on Command-1.
It takes a reply, which the first mate answers (docs/card-threads.md, "Who answers a card").
It promises no system notification, and follows the standing notification rule like any note.

- **When.**
  On the first `task_started` the app broadcasts, of any kind of work, after the event reached every window (`createEventSeam`'s `attachFirstLaunch`, `FirstRunService.noteCrewmateStarted`).
- **Who.**
  Only a profile greeted by the stage or an earlier welcome (`welcomeState` `consumed`) that never started a crewmate.
  The first read of the record decides `firstCrewmateAt` with the crewmate state words: a profile that already has crew history is stamped as past it, so people already using Infinitary never see the note; a skipped profile gets its first start stamped and no note.
- **Once.**
  `firstCrewmateAt`, `firstCrewmateNoteId` and `firstCrewmateTaskId` join the first-run record (`src/shared/firstRun.ts`), written in the same commit as the note; `firstCrewmateTaskId` is cleared from the record once that crewmate's first on-stage card is decided, while `firstCrewmateAt` and `firstCrewmateNoteId` stay.
  Putting it away, a restart, an update and reconnection never show it again; a failed commit leaves the stamp unwritten, so the next start tries again.
- **The welcome steps aside.**
  If the welcome is still open at that moment, the app takes it down (resolution `first-crewmate-started`) before the note goes up, so there is one card at a time and the crewmate's first card later arrives on an open stage rather than behind the welcome (the captain's “replace”).
  Someone partway through the welcome's pages loses their place.
- **The note steps aside for its crewmate's first card.**
  If the note is still open when that first crewmate's first on-stage card arrives, the host takes the note down (resolution `first-crewmate-card-arrived`, `FirstRunService.noteCardArrived`) and the card takes the stage on desktop, iPhone and iPad, keeping INF-5532's aim that the first answer arrives on an open stage (INF-9573's approved `note-arrival` choice).
  This is a first-run exception to `STRATEGY.md`'s “A new card never takes the place of the one being read”; `STRATEGY.md` itself is unchanged.
  If the person is typing in the note's reply field (`CardDrafts.hasReplyDraft`, unsent words or queued notes) or waiting on a reply in the note's thread (`awaiting: "answer"`), the note stays and the card waits as new, and clearing `firstCrewmateTaskId` ensures later revisions or cards from that task leave the note in place across restarts.
  Startup checks open cards once (`FirstRunService.reconcileFirstCrewmateArrival`, called from `startFirstLaunch`'s `begin`) so a first card released inside `CardService`'s constructor at restart before live `cardPlaced` hooks bind is handled the same way.
  A card still held off stage (`awaiting: "close-out"`) or from another task leaves the note in place.
  The note stays in past cards as taken down by the app, and its once-only delivery is unchanged.
- **Other cards.**
  No new rule for the stage: if another card is shown, the note waits as new like any note.

`firstRun.test.ts` pins the record's rule and its bounded arrival check, and `tests/e2e/first-crewmate-note.spec.ts` walks a new profile from the gate through the note, the crewmate's first card taking the stage while the note is up, and after a restart putting that card away and starting a second crewmate with no second note and the working crewmate's state word on the open stage.
A journey that signs a new profile in through the gate and starts a crewmate puts the note away with `putAwayFirstCrewmateNote` (`tests/e2e/firstLaunch.ts`).

## The create-your-own-panel slot

The captain's calls of 2026-10-06 (FI3-1124, on a reviewed plan) and 2026-10-12: once someone's crewmates have finished three tasks, an empty slot at the top of the left rail teaches that they can make a panel of their own, and one click starts the ask.

- **What it is.**
  An empty outline a panel wide and 88 px tall, above Activity, with a plus over "Create your own panel" and "Tell your first mate what this should show", and a small Hide in its corner.
  It is the app's own chrome, not a panel: no title row, chevron or attribution, no rail slot, no manifest (`src/renderer/src/plugins/CreatePanelSlot.tsx`; its look is the design skill's `components/panel/Panel.prompt.md`).
  It docks the left rail as a panel does, and reserves card room as an expanded panel does, so a wide card never covers it.
- **When it shows.**
  While four typed facts hold (`showsCreatePanelSlot`, `src/shared/createPanelSlot.ts`): three of the captain's crewmates have finished their tasks, their panels are on, no panel of their own exists, and they have not hidden it.
  An installed panel, by someone else, is not one of their own.
- **A finished crewmate.**
  Work a crewmate started that closed done, whether merged, landed, answered on its card or built in place (`TaskService.finishedCrewmates`, read through `crewFacts` in `src/core/firstRun.ts`).
  A question or decision the first mate answered itself had no crewmate, work closed done before a crewmate started it was nobody's, and dropped work did not finish, so none of them counts; neither does a host note (the welcome, a release's note) or an `operation` row, the trail of an app change.
  `thirdCrewmateDoneAt` joins the first-run record, written once at the first read that finds three and never cleared, so a profile that already has three sees the slot at its next launch.
  A record an earlier version wrote, holding only `firstTaskDoneAt`, shows no slot until the third crewmate finishes.
  The window reads the record again when a task closes done (`task_changed`), so the slot comes without a relaunch.
  `firstTaskDoneAt`, the first task of the captain's that closed done (`TaskService.hasFinishedTask`), is still written for a view on an older version, which shows the slot from it.
  Each crew fact is one seeking read of the task record, never a list of every task: a record that lacks them decides them at boot, before the window opens (INF-2338).
- **The click.**
  The message box starts with "Make me a panel that shows " and the caret after it, focus in the field, through the store's `beginDraft`: words already typed stay after the prefix, and a second click changes no words.
  While the box is held - a recording, the dictation key's pick, the first-launch gate - the click is refused, as Go to the main message is (`mainMessageRefusal`).
  The finished sentence is an ordinary message; the first mate already sends a new panel for the rails to a crewmate on the personal workspace.
- **Where the panel lands.**
  A panel that names no place lands at the top of the left rail (`DEFAULT_PERSONAL_PLACEMENT`), where the slot was.
- **How it leaves.**
  As the first panel of the captain's own appears, and it returns if every one of them is removed.
  For good on its Hide, or on "hide it" to the first mate: both write `hiddenPanels` under its surface id `create-panel`, with one feed line and no card, and "show it again" brings it back.
  The slot is listed among the captain's surfaces, left rail, top; `app_change panel` hides or shows it, never moves it, and it takes none of a rail's panels.
  With the panels off it goes with them.
- **The keyboard.**
  Tab reaches it and then its Hide, F6 lands on it as the left rail's first part, and Enter or Space clicks it (`docs/keyboard.md`); it is not a command, because nobody repeats it.

`createPanelSlot.test.ts` pins the rule, `createPanelSlotStore.test.ts` the click and the Hide, `firstRun.test.ts` the first finished task an older view reads, `core.projects.test.ts` "hide it", and `tests/e2e/create-panel-slot.spec.ts` the journey, from the third finished crewmate on.

## What is deliberately not here

- No first-run flag, no tour of the window, no coach marks on it, no pre-seeded sample task; the stage greeting sits on the empty stage without opening a card, and the first crewmate's note stays inside its own.
- One surface teaches personalize, the create-your-own-panel slot above; there is no paragraph in the stage greeting, no reactive tip and no copy branch on the "Your panels" row.
- The input while gated does not park a typed turn; the captain chose the disabled input.
  `parkedCaptainTurn` stays what it was, the benched- flagship rung's.

## Sign-in and quota behavior

- The auth card ("A provider needs sign in") opens the Intelligence tab (effect target `subscriptions`), not General one click short of it.
  Its body names the provider the first mate could not reach and says to sign in again, or names a custom connection and says to press Edit and then Save in Settings → Intelligence to check it again (`FirstmateSeat.signInCardBody`).
  With no provider to name, it lists the ones that can serve the first mate: Codex, Grok, Claude, Kimi Code, Copilot or OpenCode Go, OpenRouter with an API key, or Amazon Bedrock with your AWS sign-in.
  It never quotes the failure: Pi's own text names its terminal sign-in and paths into the app's files, so the raw text stays on the turn's records.
- A failed session create (no model, a broken store) ends the ask the turn opened, as a failed question task, instead of stranding it until the next boot files it.
- The Intelligence tab's "as of · Refresh" header meta renders only once a quota snapshot has providers; an empty tab says nothing about when.

## Account model catalogs

Every account runtime now reads the app-scoped `models.json` (`PiAccountBackend` option `modelsPath`), keeping its own pi.dev overlay store beside its auth file (`ModelRuntimeOptions.modelsStorePath`).
A custom provider or a per-provider override in that file therefore serves an account exactly as it serves the base runtime.
It is what lets `tests/e2e/first-launch.spec.ts` connect a real, key-signed provider through the gate's own chip and still send every turn to the mock server: the file points OpenRouter at the mock and defines no custom provider, so the base runtime serves nothing and the gate is up until the key lands.

## Custom API connections

Custom API shares the Intelligence connection aside.
Paused save, checked-but-unselected save and crew-only placement keep the gate closed to work; only an enabled, checked custom model explicitly chosen for the first mate makes it ready.
Readiness remains derived from existing account/model settings, not a separate flag.
See `custom-api.md`.
