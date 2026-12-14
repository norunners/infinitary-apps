package com.getinfinitary.kit

import kotlin.math.min

/**
 * INF-2928 piece 1, the captain's direction A: the phone's Tasks list is the Mac's Tasks panel (src/panels/now/rows.ts),
 * read from one board in one pass. Pinned tasks list first, each with its parts under it (INF-3127, INF-3512). Only
 * groups with rows show, each in the Mac's order: priority, then oldest first, Backlog's tasks that could not start
 * first (INF-8181), and Done newest closed first, with a part under its parent in the same group. A search keeps the
 * groups, narrows them by title or key as the Mac's does, and adds the computer's older matches as Earlier. A pressed tag
 * chip narrows every group the same way (the Mac's `tagChipsOf` and `carriesTag`, docs/task-tags.md). The phone's
 * project focus (`PhoneProjectFocus`) narrows every group, Pinned and Earlier to its project, as the Mac's
 * `NowFilter.projectId` does. INF-2764: it is built only while the list shows, and sorts positions in the board rather
 * than copies of every task.
 */
class PhoneTaskList(
    raw: PhoneBoard?,
    cards: List<PhoneCard>,
    query: String = "",
    asked: String? = null,
    earlier: List<PhoneTask> = emptyList(),
    focus: String? = null,
) {
    /** Where a section comes from: one of the board's groups, or the search's older closed work. */
    sealed interface Section {
        data object pinned : Section
        data class group(val group: PhoneTaskGroup) : Section
        data object earlier : Section

        val id: String
            get() = when (this) {
                pinned -> "pinned"
                is group -> group.raw
                earlier -> "earlier"
            }
        val title: String
            get() = when (this) {
                pinned -> PhoneTaskRowWords.pinned
                is group -> group.title
                earlier -> PhoneTaskRowWords.earlier
            }
        /** The Mac's `OPEN_BY_DEFAULT`: Pinned, Waiting on you, Working, Queued and Earlier always show their rows, with no count. */
        val folds: Boolean get() = this == group(PhoneTaskGroup.backlog) || this == group(PhoneTaskGroup.landed)
    }

    /**
     * A task's row: how deep it sits under its parent, at most the Mac's `MAX_DEPTH`, and in Working whether its tree
     * rests at the group's end.
     */
    data class Row(val task: PhoneTask, val depth: Int, val rest: Rest? = null) {
        val id: String get() = task.id
    }

    /**
     * Where a started task rests at the end of Working (the Mac's `WorkingRest`, src/shared/nowPanel.ts): `others` while
     * only someone outside the captain and crew can move it, `you` while a card of it waits for the captain's own word.
     * Each lists under its own sub-line, in this order, and leaves the Working count.
     */
    enum class Rest(val raw: String) {
        others("others"), you("you");

        val title: String
            get() = when (this) {
                others -> PhoneMessages.taskGroupWaitingOnOthers()
                you -> PhoneMessages.taskGroupPutOffByYou()
            }
    }

    /**
     * The level a task's priority mark draws (the Mac's `taskPriorityMarkOf`): urgent, high or low, on open and active
     * work only; normal (2), any other number and closed work draw nothing. A row from an older Mac without a priority
     * draws none.
     */
    enum class Priority(val raw: String) {
        urgent("urgent"), high("high"), low("low");

        /** Its word: the mark's spoken label, and the last word of its row's. */
        val word: String
            get() = when (this) {
                urgent -> PhoneMessages.`uiTaskPriorityUrgent`()
                high -> PhoneMessages.`uiTaskPriorityHigh`()
                low -> PhoneMessages.`uiTaskPriorityLow`()
            }

        companion object {
            /** The Mac's `taskPriorityLevel`: 0, 1 and 3 read urgent, high and low; 2 and any other number read none. */
            fun of(number: Double?): Priority? = when (number) {
                0.0 -> urgent
                1.0 -> high
                3.0 -> low
                else -> null
            }
        }
    }

    /** A section that has rows, with the cards put aside that belong to no task, which list under Waiting on you. */
    class Part internal constructor(
        val section: Section,
        val rows: List<Row>,
        val aside: List<PhoneCard>,
        /** Where each row in Pinned would list otherwise (the Mac's `home`): its wait line follows it. */
        internal val homes: Map<String, PhoneTaskGroup> = emptyMap(),
        /** INF-3764: the Done rows a board read without its closed rows left out, counted until they are read. */
        internal val leftOut: Int = 0,
    ) {
        val id: String get() = section.id
        val count: Int get() = rows.size + aside.size + leftOut
        /** Crew filings here not opened yet, and starts that failed (`newFilingCount`, `failedStartCount`). */
        val new: Int get() = rows.count { it.task.filingNew == true }
        val failed: Int get() = rows.count { it.task.startNotice != null }

        /** The group a row lists under by its state: this section's own, or, in Pinned, where it would list otherwise. */
        fun home(of: PhoneTask): PhoneTaskGroup? = when (section) {
            is Section.group -> section.group
            Section.pinned -> homes[of.id]
            Section.earlier -> null
        }

        /** The rest whose sub-line goes above this row: set on each rest's first row only (the Mac's `restStartsOf`). */
        fun restStart(of: Row): Rest? {
            val rest = of.rest ?: return null
            val at = rows.indexOfFirst { it.id == of.id }.takeIf { it >= 0 } ?: return null
            return if (at == 0 || rows[at - 1].rest != rest) rest else null
        }

        /** The home's dated wait line, under a Queued row only, and under a pinned one that would list there, as on the Mac. */
        fun waitLine(of: PhoneTask): String? =
            if (home(of) == PhoneTaskGroup.queued && of.status == "open") of.queueWait?.line else null
    }

    /**
     * The words a row ends with (the Mac's `rowTrailing`): why its computer cannot take work now, and nothing while it
     * can. The row names neither its project nor its computer.
     */
    data class Trailing(val outOfReach: Boolean, val connecting: Boolean, val reach: String)

    /** A chip of the search's tag row (the Mac's `TagChip`): All tags (`id` null, no count), a tag, or No tag. */
    data class TagChip(val id: String?, val name: String, val count: Int?) {
        /** A stable name for the chip's control: the tag's id, `all` for All tags, `none` for No tag. */
        val handle: String get() = id ?: "all"
    }

    /** The board as the Mac's Tasks presents it, with each card put aside under Waiting on you (INF-1517). */
    val board: PhoneBoard? = raw?.presenting(cards)
    val parts: List<Part>
    /** The tag row: empty while no project's tags apply, as the Mac's row does not show then. */
    val tagChips: List<TagChip>
    /**
     * The pressed tag the list narrows by: the one asked for while the row offers it, otherwise none, so a tag the
     * project no longer has is let go.
     */
    val tag: String?
    private val projectNames: Map<String, String>

    init {
        val tasks = board?.tasks.orEmpty()
        val groups = board?.groups.orEmpty()
        val words = fold(query.trim())
        fun wordsMatch(title: String, key: String = ""): Boolean =
            words.isEmpty() || fold(title).contains(words) || fold(key).contains(words)
        // The Mac's `tagChipsOf`: All tags, each of the project's tags even at 0, then No tag, each counting the open
        // tasks the list would show under it after the typed words. A card put aside with no task carries no tag.
        var chips = emptyList<TagChip>()
        fun inFocus(task: PhoneTask): Boolean = focus == null || task.projectId == focus
        val project = tagProject(board, focus)
        if (project != null) {
            val open = tasks.filter { task ->
                (task.status == "open" || task.status == "active") && (groups[task.id] != null || task.pinnedAt != null) &&
                    inFocus(task) && wordsMatch(task.title, task.key)
            }
            val aside = board?.tasklessMinimized(cards).orEmpty().count { wordsMatch(it.title) }
            chips = listOf(TagChip(null, PhoneMessages.nowPanelAllTags(), null)) +
                project.tags.orEmpty().map { tag -> TagChip(tag.id, tag.name, open.count { carries(it, tag.id) }) } +
                listOf(TagChip(noTag, PhoneMessages.nowPanelNoTag(), open.count { carries(it, noTag) } + aside))
        }
        tagChips = chips
        val tag = asked?.takeIf { asked -> chips.any { it.id == asked } }
        this.tag = tag
        fun asideMatches(title: String): Boolean = wordsMatch(title) && (tag == null || tag == noTag)
        fun matches(task: PhoneTask): Boolean = inFocus(task) && wordsMatch(task.title, task.key) && carries(task, tag)
        // INF-3127: a pinned task lists in Pinned at the top, whatever its state or age, by priority, then in the order
        // it was pinned, newest last (INF-11097's question 2). INF-3512: its parts, and theirs, move there with it, under
        // it, by priority then age, each still unpinned; only parts some group would list come along, and each task lists
        // once (the Mac's `pinnedRowsOf`). A finished part stays in Done unless pinned itself, and its own parts move up
        // in its place.
        val pinned = mutableListOf<Row>()
        val held = mutableSetOf<String>()
        val pinPlaced = mutableSetOf<String>()
        val pins = tasks.indices.filter { tasks[it].pinnedAt != null }
            .sortedWith(compareBy<Int> { tasks[it].priority ?: 0.0 }.thenBy { tasks[it].pinnedAt ?: 0.0 }.thenBy { it })
        if (pins.isNotEmpty()) {
            val indexOf = HashMap<String, Int>()
            val partsOf = HashMap<String, MutableList<Int>>()
            for ((index, task) in tasks.withIndex()) {
                indexOf.putIfAbsent(task.id, index)
                task.parentId?.let { partsOf.getOrPut(it) { mutableListOf() }.add(index) }
            }
            for (members in partsOf.values) {
                members.sortWith(compareBy<Int> { tasks[it].priority ?: 0.0 }.thenBy { tasks[it].createdAt }.thenBy { it })
            }
            // Whether a parent, or one of its own parents, is pinned: then the task lists under it.
            fun pinnedAbove(index: Int): Boolean {
                val seen = mutableSetOf(tasks[index].id)
                var up = tasks[index].parentId
                while (up != null && seen.add(up)) {
                    val parent = indexOf[up] ?: return false
                    if (tasks[parent].pinnedAt != null) return true
                    up = tasks[parent].parentId
                }
                return false
            }
            fun place(index: Int, depth: Int) {
                val task = tasks[index]
                if (!pinPlaced.add(task.id)) return
                val finished = groups[task.id] == PhoneTaskGroup.landed && task.pinnedAt == null
                if (!finished) held += task.id
                // A search narrows Pinned like any group: a part whose parent it hides moves up in its place.
                val shown = !finished && (task.pinnedAt != null || groups[task.id] != null) && matches(task)
                if (shown) pinned += Row(task, min(depth, maxDepth))
                for (part in partsOf[task.id].orEmpty()) place(part, if (shown) depth + 1 else depth)
            }
            for (index in pins) if (!pinnedAbove(index)) place(index, 0)
            // Pinned tasks whose parents only name each other have no top; they still list.
            for (index in pins) place(index, 0)
        }
        val positions = HashMap<PhoneTaskGroup, MutableList<Int>>()
        val groupOf = HashMap<String, PhoneTaskGroup>()
        for ((at, task) in tasks.withIndex()) {
            if (task.id in held) continue
            val group = groups[task.id] ?: continue
            if (!matches(task)) continue
            positions.getOrPut(group) { mutableListOf() }.add(at)
            groupOf[task.id] = group
        }
        val parts = mutableListOf<Part>()
        if (pinned.isNotEmpty()) {
            val homes = LinkedHashMap<String, PhoneTaskGroup>()
            for (row in pinned) groups[row.task.id]?.let { homes.putIfAbsent(row.task.id, it) }
            parts += Part(Section.pinned, pinned, emptyList(), homes)
        }
        for (group in PhoneTaskGroup.entries) {
            val rows = mutableListOf<Row>()
            val members = positions[group]
            if (members != null) {
                // The board's position breaks a tie, as the Mac's stable sort keeps the board's order.
                members.sortWith { a, b ->
                    val x = tasks[a]; val y = tasks[b]
                    if (group == PhoneTaskGroup.landed) {
                        val p = x.closedAt ?: 0.0; val q = y.closedAt ?: 0.0
                        return@sortWith if (p != q) q.compareTo(p) else a.compareTo(b)
                    }
                    // INF-8181: Backlog leads with the tasks that could not start, as the Mac's `backlogOrder` does.
                    if (group == PhoneTaskGroup.backlog && (x.startNotice != null) != (y.startNotice != null)) {
                        return@sortWith if (x.startNotice != null) -1 else 1
                    }
                    val p = x.priority ?: 0.0; val q = y.priority ?: 0.0
                    if (p != q) return@sortWith p.compareTo(q)
                    if (x.createdAt != y.createdAt) x.createdAt.compareTo(y.createdAt) else a.compareTo(b)
                }
                val children = HashMap<String, MutableList<Int>>()
                val roots = mutableListOf<Int>()
                for (at in members) {
                    val parent = tasks[at].parentId
                    if (parent != null && groupOf[parent] == group) children.getOrPut(parent) { mutableListOf() }.add(at)
                    else roots += at
                }
                val placed = mutableSetOf<String>()
                fun place(at: Int, depth: Int, rest: Rest? = null) {
                    val task = tasks[at]
                    if (!placed.add(task.id)) return
                    rows += Row(task, min(depth, maxDepth), rest)
                    for (child in children[task.id].orEmpty()) place(child, depth + 1, rest)
                }
                // The Mac's `restingLast`: Working lists the trees that rest last, each rest in `Rest` order, and a
                // tree rests only when every live row in it rests the same way.
                fun restOfTree(at: Int): Rest? {
                    val own = rest(tasks[at]) ?: return null
                    return if (children[tasks[at].id].orEmpty().all { restOfTree(it) == own }) own else null
                }
                val rests = if (group == PhoneTaskGroup.working) roots.map(::restOfTree) else roots.map { null }
                for ((at, rest) in roots.zip(rests)) if (rest == null) place(at, 0)
                for (rest in Rest.entries) for ((at, its) in roots.zip(rests)) if (its == rest) place(at, 0, rest)
                // A part whose parents only name each other has no root; it still lists, at the top level.
                for (at in members) if (tasks[at].id !in placed) place(at, 0)
            }
            val aside = if (group == PhoneTaskGroup.waiting) board?.tasklessMinimized(cards).orEmpty().filter { asideMatches(it.title) } else emptyList()
            // A search or a pressed tag reads the closed rows whole, so only the unnarrowed list counts the ones left out.
            val leftOut = if (group == PhoneTaskGroup.landed && words.isEmpty() && tag == null) {
                if (focus != null) board?.closedLeftOut?.done?.get(focus)?.size ?: 0 else board?.leftOutDone ?: 0
            } else 0
            if (rows.isNotEmpty() || aside.isNotEmpty() || leftOut > 0) {
                parts += Part(Section.group(group), rows, aside, leftOut = leftOut)
            }
        }
        // A search's older closed work from the computer, minus what the groups list, newest closed first.
        if (words.isNotEmpty()) {
            val shown = parts.flatMap { part -> part.rows.map { it.id } }.toSet()
            val older = earlier.filter { it.id !in shown && inFocus(it) && carries(it, tag) }.withIndex()
                .sortedWith { a, b ->
                    val p = a.value.closedAt ?: 0.0; val q = b.value.closedAt ?: 0.0
                    if (p != q) q.compareTo(p) else a.index.compareTo(b.index)
                }
                .map { Row(it.value, 0) }
            if (older.isNotEmpty()) parts += Part(Section.earlier, older, emptyList())
        }
        this.parts = parts
        val projects = board?.projects.orEmpty()
        // The Mac's `hasSingleRegisteredRepoProject`: with one project a repository backs, its name says nothing.
        val single = projects.count { it.repo != null && it.archived != true } == 1
        val names = LinkedHashMap<String, String>()
        if (!single) for (project in projects) names.putIfAbsent(project.id, project.name)
        projectNames = names
    }

    val isEmpty: Boolean get() = parts.isEmpty()

    /** The project's name for a row's spoken label, where more than one project could be meant; the row never shows it. */
    fun projectName(of: PhoneTask): String = projectNames[of.projectId] ?: ""

    fun trailing(of: PhoneTask): Trailing {
        // Its computer being updated reads updating, muted as connecting is (the Mac's `rowTrailing`).
        val place = of.place
        val updating = place?.reach != null && place.updating == true
        val connecting = updating || place?.reach == "connecting"
        return Trailing(
            outOfReach = updating || (place?.reach != null && place.reach != "in-reach"),
            connecting = connecting,
            reach = when {
                updating -> PhoneTaskRowWords.reachUpdating
                connecting -> PhoneTaskRowWords.reachConnecting
                place?.noNewWork == true -> PhoneTaskRowWords.reachNoNewWork
                else -> PhoneTaskRowWords.reachAway
            },
        )
    }

    companion object {
        /** The No tag chip's value, the Mac's `NO_TAG`; a tag's id is never this. */
        const val noTag = "none"

        const val maxDepth = 3

        /** The Mac's `workingRestOf`: only an active task the host reads idle rests, never a timed wait. */
        fun rest(task: PhoneTask): Rest? {
            val posture = task.workPosture
            if (task.status != "active" || posture == null || posture.state != "idle") return null
            if (posture.maintainers == true || posture.outside != null) return Rest.others
            return if (posture.putOff == "word") Rest.you else null
        }

        /**
         * The project whose tags apply (the Mac's `tagProjectOf`): the focused project while it has tags, or with no
         * focus the only project that is not archived and has tags; otherwise none, and no tag row shows.
         */
        fun tagProject(board: PhoneBoard?, focus: String? = null): PhoneBoard.Project? {
            if (focus != null) {
                val focused = board?.projects?.firstOrNull { it.id == focus }
                return if (focused?.tags.isNullOrEmpty()) null else focused
            }
            val tagged = board?.projects.orEmpty().filter { it.archived != true && !it.tags.isNullOrEmpty() }
            return if (tagged.size == 1) tagged.first() else null
        }

        /** Whether a task carries the pressed tag (the Mac's `carriesTag`); every task does while none is pressed. */
        fun carries(task: PhoneTask, tag: String?): Boolean {
            if (tag == null) return true
            if (tag == noTag) return task.tags.isNullOrEmpty()
            return task.tags.orEmpty().any { it.id == tag }
        }

        fun priority(task: PhoneTask): Priority? {
            if (task.status != "open" && task.status != "active") return null
            return Priority.of(task.priority)
        }

        /** The one dim word a row may carry after its title (the Mac's `wordOf`). */
        fun word(task: PhoneTask): String {
            if (task.startAttempt?.phase == "preparing" || task.startAttempt?.phase == "checking" || task.activity == "starting") {
                return PhoneTaskRowWords.starting
            }
            if (task.startNotice != null) return PhoneTaskRowWords.couldNotStart
            // A resting row names who holds its next move, as the Mac's `restWordOf` does.
            when (rest(task)) {
                Rest.you -> return PhoneTaskRowWords.putOff
                Rest.others -> return if (task.workPosture?.maintainers == true) PhoneTaskRowWords.maintainers else task.workPosture?.outside ?: ""
                null -> {}
            }
            if (task.status == "active") {
                val reading = PhoneTaskFacts.status(task)
                if (reading.wait == "batch") return PhoneTaskRowWords.batch
                if (reading.wait == "checks") return PhoneTaskRowWords.checks
                if (reading.waitsOn != null) return PhoneTaskRowWords.waiting
            }
            if (task.status != "open") return ""
            if (task.flags?.blocked == true) return PhoneTaskRowWords.blocked
            if (task.flags?.held == true) return PhoneTaskRowWords.held
            // The Mac's `wordOf`: a task assigned to the first mate, handed or not, says whose it is; a wait says itself first.
            if (task.firstmate != null) return PhoneTaskRowWords.firstmate
            task.foundOn?.let { return PhoneTaskRowWords.foundOn(it) }
            return ""
        }

        /**
         * Text as the Mac's task search compares it (`foldForSearch`): lowercase, with each typographic apostrophe and
         * quote read as the plain one a keyboard types.
         */
        internal fun fold(text: String): String {
            var folded = text.lowercase()
            for (quote in listOf("‘", "’", "‚", "‛", "ʼ")) folded = folded.replace(quote, "'")
            for (quote in listOf("“", "”", "„", "‟")) folded = folded.replace(quote, "\"")
            return folded
        }
    }
}
