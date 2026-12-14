package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterPainter.RGB
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * Folding is a parameter over working, never a state: the machine never hears it.
 */
data class CharacterFold(
    /** The first mate is shortening its conversation now. */
    val folding: Boolean = false,
    /** Each shortening heard starting, so one heard starting and ending at once still plays. */
    val starts: Int = 0,
)

/**
 * The cinch the desktop's first mate plays while it shortens its conversation (src/renderer/src/character/cinch.ts). A
 * ring is drawn tight round the body, motes stream in to its centre, and at the end the body springs back with a lift of
 * light. Every number is the desktop's, generated into the catalog (`cinch`), so the two draw the same look.
 */
object CharacterCinch {
    private val settings get() = CharacterCatalog.shared.cinch
    private fun n(key: String): Double = settings[key]!!

    /** One frame of a cinch, as cinch.ts's `CinchFrame`; times in milliseconds since it began. */
    data class Frame(
        val phase: Phase, val k: Double, val t: Double, val holdS: Double, val u: Double, val vis: Double, val lift: Double,
        val holdEnd: Double,
    ) {
        enum class Phase { IN, HOLD, OUT }
    }

    private fun back(t: Double): Double {
        val c1 = 1.70158
        return 1 + (c1 + 1) * (t - 1).pow(3) + c1 * (t - 1).pow(2)
    }

    private fun pump(holdS: Double): Double = 0.5 - 0.5 * cos(2 * PI * holdS / n("rhythmS"))

    /** The cinch at `t` ms since it began; `endedAt` is when the shortening ended, or null while it runs. */
    fun frame(t: Double, endedAt: Double?): Frame? {
        if (t < 0) return null
        val inMs = n("inMs"); val outMs = n("outMs")
        val holdEnd = endedAt?.let { max(it, inMs) } ?: Double.POSITIVE_INFINITY
        if (t < inMs) {
            return Frame(Frame.Phase.IN, easeInOut(t / inMs), t, 0.0, 0.0, clamp01(t / (inMs * 0.3)), 0.0, holdEnd)
        }
        if (t < holdEnd) {
            val holdS = (t - inMs) / 1000
            return Frame(Frame.Phase.HOLD, 1 - n("pump") * pump(holdS), t, holdS, 0.0, 1.0, 0.0, holdEnd)
        }
        val u = (t - holdEnd) / outMs
        if (u >= 1) return null
        val holdS = (holdEnd - inMs) / 1000
        val k0 = 1 - n("pump") * pump(holdS)
        return Frame(Frame.Phase.OUT, k0 * (1 - back(u)), t, holdS, u, 1 - easeInOut(u), sin(PI * u) * n("release"), holdEnd)
    }

    /** Reduce Motion's still: the tight pose while the shortening runs. */
    fun still(folding: Boolean): Frame? =
        if (folding) Frame(Frame.Phase.HOLD, 1.0, n("inMs"), 0.0, 0.0, 1.0, 0.0, Double.POSITIVE_INFINITY) else null

    /** When the current cinch began and whether its shortening has ended, as cinch.ts's `CinchClock` (seconds in). */
    class Clock(starts: Int) {
        private var seen = starts
        private var at = Double.NEGATIVE_INFINITY
        private var endedAt: Double? = 0.0

        fun update(now: Double, fold: CharacterFold) {
            val ms = now * 1000
            if (fold.starts != seen || (fold.folding && endedAt != null)) { seen = fold.starts; at = ms; endedAt = null }
            if (!fold.folding && endedAt == null) endedAt = ms - at
        }

        fun frame(now: Double): Frame? = frame(now * 1000 - at, endedAt)
    }

    fun hash(slot: Double): Double {
        val x = sin(slot * 12.9898 + 78.233) * 43758.5453
        return x - floor(x)
    }

    data class Mote(val slot: Int, val u: Double)

    /** The motes in flight at a frame, and how bright the centre is from the ones just arrived. */
    fun motes(frame: Frame): Pair<List<Mote>, Double> {
        val motes = ArrayList<Mote>()
        var arrival = 0.0
        val inMs = n("inMs"); val moteInMs = n("moteInMs"); val moteHoldMs = n("moteHoldMs"); val arrivalMs = n("arrivalMs")
        val birthsEnd = min(frame.t, frame.holdEnd)
        fun visit(slot: Int, born: Double) {
            val age = frame.t - born; val life = n("moteLifeMs") + n("moteLifeSpread") * hash(slot + 0.5)
            if (age < 0) return
            if (age < life) motes += Mote(slot, age / life) else arrival = max(arrival, exp(-(age - life) / arrivalMs))
        }
        val reach = n("moteLifeMs") + n("moteLifeSpread") + arrivalMs * 3
        for (j in 0 until ceil(inMs / moteInMs).toInt()) {
            val born = j * moteInMs
            if (born > birthsEnd) break
            if (frame.t - born < reach) visit(j, born)
        }
        if (birthsEnd > inMs) {
            var j = max(0, floor((frame.t - reach - inMs) / moteHoldMs).toInt())
            while (true) {
                val born = inMs + j * moteHoldMs
                if (born > birthsEnd) break
                visit(1000 + j, born); j += 1
            }
        }
        return motes to arrival
    }

    /** What the cinch asks of the body at tightness `k`. */
    data class Body(val scale: Double, val spin: Double, val lid: Double, val outer: Double, val look: Pair<Double, Double>)

    fun body(k: Double): Body {
        val kz = clamp01(k)
        return Body(
            1 - (1 - n("tightness")) * k, 1 - (1 - n("spinKeep")) * kz, n("lid") * kz, 1 - n("outerDim") * kz,
            0.12 * (1 - kz) to 0.4 - 0.3 * kz,
        )
    }

    val rest = Body(1.0, 1.0, 0.0, 1.0, 0.12 to 0.4)

    private val warm = RGB(255.0, 246.0, 230.0)

    /** The centre's fill and the ring, with its glint while it holds: under the wires. */
    fun drawUnder(
        frame: Frame, k: Double, gate: Double, arrival: Double, still: Boolean, c: Double, r0: Double, size: Double,
        dim: RGB, bright: RGB, boost: Double, pen: ScenePen,
    ) {
        val kz = clamp01(k); val vis = frame.vis * gate
        if (vis <= 0.01 && kz <= 0.01) return
        val r = r0 * body(k).scale
        if (kz > 0.01) {
            val fill = if (still) 0.6 else 0.35 + 0.65 * arrival; val cy = c - 0.04 * r
            pen.fill(
                circlePath(c, cy, r * 0.5),
                Shading.Radial(PenGradient.colors(bright.mix(warm, 0.3).color(0.26 * kz * fill), bright.color(0.0)), Pt(c, cy), 0.0, r * 0.5),
            )
        }
        val grow = if (frame.phase == Frame.Phase.OUT) easeInOut(frame.u) * r0 * n("ringGrow") else 0.0
        val rr = r0 * (n("ringFrom") * (1 - kz) + n("ringTight") * n("tightness") * kz) + grow
        val sweep = if (frame.phase == Frame.Phase.IN) clamp01(frame.t / (n("inMs") * n("throwShare"))) * 2 * PI else 2 * PI
        val s = size / 280
        pen.stroke(
            arc(c, rr, -PI / 2, -PI / 2 + sweep), Shading.Color(dim.mix(bright, 0.6).color(min(1.0, 0.5 * vis * boost))),
            StrokeStyle(lineWidth = 1.3 * s, lineCap = LineCap.ROUND),
        )
        if (frame.phase == Frame.Phase.HOLD && !still) {
            val th = -PI / 2 + 2 * PI * frame.holdS / n("rhythmS"); val glint = bright.mix(warm, 0.5)
            pen.stroke(
                arc(c, rr, th - 0.35, th + 0.35), Shading.Color(glint.color(min(1.0, 0.12 * boost * gate))),
                StrokeStyle(lineWidth = 6 * s, lineCap = LineCap.ROUND),
            )
            pen.stroke(
                arc(c, rr, th - 0.3, th + 0.3), Shading.Color(glint.color(min(1.0, 0.95 * boost * gate))),
                StrokeStyle(lineWidth = 2 * s, lineCap = LineCap.ROUND),
            )
        }
    }

    /** The motes streaming in to the centre from beyond the outer cell's corners: over the wires, under the eyes. */
    fun drawOver(
        frame: Frame, motes: List<Mote>, k: Double, gate: Double, c: Double, r0: Double, size: Double,
        corners: List<Pt>, bright: RGB, pen: ScenePen,
    ) {
        if (motes.isEmpty() || corners.isEmpty()) return
        val r = r0 * body(k).scale; val ty = c - 0.04 * r; val col = bright.mix(warm, 0.3); val s = size / 280
        for (m in motes) {
            val p = corners[floor(hash(m.slot.toDouble()) * corners.size).toInt() % corners.size]
            val dx = p.x - c; val dy = p.y - c; val d = max(hypot(dx, dy), 0.000001)
            val out = (d + r0 * 0.35) * (1 + 0.4 * hash(m.slot + 0.25))
            val x0 = c + dx / d * out; val y0 = c + dy / d * out
            val u = m.u.pow(1.6); val u2 = max(0.0, m.u - 0.1).pow(1.6)
            val fade = gate * frame.vis * (1 - u * 0.6)
            val x = x0 + (c - x0) * u; val y = y0 + (ty - y0) * u
            val trail = PenPath().moveTo(Pt(x0 + (c - x0) * u2, y0 + (ty - y0) * u2)).lineTo(Pt(x, y))
            pen.stroke(trail, Shading.Color(col.color(0.45 * fade)), StrokeStyle(lineWidth = 1 * s, lineCap = LineCap.ROUND))
            pen.fill(circlePath(x, y, 1.8 * s * (1 - 0.5 * u)), Shading.Color(col.color(0.9 * fade)))
        }
    }

    private fun arc(c: Double, r: Double, from: Double, to: Double): PenPath =
        PenPath().addArc(Pt(c, c), r, from, to, clockwise = false)
}
