package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.app.scene.CharacterPainter.Palette
import com.getinfinitary.app.scene.CharacterPainter.RGB
import com.getinfinitary.kit.get
import kotlinx.serialization.json.JsonElement
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The warp fidgets of character/warp.ts and crew/warp.ts on the desktop: the whole crew travelling at warp speed through
 * a wormhole, in all three of the prototype's treatments. The settings, the schedule, the travel table and the very
 * stars come generated from the desktop owners; the shapes are ported here.
 */
object CharacterWarp {
    class Data(json: JsonElement) {
        val durationMs = json.d("durationMs")
        val warpSpeed = json.d("warpSpeed")
        val stars = json.i("stars")
        val reachPx = json.d("reachPx")
        val travelPerSecond = json.d("travelPerSecond")
        val releaseMs = json.d("releaseMs")
        val schedule = json["schedule"].doubleMap()
        val lead = json["lead"].doubleMap()
        val travel = json["travel"].doubles()
        val head = json["head"].doubleLists()
        val side = json["side"].doubleLists()
        val inner = json["inner"].doubleLists()
    }

    val data get() = CharacterCatalog.shared.warp
    private val white = RGB(255.0, 246.0, 230.0)

    fun isWarp(variant: Fidget?): Boolean = variant == Fidget.TUNNEL || variant == Fidget.SPHERE || variant == Fidget.CORKSCREW

    /** The wind-up / cruise / exit envelope, 0..1. */
    fun envelope(et: Double): Double {
        val s = data.schedule
        return band(et, s["inAt"]!!, s["inFor"]!!, s["outAt"]!!, s["outFor"]!!)
    }

    /** How fast the warp travels at `et`, 0..1: a short spool, then the jump, then the exit. */
    fun speed(et: Double): Double {
        val s = data.schedule
        val spool = easeInOut(clamp01((et - s["inAt"]!!) / 0.11)) * 0.16
        val jump = easeInOut(clamp01((et - s["jumpAt"]!!) / 0.07))
        return (spool + 0.84 * jump) * (1 - easeInOut(clamp01((et - s["exitAt"]!!) / 0.09)))
    }

    /** The distance the warp has covered by `et`, read from the desktop's own table. */
    fun travel(et: Double): Double {
        val table = data.travel; val steps = table.size - 1; val f = clamp01(et) * steps; val i = f.toInt()
        if (i >= steps) return table[steps]
        return table[i] + (table[i + 1] - table[i]) * (f - i)
    }

    /** The crew's travel speed during a warp, times normal. */
    fun crewTravel(variant: Fidget, speed: Double): Double =
        1 + (data.lead[variant.raw] ?: 0.0) * data.travelPerSecond * data.warpSpeed * speed

    /** One warp this frame, as the desktop's WarpFrame. */
    data class Frame(
        val variant: Fidget, val et: Double, val k: Double, val sp: Double, val tv: Double, val t: Double, val coreR: Double,
        val heat: Double,
    )

    fun frame(pose: CharacterPose, coreR: Double): Frame? {
        val variant = pose.variant
        if (pose.mode != Mode.FIDGET || variant == null || !isWarp(variant)) return null
        val et = pose.progress
        return Frame(variant, et, envelope(et), speed(et), travel(et), pose.milliseconds / 1000, coreR, pose.heat)
    }

    /** The crew's side of the warp (the desktop's CrewWarp): a warp cut short lets the crew go home over the release. */
    class Ride {
        private var last: Frame? = null
        private var cutAt: Double? = null

        fun resolve(warp: Frame?, now: Double): Frame? {
            if (warp != null) { last = warp; cutAt = null; return warp }
            val held = last
            if (held == null || held.et >= 1) { last = null; return null }
            val at = cutAt ?: now
            cutAt = at
            val release = 1 - easeInOut(clamp01((now - at) * 1000 / data.releaseMs))
            if (release <= 0) { last = null; cutAt = null; return null }
            return held.copy(k = envelope(held.et) * release, sp = speed(held.et) * release, t = held.t + now - at)
        }
    }

    /** What a warp asks of the first mate's own body this frame. */
    data class Pose(
        val sa: Double = 0.0, val sb: Double = 0.0, val scale: Double = 1.0, val jitter: Double = 0.0, val lid: Double = 0.0,
        val look: Pair<Double, Double> = 0.0 to 0.0,
        val glow: Double = 1.0, val sx: Double = 1.0, val sy: Double = 1.0, val rot: Double = 0.0,
    )

    fun pose(variant: Fidget, et: Double): Pose {
        val k = envelope(et); val sp = speed(et)
        return when (variant) {
            Fidget.TUNNEL -> Pose(
                sa = 0.55 * k, sb = 0.3 * k, scale = 1 - 0.07 * pulse(et, 0.03, 0.14) + 0.05 * pulse(et, 0.13, 0.12),
                jitter = 0.025 * sp, lid = 0.3 * k, look = 0.0 to 0.05, glow = 1 + 1.3 * k,
            )
            Fidget.SPHERE -> Pose(sa = 0.12 * k, glow = 1 + 0.86 * k)
            else -> Pose(sa = 0.35 * k, lid = 0.18 * k, look = 0.9 to 0.0, glow = 1 + 1.14 * k, sx = 1 + 0.12 * sp, sy = 1 - 0.06 * sp, rot = 0.12 * k)
        }
    }

    fun pose(of: CharacterPose): Pose? {
        val variant = of.variant
        if (of.mode != Mode.FIDGET || variant == null || !isWarp(variant)) return null
        return pose(variant, of.progress)
    }

    /** The sphere's radius: it opens, swells as the crew pass through, and closes. */
    fun sphereRadius(et: Double, r: Double): Double = r * 1.12 * easeInOut(clamp01(envelope(et) * 1.4)) * (1 + 0.22 * pulse(et, 0.45, 0.13))

    /** The sphere: vertex `index` takes its place on the rim, inner cell first, swirling in as the black hole's do. */
    fun sphereVertex(index: Int, base: Pt, et: Double, c: Double, r: Double, time: Double): Pair<Pt, Double>? {
        val k = envelope(et)
        if (k <= 0.001) return null
        val rank = max(0, CharacterSky.winding.indexOf(index)).toDouble(); val blend = easeInOut(clamp01(k * 1.6 - rank / 15 * 0.6))
        if (blend <= 0) return null
        val turn = blend * 1.6; val dx = base.x - c; val dy = base.y - c
        val sx = c + dx * cos(turn) - dy * sin(turn); val sy = c + dx * sin(turn) + dy * cos(turn)
        val angle = rank / 16 * 2 * PI + time * 0.5; val rs = sphereRadius(et, r)
        return Pt(sx + (c + cos(angle) * rs * 1.02 - sx) * blend, sy + (c + sin(angle) * rs * 1.02 - sy) * blend) to blend
    }

    private fun shade(color: RGB, alpha: Double): Shading = Shading.Color(color.color(max(0.0, min(1.0, alpha))))
    private fun ring(x: Double, y: Double, r: Double) = circlePath(x, y, r)
    private val reach get() = data.reachPx

    /** Everything fades before the crew square's edge. */
    private fun vignette(r: Double): Double = 1 - easeInOut(clamp01((r - reach * 0.62) / (reach * 0.38)))

    private class Backdrop(val w: Frame, val cx: Double, val cy: Double, val col: RGB, val boost: Double) {
        fun calm(r: Double): Double = 0.15 + 0.85 * easeInOut(clamp01((r - w.coreR * 0.85) / (w.coreR * 1.1)))
    }

    /** Stars rushing toward the viewer, head-on; a sphere's lens pushes them out past its rim. */
    private fun starsHead(b: Backdrop, lens: Double, pen: ScenePen) {
        val w = b.w; val f = 83.0; val tail = 0.008 + 0.11 * w.sp * min(1.6, data.warpSpeed)
        fun bend(x: Double, y: Double): Pt {
            if (lens <= 0.5) return Pt(x, y)
            val r = max(hypot(x, y), 1e-6); val th = (r + sqrt(r * r + 4 * lens * lens)) / 2
            return Pt(x / r * th, y / r * th)
        }
        for (s in data.head.take(data.stars)) {
            var z = (s[2] - w.tv) % 1.0
            if (z < 0) z += 1
            z = max(z, 0.025)
            val zt = min(1.0, z + tail); val zm = (z + zt) / 2
            val h = bend(s[0] / z * f, s[1] / z * f); val m = bend(s[0] / zm * f, s[1] / zm * f); val t = bend(s[0] / zt * f, s[1] / zt * f)
            val r = hypot(h.x, h.y)
            if (r > reach) continue
            val near = 1 - z
            val a = w.k * clamp01(near * 1.8) * vignette(r) * b.calm(r) * (0.3 + 0.7 * near) * b.boost
            if (a < 0.01) continue
            pen.stroke(
                linePath(listOf(Pt(b.cx + t.x, b.cy + t.y), Pt(b.cx + m.x, b.cy + m.y), Pt(b.cx + h.x, b.cy + h.y))),
                shade(b.col.mix(white, 0.2 + 0.5 * near), a), StrokeStyle(lineWidth = 0.6 + 1.3 * near, lineCap = LineCap.ROUND),
            )
        }
    }

    /** The tunnel, head-on: a glow at its far end, six ribs twisting down its walls, rings pouring out. */
    private fun tunnel(b: Backdrop, pen: ScenePen) {
        val w = b.w; val k = w.k; val rt = 67.0; val z0 = w.tv * 0.5
        fun off(z: Double): Pt {
            val m = z.pow(1.6) * 29 * k
            return Pt(cos(w.t * 0.55) * m, sin(w.t * 0.43 + 1) * m)
        }
        val o = off(1.0); val far = Pt(b.cx + o.x, b.cy + o.y)
        pen.fill(
            PenPath.rect(Rect(far.x - 80, far.y - 80, 160.0, 160.0)),
            Shading.Radial(PenGradient.colors(b.col.mix(white, 0.6).color(clamp01(0.26 * k * b.boost)), b.col.color(0.0)), far, 0.0, 69.0),
        )
        val rib = StrokeStyle(lineWidth = 0.8, lineCap = LineCap.ROUND)
        for (m in 0 until 6) {
            var previous = Pt.ZERO
            for (s in 0..18) {
                val z = 1 - s / 18.0 * 0.8; val r = rt / z; val q = off(z); val angle = m / 6.0 * 2 * PI + (z + z0) * 2.4
                val at = Pt(b.cx + q.x + cos(angle) * r, b.cy + q.y + sin(angle) * r)
                if (s > 0) pen.stroke(linePath(listOf(previous, at)), shade(b.col, 0.2 * k * vignette(r) * clamp01((1 - z) * 3) * b.boost), rib)
                previous = at
            }
        }
        val rings = 11
        for (j in 0 until rings) {
            var z = (j.toDouble() / rings - z0) % 1.0
            if (z < 0) z += 1
            if (z < 0.2) continue
            val r = rt / z; val q = off(z)
            pen.stroke(
                ring(b.cx + q.x, b.cy + q.y, r),
                shade(b.col.mix(white, 0.25 * (1 - z)), k * clamp01((1 - z) * 2.5) * vignette(r) * 0.6 * b.boost),
                0.7 + 1.2 * (1 - z),
            )
        }
        starsHead(b, 0.0, pen)
    }

    /** The hourglass wormhole's half-height at `x` px from the first mate. */
    fun tubeRadius(x: Double, r: Double): Double = sqrt((r * 1.3) * (r * 1.3) + 0.72 * x * x)
    private const val SPAN = 560.0
    private const val Q = 0.3
    private fun endFade(x: Double): Double = sin(PI * clamp01((x + SPAN / 2) / SPAN)).pow(1.8)

    /** The corkscrew's wormhole, side-on: streaming stars, its silhouette, twisting stripes and rings through the throat. */
    private fun tube(b: Backdrop, pen: ScenePen) {
        val w = b.w; val k = w.k; val r0 = w.coreR; val stretch = min(1.6, data.warpSpeed)
        for (s in data.side) {
            val d = s[2]
            var x = (s[0] * reach - w.tv * 347 * d) % (2 * reach)
            if (x < -reach) x += 2 * reach
            if (x > reach) x -= 2 * reach
            val y = s[1] * reach * 0.92; val r = hypot(x, y)
            val a = k * (0.2 + 0.6 * d) * vignette(r) * b.calm(r) * b.boost * 0.8
            if (a < 0.01) continue
            pen.stroke(
                linePath(listOf(Pt(b.cx + x, b.cy + y), Pt(b.cx + x + 4 + w.sp * 83 * d * stretch, b.cy + y))),
                shade(b.col.mix(white, 0.2 + 0.4 * d), a), StrokeStyle(lineWidth = 0.5 + 1.1 * d, lineCap = LineCap.ROUND),
            )
        }
        val sc = w.tv * 267
        for (sign in listOf(-1.0, 1.0)) {
            for (s in 0 until 42) {
                val x1 = -SPAN / 2 + s / 42.0 * SPAN; val x2 = x1 + SPAN / 42
                pen.stroke(
                    linePath(listOf(Pt(b.cx + x1, b.cy + sign * tubeRadius(x1, r0)), Pt(b.cx + x2, b.cy + sign * tubeRadius(x2, r0)))),
                    shade(b.col, 0.42 * k * endFade((x1 + x2) / 2) * b.boost), StrokeStyle(lineWidth = 1.1, lineCap = LineCap.ROUND),
                )
            }
        }
        val stripe = StrokeStyle(lineWidth = 0.8, lineCap = LineCap.ROUND)
        for (m in 0 until 6) {
            var previous = Pt.ZERO
            for (s in 0..40) {
                val x = -SPAN / 2 + s / 40.0 * SPAN; val r = tubeRadius(x, r0); val ph = m / 6.0 * 2 * PI + (x - sc) * 0.00825
                val at = Pt(b.cx + x + Q * r * sin(ph), b.cy - r * cos(ph))
                if (s > 0) pen.stroke(linePath(listOf(previous, at)), shade(b.col, 0.15 * k * endFade(x) * (if (sin(ph) > 0) 1.0 else 0.45) * b.boost), stripe)
                previous = at
            }
        }
        val rings = 10; val gap = SPAN / rings
        for (j in 0 until rings) {
            val x = ((j * gap - sc) % SPAN + SPAN) % SPAN - SPAN / 2
            val r = tubeRadius(x, r0); val a = k * endFade(x) * 0.5 * b.boost; val width = 0.7 + 0.6 * endFade(x)
            fun half(from: Double) = CharacterSky.path(16) { v -> val t = from + v * PI; Pt(b.cx + x + Q * r * cos(t), b.cy + r * sin(t)) }
            pen.stroke(half(PI / 2), shade(b.col, a * 0.5), width)
            pen.stroke(half(-PI / 2), shade(b.col.mix(white, 0.2), a), width)
        }
    }

    /** A place on the corkscrew's spiral, desktop pixels from the first mate, and its nearness, -1 far to 1 near. */
    data class Helix(val x: Double, val y: Double, val z: Double)

    /** The corkscrew's place `s` along its spiral for `n` riders, in the desktop's pixels from the first mate. */
    fun helix(s: Double, n: Int, w: Frame): Helix {
        val count = max(n, 1).toDouble(); val gap = min(35.0, 253 / count); val x = -(64 + gap * s)
        val rho = tubeRadius(x, w.coreR) * 0.62; val ph = w.tv * 2.2 + w.t * 0.8 - s * min(0.78, 9 / count)
        return Helix(x + Q * rho * sin(ph), -rho * cos(ph), sin(ph))
    }

    /**
     * The backdrop, under every crewmate: the wormhole and its stars, the corkscrew's faint track, and the jump and exit
     * rings. `scale` is the phone's share of the desktop's orbits, which the crew's own moves use.
     */
    fun drawBackdrop(w: Frame, center: Pt, riders: Int, scale: Double, palette: Palette, pen: ScenePen) {
        if (w.k <= 0.001) return
        val col = palette.acc.mix(palette.hot, w.heat)
        val b = Backdrop(w, center.x, center.y, col, palette.boost)
        when (w.variant) {
            Fidget.TUNNEL -> tunnel(b, pen)
            Fidget.SPHERE -> starsHead(b, sphereRadius(w.et, w.coreR), pen)
            else -> {
                tube(b, pen)
                if (riders > 0) {
                    var previous = helix(-0.6, riders, w)
                    for (s in -4..((riders - 1) * 8 + 4)) {
                        val h = helix(s / 8.0, riders, w)
                        pen.stroke(
                            linePath(listOf(Pt(b.cx + previous.x * scale, b.cy + previous.y * scale), Pt(b.cx + h.x * scale, b.cy + h.y * scale))),
                            shade(col, (0.12 + 0.24 * (h.z + 1) / 2) * w.k * w.k * palette.boost), StrokeStyle(lineWidth = 1.1, lineCap = LineCap.ROUND),
                        )
                        previous = h
                    }
                }
            }
        }
        val s = data.schedule
        for ((at, length) in listOf(s["jumpAt"]!! - 0.005 to 0.1, s["exitAt"]!! - 0.005 to 0.11)) {
            val u = (w.et - at) / length
            if (u <= 0 || u >= 1) continue
            pen.stroke(ring(b.cx, b.cy, w.coreR + (reach * 0.95 - w.coreR) * easeInOut(u)), shade(col.mix(white, 0.5), 0.55 * (1 - u) * palette.boost), 1.4)
        }
    }

    /**
     * The sphere itself, under the first mate's wires: the background swallowing what is inside, the far side's stars
     * bent into arcs toward the rim, and a bright rim that flares as the crew pass through.
     */
    fun drawSphere(et: Double, c: Double, r: Double, time: Double, bright: RGB, background: RGB, boost: Double, pen: ScenePen) {
        val k = envelope(et); val rs = sphereRadius(et, r)
        if (rs < 0.5) return
        val disc = ring(c, c, rs); val center = Pt(c, c)
        pen.fill(disc, shade(background, 0.95 * clamp01(k * 1.5)))
        pen.fill(disc, Shading.Radial(PenGradient.colors(bright.mix(white, 0.4).color(0.13 * k), bright.color(0.03 * k)), center, 0.0, rs))
        val swirl = time * 0.22 + 5 * easeInOut(clamp01((et - 0.44) / 0.14)); val far = bright.mix(white, 0.55)
        for (star in data.inner) {
            val u = star[0]; val rho = rs * (0.1 + 0.86 * u.pow(0.55)); val length = 0.03 + 0.55 * u.pow(5)
            val angle = star[1] + swirl * (1.25 - u * 0.5)
            val arc = CharacterSky.path(8) { v -> Pt(c + cos(angle + v * length) * rho, c + sin(angle + v * length) * rho) }
            pen.stroke(arc, shade(far, k * star[2] * 0.8 * (0.35 + 0.65 * u) * boost), StrokeStyle(lineWidth = 0.6 + 0.9 * star[2], lineCap = LineCap.ROUND))
        }
        val through = pulse(et, 0.45, 0.13)
        pen.stroke(disc, shade(bright.mix(white, 0.4), (0.12 + 0.2 * through) * k * boost), 7.0)
        pen.stroke(disc, shade(bright.mix(white, 0.55 + 0.35 * through), 0.85 * k * boost), 1.4)
    }

    private const val TRAIL_POINTS = 6

    /**
     * Move one orbiting crewmate for the warp, after the orbit placed it: `index` is its place among the `count` riders
     * and `center` the first mate's center. The desktop's pixel moves are drawn at `scale`. Every move is scaled by the
     * envelope, so at its end each crewmate is back on its seat.
     */
    fun ride(g: SceneGlyph, index: Int, count: Int, center: Pt, w: Frame, scale: Double) {
        val k = w.k; val sp = w.sp; val et = w.et
        if (k <= 0.001) return
        var x = g.point.x - center.x; var y = g.point.y - center.y
        fun trail(dx: Double, dy: Double, length: Double) {
            if (length < 1) return
            g.streak = (0 until TRAIL_POINTS).map { i ->
                val s = i.toDouble() / (TRAIL_POINTS - 1) * length
                Pt(center.x + x + dx * s, center.y + y + dy * s)
            }
        }
        try {
            when (w.variant) {
                Fidget.TUNNEL -> {
                    val seed = index * 1.37
                    x += CharacterSky.twinkle(w.t * 0.5 * 14 + seed * 3.1) * 2.9 * sp * scale
                    y += CharacterSky.twinkle(w.t * 0.5 * 13 + seed * 5.7) * 2.9 * sp * scale
                    if (k > 0.5) g.depth = 0.5 + abs(g.depth - 0.5)
                    val d = max(hypot(x, y), 1.0)
                    trail(x / d, y / d, 21 * sp * scale)
                }
                Fidget.CORKSCREW -> {
                    val ki = easeInOut(clamp01(k * 1.7 - index.toDouble() / max(count, 1) * 0.7))
                    if (ki <= 0) return
                    val h = helix(index.toDouble(), count, w)
                    x += (h.x * scale - x) * ki; y += (h.y * scale - y) * ki
                    g.depth += ((h.z + 1) / 2 - g.depth) * ki
                    g.scale *= 1 + 0.25 * h.z * ki
                    g.alpha *= 1 - 0.4 * ki * clamp01(-h.z)
                    trail(-1.0, 0.0, 19 * sp * ki * scale)
                }
                else -> {
                    // The sphere: in one after another, then out one after another.
                    val n = max(1, count - 1).toDouble(); val dive = 0.11
                    val t0 = 0.17 + 0.22 * index / n; val t1 = 0.56 + 0.2 * index / n
                    if (et < t0) return
                    val r0 = hypot(x, y); val a0 = atan2(y, x); val rs = max(sphereRadius(et, w.coreR), 1.0); val going = et < t1
                    val u = clamp01((et - (if (going) t0 else t1)) / dive)
                    if (going && u >= 1) { g.alpha = 0.0; return }
                    if (!going && u >= 1) return
                    // Each spirals in toward the centre, a little more than a quarter turn, then out the same way.
                    val turn = 1.8
                    fun place(e: Double): Triple<Double, Double, Double> {
                        val rr = r0 * (if (going) 1 - e else e); val aa = a0 + turn * (if (going) e else e - 1)
                        return Triple(cos(aa) * rr, sin(aa) * rr, rr)
                    }
                    val at = place(easeInOut(u)); val inside = clamp01(1 - at.third / rs)
                    x = at.first; y = at.second
                    g.depth = 1.0
                    g.scale *= 1 - 0.8 * inside
                    g.alpha *= if (!going && u <= 0) 0.0 else 1 - inside * 0.85
                    g.streak = (0 until TRAIL_POINTS).map { i ->
                        val p = place(easeInOut(clamp01(u - i * 0.035)))
                        Pt(center.x + p.first, center.y + p.second)
                    }
                }
            }
        } finally {
            g.point = Pt(center.x + x, center.y + y)
        }
    }
}
