package com.getinfinitary.app.pictures

import androidx.compose.runtime.Composable

/** A screen the pictures take, by the name its files carry. */
class PicturedScreen(val name: String, val content: @Composable () -> Unit) {
    override fun toString() = name
}

/**
 * Every screen the Android check pictures in every [PictureVariant]; a screen the app gains joins this list in the
 * same change, so its pictures are the before and after its change shows (docs/testing.md, "Capturing pictures of a
 * change"). The theme sheet shows the generated theme and words every screen draws from.
 */
val PICTURED_SCREENS: List<PicturedScreen> = listOf(
    PicturedScreen("theme-sheet") { ThemeSheet() },
    PicturedScreen("card-log-reader") { CardLogPicture() },
    PicturedScreen("card-sound-strip") { CardSoundPicture() },
    PicturedScreen("card-stopped") { CardStoppedPicture() },
    PicturedScreen("task-timeline") { TaskTimelinePicture() },
    PicturedScreen("record-tabs") { RecordTabsPicture() },
    PicturedScreen("card-files") { CardFilesPicture() },
    PicturedScreen("task-files") { TaskFilesPicture() },
    PicturedScreen("sent-files") { SentFilesPicture() },
    PicturedScreen("address-typing") { AddressTypingPicture() },
    PicturedScreen("address-trust") { AddressTrustPicture() },
    PicturedScreen("address-password") { AddressPasswordPicture() },
    PicturedScreen("settings-notifications") { CardAlertsPicture() },
)
