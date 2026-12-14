package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneBoard
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneTaskList
import com.getinfinitary.kit.PhoneTaskGroup

/**
 * One task of the board as the crew scene reads it: only the facts the iPhone's `PhoneTask` hands its scene, taken from
 * the kit's board that Tasks and Activity read (`SceneBoard.of`).
 */
data class SceneTask(
    val id: String,
    val key: String,
    val projectId: String,
    val parentId: String? = null,
    val kind: String,
    val title: String,
    val status: String,
    val createdAt: Double,
    val activity: String? = null,
    val tier: String? = null,
    val executionDeviceId: String? = null,
    val reviewOf: String? = null,
    val program: Boolean? = null,
    val workPosture: WorkPosture? = null,
    val place: Place? = null,
    val blockedBy: List<String> = emptyList(),
    val pinnedAt: Double? = null,
    val priority: Double? = null,
    val waitingCardId: String? = null,
    val answerNoteId: String? = null,
    val startAttemptPhase: String? = null,
    val startPolicy: String? = null,
    val requiredAction: Boolean = false,
    val backlogSince: Double? = null,
    val firstmate: String? = null,
) {
    data class WorkPosture(val state: String, val reason: String, val batch: String? = null, val maintainers: Boolean? = null)
    data class Place(val where: String, val name: String? = null)

    /**
     * The Mac's `nowGroupOf` through its generated table. With no cards in hand the scene reads no card put aside, so a
     * task is minimized only by its note's answer, as the iPhone's board presented with no cards reads it.
     */
    val group: PhoneTaskGroup?
        get() = PhoneTaskGroup.reading(
            status = status, work = kind == "work", required = requiredAction,
            waiting = waitingCardId != null,
            starting = startAttemptPhase == "preparing" || startAttemptPhase == "checking" || (status == "active" && activity == "starting"),
            onRequest = startPolicy == "on-request", minimized = answerNoteId != null,
            backlog = backlogSince != null, handed = firstmate == "handed",
        )

    /** The words the Tasks list gives the task's state, as the iPhone's `PhoneTask.state`. */
    val state: String
        get() {
            if (status == "done") return PhoneMessages.`phoneWorkStateDone`()
            if (status == "dropped") return PhoneMessages.`phoneWorkStateDropped`()
            if (waitingCardId != null || answerNoteId != null) return PhoneMessages.`phoneWorkStateWaitingOnYou`()
            if (startAttemptPhase == "preparing" || startAttemptPhase == "checking") return PhoneMessages.`phoneWorkStateStarting`()
            if (blockedBy.isNotEmpty()) return PhoneMessages.`phoneWorkStateWaitingOnTask`()
            if (status == "open" && firstmate == "handed") return "${PhoneMessages.`phoneWorkStateWorking`()} · ${PhoneMessages.`taskStatusWithFirstmate`()}"
            if (status == "open") return if (startPolicy == "on-request") PhoneMessages.`phoneWorkStateBacklog`() else PhoneMessages.`phoneWorkStateQueued`()
            return when (activity) {
                "running" -> PhoneMessages.`phoneWorkStateWorking`()
                "starting" -> PhoneMessages.`phoneWorkStateStarting`()
                "interrupted" -> PhoneMessages.`phoneWorkStateInterrupted`()
                "stopping" -> PhoneMessages.`phoneWorkStateStopping`()
                "idle" -> PhoneMessages.`phoneWorkStateIdle`()
                else -> PhoneMessages.`phoneWorkStateNotStarted`()
            }
        }
}

/** The board as the crew scene reads it: its tasks, projects and links, and the Tasks list's Pinned order. */
class SceneBoard(
    val seq: Int,
    val tasks: List<SceneTask>,
    val projects: List<Project>,
    val links: List<Link> = emptyList(),
    /** Every task the Tasks list shows under Pinned, in its order; the fixed stars follow it. */
    val pinnedOrder: List<String> = emptyList(),
) {
    /** A project and whether a repository backs it, and of which kind: `personal` is the app's own workspace. */
    data class Project(val id: String, val name: String, val repo: Boolean, val repoKind: String? = null)
    data class Link(val fromId: String, val toId: String, val type: String)

    /**
     * Each task's group, a working parent and its live parts kept together, as the Mac's Tasks panel does (`nowGroupsOf`):
     * the tree is live work only, so a closed part keeps its own group.
     */
    val groups: Map<String, PhoneTaskGroup> by lazy {
        val byId = HashMap<String, SceneTask>()
        for (task in tasks) byId.putIfAbsent(task.id, task)
        fun live(task: SceneTask?): SceneTask? = task?.takeUnless { it.status == "done" || it.status == "dropped" }
        fun liveParent(task: SceneTask): SceneTask? = live(task.parentId?.let { byId[it] })
        val working = HashSet<String>()
        for (task in tasks) if (task.group == PhoneTaskGroup.`working`) {
            var member = live(task)
            while (member != null && working.add(member.id)) member = liveParent(member)
        }
        for (task in tasks) if (live(task) != null) {
            var member = liveParent(task)
            val visited = HashSet<String>()
            while (member != null && visited.add(member.id)) {
                if (member.id in working) { working += task.id; break }
                member = liveParent(member)
            }
        }
        val out = LinkedHashMap<String, PhoneTaskGroup>()
        for (task in tasks) {
            val group = task.group ?: continue
            out[task.id] = if (task.id in working && group != PhoneTaskGroup.`waiting`) PhoneTaskGroup.`working` else group
        }
        out
    }

    companion object {
        /**
         * The board `PhoneSession.taskBoard` holds, the one Tasks and Activity read: it carries every delta the computer
         * sends, so the scene reads it rather than a raw board that only full reads would refresh.
         */
        fun of(board: PhoneBoard?): SceneBoard? {
            board ?: return null
            val tasks = board.tasks.map { t ->
                SceneTask(
                    id = t.id, key = t.key, projectId = t.projectId, parentId = t.parentId, kind = t.kind, title = t.title,
                    status = t.status, createdAt = t.createdAt, activity = t.activity, tier = t.tier,
                    executionDeviceId = t.executionDeviceId, reviewOf = t.reviewOf, program = t.program,
                    workPosture = t.workPosture?.let { SceneTask.WorkPosture(it.state, it.reason, it.batch, it.maintainers) },
                    place = t.place?.let { SceneTask.Place(it.where, it.name) },
                    blockedBy = t.blockedBy, pinnedAt = t.pinnedAt, priority = t.priority, waitingCardId = t.waitingCardId,
                    answerNoteId = t.answerNoteId, startAttemptPhase = t.startAttempt?.phase, startPolicy = t.startPolicy,
                    requiredAction = t.requiredAction != null, backlogSince = t.backlogSince, firstmate = t.firstmate,
                )
            }
            val projects = board.projects.map { Project(it.id, it.name, it.repo != null, it.repo?.kind) }
            val links = board.links.orEmpty().map { Link(it.fromId, it.toId, it.type) }
            // The Tasks list's own Pinned rows, as the iPhone's scene reads them, so both draw one order.
            val pinned = if (board.tasks.none { it.pinnedAt != null }) emptyList()
            else PhoneTaskList(board, emptyList()).parts.firstOrNull { it.section == PhoneTaskList.Section.pinned }?.rows?.map { it.id }.orEmpty()
            return SceneBoard(board.seq, tasks, projects, links, pinned)
        }
    }
}
