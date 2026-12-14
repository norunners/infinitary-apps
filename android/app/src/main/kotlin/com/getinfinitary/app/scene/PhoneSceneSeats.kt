package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

/**
 * Each crewmate's remembered orbit and seat on one computer, and each program ring's seat on the first orbit, chosen as
 * the desktop chooses them (orbit.ts: spawn, fillPlaneVacancies, respacePlanes, openPlaneSlot). A seat is an angle at the
 * scene's start; the plane's own turn is added when it is drawn.
 *
 * The iPhone's book is a value; this one is mutable, so whoever keeps one and changes another takes a [copy] first.
 */
class SeatBook private constructor(
    private val crewSeats: HashMap<String, Seat>,
    private val markSlots: HashMap<String, Double>,
    private var hidden: Set<String>,
    private var next: Int,
) {
    data class Seat(val plane: Int, val slot: Double, val order: Int)

    private sealed interface Occupant {
        data class Crew(val id: String) : Occupant
        data class Mark(val id: String) : Occupant
    }

    val crew: Map<String, Seat> get() = crewSeats
    val marks: Map<String, Double> get() = markSlots
    private val planes get() = CharacterCatalog.shared.planes

    constructor() : this(HashMap(), HashMap(), emptySet(), 0)

    /** A new scene, as the desktop's boot roster: everyone seated in creation order, then evenly spaced. */
    constructor(crew: List<String>, marks: List<String>) : this() {
        for (id in crew) { crewSeats[id] = Seat(arrivalPlane(), 0.0, next); next += 1 }
        for (id in marks) markSlots[id] = 0.0
        space()
    }

    fun copy(): SeatBook = SeatBook(HashMap(crewSeats), HashMap(markSlots), hidden, next)

    val isEmpty get() = crewSeats.isEmpty() && markSlots.isEmpty()

    /** Crew on each orbit: what sizes the growing ring. */
    val counts: List<Int> get() = planes.indices.map { plane -> crewSeats.values.count { it.plane == plane } }

    /** One read of the board: departures leave first, then each arrival takes its seat in creation order, then new program rings. */
    fun update(crew: List<String>, marks: List<String>) {
        val present = crew.toSet(); val rooted = marks.toSet()
        for ((id, _) in roster()) if (id !in present) {
            crewSeats.remove(id)
            fillVacancies(); respace()
        }
        val ended = markSlots.keys.filter { it !in rooted }
        if (ended.isNotEmpty()) {
            for (id in ended) markSlots.remove(id)
            respace()
        }
        for (id in crew) if (crewSeats[id] == null) {
            val empty = isEmpty; val plane = arrivalPlane()
            crewSeats[id] = Seat(plane, openSlot(plane), next); next += 1
            respace()
            // An empty stage spaces its first arrival from the orbit's own phase.
            if (empty) space()
        }
        val started = marks.filter { markSlots[it] == null }.sorted()
        if (started.isNotEmpty()) {
            val empty = isEmpty
            for (id in started) markSlots[id] = openSlot(0)
            respace()
            if (empty) space()
        }
    }

    /** Drawing seats remember visible order independently of the logical book's allocation and growth. */
    fun synchronize(logical: SeatBook) {
        var changed = false
        for (id in crewSeats.keys.toList()) if (logical.crewSeats[id] == null) { crewSeats.remove(id); hidden = hidden - id; changed = true }
        for ((id, seat) in logical.roster()) {
            if (crewSeats[id]?.plane != seat.plane) {
                crewSeats[id] = Seat(seat.plane, openSlot(seat.plane), seat.order)
                changed = true
            }
        }
        for (id in markSlots.keys.toList()) if (logical.markSlots[id] == null) { markSlots.remove(id); changed = true }
        for (id in logical.markSlots.keys.sorted()) if (markSlots[id] == null) { markSlots[id] = openSlot(0); changed = true }
        if (changed) respace()
    }

    /** Only occupants actually drawn here take angular space. Returning crew enter the widest visible gap. */
    fun show(excluding: Set<String>) {
        if (hidden == excluding) return
        for ((id, seat) in roster()) if (id in hidden && id !in excluding) {
            val slot = openSlot(seat.plane)
            crewSeats[id] = crewSeats[id]!!.copy(slot = slot)
            hidden = hidden - id
        }
        hidden = excluding
        respace()
    }

    private fun roster(): List<Pair<String, Seat>> = crewSeats.map { it.key to it.value }.sortedBy { it.second.order }

    /** Fill each orbit's seats before opening the next; past both, the orbit with fewer crew, the first on a tie. */
    private fun arrivalPlane(): Int {
        val counts = counts
        return counts.indices.firstOrNull { counts[it] < planes[it].capacity } ?: counts.indices.minByOrNull { counts[it] } ?: 0
    }

    /** Every occupant of a plane: its crew in arrival order, and on the first orbit the program rings too. */
    private fun occupants(plane: Int): List<Pair<Occupant, Double>> {
        val crew = roster().filter { it.second.plane == plane && it.first !in hidden }.map { Occupant.Crew(it.first) to it.second.slot }
        return if (plane == 0) crew + markSlots.keys.sorted().map { Occupant.Mark(it) to markSlots[it]!! } else crew
    }

    private fun set(who: Occupant, slot: Double) {
        when (who) {
            is Occupant.Crew -> crewSeats[who.id]?.let { crewSeats[who.id] = it.copy(slot = slot) }
            is Occupant.Mark -> markSlots[who.id] = slot
        }
    }

    /** A crewmate leaving an earlier orbit is replaced by the oldest on a later one. */
    private fun fillVacancies() {
        for (plane in 0 until planes.size - 1) {
            var count = crewSeats.values.count { it.plane == plane }
            while (count < planes[plane].capacity) {
                val roster = roster()
                val mover = (plane + 1 until planes.size).firstNotNullOfOrNull { source -> roster.firstOrNull { it.second.plane == source } } ?: break
                val slot = openSlot(plane)
                crewSeats[mover.first] = crewSeats[mover.first]!!.copy(plane = plane, slot = slot)
                count += 1
            }
        }
    }

    /** Every orbit keeps its occupants evenly spaced, in their order around it, turned as little as possible. */
    private fun respace() {
        for (plane in planes.indices) {
            val members = occupants(plane).withIndex()
                .sortedWith { x, y ->
                    val a = wrapped(x.value.second); val b = wrapped(y.value.second)
                    if (a == b) x.index.compareTo(y.index) else a.compareTo(b)
                }
                .map { it.value }
            if (members.isEmpty()) continue
            val m = members.size.toDouble()
            var sine = 0.0; var cosine = 0.0
            for ((i, member) in members.withIndex()) {
                val d = member.second - i / m * TAU
                sine += sin(d); cosine += cos(d)
            }
            val base = atan2(sine, cosine)
            for ((i, member) in members.withIndex()) {
                val target = base + i / m * TAU
                set(member.first, target + swiftRound((member.second - target) / TAU) * TAU)
            }
        }
    }

    /** Where a newcomer enters: the middle of the widest gap, program rings counted. */
    private fun openSlot(plane: Int): Double {
        val slots = occupants(plane).map { wrapped(it.second) }.sorted()
        var best = planes[plane].phase; var widest = 0.0
        for (i in slots.indices) {
            val a = slots[i]; val b = slots[(i + 1) % slots.size] + if (i == slots.size - 1) TAU else 0.0
            if (b - a > widest) { widest = b - a; best = (a + b) / 2 }
        }
        return best
    }

    /** Each orbit evenly from its phase, the program rings spread among the crew, never bunched. */
    private fun space() {
        for (plane in planes.indices) {
            val crew = roster().filter { it.second.plane == plane }.map { Occupant.Crew(it.first) }
            val rings = if (plane == 0) markSlots.keys.sorted().map { Occupant.Mark(it) } else emptyList()
            val total = crew.size + rings.size
            var c = 0; var m = 0
            for (i in 0 until total) {
                val due = m < rings.size && i >= ((m + 0.5) * total / rings.size).toInt()
                val who: Occupant
                if ((due || c >= crew.size) && m < rings.size) { who = rings[m]; m += 1 } else { who = crew[c]; c += 1 }
                set(who, i.toDouble() / total * TAU + planes[plane].phase)
            }
        }
    }

    companion object {
        private const val TAU = 2 * PI

        private fun wrapped(angle: Double): Double = ((angle % TAU) + TAU) % TAU

        /** Swift's `rounded()`: halves away from zero, where Kotlin's `round` takes halves to even. */
        internal fun swiftRound(x: Double): Double = if (x >= 0) kotlin.math.floor(x + 0.5) else -kotlin.math.floor(-x + 0.5)
    }
}
