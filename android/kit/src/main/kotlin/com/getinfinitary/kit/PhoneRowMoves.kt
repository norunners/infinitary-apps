package com.getinfinitary.kit

import kotlin.math.max

/**
 * INF-2928 piece 3: the Mac's moves on one task, as its task board offers them on a tile's menu and its Tasks panel on a
 * row at rest - `boardMenuOf`, `boardMoveOf`, `dropAskOf` (src/panels/now/boardMoves.ts), `rowStartOf` and
 * `rowControlsOf` (src/panels/now/rows.ts) - and the long press that offers both. Every move is one the record's own rule
 * allows (the row's `moves`), the host checks it again when it runs, and an entry that cannot run keeps the Mac's reason.
 * PhoneRowMovesTest replays the Mac's own readings, recorded by scripts/generate-phone-scene.ts.
 */
object PhoneRowMoves {
    /** The board's lane a task's tile sits in: its Tasks group, Dropped for dropped work, or an earlier search match. */
    enum class Lane(val raw: String) {
        waiting("waiting"), working("working"), queued("queued"), backlog("backlog"), landed("landed"), dropped("dropped"), earlier("earlier");

        companion object {
            fun of(raw: String): Lane? = entries.firstOrNull { it.raw == raw }
        }
    }

    /** Where a move sends the task: a lane, or the Drop task tray. */
    enum class Target(val raw: String) {
        waiting("waiting"), working("working"), queued("queued"), backlog("backlog"), landed("landed"), drop("drop");

        companion object {
            fun of(raw: String): Target? = entries.firstOrNull { it.raw == raw }
        }
    }

    /**
     * What a move does: nothing, a refusal with its reason, a move written at once, a move that asks once, or the
     * completion card brought forward.
     */
    sealed interface Move {
        data class none(val why: String) : Move
        data class refused(val why: String) : Move
        data class now(val op: String, val text: String, val done: String) : Move
        data class ask(val op: String, val sentence: String, val confirm: String) : Move
        data class card(val cardId: String, val text: String) : Move
    }

    /**
     * One entry of the menu: its name, what it does or why it cannot, and the move it makes. `rowStart` is the Tasks
     * panel row's own Start, which the long press offers in the board's Start now's place.
     */
    data class Entry(val id: ID, val label: String, val detail: String?, val disabled: Boolean, val danger: Boolean, val target: Target?) {
        enum class ID(val raw: String) {
            open("open"), card("card"), pin("pin"), `continue`("continue"), queue("queue"), unqueue("unqueue"), start("start"),
            drop("drop"), rowStart("rowStart"),
        }
    }

    sealed interface Item {
        data class entry(val entry: Entry) : Item
        data object separator : Item

        /** The entry's id; none for the line before Drop task. */
        val id: Entry.ID? get() = (this as? entry)?.entry?.id
    }

    /** The lane a task's own state puts it in (`boardLaneOf`); null for a closed task that is not work. */
    fun lane(task: PhoneTask): Lane? {
        if (task.status == "dropped") return if (task.kind == "work") Lane.dropped else null
        return task.group?.let { Lane.of(it.raw) }
    }

    /** Done and Dropped tiles never move. */
    fun movable(lane: Lane): Boolean = lane != Lane.landed && lane != Lane.dropped

    val openLabel: String get() = PhoneMessages.phoneRowMoveOpenRecord()
    internal val cardLabel: String get() = PhoneMessages.phoneRowMoveShowCard()

    /** A row with no task behind it, only a card put aside (`isCardOnly`): nothing to open, move or pin. */
    private fun cardOnly(task: PhoneTask): Boolean = task.key.isEmpty() && task.minimizedCardId != null
    private val openEntry: Entry get() = Entry(Entry.ID.open, openLabel, null, false, false, null)

    /** INF-3127: Pin keeps the task at the top of Tasks, whatever its state; Unpin lists it under its state again. */
    private fun pinEntry(pinned: Boolean): Entry =
        if (pinned) Entry(Entry.ID.pin, PhoneRowMoveWords.unpin, PhoneRowMoveWords.unpinDetail, false, false, null)
        else Entry(Entry.ID.pin, PhoneRowMoveWords.pin, PhoneRowMoveWords.pinDetail, false, false, null)

    /** "INF-3", "INF-3 and INF-4", "INF-3, INF-4 and INF-5". */
    internal fun keyList(keys: List<String>): String {
        if (keys.size <= 1) return keys.firstOrNull() ?: PhoneMessages.phoneRowMoveAnotherTask()
        return PhoneMessages.phoneRowMoveKeyList(last = keys.last(), rest = keys.dropLast(1).joinToString(", "))
    }

    private fun blocked(task: PhoneTask): Boolean = task.flags?.blocked == true || task.blockedBy.isNotEmpty()
    private fun hasParts(task: PhoneTask): Boolean = (task.children?.total ?: 0) > 0

    /** The task's completion card while it is up: its waiting card settles with a merge (`moveContextOf`). */
    private fun completionCard(task: PhoneTask): String? = if (task.waitingCardMerges == true) task.waitingCardId else null

    /** What moving `task`, in `from`, to `target` does (`boardMoveOf`). */
    fun move(task: PhoneTask, from: Lane, to: Target): Move {
        val key = task.key
        if (!movable(from)) return Move.refused(PhoneMessages.phoneRowMoveClosedStays())
        if (to.raw == from.raw) return Move.none(PhoneMessages.phoneRowMoveAlreadyHere())
        if (to == Target.waiting) return Move.refused(PhoneMessages.phoneRowMoveWaitingNeedsDecision())
        if (to == Target.drop) return dropMove(task)
        if (to == Target.landed) {
            completionCard(task)?.let { return Move.card(it, PhoneMessages.phoneRowMoveBringsMergeCard()) }
            return Move.refused(PhoneMessages.phoneRowMoveNoMergeCard())
        }
        if (from == Lane.waiting) {
            return Move.refused(if (task.waitingCardId != null) PhoneMessages.phoneRowMoveAnswerCardFirst() else PhoneMessages.phoneRowMoveWaitsForYou())
        }
        if (from == Lane.queued && PhoneTaskFacts.status(task).mark == "starting") return Move.refused(PhoneMessages.phoneRowMoveIsStarting())
        if (task.status == "active") return startedMove(task, from, to)
        if (from == Lane.working || !PhoneRecord.unstartedWork(task)) return Move.refused(PhoneMessages.phoneRowMoveAlreadyStarted())
        val waitsOn = keyList(task.blockedBy)
        if (to == Target.backlog) {
            return if (hasParts(task)) Move.refused(PhoneMessages.phoneRowMovePartsMove())
            else Move.now("unqueue-task", PhoneMessages.phoneRowMoveBacklogText(), PhoneMessages.phoneRowMoveBacklogDone(key = key))
        }
        if (to == Target.queued) {
            if (hasParts(task)) return Move.refused(PhoneMessages.phoneRowMovePartsQueue())
            if (blocked(task)) {
                return Move.now("queue-task", PhoneMessages.phoneRowMoveQueuedBlockedText(waitsOn = waitsOn),
                    PhoneMessages.phoneRowMoveQueuedBlockedDone(key = key, waitsOn = waitsOn))
            }
            if (task.flags?.held == true) {
                return Move.now("queue-task", PhoneMessages.phoneRowMoveQueuedHeldText(), PhoneMessages.phoneRowMoveQueuedHeldDone(key = key))
            }
            return Move.ask("queue-task", PhoneMessages.phoneRowMoveQueueAsk(key = key), PhoneRowMoveWords.queue)
        }
        // Working: the record's Start.
        if (blocked(task)) {
            return Move.refused(PhoneMessages.phoneRowMoveMustFinishFirst(count = max(1, task.blockedBy.size), waitsOn = waitsOn))
        }
        if (task.flags?.held == true) return Move.refused(PhoneMessages.phoneRowMoveHeldNoDrag())
        if (hasParts(task)) return Move.refused(PhoneMessages.phoneRowMovePartsStart())
        if (task.startPolicy == "when-ready") return Move.refused(PhoneMessages.phoneRowMoveAlreadyQueued())
        return Move.ask("start-task", PhoneMessages.phoneRowMoveStartAsk(key = key), PhoneRowMoveWords.start)
    }

    /**
     * Started work: Backlog stops its turn and keeps its work, at once; from the backlog, Working is Start, which asks
     * once. Queued never takes started work.
     */
    private fun startedMove(task: PhoneTask, from: Lane, to: Target): Move {
        val key = task.key
        if (to == Target.backlog) {
            val unqueue = task.moves?.get("unqueue-task")
            if (unqueue != null && !unqueue.ok) return Move.refused(unqueue.text ?: "")
            return Move.now("unqueue-task", PhoneRowMoveWords.startedBacklog, PhoneMessages.phoneRowMoveStartedBacklogDone(key = key))
        }
        if (to == Target.working && from == Lane.backlog) {
            return Move.ask("start-task", PhoneMessages.phoneRowMoveStartAgainAsk(key = key), PhoneRowMoveWords.start)
        }
        return Move.refused(if (from == Lane.backlog) PhoneMessages.phoneRowMoveAlreadyStartedBacklog() else PhoneMessages.phoneRowMoveAlreadyStarted())
    }

    /**
     * The Drop task tray: the record's own end, as the row says it - Drop task before the work starts, its stop once it
     * has.
     */
    private fun dropMove(task: PhoneTask): Move {
        if (task.moves?.get("drop-task")?.ok == true) {
            return Move.ask("drop-task", PhoneRecord.dropLead(task.key, started = false), PhoneRecordWords.dropTask)
        }
        if (task.moves?.get("stop-task")?.ok == true) {
            return Move.ask("stop-task", PhoneRecord.dropLead(task.key, started = true), PhoneRecordWords.dropTask)
        }
        return Move.refused(PhoneMessages.phoneRowMoveCannotDrop())
    }

    /**
     * The record's own question for never-started work, from the effects its record lists (`dropAskOf`): the sentence,
     * saying its open parts stay planned, and the review the host checks again, or that the record changed.
     */
    sealed interface DropAsk {
        data class ask(val sentence: String, val review: Map<String, List<String>>) : DropAsk
        data class refused(val why: String) : DropAsk
    }

    fun dropAsk(key: String, effects: PhoneTask.DropEffects?): DropAsk {
        if (effects == null) return DropAsk.refused(PhoneMessages.phoneRowMoveDropChanged(key = key))
        val sentence = listOfNotNull(
            PhoneRecord.dropLead(key, started = false), PhoneRecord.dropParts(effects.parts),
            PhoneRecord.dropWaiting(effects.waiting.map { it.key }), PhoneRecord.dropUnderway(effects.underway.map { it.key }),
        ).joinToString(" ")
        return DropAsk.ask(sentence, mapOf(
            "parts" to effects.parts.map { it.key }.sorted(),
            "waiting" to effects.waiting.map { it.key }.sorted(),
            "underway" to effects.underway.map { it.key }.sorted(),
        ))
    }

    /**
     * The menu (`boardMenuOf`): Open record; Show the card while a decision waits; Continue on interrupted work not held;
     * Queue it or Back to backlog and Start now on open work; Back to backlog on started work, and Start now on started
     * work in the backlog; Pin or Unpin; then Drop task, last, in danger. An entry that cannot run stays, dim, with its
     * reason. Done and Dropped rows have none.
     */
    fun menu(task: PhoneTask, lane: Lane): List<Item> {
        if (cardOnly(task)) return listOf(Item.entry(Entry(Entry.ID.card, cardLabel, null, false, false, null)))
        if (!movable(lane)) return emptyList()
        val items = mutableListOf<Item>(Item.entry(openEntry))
        if (lane == Lane.waiting && (task.waitingCardId != null || task.minimizedCardId != null)) {
            items += Item.entry(Entry(Entry.ID.card, cardLabel, null, false, false, null))
        }
        // A turn held after the app stopped under it twice offers no Continue, as its record does.
        if (lane == Lane.working && PhoneTaskFacts.status(task).mark == "interrupted" && task.workPosture?.crashHeld != true) {
            items += Item.entry(Entry(Entry.ID.`continue`, PhoneMessages.phoneCommonContinue(), PhoneMessages.phoneRowMoveContinueDetail(),
                false, false, null))
        }
        if (lane == Lane.working && task.status == "active") {
            val back = move(task, lane, Target.backlog)
            items += Item.entry(Entry(Entry.ID.unqueue, PhoneRowMoveWords.unqueue,
                refusal(back) ?: PhoneMessages.phoneRowMoveStopDetail(), refusal(back) != null, false, Target.backlog))
        }
        if (lane == Lane.backlog || lane == Lane.queued) {
            val target = if (lane == Lane.backlog) Target.queued else Target.backlog
            val shift = move(task, lane, target)
            val detail = refusal(shift) ?: when {
                lane == Lane.queued -> PhoneMessages.phoneRowMoveUnqueueDetail()
                shift is Move.ask -> PhoneMessages.phoneRowMoveQueueAskDetail()
                blocked(task) -> PhoneMessages.phoneRowMoveQueueBlockedDetail(waitsOn = keyList(task.blockedBy))
                else -> PhoneMessages.phoneRowMoveQueueHeldDetail()
            }
            items += Item.entry(Entry(
                if (lane == Lane.backlog) Entry.ID.queue else Entry.ID.unqueue,
                if (lane == Lane.backlog) PhoneRowMoveWords.queue else PhoneRowMoveWords.unqueue,
                detail, refusal(shift) != null, false, target,
            ))
            val start = move(task, lane, Target.working)
            items += Item.entry(Entry(Entry.ID.start, PhoneRowMoveWords.startNow, refusal(start) ?: PhoneMessages.phoneRowMoveStartDetail(),
                refusal(start) != null, false, Target.working))
        }
        // INF-3127: after the moves, as on the Mac, so a move stays where it was in the menu.
        items += Item.entry(pinEntry(task.pinnedAt != null))
        val drop = move(task, lane, Target.drop)
        items += Item.separator
        items += Item.entry(Entry(Entry.ID.drop, PhoneRecordWords.dropTask, refusal(drop) ?: PhoneMessages.phoneRowMoveDropDetail(),
            refusal(drop) != null, true, Target.drop))
        return items
    }

    private fun refusal(move: Move): String? = (move as? Move.refused)?.why

    /**
     * A backlog row's Start (`rowStartOf`): the record's own Start, Try again after a start that failed, and why it cannot
     * start now; null on a row with no moves.
     */
    data class Start(val label: String, val reason: String?)

    fun rowStart(task: PhoneTask): Start? {
        val allowance = task.moves?.get("start-task") ?: return null
        return Start(if (task.startNotice != null) PhoneTaskRowWords.tryAgain else PhoneTaskRowWords.start,
            if (allowance.ok) null else allowance.text)
    }

    /**
     * What the Mac's Tasks panel shows on a row while the pointer rests on it (`rowControlsOf`): a backlog row's Start, a
     * pinned task's too when it would list in the backlog, then Pin, or Unpin on a pinned task, on every row with a task
     * behind it, whatever its state.
     */
    data class Controls(val start: Start?, val pin: Pin?) {
        enum class Pin(val raw: String) { pin("pin"), unpin("unpin") }
    }

    /** `home` is the group the row lists under, or would list under when it is pinned (`PhoneTaskList.Part.home(of)`). */
    fun rowControls(task: PhoneTask, home: PhoneTaskGroup?): Controls = Controls(
        if (home == PhoneTaskGroup.backlog) rowStart(task) else null,
        if (cardOnly(task)) null else if (task.pinnedAt == null) Controls.Pin.pin else Controls.Pin.unpin,
    )

    /**
     * The long press, which stands in for resting the pointer on the Mac's row: the task board's menu for the row
     * (`menu`), or Open record where the board has none, Done and Dropped among them, with every control the Tasks panel
     * shows on that row (`rowControls`). The row's Start takes the board's Start now's place and runs as the row's does,
     * at once and with no ask, and says so as the board's moves do; Pin or Unpin joins a menu that lacks it, before Drop
     * task.
     */
    fun longPress(task: PhoneTask, lane: Lane?, controls: Controls): List<Item> {
        val items = (lane?.let { menu(task, it) } ?: emptyList()).toMutableList()
        if (items.isEmpty()) items += Item.entry(openEntry)
        // The board keeps its moves before the line above Drop task.
        fun moves(): Int = items.indexOf(Item.separator).takeIf { it >= 0 } ?: items.size
        controls.start?.let { start ->
            val entry = Item.entry(Entry(Entry.ID.rowStart, start.label, start.reason ?: PhoneMessages.phoneRowMoveRowStartDetail(),
                start.reason != null, false, null))
            val at = items.indexOfFirst { it.id == Entry.ID.start }
            if (at >= 0) items[at] = entry
            else items.add(items.indexOfFirst { it.id == Entry.ID.pin }.takeIf { it >= 0 } ?: moves(), entry)
        }
        val pin = controls.pin
        if (pin != null && items.none { it.id == Entry.ID.pin }) items.add(moves(), Item.entry(pinEntry(pin == Controls.Pin.unpin)))
        return items
    }
}
