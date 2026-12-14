package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin

/** Replies and fidgets use the same light and line-art primitives as the desktop, with no image runtime. */
object CharacterGarnish {
    fun draw(p: CharacterPose, pen: ScenePen, c: Double, r: Double, size: Double, color: PenColor, eyes: List<Pt>, pose: (Double, Double) -> Pt) {
        val t = p.progress; val px = size / 280
        fun dot(x: Double, y: Double, radius: Double, alpha: Double) {
            pen.fill(circlePath(x, y, radius), Shading.Color(color.opacity(alpha)))
        }
        fun line(points: List<Pt>, width: Double, alpha: Double) {
            pen.stroke(linePath(points), Shading.Color(color.opacity(alpha)), StrokeStyle(lineWidth = width, lineCap = LineCap.ROUND, lineJoin = LineJoin.ROUND))
        }
        if (p.mode == Mode.PONDER) {
            val k = band(t, 0.1, 0.2, 0.85, 0.15); val angle = t * 9
            dot(c - r * 0.75 + cos(angle) * r * 0.16, c - r * (0.95 + t * 0.25) + sin(angle) * r * 0.08, 2.2 * px, 0.9 * k)
        }
        if (p.mode == Mode.CELEBRATE) {
            val k = band(t, 0.12, 0.1, 0.7, 0.3)
            for (i in 0 until 8) {
                val a = i / 8.0 * 2 * PI; val x = c + cos(a) * r * 1.5; val y = c + sin(a) * r * 1.5
                line(listOf(Pt(x - 3 * px * k, y), Pt(x + 3 * px * k, y)), 1.2 * px, k)
                line(listOf(Pt(x, y - 3 * px * k), Pt(x, y + 3 * px * k)), 1.2 * px, k)
            }
        }
        if (p.mode == Mode.FIDGET && p.variant == Fidget.ORBIT) {
            val k = band(t, 0.08, 0.12, 0.88, 0.12); val angle = -PI / 2 + easeInOut(clamp01((t - 0.1) / 0.75)) * 2 * PI
            for (ghost in 0 until 3) {
                val g = ghost.toDouble(); val a = angle - g * 0.16
                dot(c + cos(a) * r * 1.18, c + sin(a) * r * 0.85, (2.4 - g * 0.5) * px, (0.9 - g * 0.3) * k)
            }
        }
        when (p.mode) {
            Mode.SALUTE -> {
                val k = pulse(t, 0.18, 0.34); val sweep = CharacterReply.saluteSnap(t); val center = pose(c, c)
                for (base in listOf(-2.2, 0.94)) {
                    for (j in 0 until 3) {
                        val a = base + sweep * 0.9; val length = 0.9 * k
                        val arc = CharacterSky.path(12) { u ->
                            val angle = a - length * (j + 1) / 3 + u * length / 3
                            Pt(center.x + cos(angle) * r * 1.22, center.y + sin(angle) * r * 1.22)
                        }
                        pen.stroke(arc, Shading.Color(color.opacity(0.8 * k * (1 - j * 0.3))), 1.4 * px)
                    }
                }
            }
            Mode.TICK -> {
                val drawn = CharacterReply.tickDrawn(t); val fade = 1 - clamp01((t - 0.64) / 0.22); val flash = pulse(t, 0.41, 0.2)
                fun point(q: Pt) = Pt(c + q.x * r, c + q.y * r)
                val path = arrayListOf(point(CharacterReply.tickPoints[0]))
                if (drawn * CharacterReply.tickTotal > CharacterReply.tickFirst) path += point(CharacterReply.tickPoints[1])
                path += point(CharacterReply.alongTick(drawn))
                line(path, 5.5 * px, (0.16 + 0.22 * flash) * fade); line(path, 1.9 * px, (0.85 + 0.15 * flash) * fade)
                CharacterReply.tickPen(t)?.let { dot(c + it.x * r, c + it.y * r, 2.4 * px, 0.95 * clamp01((t - 0.06) / 0.04)) }
                val end = point(CharacterReply.tickPoints[2])
                for (i in 0 until 5) {
                    val a = -PI * 0.95 + i * 0.42; val from = r * (0.08 + 0.1 * (1 - flash)); val to = from + r * 0.07 * flash
                    line(listOf(Pt(end.x + cos(a) * from, end.y + sin(a) * from), Pt(end.x + cos(a) * to, end.y + sin(a) * to)), 1.2 * px, 0.8 * flash)
                }
            }
            Mode.TUCK -> {
                CharacterReply.tuckDot(t)?.let { kept ->
                    val at = pose(c + kept.x * r, c + kept.y * r); val halo = 9 * kept.r * px
                    if (t >= 0.36) {
                        for (i in 1..2) {
                            CharacterReply.tuckDot(max(0.36, t - i * 0.025))?.let { back ->
                                val b = pose(c + back.x * r, c + back.y * r)
                                dot(b.x, b.y, (2.4 - i * 0.5) * back.r * px, 0.5 - i * 0.18)
                            }
                        }
                    }
                    pen.fill(
                        circlePath(at.x, at.y, halo),
                        Shading.Radial(PenGradient.colors(color.opacity(0.45 * kept.alpha), color.opacity(0.0)), at, 0.0, halo),
                    )
                    dot(at.x, at.y, 3 * kept.r * px, 0.95 * kept.alpha)
                }
                val u = (t - 0.55) / 0.3
                if (u > 0 && u < 1) {
                    val at = pose(c, c - 0.04 * r); val radius = max(1.0, r * (1.15 - 0.95 * easeInOut(u)))
                    pen.stroke(circlePath(at.x, at.y, radius), Shading.Color(color.opacity(0.55 * sin(u * PI))), 1.4 * px)
                }
            }
            Mode.AWW -> {
                val k = band(t, 0.12, 0.1, 0.78, 0.14); val radius = r * 0.085 * p.cur.eyeScale * 1.2
                for (eye in eyes) {
                    val side = if (eye.x < c) -1.0 else 1.0; val y = eye.y + radius * 2.1
                    for (i in -1..1) {
                        val x = eye.x + side * radius * 0.9 + i * radius * 0.85
                        line(listOf(Pt(x - radius * 0.28, y + radius * 0.42), Pt(x + radius * 0.28, y - radius * 0.42)), 1.3 * px, 0.75 * k)
                    }
                }
            }
            else -> {}
        }
    }
}
