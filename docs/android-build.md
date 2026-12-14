# Android build

The Android app lives in `android/`, a Gradle project of two modules.
`android/kit` is a plain Kotlin module that builds and tests on any JVM without Android: the phone's wire contract, its words and the facts it reads.
`android/app` is the Jetpack Compose app, package `com.getinfinitary.app`: whatever needs Android, such as resources, colors, Compose and the web views' assets.

## Versions

The versions live in `android/gradle/libs.versions.toml`, and the Gradle wrapper pins its own release and checksum in `android/gradle/wrapper/gradle-wrapper.properties`.
The build needs JDK 17 or later, an Android SDK named by `ANDROID_HOME`, and Go with the NDK while the Tailscale library has no build of its sources ("Tailscale").

- The app runs on Android 10 (API 29) and later, the first release whose System WebView Play updates apart from Android itself.
- It targets API 36, the level Play requires of app updates.
- It compiles against API 37.2, because the Compose release in its bill of materials and `androidx.core` refuse an older one.
- Kotlin, the Android Gradle plugin and Compose's bill of materials (which picks Material 3) are pinned together; a newer Compose release can raise the compile level again.

From `android/`, `./gradlew :kit:build :app:assembleDebug` builds both modules and `./gradlew :app:testDebugUnitTest` runs the app's tests in Robolectric on the JVM, with no device or emulator.
The same run draws each screen's pictures into `android/app/build/outputs/roborazzi/`, since `android/gradle.properties` turns Roborazzi's recording on; no picture is compared with a kept one.
`./gradlew :app:connectedDebugAndroidTest` runs the emulator journeys on a running emulator or a connected phone.
`./gradlew :app:fetchJourneyInputs` builds and downloads every file those journeys read with no device, which the Android check's fill on `main` runs after a passing build so its Gradle cache holds them (`docs/testing.md`, "The Android check on request").

## Tailscale

The app links a Go library, `libinfinitary_tailscale.so`, that wraps Tailscale's `tsnet` at the version the desktop's `tailscale-helper` pins (`android/tailscale`; `docs/android.md`, "Tailscale in this app").
`scripts/build-android-tailscale.sh` builds it for arm64-v8a, armeabi-v7a and x86_64 with the Go release `android/tailscale/go.mod` names and NDK 28.2.13676358, linked for 16 KB pages, which Play requires of apps targeting Android 15 and later.
Gradle's `tailscaleLibrary` task runs the script into `android/tailscale/build/jniLibs`, which the app packs; the script keeps a folder built from the same sources, so only a change to them needs Go and the NDK:

```sh
sdkmanager "ndk;$(bash scripts/build-android-tailscale.sh --print-ndk-version)"
```

Its notice, every module it links with each one's license and the Go runtime's, ships in the app as `assets/licenses/tailscale-NOTICE.txt`; `node scripts/generate-tailscale-licenses.ts` writes it beside the desktop helper's, and the desktop's code checks run it with `--check`.
The Android check restores main's build of the library or makes its own (`.github/actions/android-tailscale`), and `node scripts/android-alignment.ts <apk>` refuses an APK whose native library has a LOAD segment aligned below 16 KB, is not stored at a 16 KB boundary (`zipalign -c -P 16`), or lacks the Tailscale library for an ABI.

## Generated files

The same generators that write the iPhone app's files write the Android app's beside them, from the same sources, so the two phones never keep a second copy of the contract, the words or the theme.
Each generator's `--check`, which `pnpm check` runs, refuses an Android file out of step with its source, and a merge batch regenerates them as it does the iPhone's (`scripts/batch-regenerate.ts`); `.gitattributes` marks each one generated.
`scripts/phone-android.ts` names where each lands and how the generators write Kotlin.

- `scripts/generate-phone-contract.ts` writes `PhoneContract.generated.kt` in the kit, the Kotlin twin of the Swift contract: its constants, request and change names, limits, addresses, SSH commands and the words its facts are told in.
  It also writes the app's `PhoneCardWords.generated.kt`.
- `scripts/generate-messages.ts` writes each catalog language's `strings.xml`, `res/xml/locales_config.xml`, the kit's `PhoneMessages.generated.kt` and its fills table ("Words").
- `scripts/generate-phone-theme.ts` writes the app's `PhoneTheme.generated.kt` and `PhoneGlanceColors.generated.kt`, the kit's `PhoneColorThemes.generated.kt`, and `launch_background` in `res/values/colors.xml` and `res/values-night/colors.xml`, which Android draws before any Kotlin runs.
- `scripts/generate-phone-cards.ts` writes the card and panel hosts into `android/app/src/main/assets/cards/` with the card fonts.
- `scripts/generate-phone-settings.ts` writes the Settings words bundle, `assets/SettingsWords.generated.js`.
- `scripts/generate-phone-scene.ts` and `scripts/generate-phone-conversation.ts` write the scene's data into the app's assets and the shared fixtures into the kit's and the app's test resources.

The web bundles are built for Chromium 120 (`ANDROID_WEBVIEW_TARGET`), the System WebView a phone has after missing two years of updates.
Where that build matches the iPhone's Safari 18 one byte for byte, git keeps it once.

## Words

Every message reaches Android as a string resource, compiled and checked by Android's own resource compiler, in every language the catalog has; Android picks the language from the phone's own setting or the per-app language setting that `locales_config.xml` offers, and lays Arabic out right to left.

- A resource keeps English's kind in every language: a message English words by count is a `<plurals>` everywhere, so a language that words it one way, as Korean does, gives it one `other` form.
- Each blank is `%N$s`, where `N` is the blank's place in English's sorted blanks, so a translation that reorders its words keeps its fills.
- The count is a blank too: the app writes its digits with ICU, as the desktop's `Intl` does, where Java's `%d` would write Arabic in Arabic-Indic digits the desktop never shows.
- Each message is a function on `PhoneMessages`, such as `` PhoneMessages.`fileCancel`(`name` = name) ``, backquoted because some blanks are Kotlin keywords.
  A word is a getter, never a stored value, because Android changes the app's language without a new process.
- The debug build turns on Android's pseudo-locales (`isPseudoLocalesEnabled`), `en-XA` and `ar-XB`, which the resource compiler writes from the English `strings.xml` at build time: under `en-XA` every catalog word reads bracketed and accented, so the `languages` journey finds a word that skipped the catalog by its missing brackets, as the iPhone's does under Apple's pseudo-languages.
  The release bundle ships neither, and `locales_config.xml` lists only the catalog's languages, so Android's per-app language page never offers them; a journey sets one with `LocaleManager`, which needs no entry there.
- Each language's `strings.xml` also names its own catalog language in `catalog_language`, so the app reads which catalog language Android picked its words from, as the iPhone reads its string files' language: a phone language the catalog lacks reads `en`.
  The name is kept out of translation, so the pseudo-locales never rewrite it.

The kit cannot see the app's resources, so it reads words through `PhoneWords.source`, which the app sets to `ResourceWords`; `PhoneMessageFills.generated.tsv` gives each message's fills and count in the order the format numbers them, kept out of Kotlin because a table of every message passes the JVM's limit on one method's size.
`android/app/src/test/kotlin/com/getinfinitary/app/PhoneMessagesTest.kt` words every message in every language from the compiled resources and holds it to the catalog, reads every message bracketed under `en-XA`, and words every saved fact of the desktop's fixture as the desktop does.

## Frame timing

`android/benchmark` holds the app's Macrobenchmark journeys and the generator of its Baseline Profile.
Each journey joins a disposable test home, so it needs a computer: `node scripts/phone-test-home.ts <output-json-outside-the-project>` starts one (`docs/ios.md`, "Disposable verification"), its control address answers `link` with an `infinitary://join` link, and `adb reverse` gives the emulator that link's port and the control address's port at 127.0.0.1.
The journeys read both as instrumentation arguments, `joinLink` and `control`, and skip themselves without them.
A link joins once and `revised-scroll-card` raises its cards once, so each Gradle run takes a fresh test home and a fresh link.
It also starts with the app uninstalled (`adb uninstall com.getinfinitary.app`): an app still joined to an earlier test home opens that home out of reach without asking to join, so the first join of a run fails unless the app asks:

```sh
./gradlew :benchmark:connectedBenchmarkReleaseAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.joinLink='infinitary://join?...' \
  -Pandroid.testInstrumentationRunnerArguments.control=http://127.0.0.1:<port>
```

- `idleCrewScene` seeds 24 crewmates through the test home's `scene-drift-card` control, answers the card and measures the scene at rest.
  The scene draws on its own render thread, outside Compose's frames, which `FrameTimingMetric` never sees, so the renderer marks each frame with a `CrewScene#frame` trace section and the journey reads their average, longest and count with `TraceSectionMetric`.
  It starts the app cold each pass: an app process already running when the trace starts records those sections only some of the time.
- `cardSwipe` raises three cards through `revised-scroll-card` and flings the card row, tagged `card-row`, with `FrameTimingMetric`.
- `tasksScroll` seeds 24 crewmates through `scene-drift-card`, answers its card, opens Tasks and flings its list, tagged `tasks-list`, with `FrameTimingMetric`.

Macrobenchmark refuses emulators unless told otherwise, so the module passes `androidx.benchmark.suppressErrors=EMULATOR`.

`./gradlew :app:generateBaselineProfile` with the same two arguments runs `BaselineProfileGenerator` on the connected emulator and writes `android/app/src/main/generated/baselineProfiles/baseline-prof.txt`, which the release build compiles in through `profileinstaller`.
The app merges the profile into `src/main`, since the repository ignores every `release/` folder.
Commit the regenerated file after a change to the paths it walks: the app's start, joining, Home's cards, the crew scene and scrolling Tasks.
An emulator's timings catch regressions between two runs on the same emulator, never a real phone's frame budget (`docs/android.md`, "Quality without a phone of our own").
