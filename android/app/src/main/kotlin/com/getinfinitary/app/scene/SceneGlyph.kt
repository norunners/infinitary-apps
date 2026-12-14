package com.getinfinitary.app.scene

/** A place on the orbits: a plane, fractional while gliding between two, an angle and a radius on screen. */
data class SceneOrbit(
    var plane: Double,
    var angle: Double,
    var radius: Double,
    /** How far the target's plane turned this frame, radians. */
    var turn: Double = 0.0,
    /**
     * The large fleet's galaxy: how far this place has come into it, its share of the way along its arm, the galaxy's
     * turn, radians, and screen points per scene px.
     */
    var galaxy: Double = 0.0, var along: Double = 0.5, var spiral: Double = 0.0, var reach: Double = 0.0,
)

/**
 * One crewmate as the scene draws it this frame. The roster fills one per crewmate; the fidgets' crew moves (warp,
 * supernova, meteors) change the drawn frame's copy only.
 */
class SceneGlyph(
    var task: SceneTask,
    var point: Pt,
    var center: Pt,
) {
    val taskId get() = task.id

    /** Its place on the orbits; a program part drawn on its ring has none. */
    var orbit: SceneOrbit? = null

    /** The group it sits in: `home` is the first mate's own ring. */
    var group = "home"
    var depth = 0.5; var spin = 0.0; var alpha = 1.0; var unfold = 1.0; var work = 0.0; var flicker = 0.0; var nudge = 0.0
    var unknown = false; var programPart = false

    /** A background wait's eased blend (banked, inside the dashed wait ring) and the share of it that is local work (ember wires). */
    var wait = 0.0; var job = 0.0
    var batch = false; var batchRunning = false

    /** Waiting on the captain: its eased blend and when the wait began, the breath's phase. */
    var captain = 0.0; var captainSince = 0.0

    /** A warp's change of size and its light trail (CharacterWarp.ride), on the drawn frame only. */
    var scale = 1.0; var streak: List<Pt> = emptyList()

    /**
     * A supernova's flash and kick (CharacterSupernova.kick) or a passing meteor (CharacterMeteors.light) lighting it
     * toward white, on the drawn frame only.
     */
    var flash = 0.0

    /** A fixed star's eased blend, 0 when it is not pinned, and its glint's twinkle, 0 on a settled frame. */
    var star = 0.0; var twinkle = 0.0

    /**
     * Its glyph before the depth cue, as the desktop draws it: home's crowded planes, a smaller one in another computer's
     * cluster, and smaller again once that cluster is crowded (orbit.ts, computers.ts).
     */
    var px = CharacterCatalog.shared.ring["glyphPx"]!!
    val size get() = px * (0.84 + 0.32 * depth) * scale

    /** A field-for-field copy, as Swift's value copy of a glyph. */
    fun copy(): SceneGlyph = SceneGlyph(task, point, center).also {
        it.orbit = orbit?.copy(); it.group = group
        it.depth = depth; it.spin = spin; it.alpha = alpha; it.unfold = unfold; it.work = work; it.flicker = flicker; it.nudge = nudge
        it.unknown = unknown; it.programPart = programPart; it.wait = wait; it.job = job; it.batch = batch; it.batchRunning = batchRunning
        it.captain = captain; it.captainSince = captainSince; it.scale = scale; it.streak = streak; it.flash = flash
        it.star = star; it.twinkle = twinkle; it.px = px
    }

    companion object {
        /** The glyph's size before the depth cue for a crewmate of computer `computerId`, which holds `crewCount` tasks. */
        fun px(computerId: String, crewCount: Int, programPart: Boolean): Double {
            val ring = CharacterCatalog.shared.ring
            if (computerId != "home") return if (crewCount > ring["crowdedCrew"]!!) ring["crowdedGlyphPx"]!! else ring["remoteGlyphPx"]!!
            return if (programPart) CharacterCatalog.shared.program["crewGapPx"]!! else ring["glyphPx"]!!
        }
    }
}

/** The desktop's growing ring (orbitalPlanes.ts planeRadius), shared by the roster and the fixed stars. */
object SceneRings {
    /**
     * The innermost open orbit grows a notch with every crewmate up to its cap, and every orbit outside it holds at its
     * cap. Desktop scene pixels.
     */
    fun desktopRadius(plane: Int, counts: List<Int>): Double {
        val catalog = CharacterCatalog.shared
        val p = catalog.planes[plane]; val start = catalog.ring["startRadiusPx"]!!
        if (plane < maxOf(0, counts.indexOfLast { it > 0 })) return p.radius
        val n = if (plane < counts.size) counts[plane] else 0
        if (n <= 1) return start
        return minOf(p.radius, start + (p.radius - start) * (n - 1) / (p.capacity - 1))
    }
}
