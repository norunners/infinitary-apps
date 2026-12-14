package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * Fixed stars, as the desktop places them (src/renderer/src/character/crew/fixedStars.ts): a crewmate whose task the
 * Tasks list shows under Pinned leaves its orbit for a fixed place in the sky - a loose zigzag grown both ways from the
 * upper-left diagonal, then the lower right, the upper right and the lower left - joined by a hairline in pin order
 * within each corner. The numbers come from the desktop owner through PhoneSceneData.generated.json; the places are in
 * desktop scene pixels, which the scene draws at its ring scale.
 */
object PhoneFixedStars {
    /** One occupied orbit as the stars see it: its plane and the radius its idle crew sit at. */
    data class Orbit(val plane: Int, val radius: Double)

    /** The places for `count` stars in pin order, and index pairs of the neighbours joined within one corner. */
    data class Places(val points: List<Pt> = emptyList(), val joins: List<Pair<Int, Int>> = emptyList())

    val tuning get() = CharacterCatalog.shared.fixedStars

    /**
     * The occupied orbits of a computer's crew, as the desktop's orbit hands them to the stars: each orbit with crew, at
     * its desktop radius lifted by the idle offset. A star keeps its orbit membership, so `counts` holds it too.
     */
    fun orbits(counts: List<Int>): List<Orbit> {
        val lift = 1 + CharacterCatalog.shared.orbit["idleOffset"]!!
        return counts.indices.filter { counts[it] > 0 }.map { Orbit(it, SceneRings.desktopRadius(it, counts) * lift) }
    }

    /** JavaScript's Math.round: halves go up, never away from zero. */
    private fun jsRound(x: Double): Double = floor(x + 0.5)

    /** How far orbit `plane` of `radius` reaches from the center in screen direction `theta`. */
    private fun reach(plane: Int, theta: Double, radius: Double): Double {
        val planes = CharacterCatalog.shared.planes
        if (plane !in planes.indices) return 0.0
        val p = planes[plane]; val d = theta - p.node; val b = radius * cos(p.inclination * PI / 180)
        return radius * b / hypot(b * cos(d), radius * sin(d))
    }

    /**
     * The constellation's places for `count` stars over `orbits`, in desktop scene pixels from the first mate's center
     * (screen axes, y down): the desktop's `skyPlaces`, step for step.
     */
    fun places(count: Int, orbits: List<Orbit>): Places {
        if (count <= 0) return Places()
        val t = tuning; val deg = PI / 180
        fun inner(theta: Double) = orbits.fold(0.0) { best, o -> max(best, reach(o.plane, theta, o.radius)) } + t.clearOfOrbitPx
        fun outer(theta: Double) = t.edgePx / max(abs(cos(theta)), abs(sin(theta)))
        fun room(d: Double) = outer(d * deg) - inner(d * deg)
        // A place: a direction and a share of the room there; where the room runs out, it slides toward its corner's diagonal.
        fun sky(start: Double, rho: Double): Pt {
            var d = start
            val diag = jsRound((d - 45) / 90) * 90 + 45
            var theta = d * deg; var lo = inner(theta); var hi = outer(theta)
            for (i in 0 until 14) {
                theta = d * deg; lo = inner(theta); hi = outer(theta)
                if (hi - lo >= 10) break
                d += (diag - d) * 0.25
            }
            val r = lo + rho * max(0.0, hi - lo)
            return Pt(cos(theta) * r, sin(theta) * r)
        }
        fun span(c: Double, from: Double, to: Double): Pair<Double, Double> {
            var lo = c; var hi = c
            while (lo - 2 >= from && room(lo - 2) >= t.roomPx) lo -= 2
            while (hi + 2 <= to && room(hi + 2) >= t.roomPx) hi += 2
            return lo to hi
        }
        val spans = ArrayList<Pair<Double, Double>>(); val takes = ArrayList<Int>(); var left = count
        for (c in t.corners) {
            val from = if (c == -45.0 && spans.isNotEmpty()) min(c, max(c - t.reachDeg, spans[0].second + 14)) else c - t.reachDeg
            val to = if (c == -135.0) -44.0 else c + t.reachDeg
            val s = span(c, from, to)
            spans += s
            val take = min(left, floor((s.second - s.first) / t.narrowStepDeg).toInt() + 1)
            takes += take; left -= take
        }
        var x = 0
        while (left > 0) { takes[x % 2] += 1; x += 1; left -= 1 }
        val points = ArrayList<Pt>(); val joins = ArrayList<Pair<Int, Int>>()
        for ((ci, c) in t.corners.withIndex()) {
            val (lo, hi) = spans[ci]; val take = takes[ci]
            if (take <= 0) continue
            val step = min(t.stepDeg, (hi - lo) / max(1, take - 1))
            val offs = ArrayList<Int>(); var l = 0; var r = 0
            for (j in 0 until take) {
                val canR = c + (r + 1) * step <= hi + 0.01
                val canL = c - (l + 1) * step >= lo - 0.01
                if (j == 0) offs += 0 else if ((j % 2 == 1 && canR) || !canL) { r += 1; offs += r } else { l += 1; offs += -l }
            }
            // Where the arc cannot grow both ways from the diagonal, it slides along the corner to stay in its room.
            val anchor = min(max(c, lo - (offs.minOrNull() ?: 0) * step), hi - (offs.maxOrNull() ?: 0) * step)
            val base = points.size; val n = t.rho.size
            for (o in offs) {
                // The left side counts on from the far end of the tables, so the zigzag never sets two near stars side by side.
                val k = if (o < 0) o - 1 else o; val i = ((k % n) + n) % n
                points += sky(anchor + o * step + t.jitter[i] * min(1.0, step / 8), t.rho[i])
            }
            // The hairline runs across the corner, from one end of its arc to the other.
            val along = offs.indices.sortedWith(compareBy<Int>({ offs[it] }, { it }))
            for (k in 1 until along.size) joins += (base + along[k - 1]) to (base + along[k])
        }
        return Places(points, joins)
    }

    /** The glint's twinkle, -twinkle...twinkle, of a star with `seed` at `now` seconds; zero on a settled frame. */
    fun twinkle(seed: Double, now: Double, settled: Boolean): Double =
        if (settled) 0.0 else tuning.twinkle * sin(now * tuning.twinkleRate + seed * 11)

    /**
     * A crewmate's own steady seed, 0..<1, from its task id: the desktop draws one at random when it spawns, and the phone
     * has none, so this keeps each star's breath its own across launches. FNV-1a over the id's UTF-8, as the iPhone hashes it.
     */
    fun seed(id: String): Double {
        var hash = 2_166_136_261u
        for (byte in id.encodeToByteArray()) hash = (hash xor byte.toUByte().toUInt()) * 16_777_619u
        return hash.toDouble() / 4_294_967_296.0
    }
}
