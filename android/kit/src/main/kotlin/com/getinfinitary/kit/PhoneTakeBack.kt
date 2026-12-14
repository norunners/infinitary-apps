package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.ceil

/**
 * Taking back the newest message on the phone, the iPhone kit's `PhoneTakeBack` (docs/android.md, "The message box and
 * the Conversation"; docs/task-capture.md, "Taking back a message"): which strip round the revert icon and Edit may
 * name, and until when. The computer checks again and refuses past the minute.
 */
object PhoneTakeBack {
    /**
     * The message's id while the revert icon and Edit stand beside it: a message (never a card round) the computer named,
     * not taken back, accepted no longer ago than the window (`TAKE_BACK_WINDOW_MS`).
     */
    fun revertible(round: PhoneConversationRound, nowMs: Long): String? = if (remainingMs(round, nowMs) != null) round.askId else null

    /**
     * The message a draft marked by Edit still replaces: the newest message, not taken back. The window only gates
     * offering Edit, so a mark already shown outlives the minute.
     */
    fun replaces(replacing: String?, newest: PhoneConversationRound?): String? =
        replacing?.takeIf { newest != null && newest.kind == PhoneConversationRound.Kind.message && !newest.takenBack && newest.askId == it }

    /** How long until the round leaves the window, in ms; null once it has or never could. */
    fun remainingMs(round: PhoneConversationRound, nowMs: Long): Long? {
        if (round.kind != PhoneConversationRound.Kind.message || round.takenBack || round.askId == null) return null
        val sentAt = round.sentAt ?: return null
        val left = sentAt + PhoneContract.takeBackWindowMs - nowMs
        return if (left >= 0) ceil(left).toLong() + 1 else null
    }

    /** The last turn as the computer sent it, with the message `ask` marked taken back wherever it stands. */
    fun marking(turn: JsonElement?, ask: String): JsonElement? {
        val shown = turn as? JsonObject ?: return turn
        if (shown["askId"].text == ask) return JsonObject(shown + ("takenBack" to JsonPrimitive(true)))
        val previous = shown["previous"] as? JsonObject ?: return shown
        if (previous["askId"].text != ask) return shown
        return JsonObject(shown + ("previous" to JsonObject(previous + ("takenBack" to JsonPrimitive(true)))))
    }

    /** Whether the last turn holds the message `ask`, and whether taken back: null when it holds no round by that id. */
    fun takenBack(turn: JsonElement?, ask: String): Boolean? = when (ask) {
        turn["askId"].text -> turn["takenBack"].flag
        turn["previous"]["askId"].text -> turn["previous"]["takenBack"].flag
        else -> null
    }
}

/** The computer's answer to a take back (`takeBackResultSchema`): how far the message had got, or why it refused. */
data class PhoneTakeBackResult(val outcome: String, val reason: String?) {
    /** The message stands taken back: withdrawn, stopping or undoing, or refused because it already was. */
    val holds: Boolean get() = outcome != "refused" || reason == "taken-back"

    companion object {
        fun read(value: JsonElement): PhoneTakeBackResult {
            val f = PhoneFields.of(value)
            return PhoneTakeBackResult(f.string("outcome"), f.stringOr("reason"))
        }
    }
}
