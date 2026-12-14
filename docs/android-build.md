# Android build

The Android app lives in `android/`, a Gradle project of two modules.
`android/kit` is a plain Kotlin module that builds and tests on any JVM without Android: the phone's wire contract, its words and the facts it reads.
`android/app` is the Jetpack Compose app, package `com.getinfinitary.app`: whatever needs Android, such as resources, colors, Compose and the web views' assets.

## Versions

The versions live in `android/gradle/libs.versions.toml`, and the Gradle wrapper pins its own release and checksum in `android/gradle/wrapper/gradle-wrapper.properties`.
The build needs JDK 17 or later and an Android SDK named by `ANDROID_HOME`.

- The app runs on Android 10 (API 29) and later, the first release whose System WebView Play updates apart from Android itself.
- It targets API 36, the level Play requires of app updates.
- It compiles against API 37.2, because the Compose release in its bill of materials and `androidx.core` refuse an older one.
- Kotlin, the Android Gradle plugin and Compose's bill of materials (which picks Material 3) are pinned together; a newer Compose release can raise the compile level again.

From `android/`, `./gradlew :kit:build :app:assembleDebug` builds both modules and `./gradlew :app:testDebugUnitTest` runs the app's tests in Robolectric on the JVM, with no device or emulator.
The same run draws each screen's pictures into `android/app/build/outputs/roborazzi/`, since `android/gradle.properties` turns Roborazzi's recording on; no picture is compared with a kept one.
`./gradlew :app:connectedDebugAndroidTest` runs the emulator journeys on a running emulator or a connected phone.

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

The kit cannot see the app's resources, so it reads words through `PhoneWords.source`, which the app sets to `ResourceWords`; `PhoneMessageFills.generated.tsv` gives each message's fills and count in the order the format numbers them, kept out of Kotlin because a table of every message passes the JVM's limit on one method's size.
`android/app/src/test/kotlin/com/getinfinitary/app/PhoneMessagesTest.kt` words every message in every language from the compiled resources and holds it to the catalog, and words every saved fact of the desktop's fixture as the desktop does.
