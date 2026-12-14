package com.getinfinitary.kit

import java.text.NumberFormat
import java.time.ZoneId
import kotlin.math.floor
import kotlin.math.max

/**
 * INF-2935 (INF-2928 piece 2): the Mac's task record, read the way its record reads it - the bar (`recordBarOf`,
 * src/shared/recordBar.ts), the pill's tone and status reason (src/renderer/src/cards/recordFooter.ts, RecordCard.tsx,
 * src/shared/taskWaits.ts), the tabs (src/renderer/src/cards/taskTabs.ts), the attention sentence and closed line
 * (src/shared/recordAttention.ts), the captain's words folded under the goal (RecordHead.tsx), Drop task's question
 * (src/shared/recordDrop.ts), the Crewmate tab's state (crewmateState.ts) and the More row (the record frame's
 * `paintFacts`). The iPhone's PhoneRecordRules.swift; PhoneRecordRulesTest replays the Mac's own readings, recorded by
 * scripts/generate-phone-scene.ts.
 */
object PhoneRecord {
    // MARK: The bar

    /** The end slot, at the bar's leading edge: Drop task in every state, or Dismiss on the first mate's question. */
    enum class End(val raw: String) { dropTask("drop-task"), stopTask("stop-task"), dismissQuestion("dismiss-question") }

    /** The next slot, at the bar's trailing edge. */
    enum class Next(val raw: String) {
        start("start"), tryAgain("try-again"), starting("starting"), startAgain("start-again"), `continue`("continue"),
        showCard("show-card"), answerDone("answer-done");

        val label: String get() = PhoneRecordWords.next[raw] ?: raw

        /** The host's move the button runs; Starting runs none and Show the card is its own. */
        val move: String?
            get() = when (this) {
                start, tryAgain -> "start-task"
                startAgain -> "start-again"
                `continue` -> "continue-task"
                answerDone -> "answer-done"
                starting, showCard -> null
            }
    }

    data class Bar(
        val end: End?,
        val next: Next?,
        /** The next slot's Start shows disabled: something it waits on is still open. */
        val blocked: Boolean,
    )

    /**
     * The record's Project fact, as the Mac's record writes it (INF-4220): the project's name, with the repository beside
     * it in a project of several; the repository alone while the board has not named the project.
     */
    fun projectFact(task: PhoneTask, board: PhoneBoard?): String? {
        val project = board?.projects?.firstOrNull { it.id == task.projectId }
        val repository = task.repo?.name ?: return project?.name
        return project?.fact(repository) ?: repository
    }

    /**
     * The record's Tags fact (the Mac's `RecordTags`, without its Edit tags menu, which the phone does not offer): the
     * tags the task carries, comma-separated, or No tags; shown once its project has tags or the task carries one.
     */
    fun tagsFact(task: PhoneTask, board: PhoneBoard?): String? {
        val carried = task.tags.orEmpty()
        val projectTags = board?.projects?.firstOrNull { it.id == task.projectId }?.tags.orEmpty()
        if (carried.isEmpty() && projectTags.isEmpty()) return null
        return if (carried.isEmpty()) PhoneMessages.recordTagsNone() else carried.joinToString(", ") { it.name }
    }

    /** Open work that never started: the only work Drop task drops before a start. */
    internal fun unstartedWork(task: PhoneTask): Boolean =
        task.kind == "work" && task.status == "open" && task.startedAt == null && task.activity == null

    /** The open record's bar, or Start again on eligible dropped work; null on a record with no buttons. */
    fun bar(task: PhoneTask): Bar? {
        val parts = task.children?.total ?: 0
        if (task.status == "done") return null
        if (task.status == "dropped") {
            return if (task.kind == "work" && task.replacedBy == null && parts == 0) Bar(null, Next.startAgain, false) else null
        }
        if (task.answerNoteId != null) return Bar(End.stopTask, Next.answerDone, false)
        val work = task.kind == "work"
        val end = when {
            !work -> if (task.kind == "decision" && task.waitingCardId != null) End.dismissQuestion else null
            unstartedWork(task) -> End.dropTask
            task.status == "active" -> End.stopTask
            else -> null
        }
        // The bar acts on this task, never on its parts, so it reads the parent's own status (`recordBarOf`).
        val mark = PhoneTaskFacts.status(task, followParts = false).mark
        val parent = task.status == "open" && parts > 0
        // Start picks started work up from the backlog whatever it waits on: its crewmate goes on waiting.
        val backlog = task.status == "active" && task.backlogSince != null
        val blocked = !backlog && (task.blockedBy.isNotEmpty() || task.flags?.blocked == true)
        val startable = backlog || (task.status == "open" && !parent && (task.startPolicy == "on-request" || blocked))
        val next = when {
            mark == "waiting" ->
                if (task.waitingCardId != null || (task.requiredAction != null && task.requiredAction.state != "blocked")) Next.showCard else null
            mark == "starting" -> Next.starting
            !work -> null
            startable -> if (task.startNotice != null) Next.tryAgain else Next.start
            // A held turn crashed the app twice: Continue would replay it, as the Mac's `recordBarOf` says.
            mark == "interrupted" && task.workPosture?.crashHeld != true -> Next.`continue`
            else -> null
        }
        return Bar(if (mark == "starting") null else end, next,
            next == Next.starting || ((next == Next.start || next == Next.tryAgain) && blocked))
    }

    // MARK: The top row

    /** The pill's tone: accent while the task waits on the captain, danger on an interruption or a failure. */
    fun pillTone(task: PhoneTask): String {
        val mark = PhoneTaskFacts.status(task).mark
        if (mark == "waiting") return "accent"
        if (mark == "interrupted" || (mark == "dropped" && task.closedReason == "failed")) return "danger"
        return "neutral"
    }

    internal val checkingWords: String get() = PhoneMessages.phoneRecordStartChecking()
    internal val slowStartWords: String get() = PhoneMessages.phoneRecordStartSlow()

    /**
     * The pill's word and the reason beside it: the shared status with the task's waits, then a start in flight said
     * plainly. A failed start leaves the reason empty, since the bar says why (`startNotice`), as the Mac's
     * `recordStartOf` does. The reason's tone is `reasonTone`'s.
     */
    fun status(task: PhoneTask, now: Double, zone: ZoneId = ZoneId.systemDefault()): PhoneTaskFacts.Status {
        val read = waitStatus(task, PhoneTaskFacts.status(task, now), now, zone)
        val since = task.startAttempt?.since ?: if (task.activity == "starting") task.startedAt else null
        val preparing = task.startAttempt?.phase == "preparing" || task.activity == "starting"
        val reason = when {
            task.startAttempt?.phase == "checking" -> checkingWords
            since != null && now - since >= 15_000 && preparing -> slowStartWords
            task.startNotice != null -> ""
            // The attention box says what a parent's parts wait on, so the reason stays empty beside it.
            partsAttention(task) != null -> ""
            else -> read.reason
        }
        return read.with(reason)
    }

    /**
     * Why a start could not begin, which the bar says above its buttons, as the Mac's says it between Drop task and Try
     * again; null when no start failed.
     */
    fun startNotice(task: PhoneTask): String? = task.startNotice?.let { PhoneMessages.phoneRecordStartFailed(reason = it.reason) }

    /** `plain` for a start in flight, `quiet` for every other reason. */
    fun reasonTone(reason: String): String = if (reason == checkingWords || reason == slowStartWords) "plain" else "quiet"

    /** `taskWaitStatus`: the waits the attention sentence does not own join the reason, unless a typed warning stands. */
    internal fun waitStatus(task: PhoneTask, reading: PhoneTaskFacts.Status, now: Double, zone: ZoneId): PhoneTaskFacts.Status {
        val waits = task.waits
        if (waits.isNullOrEmpty() || reading.mark == "done" || reading.mark == "dropped") return reading
        val owned = attentionWaits(task).map { it.id }.toSet()
        val remaining = waits.filter { !checksWait(it) && it.id !in owned }
        val reason = remaining.joinToString("; ") { wait ->
            val named = if (wait.kind == "decision" && reading.mark == "waiting" && reading.reason.isNotEmpty()) wait.copy(label = reading.reason) else wait
            waitText(named, now, zone)
        }
        if (reading.mark == "waiting" && remaining.any { it.kind == "decision" }) return reading.with(reason)
        val posture = task.workPosture?.reason
        val represented = reading.reason.isEmpty() || posture == "checks" || posture == "job" || posture == "dependency" ||
            (posture == "captain" && waits.any { it.id in owned && it.kind == "decision" }) ||
            posture == "timed-wait" || (posture == "access" && task.workPosture?.hold?.`class` == "no_headroom") ||
            task.status == "open"
        val warning = reading.outOfReach || reading.mark in listOf("starting", "interrupted", "waiting") || task.startNotice != null
        if (!warning && represented) return reading.with(reason)
        return if (reason.isEmpty()) reading else reading.with(listOf(reading.reason, reason).filter { it.isNotEmpty() }.joinToString(" · "))
    }

    internal fun checksWait(wait: PhoneTask.Wait): Boolean = wait.kind == "checks" || wait.kind == "run"

    /** The waits the attention sentence says: all but checks, and a decision whose card is up, once the box shows. */
    fun attentionWaits(task: PhoneTask): List<PhoneTask.Wait> {
        val waits = task.waits.orEmpty().filter { !checksWait(it) && (it.kind != "decision" || task.waitingCardId == null) }
        val box = task.hold != null || task.queueWait != null || task.blockedBy.isNotEmpty() || task.activity == "interrupted" ||
            waits.any { it.kind != "job" }
        return if (box) waits else emptyList()
    }

    /**
     * `taskWaitText`: the wait's name, its next event at the local clock, and when the wait was recorded. A wait with no
     * next event says nothing of time, except background work, which says when it started, and a task wait's bare key
     * reads Waiting on it.
     */
    fun waitText(wait: PhoneTask.Wait, now: Double, zone: ZoneId = ZoneId.systemDefault()): String {
        val label = if (wait.kind == "dependency") PhoneMessages.taskWaitOn(on = wait.label) else wait.label
        val next = wait.next
        if (next == null) {
            val since = wait.since ?: return label
            val time = clock(since, now, zone)
            // A known start, never a future event: background work has no end to name.
            return if (wait.kind == "job") PhoneMessages.taskWaitBackgroundRunningSince(time = time)
            else PhoneMessages.phoneRecordWaitLabelRecorded(label = label, time = time)
        }
        val time = clock(next.at, now, zone)
        val event = if (next.at <= now) waitDue(next.kind, time) else waitNext(next.kind, time)
        return wait.since?.let { PhoneMessages.phoneRecordWaitLineRecorded(event = event, label = label, time = clock(it, now, zone)) }
            ?: PhoneMessages.phoneRecordWaitLine(event = event, label = label)
    }

    internal fun waitNext(kind: String, time: String): String = when (kind) {
        "next-read" -> PhoneMessages.phoneRecordWaitNextRead(time = time)
        "check-back" -> PhoneMessages.phoneRecordWaitNextCheckBack(time = time)
        "reset" -> PhoneMessages.phoneRecordWaitNextReset(time = time)
        "start" -> PhoneMessages.phoneRecordWaitNextStart(time = time)
        else -> PhoneMessages.phoneRecordWaitNextOther(event = kind, time = time)
    }

    internal fun waitDue(kind: String, time: String): String = when (kind) {
        "next-read" -> PhoneMessages.phoneRecordWaitDueRead(time = time)
        "check-back" -> PhoneMessages.phoneRecordWaitDueCheckBack(time = time)
        "reset" -> PhoneMessages.phoneRecordWaitDueReset(time = time)
        "start" -> PhoneMessages.phoneRecordWaitDueStart(time = time)
        else -> PhoneMessages.phoneRecordWaitDueOther(event = kind, time = time)
    }

    /** The time of day with its zone, and the date in front when it is not today, as the Mac's clock writes it. */
    internal fun clock(at: Double, now: Double, zone: ZoneId): String = PhoneFormats.clock(at, now, zone)

    // MARK: The tabs

    sealed interface Tab {
        data object info : Tab
        data object timeline : Tab
        data class cards(val number: Int) : Tab
        data class files(val number: Int) : Tab
        data object activity : Tab
        data object crewmate : Tab

        val label: String
            get() = when (this) {
                info -> PhoneRecordWords.info
                timeline -> PhoneMessages.taskTabTimeline()
                is cards -> PhoneRecordWords.cards
                is files -> PhoneMessages.taskTabFiles()
                activity -> PhoneRecordWords.activity
                crewmate -> PhoneRecordWords.crewmate
            }
        val id: String
            get() = when (this) {
                info -> "info"
                timeline -> "timeline"
                is cards -> "cards"
                is files -> "files"
                activity -> "activity"
                crewmate -> "crewmate"
            }
        /** The number beside a tab's name: Cards' and Files'. */
        val count: Int?
            get() = when (this) {
                is cards -> number
                is files -> number
                else -> null
            }
    }

    /**
     * Info, then Timeline once the record has an Activity line and the computer sent where its time went, Cards with its
     * count once the task showed one, Files with its count once a card held a file, picture, recording or sound clip,
     * Activity once it has a line, Crewmate once a crewmate ran it; none while there is only Info. The captain placed
     * Files on INF-9315: "Info, Cards, Files, Activity, Crewmate, Browser", and Timeline next to Info on the plan for
     * outside request #457. A computer on an older app sends no time, so its records show no Timeline. `files` is the
     * Files tab's count, `PhoneTaskFiles.list(task.cards).count`.
     */
    fun tabs(task: PhoneTask, files: Int): List<Tab> {
        val tabs = mutableListOf<Tab>(Tab.info)
        val activity = task.activityLog.orEmpty().isNotEmpty()
        if (activity && task.timeRead != null) tabs += Tab.timeline
        val cards = task.cards?.size ?: 0
        if (cards > 0) tabs += Tab.cards(cards)
        if (files > 0) tabs += Tab.files(files)
        if (activity) tabs += Tab.activity
        if (task.startedAt != null) tabs += Tab.crewmate
        return if (tabs.size > 1) tabs else emptyList()
    }

    // MARK: Info's head

    data class Attention(
        val title: String,
        val guidance: String,
        /** Drawn first, above the filing's Why. */
        val urgent: Boolean,
        /** A failure or an interruption. */
        val danger: Boolean,
    )

    fun attention(task: PhoneTask, now: Double, zone: ZoneId = ZoneId.systemDefault()): Attention? {
        val live = task.status != "done" && task.status != "dropped"
        var title = ""; var guidance = ""; var urgent = false; var danger = false
        // As the Mac's `recordAttentionOf`: a lane held after the app stopped under
        // its turn twice was left interrupted by the second stop, and the hold says why.
        val crashHeld = live && task.workPosture?.crashHeld == true
        val parent = partsAttention(task)
        val hold = task.hold
        val children = task.children
        if (task.closedReason == "failed" || (live && task.activity == "interrupted" && !crashHeld)) {
            title = if (task.closedReason == "failed") PhoneMessages.phoneRecordAttentionFailed() else PhoneMessages.phoneRecordAttentionInterrupted()
            guidance = task.problem ?: PhoneMessages.phoneRecordAttentionInterruptedGuidance()
            urgent = true
            danger = true
        } else if (parent != null) {
            title = parent.first; guidance = parent.second
        } else if (task.queueWait != null) {
            title = task.queueWait.line
            guidance = task.hold?.text ?: ""
            urgent = task.flags?.blocked == true
        } else if (live && task.blockedBy.isNotEmpty()) {
            title = PhoneMessages.phoneRecordAttentionWaitingOn(keys = task.blockedBy.joinToString(", "))
            guidance = PhoneMessages.phoneRecordAttentionBlockedGuidance()
            urgent = true
        } else if (live && task.waitingCardId != null) {
            // The status says a decision waits, and the bar has Show the card.
        } else if (task.status == "open" && task.flags?.blocked == true) {
            title = PhoneMessages.phoneRecordAttentionDependencyDropped()
            guidance = PhoneMessages.phoneRecordAttentionDependencyDroppedGuidance()
        } else if (crashHeld) {
            title = PhoneMessages.taskPostureCrashHeld()
            guidance = PhoneMessages.taskRecordCrashHeldGuidance()
            urgent = true
        } else if (live && task.workPosture?.state == "active") {
            // Checks, jobs and replies still move without the captain.
        } else if (live && hold != null) {
            title = hold.title
            guidance = hold.text
        } else if (live && (task.flags?.needsYou == true || task.flags?.held == true || task.captainWait == true)) {
            title = PhoneMessages.phoneRecordAttentionPaused()
            guidance = task.outcomeSummary?.takeIf { it.isNotEmpty() } ?: PhoneMessages.phoneRecordAttentionPausedGuidance()
        } else if (task.status == "open" && children != null && children.total > 0) {
            title = PhoneMessages.phoneRecordPartsDo(count = children.total)
            guidance = PhoneMessages.phoneRecordPartsProgress(closed = children.closed.toString(), open = (children.total - children.closed).toString())
        }
        val waits = attentionWaits(task)
        if (waits.isNotEmpty()) {
            val words = waits.joinToString("; ") { waitText(it, now, zone) }
            if (danger) guidance = "$guidance $words" else {
                title = words
                if (waits.any { it.kind == "start" }) guidance = PhoneMessages.phoneRecordAttentionStartTime()
            }
        }
        return if (title.isEmpty()) null else Attention(title, guidance, urgent, danger)
    }

    /**
     * `partsAttentionOf`: what an unstarted parent waits on, from what its open parts are doing, most pressing first;
     * null on any other task, on a parent a blocker holds, and from an older Mac that sends no parts.
     */
    internal fun partsAttention(task: PhoneTask): Pair<String, String>? {
        // Only a parent that never runs itself: a program runs while open, and a when-ready parent starts later.
        if (task.status != "open" || task.startPolicy != "on-request" || task.program == true ||
            task.blockedBy.isNotEmpty() || task.flags?.blocked == true) return null
        val parts = task.parts.orEmpty()
        val open = parts.filter { it.status == "open" || it.status == "active" }
        if (open.isEmpty()) return null
        val marks = open.map { PhoneTaskFacts.status(it).mark }
        if (open.size == 1) {
            val part = open.first()
            val key = part.key.ifEmpty { part.id }
            return when (marks.first()) {
                "backlog" -> PhoneMessages.recordPartsLastBacklog() to PhoneMessages.recordPartsLastBacklogGuidance(key = key)
                "waiting" -> PhoneMessages.recordPartsLastWaiting() to PhoneMessages.recordPartsLastWaitingGuidance(key = key)
                "interrupted" -> PhoneMessages.recordPartsLast() to PhoneMessages.recordPartsLastInterrupted(key = key)
                "working" -> PhoneMessages.recordPartsLast() to PhoneMessages.recordPartsLastWorking(key = key)
                "starting" -> PhoneMessages.recordPartsLast() to PhoneMessages.recordPartsLastStarting(key = key)
                "idle" -> PhoneMessages.recordPartsLast() to PhoneMessages.recordPartsLastIdle(key = key)
                "queued" -> PhoneMessages.recordPartsLast() to PhoneMessages.recordPartsLastQueued(key = key)
                else -> null
            }
        }
        val said: List<Pair<String, (Int) -> String>> = listOf(
            "waiting" to { count -> PhoneMessages.recordPartsCountWaiting(count = count) },
            "interrupted" to { count -> PhoneMessages.recordPartsCountInterrupted(count = count) },
            "working" to { count -> PhoneMessages.recordPartsCountWorking(count = count) },
            "starting" to { count -> PhoneMessages.recordPartsCountStarting(count = count) },
            "idle" to { count -> PhoneMessages.recordPartsCountIdle(count = count) },
            "queued" to { count -> PhoneMessages.recordPartsCountQueued(count = count) },
            "backlog" to { count -> PhoneMessages.recordPartsCountBacklog(count = count) },
        )
        val counts = said.mapNotNull { (mark, words) ->
            val count = marks.count { it == mark }
            if (count > 0) words(count) else null
        }
        return PhoneMessages.recordPartsOpen(open = NumberFormat.getIntegerInstance(PhoneFormats.locale).format(open.size), total = parts.size) to
            PhoneMessages.recordPartsOpenGuidance(counts = PhoneFormats.list(counts))
    }

    internal val closeWords: Map<String, String>
        get() = mapOf(
            "landed" to PhoneMessages.phoneRecordClosedMerged(), "merged" to PhoneMessages.phoneRecordClosedMerged(),
            "released" to PhoneMessages.phoneRecordClosedReleased(), "answered" to PhoneMessages.phoneRecordClosedAnswered(),
            "settled" to PhoneMessages.phoneRecordClosedClosed(), "finished" to PhoneMessages.phoneRecordClosedFinished(),
            "cancelled" to PhoneMessages.phoneRecordClosedDropped(), "discarded" to PhoneMessages.phoneRecordClosedDiscarded(),
            "failed" to PhoneMessages.phoneRecordClosedFailed(), "superseded" to PhoneMessages.phoneRecordClosedSuperseded(),
        )

    /**
     * How a closed task closed: a merge with its change and checks, work another task carries on, or the word it closed
     * with and its note, each with the age of `at` said as a time past.
     */
    data class ClosedLine(val lead: Lead, val at: Double?, val change: PhoneTaskFacts.Change?) {
        sealed interface Lead {
            data class merged(val pullRequest: Boolean, val checksPassed: Boolean) : Lead
            data class carried(val note: String) : Lead
            data class closed(val word: String, val note: String?) : Lead
        }

        fun words(now: Double): String {
            val age = at?.let { PhoneTaskFacts.checksFinishedAgo(it, now) } ?: ""
            return when (lead) {
                is Lead.merged -> {
                    val merged = change?.let { change ->
                        if (lead.pullRequest) PhoneMessages.phoneRecordClosedMergedPullRequest(age = age, label = change.label ?: "")
                        else PhoneMessages.phoneRecordClosedMergedBranch(age = age, label = change.label ?: "")
                    } ?: PhoneMessages.phoneRecordClosedMergedAt(age = age)
                    if (lead.checksPassed) "$merged ${PhoneMessages.phoneRecordClosedChecksPassed()}" else merged
                }
                is Lead.carried -> PhoneMessages.phoneRecordClosedCarried(age = age, note = lead.note)
                is Lead.closed -> lead.note?.let { PhoneMessages.phoneRecordClosedWithNote(age = age, note = it, status = lead.word) }
                    ?: PhoneMessages.phoneRecordClosedAt(age = age, status = lead.word)
            }
        }
    }

    fun closedLine(task: PhoneTask): ClosedLine? {
        if (task.status != "done" && task.status != "dropped") return null
        val at = task.closing?.at ?: task.closedAt
        if (task.closedReason == "landed" || task.closedReason == "merged") {
            val facts = task.delivery
            val number = facts?.prNumber?.takeIf { it != 0 }
            val label = facts?.changeLabel ?: number?.let { "#$it" }
            val pullRequest = number != null || label?.startsWith("#") == true
            // i18n-exempt: the change's kind, not shown; the closed line words it
            val noun = if (pullRequest) "pull request" else "branch"
            return ClosedLine(ClosedLine.Lead.merged(pullRequest, facts?.ci == "green"), at,
                label?.let { PhoneTaskFacts.Change(noun, it, facts?.prUrl) })
        }
        // Work another task carries on closed done: its words say where that work stands.
        val note = task.closing?.note
        if (task.status == "done" && task.closedReason == "superseded" && !note.isNullOrEmpty()) {
            return ClosedLine(ClosedLine.Lead.carried(note), at, null)
        }
        val word = task.closedReason?.let { closeWords[it] ?: it }
            ?: if (task.status == "done") PhoneMessages.phoneRecordClosedDone() else PhoneMessages.phoneRecordClosedDropped()
        return ClosedLine(ClosedLine.Lead.closed(word, note?.takeIf { it.isNotEmpty() }), at, null)
    }

    /** The captain's messages on the task besides the words that started it. */
    fun asks(task: PhoneTask): List<PhoneTask.Ask> {
        val words = task.intent?.userWords ?: ""
        return task.asks.orEmpty().filter { it.text != words }
    }

    /** The fold under the goal, named by what it holds with how many of the captain's messages are in it. */
    fun wordsFoldName(task: PhoneTask): String? {
        val words = task.intent?.userWords ?: ""
        val count = asks(task).size + if (words.isEmpty()) 0 else 1
        val filed = task.filing != null && task.status != "open"
        val unplanned = task.skippedPlanBecause?.isNotEmpty() ?: false
        return when {
            filed && unplanned && count > 0 -> PhoneMessages.phoneRecordFoldFiledPlanMessages(count = count)
            filed && unplanned -> PhoneMessages.phoneRecordFoldFiledPlan()
            filed && count > 0 -> PhoneMessages.phoneRecordFoldFiledMessages(count = count)
            filed -> PhoneMessages.phoneRecordFoldFiled()
            unplanned && count > 0 -> PhoneMessages.phoneRecordFoldPlanMessages(count = count)
            unplanned -> PhoneMessages.phoneRecordFoldPlan()
            count > 0 -> PhoneMessages.phoneRecordFoldMessages(count = count)
            else -> null
        }
    }

    // MARK: The facts

    internal val deliveryNames: Map<String, String>
        get() = mapOf(
            "direct-pr" to PhoneMessages.phoneRecordDeliveryPullRequest(), "queue-pr" to PhoneMessages.phoneRecordDeliveryBatched(),
            "local-only" to PhoneMessages.phoneRecordDeliveryLocal(), "in-place" to PhoneMessages.phoneRecordDeliveryInPlace(),
        )

    /** The Delivery cell (RecordCard's `deliveryWordsOf`): how the work reaches the project and the care it takes. */
    fun deliveryWords(task: PhoneTask): String {
        val mode = task.policies?.delivery?.value ?: task.delivery?.mode
        val care = task.policies?.rigor?.value ?: task.rigor
        return listOfNotNull(
            mode?.let { deliveryNames[it] ?: it },
            care?.let { PhoneMessages.phoneRecordDeliveryRigor(care = PhoneRecordWords.care[it] ?: it) },
        ).joinToString(" · ")
    }

    data class Fact(
        val id: String,
        val term: String,
        val value: String,
        /** Where a policy came from: This task, Parent task or Project setting. */
        val source: String?,
    )

    data class More(
        val facts: List<Fact>,
        val helper: String,
        /** What the closed row holds, named beside it. */
        val preview: String,
    )

    internal val modeWords: Map<String, String>
        get() = mapOf(
            "direct-pr" to PhoneMessages.phoneRecordModePullRequest(), "queue-pr" to PhoneMessages.phoneRecordModeBatched(),
            "local-only" to PhoneMessages.phoneRecordModeLocal(), "in-place" to PhoneMessages.phoneRecordModeInPlace(),
        )

    /** The record's one closed More row: the crewmate, the branch and the task's policies with where each came from. */
    fun more(task: PhoneTask): More? {
        val facts = mutableListOf<Fact>()
        fun fact(id: String, term: String, value: String, source: String? = null) {
            facts += Fact(id, term, value, source?.let { PhoneRecordWords.policySource[it] ?: it })
        }
        if (task.deliverable == "operation") fact("deliverable", PhoneMessages.phoneRecordFactResult(), PhoneMessages.phoneRecordFactOperation())
        task.assignee?.let { assignee ->
            fact("crewmate", PhoneMessages.phoneRecordFactCrewmate(),
                task.modelLabel?.let { PhoneMessages.phoneRecordFactCrewmateOn(crewmate = assignee, model = it) } ?: assignee)
        }
        task.repo?.branch?.takeIf { it.isNotEmpty() }?.let { fact("branch", PhoneMessages.phoneRecordFactBranch(), it) }
        task.repo?.into?.takeIf { it.isNotEmpty() }?.let { fact("into", PhoneMessages.recordFactGoesInto(), it) }
        val lands = listOfNotNull(
            task.delivery?.mode?.let { modeWords[it] ?: it },
            if (task.delivery?.landedMode != null) PhoneMessages.phoneRecordLandsMerged() else null,
            task.rigor?.let { PhoneMessages.phoneRecordLandsRigor(care = PhoneRecordWords.care[it] ?: it) },
        )
        val policies = task.policies
        if (policies != null) {
            fact("delivery", PhoneMessages.phoneRecordFactDelivery(),
                PhoneRecordWords.policyDelivery[policies.delivery.value] ?: policies.delivery.value, policies.delivery.source)
            fact("merging", PhoneMessages.phoneRecordFactMerging(),
                if (policies.autonomy.value) PhoneRecordWords.policyMergesOn else PhoneRecordWords.policyMergesOff, policies.autonomy.source)
            fact("care", PhoneMessages.phoneRecordFactRigor(), PhoneRecordWords.care[policies.rigor.value] ?: policies.rigor.value,
                policies.rigor.source)
        } else if (lands.isNotEmpty()) fact("delivery", PhoneMessages.phoneRecordFactDelivery(), lands.joinToString(" · "))
        task.runsOn?.let { runsOn ->
            fact("runs-on", PhoneMessages.phoneRecordFactRunsOn(), runsOn.label, runsOn.source)
            runsOn.reason?.let { fact("computer-choice", PhoneMessages.phoneRecordFactComputerChoice(), it) }
        }
        val closed = task.status == "done" || task.status == "dropped"
        val helper = mutableListOf<String>()
        val requested = policies?.rigor?.requested
        if (policies != null && requested != null && requested != policies.rigor.value) helper += PhoneRecordWords.policyCareBound
        if (closed && policies != null) helper += PhoneMessages.phoneRecordMoreClosedHelper()
        if (!closed && (policies != null || task.runsOn != null)) helper += PhoneRecordWords.policyHelper
        if (facts.isEmpty()) return null
        val preview = listOfNotNull(
            task.repo?.branch?.let { if (it.isEmpty()) null else PhoneMessages.phoneRecordMorePreviewBranch() },
            if (task.runsOn?.reason != null) PhoneMessages.phoneRecordMorePreviewComputerChoice() else null,
            if (policies != null || lands.isNotEmpty()) PhoneMessages.phoneRecordMorePreviewDelivery() else null,
        ).joinToString(" · ")
        return More(facts, helper.joinToString(" "), preview)
    }

    // MARK: Drop task

    /** What pressing Drop task says first instead of asking: the record changed since it was read. */
    fun dropRefusal(task: PhoneTask, end: End): String? {
        if (end != End.dropTask) return null
        return if (task.dropEffects == null) PhoneRecordWords.dropReviewStale else null
    }

    /**
     * Drop task's one question: whether unfinished work is kept, then its parts, who still waits on it and what keeps
     * working.
     */
    fun dropQuestion(task: PhoneTask, end: End): String {
        val effects = if (end == End.dropTask) task.dropEffects else null
        return listOfNotNull(
            dropLead(task.key, started = end == End.stopTask), effects?.let { dropParts(it.parts) },
            effects?.let { dropWaiting(it.waiting.map { named -> named.key }) },
            effects?.let { dropUnderway(it.underway.map { named -> named.key }) },
        ).joinToString(" ")
    }

    internal fun dropLead(key: String, started: Boolean): String =
        if (started) PhoneMessages.phoneRecordDropStarted(key = key) else PhoneMessages.phoneRecordDropUnstarted(key = key)

    internal fun dropWaiting(keys: List<String>): String? =
        if (keys.isEmpty()) null else PhoneMessages.phoneRecordDropWaiting(count = keys.size, keys = keys.joinToString(", "))

    internal fun dropUnderway(keys: List<String>): String? =
        if (keys.isEmpty()) null else PhoneMessages.phoneRecordDropUnderway(count = keys.size, keys = keys.joinToString(", "))

    /** What the one drop does to open parts: they stay planned, and one that started keeps working (`dropPartsLine`). */
    internal fun dropParts(parts: List<PhoneTask.DropEffects.Part>): String? {
        if (parts.isEmpty()) return null
        val started = parts.filter { it.started == true }.map { it.key }
        val planned = parts.filter { it.started != true }.map { it.key }
        val lines = mutableListOf<String>()
        if (planned.isNotEmpty()) lines += PhoneMessages.phoneRecordDropPartsPlanned(count = planned.size, keys = planned.joinToString(", "))
        if (started.isNotEmpty()) lines += PhoneMessages.phoneRecordDropPartsStarted(count = started.size, keys = started.joinToString(", "))
        return lines.joinToString(" ")
    }

    // MARK: A card's browser strip

    /**
     * INF-4578 piece 2: when a card's browser strip reads its task's record again for who is driving. The request stays
     * up while the captain holds its page on the computer, so the strip must follow the take and the return, which the
     * Mac notes on the record and so moves the board row's `updatedAt`, as well as the crewmate's turn, which moves its
     * `activity`; a row with neither moved reads nothing again.
     */
    fun browserLineRead(task: PhoneTask?): String = "${task?.activity ?: ""}|${task?.updatedAt?.toString() ?: ""}"

    // MARK: The Crewmate tab

    enum class CrewState(val raw: String) { working("working"), paused("paused"), waiting("waiting"), idle("idle"), closed("closed") }

    /**
     * Where the crewmate stands: its turn running, the captain holding its browser, a card of its waiting on the
     * captain, idle, or the task closed.
     */
    fun crewState(task: PhoneTask, live: PhoneCrewLive?): CrewState {
        if (task.status == "done" || task.status == "dropped") return CrewState.closed
        if (task.browser?.state == "open" && task.browser.control == "captain") return CrewState.paused
        // A Stop the computer still holds keeps the line on Working, its button saying Stopping, as the Mac's does.
        if (task.activity == "running" || task.activity == "starting" || task.activity == "stopping" || live?.since != null) return CrewState.working
        if (task.waitingCardId != null || task.flags?.needsYou == true || task.captainWait == true) return CrewState.waiting
        return CrewState.idle
    }

    /** The status line's words for each state; none while the task is closed. */
    fun crewWords(state: CrewState): String? = when (state) {
        CrewState.working -> PhoneRecordWords.crewWorking
        CrewState.paused -> PhoneRecordWords.crewPaused
        CrewState.waiting -> PhoneRecordWords.crewWaiting
        CrewState.idle -> PhoneRecordWords.crewIdle
        CrewState.closed -> null
    }

    /** How long the turn has run: `42s`, `3m 05s`, `1h 07m`. */
    fun elapsed(ms: Double): String {
        val seconds = max(0L, floor(ms / 1000).toLong())
        if (seconds < 60) return PhoneMessages.phoneRecordElapsedSeconds(seconds = seconds.toString())
        val minutes = seconds / 60
        if (minutes < 60) return PhoneMessages.phoneRecordElapsedMinutes(minutes = minutes.toString(), seconds = (seconds % 60).toString().padStart(2, '0'))
        return PhoneMessages.phoneRecordElapsedHours(hours = (minutes / 60).toString(), minutes = (minutes % 60).toString().padStart(2, '0'))
    }

    /** The status with another reason beside its word, as the iPhone's `Status.with(reason:)`. */
    internal fun PhoneTaskFacts.Status.with(reason: String): PhoneTaskFacts.Status =
        if (reason == this.reason) this else copy(reason = reason)
}
