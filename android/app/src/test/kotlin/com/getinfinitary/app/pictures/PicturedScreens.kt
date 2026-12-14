package com.getinfinitary.app.pictures

import androidx.compose.runtime.Composable

/** A screen the pictures take, by the name its files carry. */
class PicturedScreen(val name: String, val content: @Composable () -> Unit) {
    override fun toString() = name
}

/**
 * Every screen the Android check pictures in every [PictureVariant]; a screen the app gains joins this list in the
 * same change, so its pictures are the before and after its change shows (docs/testing.md, "Capturing pictures of a
 * change"). The app has no screen of its own yet, so the theme sheet stands in until the first one lands.
 */
val PICTURED_SCREENS: List<PicturedScreen> = listOf(
    PicturedScreen("theme-sheet") { ThemeSheet() },
)
