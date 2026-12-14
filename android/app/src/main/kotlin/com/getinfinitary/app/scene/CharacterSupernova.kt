package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.app.scene.CharacterPainter.Palette
import com.getinfinitary.app.scene.CharacterPainter.RGB
import com.getinfinitary.kit.bool
import com.getinfinitary.kit.get
import kotlinx.serialization.json.JsonElement
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The supernova fidget of character/supernova.ts and crew/supernova.ts on the desktop: the first mate collapses, goes
 * dark for a beat, bursts into a flash of straight rays, a shell of sparks and the broken pieces of its frame, and falls
 * back together, while the blast's front kicks each home crewmate out and lets it swing back to its seat. The blast has
 * no outline, ring or filled edge anywhere. The settings, the schedule and every spark, ray, shard and flight come
 * generated from the desktop owner; the shapes are ported here.
 */
object CharacterSupernova {
    class Data(json: JsonElement) {
        val durationMs = json.d("durationMs"); val flash = json.d("flash"); val crewKickPx = json.d("crewKickPx")
        val reachPx = json.d("reachPx"); val streakMs = json.d("streakMs"); val kickMs = json.d("kickMs"); val releaseMs = json.d("releaseMs")
        val pulsar = json["pulsar"].bool!!
        val schedule = json["schedule"].doubleMap()

        /** Each spark: direction, share of the front, nearness, radius, alpha, bright (1), glints (1). */
        val sparks = json["sparks"].doubleLists()

        /** Each ray, the four spikes first: direction, length share, alpha, width. */
        val rays = json["rays"].doubleLists()

        /** Each shard: direction, share of the front, tumble rate, first angle, half length in radii, alpha. */
        val shards = json["shards"].doubleLists()

        /** Each vertex's flight: how far out in radii, and its head start. */
        val fling = json["fling"].doubleLists()
    }

    val data get() = CharacterCatalog.shared.supernova
    private val white = RGB(255.0, 246.0, 230.0)
    private fun at(key: String): Double = data.schedule[key]!!
    private fun easeOut3(t: Double) = 1 - (1 - t).pow(3)

    /** How far the frame has fallen in, 0..1, on a cubic curve. */
    fun collapse(et: Double): Double = clamp01((et - at("collapseAt")) / (at("holdAt") - at("collapseAt"))).pow(3)

    /** How far the front has run, as a share of its reach: fast at once, slowing on a quartic, then a 2% drift. */
    fun front(et: Double): Double {
        val bounce = at("bounceAt"); val length = at("frontFor"); val u = clamp01((et - bounce) / length)
        return 1 - (1 - u).pow(4) + 0.02 * clamp01((et - bounce - length) / 0.3)
    }

    /** When the front reaches `share` of its reach, as a fraction of the fidget. */
    fun frontAt(share: Double): Double = at("bounceAt") + at("frontFor") * (1 - (1 - clamp01(share)).pow(0.25))

    /** The blast's light: 1 until the sparks start to fade, 0 once they are gone. */
    fun fade(et: Double): Double = if (et < at("bounceAt")) 0.0 else 1 - easeInOut(clamp01((et - at("fadeAt")) / at("fadeFor")))

    /** The flash, brightest in its first frame. */
    fun flash(et: Double): Double {
        val u = (et - at("bounceAt")) / at("flashFor")
        return if (u < 0 || u >= 1) 0.0 else (1 - u).pow(2) * data.flash
    }

    /** The pulsar's strength: it rises after the blast and is gone before the vertices return. */
    fun pulsar(et: Double): Double = if (data.pulsar) band(et, at("pulsarAt"), 0.06, at("returnAt") - 0.05, 0.08) else 0.0

    /** The body's size through the collapse: a small swell, then a fall to under a tenth. */
    fun size(et: Double): Double = if (et >= at("bounceAt")) 1.0 else 1 + 0.08 * pulse(et, 0.03, 0.12) - 0.92 * collapse(et)

    /** `squeeze` runs the wires white as the frame falls in, `spin` is its extra turn (rad/s), `glow` the ambient light. */
    data class Body(val squeeze: Double = 0.0, val spin: Double = 0.0, val glow: Double = 1.0)

    fun body(et: Double): Body {
        val ck = collapse(et); val after = et >= at("bounceAt")
        val hush = if (after) 0.0 else clamp01((et - at("holdAt") + 0.012) / 0.014)
        val curve = if (after) 3 * exp(-(et - at("bounceAt")) * 10) else 0.9 * ck
        return Body(if (after) 0.0 else ck, if (after) 0.0 else 2.4 * ck, (1 + curve * data.flash) * (1 - 0.9 * hush))
    }

    fun body(pose: CharacterPose): Body? =
        if (pose.mode == Mode.FIDGET && pose.variant == Fidget.SUPERNOVA) body(pose.progress) else null

    /** The eyes: braced shut and drawn in for the collapse, then wide open, looking left, right and down, and a blink. */
    data class Eyes(var look: Pair<Double, Double> = 0.0 to 0.1, var lid: Double = 0.0, var wide: Double = 1.0, var gather: Double = 1.0)

    fun eyes(et: Double): Eyes {
        val eyes = Eyes()
        val lid: Double
        val bounce = at("bounceAt")
        if (et < bounce) {
            lid = easeInOut(clamp01((et - 0.07) / 0.1))
            eyes.gather = 1 - 0.8 * collapse(et)
        } else {
            val open = easeOut3(clamp01((et - bounce - 0.05) / 0.05))
            lid = 1 - open
            eyes.gather = 0.2 + 0.8 * open
            eyes.wide = 1 + 0.3 * band(et, bounce + 0.05, 0.04, 0.62, 0.12)
            eyes.look = if (et < 0.46) -0.85 to -0.35 else if (et < 0.62) 0.85 to 0.1 else if (et < at("returnAt")) 0.0 to 0.55 else 0.0 to 0.0
        }
        eyes.lid = max(lid, pulse(et, 0.925, 0.05))
        return eyes
    }

    /** A flying vertex's tail of light: its direction and strength. */
    data class Trail(val angle: Double, val k: Double)

    /**
     * One vertex this frame: where it is, how far it has left the frame (its wires fade by it), its dot's size and
     * white-hot core, and, while it flies out, its tail of light.
     */
    data class Vertex(var point: Pt, var progress: Double = 0.0, var scale: Double = 1.0, var white: Double = 0.0, var trail: Trail? = null)

    /**
     * Vertex `index` of winding rank `rank` (inner cell first): through the collapse it falls toward the center,
     * trembling; after the bounce it flies out along its own ray, slows, and comes home with a small swing.
     */
    fun vertex(index: Int, rank: Double, base: Pt, et: Double, c: Double, r: Double, time: Double): Vertex {
        val bounce = at("bounceAt")
        val v = Vertex(base)
        if (et < bounce) {
            val ck = collapse(et); val body = size(et)
            var point = Pt(c + (base.x - c) * body, c + (base.y - c) * body)
            if (ck > 0.01) {
                point = Pt(
                    point.x + CharacterSky.twinkle(time * 19 + index * 3.1) * ck * r * 0.025,
                    point.y + CharacterSky.twinkle(time * 17 + index * 5.7) * ck * r * 0.025,
                )
            }
            v.point = point
            v.scale = 0.55 + 0.45 * body
            v.white = 0.7 * ck
            return v
        }
        val gone = clamp01((et - bounce) / 0.02); val fling = data.fling[index]
        val o = easeOut3(clamp01((et - bounce - fling[1]) / at("outFor")))
        val b = easeInOut(clamp01((et - at("returnAt") - rank / 15 * 0.05) / (at("returnFor") - 0.05)))
        val angle = rank / 16 * 2 * PI + 0.5 + 0.3 * sin(index * 2.4)
        val far = r * (fling[0] + 0.08 * clamp01((et - bounce) / 0.5))
        val dx = cos(angle) * far * o; val dy = sin(angle) * far * o; val swing = (1 - b) * b * 0.6
        val fx = c + dx * cos(swing) - dy * sin(swing); val fy = c + dx * sin(swing) + dy * cos(swing)
        v.point = Pt(fx + (base.x - fx) * b, fy + (base.y - fy) * b)
        v.progress = gone * sqrt(1 - b)
        val blown = gone * (1 - b) * (0.4 + 0.6 * (1 - o))
        v.scale = 1 + 0.7 * blown
        v.white = blown
        if (o < 0.98 && b <= 0) v.trail = Trail(angle, (1 - o).pow(1.2))
        return v
    }

    /** A light run toward white-hot; on a light background white would vanish, so it keeps its own ink. */
    fun blaze(wire: RGB, background: RGB, k: Double): RGB =
        if (background.r + background.g + background.b > 380) wire else wire.mix(white, k)

    /** A flying vertex's tail as drawn: where its vertex is, its direction and its strength. */
    data class DrawnTrail(val point: Pt, val angle: Double, val k: Double)

    /** The remnant's soft light behind the eyes, and each flying vertex's tail back toward the center, under the wires. */
    fun drawUnder(et: Double, trails: List<DrawnTrail>, c: Double, r: Double, wire: RGB, background: RGB, boost: Double, pen: ScenePen) {
        val k = band(et, at("bounceAt") + 0.04, 0.08, at("returnAt"), 0.14)
        if (k > 0.01) {
            pen.fill(
                circlePath(c, c, r * 0.75),
                Shading.Radial(
                    PenGradient.colors(blaze(wire, background, 0.5).color(min(1.0, 0.3 * k * boost)), wire.color(0.0)),
                    Pt(c, c), 0.0, r * 0.75,
                ),
            )
        }
        val head = blaze(wire, background, 0.5)
        for (trail in trails) {
            val length = r * 0.9 * trail.k
            val end = Pt(trail.point.x - cos(trail.angle) * length, trail.point.y - sin(trail.angle) * length)
            pen.stroke(
                PenPath.line(trail.point, end),
                Shading.Linear(PenGradient.colors(head.color(min(1.0, 0.7 * trail.k * boost)), wire.color(0.0)), trail.point, end),
                StrokeStyle(lineWidth = 1.6, lineCap = LineCap.ROUND),
            )
        }
    }

    /** One supernova on the crew's stage this frame, as the desktop's SupernovaFrame. */
    data class Frame(val et: Double, val t: Double, val release: Double, val coreR: Double, val heat: Double)

    fun frame(pose: CharacterPose, coreR: Double): Frame? {
        if (pose.mode != Mode.FIDGET || pose.variant != Fidget.SUPERNOVA) return null
        return Frame(pose.progress, pose.milliseconds / 1000, 1.0, coreR, pose.heat)
    }

    /** The crew's side (the desktop's CrewSupernova): a supernova cut short lets the crew go home over the release. */
    class Ride {
        private var last: Frame? = null
        private var cutAt: Double? = null

        fun resolve(frame: Frame?, now: Double): Frame? {
            if (frame != null) { last = frame; cutAt = null; return frame }
            val held = last
            if (held == null || held.et >= 1) { last = null; return null }
            val at = cutAt ?: now
            cutAt = at
            val release = 1 - easeInOut(clamp01((now - at) * 1000 / data.releaseMs))
            if (release <= 0) { last = null; cutAt = null; return null }
            return held.copy(release = release, t = held.t + now - at)
        }
    }

    /** The peak of sin(pi x) e^(-2.4 x) on 0..1, so the swing's peak is the whole kick. */
    private const val SWING_PEAK = 0.394

    /**
     * How far the front's kick has a crewmate `d` desktop pixels from the center out: zero before the front reaches it
     * and once its swing has settled, so every crewmate ends on its own seat.
     */
    fun kick(d: Double, f: Frame): Double {
        val reach = data.reachPx
        if (d >= reach || data.crewKickPx <= 0) return 0.0
        val x = (f.et - frontAt(d / reach)) * data.durationMs / data.kickMs
        if (x <= 0 || x >= 2) return 0.0
        return data.crewKickPx * sin(PI * x) * exp(-2.4 * x) / SWING_PEAK * (1 - 0.5 * d / reach) * f.release
    }

    /**
     * Light and kick one home crewmate after the orbit placed it: the flash brightens it at once, and the passing front
     * pushes it straight out from the center and lets it swing back. The desktop's pixels are drawn at `scale`.
     */
    fun kick(g: SceneGlyph, center: Pt, f: Frame, scale: Double) {
        val dx = g.point.x - center.x; val dy = g.point.y - center.y; val distance = hypot(dx, dy)
        var lit = flash(f.et) * 0.7 * f.release
        val push = kick(distance / scale, f)
        if (push != 0.0 && distance > 0) {
            g.point = Pt(g.point.x + dx / distance * push * scale, g.point.y + dy / distance * push * scale)
            lit = max(lit, push / data.crewKickPx)
        }
        g.flash = max(g.flash, min(1.0, lit))
    }

    /**
     * The blast, under every crewmate and the first mate: the flash's bloom, rays and spikes; the afterglow, a soft light
     * with no edge; the pulsar's beams; the frame's shards; and the shell of sparks, each streaking while it is fast and,
     * for the brightest, glinting once it slows. `scale` is the phone's share of the desktop's orbits.
     */
    fun drawBlast(f: Frame, center: Pt, scale: Double, palette: Palette, pen: ScenePen) {
        val et = f.et; val bounce = at("bounceAt")
        if (et < bounce) return
        val reach = data.reachPx * scale; val ahead = reach * front(et); val boost = palette.boost
        val fading = fade(et) * boost * f.release
        if (fading <= 0.004) return
        val cx = center.x; val cy = center.y
        val wire = palette.acc.mix(palette.hot, f.heat); val background = palette.bg
        val bright = blaze(wire, background, 0.6); val soft = blaze(wire, background, 0.25)
        val fa = flash(et) * f.release
        if (fa > 0.01) {
            val fu = (et - bounce) / at("flashFor"); val hot = blaze(wire, background, 0.9)
            val fr = reach * 0.85 * (0.6 + 0.4 * easeOut3(fu))
            pen.fill(
                circlePath(cx, cy, fr),
                Shading.Radial(
                    PenGradient(
                        listOf(
                            PenGradient.Stop(hot.color(fa), 0.0), PenGradient.Stop(hot.color(fa), 0.13),
                            PenGradient.Stop(blaze(wire, background, 0.45).color(0.5 * fa), 0.36), PenGradient.Stop(wire.color(0.0), 1.0),
                        ),
                    ),
                    center, 0.0, fr,
                ),
            )
            val rayMax = reach * 1.05
            for (ray in data.rays) {
                val end = Pt(cx + cos(ray[0]) * rayMax * ray[1], cy + sin(ray[0]) * rayMax * ray[1])
                pen.stroke(
                    PenPath.line(center, end),
                    Shading.Linear(PenGradient.colors(hot.color(min(1.0, fa * ray[2] * boost)), wire.color(0.0)), center, end),
                    StrokeStyle(lineWidth = ray[3], lineCap = LineCap.ROUND),
                )
            }
        }
        // The afterglow: soft light where the star was, with no edge anywhere.
        val glowR = ahead * 0.9 + 1; val ga = 0.2 * fading * clamp01((et - bounce) / at("flashFor") / 0.3)
        pen.fill(
            circlePath(cx, cy, glowR),
            Shading.Radial(
                PenGradient(
                    listOf(
                        PenGradient.Stop(wire.color(ga), 0.0), PenGradient.Stop(wire.color(ga * 0.5), 0.3),
                        PenGradient.Stop(wire.color(ga * 0.14), 0.62), PenGradient.Stop(wire.color(0.0), 1.0),
                    ),
                ),
                center, 0.0, glowR,
            ),
        )
        val seconds = (et - bounce) * data.durationMs / 1000
        drawPulsar(f, center, ahead, bright, wire, boost, pen)
        // The shards: the frame's wires, broken off and tumbling outward.
        val shardA = fading * clamp01(1 - (et - at("fadeAt") + 0.1) / 0.2)
        if (shardA > 0.01) {
            val ink = blaze(wire, background, 0.5 * (1 - clamp01(seconds / 0.5)))
            for (s in data.shards) {
                val r = ahead * s[1]; val turn = s[3] + s[2] * (1 - exp(-seconds * 1.4))
                val half = f.coreR * (0.2 - 0.07 * front(et)) * s[4]
                val x = cx + cos(s[0]) * r; val y = cy + sin(s[0]) * r
                pen.stroke(
                    PenPath.line(Pt(x - cos(turn) * half, y - sin(turn) * half), Pt(x + cos(turn) * half, y + sin(turn) * half)),
                    Shading.Color(ink.color(min(1.0, shardA * s[5]))), StrokeStyle(lineWidth = 1.3, lineCap = LineCap.ROUND),
                )
            }
        }
        val before = reach * front(et - data.streakMs / data.durationMs)
        for ((k, spark) in data.sparks.withIndex()) {
            val r = ahead * spark[1]; val tail = (ahead - before) * spark[1]
            val alpha = min(1.0, fading * (0.7 + 0.3 * CharacterSky.twinkle(f.t * 6 + k * 1.7)) * spark[4])
            val ux = cos(spark[0]); val uy = sin(spark[0]); val spot = Pt(cx + ux * r, cy + uy * r)
            val ink = if (spark[5] > 0) bright else soft
            if (tail > 1.5) {
                val end = Pt(spot.x - ux * tail, spot.y - uy * tail)
                pen.stroke(
                    PenPath.line(spot, end),
                    Shading.Linear(PenGradient.colors(ink.color(alpha * 0.85), wire.color(0.0)), spot, end),
                    StrokeStyle(lineWidth = spark[3] * 1.3, lineCap = LineCap.ROUND),
                )
            }
            pen.fill(circlePath(spot.x, spot.y, spark[3]), Shading.Color(ink.color(alpha)))
            if (spark[6] > 0 && tail < 2.5) {
                val arm = spark[3] * (2.4 + 1.6 * CharacterSky.twinkle(f.t * 4 + k))
                val cross = PenPath()
                    .moveTo(Pt(spot.x - arm, spot.y)).lineTo(Pt(spot.x + arm, spot.y))
                    .moveTo(Pt(spot.x, spot.y - arm)).lineTo(Pt(spot.x, spot.y + arm))
                pen.stroke(cross, Shading.Color(bright.color(alpha * 0.6)), 0.7)
            }
        }
    }

    /** The pulsar: two beams from what is left of the star, turning with it, the near one brighter. */
    private fun drawPulsar(f: Frame, center: Pt, front: Double, bright: RGB, wire: RGB, boost: Double, pen: ScenePen) {
        val k = pulsar(f.et) * f.release
        if (k <= 0.01) return
        val a = (f.et - at("pulsarAt")) * data.durationMs / 1000 * 2 * PI * at("pulsarTurns")
        val bx = cos(a); val by = sin(a) * 0.36
        val length = min(front * 0.9, f.coreR * 2.5) * hypot(bx, by); val angle = atan2(by, bx) - 0.38
        for (side in listOf(1.0, -1.0)) {
            val near = side * sin(a) > 0; val d = angle + (if (side < 0) PI else 0.0)
            val tip = Pt(center.x + cos(d) * length, center.y + sin(d) * length); val w = length * 0.07
            val beam = PenPath()
                .moveTo(center)
                .lineTo(Pt(tip.x + cos(d + PI / 2) * w, tip.y + sin(d + PI / 2) * w))
                .lineTo(Pt(tip.x - cos(d + PI / 2) * w, tip.y - sin(d + PI / 2) * w))
                .close()
            pen.fill(
                beam,
                Shading.Linear(PenGradient.colors(bright.color(min(1.0, (if (near) 0.5 else 0.28) * k * boost)), wire.color(0.0)), center, tip),
            )
        }
    }
}
