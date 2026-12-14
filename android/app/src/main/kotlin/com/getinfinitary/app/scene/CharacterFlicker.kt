package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin

/** The same log token mapping and damped filament envelope as character/flicker.ts. */
object CharacterFlicker {
    fun intensity(tokens: Double): Double {
        val t = CharacterCatalog.shared.flicker
        val low = max(1.0, t["tokenMin"]!!); val high = max(low + 1, t["tokenMax"]!!)
        val k = clamp01((ln(max(low, tokens)) - ln(low)) / (ln(high) - ln(low)))
        return t["minBoost"]!! + (t["maxBoost"]!! - t["minBoost"]!!) * k
    }

    fun envelope(age: Double): Double {
        val t = CharacterCatalog.shared.flicker; val u = age / (t["durationMs"]!! / 1000)
        if (u < 0 || u >= 1) return 0.0
        val attack = if (u < 0.07) easeInOut(u / 0.07) else 1.0
        return attack * (1 - u).pow(1.7) * (1 + t["depth"]!! * sin(u * t["pulses"]!! * 2 * PI) * (1 - u))
    }

    fun wire(edge: Int, now: Double): Double = 0.62 + 0.34 * sin(now / 103 + edge * 2.17) + 0.12 * sin(now / 41 + edge * 4.91)
}
