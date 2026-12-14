package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Every change the person makes on this phone is an intent, drawn at once over the home's last snapshot and kept until
 * the home's own evidence settles it (the iPhone's `PhoneIntents.swift`). The snapshot is never edited, so taking a
 * prediction back is dropping its intent. The table of kinds is `src/shared/intents.ts`; the iPhone kit's
 * `Fixtures/PhoneIntents.json` is the fixture every side replays.
 */
data class PhoneIntent(val id: Int, val kind: Kind, val state: State, val atMillis: Long) {
    sealed interface Kind {
        data class Close(val card: String, val lifecycle: String?, val offer: String?) : Kind
        data class Choose(val card: String, val lifecycle: String?, val offer: String?) : Kind
        data class PutAside(val card: String, val lifecycle: String?, val offer: String?) : Kind
        data class BringBack(val card: String) : Kind
        data class Seen(val card: String, val lifecycle: String?, val update: String) : Kind

        /** `before` counts the person's messages the thread showed at the tap, sending ones included. */
        data class Reply(val card: String, val text: String, val before: Int) : Kind

        /** `before` is the newest round's words at the tap, and the round's before it. */
        data class Send(val text: String, val before: TurnMark?) : Kind
        data class Start(val task: String, val move: String) : Kind
        data class Finish(val task: String, val ending: TaskEnding) : Kind
        data class Interrupt(val task: String) : Kind
        data class Steer(val task: String, val text: String, val before: Int) : Kind

        /** Take back the newest message: the strip reads it Reverted, its words struck. */
        data class TakeBack(val ask: String) : Kind
    }

    /** `Sent` waits on the home's result, `Accepted` on the snapshot that holds it, `Unknown` lost its result. */
    sealed interface State {
        data object Sent : State
        data object Accepted : State
        data class Unknown(val welcome: Int) : State
    }

    val cardId: String?
        get() = when (kind) {
            is Kind.Close -> kind.card
            is Kind.Choose -> kind.card
            is Kind.PutAside -> kind.card
            is Kind.BringBack -> kind.card
            is Kind.Reply -> kind.card
            else -> null
        }

    val taskId: String?
        get() = when (kind) {
            is Kind.Start -> kind.task
            is Kind.Finish -> kind.task
            is Kind.Interrupt -> kind.task
            is Kind.Steer -> kind.task
            else -> null
        }

    /** Where the words saying why it was taken back belong: its card's own line, or the message box's. */
    val place: String? get() = if (kind is Kind.Send || kind is Kind.TakeBack) MESSAGE_PLACE else cardId

    companion object {
        const val MESSAGE_PLACE = "message"
    }
}

/** The two explicit task endings the home offers; never inferred from a card leaving. */
enum class TaskEnding(val raw: String) {
    AnswerDone("answer-done"), DismissQuestion("dismiss-question");

    val status: String get() = "done"
    val reason: String get() = "answered"
}

/** Which last turn a message was sent after: the newest round's words and the round's before it. */
data class TurnMark(val you: String, val previous: String?) {
    companion object {
        fun of(turn: JsonElement?): TurnMark? {
            val you = turn["you"].text ?: return null
            return TurnMark(you, turn["previous"]["you"].text)
        }
    }
}

enum class IntentEvidence { Holds, Void, Lacks }

/** A snapshot the home sent, as the ledger reads it. */
sealed interface PhoneSnapshot {
    data class Cards(val cards: List<PhoneCard>) : PhoneSnapshot
    data class Thread(val card: String, val thread: JsonElement) : PhoneSnapshot
    data class Board(val board: PhoneBoard) : PhoneSnapshot
    data class Task(val task: JsonElement) : PhoneSnapshot
    data class Turn(val turn: JsonElement?) : PhoneSnapshot
    data class Crew(val crew: PhoneCrew) : PhoneSnapshot
}

/** The person's pending intents and the rules that settle them; pure, so the session only wires it. */
class PhoneIntentLedger {
    var intents: List<PhoneIntent> = emptyList()
        private set
    private var lastId = 0

    fun add(kind: PhoneIntent.Kind, atMillis: Long = System.currentTimeMillis()): Int {
        lastId += 1
        intents = intents + PhoneIntent(lastId, kind, PhoneIntent.State.Sent, atMillis)
        return lastId
    }

    fun intent(id: Int): PhoneIntent? = intents.firstOrNull { it.id == id }

    /** The home accepted it; the snapshot that holds the change retires it. */
    fun accept(id: Int) = update(id) { if (it.state == PhoneIntent.State.Sent) it.copy(state = PhoneIntent.State.Accepted) else it }

    /** The result was lost: the prediction stays until the first snapshot read after the phone reaches its computer again. */
    fun lose(id: Int, welcome: Int) = update(id) { if (it.state == PhoneIntent.State.Sent) it.copy(state = PhoneIntent.State.Unknown(welcome)) else it }

    /** Takes the intent back: the home refused it, or an accepted one never showed. */
    fun drop(id: Int): PhoneIntent? {
        val index = intents.indexOfFirst { it.id == id }
        return if (index < 0) null else gone(index)
    }

    fun clear() { intents = emptyList() }

    /**
     * Settles every intent the snapshot speaks about. An unknown intent is settled only by a snapshot read after the
     * phone reached its computer again (`welcome`). Returns the intents the snapshot contradicts, for the session to say so.
     */
    fun saw(snapshot: PhoneSnapshot, welcome: Int): List<PhoneIntent> {
        val contradicted = mutableListOf<PhoneIntent>()
        var index = 0
        while (index < intents.size) {
            val intent = intents[index]
            when (evidence(intent.kind, snapshot)) {
                IntentEvidence.Holds -> intents = intents.filterIndexed { at, _ -> at != index }
                IntentEvidence.Void -> gone(index)
                IntentEvidence.Lacks -> {
                    val state = intent.state
                    if (state is PhoneIntent.State.Unknown && welcome > state.welcome) contradicted += gone(index) else index += 1
                }
                null -> index += 1
            }
        }
        return contradicted
    }

    private fun update(id: Int, change: (PhoneIntent) -> PhoneIntent) {
        intents = intents.map { if (it.id == id) change(it) else it }
    }

    /** Removes a change the home does not hold; each later reply, steer or message in its place stops counting it. */
    private fun gone(index: Int): PhoneIntent {
        val gone = intents[index]
        var next = true
        intents = intents.filterIndexed { at, _ -> at != index }.map { later ->
            if (later.id < gone.id) return@map later
            val g = gone.kind
            val k = later.kind
            when {
                g is PhoneIntent.Kind.Reply && k is PhoneIntent.Kind.Reply && k.card == g.card -> later.copy(kind = k.copy(before = k.before - 1))
                g is PhoneIntent.Kind.Steer && k is PhoneIntent.Kind.Steer && k.task == g.task -> later.copy(kind = k.copy(before = k.before - 1))
                g is PhoneIntent.Kind.Send && k is PhoneIntent.Kind.Send && next -> { next = false; later.copy(kind = k.copy(before = g.before)) }
                else -> later
            }
        }
        return gone
    }

    companion object {
        /** What `snapshot` says of an intent of this kind, or null when it says nothing about it. */
        fun evidence(kind: PhoneIntent.Kind, snapshot: PhoneSnapshot): IntentEvidence? = when {
            kind is PhoneIntent.Kind.Close && snapshot is PhoneSnapshot.Cards -> {
                val card = snapshot.cards.firstOrNull { it.id == kind.card }?.takeIf { same(it.lifecycleId, kind.lifecycle) }
                if (card == null) IntentEvidence.Holds else if (same(card.offerId, kind.offer)) IntentEvidence.Lacks else IntentEvidence.Void
            }
            kind is PhoneIntent.Kind.Choose && snapshot is PhoneSnapshot.Cards -> {
                val card = snapshot.cards.firstOrNull { it.id == kind.card }?.takeIf { same(it.lifecycleId, kind.lifecycle) }
                when {
                    card == null -> IntentEvidence.Holds
                    card.awaiting != null && card.sentBackAt == null -> IntentEvidence.Holds
                    same(card.offerId, kind.offer) -> IntentEvidence.Lacks
                    else -> IntentEvidence.Void
                }
            }
            kind is PhoneIntent.Kind.PutAside && snapshot is PhoneSnapshot.Cards -> {
                val card = snapshot.cards.firstOrNull { it.id == kind.card }?.takeIf { same(it.lifecycleId, kind.lifecycle) }
                when {
                    card == null || card.minimized -> IntentEvidence.Holds
                    same(card.offerId, kind.offer) -> IntentEvidence.Lacks
                    else -> IntentEvidence.Void
                }
            }
            kind is PhoneIntent.Kind.BringBack && snapshot is PhoneSnapshot.Cards -> {
                val card = snapshot.cards.firstOrNull { it.id == kind.card }
                if (card == null) IntentEvidence.Void else if (card.minimized) IntentEvidence.Lacks else IntentEvidence.Holds
            }
            kind is PhoneIntent.Kind.Seen && snapshot is PhoneSnapshot.Cards -> {
                val card = snapshot.cards.firstOrNull { it.id == kind.card }
                    ?.takeIf { same(it.lifecycleId, kind.lifecycle) && it.currentUpdateId == kind.update }
                if (card == null) IntentEvidence.Void else if (card.currentUpdateSeen) IntentEvidence.Holds else IntentEvidence.Lacks
            }
            kind is PhoneIntent.Kind.Reply && snapshot is PhoneSnapshot.Cards ->
                if (snapshot.cards.any { it.id == kind.card }) null else IntentEvidence.Void
            kind is PhoneIntent.Kind.Reply && snapshot is PhoneSnapshot.Thread ->
                if (snapshot.card != kind.card) null
                else if (captainMessages(snapshot.thread) > kind.before) IntentEvidence.Holds else IntentEvidence.Lacks
            kind is PhoneIntent.Kind.Send && snapshot is PhoneSnapshot.Turn -> {
                val turn = snapshot.turn?.takeUnless { it is JsonNull }
                if (turn == null) IntentEvidence.Lacks
                else if (TurnMark.of(turn) != kind.before && turn["previous"]["you"].text == kind.before?.you) IntentEvidence.Holds
                else IntentEvidence.Lacks
            }
            kind is PhoneIntent.Kind.Start && snapshot is PhoneSnapshot.Board ->
                snapshot.board.tasks.firstOrNull { it.id == kind.task }?.let { started(it.status, it.startAttempt?.phase, it.activity, it.moves?.get(kind.move)?.ok) } ?: IntentEvidence.Void
            kind is PhoneIntent.Kind.Start && snapshot is PhoneSnapshot.Task ->
                if (snapshot.task["id"].text == kind.task) started(snapshot.task, kind.move) else null
            kind is PhoneIntent.Kind.Finish && snapshot is PhoneSnapshot.Board ->
                snapshot.board.tasks.firstOrNull { it.id == kind.task }?.let { finished(it.status, it.closedReason, kind.ending) } ?: IntentEvidence.Void
            kind is PhoneIntent.Kind.Finish && snapshot is PhoneSnapshot.Task ->
                if (snapshot.task["id"].text == kind.task) finished(snapshot.task["status"].text, snapshot.task["closedReason"].text, kind.ending) else null
            kind is PhoneIntent.Kind.Interrupt && snapshot is PhoneSnapshot.Board ->
                snapshot.board.tasks.firstOrNull { it.id == kind.task }?.let { stopped(it.status, it.activity) } ?: IntentEvidence.Void
            kind is PhoneIntent.Kind.Interrupt && snapshot is PhoneSnapshot.Task ->
                if (snapshot.task["id"].text == kind.task) stopped(snapshot.task["status"].text, snapshot.task["activity"].text) else null
            kind is PhoneIntent.Kind.Steer && snapshot is PhoneSnapshot.Crew ->
                if (snapshot.crew.taskId != kind.task) null
                else if (captainSteers(snapshot.crew) > kind.before) IntentEvidence.Holds else IntentEvidence.Lacks
            // A last turn that no longer holds the message moved past it; a message it holds settles by its mark.
            kind is PhoneIntent.Kind.TakeBack && snapshot is PhoneSnapshot.Turn -> {
                val turn = snapshot.turn?.takeUnless { it is JsonNull }
                if (turn == null) IntentEvidence.Lacks
                else when (PhoneTakeBack.takenBack(turn, kind.ask)) {
                    true -> IntentEvidence.Holds
                    false -> IntentEvidence.Lacks
                    null -> IntentEvidence.Void
                }
            }
            else -> null
        }

        /** An identity the phone did not hold matches any; one it held must match. */
        private fun same(now: String?, then: String?) = then == null || now == then

        fun captainMessages(thread: JsonElement?): Int = thread["messages"].list.count { it["who"].text == "captain" }

        fun captainSteers(crew: PhoneCrew?): Int = crew?.lines.orEmpty().count { it.kind == "sent" && it.from == "captain" }

        private fun started(task: JsonElement, move: String): IntentEvidence {
            val moves = task["moves"] as? JsonObject
            return started(task["status"].text, task["startAttempt"]["phase"].text, task["activity"].text, moves?.let { it[move]["ok"].flag })
        }

        /** `offered` is whether the task's moves still offer the start, null when they do not say. */
        private fun started(status: String?, phase: String?, activity: String?, offered: Boolean?): IntentEvidence {
            if (status == "done" || status == "dropped") return IntentEvidence.Void
            val attempting = phase == "preparing" || phase == "checking"
            val running = status == "active" && activity in setOf("starting", "running")
            return if (attempting || running || offered == false) IntentEvidence.Holds else IntentEvidence.Lacks
        }

        private fun finished(status: String?, reason: String?, ending: TaskEnding): IntentEvidence {
            if (status == ending.status && reason == ending.reason) return IntentEvidence.Holds
            return if (status == "done" || status == "dropped") IntentEvidence.Void else IntentEvidence.Lacks
        }

        private fun stopped(status: String?, activity: String?): IntentEvidence {
            if (status != "active") return IntentEvidence.Void
            return if (activity == "running") IntentEvidence.Lacks else IntentEvidence.Holds
        }
    }
}

/** What the screens show: the home's snapshot with the pending intents drawn over it in the order sent. */
object PhoneIntentFold {
    fun cards(synced: List<PhoneCard>, intents: List<PhoneIntent>): List<PhoneCard> {
        var cards = synced
        for (intent in intents) {
            when (val kind = intent.kind) {
                is PhoneIntent.Kind.Close -> cards = cards.filter { it.id != kind.card }
                is PhoneIntent.Kind.Choose -> cards = cards.filter { it.id != kind.card }
                is PhoneIntent.Kind.PutAside -> cards = cards.map { if (it.id == kind.card) it.minimizing(true) else it }
                is PhoneIntent.Kind.BringBack -> cards = cards.map { if (it.id == kind.card) it.minimizing(false) else it }
                is PhoneIntent.Kind.Seen -> cards = cards.map {
                    if (it.id == kind.card && it.currentUpdateId == kind.update) it.with("currentUpdateSeen", JsonPrimitive(true)) else it
                }
                else -> {}
            }
        }
        return cards
    }

    /** A reply's words join its thread as the person's, marked `sending`, as the thread push will carry them. */
    fun threads(synced: Map<String, JsonElement>, intents: List<PhoneIntent>): Map<String, JsonElement> {
        val threads = synced.toMutableMap()
        for (intent in intents) {
            val kind = intent.kind as? PhoneIntent.Kind.Reply ?: continue
            val held = threads[kind.card] as? JsonObject
                ?: JsonObject(mapOf("cardId" to JsonPrimitive(kind.card), "messages" to JsonArray(emptyList())))
            val message = PhoneJson.obj(
                "who" to JsonPrimitive("captain"), "text" to JsonPrimitive(kind.text),
                "at" to JsonPrimitive(intent.atMillis), "sending" to JsonPrimitive(true),
            )
            threads[kind.card] = JsonObject(held + ("messages" to JsonArray(held["messages"].list + message)))
        }
        return threads
    }

    /**
     * The last turn with each message taken back marked so wherever it stands. A message sent shows through the message
     * box's own sending round, which the box keeps until the computer's last turn moves past the one shown at the tap.
     */
    fun lastTurn(synced: JsonElement?, intents: List<PhoneIntent>): JsonElement? {
        var turn = synced
        for (intent in intents) (intent.kind as? PhoneIntent.Kind.TakeBack)?.let { turn = PhoneTakeBack.marking(turn, it.ask) }
        return turn
    }

    /** The board with each start, ending and stop drawn on its row at the tap, as the iPhone's fold draws them. */
    fun board(synced: PhoneBoard?, intents: List<PhoneIntent>): PhoneBoard? {
        if (synced == null || intents.none { it.taskId != null }) return synced
        return synced.copy(tasks = synced.tasks.map { task(it, intents) })
    }

    fun task(synced: PhoneTask, intents: List<PhoneIntent>): PhoneTask {
        var task = synced
        for (intent in intents) {
            if (intent.taskId != task.id) continue
            when (val kind = intent.kind) {
                is PhoneIntent.Kind.Start -> task = task.copy(
                    startAttempt = PhoneTask.StartAttempt("preparing", intent.atMillis.toDouble()),
                    // The host leaves the start wait out while an attempt stands (no wait line while Starting).
                    queueWait = null,
                    moves = task.moves.orEmpty() + (kind.move to PhoneMove(false, null)),
                )
                is PhoneIntent.Kind.Finish -> task = task.copy(status = kind.ending.status, closedReason = kind.ending.reason)
                is PhoneIntent.Kind.Interrupt -> task = task.copy(activity = "stopping")
                else -> {}
            }
        }
        return task
    }

    /** A steer's words show at the end of its transcript as the person's sent line, under an id the home never writes. */
    fun crew(synced: PhoneCrew, intents: List<PhoneIntent>): PhoneCrew {
        val lines = intents.mapNotNull { intent ->
            val kind = intent.kind as? PhoneIntent.Kind.Steer
            if (kind == null || kind.task != synced.taskId) null
            else PhoneCrew.Line("$SENDING_PREFIX${intent.id}", "sent", kind.text, from = "captain")
        }
        return if (lines.isEmpty()) synced else synced.copy(lines = synced.lines + lines)
    }

    /** The id prefix of a steer the home has not shown yet (the iPhone's `PhoneCrew.Line.sendingPrefix`). */
    const val SENDING_PREFIX = "sending-"
}

/** A steer drawn at the tap that the home's transcript does not carry yet ([PhoneIntentFold.crew]). */
val PhoneCrew.Line.sending: Boolean get() = id.startsWith(PhoneIntentFold.SENDING_PREFIX)

/** The same card, put aside or brought back, as the home writes `minimized`. */
internal fun PhoneCard.minimizing(minimized: Boolean): PhoneCard =
    if (minimized) with("minimized", JsonPrimitive(true)) else PhoneCard.read(JsonObject(value - "minimized"))

/** Why a change shown at the tap was taken back, said once where the person is. */
data class PhoneChangeNotice(val words: String, val place: String? = null, val id: Long = System.nanoTime())
