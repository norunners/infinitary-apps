package com.getinfinitary.kit

/**
 * INF-2820 piece 2, the captain's approved plan: the phone's own project focus, picked from the Filter button, which
 * narrows Tasks, the tag row, Activity, the crew's light, Panels, messages and Home's cards to one project, as a Mac
 * window's focus does (docs/project-focus.md). A port of the desktop's src/shared/projectFocus.ts (`projectPillsOf`,
 * `pillShown`, `heldFocus`, `waitingElsewhere`, `holdsBack`) and src/panels/activity/feedRows.ts (`linesInFocus`), so
 * both read one rule.
 */
object PhoneProjectFocus {
    /** One project the Filter sheet offers, and how many of its tasks wait on the captain, work now and stand idle. */
    data class Pill(val id: String, val key: String, val name: String, val waiting: Int, val working: Int, val idle: Int)

    /** The projects offered, and the totals All projects shows. */
    data class Pills(val projects: List<Pill>, val waiting: Int, val working: Int, val idle: Int) {
        /** The Mac's `pillShown`: the Filter button shows only while there is a choice, two projects or more. */
        val shown: Boolean get() = projects.size >= 2

        companion object {
            /** Before the board is read: no project, and nothing waiting, working or idle. */
            val none = Pills(emptyList(), 0, 0, 0)
        }
    }

    /** The Mac's `WorkingLight`: how a task that counts as working reads in the counts, by its row mark's color. */
    enum class Light { now, idle }

    private class Count { var waiting = 0; var working = 0; var idle = 0; var listed = 0 }

    /**
     * The Mac's `projectPillsOf`: every project that is not archived, in the board's order, except Scratch (no
     * repository) and the app's own workspace (a repository of kind `personal`), which get one only while each has a
     * task Tasks lists, counting the Done rows a board read without its closed rows left out. Each task counts once, by
     * its own state (`PhoneTask.group`, the Mac's `nowGroupOf`), not the Working tree Tasks draws it in, a task resting
     * at Working's end (`PhoneTaskList.rest`) counts in none, as the Mac's `countsAsWorking` reads it, and the rest of
     * Working splits into working now and idle by its row's mark (`light`, the Mac's `workingLightOf`).
     */
    fun pills(board: PhoneBoard): Pills {
        val counts = HashMap<String, Count>()
        var waiting = 0; var working = 0; var idle = 0
        for (task in board.tasks) {
            val group = task.group ?: continue
            val entry = counts.getOrPut(task.projectId, ::Count)
            entry.listed += 1
            if (group == PhoneTaskGroup.waiting) { entry.waiting += 1; waiting += 1 }
            else light(task)?.let { light ->
                if (light == Light.now) { entry.working += 1; working += 1 } else { entry.idle += 1; idle += 1 }
            }
        }
        val projects = board.projects.filter { project ->
            if (project.archived == true) return@filter false
            if (project.repo != null && project.repo.kind != "personal") return@filter true
            (counts[project.id]?.listed ?: 0) + (board.closedLeftOut?.done?.get(project.id)?.size ?: 0) > 0
        }.map { project ->
            val count = counts[project.id]
            Pill(project.id, project.key ?: "", project.name, count?.waiting ?: 0, count?.working ?: 0, count?.idle ?: 0)
        }
        return Pills(projects, waiting, working, idle)
    }

    /** The Mac's `countsAsWorking`: in the Working group and not resting at its end. */
    fun countsAsWorking(task: PhoneTask): Boolean = task.group == PhoneTaskGroup.working && PhoneTaskList.rest(task) == null

    /**
     * The Mac's `workingLightOf` (INF-9261): a task that counts as working is working now while its row mark is the ember
     * working mark - a turn, a background job, queued guidance or a settlement, a running task whose posture is not read
     * yet, or work the first mate holds - and idle otherwise, a checks or batch wait included. Null for a task that does
     * not count as working.
     */
    fun light(task: PhoneTask): Light? {
        if (!countsAsWorking(task)) return null
        // Open work counts as working only while the first mate holds it.
        if (task.status == "open") return Light.now
        task.workPosture?.let { posture -> return if (posture.state == "active" && posture.reason != "checks") Light.now else Light.idle }
        return if (task.activity == "running" || task.activity == "starting") Light.now else Light.idle
    }

    /**
     * The Mac's `heldFocus`: the saved project while it still has a pill and the pills show, otherwise All projects
     * (null), so a removed or archived project lets go without anyone writing it. Before the first board read the saved
     * project holds, as the plan asks, so a relaunch opens on it.
     */
    fun held(saved: String?, board: PhoneBoard?): String? = held(saved, board?.let(::pills))

    /** `held` from the board's pills, read once for both; null pills is a board not yet read. */
    internal fun held(saved: String?, pills: Pills?): String? {
        if (saved == null) return null
        if (pills == null) return saved
        return if (pills.shown && pills.projects.any { it.id == saved }) saved else null
    }

    /** The Mac's `waitingElsewhere`: tasks waiting on the captain in projects other than the focused one. */
    fun waitingElsewhere(pills: Pills, focus: String?): Int {
        if (focus == null) return 0
        return pills.waiting - (pills.projects.firstOrNull { it.id == focus }?.waiting ?: 0)
    }

    /**
     * The Mac's `linesInFocus`: a line about another project's task leaves and a line about no task stays. A task's key
     * starts with its project's key, which never changes, so the key says the project even for a task the board no
     * longer lists. With no focus, or no key known before the board is read, every line stays.
     */
    fun lines(lines: List<ActivityLine>, key: String?): List<ActivityLine> {
        if (key.isNullOrEmpty()) return lines
        val prefix = "$key-"
        return lines.filter { line -> line.taskKey?.startsWith(prefix) ?: true }
    }

    /**
     * The Mac's `holdsBack` (INF-2820 piece 3, the captain's "Held back until you pick their project or All projects"):
     * the focus holds a card about another project's task off Home. A card about no task stays, and so does one whose
     * task the board does not list; before the board is read nothing is held, so a board that cannot be read never
     * hides a card behind a Filter that is not shown.
     */
    fun holdsBack(card: PhoneCard, focus: String?, board: PhoneBoard?): Boolean {
        val task = card.taskId
        if (focus == null || task == null || board == null) return false
        val project = board.tasks.firstOrNull { it.id == task }?.projectId ?: return false
        return project != focus
    }

    /**
     * The cards the captain pointed at, and the focus they were pointed under: a held card pointed at comes forward on
     * Home without moving the focus, and stays only until the focus changes, as the Mac's `letThroughCardIds` do.
     */
    data class LetThrough(val focus: String? = null, val cards: Set<String> = emptySet()) {
        /** Lets `card` through under `focus`; a pick of another focus first lets go of the cards pointed at before. */
        fun point(at: String, under: String?): LetThrough {
            if (under == null) return this
            return if (under != focus) LetThrough(under, setOf(at)) else copy(cards = cards + at)
        }

        /** Whether `card` was pointed at under `focus`, the one that holds now. */
        fun lets(card: String, under: String?): Boolean = under != null && under == focus && card in cards
    }

    /**
     * Home's stack under the focus: `stack` with every card the focus holds back left out, short of those let through,
     * in the stack's own order, so a card picked back returns to its place.
     */
    fun shown(stack: List<PhoneCard>, focus: String?, board: PhoneBoard?, letThrough: LetThrough): List<PhoneCard> {
        if (focus == null || board == null) return stack
        return stack.filter { !holdsBack(it, focus, board) || letThrough.lets(it.id, focus) }
    }

    /** The focused project's key, the Mac's `focusedKeyOf`: null with no focus or before the board is read. */
    fun key(focus: String?, board: PhoneBoard?): String? {
        if (focus == null) return null
        return board?.projects?.firstOrNull { it.id == focus }?.key
    }

    /**
     * The captain's answer "Its own, saved on the phone for each computer": one focus per kept computer, by its pin, kept
     * on the phone alone; nothing is written to the computer.
     */
    fun saved(computer: String, `in`: PhoneSaved): String? = `in`.read(savedKey + computer)

    fun save(focus: String?, computer: String, `in`: PhoneSaved) = `in`.write(savedKey + computer, focus)

    internal const val savedKey = "projectFocus."
}
