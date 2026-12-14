package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin

/**
 * The desktop's eligible wait and review circles, at the phone's scale. Published task facts alone choose
 * relationships; branches and bounds resolve actual placement.
 */
object PhoneSceneCompanions {
    data class Cue(val blocker: String, val index: Int, val count: Int, val circles: Boolean)

    /** `group` is where each crewmate sits (`PhoneSceneRoster.groupID`): a circle joins crew of one group only. */
    fun cues(tasks: List<SceneTask>, parts: Set<String>, group: (SceneTask) -> String = PhoneSceneRoster::computerID): Map<String, Cue> {
        val byKey = HashMap<String, SceneTask>(); for (task in tasks) byKey[task.key] = task
        val byId = HashMap<String, SceneTask>(); for (task in tasks) byId[task.id] = task
        val cues = HashMap<String, Cue>(); val waits = LinkedHashMap<String, MutableList<SceneTask>>()
        val limit = CharacterCatalog.shared.dependency["maxCompanions"]!!.toInt()
        for (task in tasks) {
            if (task.blockedBy.isEmpty()) continue
            val blockers = task.blockedBy.mapNotNull { byKey[it] }.filter { group(it) == group(task) }
            val blocker = blockers.firstOrNull() ?: continue
            // The builder's merge hold is not a second circle back to its reviewer.
            if (blockers.size == 1 && blocker.reviewOf == task.id) continue
            val eligible = task.workPosture?.state == "idle" && task.workPosture.reason == "dependency" &&
                task.blockedBy.size == 1 && blocker.blockedBy.isEmpty() &&
                tasks.none { it.blockedBy.contains(task.key) }
            if (eligible) waits.getOrPut(blocker.id) { ArrayList() } += task
            else cues[task.id] = Cue(blocker.id, 0, 1, false)
        }
        for ((blocker, waiting) in waits) {
            for ((index, task) in waiting.sortedBy { it.key }.withIndex()) {
                cues[task.id] = Cue(blocker, index, waiting.size, waiting.size <= limit)
            }
        }
        val reviews = LinkedHashMap<String, MutableList<String>>()
        for (task in tasks) {
            val builder = task.reviewOf ?: continue
            if (builder == task.id) continue
            val other = byId[builder] ?: continue
            if (group(other) != group(task) || cues[task.id] != null) continue
            reviews.getOrPut(builder) { ArrayList() } += task.id
        }
        for ((builder, reviewers) in reviews) {
            val seated = cues.entries.filter { it.value.circles && it.value.blocker == builder }.sortedBy { it.value.index }.map { it.key }
            val count = seated.size + reviewers.size
            val circles = cues[builder]?.circles != true && count <= limit
            if (circles) for ((index, id) in seated.withIndex()) cues[id] = Cue(builder, index, count, true)
            for ((index, reviewer) in reviewers.sorted().withIndex()) {
                cues[reviewer] = Cue(builder, seated.size + index, if (circles) count else 1, circles)
            }
        }
        for (id in cues.keys.toList()) {
            if (id in parts || cues[id]!!.blocker in parts) cues[id] = cues[id]!!.copy(circles = false)
        }
        return cues
    }

    private class Axes(val radial: DoubleArray, val normal: DoubleArray)

    /** The circle spans the blocker's radial spoke and its plane's normal. */
    private fun axes(orbit: SceneOrbit): Axes {
        val p = CharacterCatalog.shared.planes[SeatBook.swiftRound(orbit.plane).toInt()]
        val incline = p.inclination * PI / 180; val c = cos(p.node); val s = sin(p.node)
        return Axes(
            doubleArrayOf(
                c * cos(orbit.angle) - s * cos(incline) * sin(orbit.angle),
                s * cos(orbit.angle) + c * cos(incline) * sin(orbit.angle),
                sin(incline) * sin(orbit.angle),
            ),
            doubleArrayOf(s * sin(incline), -c * sin(incline), cos(incline)),
        )
    }

    /**
     * The full radius at the computer's share: no bound holds a circle in, so it may pass beyond the scene's edge or over
     * another computer's crew.
     */
    fun radius(share: Double): Double = CharacterCatalog.shared.dependency["radiusPx"]!! * PhoneSceneRoster.ringScale * share

    /** The circling crewmate's offset from its blocker on screen, and toward the viewer. */
    fun offset(cue: Cue, orbit: SceneOrbit, time: Double, settled: Boolean, radius: Double): Pair<Pt, Double> {
        val tuning = CharacterCatalog.shared.dependency; val a = axes(orbit); val radial = a.radial; val normal = a.normal
        val phase = tuning["phase"]!! + cue.index.toDouble() / max(1, cue.count) * 2 * PI +
            if (settled) 0.0 else time * tuning["degPerSec"]!! * PI / 180
        return Pt(radius * (radial[0] * cos(phase) + normal[0] * sin(phase)), radius * (radial[1] * cos(phase) + normal[1] * sin(phase))) to
            radius * (radial[2] * cos(phase) + normal[2] * sin(phase))
    }
}
