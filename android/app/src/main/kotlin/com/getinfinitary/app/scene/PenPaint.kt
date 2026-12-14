package com.getinfinitary.app.scene

/** A straight sRGB colour a render thread can use, components 0 to 1. */
data class PenColor(val red: Double, val green: Double, val blue: Double, val alpha: Double = 1.0) {
    fun opacity(value: Double) = PenColor(red, green, blue, alpha * value)

    /** The colour as Android's packed ARGB, alpha clamped as Core Graphics clamps it. */
    val argb: Int
        get() {
            fun byte(v: Double) = (v.coerceIn(0.0, 1.0) * 255 + 0.5).toInt()
            return (byte(alpha) shl 24) or (byte(red) shl 16) or (byte(green) shl 8) or byte(blue)
        }
}

class PenGradient(val stops: List<Stop>) {
    data class Stop(val color: PenColor, val location: Double)

    companion object {
        /** Colours spread evenly from 0 to 1, as `Gradient(colors:)` spreads them. */
        fun colors(vararg colors: PenColor) = colors(colors.toList())
        fun colors(colors: List<PenColor>) = PenGradient(
            colors.mapIndexed { i, c -> Stop(c, if (colors.size > 1) i.toDouble() / (colors.size - 1) else 0.0) },
        )
    }
}

sealed interface Shading {
    data class Color(val color: PenColor) : Shading
    data class Radial(val gradient: PenGradient, val center: Pt, val startRadius: Double, val endRadius: Double) : Shading
    data class Linear(val gradient: PenGradient, val startPoint: Pt, val endPoint: Pt) : Shading
}

enum class LineCap { BUTT, ROUND, SQUARE }
enum class LineJoin { MITER, ROUND, BEVEL }

/** SwiftUI's `StrokeStyle`, with its defaults. */
data class StrokeStyle(
    val lineWidth: Double = 1.0,
    val lineCap: LineCap = LineCap.BUTT,
    val lineJoin: LineJoin = LineJoin.MITER,
    val miterLimit: Double = 10.0,
    val dash: List<Double> = emptyList(),
    val dashPhase: Double = 0.0,
)

/** The two blends the painters use: normal source-over, and plus lighter, which adds, as the halo does. */
enum class PenBlend { NORMAL, ADDITIVE }

/**
 * How finely the scene draws its glow, which the quality level sets: Full blurs at the layer's own resolution, Light at
 * half of it, and Lean draws no blur passes, softening each glowing shape's edge by the blur's own spread instead.
 */
enum class GlowQuality { FULL, LIGHT, LEAN }
