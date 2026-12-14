package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.app.scene.CharacterPainter.Palette
import com.getinfinitary.app.scene.CharacterPainter.RGB
import com.getinfinitary.kit.bool
import com.getinfinitary.kit.get
import kotlinx.serialization.json.JsonElement
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The meteor fidgets of character/meteors.ts and crew/meteors.ts on the desktop: a sky of stars comes out round the
 * first mate and meteors cross it. The shower runs from one point of the sky and its brightest meteor ends in a wish;
 * the storm's streaks fall in three depths while the frame fades where it stands and its points rain home; the fireball
 * crosses slowly, flaring and throwing pieces, and the first mate turns to follow it. A meteor passing a crewmate
 * circling the first mate lights it. No outline, ring or filled edge anywhere. The settings, the schedule and every
 * meteor, piece, star and grain of dust come generated from the desktop owner; the shapes are ported here.
 */
object CharacterMeteors {
    class Data(json: JsonElement) {
        class Shower(val durationMs: Double, val meteors: Double, val trail: Double, val wish: Boolean)
        class Storm(val durationMs: Double, val meteors: Double, val trail: Double)
        class Fireball(val durationMs: Double, val fragments: Double, val trail: Double)
        class Path(val x0: Double, val y0: Double, val len: Double, val ux: Double, val uy: Double)

        val shower = json["shower"].let { Shower(it.d("durationMs"), it.d("meteors"), it.d("trail"), it["wish"].bool!!) }
        val storm = json["storm"].let { Storm(it.d("durationMs"), it.d("meteors"), it.d("trail")) }
        val fireball = json["fireball"].let { Fireball(it.d("durationMs"), it.d("fragments"), it.d("trail")) }
        val stars = json.d("stars"); val crewLight = json.d("crewLight"); val reachPx = json.d("reachPx"); val releaseMs = json.d("releaseMs")
        val schedule = json["schedule"].doubleMap()

        /** Where along the fireball's crossing it flares, and how hard. */
        val flares = json["flares"].doubleLists()
        val stormDir = json["stormDir"].doubles()

        /** The fireball's path, from its start, px. */
        val path = json["path"].let { Path(it.d("x0"), it.d("y0"), it.d("len"), it.d("ux"), it.d("uy")) }

        /**
         * Each meteor: start x, y, heading x, y, length, start, life (s), life as a share of the fidget, magnitude, width,
         * flare, linger (s), and near (1) for the storm's nearest streaks.
         */
        val showerMeteors = json["showerMeteors"].doubleLists()
        val stormMeteors = json["stormMeteors"].doubleLists()
        val heralds = json["heralds"].doubleLists()

        /** Each piece: share of the crossing, speed share, drag, side drift, life (s), width, alpha, turn (rad). */
        val fragments = json["fragments"].doubleLists()
        val burst = json["burst"].doubleLists()

        /** Each star: x, y, brightness. */
        val skyStars = json["skyStars"].doubleLists()

        /** Each grain of the fireball's wake: drift, whiteness, brightness and size. */
        val dust = json["dust"].doubleLists()
    }

    val data get() = CharacterCatalog.shared.meteors
    private fun at(key: String): Double = data.schedule[key]!!
    private val reach get() = data.reachPx

    /** The storm's points start this far up the stream, beyond the sky's edge. */
    private val landFar get() = data.reachPx * 1.2

    /** The first mate's radius at its own 280-point size: the storm points' home is kept at that size. */
    const val HOME_R = 280 * 0.27

    fun isMeteor(v: Fidget?): Boolean = v == Fidget.SHOWER || v == Fidget.STORM || v == Fidget.FIREBALL

    fun seconds(v: Fidget): Double =
        (if (v == Fidget.SHOWER) data.shower.durationMs else if (v == Fidget.STORM) data.storm.durationMs else data.fireball.durationMs) / 1000

    private fun trail(v: Fidget): Double =
        if (v == Fidget.SHOWER) data.shower.trail else if (v == Fidget.STORM) data.storm.trail else data.fireball.trail

    class Meteor(v: List<Double>) {
        val x0 = v[0]; val y0 = v[1]; val ux = v[2]; val uy = v[3]; val L = v[4]; val t0 = v[5]; val life = v[6]; val lifeF = v[7]
        val mag = v[8]; val w = v[9]; val flare = v[10]; val linger = v[11]; val near = v[12] > 0
    }

    class Fragment(x: List<Double>) {
        val u = x[0]; val v = x[1]; val drag = x[2]; val side = x[3]; val life = x[4]; val w = x[5]; val a = x[6]; val turn = x[7]
    }

    private val showerMeteors by lazy { data.showerMeteors.map(::Meteor) }
    private val stormMeteors by lazy { data.stormMeteors.map(::Meteor) }
    private val heralds by lazy { data.heralds.map(::Meteor) }
    private val pieces by lazy { (data.fragments + data.burst).map(::Fragment) }

    /** The hush: 0 at rest, 1 while the sky is out. */
    fun hush(et: Double): Double = band(et, at("skyIn"), at("skyInFor"), at("skyOut"), at("skyOutFor"))

    /** The sky fades with no edge toward its reach. */
    fun edge(x: Double, y: Double): Double = 1 - easeInOut(clamp01((hypot(x, y) / reach - 0.72) / 0.28))

    /** Where a meteor is this frame: its head, its light, its progress and its life (s). */
    data class Place(val x: Double, val y: Double, val lum: Double, val u: Double, val life: Double)

    /** Where a meteor is this frame, or null before it starts. */
    fun place(m: Meteor, et: Double, secs: Double): Place? {
        val life = if (m.lifeF > 0) m.lifeF * secs else m.life
        val u = (et - m.t0) * secs / life
        if (u <= 0) return null
        val d = if (u < 1) m.L * u * (1.12 - 0.12 * u) else m.L
        val lum = if (u < 1) {
            clamp01(u / 0.1) * (0.8 + 0.2 * sin(u * PI)) * (1 - clamp01((u - 0.88) / 0.12)) + m.flare * pulse(u, 0.66, 0.3)
        } else {
            0.0
        }
        return Place(m.x0 + m.ux * d, m.y0 + m.uy * d, lum, u, life)
    }

    /** How far along its path the fireball's head is at crossing progress `u`: a touch slower at the end. */
    fun run(u: Double): Double = data.path.len * u * (1.1 - 0.1 * u)
    fun flare(u: Double): Double = data.flares.fold(0.0) { sum, f -> sum + f[1] * pulse(u, f[0] - 0.035, 0.09) }
    fun lum(u: Double): Double =
        if (u <= 0 || u >= 1) 0.0 else clamp01(u / 0.07) * (0.94 + 0.8 * flare(u)) * (1 - clamp01((u - 0.9) / 0.1))
    fun cross(et: Double): Double = (et - at("crossAt")) / at("crossFor")

    /** When the storm's point of winding rank `rank` starts home (`first`), and how far it has come (`second`). */
    fun landing(rank: Int, et: Double): Pair<Double, Double> {
        val tl = at("landAt") + rank / 15.0 * at("landSpread")
        return tl to (et - tl) / at("landFor")
    }

    /** A storm point raining home: which, where (px from the center) and how far it has come. */
    data class Flight(val i: Int, val x: Double, val y: Double, val dn: Double)

    /**
     * The storm's points still falling home, from where each lands (`home`: x, y pairs from the center, px): fast, then
     * braking onto its place.
     */
    fun flights(et: Double, rank: List<Int>, home: List<Double>): List<Flight> {
        val out = ArrayList<Flight>()
        for (i in 0 until 16) {
            val dn = landing(rank[i], et).second
            if (dn <= 0 || dn >= 1) continue
            val gone = (1 - dn).pow(1.6)
            out += Flight(i, home[2 * i] - data.stormDir[0] * landFar * gone, home[2 * i + 1] - data.stormDir[1] * landFar * gone, dn)
        }
        return out
    }

    /** A light a meteor casts this frame: where, how strong, and how far it reaches, px. */
    data class Light(val x: Double = 0.0, val y: Double = 0.0, val v: Double = 0.0, val r: Double = 0.0)

    /** What the meteors light this frame, and the brightest for the eyes to follow. */
    data class Sky(val lights: List<Light>, val watch: Light)

    /** What the meteors light this frame; the first mate and the crew read the same lights. */
    fun lights(variant: Fidget, et: Double, flights: List<Flight> = emptyList()): Sky {
        val lights = ArrayList<Light>()
        var watch = Light()
        fun light(x: Double, y: Double, v: Double, r: Double) {
            if (v > 0.05) lights += Light(x, y, v, r)
            if (v > watch.v) watch = Light(x, y, v, r)
        }
        val secs = seconds(variant)
        if (variant == Fidget.FIREBALL) {
            val u = cross(et); val p = data.path
            if (u > 0 && u < 1) {
                val x = p.x0 + p.ux * run(u); val y = p.y0 + p.uy * run(u)
                light(x, y, min(1.6, lum(u)) * edge(x, y), 230.0)
            }
            return Sky(lights, watch)
        }
        for (m in if (variant == Fidget.SHOWER) showerMeteors else stormMeteors) {
            if (m.mag <= 0.8) continue
            val here = place(m, et, secs) ?: continue
            if (here.u >= 1) continue
            light(
                here.x, here.y, min(1.4, m.mag * here.lum * edge(here.x, here.y)) * (if (m.lifeF > 0) 1.0 else 0.5),
                if (m.lifeF > 0) 150.0 else 46.0,
            )
        }
        for (f in flights) light(f.x, f.y, 0.6 * edge(f.x, f.y), 60.0)
        return Sky(lights, watch)
    }

    /** How much the lights light a point, 0 and up. */
    fun lit(lights: List<Light>, x: Double, y: Double): Double =
        lights.fold(0.0) { best, l -> max(best, l.v * clamp01(1 - hypot(x - l.x, y - l.y) / l.r).pow(2)) }

    /**
     * The carriage: the hush slows its turn; the fireball turns the frame to follow the crossing (back to 0 by the end);
     * the shower's wish is one small bow.
     */
    data class Body(val hush: Double = 0.0, val spin: Double = 1.0, val follow: Double = 0.0, val wish: Double = 0.0)

    fun body(variant: Fidget, et: Double): Body {
        val hush = hush(et); val u = clamp01(cross(et))
        return Body(
            hush, 1 - 0.44 * hush,
            if (variant == Fidget.FIREBALL) (2 * easeInOut(u) - 1) * band(et, at("crossAt") - 0.08, 0.1, 0.74, 0.16) else 0.0,
            if (variant == Fidget.SHOWER && data.shower.wish) pulse(et, at("wishAt"), at("wishFor")) else 0.0,
        )
    }

    fun body(pose: CharacterPose): Body? {
        val v = pose.variant
        if (pose.mode != Mode.FIDGET || v == null || !isMeteor(v)) return null
        return body(v, pose.progress)
    }

    /**
     * The eyes: up at the sky, then on the brightest meteor, on each storm point as it lands, after the fireball as it
     * goes, shut in happy arcs for the wish, and home with a blink before the end.
     */
    data class Eyes(var look: Pair<Double, Double> = 0.0 to 0.0, var lid: Double = 0.0, var wide: Double = 1.0, var happy: Double = 0.0)

    /** The eyes for `watch`, the brightest light, and `landed`, px from the center. */
    fun eyes(variant: Fidget, et: Double, watch: Light, landed: Pair<Double, Double>?, r: Double): Eyes {
        val hush = hush(et); val dir = data.stormDir
        val up = when (variant) {
            Fidget.STORM -> -dir[0] * 0.95 to -dir[1] * 0.9
            Fidget.SHOWER -> 0.55 to -0.72
            else -> -0.7 to -0.5
        }
        fun clamp(v: Double) = max(-1.0, min(1.0, v))
        val eyes = Eyes(look = up.first * clamp01(et / 0.08) to up.second * clamp01(et / 0.08), wide = 1 + 0.14 * hush)
        if (watch.v > 0.45) {
            eyes.look = clamp(watch.x / (reach * 0.62)) to clamp(watch.y / (reach * 0.62))
            eyes.wide += 0.16 * clamp01(watch.v)
        }
        if (variant == Fidget.STORM && landed != null && et > at("landAt")) eyes.look = clamp(landed.first / r) to clamp(landed.second / r)
        if (variant == Fidget.FIREBALL && cross(et) >= 1 && et < 0.78) eyes.look = 0.75 to 0.22
        val wish = body(variant, et).wish
        eyes.happy = if (wish > 0) clamp01(wish * 3) else 0.0
        if (wish > 0) eyes.look = 0.0 to 0.3
        if (et > 0.9) eyes.look = 0.0 to 0.0
        eyes.lid = pulse(et, at("blinkAt"), 0.05)
        return eyes
    }

    /** The eyes as the pose plays them, from the storm's points where they were last drawn (`home`, at 280 points). */
    fun eyes(pose: CharacterPose, home: List<Double>): Eyes? {
        val v = pose.variant
        if (pose.mode != Mode.FIDGET || v == null || !isMeteor(v)) return null
        val et = pose.progress; val rank = CharacterSky.windingRank
        val sky = lights(v, et, if (v == Fidget.STORM) flights(et, rank, home) else emptyList())
        return eyes(v, et, sky.watch, if (v == Fidget.STORM) landed(et, rank, home) else null, HOME_R)
    }

    /** The last storm point to land, within a moment of its landing, px from the center, or null. */
    fun landed(et: Double, rank: List<Int>, home: List<Double>): Pair<Double, Double>? {
        var landed: Pair<Double, Double>? = null
        var landedAt = -1.0
        for (i in 0 until 16) {
            val (tl, dn) = landing(rank[i], et)
            if (dn >= 1 && et < tl + 0.12 && tl > landedAt) { landedAt = tl; landed = home[2 * i] to home[2 * i + 1] }
        }
        return landed
    }

    /**
     * One storm point this frame: how far it has left the frame (a wire fades by the farther of its two ends, so it knits
     * again only once both are home), its dot's size, white and fade, and its landing glint's age, 0..1.
     */
    data class Vertex(var progress: Double = 0.0, var scale: Double = 1.0, var white: Double = 0.0, var fade: Double = 1.0, var glint: Double? = null)

    fun stormVertex(rank: Int, et: Double): Vertex {
        val (tl, dn) = landing(rank, et)
        val v = Vertex()
        if (dn <= 0) {
            val gone = easeInOut(clamp01((et - at("fadeAt")) / at("fadeFor")))
            v.progress = gone; v.fade = 1 - gone
        } else if (dn < 1) {
            v.progress = 1.0; v.fade = 0.0
        } else {
            val q = (et - tl - at("landFor")) / 0.05; val glow = 1 - clamp01(q)
            v.progress = 1 - clamp01(q / 0.8)
            v.scale = 1 + 0.5 * glow; v.white = glow; v.fade = max(glow, 1 - v.progress)
            if (q < 1) v.glint = q
        }
        return v
    }

    private class Ink(val wire: RGB, val bg: RGB, val boost: Double) {
        fun blaze(k: Double): RGB = CharacterSupernova.blaze(wire, bg, k)
    }

    private fun circle(p: Pt, r: Double) = circlePath(p.x, p.y, r)

    /** A tapered streak with no outline, bright at its head and gone at its tail. */
    private fun streak(ink: Ink, tip: Pt, ux: Double, uy: Double, len: Double, w: Double, a: Double, k: Double, pen: ScenePen) {
        if (a < 0.012 || len < 0.8) return
        val tail = Pt(tip.x - ux * len, tip.y - uy * len); val nx = -uy * w * 0.5; val ny = ux * w * 0.5
        val shape = PenPath().moveTo(Pt(tip.x + nx, tip.y + ny)).lineTo(tail).lineTo(Pt(tip.x - nx, tip.y - ny)).close()
        pen.fill(
            shape,
            Shading.Linear(
                PenGradient(
                    listOf(
                        PenGradient.Stop(ink.blaze(k).color(min(1.0, a)), 0.0),
                        PenGradient.Stop(ink.blaze(k * 0.45).color(min(1.0, a * 0.58)), 0.3),
                        PenGradient.Stop(ink.wire.color(0.0), 1.0),
                    ),
                ),
                tip, tail,
            ),
        )
    }

    /** A four-point glint: two hairlines, each fading to nothing at its tips, turned by `angle`. */
    private fun glint(ink: Ink, spot: Pt, arm: Double, a: Double, pen: ScenePen, angle: Double = 0.0) {
        if (a < 0.012) return
        for (turn in listOf(angle, angle + PI / 2)) {
            val dx = cos(turn) * arm; val dy = sin(turn) * arm
            val from = Pt(spot.x - dx, spot.y - dy); val to = Pt(spot.x + dx, spot.y + dy)
            pen.stroke(
                PenPath.line(from, to),
                Shading.Linear(
                    PenGradient(
                        listOf(
                            PenGradient.Stop(ink.wire.color(0.0), 0.0), PenGradient.Stop(ink.blaze(0.8).color(min(1.0, a)), 0.5),
                            PenGradient.Stop(ink.wire.color(0.0), 1.0),
                        ),
                    ),
                    from, to,
                ),
                1.0,
            )
        }
    }

    /** A meteor's head: soft light with no edge, a bright core, and a glint on the bright ones. */
    private fun head(ink: Ink, spot: Pt, w: Double, a: Double, glinting: Boolean, pen: ScenePen) {
        if (a < 0.012) return
        val r = w * 3.6
        pen.fill(
            circle(spot, r),
            Shading.Radial(
                PenGradient(
                    listOf(
                        PenGradient.Stop(ink.blaze(0.6).color(min(1.0, a * 0.55)), 0.0),
                        PenGradient.Stop(ink.wire.color(min(1.0, a * 0.16)), 0.4),
                        PenGradient.Stop(ink.wire.color(0.0), 1.0),
                    ),
                ),
                spot, 0.0, r,
            ),
        )
        pen.fill(circle(spot, w * 0.55), Shading.Color(ink.blaze(0.9).color(min(1.0, a))))
        if (glinting) glint(ink, spot, w * 3.2, a * 0.75, pen)
    }

    /** One meteor: its streak while it runs, then its train while it lingers. `k` is the phone's share of the desktop. */
    private fun draw(m: Meteor, ink: Ink, et: Double, secs: Double, trail: Double, c: Pt, k: Double, pen: ScenePen) {
        val at = place(m, et, secs) ?: return
        val reachLen = m.L * (if (m.lifeF > 0) 0.85 else 0.66) * trail
        val spot = Pt(c.x + at.x * k, c.y + at.y * k)
        if (at.u < 1) {
            val a = min(1.0, m.mag * at.lum * edge(at.x, at.y) * ink.boost)
            val len = min(m.L * at.u * (1.12 - 0.12 * at.u), reachLen) * k
            if (m.mag > 0.7) streak(ink, spot, m.ux, m.uy, len * 0.7, m.w * 2.6 * k, a * 0.2, 0.2, pen)
            streak(ink, spot, m.ux, m.uy, len, m.w * k, a, 0.5 + 0.4 * at.lum, pen)
            val flare = pulse(at.u, 0.66, 0.3)
            head(ink, spot, m.w * k * (if (m.lifeF > 0) 1 + 0.5 * flare else 1.0), a, m.mag > 0.75, pen)
            if (m.lifeF > 0) glint(ink, spot, (16 + 50 * flare) * k, a * 0.85, pen)
        } else if (m.linger > 0) {
            val v = (at.u - 1) * at.life / m.linger
            if (v >= 1) return
            val a = m.mag * 0.34 * (1 - v).pow(2) * edge(at.x, at.y) * ink.boost
            streak(ink, spot, m.ux, m.uy, min(m.L, reachLen) * k, m.w * (1 - 0.5 * v) * k, a, 0.0, pen)
        }
    }

    /** The stars that come out with the hush, each twinkling, the brightest with a small glint. */
    private fun drawStars(ink: Ink, et: Double, t: Double, c: Pt, k: Double, pen: ScenePen) {
        val hush = hush(et)
        if (hush < 0.01) return
        for ((i, s) in data.skyStars.withIndex()) {
            val al = hush * (0.42 + 0.58 * s[2]) * (0.72 + 0.28 * CharacterSky.twinkle(t * 2.2 + i * 1.9)) * edge(s[0], s[1]) * ink.boost
            val star = Pt(c.x + s[0] * k, c.y + s[1] * k)
            pen.fill(circle(star, (0.8 + 0.9 * s[2]) * k), Shading.Color(ink.blaze(0.3 + 0.5 * s[2]).color(min(1.0, al))))
            if (s[2] > 0.6) glint(ink, star, (3 + 4 * s[2]) * k, al * 0.6, pen)
        }
    }

    /** The fireball: its wake of dust, its fragments and the burst's pieces, then its head. */
    private fun drawFireball(ink: Ink, et: Double, t: Double, c: Pt, k: Double, pen: ScenePen) {
        val u = cross(et)
        if (u <= 0) return
        val p = data.path; val crossS = at("crossFor") * seconds(Fidget.FIREBALL); val trail = data.fireball.trail
        val speed = p.len / crossS; val headRun = run(min(u, 1.0)); val trainS = at("trainS")
        fun spot(x: Double, y: Double) = Pt(c.x + x * k, c.y + y * k)
        // The wake: dust left along the path, each grain twinkling, drifting off the line and sinking a little as it
        // fades, brighter where it flared.
        var s = -1.5
        for ((i, grain) in data.dust.withIndex()) {
            s += 1.5
            if (s > headRun) break
            // When the head passed this point, by inverting run(u).
            val us = (1.1 - sqrt(1.21 - 0.4 * s / p.len)) / 0.2
            val age = (u - us) * crossS; val fade = exp(-age / trainS)
            if (fade < 0.03) continue
            val knot = data.flares.fold(0.0) { best, f -> max(best, f[1] * clamp01(1 - abs(us - f[0]) / 0.06)) }
            val off = grain[0] * (1.2 + (7 + 9 * knot) * (1 - exp(-age * 1.1)))
            val rx = p.x0 + p.ux * s - p.uy * off; val ry = p.y0 + p.uy * s + p.ux * off + age * age * 1.4
            val a = min(
                1.0,
                fade * (0.55 + 0.45 * CharacterSky.twinkle(t * 8 + i * 2.1)) * (0.45 + 0.75 * grain[2]) * (1.2 + 1.2 * knot) *
                    edge(rx, ry) * ink.boost * clamp01(us / 0.04),
            )
            if (a < 0.02) continue
            pen.fill(circle(spot(rx, ry), (0.6 + 0.95 * grain[3]) * (1 + 0.5 * knot) * k), Shading.Color(ink.blaze(0.5 * grain[1]).color(a)))
        }
        // The fragments, each behind the head on its own slowing line.
        for (f in pieces) {
            val tau = (u - f.u) * crossS
            if (tau <= 0 || tau >= f.life) continue
            val ux = p.ux * cos(f.turn) - p.uy * sin(f.turn); val uy = p.ux * sin(f.turn) + p.uy * cos(f.turn)
            val life = 1 - tau / f.life; val v0 = speed * f.v; val s0 = run(min(f.u, 1.0))
            val along = v0 * (1 - exp(-tau * f.drag)) / f.drag; val vel = v0 * exp(-tau * f.drag)
            val side = f.side * (1 - exp(-tau * 1.4))
            val rx = p.x0 + p.ux * s0 + ux * along - uy * side; val ry = p.y0 + p.uy * s0 + uy * along + ux * side + 7 * tau * tau
            val a = f.a * life.pow(1.2) * (0.75 + 0.25 * CharacterSky.twinkle(t * 9 + f.w * 30)) * edge(rx, ry) * ink.boost
            streak(ink, spot(rx, ry), ux, uy, max(5.3, vel * 0.16) * trail * k, f.w * k, a, 0.5, pen)
            head(ink, spot(rx, ry), f.w * 0.85 * k, a, f.w > 2.2 && life > 0.5, pen)
        }
        if (u >= 1) return
        // The head: a white core, light with no edge, and a glint that grows with each flare.
        val rx = p.x0 + p.ux * headRun; val ry = p.y0 + p.uy * headRun; val here = spot(rx, ry)
        val fl = flare(u); val a = min(1.0, lum(u) * edge(rx, ry) * ink.boost)
        val tail = min(headRun, reach * 1.05 * trail) * k
        streak(ink, here, p.ux, p.uy, tail * 0.5, 30 * k, a * 0.13, 0.1, pen)
        streak(ink, here, p.ux, p.uy, tail * 0.8, 12 * k, a * 0.42, 0.3, pen)
        streak(ink, here, p.ux, p.uy, tail, 5 * k, a, 0.85, pen)
        val br = (34 + 40 * fl) * k
        pen.fill(
            circle(here, br),
            Shading.Radial(
                PenGradient(
                    listOf(
                        PenGradient.Stop(ink.blaze(0.8).color(a * 0.8), 0.0), PenGradient.Stop(ink.blaze(0.3).color(a * 0.26), 0.25),
                        PenGradient.Stop(ink.wire.color(0.0), 1.0),
                    ),
                ),
                here, 0.0, br,
            ),
        )
        pen.fill(circle(here, (3 + 2 * fl) * k), Shading.Color(ink.blaze(0.95).color(a)))
        glint(ink, here, (40 + 74 * fl) * k, a * 0.9, pen)
        glint(ink, here, (13 + 26 * fl) * k, a * 0.6, pen, angle = PI / 4)
    }

    /** A storm point's landing glint on the first mate's own drawing: where, and its age, 0..1. */
    data class Glint(val point: Pt, val q: Double)

    /** The storm's landing glints on the first mate's own drawing, over its wires; `k` is its size over 280. */
    fun drawGlints(glints: List<Glint>, wire: RGB, background: RGB, boost: Double, k: Double, pen: ScenePen) {
        val ink = Ink(wire, background, boost)
        for (g in glints) glint(ink, g.point, (9 + 9 * (1 - g.q)) * k, (1 - g.q).pow(1.5) * boost, pen)
    }

    /**
     * One meteor fidget on the crew's stage this frame, as the desktop's MeteorFrame. `home` holds the storm's 16 points
     * where the first mate last drew them, x, y pairs from its center at 280 points.
     */
    data class Frame(
        val variant: Fidget, val et: Double, val t: Double, val release: Double, val coreR: Double, val heat: Double,
        val home: List<Double>,
    )

    fun frame(pose: CharacterPose, coreR: Double, home: List<Double>): Frame? {
        val v = pose.variant
        if (pose.mode != Mode.FIDGET || v == null || !isMeteor(v)) return null
        return Frame(v, pose.progress, pose.milliseconds / 1000, 1.0, coreR, pose.heat, home)
    }

    /** The crew's side (the desktop's CrewMeteors): a fidget cut short holds where it stopped while its sky fades. */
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

    /** The lights a frame casts on the crew, desktop px from the first mate's center, its points drawn at `scale`. */
    fun crewLights(f: Frame, scale: Double): List<Light> {
        val home = f.home.map { it / scale }
        return lights(f.variant, f.et, if (f.variant == Fidget.STORM) flights(f.et, CharacterSky.windingRank, home) else emptyList()).lights
    }

    /** Light one home crewmate by the meteors passing it; nothing moves it. The desktop's pixels are drawn at `scale`. */
    fun light(g: SceneGlyph, center: Pt, f: Frame, lights: List<Light>, scale: Double) {
        if (data.crewLight <= 0) return
        val x = (g.point.x - center.x) / scale; val y = (g.point.y - center.y) / scale
        g.flash = max(g.flash, min(1.0, lit(lights, x, y) * data.crewLight * 1.5) * f.release)
    }

    /**
     * The sky round the first mate. Behind the crew (`near` false): the stars, every meteor, the fireball and the storm's
     * points falling home; in front of the crew and the first mate: only the storm's nearest streaks. `scale` is the
     * phone's share of the desktop's orbits.
     */
    fun drawSky(f: Frame, center: Pt, scale: Double, palette: Palette, near: Boolean, pen: ScenePen) {
        val k = scale
        val ink = Ink(palette.acc.mix(palette.hot, f.heat), palette.bg, palette.boost * f.release)
        if (ink.boost <= 0.004) return
        val et = f.et; val secs = seconds(f.variant)
        if (!near) drawStars(ink, et, f.t, center, k, pen)
        when (f.variant) {
            Fidget.SHOWER -> {
                if (near) return
                for (m in showerMeteors) draw(m, ink, et, secs, data.shower.trail, center, k, pen)
            }
            Fidget.STORM -> {
                for (m in stormMeteors) if (m.near == near) draw(m, ink, et, secs, data.storm.trail, center, k, pen)
                if (near) return
                // The first mate's own points, raining home down the stream. They land where it drew them, unscaled.
                val dir = data.stormDir
                for (p in flights(et, CharacterSky.windingRank, f.home.map { it / k })) {
                    val e = edge(p.x, p.y); val here = Pt(center.x + p.x * k, center.y + p.y * k)
                    val len = f.coreR * (0.5 + 2.6 * (1 - p.dn)) * data.storm.trail * k
                    streak(ink, here, dir[0], dir[1], len, 2.6 * k, e * ink.boost, 0.7, pen)
                    head(ink, here, 2.4 * k, min(1.0, e * ink.boost), false, pen)
                }
            }
            else -> {
                if (near) return
                for (m in heralds) draw(m, ink, et, secs, trail(Fidget.FIREBALL), center, k, pen)
                drawFireball(ink, et, f.t, center, k, pen)
            }
        }
    }
}
