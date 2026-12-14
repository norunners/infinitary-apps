package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * The desktop sky figures, expressed as pen paths. Layout and physical-looking proportions come from the generated
 * catalog; all motion uses the scene's elapsed time, never frame counts.
 */
object CharacterSky {
    val rings = listOf(listOf(0, 1, 5, 4, 12, 8), listOf(9, 11, 10, 14, 15, 13), listOf(2, 3, 7, 6))
    val winding = rings[2] + rings[0] + rings[1]

    /** Each vertex's place in the winding, inner square first. */
    val windingRank = (0 until 16).map { winding.indexOf(it) }

    fun envelope(pose: CharacterPose): Double =
        if (pose.mode == Mode.FIDGET) band(pose.progress, 0.05, 0.25, 0.8, 0.17) else 0.0

    fun twinkle(t: Double): Double = sin(t * 1.7) * 0.5 + sin(t * 2.9 + 1.3) * 0.3 + sin(t * 4.7 + 4.1) * 0.2

    fun tilted(x: Double, y: Double, tilt: Double, c: Double) = Pt(c + x * cos(tilt) - y * sin(tilt), c + x * sin(tilt) + y * cos(tilt))

    fun saturn(radius: Double, angle: Double, c: Double, r: Double): Pt {
        val data = CharacterCatalog.shared.saturn
        return tilted(cos(angle) * radius * r, -sin(angle) * radius * r * data.q, data.tilt, c)
    }

    fun galaxy(arm: Int, angle: Double, time: Double, c: Double, r: Double): Pt {
        val g = CharacterCatalog.shared.galaxy; val radius = r * g["r0"]!! * exp(g["pitch"]!! * angle)
        val a = angle + time * g["spin"]!! + arm * PI
        return tilted(cos(a) * radius, sin(a) * radius * g["q"]!!, g["tilt"]!!, c)
    }

    fun lensed(rho: Double, angle: Double, c: Double, r: Double): Pt {
        val s = sin(angle); val x = rho * cos(angle); val flat = rho * 0.3 * s; val lift = 1.28 * r * 0.5 * s
        return Pt(c + x * (if (s > 0) 1 - 0.42 * s else 1.0), c - if (s > 0) hypot(flat, lift) else flat)
    }

    data class Placed(
        var point: Pt,
        var progress: Double = 0.0, var white: Double = 0.0,
        var scale: Double = 1.0, var fade: Double = 1.0,
        var w: Double? = null,
    )

    fun place(index: Int, base: Pt, pose: CharacterPose, c: Double, r: Double): Placed {
        val placed = Placed(base)
        val k = envelope(pose); val time = pose.milliseconds / 1000
        val variant = pose.variant
        if (k <= 0.001 || variant == null) return placed
        val con = CharacterCatalog.shared.constellations[variant.raw]
        if (con != null) {
            val rank = max(0, con.order.indexOf(index)).toDouble() / 15
            val blend = easeInOut(clamp01(k * 1.6 - rank * 0.6)); val si = con.slots[index]; val star = con.stars[si]
            val dx = c + (star.x * con.scale + con.offset[0]) * r - base.x
            val dy = c + (star.y * con.scale + con.offset[1]) * r - base.y
            val bulge = sin(blend * PI) * 0.14 * (if (index and 1 == 1) 1.0 else -1.0)
            placed.point = Pt(base.x + dx * blend - dy * bulge, base.y + dy * blend + dx * bulge)
            placed.progress = blend; placed.w = 0.7
            placed.scale = 1 + (max(0.55, 1.5 - 0.22 * star.mag) - 1) * blend
            placed.fade = 1 + 0.18 * twinkle(time * 5 + si * 2.3) * blend
            placed.white = (if (star.white == true) 0.85 else if (star.nebula == true) 0.35 else 0.0) * blend
        } else if (variant == Fidget.SATURN) {
            val data = CharacterCatalog.shared.saturn; val ring = rings.indexOfFirst { index in it }
            val slot = rings[ring].indexOf(index); val n = rings[ring].size.toDouble()
            val radius = if (ring == 0) data.ringA else if (ring == 1) data.ringB else data.globe * 0.97
            val speed = if (ring == 0) data.spinA else if (ring == 1) data.spinB else data.spinBelt
            val angle = time * speed + (slot + (if (ring == 1) 0.5 else 0.0)) / n * 2 * PI
            val point = saturn(radius, angle, c, r); val blend = easeInOut(clamp01(k)); val near = sin(angle) < 0
            placed.point = Pt(base.x + (point.x - base.x) * blend, base.y + (point.y - base.y) * blend)
            placed.progress = blend; placed.w = if (near) 0.7 else -0.5
            if (!near && (ring == 2 || hypot(point.x - c, point.y - c) < data.globe * r * 0.98)) placed.fade = 1 - blend * 0.92
        } else if (variant == Fidget.GALAXY || variant == Fidget.BLACKHOLE) {
            val galaxy = variant == Fidget.GALAXY
            val u = if (galaxy) (index shr 1) / 7.0 else winding.indexOf(index) / 15.0
            val blend = easeInOut(clamp01(k * 1.6 - u * 0.6)); val turn = blend * (if (galaxy) 1.4 else 1.6)
            val dx = base.x - c; val dy = base.y - c
            val start = Pt(c + dx * cos(turn) - dy * sin(turn), c + dx * sin(turn) + dy * cos(turn))
            val target: Pt
            if (galaxy) {
                val g = CharacterCatalog.shared.galaxy
                target = galaxy(index and 1, g["armStart"]!! + (index shr 1) * g["armStep"]!!, time, c, r)
                placed.w = 0.6; placed.scale = 1 + 0.25 * blend * (1 - u)
                placed.fade = 1 + 0.15 * twinkle(time * 4 + index) * blend
            } else {
                target = lensed(r * (0.59 + (1.62 - 0.59) * u), time * 2.2 * (1 + 0.35 * (1 - u)) + u * 2 * PI * 1.2, c, r)
            }
            placed.point = Pt(start.x + (target.x - start.x) * blend, start.y + (target.y - start.y) * blend)
            placed.progress = blend
        }
        return placed
    }

    data class Eye(val point: Pt, val depth: Double = 1.0, val alpha: Double = 1.0, val z: Double = 0.0)

    fun eye(side: Double, base: Pt, pose: CharacterPose, c: Double, r: Double): Eye {
        val k = envelope(pose)
        if (k <= 0.001) return Eye(base)
        if (pose.variant == Fidget.ALGOL) {
            val a = CharacterCatalog.shared.algol
            val phase = easeInOut(clamp01((pose.progress - 0.1) / 0.8)) * 2 * PI * a["orbits"]!!
            val front = sin(phase) * side; val blend = easeInOut(clamp01(k))
            val x = c + cos(phase) * a["sep"]!! * r * side
            val y = c - a["eyeRise"]!! * r + sin(phase) * a["sep"]!! * r * a["flatten"]!! * side
            val align = max(0.0, 1 - abs(cos(phase)) * 3).pow(2)
            return Eye(
                Pt(base.x + (x - base.x) * blend, base.y + (y - base.y) * blend),
                1 + 0.12 * front * blend, 1 - (if (front < 0) a["cover"]!! * align * blend else 0.0), front,
            )
        }
        if (pose.variant == Fidget.BLACKHOLE) {
            val angle = pose.milliseconds / 1000 * 1.35 + (if (side == 1.0) 0.0 else PI)
            val target = lensed(r * 0.7, angle, c, r); val blend = min(1.0, k * 1.25)
            return Eye(
                Pt(base.x + (target.x - base.x) * blend, base.y + (target.y - base.y) * blend),
                1 + (if (sin(angle) > 0) -0.12 else 0.1) * k,
            )
        }
        return Eye(base)
    }

    fun dim(pose: CharacterPose): Double {
        if (pose.mode != Mode.FIDGET || pose.variant != Fidget.ALGOL) return 1.0
        val a = CharacterCatalog.shared.algol
        val phase = easeInOut(clamp01((pose.progress - 0.1) / 0.8)) * 2 * PI * a["orbits"]!!
        return 1 - a["dip"]!! * max(0.0, 1 - abs(cos(phase)) * 3).pow(2) * easeInOut(clamp01(envelope(pose)))
    }

    /** `count` straight steps through `point` from 0 to 1. */
    fun path(count: Int, point: (Double) -> Pt): PenPath {
        val p = PenPath()
        for (i in 0..count) {
            val at = point(i.toDouble() / count)
            if (i == 0) p.moveTo(at) else p.lineTo(at)
        }
        return p
    }

    fun draw(pose: CharacterPose, over: Boolean, pen: ScenePen, c: Double, r: Double, color: PenColor, background: PenColor) {
        val k = envelope(pose); val blend = easeInOut(clamp01(k)); val time = pose.milliseconds / 1000
        val variant = pose.variant
        if (k <= 0.001 || variant == null) return
        val con = CharacterCatalog.shared.constellations[variant.raw]
        if (con != null && over) {
            for ((index, edge) in con.lines.withIndex()) {
                val traced = clamp01((pose.progress - 0.2 - index * 0.012) / 0.1)
                val a = con.stars[edge[0]]; val b = con.stars[edge[1]]
                val start = Pt(c + (a.x * con.scale + con.offset[0]) * r, c + (a.y * con.scale + con.offset[1]) * r)
                val end = Pt(start.x + (b.x - a.x) * con.scale * r * traced, start.y + (b.y - a.y) * con.scale * r * traced)
                pen.stroke(PenPath.line(start, end), Shading.Color(color.opacity(0.45 * blend)), 1.0)
            }
        } else if (variant == Fidget.SATURN) {
            val data = CharacterCatalog.shared.saturn
            for (line in data.streamlines) {
                pen.stroke(path(40) { saturn(line[0], (if (over) PI else 0.0) + it * PI, c, r) }, Shading.Color(color.opacity(line[1] * blend)), 1.0)
            }
            if (!over) {
                val globe = PenPath.ellipse(Rect(c - data.globe * r, c - data.globe * r, 2 * data.globe * r, 2 * data.globe * r))
                pen.fill(globe, Shading.Color(background.opacity(0.94 * blend)))
                pen.fill(
                    globe,
                    Shading.Radial(PenGradient.colors(color.opacity(0.0), color.opacity(0.16 * blend)), Pt(c, c), data.globe * r * 0.55, data.globe * r),
                )
                pen.stroke(globe, Shading.Color(color.opacity(0.7 * blend)), 1.2)
                for (y in listOf(-0.38, 0.42)) {
                    pen.stroke(
                        path(40) { v ->
                            val a = PI * (if (y < 0) 1.1 else 0.1) + v * PI * 0.8
                            tilted(cos(a) * data.globe * r * 0.9, (y + sin(a) * 0.16) * data.globe * r, data.tilt, c)
                        },
                        Shading.Color(color.opacity(0.25 * blend)), 1.0,
                    )
                }
            }
        } else if (variant == Fidget.GALAXY && !over) {
            val g = CharacterCatalog.shared.galaxy
            for (arm in 0 until 2) {
                val armPath = path(60) { galaxy(arm, g["armFrom"]!! + it * g["armSpan"]!!, time, c, r) }
                pen.stroke(armPath, Shading.Color(color.opacity(0.12 * blend)), r * 0.12)
                pen.stroke(armPath, Shading.Color(color.opacity(0.42 * blend)), 1.0)
            }
        } else if (variant == Fidget.BLACKHOLE && !over) {
            val shadow = PenPath.ellipse(Rect(c - r * 0.5, c - r * 0.5, r, r))
            pen.fill(shadow, Shading.Color(background.opacity(blend)))
            for (n in 0 until 9) {
                val rho = r * (0.59 + n / 8.0 * 1.03)
                val ring = path(100) { lensed(rho, it * 2 * PI, c, r) }
                pen.stroke(
                    ring,
                    Shading.Linear(PenGradient.colors(color.opacity(0.7 * blend), color.opacity(0.15 * blend)), Pt(c - rho, c), Pt(c + rho, c)),
                    if (n == 0) 1.6 else 0.7,
                )
            }
        } else if (variant == Fidget.ALGOL && !over) {
            val a = CharacterCatalog.shared.algol; val radius = r * a["sep"]!!
            val orbit = PenPath.ellipse(
                Rect(c - radius, c - a["eyeRise"]!! * r - radius * a["flatten"]!!, radius * 2, radius * 2 * a["flatten"]!!),
            )
            pen.stroke(orbit, Shading.Color(color.opacity(0.25 * blend)), StrokeStyle(lineWidth = 1.0, dash = listOf(2.0, 3.0)))
        }
    }
}
