# Infinitary on Android

The Android app is the second phone app beside the iPhone and iPad app (`docs/ios.md`), built from INF-10335's approved plan.
Like the iPhone app, it is a view of a computer, not a separate first mate or a place that runs work: it reads a computer through the published connection contract (`docs/contract.md`, `docs/connection.md`).
Its code lives in `android/`, which Phase 0 adds, and it reaches parity with the iPhone app in four phases, each ending at a gate the crew checks before the next phase starts.
The parity ledger at the end of this page names, for every part of the iPhone's check, its Android journey or the phase that builds it.

Each piece of this work is either an app change, which every Infinitary user meets, or a repo rule, which changes only how this project is built, checked and released.
The Android app, the desktop's knowledge of an Android phone and the phone generators' Android outputs are app changes.
The written rules, the Android lane in CI and the Play release workflow are repo rules.

## The rules both phone apps keep

The captain's phone principles hold on both phone apps (`docs/principles.md`):

- The phone apps add no feature the desktop app lacks unless the captain approves it first; the approved exceptions below hold on both.
- The center crew animation changes on the desktop app, the iOS app and the Android app in the same change, once the Android crew scene exists.
- VoiceOver, TalkBack and other accessibility work waits until the captain asks for it.
- From the Phase 3 gate, every phone change edits both phone apps in the same change ("The two phone apps stay equal").

### Approved exceptions

Each feature the captain approved for the iPhone beyond the desktop has an Android form, built in Phase 3:

| iPhone | Android |
| --- | --- |
| The Home Screen widget (`docs/ios.md`, "The Home Screen widget") | A home screen widget in Jetpack Glance that shows the same record: waiting and working totals, up to four waiting cards and up to three working tasks, with the same `infinitary://open/...` links. |
| Shortcuts: Message your first mate, Check what's waiting and Open a waiting card (`docs/ios.md`, "Shortcuts") | The same three actions as app shortcuts, with the same send limits and the same answers when the computer is out of reach. |
| The sample (`docs/ios.md`, "The sample") | The same sample cards and tasks on the first screen, before the phone joins a computer. |

## Phases

| Phase | What it builds | Where people get it | Gate |
| --- | --- | --- | --- |
| 0 · Foundations | The desktop recognises an Android phone; the phone generators write the Android app's files; the Android lane in CI; these rules; an answer on issue #201 | Nowhere yet | A bare app builds, runs its logic tests and takes its pictures in CI |
| 1 · MVP | Joining by camera code, pasted link, `infinitary://join` and nearby computers; Home cards with answers, replies, threads and drafts; Tasks, Activity, Stop, Steer and Continue, and the project filter; the message box with photos; the crew scene; 11 languages, themes, color themes and text size; Settings basics; compact and wide layouts and a hardware keyboard | Google Play's internal track, then a closed test | Every ledger part Phase 1 owns has a passing emulator journey, the emulator tiers hold their scene levels, Play's pre-launch report shows no crash or ANR, and an install from the internal track joins a computer |
| 2 · Away from the computer | Card alerts through Firebase Cloud Messaging, sealed end to end; several computers; joining by address over SSH; Tailscale inside the app; panels, files on cards, take over and secrets approvals; Google in Settings; updating the computer | The closed test | Alerts arrive on an emulator held idle in Doze, and the relay sees only sealed bytes |
| 3 · Parity | The approved exceptions; every Settings page; tablets, foldables and stylus; the Play listing in 11 languages | Google Play production, on the captain's ask | Every part in `PHONE_PARTS` has an Android journey and the parity ledger is empty; "The two phone apps stay equal" takes effect |

Phase 2 and Phase 3 each start with a plan of their own, which the captain approves before its building starts.
The crew builds Phase 0 and Phase 1; outside contributors take later parts the crew lists as open for them (the captain's community answer on INF-10335).
Android 10 is the lowest version the app supports.

## Architecture

The app is native Kotlin with Jetpack Compose screens and Material 3 components (the captain's toolkit answer on INF-10335).

- **The kit.**
  The iPhone's `InfinitaryKit` is ported to plain Kotlin: the session (hello, replay and catch-up, frame parts, pings, silence watch, dial rounds and reach states), pinned TLS 1.3 with a client certificate, the push seal and the task rules.
  The phone's private key stays in Android Keystore, in StrongBox where the phone has it.
  The kit's tests replay the same fixtures the iPhone kit reads, so both phones read the computer alike.
- **Generated parts.**
  Each phone generator (`generate-phone-contract.ts`, `generate-phone-theme.ts`, `generate-phone-scene.ts`, `generate-phone-conversation.ts`, `generate-phone-cards.ts`, `generate-phone-settings.ts` and the phone's message files from `generate-messages.ts`) writes an Android output beside its iPhone one, and `pnpm check` holds both fresh.
  Words go to `strings.xml` with plurals in every catalog language, Arabic right to left.
- **Cards and panels.**
  Card and panel bodies run the generated card runtime in a sandboxed Android System WebView, with a page for the card shown and its neighbours, capped by the phone's memory class.
- **The crew scene** is described below.
- **The device system.**
  The desktop knows an Android phone as its own device system in the connection contract, through a named contract change that keeps older views reading a phone (`docs/contract.md`).

### The crew scene

The crew scene draws on its own `SurfaceView` with its own render thread and `Choreographer` clock, so a slow scene frame never stalls a swipe or a tap on the Compose screens.
Its painters port the iPhone's (`PhoneCharacter`, `PhoneCrewPainter`, `Character*`, `PhoneScene*`) and keep replaying the desktop's traces from `generate-phone-scene.ts`.
A GLES 3.0 pen ports the iPhone's GPU pen and its shaders, and an `android.graphics.Canvas` pen is its reference; the two agree on at least 99.5% of pixels within 4/255, as on the iPhone.
The scene asks for its frame rate with `Surface.setFrameRate`, reports its work to an ADPF performance hint session on Android 12 and later, and reads the thermal headroom on Android 11 and later.

The scene steps through four quality levels by measured frame time and heat, never by a list of phone models.
A level changes softness and smoothness, never the crew's formation, paths or state colors.

| Level | Frame rate | How it draws |
| --- | --- | --- |
| Full | up to 120 Hz | Every effect, as on the iPhone |
| Light | 60 Hz | Glow blurred at half size |
| Lean | 30 Hz | Glow from pre-drawn sprites, no blur passes; Battery Saver caps the scene here |
| Still | one frame | One settled frame, when animations are removed, the scene is hidden or the app is in the background |

It steps down after 3 late frames in 2 seconds, or when the thermal headroom passes 0.75.
It steps up after 20 seconds with no late frame and headroom under 0.5, and each phone starts at the last level it held steady.
These thresholds are starting values that the emulator tiers tune.

### Floating surfaces

The iPhone draws Liquid Glass on four surfaces: the top strip, the floating message box, the change notice and sheets.
On Android those four are frosted, blurred and tinted, on Android 12 and later while the scene holds Full or Light; everywhere else, and whenever Android turns window blur off, they draw the solid panel the iPhone draws before iOS 26 (the captain's glass answer on INF-10335).
Both looks are pictured in the checks.
The app keeps Infinitary's own tokens, fonts and color themes and does not use Dynamic Color; the design skill's `components/devices/PhoneView.prompt.md` gains an Android section before the first screen is built.

## Quality without a phone of our own

The crew owns no Android phone, so the app's quality rests on emulators and Google Play's free pre-launch report (the captain's devices answer on INF-10335).
No paid cloud phone lab runs; adding one waits for a new answer from the captain.

1. **Logic tests** run on the JVM and replay the iPhone kit's fixtures and the Android outputs of the phone generators, on every Android change.
2. **Screen pictures** are taken with Roborazzi in light and dark, in Arabic, at 200% font size, and at compact, wide and folded sizes, on every Android change; they are the before and after pictures each changed view needs (`docs/testing.md`, "Capturing pictures of a change").
3. **Emulator journeys** drive whole flows with Compose UI tests against a disposable desktop home launched through `tests/e2e/launch.ts`, on request, dealt into jobs by the parts a change reaches.
4. **Emulator tiers** stand in for a low, mid, high, foldable and tablet phone by memory, screen size and refresh rate, and hold the scene to its level and frame budget; an emulator draws with neither a real phone's graphics driver nor its heat, so these budgets catch regressions, not every phone's behavior.
5. **Play's pre-launch report** installs every uploaded build on Google's own phones and reports crashes, ANRs, accessibility warnings and screenshots.
6. **The closed test** brings people from issue #201 onto the app from Phase 1, and Android vitals report their crash and ANR rates.

## CI and releases

The Android lane is `android.yml` on GitHub's free `ubuntu-24.04` runners: it runs on request and from releases, never on pull requests, as `phone.yml` does.
It takes no time from the phone Macs, and Android jobs never go to their queues.
`android/**` stays out of the desktop's branch check and `main`'s full check, as `ios/**` does.
The swept batch runs the logic tests and pictures when a batch member changes `android/` or a phone generator; journeys stay on request.
How a task requests it and how its journeys are chosen is `docs/testing.md`'s, "The Android check on request".

## Releases on Google Play

`.github/workflows/android-release.yml` is dispatched from merged `main` with a numeric Android `version`, such as `0.1.0`; a dispatch from a branch is refused before anything is built.
Every job runs on GitHub's free `ubuntu-24.04` runners and checks out the commit the dispatch recorded; none takes a Mac.
The version code is the workflow's run number, so every upload has a new one, and Play refuses a version code it already holds.
A rerun of an upload is refused, as `ios-release.yml` refuses one, by the bundle job itself before it lays out the upload key, since rerunning failed jobs keeps the first attempt's request checks.
An upload whose outcome is unknown is never sent again: Play Console's internal track shows what it holds, and a new request uploads under a new version code.
`scripts/android-release.ts` runs each step.

An upload runs four jobs in order, each only after the one before passed:

1. **Android checks.**
   The whole Android lane, `android.yml`, at the recorded commit, with every emulator journey part.
2. **The bundle.**
   `:app:bundleRelease` builds the release app bundle with R8 in full mode and resource shrinking, and with the Baseline Profiles the libraries ship, such as Compose's, and the app's own once it writes one.
   The build signs it with the upload key, and a check refuses a bundle that `jarsigner` does not verify, or one without a Baseline Profile or the R8 mapping Play needs to read its crash reports.
   Gradle Play Publisher then uploads it to Play's internal track through the service account.
   The signed bundle is kept as the run's artifact for 14 days; it holds no secret.
3. **The internal track.**
   The job reads Play's internal track back and passes only when it holds the build's version code in a completed release.
   Play offers no API for the pre-launch report, so the run's summary says where to read it: Play Console, Test and release, Pre-launch report, about an hour after the upload.
4. **The tag.**
   The build's source commit is tagged `android-v<version>`, apart from the desktop's `v<version>` and the iPhone's `phone-v<version>`, as "The phone's tag" in `docs/ios.md` says; it is the only job whose token may write.

Play App Signing holds the key the installed app is signed with, so the upload key only proves that an upload came from this project, and Google can replace a lost one.
The upload key and the service account's key are kept in Infinitary's Secrets and copied to the `android-release` environment, which only `main` may use; only the bundle, internal track and move jobs name it, and the bundle job reads `main`'s Gradle cache without writing one.

A move sends a build the internal track already holds to the closed test (Play's `alpha` track) or to production: dispatch with `move` and `build`, the upload run's number.
Each move asks the captain first, as TestFlight's external groups and the App Store do.
The move job checks the listing, publishes it from `packaging/play-store/` and moves the build in one committed edit; Play reviews the build before testers or people get it.
The closed test's testers are the people from issue #201, as a Google Group the crew makes and adds to the closed track in Play Console in the task's browser, after the captain signs in and on their yes.

A view-breaking desktop release waits for the Android build as well as the iPhone's (`docs/alpha.md`, "The phone goes first").

### The one-time Play setup

The crew does the setup after merge; the captain gives only the sign-ins and the consents each step names.

1. The captain signs in to Play Console and Google Cloud in the task's browser.
2. In Play Console, the crew creates the app **Infinitary** with the package `com.getinfinitary.app`, and accepts Play App Signing on the captain's yes.
3. The crew makes the upload key, a PKCS #12 keystore whose one key has the alias `upload` and the same password as the store, inside an `infinitary-secrets-axi bring` run, which keeps the keystore and its password in Infinitary's Secrets without any agent seeing them.
4. In Google Cloud, the crew makes a service account and keeps its JSON key in Secrets the same way, then invites it in Play Console's Users and permissions with release permission for this app only.
5. On the repository, the crew creates the `android-release` environment through GitHub's API, allows deployments only from `main`, and sets `ANDROID_UPLOAD_KEYSTORE` (the keystore in base64), `ANDROID_UPLOAD_KEY_PASSWORD` and `PLAY_SERVICE_ACCOUNT_JSON` from Secrets with `infinitary-secrets-axi inject`.
6. Play takes a new app's first bundle only from Play Console: the crew dispatches with `hand_upload`, which builds, checks and keeps the signed bundle without sending it, and uploads that bundle to the internal track in the task's browser.
   Every later upload goes through the workflow.

### The listing

`packaging/play-store/` keeps the store listing in the layout Gradle Play Publisher reads: each catalog language's title, short description and full description, and the icon and feature graphic.
`packaging/play-store/README.md` says where each part comes from.
A move refuses a listing with fewer than two phone screenshots; they join the listing with the Phase 1 screens.
Once a production move is live in Play, `GOOGLE_PLAY_PAGE` in `src/shared/sitePages.ts` gets the listing's address, so the desktop's Get the app step and `infinitary link --phone` name Google Play beside the App Store.

## The parity ledger

Every part of the iPhone's check (`PHONE_PARTS` in `scripts/phone-test-plan.ts`) has a row here.
The Android column names the part's Android journey once it exists, or the phase that builds it until then.
A part the iPhone gains adds a row in the same change, and a part the Android app gains replaces its phase with its journey.
The ledger is empty when every row names a journey, which is the Phase 3 gate.

| iPhone part | iPhone test | Android |
| --- | --- | --- |
| `join-read` | `testJoinAndRead` | Phase 1 |
| `join-activity` | `testActivityAndCatchUp` | Phase 1 |
| `join-away` | `testAwayLeaveAndRemoved` | Phase 1 |
| `task-updates-bottom` | `testTaskListStartAtBottom` | Phase 1 |
| `task-updates-middle` | `testTaskListStartInMiddle` | Phase 1 |
| `task-updates-finish` | `testTaskListFamilyFinishes` | Phase 1 |
| `task-updates-start` | `testTaskListFamilyStarts` | Phase 1 |
| `task-updates-finish-middle` | `testTaskListFamilyFinishesInMiddle` | Phase 1 |
| `task-updates-open-done` | `testTaskListOpensDoneAtBottom` | Phase 1 |
| `task-updates-short` | `testTaskListShortListKeepsPosition` | Phase 1 |
| `task-updates-finish-short` | `testTaskListFamilyFinishesToFit` | Phase 1 |
| `talk-drafts` | `testDraftsAcrossHomes` | Phase 1 |
| `cards-merge` | `testMergeCard` | Phase 1 |
| `cards-files` | `testCardFiles` | Phase 2 |
| `task-files` | `testTaskFiles` | Phase 2 |
| `cards-form` | `testCardForm` | Phase 1 |
| `cards-media` | `testCardMediaAndBody` | Phase 1 |
| `address` | `testJoinByAddress` | Phase 2 |
| `pick` | `testMenuPickSurvivesAWorkspaceRedraw` | Phase 1 |
| `cards-revise` | `testRevisionKeepsTheThreadShowing` | Phase 1 |
| `cards-top-bar` | `testCardTopBar` | Phase 1 |
| `cards-revised-scroll` | `testRevisedCardScrollsToItsChoices` | Phase 1 |
| `project-filter` | `testProjectFilter` | Phase 1 |
| `project-filter-cards` | `testProjectFilterCards` | Phase 1 |
| `tasks-rest` | `testTasksRestAtWorkingsEnd` | Phase 1 |
| `scene-drift` | `testFirstMateStaysWhereDraggedAfterCards` | Phase 1 |
| `cards-new` | `testNewCardsWalk` | Phase 1 |
| `cards-reader` | `testReaderCardUnsafeLine` | Phase 1 |
| `cards-edges` | `testCardRowEdges` | Phase 1 |
| `cards-swipe` | `testCardsSwipeToDecide` | Phase 3 |
| `cards-place` | `testThreadKeepsItsPlace` | Phase 1 |
| `cards-notes` | `testCardNotes` | Phase 1 |
| `cards-diagram` | `testCardDiagramCover` | Phase 1 |
| `cards-secret` | `testSecretAskKeptFromPhone` | Phase 2 |
| `cards-secret-bring` | `testSecretBringFromPhone` | Phase 2 |
| `cards-drafts` | `testCardDrafts` | Phase 1 |
| `cards-run` | `testRunCard` | Phase 1 |
| `cards-reads` | `testCardLiveReads` | Phase 1 |
| `keyboard-pinned` | `testKeyboardOverPinnedCard` | Phase 1 |
| `keyboard-scrolling` | `testKeyboardOverScrollingCard` | Phase 1 |
| `keyboard-ways-out` | `testKeyboardWaysOut` | Phase 1 |
| `body-field` | `testCardBodyFieldKeyboard` | Phase 1 |
| `card-questions` | `testCardQuestionSteps` | Phase 1 |
| `google` | `testGoogleSignInAndOut` | Phase 2 |
| `settings-pages` | `testSettingsPages` | Phase 3 |
| `languages` | `testLanguages` | Phase 1 |
| `sample` | `testSample` | Phase 3 |
| `panels-files` | `testPanelFiles` | Phase 2 |
| `panels` | `testPanelsTab` | Phase 2 |
| `fold` | `testLayoutFollowsTheFold` | Phase 3 |
| `take-over` | `testTakeOverFromThePhone` | Phase 2 |
| `push` | `testCardPushes` | Phase 2 |
| `homes` | `testSeveralComputers` | Phase 2 |
| `weak-link` | `PhoneWeakLinkTests` (kit tests) | Phase 1, as JVM kit tests |
| `sent-rows` | `testSentPicturesAndFiles` | Phase 2 |
| `tailscale` | `testTailscaleInApp` | Phase 2 |
| `talk-tasks` | `testTasksAndSteer` | Phase 1 |
| `cards-carried` | `testCardChoiceCarries` | Phase 1 |
| `talk-compose` | `testComposeAndSend` | Phase 1 |
| `rest` | `testCharacterAndPastChoices` | Phase 1 |

The approved exceptions have no part in `PHONE_PARTS` beyond `sample` and `cards-swipe`: the widget and app shortcuts are checked by their own tests in Phase 3, as `PhoneGlanceTests` and `PhoneShortcutTests` check them on the iPhone.
