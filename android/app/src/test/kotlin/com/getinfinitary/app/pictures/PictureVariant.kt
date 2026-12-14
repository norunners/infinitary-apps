package com.getinfinitary.app.pictures

/**
 * The looks every screen is pictured in (docs/testing.md, "The Android check on request"): light and dark, Arabic
 * right to left and text at 200% at a phone's compact size, and the wide and folded sizes in light.
 * Each picture is drawn at density 2 (xhdpi), so its pixels are twice its size in dp.
 */
enum class PictureVariant(
    val label: String,
    val widthDp: Int,
    val heightDp: Int,
    val dark: Boolean = false,
    val locale: String = "en",
    val fontScale: Float = 1f,
) {
    Light("light", COMPACT_WIDTH, COMPACT_HEIGHT),
    Dark("dark", COMPACT_WIDTH, COMPACT_HEIGHT, dark = true),
    Arabic("arabic", COMPACT_WIDTH, COMPACT_HEIGHT, locale = "ar"),
    LargeText("font-200", COMPACT_WIDTH, COMPACT_HEIGHT, fontScale = 2f),

    // A tablet held sideways, Material's expanded width.
    Wide("wide", 1280, 800),

    // A book-style foldable's inner screen, opened flat: Material's medium width.
    Folded("folded", 673, 841),
}

// A mid-range phone held upright, Material's compact width.
private const val COMPACT_WIDTH = 411
private const val COMPACT_HEIGHT = 891

const val PICTURE_DENSITY = 2
