package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement

// The computer's task board and record, read as the iPhone kit's PhoneWork.swift reads them. Each type reads from the
// JSON the computer sent with `read`, refusing a value missing what the iPhone requires (PhoneError.InvalidReply), and
// `home` is the Mac's name, for the saved lines in its own words (`PhoneWords.line`). Fields the iPhone leaves with the
// Mac are left there too; the ones it keeps whole (a card row's files, a line's pictures) stay as `JsonElement`.

data class PhoneLastTurn(
    val you: String,
    val reply: Reply?,
    /** INF-1771: the round before the newest, absent from an older Mac and null before a second message. */
    val previous: PhoneLastRound?,
    /** The message's id, which a take back names (docs/task-capture.md, "Taking back a message"); absent from an older computer. */
    val askId: String? = null,
    /** When the computer accepted the message, in ms since the epoch: the take-back minute runs from it. */
    val sentAt: Double? = null,
    /** The captain took the message back. */
    val takenBack: Boolean? = null,
    /** With `files`: what the captain typed, without the previews `you` holds for the first mate (`sent-files`). */
    val words: String? = null,
    val files: List<PhoneSentFile>? = null,
) {
    data class Reply(
        val text: String,
        val problem: Boolean?,
        /** INF-1517: `completed` lets the line fade after its reading time; anything else stays (docs/composer.md). */
        val eligibility: String?,
        /** The closing words as written, line breaks kept, when they differ from `text`. */
        val words: String?,
        /**
         * The captain took the message back before any turn read it: the phone words the line itself
         * (`shellLastTurnRevertedUnread`); `text` keeps the same words in English for a reader that words nothing.
         */
        val withdrawn: Boolean? = null,
    ) {
        /** The line as the phone shows it: its own words for a message withdrawn unread. */
        val shown: String get() = if (withdrawn == true) PhoneMessages.shellLastTurnRevertedUnread() else text

        companion object {
            fun read(value: JsonElement): Reply {
                val f = PhoneFields.of(value)
                return Reply(f.string("text"), f.boolOr("problem"), f.stringOr("eligibility"), f.stringOr("words"), f.boolOr("withdrawn"))
            }
        }
    }

    /** This newest round as the older one, once a newer message is sent. */
    val round: PhoneLastRound
        get() = PhoneLastRound(you, reply, askId, sentAt, takenBack, words, files)

    companion object {
        fun read(value: JsonElement): PhoneLastTurn {
            val f = PhoneFields.of(value)
            return PhoneLastTurn(
                f.string("you"), f.objOr("reply", Reply::read), f.objOr("previous", PhoneLastRound::read),
                f.stringOr("askId"), f.doubleOr("sentAt"), f.boolOr("takenBack"), f.stringOr("words"),
                f.listOr("files", PhoneSentFile::read),
            )
        }
    }
}

/** One round of the last turn: a message of the captain's and the reply line kept beside it. */
data class PhoneLastRound(
    val you: String,
    val reply: PhoneLastTurn.Reply?,
    val askId: String? = null,
    val sentAt: Double? = null,
    val takenBack: Boolean? = null,
    val words: String? = null,
    val files: List<PhoneSentFile>? = null,
) {
    /** The strip's line for the message, by the Conversation's rule (`PhoneConversationRound.cue`). */
    val cue: String get() = PhoneConversationRound.cueOf(words ?: you, files.orEmpty())

    companion object {
        fun read(value: JsonElement): PhoneLastRound {
            val f = PhoneFields.of(value)
            return PhoneLastRound(
                f.string("you"), f.objOr("reply", PhoneLastTurn.Reply::read), f.stringOr("askId"), f.doubleOr("sentAt"),
                f.boolOr("takenBack"), f.stringOr("words"), f.listOr("files", PhoneSentFile::read),
            )
        }
    }
}

data class PhoneMove(val ok: Boolean, val text: String?) {
    companion object {
        fun read(value: JsonElement): PhoneMove {
            val f = PhoneFields.of(value)
            return PhoneMove(f.bool("ok"), f.stringOr("text"))
        }
    }
}

/** The Mac owns state, allowed moves and timeline wording. Unknown fields stay with the Mac. */
data class PhoneTask(
    val id: String,
    val key: String,
    val projectId: String,
    val parentId: String?,
    val kind: String,
    val title: String,
    val status: String,
    val createdAt: Double,
    /**
     * When the Mac last wrote the task, a note on its record included: the take and the return of its browser each note
     * it, so the row moves with them (`PhoneRecord.browserLineRead`). Absent from an older Mac's rows.
     */
    val updatedAt: Double? = null,
    val startPolicy: String? = null,
    /**
     * The home's dated start-wait line, shared with its first mate and desktop views. Absent while a start attempt
     * stands, as the host leaves it out then (`taskProtocol.ts`); the start intent's fold clears it the same way.
     */
    val queueWait: QueueWait? = null,
    val startAttempt: StartAttempt? = null,
    val requiredAction: RequiredAction? = null,
    val activity: String? = null,
    val tier: String? = null,
    val executionDeviceId: String? = null,
    val reviewOf: String? = null,
    val program: Boolean? = null,
    val workPosture: WorkPosture? = null,
    val goal: String? = null,
    val startedAt: Double? = null,
    val moves: Map<String, PhoneMove>? = null,
    val outcomeSummary: String? = null,
    val waitingCardId: String? = null,
    val answerNoteId: String? = null,
    val answerSince: Double? = null,
    val assignee: String? = null,
    val modelLabel: String? = null,
    val brief: String? = null,
    val outcome: String? = null,
    val problem: String? = null,
    val events: List<Event>? = null,
    val intent: Intent? = null,
    val plan: Plan? = null,
    val place: Place? = null,
    val blockedBy: List<String> = emptyList(),
    /**
     * INF-1926: the rest of what the desktop's crew summary reads (src/shared/taskFacts.ts), each optional so an older
     * Mac's rows still decode: the board row's lifecycle facts, then the record's own reading (`.detail`).
     */
    val closedReason: String? = null,
    val flags: Flags? = null,
    val children: Children? = null,
    /**
     * The most pressing status among its open parts, on a backlog parent that runs no program and nothing blocks
     * (`taskViewSchema.partsStatus`): its status word follows them. Absent on every other task and from an older Mac.
     */
    val partsStatus: String? = null,
    val startNotice: StartNotice? = null,
    val waitingCardMerges: Boolean? = null,
    val blockedSince: Map<String, Double>? = null,
    val model: String? = null,
    val delivery: Delivery? = null,
    val activityLog: List<ActivityRow>? = null,
    val said: ActionLine? = null,
    val reasoning: Reasoning? = null,
    /**
     * INF-1517: a card of this task put aside on the Mac, set only by `PhoneBoard.presenting`, as the Mac's own
     * `presentTask` (src/shared/taskWaiting.ts) sets it for presentation alone.
     */
    val minimizedCardId: String? = null,
    /**
     * INF-2928 piece 1: what the Mac's Tasks rows read beyond the facts above (src/panels/now/rows.ts), each optional so
     * an older Mac's rows still decode: the order (`priority`, 0 urgent to 3 low, then `createdAt`; Done by `closedAt`),
     * the crew filing's origin and whether it is new, and started work sent back to the backlog.
     */
    val priority: Double? = null,
    val closedAt: Double? = null,
    val foundOn: String? = null,
    val filingNew: Boolean? = null,
    val backlogSince: Double? = null,
    /**
     * INF-8452: "assigned" for a task assigned to the first mate, "handed" once its start handed it over
     * (`taskViewSchema.firstmate`); null on every other task and from an older Mac.
     */
    val firstmate: String? = null,
    /** INF-3127: when the captain pinned the task to the top of Tasks; null while it is not pinned, and from an older Mac. */
    val pinnedAt: Double? = null,
    /**
     * The tags it carries, alphabetical (`taskTagViewSchema`, docs/task-tags.md); absent while it carries none, and from
     * an older Mac. The phone shows them and filters by them, and never changes them.
     */
    val tags: List<Tag>? = null,
    /**
     * INF-2935, piece 2: what the Mac's task record reads beyond the facts above (src/shared/tasks.ts
     * `taskDetailSchema`), each optional so an older Mac's record still decodes. The board row carries the first four.
     */
    val blocks: List<String>? = null,
    val replacedBy: String? = null,
    val captainWait: Boolean? = null,
    val waits: List<Wait>? = null,
    val repo: Repo? = null,
    val cards: List<CardRow>? = null,
    val runsOn: RunsOn? = null,
    val policies: Policies? = null,
    val rigor: String? = null,
    val dropEffects: DropEffects? = null,
    val closing: Closing? = null,
    val hold: Hold? = null,
    val filing: Filing? = null,
    val asks: List<Ask>? = null,
    val skippedPlanBecause: String? = null,
    val browser: Browser? = null,
    val deliverable: String? = null,
    /**
     * Its parts, each as its Tasks row reads it, in the order they were filed (`taskDetailSchema.parts`); absent on a
     * task with none, and from an older Mac. The record's attention sentence reads what its open parts are doing.
     */
    val parts: List<PhoneTask>? = null,
    /**
     * Where the task's time went, worked out by the computer at this read (`taskDetailSchema.time`), kept as sent so a
     * shape the phone cannot read leaves out only the Timeline tab; absent from a computer on an older app.
     */
    val time: JsonElement? = null,
) {
    /** `time` as the Timeline tab draws it, or null when there is none the phone can read. */
    val timeRead: PhoneTaskTime? get() = PhoneTaskTime.read(time)

    data class QueueWait(val line: String, val since: Double?) {
        companion object {
            /**
             * A wait the Mac saved with its fact reads in the phone's language, with when it began (the Mac's
             * `queueWaitOf`); an older wait, or one this catalog cannot word, keeps the line the Mac wrote.
             */
            fun read(value: JsonElement): QueueWait {
                val f = PhoneFields.of(value)
                val since = f.doubleOr("since")
                val fact = runCatching { f.objOr("said", PhoneSaid::read) }.getOrNull()
                return QueueWait(worded(f.string("line"), fact, since), since)
            }

            internal fun worded(line: String, said: PhoneSaid?, since: Double?): String {
                val wait = said?.let(PhoneWords::word) ?: return line
                if (since == null) return PhoneMessages.taskQueueWaitSinceUnrecorded(wait = wait)
                return PhoneMessages.taskQueueWaitSince(since = PhoneFormats.since(since), wait = wait)
            }
        }
    }

    data class WorkPosture(
        val state: String,
        val reason: String,
        val batch: String?,
        /** A crewmate failing at its provider: `retrying` or `stuck` (the Mac's `AT_PROVIDER_WORDS`). */
        val atProvider: String?,
        /** Held after the app stopped unexpectedly twice during its turn (the Mac's `crashHeld`). */
        val crashHeld: Boolean?,
        /** The account's typed cut-off while `access` stands on it; the record reads only its class. */
        val hold: Hold?,
        /** The watched contribution is open with another project's maintainers (the Mac's `maintainers`). */
        val maintainers: Boolean?,
        /** The kind of the captain's own put-off it rests on: `date`, `event` or `word`. */
        val putOff: String?,
        /** Who outside the captain and crew holds its next move, in their own words. */
        val outside: String?,
        /**
         * A kept merge waiting on the review its host requires (the Mac's `review`): `required` or `changes`, and who
         * it waits on, absent when the host names no one.
         */
        val review: Review?,
    ) {
        data class Hold(val `class`: String?)
        data class Review(val state: String, val who: String?)

        companion object {
            fun read(value: JsonElement): WorkPosture {
                val f = PhoneFields.of(value)
                return WorkPosture(
                    f.string("state"), f.string("reason"), f.stringOr("batch"), f.stringOr("atProvider"), f.boolOr("crashHeld"),
                    f.objOr("hold") { Hold(PhoneFields.of(it).stringOr("class")) }, f.boolOr("maintainers"), f.stringOr("putOff"),
                    f.stringOr("outside"), f.objOr("review") { val r = PhoneFields.of(it); Review(r.string("state"), r.stringOr("who")) },
                )
            }
        }
    }

    data class Flags(val blocked: Boolean, val held: Boolean, val needsYou: Boolean?)
    data class Children(val total: Int, val closed: Int)
    data class StartNotice(val reason: String)
    data class Tag(val id: String, val name: String) {
        companion object {
            fun read(value: JsonElement): Tag { val f = PhoneFields.of(value); return Tag(f.string("id"), f.string("name")) }
        }
    }

    /** A standing wait's owner fact (`taskWaitSchema`, src/shared/taskWaits.ts). */
    data class Wait(val id: String, val kind: String, val label: String, val since: Double?, val next: Next?) {
        data class Next(val kind: String, val at: Double)
    }

    data class Repo(
        val name: String,
        val branch: String?,
        /** The branch the task's work goes into when it is not the project's own; absent from an older Mac. */
        val into: String?,
    )

    /** One card the task showed, newest first: open on the stage or put aside, or closed with how it ended. */
    data class CardRow(
        val id: String,
        val kind: String,
        val title: String,
        val state: String,
        val minimized: Boolean?,
        val ending: String?,
        val at: Double,
        /** What the card holds for the Files tab, each absent when it holds none, kept as the computer sent it. */
        val files: JsonElement?,
        val pictures: JsonElement?,
        val sounds: JsonElement?,
    ) {
        companion object {
            fun read(value: JsonElement): CardRow {
                val f = PhoneFields.of(value)
                return CardRow(
                    f.string("id"), f.string("kind"), f.string("title"), f.string("state"), f.boolOr("minimized"),
                    f.stringOr("ending"), f.double("at"), f.raw("files"), f.raw("pictures"), f.raw("sounds"),
                )
            }
        }
    }

    data class RunsOn(val label: String, val source: String, val reason: String?)
    data class Policies(val delivery: Choice<String>, val autonomy: Choice<Boolean>, val rigor: Care) {
        data class Choice<Value>(val value: Value, val source: String)
        data class Care(val value: String, val source: String, val requested: String?)
    }

    /** What Drop task would affect; present only while Drop task applies. */
    data class DropEffects(val parts: List<Part>, val waiting: List<Named>, val underway: List<Named>) {
        data class Part(val key: String, val title: String, val started: Boolean?)
        data class Named(val key: String, val title: String)

        companion object {
            fun read(value: JsonElement): DropEffects {
                val f = PhoneFields.of(value)
                val named = { it: JsonElement -> val n = PhoneFields.of(it); Named(n.string("key"), n.string("title")) }
                return DropEffects(
                    f.list("parts") { val p = PhoneFields.of(it); Part(p.string("key"), p.string("title"), p.boolOr("started")) },
                    f.list("waiting", named), f.list("underway", named),
                )
            }
        }
    }

    data class Closing(val at: Double, val note: String?)
    data class Hold(val title: String, val text: String)
    data class Filing(val why: String, val originKey: String, val verdict: String?)
    data class Ask(val id: String, val at: Double, val text: String)

    /** The task's own browser on its Mac; the record reads only whether the captain holds it. */
    data class Browser(val state: String, val control: String?)

    data class StartAttempt(
        val phase: String,
        /** When the attempt was accepted, for the record's slow-start line; absent from an older Mac. */
        val since: Double?,
    )

    data class RequiredAction(val state: String?, val result: String?)

    data class Place(
        val where: String,
        val name: String?,
        val reach: String?,
        val noNewWork: Boolean?,
        /** Its computer is being updated (the Mac's `TaskPlace.updating`): it reads updating, never out of reach. */
        val updating: Boolean?,
    )

    data class Intent(val userWords: String)

    data class Plan(val items: List<Item>, val at: Double?) {
        data class Item(val label: String, val state: String, val short: String?, val since: Double?)

        companion object {
            fun read(value: JsonElement): Plan {
                val f = PhoneFields.of(value)
                return Plan(f.list("items") {
                    val i = PhoneFields.of(it)
                    Item(i.string("label"), i.string("state"), i.stringOr("short"), i.doubleOr("since"))
                }, f.doubleOr("at"))
            }
        }
    }

    /** The change where the project lives, its checks and a review's verdict (src/shared/tasks.ts `taskDeliveryViewSchema`). */
    data class Delivery(
        val prUrl: String?,
        val prNumber: Int?,
        val changeLabel: String?,
        val headSha: String?,
        val ci: String?,
        val ciAt: Double?,
        val checks: CheckSnapshot?,
        val ciStartedAt: Double?,
        val ciFinishedAt: Double?,
        val runChecks: RunChecks?,
        val reviewVerdict: String?,
        val reviewRisk: String?,
        /** How the work reaches its project (`direct-pr`, `queue-pr`, `local-only`, `in-place`). */
        val mode: String?,
        val landedMode: String?,
    ) {
        data class CheckSnapshot(
            val headSha: String,
            val items: List<Item>,
            val complete: Boolean?,
            val problem: String?,
            val absenceDeclared: Boolean?,
        ) {
            /**
             * `manual`: a check a person must start, such as a GitLab manual job; it holds (`checkItemSchema`).
             * `failureAllowed`: a neutral check that failed where its project allows it; it holds nothing.
             */
            data class Item(val name: String, val state: String, val manual: Boolean?, val failureAllowed: Boolean?)
        }

        data class RunChecks(val state: String, val startedAt: Double?, val finishedAt: Double?, val at: Double)

        companion object {
            fun read(value: JsonElement): Delivery {
                val f = PhoneFields.of(value)
                return Delivery(
                    f.stringOr("prUrl"), f.intOr("prNumber"), f.stringOr("changeLabel"), f.stringOr("headSha"), f.stringOr("ci"),
                    f.doubleOr("ciAt"),
                    f.objOr("checks") {
                        val c = PhoneFields.of(it)
                        CheckSnapshot(c.string("headSha"), c.list("items") { item ->
                            val i = PhoneFields.of(item)
                            CheckSnapshot.Item(i.string("name"), i.string("state"), i.boolOr("manual"), i.boolOr("failureAllowed"))
                        }, c.boolOr("complete"), c.stringOr("problem"), c.boolOr("absenceDeclared"))
                    },
                    f.doubleOr("ciStartedAt"), f.doubleOr("ciFinishedAt"),
                    f.objOr("runChecks") {
                        val r = PhoneFields.of(it)
                        RunChecks(r.string("state"), r.doubleOr("startedAt"), r.doubleOr("finishedAt"), r.double("at"))
                    },
                    f.stringOr("reviewVerdict"), f.stringOr("reviewRisk"), f.stringOr("mode"), f.stringOr("landedMode"),
                )
            }
        }
    }

    /** One row of the record's Activity; `from` is set on a row another task wrote. Its words are in the phone's language. */
    data class ActivityRow(
        val id: Int?,
        val at: Double,
        val kind: String,
        val text: String,
        val from: From?,
        val actions: List<ActionLine>?,
        /** The minor events folded under the row, oldest first. */
        val folded: List<Folded>?,
    ) {
        data class Folded(val at: Double, val kind: String, val text: String)
        data class From(val id: String, val key: String)

        companion object {
            /** Its words in the phone's language from the fact beside them (`PhoneWords.line`). */
            fun read(value: JsonElement, home: String? = null): ActivityRow {
                val f = PhoneFields.of(value)
                return ActivityRow(
                    f.intOr("id"), f.double("at"), f.string("kind"), PhoneWords.line(f, home),
                    f.objOr("from") { val from = PhoneFields.of(it); From(from.string("id"), from.string("key")) },
                    f.listOr("actions") { ActionLine.read(it, home) },
                    f.listOr("folded") { val line = PhoneFields.of(it); Folded(line.double("at"), line.string("kind"), PhoneWords.line(line, home)) },
                )
            }
        }
    }

    data class ActionLine(val at: Double, val text: String) {
        companion object {
            fun read(value: JsonElement, home: String? = null): ActionLine {
                val f = PhoneFields.of(value)
                return ActionLine(f.double("at"), PhoneWords.line(f, home))
            }
        }
    }

    data class Reasoning(val level: String, val lower: String?)

    data class Event(val id: Int, val at: Double, val actor: String, val kind: String, val text: String)

    val canSteer: Boolean get() = status == "active" && startedAt != null

    /**
     * The Mac's `nowGroupOf` (src/shared/nowPanel.ts) through its generated table. A note's answer, like a card put
     * aside, lists under Waiting on you whatever the task's state, as the table's minimized input does.
     */
    val group: PhoneTaskGroup?
        get() = PhoneTaskGroup.reading(
            status = status, work = kind == "work", required = requiredAction != null, waiting = waitingCardId != null,
            starting = startAttempt?.phase == "preparing" || startAttempt?.phase == "checking" || (status == "active" && activity == "starting"),
            onRequest = startPolicy == "on-request", minimized = minimizedCardId != null || answerNoteId != null,
            backlog = backlogSince != null, handed = firstmate == "handed",
        )

    val state: String
        get() {
            if (status == "done") return PhoneMessages.phoneWorkStateDone()
            if (status == "dropped") return PhoneMessages.phoneWorkStateDropped()
            if (waitingCardId != null || answerNoteId != null) return PhoneMessages.phoneWorkStateWaitingOnYou()
            if (startAttempt?.phase == "preparing" || startAttempt?.phase == "checking") return PhoneMessages.phoneWorkStateStarting()
            if (blockedBy.isNotEmpty()) return PhoneMessages.phoneWorkStateWaitingOnTask()
            // Working though no crewmate holds it, as the Mac's row and summary read a task handed to the first mate.
            if (status == "open" && firstmate == "handed") return "${PhoneMessages.phoneWorkStateWorking()} · ${PhoneMessages.taskStatusWithFirstmate()}"
            if (status == "open") return if (startPolicy == "on-request") PhoneMessages.phoneWorkStateBacklog() else PhoneMessages.phoneWorkStateQueued()
            return when (activity) {
                "running" -> PhoneMessages.phoneWorkStateWorking()
                "starting" -> PhoneMessages.phoneWorkStateStarting()
                "interrupted" -> PhoneMessages.phoneWorkStateInterrupted()
                // INF-2553: an interrupt the phone sent and its computer has not shown yet.
                "stopping" -> PhoneMessages.phoneWorkStateStopping()
                "idle" -> PhoneMessages.phoneWorkStateIdle()
                else -> PhoneMessages.phoneWorkStateNotStarted()
            }
        }

    companion object {
        fun read(value: JsonElement, home: String? = null): PhoneTask {
            val f = PhoneFields.of(value)
            return PhoneTask(
                id = f.string("id"),
                key = f.string("key"),
                projectId = f.string("projectId"),
                parentId = f.stringOr("parentId"),
                kind = f.string("kind"),
                title = f.string("title"),
                status = f.string("status"),
                createdAt = f.double("createdAt"),
                updatedAt = f.doubleOr("updatedAt"),
                startPolicy = f.stringOr("startPolicy"),
                queueWait = f.objOr("queueWait", QueueWait::read),
                startAttempt = f.objOr("startAttempt") { val s = PhoneFields.of(it); StartAttempt(s.string("phase"), s.doubleOr("since")) },
                requiredAction = f.objOr("requiredAction") { val r = PhoneFields.of(it); RequiredAction(r.stringOr("state"), r.stringOr("result")) },
                activity = f.stringOr("activity"),
                tier = f.stringOr("tier"),
                executionDeviceId = f.stringOr("executionDeviceId"),
                reviewOf = f.stringOr("reviewOf"),
                program = f.boolOr("program"),
                workPosture = f.objOr("workPosture", WorkPosture::read),
                goal = f.stringOr("goal"),
                startedAt = f.doubleOr("startedAt"),
                moves = f.mapOr("moves", PhoneMove::read),
                outcomeSummary = f.stringOr("outcomeSummary"),
                waitingCardId = f.stringOr("waitingCardId"),
                answerNoteId = f.stringOr("answerNoteId"),
                answerSince = f.doubleOr("answerSince"),
                assignee = f.stringOr("assignee"),
                modelLabel = f.stringOr("modelLabel"),
                brief = f.stringOr("brief"),
                outcome = f.stringOr("outcome"),
                problem = f.stringOr("problem"),
                events = f.listOr("events") {
                    val e = PhoneFields.of(it)
                    Event(e.int("id"), e.double("at"), e.string("actor"), e.string("kind"), e.string("text"))
                },
                intent = f.objOr("intent") { Intent(PhoneFields.of(it).string("userWords")) },
                plan = f.objOr("plan", Plan::read),
                place = f.objOr("place") {
                    val p = PhoneFields.of(it)
                    Place(p.string("where"), p.stringOr("name"), p.stringOr("reach"), p.boolOr("noNewWork"), p.boolOr("updating"))
                },
                blockedBy = f.list("blockedBy", PhoneFields::readString),
                closedReason = f.stringOr("closedReason"),
                flags = f.objOr("flags") { val g = PhoneFields.of(it); Flags(g.bool("blocked"), g.bool("held"), g.boolOr("needsYou")) },
                children = f.objOr("children") { val c = PhoneFields.of(it); Children(c.int("total"), c.int("closed")) },
                partsStatus = f.stringOr("partsStatus"),
                startNotice = f.objOr("startNotice") { StartNotice(PhoneFields.of(it).string("reason")) },
                waitingCardMerges = f.boolOr("waitingCardMerges"),
                blockedSince = f.mapOr("blockedSince", PhoneFields::readDouble),
                model = f.stringOr("model"),
                delivery = f.objOr("delivery", Delivery::read),
                activityLog = f.listOr("activityLog") { ActivityRow.read(it, home) },
                said = f.objOr("said") { ActionLine.read(it, home) },
                reasoning = f.objOr("reasoning") { val r = PhoneFields.of(it); Reasoning(r.string("level"), r.stringOr("lower")) },
                minimizedCardId = f.stringOr("minimizedCardId"),
                priority = f.doubleOr("priority"),
                closedAt = f.doubleOr("closedAt"),
                foundOn = f.stringOr("foundOn"),
                filingNew = f.boolOr("filingNew"),
                backlogSince = f.doubleOr("backlogSince"),
                firstmate = f.stringOr("firstmate"),
                pinnedAt = f.doubleOr("pinnedAt"),
                tags = f.listOr("tags", Tag::read),
                blocks = f.listOr("blocks", PhoneFields::readString),
                replacedBy = f.stringOr("replacedBy"),
                captainWait = f.boolOr("captainWait"),
                waits = f.listOr("waits") {
                    val w = PhoneFields.of(it)
                    Wait(w.string("id"), w.string("kind"), w.string("label"), w.doubleOr("since"),
                        w.objOr("next") { n -> val next = PhoneFields.of(n); Wait.Next(next.string("kind"), next.double("at")) })
                },
                repo = f.objOr("repo") { val r = PhoneFields.of(it); Repo(r.string("name"), r.stringOr("branch"), r.stringOr("into")) },
                cards = f.listOr("cards", CardRow::read),
                runsOn = f.objOr("runsOn") { val r = PhoneFields.of(it); RunsOn(r.string("label"), r.string("source"), r.stringOr("reason")) },
                policies = f.objOr("policies") {
                    val p = PhoneFields.of(it)
                    Policies(
                        p.obj("delivery") { d -> val c = PhoneFields.of(d); Policies.Choice(c.string("value"), c.string("source")) },
                        p.obj("autonomy") { a -> val c = PhoneFields.of(a); Policies.Choice(c.bool("value"), c.string("source")) },
                        p.obj("rigor") { r -> val c = PhoneFields.of(r); Policies.Care(c.string("value"), c.string("source"), c.stringOr("requested")) },
                    )
                },
                rigor = f.stringOr("rigor"),
                dropEffects = f.objOr("dropEffects", DropEffects::read),
                closing = f.objOr("closing") { val c = PhoneFields.of(it); Closing(c.double("at"), c.stringOr("note")) },
                hold = f.objOr("hold") { val h = PhoneFields.of(it); Hold(h.string("title"), h.string("text")) },
                filing = f.objOr("filing") { val g = PhoneFields.of(it); Filing(g.string("why"), g.string("originKey"), g.stringOr("verdict")) },
                asks = f.listOr("asks") { val a = PhoneFields.of(it); Ask(a.string("id"), a.double("at"), a.string("text")) },
                skippedPlanBecause = f.stringOr("skippedPlanBecause"),
                browser = f.objOr("browser") { val b = PhoneFields.of(it); Browser(b.string("state"), b.stringOr("control")) },
                deliverable = f.stringOr("deliverable"),
                parts = f.listOr("parts") { read(it, home) },
                time = f.raw("time"),
            )
        }
    }
}

/** What a task's row shows (`PhoneBoard.opening`). */
sealed interface PhoneRowOpening {
    /** This card, on Home. */
    data class card(val id: String) : PhoneRowOpening
    /** The card of a required step put off, which the Mac's `show-card` move puts up again. */
    data object showCard : PhoneRowOpening
    data object record : PhoneRowOpening
}

data class PhoneBoard(
    val seq: Int,
    val tasks: List<PhoneTask>,
    val projects: List<Project>,
    val links: List<Link>? = null,
    /**
     * INF-3764: present when the board was read without its closed rows (`board-without-closed`): the ids of the rows
     * left out that Tasks lists under Done, by project, so Done counts them before they are read.
     */
    val closedLeftOut: ClosedLeftOut? = null,
    /**
     * When the Mac read the board, in milliseconds (the board's and each delta's `at`); absent from an older Mac.
     * Done work closed before the board's seven days lists in no done group (the Mac's `closedPastWeek`).
     */
    val at: Double? = null,
) {
    data class ClosedLeftOut(val done: Map<String, List<String>>)
    data class Link(val fromId: String, val toId: String, val type: String) {
        internal val key: String get() = "$fromId $toId $type"

        companion object {
            fun read(value: JsonElement): Link {
                val f = PhoneFields.of(value)
                return Link(f.string("fromId"), f.string("toId"), f.string("type"))
            }
        }
    }

    data class Project(
        val id: String,
        /**
         * The project's key, which starts each of its tasks' keys (`projectViewSchema`); the project focus narrows
         * Activity by it. Absent only from a board written by hand for a test.
         */
        val key: String? = null,
        val name: String,
        /**
         * Whether a repository backs the project, and whether it is archived: a row leaves out the project's name where
         * only one such project could be meant (the Mac's `hasSingleRegisteredRepoProject`).
         */
        val repo: Repo? = null,
        /** Every repository the project holds, first first; absent from an older Mac, read as `repo` alone. */
        val repos: List<Repo>? = null,
        val archived: Boolean? = null,
        /** The project's own tags, alphabetical (`projectTagViewSchema`); absent while it has none, and from an older Mac. */
        val tags: List<PhoneTask.Tag>? = null,
    ) {
        /** A repository's name and kind. The project focus offers the app's own workspace only while it lists a task. */
        data class Repo(
            val name: String,
            /** `personal` for the app's own workspace; absent from an older Mac, read as an ordinary project's. */
            val kind: String?,
        )

        /**
         * A task's Project fact (the Mac's `projectFact`): the project's name, and the repository the task works in
         * beside it when the project holds more than one.
         */
        fun fact(repository: String?): String {
            if (repository == null || (repos?.size ?: 0) <= 1) return name
            return PhoneMessages.cardRecordProjectRepository(project = name, repository = repository)
        }

        companion object {
            fun read(value: JsonElement): Project {
                val f = PhoneFields.of(value)
                val repo = { it: JsonElement -> val r = PhoneFields.of(it); Repo(r.string("name"), r.stringOr("kind")) }
                return Project(
                    f.string("id"), f.stringOr("key"), f.string("name"), f.objOr("repo", repo), f.listOr("repos", repo),
                    f.boolOr("archived"), f.listOr("tags", PhoneTask.Tag::read),
                )
            }
        }
    }

    val leftOutDone: Int get() = closedLeftOut?.done?.values?.sumOf { it.size } ?: 0

    /**
     * The Mac's `applyTaskBoardDelta` keeps a board read without its closed rows so, less each row the delta brings back
     * or takes off the whole board.
     */
    internal fun leaving(gone: Set<String>): ClosedLeftOut? {
        val left = closedLeftOut ?: return null
        return ClosedLeftOut(left.done.mapNotNull { (project, ids) ->
            ids.filter { it !in gone }.takeIf { it.isNotEmpty() }?.let { project to it }
        }.toMap())
    }

    /**
     * The Mac's `applyTaskBoardDelta` (src/shared/tasks.ts): this board when the delta is older, the next board when the
     * delta's base is this board's seq, and null on a gap, which resyncs from a full read (INF-1854: re-reading a large
     * board on every change stalled the scene).
     */
    fun applying(delta: PhoneBoardDelta): PhoneBoard? {
        if (delta.seq <= seq) return this
        if (delta.baseSeq != seq) return null
        val removed = delta.removed.toSet()
        val upserted = delta.upserts.map { it.id }.toSet()
        val rows = tasks.filter { it.id !in removed && it.id !in upserted } + delta.upserts
        val unlinked = delta.links.removed.map { it.key }.toSet()
        val linked = delta.links.added.map { it.key }.toSet()
        val edges = links.orEmpty().filter { it.key !in unlinked && it.key !in linked } + delta.links.added
        return PhoneBoard(delta.seq, rows.sortedWith(order), delta.projects, edges.sortedBy { it.key }, leaving(removed + upserted), delta.at ?: at)
    }

    /**
     * INF-2773: a run of deltas read in one catch-up, folded with one sort at the end. It gives the board that applying
     * them one at a time gives, keyed by id and link as the Mac's `applyTaskBoardDelta` is: an older delta is passed
     * over, and a gap anywhere is null, which resyncs from a full read.
     */
    fun applying(run: List<PhoneBoardDelta>): PhoneBoard? {
        if (run.none { it.seq > seq }) return this
        val rows = LinkedHashMap<String, PhoneTask>().apply { tasks.forEach { put(it.id, it) } }
        val edges = LinkedHashMap<String, Link>().apply { links.orEmpty().forEach { put(it.key, it) } }
        var at = seq
        var projects = this.projects
        var readAt = this.at
        val gone = mutableSetOf<String>()
        for (delta in run) {
            if (delta.seq <= at) continue
            if (delta.baseSeq != at) return null
            for (id in delta.removed) { rows.remove(id); gone += id }
            for (task in delta.upserts) { rows[task.id] = task; gone += task.id }
            for (link in delta.links.removed) edges.remove(link.key)
            for (link in delta.links.added) edges[link.key] = link
            at = delta.seq; projects = delta.projects; readAt = delta.at ?: readAt
        }
        return PhoneBoard(at, rows.values.sortedWith(order), projects, edges.values.sortedBy { it.key }, leaving(gone), readAt)
    }

    /**
     * INF-1517: the Mac's `presentTask` rule (src/shared/taskWaiting.ts, docs/task-record.md "Minimized cards in Tasks")
     * for a card put aside: its task lists under Waiting on you, unless the task is active and its author still works or
     * owes the card an answer. Presentation only; the card stays minimized until a row brings it back.
     */
    fun presenting(cards: List<PhoneCard>): PhoneBoard = copy(tasks = tasks.map { task ->
        val associated = { card: PhoneCard -> card.taskId == task.id || card.id == task.waitingCardId }
        val authorWorking = task.status == "active" && (task.workPosture?.state == "active" ||
            (task.workPosture == null && task.activity == "running") ||
            cards.any { associated(it) && it.awaiting == "answer" })
        task.copy(minimizedCardId = if (authorWorking) null else cards.firstOrNull { it.minimized && associated(it) }?.id)
    })

    /**
     * The cards put aside that belong to no task here, each listed as its own row titled by the card, as the Mac's
     * `presentBoard` does; a card whose task the board does not hold gets none.
     */
    fun tasklessMinimized(cards: List<PhoneCard>): List<PhoneCard> = cards.filter { card ->
        card.minimized && card.taskId == null && tasks.none { it.minimizedCardId == card.id }
    }

    /**
     * Keep a working parent and its live parts together, as the Mac's Tasks panel does (`nowGroupsOf`): the tree is live
     * work only, so a closed part keeps its own group and Working never lists finished work.
     */
    val groups: Map<String, PhoneTaskGroup> by lazy {
        val byId = HashMap<String, PhoneTask>()
        for (task in tasks) byId.putIfAbsent(task.id, task)
        fun live(task: PhoneTask?): PhoneTask? = task?.takeUnless { it.status == "done" || it.status == "dropped" }
        fun liveParent(task: PhoneTask): PhoneTask? = live(task.parentId?.let { byId[it] })
        val working = mutableSetOf<String>()
        for (task in tasks) {
            if (task.group != PhoneTaskGroup.working) continue
            var member = live(task)
            while (member != null && working.add(member.id)) member = liveParent(member)
        }
        for (task in tasks) {
            if (live(task) == null) continue
            var member = liveParent(task)
            val visited = mutableSetOf<String>()
            while (member != null && visited.add(member.id)) {
                if (member.id in working) { working += task.id; break }
                member = liveParent(member)
            }
        }
        // Work closed before the board's seven days lists in no done group, such as a plan the board holds as the
        // parent of open parts (the Mac's `closedPastWeek`; the captain's answer on INF-11309's review).
        val weekStart = at?.let { it - 7 * 24 * 60 * 60 * 1000.0 }
        val groups = LinkedHashMap<String, PhoneTaskGroup>()
        for (task in tasks) {
            val group = task.group ?: continue
            if (group == PhoneTaskGroup.landed && weekStart != null && (task.closedAt ?: 0.0) < weekStart) continue
            groups[task.id] = if (task.id in working && group != PhoneTaskGroup.waiting) PhoneTaskGroup.working else group
        }
        groups
    }

    companion object {
        /** By `createdAt`, then id, as the Mac's `applyTaskBoardDelta` sorts its rows. */
        private val order = Comparator<PhoneTask> { a, b ->
            if (a.createdAt == b.createdAt) a.id.compareTo(b.id) else a.createdAt.compareTo(b.createdAt)
        }

        fun read(value: JsonElement, home: String? = null): PhoneBoard {
            val f = PhoneFields.of(value)
            return PhoneBoard(
                f.int("seq"), f.list("tasks") { PhoneTask.read(it, home) }, f.list("projects", Project::read),
                f.listOr("links", Link::read),
                f.objOr("closedLeftOut") { ClosedLeftOut(PhoneFields.of(it).map("done") { ids -> (ids as? JsonArray ?: PhoneFields.refuse()).map(PhoneFields::readString) }) },
                f.doubleOr("at"),
            )
        }

        /** The minimized cards a task's row brings back: every card of the task put aside, as the Mac's row does. */
        fun minimized(of: PhoneTask, `in`: List<PhoneCard>): List<PhoneCard> = `in`.filter {
            it.minimized && (it.taskId == of.id || it.id == of.waitingCardId || it.id == of.minimizedCardId)
        }

        /**
         * INF-3588: what a task's row shows once it has brought back the cards put aside named in `back`, in the Mac's
         * `openTask` order (src/renderer/src/plugins/point/openTask.ts): the decision the task waits on; a required step
         * the captain put off, shown again only by a phone that can make changes; the newest card the task owns or waits
         * on that is on the stack, finished being written and not ended; then the task's record. A first mate question
         * shows its record instead, since its card names no task and offers no way to it on the phone yet (INF-2928,
         * INF-2941).
         */
        fun opening(task: PhoneTask, `in`: List<PhoneCard>, back: Set<String> = emptySet(), canChange: Boolean): PhoneRowOpening {
            val stack = `in`.filter { card ->
                (card.taskId == task.id || card.id == task.waitingCardId) &&
                    (card.awaiting == null || card.sentBackAt != null) && (!card.minimized || card.id in back)
            }
            val waiting = if (task.waitingCardId != null && (task.status == "open" || task.status == "active")) {
                stack.firstOrNull { it.awaiting == null && it.actions.isNotEmpty() }
            } else null
            val step = task.requiredAction?.state
            if (waiting == null && task.status == "open" && canChange && (step == "ready" || step == "deferred")) {
                return PhoneRowOpening.showCard
            }
            fun created(card: PhoneCard): Double = card.value["createdAt"].numeric ?: 0.0
            var newest: PhoneCard? = null
            for (card in stack) {
                val later = newest?.let { created(card) > created(it) } ?: true
                if (later && card.value["status"].text != "streaming" && card.value["ended"].isNull) newest = card
            }
            val shown = waiting ?: newest ?: return PhoneRowOpening.record
            return if (task.kind == "decision" && shown.isFirstmateOwn) PhoneRowOpening.record else PhoneRowOpening.card(shown.id)
        }
    }
}

/** What changed between two boards, as the Mac pushes it after its first board (`taskBoardDeltaSchema`). */
data class PhoneBoardDelta(
    val baseSeq: Int,
    val seq: Int,
    val upserts: List<PhoneTask>,
    val removed: List<String>,
    val projects: List<PhoneBoard.Project>,
    val links: Links,
    /** When the Mac read the board this delta brings it to; absent from an older Mac. */
    val at: Double? = null,
) {
    data class Links(val added: List<PhoneBoard.Link>, val removed: List<PhoneBoard.Link>)

    companion object {
        fun read(value: JsonElement, home: String? = null): PhoneBoardDelta {
            val f = PhoneFields.of(value)
            return PhoneBoardDelta(
                f.int("baseSeq"), f.int("seq"), f.list("upserts") { PhoneTask.read(it, home) }, f.list("removed", PhoneFields::readString),
                f.list("projects", PhoneBoard.Project::read),
                f.obj("links") { val l = PhoneFields.of(it); Links(l.list("added", PhoneBoard.Link::read), l.list("removed", PhoneBoard.Link::read)) },
                f.doubleOr("at"),
            )
        }
    }
}

data class PhoneCrew(
    val taskId: String,
    val earlier: Int,
    val lines: List<Line>,
    /** Moves whenever the lines do; a later read names it so an unmoved transcript comes back without lines. */
    val revision: String? = null,
) {
    data class Line(
        val id: String,
        val kind: String,
        val text: String? = null,
        val title: String? = null,
        val summary: String? = null,
        val from: String? = null,
        val name: String? = null,
        val target: String? = null,
        val reading: String? = null,
        val result: Result? = null,
        /**
         * What the captain sent beside their words (`sent-pictures`, `sent-files`): the pictures, read one by one, and
         * the text files by name and size, with `typed` their words alone (the computer's `words`), which the line shows
         * in place of `text`.
         */
        val sent: JsonElement? = null,
        val files: List<PhoneSentFile>? = null,
        val typed: String? = null,
    ) {
        data class Result(val ref: String, val preview: String, val lines: Int)

        val words: String
            get() {
                if (typed != null && !files.isNullOrEmpty()) return typed
                return text ?: title ?: reading ?: when (kind) {
                    "compacted" -> PhoneMessages.phoneWorkPlaceCompacted()
                    "stopped" -> PhoneMessages.phoneWorkPlaceStopped()
                    else -> kind
                }
            }

        val sentPictures: PhoneSentPictures? get() = PhoneSentPictures.of(sent)

        companion object {
            fun read(value: JsonElement): Line {
                val f = PhoneFields.of(value)
                return Line(
                    f.string("id"), f.string("kind"), f.stringOr("text"), f.stringOr("title"), f.stringOr("summary"),
                    f.stringOr("from"), f.stringOr("name"), f.stringOr("target"), f.stringOr("reading"),
                    f.objOr("result") { val r = PhoneFields.of(it); Result(r.string("ref"), r.string("preview"), r.int("lines")) },
                    f.raw("sent"), f.listOr("files", PhoneSentFile::read), f.stringOr("words"),
                )
            }
        }
    }

    companion object {
        fun read(value: JsonElement): PhoneCrew {
            val f = PhoneFields.of(value)
            return PhoneCrew(f.string("taskId"), f.int("earlier"), f.list("lines", Line::read), f.stringOr("revision"))
        }
    }
}

/**
 * The Crewmate tab's read: the whole transcript, or, to a read naming the revision it holds, that it still stands
 * (`crewmate-transcript-held`) or the lines from the first one that moved (`crewmate-transcript-tails`).
 */
sealed interface PhoneCrewRead {
    data class crew(val crew: PhoneCrew) : PhoneCrewRead
    data object unchanged : PhoneCrewRead
    data class tail(val tail: PhoneCrewTail) : PhoneCrewRead

    /**
     * The transcript this answer stands for: the one read, for an unchanged answer the one `holding`, so intents that
     * wait on the transcript, such as a steer lost to a dropped connection, still settle on every read, and for a tail
     * the held one with it applied; null when a tail does not fit what the record holds.
     */
    fun standing(holding: PhoneCrew?): PhoneCrew? = when (this) {
        is crew -> crew
        unchanged -> holding
        is tail -> holding?.let(tail::applied)
    }

    companion object {
        fun read(value: JsonElement): PhoneCrewRead {
            val f = PhoneFields.of(value)
            if (f.boolOr("unchanged") == true) return unchanged
            if (f.has("from")) return tail(PhoneCrewTail.read(value))
            return crew(PhoneCrew.read(value))
        }
    }
}

/**
 * The lines from the first one that moved since `base`, the revision the record named: the transcript at `revision` is
 * the held lines from `earlier` on, up to `from` of them, then `lines` (`crewmate-transcript-tails`).
 */
data class PhoneCrewTail(
    val taskId: String,
    val base: String,
    val earlier: Int,
    val from: Int,
    val lines: List<PhoneCrew.Line>,
    val revision: String,
) {
    /** The transcript `held` becomes; null when this tail is not for it, so the record reads the whole one again. */
    fun applied(to: PhoneCrew): PhoneCrew? {
        val shift = earlier - to.earlier
        if (taskId != to.taskId || base != to.revision || shift < 0 || shift + from > to.lines.size) return null
        return PhoneCrew(taskId, earlier, to.lines.subList(shift, shift + from) + lines, revision)
    }

    companion object {
        fun read(value: JsonElement): PhoneCrewTail {
            val f = PhoneFields.of(value)
            return PhoneCrewTail(f.string("taskId"), f.string("base"), f.int("earlier"), f.int("from"),
                f.list("lines", PhoneCrew.Line::read), f.string("revision"))
        }
    }
}

data class PhoneCrewLive(val text: String, val since: Double?) {
    companion object {
        fun read(value: JsonElement): PhoneCrewLive {
            val f = PhoneFields.of(value)
            return PhoneCrewLive(f.string("text"), f.doubleOr("since"))
        }
    }
}

data class PhoneResultText(val text: String, val cut: Int) {
    companion object {
        fun read(value: JsonElement): PhoneResultText {
            val f = PhoneFields.of(value)
            return PhoneResultText(f.string("text"), f.int("cut"))
        }
    }
}

data class PhoneAnswer(val ok: Boolean, val text: String?) {
    fun accepted() {
        if (!ok) throw PhoneError.Refused(text ?: PhoneMessages.phoneSessionChangeFailed())
    }

    companion object {
        fun read(value: JsonElement): PhoneAnswer {
            val f = PhoneFields.of(value)
            return PhoneAnswer(f.bool("ok"), f.stringOr("text"))
        }
    }
}
