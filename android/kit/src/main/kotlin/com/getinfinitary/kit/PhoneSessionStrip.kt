package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The message area's rounds for [PhoneSession], which builds one and is its only caller: the newest page it reads, the
 * last turn folded over it and the project focus the reads ask for. Used on the session's one thread.
 */
internal class PhoneSessionStrip(
    private val scope: CoroutineScope,
    private val sessionContact: () -> PhoneReach,
    private val sessionGeneration: () -> Int,
    private val read: suspend (String, List<JsonElement>) -> JsonElement,
) {
    private val contact: PhoneReach get() = sessionContact()
    private val generation: Int get() = sessionGeneration()

    /** `lastTurn` read, for the strip; null when the computer holds none or sent a shape this phone cannot read. */
    private var turn: PhoneLastTurn? = null
    private val _stripRounds = MutableStateFlow<List<PhoneConversationRound>>(emptyList())
    val stripRounds: StateFlow<List<PhoneConversationRound>> = _stripRounds.asStateFlow()
    private val _conversationRevision = MutableStateFlow(0)
    val conversationRevision: StateFlow<Int> = _conversationRevision.asStateFlow()
    /** The conversation's newest rounds as last read; null before the first read and while the computer cannot answer it. */
    private var stripPage: List<PhoneConversationRound>? = null
    /** The last turn as `stripPage` was read, which says which of its messages were sent since (`sentSince`). */
    private var stripReadAt: PhoneLastTurn? = null
    private var stripFocus: String? = null // the project `stripPage` was read for
    /** The project the conversation's reads ask for, which the screens set from the phone's focus (`focusConversation`). */
    private var conversationFocus: String? = null
    private var stripReading: Job? = null
    private var stripOwed = false // something the strip shows changed while a read was out, so one more read follows it
    /** False once this connection's computer refused the read: an older one, which answers it at no later ask. */
    private var conversationReadable = true

    /** Back in reach, where a computer that refused the read before may be a newer one now. */
    fun reached() {
        conversationReadable = true; readStrip()
    }

    fun clear() {
        turn = null; stripPage = null; stripReadAt = null; stripFocus = null; conversationReadable = true; restrip()
    }

    fun folded(lastTurn: JsonElement?) {
        turn = lastTurn?.let { runCatching { PhoneLastTurn.read(it) }.getOrNull() }
        restrip()
    }

    fun focusConversation(project: String?) {
        val moved = project != conversationFocus
        conversationFocus = project
        if (project != stripFocus || (moved && stripReading != null)) readStrip()
    }

    /** The strip's rounds from the last turn and the page as they stand now. */
    private fun restrip() {
        _stripRounds.value = PhoneConversation.strip(turn, stripPage, stripReadAt)
    }

    /**
     * Reads the strip's page again, as many rounds as the strip shows; asks made while a read is out are owed one read
     * after it. A page read across a message sent meanwhile cannot say which messages it holds, and one read for a focus
     * since left is about another project, so neither shows: the turn's or the focus's change owes the read after it.
     */
    fun readStrip() {
        if (!conversationReadable || contact != PhoneReach.InReach) return
        if (stripReading != null) { stripOwed = true; return }
        val current = generation
        val asked = turn
        val focus = conversationFocus
        val query = buildMap<String, JsonElement> {
            put("limit", JsonPrimitive(PhoneConversation.roundsAtRest))
            focus?.let { put("projectId", JsonPrimitive(it)) }
        }
        stripReading = scope.launch {
            try {
                val page = PhoneConversationPage.read(read(PhoneRequest.`conversation`.raw, listOf(JsonObject(query)))).rounds
                if (current == generation && PhoneConversation.sentSince(asked, turn) == 0 && focus == conversationFocus) {
                    if (page != stripPage) { stripPage = page; _conversationRevision.value += 1 }; stripReadAt = turn; stripFocus = focus
                    restrip()
                }
            } catch (failed: Exception) {
                if (failed is CancellationException) throw failed
                // Out of reach or a lost answer keeps the page: the next reach reads again.
                if ((failed is PhoneError.Refused || failed is PhoneError.InvalidReply) && current == generation) unreadable()
            }
            stripReading = null
            if (stripOwed) { stripOwed = false; readStrip() }
        }
    }

    /** An older computer refused the read, so the strip shows the last turn alone until the next reach asks again. */
    private fun unreadable() {
        conversationReadable = false; stripPage = null; stripReadAt = null
        restrip()
    }
}
