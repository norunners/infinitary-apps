# Infinitary on Google Play

The Android app's store listing, in the folder layout Gradle Play Publisher reads (`docs/android.md`, "The listing").
`android-release.yml`'s move job checks it with `node scripts/android-release.ts check-listing packaging/play-store --move` and publishes it before it moves a build.

- `listings/<locale>/title.txt`, `short-description.txt` and `full-description.txt` hold each catalog language's words, at most 30, 80 and 4,000 characters.
  They say what the App Store listing in `packaging/app-store/listing/` says, in its approved translations, for the Android app: its title, its subtitle as the short description, and its description without the parts the Android app does not have yet (several computers, alerts while the app is closed, and the sample), which return as each phase brings them.
- `listings/en-US/graphics/icon/icon.png` is the app icon, `.claude/skills/infinitary-design/assets/app-icon.svg` drawn at 512 by 512; Play rounds its corners.
- `listings/en-US/graphics/feature-graphic/feature-graphic.png` is the feature graphic, 1024 by 500 without alpha: the icon's mark and the Infinitary name in Space Grotesk on the icon's background.
- `listings/en-US/graphics/phone-screenshots/` takes at least two phone screenshots before the first move to the closed test; Play shows every language the English pictures unless a language has its own.

Play's locale codes differ from the App Store's: `ar` is `ar-SA` there, `ja-JP` is `ja`, `ko-KR` is `ko`, `ru-RU` is `ru`, `zh-CN` is `zh-Hans` and `zh-TW` is `zh-Hant`.
