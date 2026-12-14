package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.UUID

/** One of the computer's cards, read whole; the fields Home reads are named here, the rest stays in `value`. */
class PhoneCard private constructor(val value: JsonObject) {
    val id: String get() = value["id"].text!!

    /**
     * The welcome card the app wrote itself, and a card whose body carries the fact its title was saved from, read their
     * title in the app's language, as the Mac's `wordedTitle` and the iPhone's `PhoneCard.title`.
     */
    val title: String
        get() {
            val saved = value["title"].text!!
            return if (saved == PhoneContract.welcomeTitle && body.contains(PhoneContract.welcomeBodyMark)) {
                PhoneMessages.`welcomeTitle`()
            } else PhoneWords.cardText(saved, body)
        }

    /**
     * A button's label in the app's language when the body carries the fact it was saved from, as the Mac's
     * `wordedCardText` and the iPhone's `label(of:)`; null for a button that has none.
     */
    fun label(action: JsonElement): String? = action["label"].text?.let { PhoneWords.cardText(it, body) }

    val author: String get() = value["author"].text!!
    val meta: String? get() = value["meta"].text
    val firstmateModelChip: String? get() {
        if (author != "firstmate") return null
        val model = value["model"].text ?: return null
        val level = value["modelEffort"].text?.let { PhoneTaskFacts.levelWords[it] } ?: return model
        return PhoneMessages.cardModelAndEffort(level = level, model = model)
    }
    /** INF-2714: the first mate's own answer, whose head says first mate and names no task, as the Mac's `firstmateOwnCard`. */
    val isFirstmateOwn: Boolean get() = author == "firstmate" && meta == "firstmate"
    val body: String get() = value["body"].text!!
    val taskId: String? get() = value["taskId"].text
    val reviewTaskId: String? get() = value["reviewTaskId"].text
    val awaiting: String? get() = value["awaiting"].text
    val sentBackAt: Double? get() = value["sentBackAt"].numeric
    val offerId: String? get() = value["offerId"].text
    val lifecycleId: String? get() = value["lifecycleId"].text
    val currentUpdateId: String? get() = value["currentUpdateId"].text
    val currentUpdateSeen: Boolean get() = value["currentUpdateSeen"].flag
    val actions: List<JsonElement> get() = value["actions"].list
    val isPast: Boolean get() = !value["ending"].isNull

    /**
     * The ending as a past card's line words it, as the iPhone's `endingForWords`: the evidence actor "frame" names that
     * frame's author, never the captain, and the chosen button's label reads as the card's buttons do (`label`). The
     * ending in `value` stays as the computer sent it, the record of who chose.
     */
    val endingForWords: JsonElement?
        get() {
            val ending = value["ending"] as? JsonObject ?: return value["ending"]
            val words = ending.toMutableMap()
            if (ending["by"].text == "frame") words["by"] = JsonPrimitive(if (author == "crewmate") "crewmate" else "firstmate")
            ending["label"].text?.let { words["label"] = JsonPrimitive(PhoneWords.cardText(it, body)) }
            return JsonObject(words)
        }

    /** A past card's ending as its line reads, in words (`endingForWords`, then the contract's `PhonePastEnding`). */
    val endingWords: String?
        get() {
            val ending = endingForWords as? JsonObject ?: return null
            return PhonePastEnding.words(ending["how"].text, ending["by"].text, ending["label"].text)
        }
    val minimized: Boolean get() = value["minimized"].flag

    /** The panel card this row entry stands for, or null for one of the computer's cards. */
    val panelEntryId: String? get() = if (value["panelCard"] is JsonObject) id else null

    /** A copy with one field the intent layer folded in, never one the computer sent. */
    fun with(key: String, field: JsonElement): PhoneCard = PhoneCard(JsonObject(value + (key to field)))

    /** The answer a press sends with a card's button, as the iPhone's `submission`: which reading of the body it carries. */
    fun submission(reading: JsonElement? = null, fresh: Boolean = true): JsonObject {
        val fields = mutableMapOf<String, JsonElement>(
            "id" to JsonPrimitive(UUID.randomUUID().toString().uppercase()),
            "reading" to JsonPrimitive(if (reading == null) "none" else if (fresh) "fresh" else "fallback"),
        )
        for (key in listOf("offerId", "lifecycleId")) value[key]?.takeUnless { it is JsonNull }?.let { fields[key] = it }
        if (reading != null) {
            if (fresh) {
                for (key in listOf("questions", "questionsGap")) reading[key]?.takeUnless { it is JsonNull }?.let { fields[key] = it }
            } else fields["questionsGap"] = JsonPrimitive("no-fresh-reading")
        }
        return JsonObject(fields)
    }

    /**
     * Whether the default choice waits for answers: the body's reading counts a required question with no answer, as
     * the iPhone's `unanswered` and the Mac's footer read it. The runtime counts an optional question as answered, so
     * `answered` below `of` is a required one left open; before the body's first reading nothing waits.
     */
    fun waitsOnAnswers(reading: JsonElement?): Boolean {
        val of = reading["of"].numeric ?: return false
        return !isPast && (reading["answered"].numeric ?: 0.0) < of
    }

    /**
     * Whether the card's author is at work on it, as the iPhone's `working(firstmateBusy:taskActivity:)` reads it: the
     * first mate's own cards, and those it answers, while it is busy; a crewmate's while its task runs or starts.
     */
    fun working(firstmateBusy: Boolean, taskActivity: String?): Boolean {
        if (isPast) return false
        val firstmateAnswers = value["replies"] != JsonPrimitive(false) && value["answeredBy"].text == "firstmate"
        if (author == "firstmate" || firstmateAnswers) return firstmateBusy
        return taskActivity == "running" || taskActivity == "starting"
    }

    /** The task whose activity says whether its author works: none for the first mate's own card (INF-2714). */
    val workTaskId: String? get() = if (isFirstmateOwn) null else taskId ?: reviewTaskId

    /**
     * The lines the card's back shows, as the iPhone's `messages`: a past card's own, or else the computer's [thread]. A card
     * its author ended carries the computer's app line among them by when it ended (INF-3071), so a line written after it,
     * naming the work a reply started, reads under it.
     */
    fun messages(thread: JsonElement?): List<JsonElement> {
        if (isPast) return value["messages"].list
        val lines = thread["messages"].list
        val ended = value["ended"]
        val line = ended["line"].text ?: return lines
        val at = ended["at"].numeric ?: Double.POSITIVE_INFINITY
        val split = lines.indexOfFirst { (it["at"].numeric ?: 0.0) > at }.takeIf { it >= 0 } ?: lines.size
        val app = PhoneJson.obj("who" to JsonPrimitive("host"), "text" to JsonPrimitive(line), "at" to ended["at"])
        return lines.take(split) + app + lines.drop(split)
    }

    override fun equals(other: Any?): Boolean = other is PhoneCard && other.value == value
    override fun hashCode(): Int = value.hashCode()

    companion object {
        /** A card as the computer sent it; refuses one missing the fields every card has. */
        fun read(value: JsonElement): PhoneCard {
            val card = value as? JsonObject ?: throw PhoneError.InvalidReply
            if (card["id"].text == null || card["title"].text == null || card["author"].text == null ||
                card["body"].text == null || card["actions"] !is JsonArray
            ) throw PhoneError.InvalidReply
            return PhoneCard(card)
        }

        fun list(value: JsonElement): List<PhoneCard> = (value as? JsonArray ?: throw PhoneError.InvalidReply).map(::read)

        /**
         * A panel's card in Home's row (docs/android.md, "Panels"), held on this phone (`PhonePanelCards`), never one of the
         * computer's cards: it has no body, choices or thread of its own, and its panel's card view draws it.
         */
        fun panelCard(entry: PhonePanelCardEntry): PhoneCard = PhoneCard(PhoneJson.obj(
            "id" to JsonPrimitive(entry.entryId), "title" to JsonPrimitive(entry.title), "author" to JsonPrimitive("panel"),
            "body" to JsonPrimitive(""), "actions" to JsonArray(emptyList()),
            "panelCard" to PhoneJson.obj("panel" to JsonPrimitive(entry.panel), "id" to JsonPrimitive(entry.id), "revision" to JsonPrimitive(entry.revision)),
        ))

        /** A reply goes when its words fit and words wait, or a photo or note waits in the field to go with them. */
        fun canSendReply(text: String, carriesMore: Boolean = false): Boolean =
            text.length <= PhoneLimits.reply && (text.isNotBlank() || carriesMore)

        /**
         * A plan card's Critique (#426): its press starts a critique and leaves the card up for its choice, so it is
         * never the card's answer and the card stays on the stage (`PhoneSession.pressInPlace`), as the Mac keeps it.
         */
        fun isCritique(action: JsonElement): Boolean = action["critique"].flag
    }
}

/**
 * Where one of a card's parts that opens live, such as the architecture map, stands (`docs/ios.md`, "Cards", INF-3881):
 * its index among the body's parts and the part's own state, which its cover opens at and hands back to the card.
 */
data class PhoneCardPlace(val index: Int, val state: String) {
    val json: JsonObject get() = PhoneJson.obj("index" to JsonPrimitive(index), "state" to JsonPrimitive(state))

    companion object {
        /** The most a part's state may hold, in bytes of UTF-8, as the iPhone's host takes it. */
        const val STATE_BYTES = 4_096

        /** The place a body's `expand` names: a whole index from zero and a state of at most [STATE_BYTES]; null otherwise. */
        fun of(message: JsonElement?): PhoneCardPlace? {
            val index = message["index"].whole?.takeIf { it >= 0 } ?: return null
            val state = message["state"].text?.takeIf { it.toByteArray(Charsets.UTF_8).size <= STATE_BYTES } ?: return null
            return PhoneCardPlace(index, state)
        }
    }
}
