package com.getinfinitary.kit

import kotlin.math.max

/**
 * INF-1926: the desktop crew summary's facts for one task, in its words: `taskFactsOf` (src/shared/taskFacts.ts) with
 * its status from `taskStatusOf` (src/shared/taskPresentation.ts), its checks from src/shared/checkSnapshot.ts and
 * checksSpan.ts, and its plan from src/shared/taskPlan.ts. PhoneTaskFactsTest replays the desktop's own readings,
 * recorded by scripts/generate-phone-scene.ts, against this port.
 *
 * `unreadable`: the record's read failed, so the summary reads the board row as a record with no rows, as the desktop does.
 */
class PhoneTaskFacts(task: PhoneTask, modelName: (String) -> String, unreadable: Boolean = false) {
    data class Status(
        /** backlog, queued, starting, working, idle, interrupted, waiting, done or dropped. */
        val mark: String,
        val word: String,
        val reason: String,
        /** Its computer is out of reach: the mark keeps its shape in warn. */
        val outOfReach: Boolean,
        /** Working that is a background wait: checks, job or batch. */
        val wait: String?,
        /** When the one task it stands idle on was recorded. */
        val since: Double?,
        val waitsOn: List<String>?,
    ) {
        val label: String get() = if (reason.isEmpty()) word else "$word · $reason"
    }

    data class Now(val text: String, val at: Double)
    data class Change(val noun: String, val label: String?, val url: String?)
    data class Span(val startedAt: Double, val finishedAt: Double?, val joint: String)

    /** A fact cell's state dot (src/shared/factDot.ts): ok, warn, failed, running or idle. */
    data class Checks(
        val problem: String?,
        val dot: String,
        val words: String,
        /** The checks as one state (`running`, `passed`, `failed`), the summary's (INF-2528); `words` carries the counts. */
        val state: String,
        val at: Double?,
        val span: Span?,
    ) {
        /** The words with how long the checks have run or took: `running for 15m`, `passed in 14m`. */
        fun spanWords(now: Double): String = withSpan(words, now)
        /** The one state with how long the checks have run or took, as the summary's footer says it (INF-2528). */
        fun stateWords(now: Double): String = withSpan(state, now)
        private fun withSpan(words: String, now: Double): String {
            val span = span ?: return words
            val duration = checksDuration((span.finishedAt ?: now) - span.startedAt)
            return when (span.joint) {
                "for" -> PhoneMessages.phoneChecksForDuration(duration = duration, words = words)
                "in" -> PhoneMessages.phoneChecksInDuration(duration = duration, words = words)
                else -> PhoneMessages.phoneChecksAfterDuration(duration = duration, words = words)
            }
        }
    }

    data class Review(val dot: String, val words: String)
    data class Delivery(val change: Change?, val checks: Checks?, val review: Review?)

    val key: String = task.key
    val status: Status = status(task)
    val title: String = task.title
    /** The record has answered: before it does, the Now row is held open, blank, and no plan is drawn. */
    val read: Boolean = unreadable || task.activityLog != null
    val now: Now? = if (unreadable) null else task.activityLog?.let { now(it, task.said) }
    val plan: PhoneTask.Plan? = if (read) task.plan else null
    val model: String? = task.model?.let(modelName)
    // The readout belongs to a model: none of it stands without one.
    val tier: String? = if (model == null) null else task.tier
    val reasoning: String? = if (model == null) null else task.reasoning?.let { levelWords[it.level] }
    val reason: String? = if (model == null) null else task.reasoning?.let(::reasoningNote)
    val delivery: Delivery? = delivery(task)
    /** Its priority in words (the Mac's `taskPriorityWords`), null at normal; unlike the mark, closed work keeps it. */
    val priority: String? = PhoneTaskList.Priority.of(task.priority)?.word

    data class CheckSummary(val overall: String, val words: String, val dot: String, val problem: String?)
    data class PlanCounts(val done: Int, val total: Int, val skipped: Int, val current: String?)

    /** One dot on the summary's plan line: an item, or a counted fold of finished or later items. */
    data class PlanNode(val label: String, val short: String, val state: String, val group: Int?)

    companion object {
        // MARK: Status

        internal val statusWords: Map<String, String>
            get() = mapOf(
                "backlog" to PhoneMessages.phoneTaskFactsStatusBacklog(), "queued" to PhoneMessages.phoneTaskFactsStatusQueued(),
                "starting" to PhoneMessages.phoneTaskFactsStatusStarting(), "working" to PhoneMessages.phoneTaskFactsStatusWorking(),
                "idle" to PhoneMessages.phoneTaskFactsStatusIdle(), "interrupted" to PhoneMessages.phoneTaskFactsStatusInterrupted(),
                "waiting" to PhoneMessages.phoneTaskFactsStatusWaiting(), "done" to PhoneMessages.phoneTaskFactsStatusDone(),
                "dropped" to PhoneMessages.phoneTaskFactsStatusDropped(),
            )

        internal val postureWords: Map<String, String>
            get() = mapOf(
                "turn" to PhoneMessages.phoneTaskFactsStatusWorking(), "job" to PhoneMessages.phoneTaskFactsPostureJob(),
                "checks" to PhoneMessages.phoneTaskFactsPostureChecks(), "guidance" to PhoneMessages.phoneTaskFactsPostureGuidance(),
                "settlement" to PhoneMessages.phoneTaskFactsPostureSettlement(),
                "timed-wait" to PhoneMessages.phoneTaskFactsPostureTimedWait(), "captain" to PhoneMessages.phoneTaskFactsPostureCaptain(),
                "inactive" to PhoneMessages.phoneTaskFactsPostureInactive(), "access" to PhoneMessages.phoneTaskFactsPostureAccess(),
                "dependency" to PhoneMessages.phoneTaskFactsBlockedByAnother(),
                "unobserved" to PhoneMessages.phoneTaskFactsPostureUnobserved(),
            )

        /**
         * The words of a wait only someone outside, or the captain's own put-off, ends; they outrank the reason's words,
         * in the order the Mac's `workPostureLabel` (src/shared/workPosture.ts) reads them.
         */
        internal fun restWords(posture: PhoneTask.WorkPosture): String? {
            if (posture.maintainers == true) return PhoneMessages.taskPostureMaintainers()
            if (posture.putOff == "event" && posture.outside != null) return PhoneMessages.taskPosturePutOffEvent(source = posture.outside)
            if (posture.putOff == "date") return PhoneMessages.taskPosturePutOffDate()
            if (posture.putOff == "word") return PhoneMessages.taskPosturePutOffWord()
            posture.review?.let { review ->
                if (review.state == "changes") {
                    return review.who?.let { PhoneMessages.taskPostureChangesRequested(who = it) }
                        ?: PhoneMessages.taskPostureChangesRequestedUnnamed()
                }
                return review.who?.let { PhoneMessages.taskPostureReview(who = it) } ?: PhoneMessages.taskPostureReviewUnnamed()
            }
            posture.outside?.let { return PhoneMessages.taskPostureWaitingFor(who = it) }
            return null
        }

        /** The Mac's `AT_PROVIDER_WORDS` (src/shared/workPosture.ts), which outrank the reason's words. */
        internal val atProviderWords: Map<String, String>
            get() = mapOf("retrying" to PhoneMessages.phoneTaskFactsProviderRetrying(), "stuck" to PhoneMessages.phoneTaskFactsProviderStuck())

        /** The Mac's `formatDurationShort` (src/shared/quotaSignals.ts): whole minutes as 2d 3h, 1h 35m or 4m. */
        internal fun durationShort(ms: Double): String = PhoneFormats.durationShort(ms)

        /** `followParts` false reads a parent's own status, as its record's bar does (`recordBarOf`). */
        fun status(task: PhoneTask, now: Double = System.currentTimeMillis().toDouble(), followParts: Boolean = true): Status {
            fun reading(mark: String, reason: String, outOfReach: Boolean = false, wait: String? = null,
                        since: Double? = null, waitsOn: List<String>? = null): Status {
                val word = statusWords[mark] ?: mark
                return Status(mark, word, if (reason == word) "" else reason, outOfReach, wait, since, waitsOn)
            }
            // Its computer being updated reads updating whatever its reach, as on the Mac (`computer-updating.md`).
            val place = task.place
            val updating = place?.reach != null && place.updating == true
            val connecting = place?.reach == "connecting"
            val away = if (place?.reach != null && (place.reach != "in-reach" || updating)) place.name?.takeIf { it.isNotEmpty() } else null
            val awayWords = when {
                updating -> PhoneMessages.phoneTaskFactsAwayUpdating(computer = away ?: "")
                connecting -> PhoneMessages.phoneTaskFactsAwayConnecting(computer = away ?: "")
                place?.noNewWork == true -> PhoneMessages.phoneTaskFactsAwayNoNewWork(computer = away ?: "")
                else -> PhoneMessages.phoneTaskFactsAwayOutOfReach(computer = away ?: "")
            }
            // Updating and connecting keep the mark as it was: only out of reach draws it in warn.
            fun awayReading(mark: String, reason: String?): Status = reading(mark, reason ?: awayWords, outOfReach = !connecting && !updating)
            val onRequest = task.startPolicy == "on-request"
            if (task.status == "done") {
                return reading("done", task.requiredAction?.result ?: (if (task.closedReason == "answered") PhoneMessages.phoneTaskFactsClosedAnswered() else ""))
            }
            if (task.status == "dropped") {
                return reading("dropped", task.requiredAction?.result ?: (if (task.closedReason == "failed") PhoneMessages.phoneTaskFactsClosedFailed() else ""))
            }
            task.requiredAction?.let { required ->
                return reading("waiting", if (required.state == "blocked") PhoneMessages.phoneTaskFactsWaitingPrerequisites() else "")
            }
            // A note's answer waits on the captain, with how long (`answerWaitWords`, src/shared/cardLeave.ts).
            if (task.answerNoteId != null) {
                val since = task.answerSince ?: return reading("waiting", PhoneMessages.phoneTaskFactsAnswerReady())
                return reading("waiting", PhoneMessages.phoneTaskFactsAnswerReadyWaiting(duration = durationShort(max(0.0, now - since))), since = since)
            }
            if (task.waitingCardId != null) {
                return reading("waiting", if (task.waitingCardMerges == true) PhoneMessages.phoneTaskFactsWaitingMerge() else PhoneMessages.phoneTaskFactsDecisionReady())
            }
            if (task.startAttempt?.phase == "preparing" || task.startAttempt?.phase == "checking" ||
                (task.status == "active" && task.activity == "starting")) {
                return reading("starting", "")
            }
            // Started work back in the backlog (INF-2062): Backlog, marked started, since it went.
            if (task.status == "active" && task.backlogSince != null) {
                return reading("backlog", PhoneMessages.phoneTaskFactsStartedInBacklog(), since = task.backlogSince)
            }
            if (task.startNotice != null && (task.status == "open" || task.status == "active")) {
                return reading(if (onRequest) "backlog" else "queued", PhoneMessages.phoneTaskFactsCouldNotStart())
            }
            // The first mate has it, as on the Mac (`taskStatusOf`): Working, though no crewmate holds it.
            if (task.status == "open" && task.firstmate == "handed") return reading("working", PhoneMessages.taskStatusWithFirstmate())
            if (task.status == "open") {
                // A backlog parent reads its open parts' most pressing word, its own reason beside it (INF-6805 piece 2).
                val mark = (if (followParts) task.partsStatus else null) ?: (if (onRequest) "backlog" else "queued")
                task.queueWait?.let { return reading(mark, it.line) }
                val parts = task.children?.total ?: 0
                val holds = when {
                    task.flags?.blocked == true -> PhoneMessages.phoneTaskFactsBlockedByAnother()
                    task.flags?.held == true -> PhoneMessages.phoneTaskFactsHeld()
                    parts > 0 -> PhoneMessages.phoneTaskFactsPartsDoWork(count = parts)
                    else -> null
                }
                if (away != null) return awayReading(mark, holds)
                return reading(mark, holds ?: if (onRequest) {
                    if (task.firstmate == "assigned") PhoneMessages.taskStatusFirstmateOnStart() else PhoneMessages.phoneTaskFactsStartsOnStart()
                } else PhoneMessages.phoneTaskFactsStartsWhenReady())
            }
            val waits = task.blockedBy
            val dependency = task.workPosture?.reason == "dependency" && waits.isNotEmpty()
            val running = task.activity == "running" || task.activity == "starting"
            val reason = if (dependency) dependencyWaitWords(waits) else task.workPosture?.let { posture ->
                restWords(posture) ?: if (posture.reason == "checks" && posture.batch != null) PhoneMessages.phoneTaskFactsWaitingBatchCheck()
                else posture.atProvider?.let { atProviderWords[it] }
                    ?: (if (posture.crashHeld == true) PhoneMessages.taskPostureCrashHeld() else null)
                    ?: postureWords[posture.reason] ?: ""
            } ?: when {
                running -> PhoneMessages.phoneTaskFactsStatusWorking()
                task.activity == "interrupted" -> PhoneMessages.phoneTaskFactsWorkInterrupted()
                else -> PhoneMessages.phoneTaskFactsPostureInactive()
            }
            if (task.workPosture?.state == "active" || (task.workPosture == null && running)) {
                if (away != null) return awayReading("working", null)
                val wait = if (task.workPosture?.state == "active") task.workPosture.reason else null
                if (wait == "checks" && task.workPosture?.batch != null) return reading("working", reason, wait = "batch")
                return if (wait == "checks" || wait == "job") reading("working", reason, wait = wait) else reading("working", reason)
            }
            if (task.activity == "interrupted") return reading("interrupted", reason)
            if (away != null) return awayReading("idle", null)
            if (!dependency) return reading("idle", reason)
            val since = if (waits.size == 1) task.blockedSince?.get(waits[0]) else null
            return reading("idle", reason, since = since, waitsOn = waits)
        }

        fun dependencyWaitWords(blockedBy: List<String>): String =
            if (blockedBy.size == 1) PhoneMessages.phoneTaskFactsWaitingOnKey(key = blockedBy[0])
            else PhoneMessages.phoneTaskFactsWaitingOnTasks(count = blockedBy.size)

        // MARK: Now

        /** The rows a crewmate's own work writes, and the rows the app writes to it, which never stand as its Now. */
        internal val doingKinds = setOf("progress", "report", "card_raised", "pr_opened", "ci")
        internal val sentKinds = setOf("steered", "compacted")

        /** The crewmate's own newest doing: its newest own row of `doingKinds`, its last sentence or its newest action. */
        fun now(log: List<PhoneTask.ActivityRow>, said: PhoneTask.ActionLine?): Now? {
            val own = log.filter { it.from == null }
            var newest = own.lastOrNull { it.kind in doingKinds }?.let { Now(it.text, it.at) }
            val actions = own.flatMap { it.actions.orEmpty() }
            for (doing in actions + listOfNotNull(said)) {
                if (newest == null || doing.at > newest.at) newest = Now(doing.text, doing.at)
            }
            if (newest != null) return newest
            return own.lastOrNull { it.kind !in sentKinds }?.let { Now(it.text, it.at) }
        }

        // MARK: Delivery

        internal val checksDot = mapOf("green" to "ok", "merged" to "ok", "red" to "failed", "pending" to "running", "no-pr" to "idle")
        internal val checkWords: Map<String, String>
            get() = mapOf(
                "green" to PhoneMessages.phoneChecksPassed(), "red" to PhoneMessages.phoneChecksFailed(),
                "pending" to PhoneMessages.phoneChecksRunning(), "no-pr" to PhoneMessages.phoneTaskFactsChecksNoPull(),
                "merged" to PhoneMessages.phoneTaskFactsChecksMergedOutside(),
            )
        internal val runDot = mapOf("running" to "running", "passed" to "ok", "failed" to "failed", "cancelled" to "idle")
        internal val runWords: Map<String, String>
            get() = mapOf(
                "running" to PhoneMessages.phoneChecksRunning(), "passed" to PhoneMessages.phoneChecksPassed(),
                "failed" to PhoneMessages.phoneChecksFailed(), "cancelled" to PhoneMessages.phoneChecksCancelled(),
            )
        internal val reviewDot = mapOf("pass" to "ok", "findings" to "warn", "blocked" to "failed")
        internal val reviewWords: Map<String, String>
            get() = mapOf(
                "pass" to PhoneMessages.phoneChecksPassed(), "findings" to PhoneMessages.phoneReviewFindings(),
                "blocked" to PhoneMessages.phoneReviewBlocked(),
            )
        internal val notReadWords: String get() = PhoneMessages.phoneTaskFactsChecksNotRead()

        /** The change and its checks while the work is live, and a review's verdict whether or not it is. */
        fun delivery(task: PhoneTask): Delivery? {
            val facts = task.delivery ?: return null
            val live = task.status != "done" && task.status != "dropped"
            val change = if (live) change(facts) else null
            val ci = facts.ci ?: "no-pr"
            val observed = currentCheckSummary(facts)
            var checks: Checks? = null
            val run = facts.runChecks
            if (live && (observed != null || change != null || ci != "no-pr")) {
                val ciWords = if (ci == "no-pr") notReadWords else checkWords[ci] ?: ci
                checks = Checks(
                    observed?.problem, observed?.dot ?: checksDot[ci] ?: "idle", observed?.words ?: ciWords,
                    currentCheckState(facts) ?: ciWords, facts.ciAt, checksSpan(facts),
                )
            } else if (live && run != null) {
                val words = runWords[run.state] ?: run.state
                checks = Checks(null, runDot[run.state] ?: "idle", words, words, run.at, runChecksSpan(run))
            }
            val review = facts.reviewVerdict?.let { verdict ->
                Review(
                    reviewDot[verdict] ?: "idle",
                    facts.reviewRisk?.let { PhoneMessages.phoneReviewWithRisk(risk = it, words = reviewWords[verdict] ?: verdict) }
                        ?: reviewWords[verdict] ?: verdict,
                )
            }
            return if (change != null || checks != null || review != null) Delivery(change, checks, review) else null
        }

        /** The task's change where the project lives: its label (`#N`, or the branch), its page and its noun. */
        fun change(facts: PhoneTask.Delivery): Change? {
            val number = facts.prNumber?.takeIf { it != 0 }
            val label = facts.changeLabel ?: number?.let { "#$it" }
            if (facts.prUrl == null && label == null) return null
            val noun = if (number != null || label?.startsWith("#") == true) PhoneMessages.phoneTaskFactsChangePull() else PhoneMessages.phoneTaskFactsChangeBranch()
            return Change(noun, label, facts.prUrl)
        }

        internal val checkStateWords: Map<String, String>
            get() = mapOf(
                "success" to PhoneMessages.phoneChecksPassed(), "failure" to PhoneMessages.phoneChecksFailed(),
                "error" to PhoneMessages.phoneChecksError(), "cancelled" to PhoneMessages.phoneChecksCancelled(),
                "timed_out" to PhoneMessages.phoneTaskFactsCheckTimedOut(), "action_required" to PhoneMessages.phoneTaskFactsCheckNeedsDecision(),
                "startup_failure" to PhoneMessages.phoneTaskFactsCheckDidNotStart(), "stale" to PhoneMessages.phoneTaskFactsCheckOutOfDate(),
                "skipped" to PhoneMessages.phoneChecksSkipped(), "neutral" to PhoneMessages.phoneChecksNeutral(),
                "pending" to PhoneMessages.phoneChecksRunning(),
            )
        internal val redStates = setOf("failure", "error", "cancelled", "timed_out", "action_required", "startup_failure", "stale")

        /** One reading of a version's checks in the merge card's words: each state's count, in the order first seen. */
        fun checkSummary(reading: PhoneTask.Delivery.CheckSnapshot): CheckSummary {
            val incomplete = reading.complete == false || reading.problem != null
            val unknownWords = reading.problem?.let { PhoneMessages.phoneTaskFactsChecksUnreadableWhy(problem = it) } ?: PhoneMessages.phoneTaskFactsChecksIncomplete()
            if (reading.items.isEmpty()) {
                val absent = reading.absenceDeclared == true && !incomplete
                return CheckSummary(
                    if (absent) "none" else "pending",
                    if (absent) PhoneMessages.phoneTaskFactsChecksNone() else if (incomplete) unknownWords else PhoneMessages.phoneTaskFactsChecksNoneReported(),
                    if (absent) "idle" else if (reading.problem != null) "warn" else "running", reading.problem,
                )
            }
            // A check a person must start says so, and so does one its project allows to fail;
            // every other check says its state.
            // The batch check waiting in line is counted apart, ahead of the change's own checks,
            // so its marker never reads as a check running (`checkSnapshotSummary`, INF-11418).
            val waiting = reading.items.any { it.name == BATCH_CHECK && it.state == "pending" }
            val counts = LinkedHashMap<String, Int>()
            for (check in reading.items) {
                if (waiting && check.name == BATCH_CHECK) continue
                val word = when {
                    check.manual == true -> PhoneMessages.phoneChecksWaitingToStart()
                    check.failureAllowed == true -> PhoneMessages.phoneChecksAllowedToFail()
                    else -> checkStateWords[check.state] ?: check.state
                }
                counts[word] = (counts[word] ?: 0) + 1
            }
            val words = ((if (waiting) listOf(PhoneMessages.taskChecksWaitingForBatch()) else emptyList()) +
                counts.entries.map { (word, count) ->
                    if (reading.items.size == 1) word else PhoneMessages.phoneChecksCounted(count = count, word = word)
                }).joinToString(" · ") + if (incomplete) " · $unknownWords" else ""
            if (reading.items.any { it.state in redStates }) return CheckSummary("red", words, "failed", reading.problem)
            if (incomplete || reading.items.any { it.state == "pending" }) {
                val dot = if (reading.problem != null) "warn" else if (!incomplete && waitsOnlyForBatch(reading)) "idle" else "running"
                return CheckSummary("pending", words, dot, reading.problem)
            }
            // A check a person must start holds; a finished neutral one does not (`checkSnapshotSummary`).
            if (reading.items.any { it.manual == true }) return CheckSummary("pending", words, "warn", null)
            // Only skipped checks: none has run yet, so it waits as an empty reading does (INF-3915).
            if (noCheckRan(reading) && reading.absenceDeclared != true) return CheckSummary("pending", words, "running", null)
            return CheckSummary("green", words, "ok", null)
        }

        /**
         * The checks as one state, as the summary says them (`checkSnapshotState`, INF-2528): `running`, `passed`,
         * `failed`. The counts and a refusal's reason are the task record's (`checkSummary`).
         */
        fun checkState(reading: PhoneTask.Delivery.CheckSnapshot): String {
            val summary = checkSummary(reading)
            if (summary.overall == "red") return PhoneMessages.phoneChecksFailed()
            if (reading.problem != null) return PhoneMessages.phoneTaskFactsChecksUnreadable()
            if (reading.items.isEmpty()) return summary.words
            // Only skipped checks never read passed, even once declared (INF-3915).
            if (noCheckRan(reading) && reading.complete != false) return PhoneMessages.phoneChecksSkipped()
            if (summary.overall == "green") return PhoneMessages.phoneChecksPassed()
            if (reading.complete != false && waitsOnlyForBatch(reading)) return PhoneMessages.taskChecksWaitingForBatch()
            if (reading.items.any { it.state == "pending" }) return PhoneMessages.phoneChecksRunning()
            if (reading.complete == false) return PhoneMessages.phoneTaskFactsChecksIncomplete()
            return PhoneMessages.phoneChecksWaitingToStart()
        }

        /** The app's own batch check, which says where the change stands in its batch (`BATCH_CHECK`). */
        internal const val BATCH_CHECK = "infinitary/queue"

        /** The batch check is the reading's only check still running: the change waits for its batch (`waitsOnlyForBatch`). */
        internal fun waitsOnlyForBatch(reading: PhoneTask.Delivery.CheckSnapshot): Boolean {
            val pending = reading.items.filter { it.state == "pending" }
            return pending.isNotEmpty() && pending.all { it.name == BATCH_CHECK }
        }

        /** No check that ran: none at all, or only skipped ones (`noCheckRan`, INF-3915). */
        internal fun noCheckRan(reading: PhoneTask.Delivery.CheckSnapshot): Boolean = reading.items.all { it.state == "skipped" }

        /** The reading for the change's current version; one of an earlier version says so. */
        fun currentCheckSummary(delivery: PhoneTask.Delivery): CheckSummary? {
            val reading = delivery.checks ?: return null
            if (delivery.headSha != null && delivery.headSha != reading.headSha) {
                return CheckSummary("pending", PhoneMessages.phoneTaskFactsChecksOtherVersion(), "idle", null)
            }
            return checkSummary(reading)
        }

        /**
         * The checks as one state for the change's current version (`currentCheckState`, INF-2538): a reading of another
         * version says so, as `currentCheckSummary` does, never that version's result.
         */
        fun currentCheckState(delivery: PhoneTask.Delivery): String? {
            val reading = delivery.checks ?: return null
            if (delivery.headSha != null && delivery.headSha != reading.headSha) return PhoneMessages.phoneTaskFactsChecksOtherVersion()
            return checkState(reading)
        }

        /** How long the checks have run or took, by the host's own times; none for a reading of another version. */
        fun checksSpan(delivery: PhoneTask.Delivery): Span? {
            val checks = delivery.checks
            if (checks != null && delivery.headSha != null && checks.headSha != delivery.headSha) return null
            if (checks?.problem != null) return null
            val startedAt = delivery.ciStartedAt ?: return null
            // The span times the change's own checks, never the batch check's wait (`checksSpanOf`).
            val ci = checks?.let { checkSummary(it.copy(items = it.items.filter { item -> item.name != BATCH_CHECK })).overall } ?: delivery.ci
            if (ci == "pending") return Span(startedAt, null, "for")
            val finishedAt = delivery.ciFinishedAt ?: return null
            if (ci == "green") return Span(startedAt, finishedAt, "in")
            if (ci == "red") return Span(startedAt, finishedAt, "after")
            return null
        }

        fun runChecksSpan(run: PhoneTask.Delivery.RunChecks): Span? {
            val startedAt = run.startedAt ?: return null
            if (run.state == "running") return Span(startedAt, null, "for")
            val finishedAt = run.finishedAt ?: return null
            return Span(startedAt, finishedAt, if (run.state == "passed") "in" else "after")
        }

        /** `under 1m`, `15m`, `1h 05m`. */
        fun checksDuration(ms: Double): String = PhoneFormats.checksDuration(ms)

        /** `just now` or `5m ago`, after the checks' duration. */
        fun checksFinishedAgo(finishedAt: Double, now: Double): String {
            val age = relativeAge(finishedAt, max(now, finishedAt))
            return if (age == "now") PhoneMessages.phoneTaskFactsChecksJustNow() else PhoneMessages.phoneTaskFactsChecksAgo(age = age)
        }

        /** A short age beside a fact, as the feed writes it: `now`, `5m`, `2h`, `3d`. */
        fun relativeAge(at: Double, now: Double): String = PhoneFormats.relativeAge(at, now)

        // MARK: Model

        internal val levelWords: Map<String, String>
            get() = mapOf(
                "off" to PhoneMessages.phoneTaskFactsLevelNone(), "minimal" to PhoneMessages.phoneTaskFactsLevelMinimal(),
                "low" to PhoneMessages.phoneTaskFactsLevelLow(), "medium" to PhoneMessages.phoneTaskFactsLevelMedium(),
                "high" to PhoneMessages.phoneTaskFactsLevelHigh(), "xhigh" to PhoneMessages.phoneTaskFactsLevelExtraHigh(),
                "max" to PhoneMessages.phoneTaskFactsLevelMax(), "default" to PhoneMessages.phoneTaskFactsLevelModelDefault(),
            )

        internal fun reasoningNote(reasoning: PhoneTask.Reasoning): String? {
            if (reasoning.lower == "quick") return PhoneMessages.phoneTaskFactsReasoningQuick()
            if (reasoning.lower == "capped") return PhoneMessages.phoneTaskFactsReasoningCapped()
            return null
        }

        // MARK: Plan

        /** Past this many items the finished ones fold into one counted dot; the line holds at most `planLineMax` dots. */
        internal const val planFoldPast = 8
        internal const val planLineMax = 12

        /** "2 of 4" counts finished items against those not skipped; the current item is the first marked current. */
        fun planCounts(items: List<PhoneTask.Plan.Item>): PlanCounts {
            val done = items.count { it.state == "done" }
            val skipped = items.count { it.state == "skipped" }
            return PlanCounts(done, items.size - skipped, skipped, items.firstOrNull { it.state == "current" }?.label)
        }

        /** The finished items before the last finished one, once the plan is long enough to fold them, and the rest. */
        fun <T> foldPlan(items: List<T>, state: (T) -> String): Pair<List<T>, List<T>>? {
            if (items.size <= planFoldPast) return null
            val lastDone = items.indexOfLast { state(it) == "done" }
            val hides = items.indices.map { state(items[it]) == "done" && it < lastDone }
            val folded = items.indices.filter { hides[it] }.map { items[it] }
            if (folded.size < 2) return null
            return folded to items.indices.filter { !hides[it] }.map { items[it] }
        }

        /** The dots a line shows and the later ones that fold into its last counted dot. */
        fun <T> clipPlanLine(nodes: List<T>, state: (T) -> String): Pair<List<T>, List<T>>? {
            if (nodes.size <= planLineMax) return null
            val current = nodes.indexOfFirst { state(it) == "current" }
            val keep = max(planLineMax - 1, current + 1)
            if (nodes.size - keep < 2) return null
            return nodes.subList(0, keep) to nodes.subList(keep, nodes.size)
        }

        /**
         * The summary's plan line (TaskFacts.tsx `PlanDots`): finished items fold past eight, and past twelve dots the
         * items after the current one fold into one last dot.
         */
        fun planNodes(items: List<PhoneTask.Plan.Item>): List<PlanNode> {
            val nodes = items.map { PlanNode(it.label, it.short ?: it.label, it.state, null) }
            val unclipped = foldPlan(nodes) { it.state }?.let { (folded, rest) ->
                listOf(PlanNode(folded.joinToString(", ") { it.label }, "${folded.size} done", "done", folded.size)) + rest
            } ?: nodes
            val (shown, later) = clipPlanLine(unclipped) { it.state } ?: return unclipped
            return shown + PlanNode(later.joinToString(", ") { it.label }, "${later.size} more",
                if (later.all { it.state == "done" }) "done" else "next", later.size)
        }
    }
}
