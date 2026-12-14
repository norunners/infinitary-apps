package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** The Mac's soft-light pulse (face.ts): one arch of a sine `width` long, starting at `at`, and 0 outside it. */
fun pulse(t: Double, at: Double, width: Double): Double {
    val u = (t - at) / width
    return if (u <= 0 || u >= 1) 0.0 else sin(u * PI)
}

fun clamp01(x: Double): Double = max(0.0, min(1.0, x))

/** The Mac's band (face.ts): rises over `wa` from `a`, falls over `wb` from `b`. */
fun band(t: Double, a: Double, wa: Double, b: Double, wb: Double): Double = clamp01((t - a) / wa) * (1 - clamp01((t - b) / wb))

/** The nod's beat (replies.ts). */
fun nodBeat(t: Double): Double = pulse(t, 0.05, 0.3) + pulse(t, 0.36, 0.24) * 0.6

fun easeInOut(x: Double): Double = x * x * (3 - 2 * x)

fun easeOut(x: Double): Double = 1 - (1 - x).pow(2)

/** A run of points joined by straight lines, as SwiftUI's `addLines` builds one. */
internal fun linePath(points: List<Pt>): PenPath = PenPath().addLines(points)

internal fun circlePath(x: Double, y: Double, r: Double): PenPath = PenPath.ellipse(Rect(x - r, y - r, r * 2, r * 2))
