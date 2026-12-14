package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * An open card's unsent draft as the first mate's computer keeps it for every screen that shows the card
 * (docs/card-authoring.md, "Unsent picks follow you"): the body's answers by question, the words in the card's own field
 * and the notes waiting to go with them.
 */
data class PhoneCardDraft(
    val cardId: String,
    /** The card's opening the draft belongs to (`lifecycleId`); null for a card written before openings were kept. */
    val lifecycle: String? = null,
    val revision: Int = 0,
    val answers: List<JsonElement> = emptyList(),
    val words: String = "",
    val notes: List<JsonElement> = emptyList(),
) {
    companion object {
        /** A draft as the computer sent it; null for anything else in its place. */
        fun read(value: JsonElement): PhoneCardDraft? {
            val cardId = value["cardId"].text?.takeIf { it.isNotEmpty() } ?: return null
            val revision = value["revision"].numeric ?: return null
            if (revision < 0 || revision != Math.rint(revision)) return null
            val words = value["words"].text ?: return null
            val answers = value["answers"] as? JsonArray ?: return null
            val notes = value["notes"] as? JsonArray ?: return null
            if (!answers.all { it["name"].text != null }) return null
            val lifecycle = value["lifecycle"]
            if (lifecycle != null && lifecycle !is JsonNull && lifecycle.text == null) return null
            return PhoneCardDraft(cardId, lifecycle.text, revision.toInt(), answers, words, notes)
        }
    }
}

/** The card's opening as the phone holds its card: Unknown sends nothing until the phone holds it. */
sealed interface PhoneDraftOpening {
    data object Unknown : PhoneDraftOpening
    data class Known(val lifecycle: String?) : PhoneDraftOpening
}

/** What a change asks to set, or another screen's change to take here. */
data class PhoneDraftParts(val answers: List<JsonElement>? = null, val words: String? = null, val notes: List<JsonElement>? = null)

/** This phone's own state of a card: what it holds, each null where it holds nothing. */
data class PhoneDraftLocal(val answers: List<JsonElement>? = null, val words: String? = null, val notes: List<JsonElement>? = null)

/** A pause that runs once unless cancelled. */
fun interface PhoneDraftTimer { fun cancel() }

/** What the phone's draft rules reach: the card state it holds, the computer, and the clock. */
class PhoneDraftDeps(
    val local: (String) -> PhoneDraftLocal,
    val opening: (String) -> PhoneDraftOpening,
    val apply: (String, PhoneDraftParts) -> Unit,
    /** Sends one change (`inf:cards:draft`) and returns the computer's answer; throws when it did not go or was lost. */
    val send: suspend (String, JsonElement) -> JsonElement,
    val canSend: () -> Boolean,
    /** Runs the closure once the person has paused for `PhoneContract.draftQuietMs`. */
    val later: (() -> Unit) -> PhoneDraftTimer,
    val scope: CoroutineScope,
)

/**
 * The phone's side of each open card's draft, ported from the iPhone's `PhoneDraftSync`, which follows the Mac's
 * `DraftSync` without its saved revisions. The phone reads every draft at each welcome, sends what changed here once the
 * person pauses, one request per card at a time with the newest change waiting behind it, and takes what another screen
 * changed from the `inf:cards:draft` live frame. A part changed here and not yet sent is never overwritten by another
 * screen's change. A part changed out of reach keeps the revision the phone had then, so it goes on return unless another
 * screen changed the same part meanwhile.
 */
class PhoneDraftSync(private val deps: PhoneDraftDeps) {
    private sealed interface Base {
        data object Latest : Base
        data class At(val revision: Int) : Base
    }

    private class Flight(val parts: Map<String, JsonElement>, val bases: Map<String, Base>)

    private val heard = mutableMapOf<String, PhoneCardDraft>()
    private val early = mutableMapOf<String, PhoneCardDraft>()
    private val dirty = mutableMapOf<String, MutableMap<String, Base>>()
    private val picked = mutableMapOf<String, MutableSet<String>>()
    private val flying = mutableMapOf<String, Flight>()
    private val timers = mutableMapOf<String, PhoneDraftTimer>()
    private val refused = mutableMapOf<String, MutableList<JsonElement>>()
    private var welcomed = false

    val enabled: Boolean get() = welcomed

    fun welcome(drafts: List<PhoneCardDraft>, cardIds: List<String>) {
        welcomed = true
        val byCard = drafts.associateBy { it.cardId }.toMutableMap()
        for (draft in early.values) if ((byCard[draft.cardId]?.revision ?: -1) < draft.revision) byCard[draft.cardId] = draft
        early.clear()
        for (cardId in (cardIds.toSet() + byCard.keys).sorted()) {
            if (deps.opening(cardId) == PhoneDraftOpening.Unknown) continue
            val read = byCard[cardId]
            if (read != null && !current(read)) continue
            adopt(read ?: PhoneCardDraft(cardId))
            flush(cardId)
        }
    }

    fun heardLive(draft: PhoneCardDraft) {
        if (!current(draft)) return
        if (welcomed) { adopt(draft); return }
        if ((early[draft.cardId]?.revision ?: -1) < draft.revision) early[draft.cardId] = draft
    }

    fun changed(cardId: String, before: PhoneDraftLocal, after: PhoneDraftLocal) {
        val was = parts(before)
        val now = parts(after)
        val expected = heardParts(cardId).toMutableMap()
        flying[cardId]?.parts?.let(expected::putAll)
        val marked = dirty[cardId] ?: mutableMapOf()
        var moved = false
        for ((part, value) in now) {
            if (was[part] == value) continue
            moved = true
            // The body's first reading has no answer before it, so an authored default is never a pick.
            val prior = was[part]
            if (part != WORDS && part != NOTES && prior != null && !hasPick(prior) && hasPick(value)) {
                picked.getOrPut(cardId) { mutableSetOf() } += part
            }
            val own = picked[cardId]?.contains(part) == true
            if (!differs(part, value, expected, own)) marked.remove(part)
            else if (part !in marked) marked[part] = if (deps.canSend()) Base.Latest else Base.At(revision(cardId))
        }
        dirty[cardId] = marked
        if (moved) schedule(cardId)
    }

    fun forget(cardId: String) {
        heard.remove(cardId); early.remove(cardId); dirty.remove(cardId); picked.remove(cardId); flying.remove(cardId)
        refused.remove(cardId)
        timers.remove(cardId)?.cancel()
    }

    private fun schedule(cardId: String) {
        if (!welcomed) return
        timers.remove(cardId)?.cancel()
        timers[cardId] = deps.later {
            timers.remove(cardId)
            flush(cardId)
        }
    }

    /** Sends what changed here, one request per card at a time: the parts changed at the oldest revision, naming it. */
    private fun flush(cardId: String) {
        if (!welcomed || cardId in timers || cardId in flying || !deps.canSend()) return
        val marked = dirty[cardId]?.takeIf { it.isNotEmpty() } ?: return
        val lifecycle = (deps.opening(cardId) as? PhoneDraftOpening.Known)?.lifecycle.let { it to (deps.opening(cardId) is PhoneDraftOpening.Known) }
        if (!lifecycle.second) return
        val local = parts(deps.local(cardId))
        val ready = marked.filter { (part, _) ->
            val value = local[part] ?: return@filter false
            !(part == WORDS && (value.text?.length ?: 0) > PhoneLimits.reply)
        }
        val taken = revision(cardId)
        fun since(base: Base) = (base as? Base.At)?.revision ?: taken
        for (at in ready.values.map(::since).toSortedSet()) {
            val sent = mutableMapOf<String, JsonElement>()
            val bases = mutableMapOf<String, Base>()
            for ((part, base) in ready) if (since(base) == at) { sent[part] = local.getValue(part); bases[part] = base }
            val change = change(at, lifecycle.first, sent)
            val key = change(0, lifecycle.first, sent)
            if (refused[cardId]?.contains(key) == true) continue
            sent.keys.forEach(marked::remove)
            send(cardId, change, key, at, Flight(sent, bases))
            return
        }
    }

    private fun send(cardId: String, change: JsonElement, key: JsonElement, since: Int, flight: Flight) {
        flying[cardId] = flight
        // A change that did not go waits out of reach, against the revision it went with.
        val unsent = {
            val again = dirty.getOrPut(cardId) { mutableMapOf() }
            for (part in flight.bases.keys) if (part !in again) again[part] = Base.At(since)
        }
        deps.scope.launch {
            val answer = try { deps.send(cardId, change) } catch (error: Throwable) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                if (flying[cardId] === flight) { flying.remove(cardId); unsent() }
                return@launch
            }
            // The card left, or opened anew, while this was on its way.
            if (flying[cardId] !== flight) return@launch
            flying.remove(cardId)
            answer["refused"].text?.let { reason ->
                if (reason == "closed") { forget(cardId); return@launch }
                refused.getOrPut(cardId) { mutableListOf() } += key
                unsent()
                flush(cardId)
                return@launch
            }
            val draft = answer["draft"]?.let(PhoneCardDraft::read) ?: run { unsent(); return@launch }
            // A part changed out of reach again while on its way goes against what the phone just kept, only where the
            // draft took the phone's change, not where a newer change passed it over.
            val passed = answer["passed"]["answers"].list.mapNotNull { it.text }.map(::answerPart).toMutableSet()
            if (answer["passed"]["words"].flag) passed += WORDS
            if (answer["passed"]["notes"].flag) passed += NOTES
            dirty[cardId]?.let { again ->
                for (part in flight.parts.keys) if (part !in passed) {
                    (again[part] as? Base.At)?.let { again[part] = Base.At(maxOf(it.revision, draft.revision)) }
                }
            }
            adopt(draft, flight.parts)
            flush(cardId)
        }
    }

    /** Takes a draft the computer said, unless the person changed that part here since and it has yet to go. */
    private fun adopt(draft: PhoneCardDraft, sent: Map<String, JsonElement>? = null) {
        val cardId = draft.cardId
        val before = heard[cardId]
        // An answer older than what the phone already took settles only what it refused.
        val stale = before != null && draft.revision < before.revision
        val latest = if (stale) before!! else draft
        val was = before?.let(::partsOf)
        val local = parts(deps.local(cardId))
        val marked = dirty[cardId]
        val flown = flying[cardId]?.parts
        val take = mutableMapOf<String, JsonElement>()
        for ((part, value) in partsOf(latest)) {
            val elsewhere = was == null || was[part] != value
            val refusedHere = sent?.get(part) != null && sent[part] != value
            if (!elsewhere && !refusedHere) continue
            if (marked?.get(part) != null || flown?.get(part) != null) continue
            // A value the phone already shows goes nowhere at the first take.
            if (was == null && local[part] == value) continue
            take[part] = value
        }
        if (!stale) heard[cardId] = draft
        if (take.isNotEmpty()) deps.apply(cardId, draftParts(take))
    }

    private fun current(draft: PhoneCardDraft) = deps.opening(draft.cardId) == PhoneDraftOpening.Known(draft.lifecycle)
    private fun revision(cardId: String) = heard[cardId]?.revision ?: 0
    private fun heardParts(cardId: String) = partsOf(heard[cardId] ?: PhoneCardDraft(cardId))

    companion object {
        private const val WORDS = "words"
        private const val NOTES = "notes"
        private fun answerPart(name: String) = "answer:$name"

        /** An answer worth a draft where the draft holds none for its question: the person's own. */
        fun ownAnswer(answer: JsonElement) = !answer["skipped"].flag && (answer["changed"].flag || answer["written"].text != null)

        /** Whether an answer holds a pick: a skip's Default is the card's, never one. */
        fun hasPick(answer: JsonElement) = !answer["skipped"].flag && (answer["values"].list.isNotEmpty() || answer["written"].text != null)

        private fun differs(part: String, value: JsonElement, heard: Map<String, JsonElement>, own: Boolean): Boolean {
            val there = heard[part] ?: return own || ownAnswer(value)
            return there != value
        }

        private fun partsOf(draft: PhoneCardDraft): Map<String, JsonElement> = buildMap {
            for (answer in draft.answers) answer["name"].text?.let { put(answerPart(it), answer) }
            put(WORDS, JsonPrimitive(draft.words))
            put(NOTES, JsonArray(draft.notes))
        }

        /** The phone's state as parts; words and notes it holds none of read as none. */
        private fun parts(local: PhoneDraftLocal): Map<String, JsonElement> = buildMap {
            for (answer in local.answers.orEmpty()) answer["name"].text?.let { put(answerPart(it), answer) }
            put(WORDS, JsonPrimitive(local.words ?: ""))
            put(NOTES, JsonArray(local.notes.orEmpty()))
        }

        private fun draftParts(parts: Map<String, JsonElement>): PhoneDraftParts {
            var words: String? = null
            var notes: List<JsonElement>? = null
            val answers = mutableListOf<JsonElement>()
            for (part in parts.keys.sorted()) {
                val value = parts.getValue(part)
                when (part) {
                    WORDS -> words = value.text ?: ""
                    NOTES -> notes = value.list
                    else -> answers += value
                }
            }
            return PhoneDraftParts(answers.takeIf { it.isNotEmpty() }, words, notes)
        }

        /** The change a request carries (`CardDraftChange`). */
        private fun change(since: Int, lifecycle: String?, parts: Map<String, JsonElement>): JsonElement {
            val named = draftParts(parts)
            val fields = mutableMapOf<String, JsonElement>("since" to JsonPrimitive(since))
            lifecycle?.let { fields["lifecycle"] = JsonPrimitive(it) }
            named.answers?.let { fields["answers"] = JsonArray(it) }
            named.words?.let { fields["words"] = JsonPrimitive(it) }
            named.notes?.let { fields["notes"] = JsonArray(it) }
            return JsonObject(fields)
        }

        /** The answers a body would read with another screen's answers in it: each one by its question's name. */
        fun withDraftAnswers(reading: List<JsonElement>, answers: List<JsonElement>): List<JsonElement> {
            val byName = answers.mapNotNull { a -> a["name"].text?.let { it to a } }.toMap()
            val kept = reading.map { a -> a["name"].text?.let(byName::get) ?: a }
            val known = kept.mapNotNull { it["name"].text }.toSet()
            return kept + answers.filter { (it["name"].text ?: "") !in known }
        }
    }
}

/**
 * Each open card's unsent draft on the phone, kept in memory while the app runs and shared with every other screen
 * through the first mate's computer. Nothing here is saved on the phone, and nothing is sent to anyone until the person
 * presses a button or sends a reply. Used on one thread, the session's.
 */
class PhoneCardDrafts(
    send: suspend (String, JsonElement) -> JsonElement,
    canSend: () -> Boolean,
    later: (() -> Unit) -> PhoneDraftTimer,
    scope: CoroutineScope,
) {
    private val _answers = MutableStateFlow<Map<String, JsonElement>>(emptyMap())
    /** Each card's answers as its body last read them, the reading's `answers` list. */
    val answers: StateFlow<Map<String, JsonElement>> = _answers.asStateFlow()
    private val _words = MutableStateFlow<Map<String, String>>(emptyMap())
    val words: StateFlow<Map<String, String>> = _words.asStateFlow()
    private val _notes = MutableStateFlow<Map<String, List<JsonElement>>>(emptyMap())
    val notes: StateFlow<Map<String, List<JsonElement>>> = _notes.asStateFlow()
    private val bodies = mutableMapOf<String, MutableMap<Any, (JsonElement) -> Boolean>>()
    private val typing = mutableSetOf<String>()
    private val waitingWords = mutableMapOf<String, Pair<String, String?>>()
    private val openings = mutableMapOf<String, String?>()
    private val sync = PhoneDraftSync(PhoneDraftDeps(
        local = ::local,
        opening = { if (it in openings) PhoneDraftOpening.Known(openings[it]) else PhoneDraftOpening.Unknown },
        apply = ::apply, send = send, canSend = canSend, later = later, scope = scope,
    ))

    /** Whether the computer keeps drafts, as a welcome's reading said. */
    val enabled: Boolean get() = sync.enabled

    /** The answers a body born now starts with. */
    fun fill(cardId: String): JsonElement = _answers.value[cardId] ?: JsonArray(emptyList())

    fun read(cardId: String, reading: JsonElement) {
        if (_answers.value[cardId] == reading) return
        val before = local(cardId)
        _answers.value = _answers.value + (cardId to reading)
        sync.changed(cardId, before, local(cardId))
    }

    fun type(cardId: String, typed: String) {
        val value = typed.ifEmpty { null }
        if (_words.value[cardId] == value) return
        val before = local(cardId)
        _words.value = _words.value.with(cardId, value)
        sync.changed(cardId, before, local(cardId))
    }

    fun note(cardId: String, queued: List<JsonElement>) {
        val value = queued.ifEmpty { null }
        if (_notes.value[cardId] == value) return
        val before = local(cardId)
        _notes.value = _notes.value.with(cardId, value)
        sync.changed(cardId, before, local(cardId))
    }

    /** The card's field holds the keyboard, or lets it go; words that waited on it show once it lets go. */
    fun typing(cardId: String, holds: Boolean) {
        if (holds) { typing += cardId; return }
        typing -= cardId
        val waiting = waitingWords.remove(cardId) ?: return
        if (_words.value[cardId] != waiting.second) return
        _words.value = _words.value.with(cardId, waiting.first.ifEmpty { null })
    }

    /** A body on screen for the card, which takes another screen's answers while it shows; call the result when it goes. */
    fun attach(cardId: String, fill: (JsonElement) -> Boolean): () -> Unit {
        val id = Any()
        bodies.getOrPut(cardId) { mutableMapOf() }[id] = fill
        return {
            bodies[cardId]?.remove(id)
            if (bodies[cardId]?.isEmpty() == true) bodies.remove(cardId)
        }
    }

    /** The computer's cards: a card that left lets its draft go; true when a card or opening arrived whose draft is read. */
    fun cards(cards: List<PhoneCard>): Boolean {
        val present = cards.associate { it.id to it.lifecycleId }
        var arrived = false
        for ((cardId, opening) in openings.toMap()) if (cardId !in present || present[cardId] != opening) drop(cardId)
        for ((cardId, opening) in present) if (cardId !in openings || openings[cardId] != opening) {
            arrived = true
            openings[cardId] = opening
        }
        return arrived
    }

    fun welcome(drafts: List<PhoneCardDraft>) {
        val held = openings.keys + _answers.value.keys + _words.value.keys + _notes.value.keys
        sync.welcome(drafts, held.sorted())
    }

    fun heard(draft: PhoneCardDraft) = sync.heardLive(draft)

    private fun drop(cardId: String) {
        sync.forget(cardId)
        openings.remove(cardId)
        _answers.value -= cardId; _words.value -= cardId; _notes.value -= cardId
        waitingWords.remove(cardId); typing -= cardId
    }

    private fun local(cardId: String) = PhoneDraftLocal(_answers.value[cardId]?.list, _words.value[cardId], _notes.value[cardId])

    private fun apply(cardId: String, parts: PhoneDraftParts) {
        parts.answers?.let { taken ->
            // A body on screen takes them at once; a preview's setting stays out, since a preview that refuses it keeps
            // and reads back its own.
            var filled = false
            for (fill in bodies[cardId]?.values.orEmpty().toList()) if (fill(JsonArray(taken))) filled = true
            val kept = if (filled) taken.filter { !it["json"].flag } else taken
            if (kept.isNotEmpty()) {
                val merged = JsonArray(PhoneDraftSync.withDraftAnswers(_answers.value[cardId]?.list.orEmpty(), kept))
                if (_answers.value[cardId] != merged) _answers.value = _answers.value + (cardId to merged)
            }
        }
        parts.words?.let { given ->
            if (cardId in typing) waitingWords[cardId] = given to _words.value[cardId]
            else { waitingWords.remove(cardId); _words.value = _words.value.with(cardId, given.ifEmpty { null }) }
        }
        parts.notes?.let { given -> _notes.value = _notes.value.with(cardId, given.ifEmpty { null }) }
    }

    private fun <V> Map<String, V>.with(key: String, value: V?): Map<String, V> =
        if (this[key] == value) this else if (value == null) this - key else this + (key to value)
}
