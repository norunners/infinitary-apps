package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min

/**
 * The first mate's calm listening (calm.ts, docs/renderer.md, "The character"), from the desktop's own numbers: while it
 * listens the rings stand still in the app icon's pose and only their light moves, in a slow breath that rises from off
 * to full in no less than `riseS` and falls in no less than `fallS`, so nothing flashes.
 */
data class CharacterCalm(
    /** The rings' own light, moved only at the fade rates. */
    var ring: Double = 0.0,
    /** When listening began, seconds on the scene's clock, for the slow breath's phase. */
    var listenAt: Double = 0.0,
    var wasListening: Boolean = false,
) {
    fun step(listening: Boolean, dt: Double, now: Double) {
        if (listening && !wasListening) listenAt = now
        wasListening = listening
        ring = fade(ring, if (listening) breath(now - listenAt) else 0.0, dt)
    }

    /** The light on ring `index` (0 outer, 1 inner). */
    fun light(index: Int): Double = ring * if (index == 0) 1.0 else 0.85

    companion object {
        private val tuning get() = CharacterCatalog.shared.calm
        val riseS get() = tuning["riseS"]!!
        val fallS get() = tuning["fallS"]!!
        val breathS get() = tuning["breathS"]!!
        val breathMax get() = tuning["breathMax"]!!

        /** The rings' rest angles (outer, inner): outer point up, inner flat side up. */
        val rest get() = listOf(tuning["restOuter"]!!, tuning["restInner"]!!)

        /** One frame's step of a light toward where it is going, bounded by the fade rates. */
        fun fade(from: Double, toward: Double, dt: Double): Double = from + max(-dt / fallS, min(dt / riseS, toward - from))

        /** The slow breath's ring light `since` seconds after listening began. */
        fun breath(since: Double): Double = breathMax * (0.5 - 0.5 * cos(since / breathS * 2 * PI))
    }
}
