package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The large fleet's galaxy, the twin of the desktop's (orbitalPlanes.ts LARGE_FLEET, largeFleet.ts; docs/crew-orbits.md,
 * "The large fleet"): past 48 crew each formation's two orbits blend into the two arms of one spiral on one gentler tilt,
 * turning together, with faint star dust along the arms. Distances are the desktop's scene px.
 */
object PhoneLargeFleet {
    val tuning: CharacterCatalog.LargeFleet get() = CharacterCatalog.shared.largeFleet

    /** Whether a formation holding `count` crew, none leaving, takes the galaxy. */
    fun large(count: Int): Boolean = count > tuning.threshold

    /** An arm's length measured in `armSteps` steps from its start, as the desktop's GALAXY_ARM. */
    val lengths: List<Double> by lazy {
        val t = tuning; val steps = t.armSteps; val sweep = t.sweepTurns * 2 * PI; val dr = t.outerRadiusPx - t.innerRadiusPx
        val lengths = arrayListOf(0.0)
        for (i in 1..steps) {
            val r = t.innerRadiusPx + dr * (i - 0.5) / steps
            lengths += lengths[i - 1] + hypot(dr / steps, r * sweep / steps)
        }
        lengths
    }
    val length: Double get() = lengths[lengths.size - 1]

    /**
     * The share of the way round an arm, 0 at its start, at the share `along` of its length: crew sit evenly along an
     * arm, not evenly round it.
     */
    fun turnAt(along: Double): Double {
        val steps = tuning.armSteps; val want = max(0.0, min(1.0, along)) * length
        var lo = 0; var hi = steps
        while (hi - lo > 1) {
            val mid = (lo + hi) shr 1
            if (lengths[mid] < want) lo = mid else hi = mid
        }
        val span = lengths[hi] - lengths[lo]
        return (lo + (want - lengths[lo]) / (if (span == 0.0) 1.0 else span)) / steps
    }

    /** How far the galaxy has turned after `seconds` of its formation's clock, rad. */
    fun phase(seconds: Double): Double = -seconds * tuning.speedDegPerSec * PI / 180

    data class Point3(val x: Double, val y: Double, val z: Double)
    data class Placed(val x: Double, val y: Double, val depth: Double)

    /** The point at `angle` and radius `r` on the galaxy's plane, z toward the camera; `flatten` opens it toward face-on as the tunnel warp does. */
    fun onGalaxy(angle: Double, r: Double, flatten: Double = 0.0): Point3 {
        val t = tuning; val incline = t.tiltDeg * PI / 180 * (1 - flatten)
        val u = r * cos(angle); val v = r * sin(angle) * cos(incline)
        return Point3(u * cos(t.node) - v * sin(t.node), u * sin(t.node) + v * cos(t.node), r * sin(angle) * sin(incline))
    }

    /** On arm `arm` at the share `along` of its length, turned `turn` rad further. */
    fun point(arm: Int, along: Double, turn: Double, flatten: Double = 0.0): Point3 {
        val t = tuning; val u = turnAt(along)
        val angle = t.armStarts[arm % t.armStarts.size] + u * t.sweepTurns * 2 * PI + turn
        return onGalaxy(angle, t.innerRadiusPx + (t.outerRadiusPx - t.innerRadiusPx) * u, flatten)
    }

    /** Where a seat draws in the galaxy: on the arm of `plane`, between two while it moves orbit, and its depth from z as the desktop's is. */
    fun scene(plane: Double, along: Double, turn: Double, flatten: Double = 0.0): Placed {
        val arms = CharacterCatalog.shared.planes.size
        val lower = max(0, min(arms - 1, floor(plane).toInt())); val upper = min(arms - 1, lower + 1)
        val between = max(0.0, min(1.0, plane - lower))
        val a = point(lower, along, turn, flatten)
        val b = if (between == 0.0) a else point(upper, along, turn, flatten)
        val z = a.z + (b.z - a.z) * between
        return Placed(a.x + (b.x - a.x) * between, a.y + (b.y - a.y) * between, 0.5 + z / 512)
    }

    /**
     * The share of its glyph a crewmate draws at in the galaxy: whole while its stretch of arm, foreshortened by the tilt,
     * holds `roomGlyphs` glyphs, less as the arms fill, never under `minGlyphShare`.
     */
    fun glyphShare(seats: Int, share: Double, glyphPx: Double, blend: Double): Double {
        if (blend <= 0) return 1.0
        val t = tuning; val room = length / max(1, seats) * share * cos(t.tiltDeg * PI / 180)
        val full = max(t.minGlyphShare, min(1.0, room / (glyphPx * t.roomGlyphs)))
        return 1 + (full - 1) * min(1.0, blend)
    }

    /** One grain of the galaxy's star dust: its arm, share of the way round it (a little past either end) and scatter. */
    data class Mote(val arm: Int, val u: Double, val turn: Double, val offsetPx: Double, val sizePx: Double, val alpha: Double, val twinkle: Double, val tint: Double)

    /** The desktop's GALAXY_DUST, drawn from the same seeded sequence. */
    val motes: List<Mote> by lazy {
        val d = tuning.dust
        var seed = d.seed.toDouble()
        fun rnd(): Double {
            seed = (seed * 16807) % 2147483647
            return (seed - 1) / 2147483646
        }
        // Each call draws two numbers in this order, as the desktop's does.
        fun gauss(): Double { val a = rnd(); return sqrt(-2 * ln(a + 1e-9)) * cos(2 * PI * rnd()) }
        (0 until d.motes).map { i ->
            val u = rnd() * 1.16 - 0.08; val turn = gauss() * d.spreadRad
            val offset = gauss() * (d.spreadPx + d.spreadGrowPx * abs(u))
            val size = 0.5 + rnd(); val alpha = 0.16 + rnd() * 0.4; val twinkle = rnd() * 2 * PI; val tint = rnd()
            Mote(i % 2, u, turn, offset, size, alpha, twinkle, tint)
        }
    }

    /** A grain of dust on screen: 0 tint is the accent, 1 the quiet foreground. */
    data class Dust(val point: Pt, val size: Double, val alpha: Double, val tint: Double)

    /**
     * The dust round `center` at `scale` screen points per scene px, `blend` of the way in, the galaxy turned `turn`; a
     * settled frame holds the twinkle still, and a computer out of reach dims it.
     */
    fun dust(center: Pt, scale: Double, blend: Double, turn: Double, now: Double, settled: Boolean, light: Double): List<Dust> {
        if (blend < 0.01) return emptyList()
        val t = tuning; val sweep = t.sweepTurns * 2 * PI; val span = t.outerRadiusPx - t.innerRadiusPx
        return motes.mapNotNull { mote ->
            val r = t.innerRadiusPx + span * mote.u + mote.offsetPx
            if (r < t.dust.innerCutPx) return@mapNotNull null
            val p = onGalaxy(t.armStarts[mote.arm] + mote.u * sweep + turn + mote.turn, r)
            val twinkle = if (settled) 1.0 else 0.75 + 0.25 * sin(now * 1.3 + mote.twinkle)
            Dust(Pt(center.x + p.x * scale, center.y + p.y * scale), mote.sizePx * max(0.6, scale), mote.alpha * blend * twinkle * light, mote.tint)
        }
    }

    /**
     * One formation's switch into the galaxy and back, times in seconds. The glide in waits for the crewmate over the
     * threshold to land and plays every time; the way back is quicker, with no light; a settled frame shows the look as
     * it will be.
     */
    class Switch {
        private var large = false; private var from = 0.0; private var at = Double.NEGATIVE_INFINITY
        var blend = 0.0; private set
        var shimmer = 0.0; private set
        private var previous: Double? = null; private var wasReachable = false
        var time = 0.0; private set
        var still = false; private set
        val usesArms get() = large || blend > 0

        fun step(count: Int, landing: Boolean, now: Double, settled: Boolean, reachable: Boolean = true) {
            // Pause the glide and twinkle together. Neither the first frame out of reach nor the first back borrows wall
            // time from the interval in which the computer could not be observed.
            try {
                val previous = previous
                if (previous != null) {
                    if (!reachable) return
                    if (wasReachable) time += max(0.0, now - previous)
                } else time = now
                val clock = time
                still = settled
                val want = large(count); val t = tuning
                if (settled) {
                    large = want; blend = if (want) 1.0 else 0.0; from = blend; at = Double.NEGATIVE_INFINITY; shimmer = 0.0
                    return
                }
                if (want != large && (!want || !landing)) { large = want; from = blend; at = clock }
                if (large) {
                    val p = clamp01((clock - at) * 1000 / t.glideInMs)
                    blend = from + (1 - from) * easeInOut(p)
                    shimmer = if (from < 1) t.shimmer * sin(PI * p) else 0.0
                } else {
                    blend = from * (1 - easeInOut(clamp01((clock - at) * 1000 / t.glideOutMs)))
                    shimmer = 0.0
                }
            } finally {
                previous = now; wasReachable = reachable
            }
        }
    }

    /**
     * Each orbit's occupants ranked along its arm in their order round the orbit, the arm starting at the same occupant as
     * before so a re-spacing never sends one from an arm's start to its end; each eases to its rank.
     */
    class Arms {
        private val first = ArrayList<String?>(); private val cuts = ArrayList<Double?>(); private val shares = HashMap<String, Double>()
        private var counts: List<Int> = emptyList()

        fun seat(planes: List<List<Pair<String, Double>>>, eased: Double) {
            counts = planes.map { it.size }
            while (first.size < planes.size) first += null
            while (cuts.size < planes.size) cuts += null
            val present = planes.flatMap { plane -> plane.map { it.first } }.toSet()
            shares.keys.retainAll(present)
            val tau = 2 * PI
            fun wrap(a: Double) = ((a % tau) + tau) % tau
            for ((plane, occupants) in planes.withIndex()) {
                if (occupants.isEmpty()) { first[plane] = null; continue }
                val cut = occupants.firstOrNull { it.first == first[plane] }?.second ?: cuts[plane] ?: CharacterCatalog.shared.planes[plane].phase
                val ordered = occupants.sortedBy { wrap(it.second - cut) }
                first[plane] = ordered[0].first; cuts[plane] = ordered[0].second
                for ((i, seat) in ordered.withIndex()) {
                    val target = (i + 0.5) / ordered.size
                    val had = shares[seat.first]
                    shares[seat.first] = if (had != null) had + (target - had) * eased else target
                }
            }
        }

        /** How far along its arm `key` sits; the middle for one never seated. */
        fun along(key: String): Double = shares[key] ?: 0.5
        fun seats(plane: Int): Int = if (plane < counts.size) counts[plane] else 0
    }
}
