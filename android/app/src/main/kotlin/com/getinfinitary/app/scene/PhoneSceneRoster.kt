package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneComputerPresence
import com.getinfinitary.kit.PhoneMessages
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** A presentation of existing board facts. No title, prose or age decides whether someone is working. */
class PhoneSceneRoster(
    board: SceneBoard?,
    presence: List<PhoneComputerPresence>,
    homeName: String,
    val inReach: Boolean,
    val generation: Int,
    retainedPrograms: Map<String, Set<String>> = emptyMap(),
    seats: Map<String, SeatBook>? = null,
    grouping: String = "computer",
    focus: String? = null,
) {
    /**
     * Keeps prepared geometry outside the render loop and remembers only programs actually seen running. Read it from one
     * thread: the main thread builds a roster when the board, presence or grouping changes and hands it to the renderer.
     */
    class Cache {
        private data class Key(
            val revision: Int, val generation: Int, val presence: List<PhoneComputerPresence>, val homeName: String,
            val inReach: Boolean, val grouping: String, val focus: String?,
        )
        private var key: Key? = null
        private var value: PhoneSceneRoster? = null
        private var retained: Map<String, Set<String>> = emptyMap()

        fun read(
            board: SceneBoard?, presence: List<PhoneComputerPresence>, homeName: String, inReach: Boolean, generation: Int, revision: Int,
            grouping: String = "computer", focus: String? = null,
        ): PhoneSceneRoster {
            val next = Key(revision, generation, presence, homeName, inReach, grouping, focus)
            val had = value
            if (key == next && had != null) return had
            // Programs are remembered by the group their parts ran in, so a new grouping remembers afresh.
            if (key?.generation != generation || key?.grouping != grouping) retained = emptyMap()
            val tasks = board?.tasks.orEmpty()
            val roots = tasks.filter { it.program == true && (it.status == "active" || it.status == "open") }.map { it.id }.toSet()
            retained = retained.filterKeys { it in roots }
            val crew = tasks.filter { it.kind == "work" && it.status == "active" && it.program != true }
            val grouped = PhoneCrewGroups.read(board, crew, presence, grouping, focus)
            // A program with live parts draws where they run now, and only there, as the desktop's routePrograms: a focus
            // or a finished project can move them between a project's group and the first mate's ring. One with none
            // keeps where its parts last ran.
            val live = HashMap<String, MutableSet<String>>()
            for (task in crew) if (task.reviewOf == null) {
                val parent = task.parentId
                if (parent != null && parent in roots) live.getOrPut(parent) { HashSet() } += grouped?.second?.get(task.id) ?: computerID(task)
            }
            retained = retained + live
            // A project group the plan does not have now (its project is the middle, or its crew finished) draws nothing,
            // as the desktop lists only the plan's groups: a program remembered there is not drawn in a group of its own,
            // and is kept in memory for when the group comes back, as the desktop keeps where it last drew.
            var drawn = retained
            grouped?.first?.let { plan ->
                val groups = plan.groups.map { it.id }.toSet()
                drawn = retained.mapValues { (_, at) -> at.filter { !it.startsWith(PhoneCrewGroups.PREFIX) || it in groups }.toSet() }
            }
            // Seats are remembered from the last read of a real board, as the desktop remembers them; a new scene seats everyone afresh.
            val books = if (key?.generation == generation && key?.grouping == grouping && (had?.sequence ?: -1) >= 0) had?.books else null
            val roster = PhoneSceneRoster(board, presence, homeName, inReach, generation, drawn, books, grouping, focus)
            if (had != null && key?.generation == generation) {
                // Keep the panned extent while work departs; a removal must not clip its flight or move the viewport.
                val left = max(roster.homeX, had.homeX); val right = max(roster.width - roster.homeX, had.width - had.homeX)
                for (computer in roster.computers) computer.x += left - roster.homeX
                roster.homeX = left; roster.width = left + right; roster.height = max(roster.height, had.height)
            }
            key = next; value = roster
            return roster
        }
    }

    class Computer(
        val id: String,
        val name: String,
        val reachable: Boolean,
        val tasks: List<SceneTask>,
        val programs: List<Program>,
        val ordinary: List<SceneTask>,
        val programParts: Set<String>,
        /**
         * Its crew the Tasks list shows under Pinned, in that list's order, a program's parts on their rings left out:
         * each hangs as a fixed star, giving up its seat but keeping its orbit.
         */
        val pinned: List<String>,
        /** The constellation its stars hang in, in desktop scene pixels from its center, and how far it reaches on screen. */
        val sky: PhoneFixedStars.Places,
        val skyReach: Double,
        /** Where each crewmate and program ring sits on this computer's orbits; never changed after the roster is built. */
        val book: SeatBook,
        /** The share of home's size this computer's group draws at, as on the desktop. */
        val share: Double,
        val radius: Double,
        var x: Double = 0.0,
    ) {
        /** Its group's reach from its center: its orbits, and its stars when it has any, which hang past them. */
        val extent get() = max(radius, skyReach)
        val width get() = extent * 2 + 80
    }

    /** One tilted ring a program's running parts circle on, as the desktop's moonRings. */
    data class MoonRing(val radius: Double, val tilt: Double, val node: Double, val count: Int)

    data class Placed(val id: String, val x: Double, val y: Double, val z: Double)

    class Program(val task: SceneTask, val parts: List<SceneTask>, all: List<SceneTask>) {
        /** How much of the whole program has finished, 0 to 1: the gem's wires, as the desktop's programShare. */
        val share: Double
        val rings: List<MoonRing>
        val id get() = task.id

        init {
            val whole = all.filter { it.parentId == task.id && it.kind == "work" && it.reviewOf == null && it.status in listOf("active", "open", "done") }
            share = if (task.status == "done") 1.0 else if (whole.isEmpty()) 0.0 else whole.count { it.status == "done" }.toDouble() / whole.size
            rings = moonRings(parts.size)
        }

        /** Where each running part circles `seconds` in, in the order filed, the first ring turning one way and the second the other. */
        fun places(seconds: Double): List<Placed> {
            val turn = seconds * CharacterCatalog.shared.program["speedDegS"]!! * PI / 180
            val placed = ArrayList<Placed>(); var index = 0
            for ((j, ring) in rings.withIndex()) {
                for (i in 0 until ring.count) {
                    if (index >= parts.size) break
                    val theta = 2 * PI * i / ring.count + if (j == 0) turn else 0.5 - turn
                    val at = point(ring, theta)
                    placed += Placed(parts[index].id, at[0], at[1], at[2]); index += 1
                }
            }
            return placed
        }

        companion object {
            fun moonRings(count: Int): List<MoonRing> {
                if (count <= 0) return emptyList()
                val t = CharacterCatalog.shared.program
                val counts = if (count.toDouble() > t["secondRingPastParts"]!!) listOf((count + 1) / 2, count / 2) else listOf(count)
                val rings = ArrayList<MoonRing>(); var reach = 0.0
                for ((j, n) in counts.withIndex()) {
                    val radius = maxOf(t["ringPx"]!!, n * t["partArcPx"]!! / (2 * PI), if (j > 0) reach + t["ringStepPx"]!! else 0.0)
                    reach = radius
                    rings += MoonRing(
                        radius, max(0.0, t["tiltDeg"]!! - j * t["secondTiltDropDeg"]!!) * PI / 180,
                        if (j == 0) t["firstNodeRad"]!! else t["secondNodeRad"]!!, n,
                    )
                }
                return rings
            }

            /** A point on `ring` at angle `theta`, from the mark: x and y on the screen, z toward the viewer. */
            fun point(ring: MoonRing, theta: Double): DoubleArray {
                val across = ring.radius * cos(theta); val along = ring.radius * sin(theta); val flat = along * cos(ring.tilt)
                return doubleArrayOf(across * cos(ring.node) - flat * sin(ring.node), across * sin(ring.node) + flat * cos(ring.node), along * sin(ring.tilt))
            }
        }
    }

    val sequence: Int = board?.seq ?: -1
    val allTasks: List<SceneTask> = board?.tasks.orEmpty()
    val links: List<SceneBoard.Link> = board?.links.orEmpty()
    val tasks: List<SceneTask> = allTasks.filter { it.kind == "work" && it.status == "active" && it.program != true }
        .sortedWith(compareBy<SceneTask>({ it.createdAt }, { it.key }))
    val order: Map<String, Int> = tasks.withIndex().associate { it.value.id to it.index }

    /**
     * Each crewmate's group while the crew animation is grouped by project (`PhoneCrewGroups`), by task id; empty while it
     * is grouped by computer.
     */
    val groups: Map<String, String>
    val byProject get() = groups.isNotEmpty()
    val computers: List<Computer>
    var width: Double
    var height: Double
    var homeX: Double

    /** Each computer's seats, which the next roster of this scene starts from. */
    val books: Map<String, SeatBook> get() = computers.associate { it.id to it.book }

    init {
        val all = allTasks
        val programs = all.filter { it.program == true && (it.status == "active" || it.status == "open") }
        val plan = PhoneCrewGroups.read(board, tasks, presence, grouping, focus)
        val planGroups = plan?.second.orEmpty()
        groups = planGroups
        val groupOf = { task: SceneTask -> planGroups[task.id] ?: computerID(task) }
        val grouped = LinkedHashMap<String, MutableList<SceneTask>>()
        for (task in tasks) grouped.getOrPut(groupOf(task)) { ArrayList() } += task
        // The fixed stars, as the desktop's pinnedCrewOf reads them: the Tasks list's own Pinned rows, in its order.
        val pinnedOrder = board?.pinnedOrder.orEmpty()
        val held = grouped.keys + retainedPrograms.values.flatten()
        // Grouped by project, as the desktop's: home, each project group in the board's order, then each away computer.
        val projectGroups = plan?.first?.groups.orEmpty().map { it.id }.filter { it in held }
        val ids = listOf("home") + projectGroups + held.filter { it != "home" && it !in projectGroups }.sorted()
        val groupNames = HashMap<String, String>(); for (g in plan?.first?.groups.orEmpty()) groupNames.putIfAbsent(g.id, g.name)
        // Grouped by project, the first mate's ring holds crew from every computer, so it takes the name of the middle
        // project sitting there, or none, as the desktop's.
        val middle = plan?.first?.middle?.let { id -> if (grouped["home"].orEmpty().any { it.projectId == id }) id else null }
        val homeLabel = if (plan == null) homeName else middle?.let { id -> board?.projects?.firstOrNull { it.id == id }?.name } ?: ""
        computers = ids.map { id ->
            val members = grouped[id].orEmpty(); val observed = presence.firstOrNull { it.id == id }
            val roots = programs.filter { program ->
                members.any { it.parentId == program.id && it.reviewOf == null } || retainedPrograms[program.id]?.contains(id) == true
            }.map { root -> Program(root, members.filter { it.parentId == root.id && it.reviewOf == null }, all) }
            val ordinary = members.filter { task -> task.reviewOf != null || roots.none { it.id == task.parentId } }
            // Every crewmate holds a seat, a program's parts included, and each program ring one on the first orbit.
            val book = if (seats != null) (seats[id]?.copy() ?: SeatBook()).also { it.update(members.map { m -> m.id }, roots.map { r -> r.id }) }
            else SeatBook(members.map { it.id }, roots.map { it.id })
            val share = if (id == "home") 1.0 else CharacterCatalog.shared.ring["remoteShare"]!!
            // A program keeps room for its rings; no unstarted, finished or remote placeholder dot is added.
            val programReach = roots.flatMap { it.rings }.maxOfOrNull { it.radius } ?: 0.0
            // Past 48 crew the galaxy's outer rim is the formation's edge (PhoneLargeFleet).
            val reach = if (PhoneLargeFleet.large(members.size)) PhoneLargeFleet.tuning.outerRadiusPx * ringScale else planeRadius(0, book.counts)
            val radius = if (book.isEmpty) 140.0 else reach * share + programReach
            val parts = roots.flatMap { r -> r.parts.map { it.id } }.toSet(); val memberIds = members.map { it.id }.toSet()
            val pinned = pinnedOrder.filter { it in memberIds && it !in parts }
            val sky = PhoneFixedStars.places(pinned.size, PhoneFixedStars.orbits(book.counts))
            val skyReach = sky.points.maxOfOrNull { max(abs(it.x), abs(it.y)) * ringScale * share } ?: 0.0
            Computer(
                id = id,
                name = if (id == "home") homeLabel else groupNames[id] ?: observed?.name
                    ?: all.firstOrNull { computerID(it) == id }?.place?.name ?: PhoneMessages.`phoneSceneComputerFallback`(),
                reachable = inReach && (id == "home" || groupNames[id] != null || observed?.inReach == true),
                tasks = members, programs = roots, ordinary = ordinary, programParts = parts,
                pinned = pinned, sky = sky, skyReach = skyReach, book = book, share = share, radius = radius,
            )
        }
        var left = -computers[0].width / 2; var right = computers[0].width / 2
        for (i in computers.indices) {
            if (i == 0) continue
            val half = computers[i].width / 2
            if (i % 2 == 1) { computers[i].x = right + half; right += half * 2 }
            else { computers[i].x = left - half; left -= half * 2 }
        }
        width = right - left; homeX = -left
        for (computer in computers) computer.x -= left
        height = max(320.0, (computers.maxOfOrNull { it.extent } ?: 140.0) * 2 + 64)
    }

    /** The task crew browsing selected, by its touch identity: a crewmate's task id, or a program mark's computer and task. */
    fun task(selected: String): SceneTask? {
        allTasks.firstOrNull { it.id == selected }?.let { return it }
        for (computer in computers) {
            computer.programs.firstOrNull { computer.id + ":" + it.task.id == selected }?.let { return it.task }
        }
        return null
    }

    /** The group a crewmate sits in: its project's while grouped by project, else its computer's. */
    fun groupID(task: SceneTask): String = groups[task.id] ?: computerID(task)

    companion object {
        /** The computer a crewmate runs on, whatever group it sits in. */
        fun computerID(task: SceneTask): String {
            task.executionDeviceId?.let { return it }
            // An older home's named remote place is not this computer and its reach is unknown.
            task.place?.let { return "legacy:" + (it.name ?: it.where) }
            return "home"
        }

        /** The phone's orbits: the desktop's growing ring drawn at `ringScale`. */
        fun planeRadius(plane: Int, counts: List<Int>): Double = desktopRadius(plane, counts) * ringScale

        /**
         * The narrowest portrait phone the scene is sized for, in points: the iPhone's own narrowest, 375, so both phones
         * draw the ring at the same share. A narrower Android phone sees eight crewmates' orbit reach its edges.
         */
        const val NARROWEST_PORTRAIT_WIDTH = 375.0

        /** The theme's `space3`, the scene's margin, in points. */
        private const val MARGIN = 12.0

        /**
         * The captain's ask: "by default 8 crewmates should all be visible on a portrait screen". The phone draws the
         * desktop's ring at the share that keeps eight crewmates' first orbit, at its widest on screen, a glyph and a
         * margin inside the narrowest portrait phone; the ring still grows and splits as on the desktop.
         */
        val ringScale: Double by lazy {
            val catalog = CharacterCatalog.shared; val plane = catalog.planes[0]; val incline = plane.inclination * PI / 180
            // How far across the screen the tilted first orbit reaches, as a share of its radius.
            val across = sqrt(cos(plane.node).pow(2) + (cos(incline) * sin(plane.node)).pow(2))
            val glyph = catalog.ring["glyphPx"]!! * (0.84 + 0.32) / 2
            (NARROWEST_PORTRAIT_WIDTH / 2 - MARGIN - glyph) / (desktopRadius(0, listOf(8)) * across)
        }

        /**
         * The desktop's growing ring (orbitalPlanes.ts planeRadius): the innermost open orbit grows a notch with every
         * crewmate up to its cap, and every orbit outside it holds at its cap.
         */
        fun desktopRadius(plane: Int, counts: List<Int>): Double = SceneRings.desktopRadius(plane, counts)

        data class Projected(val point: Pt, val depth: Double)

        /** `flatten` opens the orbit toward face-on, as the tunnel warp does (CharacterWarp). */
        fun projected(orbit: SceneOrbit, flatten: Double = 0.0, radialScale: Double = 1.0): Projected {
            val planes = CharacterCatalog.shared.planes
            val lower = max(0, min(planes.size - 1, floor(orbit.plane).toInt())); val upper = min(planes.size - 1, lower + 1)
            val between = max(0.0, min(1.0, orbit.plane - lower))
            fun on(p: CharacterCatalog.Plane): DoubleArray {
                val incline = p.inclination * PI / 180 * (1 - flatten)
                val r = orbit.radius * radialScale; val u = r * cos(orbit.angle); val v = r * sin(orbit.angle) * cos(incline)
                return doubleArrayOf(u * cos(p.node) - v * sin(p.node), u * sin(p.node) + v * cos(p.node), (sin(orbit.angle) * sin(incline) + 1) / 2)
            }
            val a = on(planes[lower]); val b = if (between == 0.0) a else on(planes[upper])
            val point = Pt(a[0] + (b[0] - a[0]) * between, a[1] + (b[1] - a[1]) * between); val depth = a[2] + (b[2] - a[2]) * between
            if (orbit.galaxy <= 0) return Projected(point, depth)
            val g = PhoneLargeFleet.scene(orbit.plane, orbit.along, orbit.spiral, flatten); val k = orbit.galaxy
            val reach = orbit.reach * radialScale; val galaxyDepth = 0.5 + (g.depth - 0.5) * radialScale
            return Projected(Pt(point.x + (g.x * reach - point.x) * k, point.y + (g.y * reach - point.y) * k), depth + (galaxyDepth - depth) * k)
        }

        fun working(task: SceneTask): Boolean {
            task.workPosture?.let { return it.state == "active" }
            return task.activity == "running" || task.activity == "starting"
        }

        /** Its working is a background wait, as on the desktop: the checks watch, or local work it left running. */
        fun wait(task: SceneTask): String? {
            val posture = task.workPosture ?: return null
            if (posture.state != "active" || (posture.reason != "checks" && posture.reason != "job")) return null
            if (posture.reason == "checks" && posture.batch != null) return if (posture.batch == "in-batch") "batch-running" else "batch"
            return posture.reason
        }

        /** Only an unreachable computer freezes its crew, as on the desktop; an unobserved posture still orbits as idle. */
        @Suppress("UNUSED_PARAMETER")
        fun unknown(task: SceneTask, computer: Computer): Boolean = !computer.reachable

        fun words(task: SceneTask, computer: Computer): String {
            if (unknown(task, computer) || task.workPosture?.state == "unknown") return PhoneMessages.`phoneSceneActivityUnknown`()
            // The maintainers outrank the checks, as the Mac's `workPostureLabel` reads them.
            if (task.workPosture?.maintainers == true) return PhoneMessages.`taskPostureMaintainers`()
            if (task.workPosture?.reason == "checks") {
                return if (task.workPosture.batch != null) PhoneMessages.`phoneSceneWaitingBatchCheck`() else PhoneMessages.`phoneSceneWaitingChecks`()
            }
            return if (working(task)) PhoneMessages.`phoneSceneWorking`() else task.state
        }
    }
}
