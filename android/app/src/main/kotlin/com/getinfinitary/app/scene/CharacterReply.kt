package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Mode
import kotlin.math.PI
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** Native port of replies.ts. Desktop-generated traces exercise all five clips, including their gaze. */
data class CharacterReply(
    var pitch: Double = 0.0, var spin: Double = 0.0, var rot: Double = 0.0, var tx: Double = 0.0, var ty: Double = 0.0,
    var sx: Double = 1.0, var sy: Double = 1.0,
    var gaze: Gaze? = null,
    var pointer: Boolean = true, var suppressBlink: Boolean = false,
    var lid: Double = 0.0, var happy: Double = 0.0, var glow: Double = 0.0,
) {
    data class Gaze(val x: Double, val y: Double)
    data class Dot(val x: Double, val y: Double, val alpha: Double, val r: Double)

    companion object {
        fun saluteSnap(t: Double): Double {
            val u = clamp01((t - 0.2) / 0.24) - 1
            return 1 + 2.9 * u * u * u + 1.9 * u * u
        }

        val tickPoints = listOf(Pt(0.9, 0.7312), Pt(1.0584, 0.8984), Pt(1.384, 0.5112))
        val tickFirst = hypot(tickPoints[1].x - tickPoints[0].x, tickPoints[1].y - tickPoints[0].y)
        val tickTotal = tickFirst + hypot(tickPoints[2].x - tickPoints[1].x, tickPoints[2].y - tickPoints[1].y)

        fun alongTick(progress: Double): Pt {
            val d = progress * tickTotal; val first = d <= tickFirst
            val a = tickPoints[if (first) 0 else 1]; val b = tickPoints[if (first) 1 else 2]
            val k = if (first) d / tickFirst else (d - tickFirst) / (tickTotal - tickFirst)
            return Pt(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k)
        }

        fun tickDrawn(t: Double): Double = easeInOut(clamp01((t - 0.17) / 0.26))

        fun tickPen(t: Double): Pt? {
            if (t < 0.06 || t > 0.47) return null
            if (t >= 0.17) return alongTick(tickDrawn(t))
            val k = easeInOut(clamp01((t - 0.06) / 0.11)); val a = tickPoints[0]
            return Pt(a.x * k, -0.1 + (a.y + 0.1) * k + sin(k * PI) * 0.12)
        }

        fun tuckDot(t: Double): Dot? {
            if (t < 0.04 || t >= 0.58) return null
            if (t < 0.36) {
                val rise = easeOut(clamp01((t - 0.04) / 0.12))
                return Dot(0.58, -1.18 + (1 - rise) * 0.18 + sin((t - 0.04) * 2 * PI * 2.2) * 0.035 * rise, rise, 1.0)
            }
            val k = easeInOut(clamp01((t - 0.36) / 0.2)); val q = 1 - k
            return Dot(q * q * 0.58 + 2 * q * k * 1.1, q * q * -1.18 + 2 * q * k * -0.3 + k * k * -0.04, 1.0, 1 - 0.35 * k)
        }

        fun frame(mode: Mode, t: Double): CharacterReply {
            fun look(p: Pt) = Gaze(max(-1.0, min(1.0, p.x * 0.85)), max(-1.0, min(1.0, p.y * 0.8)))
            val f = CharacterReply()
            when (mode) {
                Mode.NOD -> {
                    val n = nodBeat(t)
                    f.pitch = -0.5 * n; f.ty = 0.045 * n; f.sx = 1 + 0.02 * n; f.sy = 1 - 0.04 * n
                    f.gaze = Gaze(0.0, 0.25 + 0.55 * n); f.happy = band(t, 0.1, 0.08, 0.68, 0.1); f.glow = pulse(t, 0.05, 0.3) * 0.8
                }
                Mode.SALUTE -> {
                    val wind = pulse(t, 0.0, 0.26); val tall = pulse(t, 0.2, 0.36)
                    f.spin = -0.2 * wind + PI / 2 * saluteSnap(t); f.pitch = 0.16 * tall
                    f.ty = 0.012 * wind - 0.03 * tall; f.sx = 1 + 0.045 * wind - 0.02 * tall; f.sy = 1 - 0.06 * wind + 0.05 * tall
                    f.gaze = Gaze(0.0, 0.1 - 0.3 * tall); f.pointer = false
                    f.lid = 0.5 * band(t, 0.02, 0.08, 0.36, 0.1); f.suppressBlink = true; f.glow = tall
                }
                Mode.TICK -> {
                    val drawn = tickDrawn(t)
                    f.rot = 0.06 * band(t, 0.08, 0.14, 0.62, 0.2); f.ty = 0.018 * pulse(t, 0.4, 0.2)
                    val pen = tickPen(t)
                    f.gaze = if (pen != null) look(pen) else if (t < 0.66 && drawn > 0) look(alongTick(0.55)) else Gaze(0.0, 0.15)
                    f.pointer = false; f.happy = band(t, 0.47, 0.06, 0.84, 0.1); f.glow = pulse(t, 0.41, 0.2) * 0.9
                }
                Mode.TUCK -> {
                    val gulp = pulse(t, 0.53, 0.22)
                    f.sx = 1 - 0.05 * gulp; f.sy = f.sx; f.pitch = 0.18 * band(t, 0.06, 0.14, 0.36, 0.18)
                    val dot = tuckDot(t)
                    f.gaze = if (dot != null) Gaze(look(Pt(dot.x, dot.y)).x, max(-1.0, dot.y * 1.1)) else Gaze(0.0, 0.1)
                    f.pointer = false; f.lid = pulse(t, 0.6, 0.26); f.suppressBlink = true; f.glow = gulp
                }
                Mode.AWW -> {
                    val shy = band(t, 0.05, 0.15, 0.8, 0.18)
                    val sway = sin((t - 0.12) * 2 * PI * 2.1) * 0.035 * band(t, 0.12, 0.12, 0.74, 0.16)
                    f.rot = -0.07 * shy + sway; f.ty = 0.012 * shy; f.sx = 1 - 0.045 * shy; f.sy = f.sx
                    f.gaze = Gaze(-0.55, 0.55); f.pointer = false; f.happy = band(t, 0.06, 0.1, 0.84, 0.12); f.glow = shy * 0.6
                }
                else -> {}
            }
            return f
        }
    }
}
