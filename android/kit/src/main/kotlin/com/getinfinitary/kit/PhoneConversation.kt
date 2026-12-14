package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlin.math.min

/**
 * The conversation (INF-6337's plan, INF-6366 on the phone; docs/ios.md, "Talk and tasks"): everything the captain did
 * directly and what came back, as the computer reads it a page at a time (`inf:conversation:thread`,
 * `src/shared/conversation.ts`). A round is one act of the captain's - a message to the first mate, a press of a card's
 * own button, or a line typed under a card - with what answered it.
 */
data class PhoneConversationRound(
    /** Unique and ordered with `at`; the page cursor names it. */
    val id: String,
    /** Milliseconds; 0 for a round the phone holds before the computer read it. */
    val at: Double,
    val kind: Kind,
    /** The captain's words, or for a choice the button's words. */
    val you: String,
    val card: Card?,
    /** The first mate's reply line: a message's, or a line typed under its own card's. */
    val reply: Reply?,
    val answer: Answer?,
    /** The message came from the captain's own command, not a window. */
    val through: Boolean,
    /** A line typed under the first mate's own card, which is also a message. */
    val typedAsMessage: Boolean,
    /** The captain took the message back (docs/task-capture.md, "Taking back a message"). */
    val takenBack: Boolean,
    /** The words of the message this one replaced, which the captain took back to send it. */
    val replaces: String?,
    /**
     * The message's id and when the computer accepted it, from the last turn, which a take back names; null on a round
     * the last turn does not hold, or from an older computer.
     */
    val askId: String?,
    val sentAt: Double?,
    /**
     * What the captain sent beside their words (`sent-pictures`, `sent-files`): the pictures, read one by one, and the
     * text files by name and size, with `words` their typed words without their previews.
     */
    val sent: PhoneSentPictures?,
    val files: List<PhoneSentFile>,
    val words: String?,
) {
    enum class Kind(val raw: String) {
        message("message"), choice("choice"), reply("reply");

        companion object {
            fun of(raw: String): Kind? = entries.firstOrNull { it.raw == raw }
        }
    }

    /** The card a round acted on, as it stands now. */
    data class Card(
        val id: String,
        val title: String,
        /** `cardPresentation`'s kind: note, decision or attention. */
        val presentation: String,
        val taskKey: String?,
    ) {
        companion object {
            fun read(value: JsonElement): Card {
                val f = PhoneFields.of(value)
                return Card(f.string("id"), f.string("title"), f.string("presentation"), f.stringOr("taskKey"))
            }
        }
    }

    /** The card author's first line after the captain's, in the card's thread. */
    data class Answer(val who: String, val text: String, val at: Double) {
        companion object {
            fun read(value: JsonElement): Answer {
                val f = PhoneFields.of(value)
                return Answer(f.string("who"), f.string("text"), f.double("at"))
            }
        }
    }

    data class Reply(
        val text: String,
        val problem: Boolean?,
        val eligibility: String?,
        val words: String?,
        /** The captain took the message back before any turn read it (`PhoneLastTurn.Reply.withdrawn`). */
        val withdrawn: Boolean?,
    ) {
        constructor(reply: PhoneLastTurn.Reply) : this(reply.text, reply.problem, reply.eligibility, reply.words, reply.withdrawn)

        /** The line as the phone shows it: its own words for a message withdrawn unread. */
        val shown: String get() = if (withdrawn == true) PhoneMessages.shellLastTurnRevertedUnread() else text
        /** The whole reply as the Conversation shows it. */
        val whole: String get() = if (withdrawn == true) shown else words ?: text

        companion object {
            fun read(value: JsonElement): Reply = Reply(PhoneLastTurn.Reply.read(value))
        }
    }

    /** The captain's words as the phone shows them: what they typed, never a file's preview the first mate read. */
    val shown: String get() = words ?: you

    /** One line for the round where it has no room for its rows: the words, or what it sent when it sent nothing else. */
    val cue: String get() = cueOf(shown, files)

    /**
     * The same round with what the last turn holds of it: the reply line, which a live reply reaches first, the id and
     * time a take back names, and whether it was taken back.
     */
    internal fun replying(held: PhoneLastRound): PhoneConversationRound = copy(
        reply = held.reply?.let(::Reply), askId = held.askId, sentAt = held.sentAt,
        takenBack = takenBack || held.takenBack == true,
    )

    /** Sent as a message, as the strip's rounds are: one typed under the first mate's card included (`sentAsMessage`). */
    val sentAsMessage: Boolean get() = kind == Kind.message || typedAsMessage

    companion object {
        /**
         * A message's one line, as the Mac's strip draws it (`LastTurn.tsx`): its words, or the first file it sent, or
         * the picture words for a message that sent only pictures.
         */
        internal fun cueOf(shown: String, files: List<PhoneSentFile>): String {
            if (shown.isNotBlank()) return shown
            return files.firstOrNull()?.shownName ?: PhoneMessages.phoneComposerPictureOnly()
        }

        fun read(value: JsonElement): PhoneConversationRound {
            val f = PhoneFields.of(value)
            val kind = Kind.of(f.string("kind")) ?: PhoneFields.refuse()
            return PhoneConversationRound(
                id = f.string("id"),
                at = f.double("at"),
                kind = kind,
                you = if (kind == Kind.choice) f.string("label") else f.string("you"),
                card = if (kind == Kind.message) null else f.obj("card", Card::read),
                reply = f.objOr("reply", Reply::read),
                answer = f.objOr("answer", Answer::read),
                through = f.has("through"),
                // A reply round names its first mate's reply line, null while none was given, only when it was also a message.
                typedAsMessage = kind == Kind.reply && f.has("reply"),
                takenBack = f.boolOr("takenBack") ?: false,
                replaces = f.stringOr("replaces"),
                askId = null,
                sentAt = null,
                // A shape this phone does not know is left out, as the Mac's view leaves it, never a round lost.
                sent = PhoneSentPictures.of(f.raw("sent")),
                files = PhoneSentFile.list(f.raw("files")),
                words = f.stringOr("words"),
            )
        }

        /** A message the phone holds before the computer read it: the last turn's, or one the message box is sending. */
        fun held(round: PhoneLastRound, id: String): PhoneConversationRound = PhoneConversationRound(
            id = id, at = 0.0, kind = Kind.message, you = round.you, card = null, reply = round.reply?.let(::Reply), answer = null,
            through = false, typedAsMessage = false, takenBack = round.takenBack == true, replaces = null, askId = round.askId,
            sentAt = round.sentAt, sent = null, files = round.files.orEmpty(), words = round.words,
        )
    }
}

data class PhoneConversationPage(
    /** Newest first. */
    val rounds: List<PhoneConversationRound>,
    /** Older rounds remain past the last one. */
    val more: Boolean,
) {
    companion object {
        fun read(value: JsonElement): PhoneConversationPage {
            val f = PhoneFields.of(value)
            return PhoneConversationPage(f.list("rounds", PhoneConversationRound::read), f.bool("more"))
        }
    }
}

/** The phone's reading of the conversation: the pages read so far, merged; and the strip's rounds. */
object PhoneConversation {
    /** The plan's rounds at rest: the strip shows the last two. */
    const val roundsAtRest = 2

    /** Newest first: a later time, then the greater id (`newerRound`). */
    fun newer(a: PhoneConversationRound, b: PhoneConversationRound): Boolean = if (a.at != b.at) a.at > b.at else a.id > b.id

    private val newestFirst = Comparator<PhoneConversationRound> { a, b -> if (newer(a, b)) -1 else if (newer(b, a)) 1 else 0 }

    /** Rounds from `page` replace the same ids; rounds read earlier stay. */
    fun merged(kept: List<PhoneConversationRound>, page: List<PhoneConversationRound>): List<PhoneConversationRound> {
        val byId = LinkedHashMap<String, PhoneConversationRound>()
        for (round in kept) byId[round.id] = round
        for (round in page) byId[round.id] = round
        return byId.values.sortedWith(newestFirst)
    }

    /** The two rounds the last turn holds, for a computer that cannot answer the read. */
    fun fallback(turn: PhoneLastTurn?): List<PhoneConversationRound> {
        if (turn == null) return emptyList()
        val rounds = mutableListOf(PhoneConversationRound.held(turn.round, "last:1"))
        turn.previous?.let { rounds += PhoneConversationRound.held(it, "last:0") }
        return rounds
    }

    /**
     * How many of the last turn's messages were sent after `read`, the last turn as a page was read: 0, 1 or 2. A newer
     * turn is one whose newest message is not `read`'s, or whose earlier one differs; one sent since keeps `read`'s
     * newest as its earlier one. The same words sent three times in a row read as none sent.
     */
    fun sentSince(read: PhoneLastTurn?, now: PhoneLastTurn?): Int {
        if (now == null) return 0
        if (read == null) return if (now.previous == null) 1 else 2
        if (now.you == read.you && now.previous?.you == read.previous?.you) return 0
        return if (now.previous?.you == read.you) 1 else 2
    }

    /**
     * The strip's rounds, newest first (INF-6337's plan, by the rule of the Mac's `stripRounds`): the page's order, times
     * and card rounds, with each message's reply taken from the last turn, which a live reply and a message sent from
     * this phone reach first. Only a message sent after the page was read (`readAt`, `sentSince`) comes before the page's
     * rounds; a message the page does not reach is older than all of them, or about another project than the one the page
     * was read for, and does not show. A page message is the last turn's message sent at its time; a computer that sends
     * no time reads every project, so its page messages are the last turn's in order. With no page - an older computer,
     * or before the first read - the last turn's two messages, as before.
     */
    fun strip(turn: PhoneLastTurn?, page: List<PhoneConversationRound>?, readAt: PhoneLastTurn?,
              cardRounds: Boolean = true, count: Int = roundsAtRest): List<PhoneConversationRound> {
        if (page == null) return fallback(turn).take(count)
        val held: List<PhoneLastRound> = turn?.let { listOf(it.round) + listOfNotNull(it.previous) }.orEmpty()
        val lag = min(sentSince(readAt, turn), held.size)
        val rounds = page.filter { cardRounds || it.sentAsMessage }.toMutableList()
        var next = lag
        for (index in rounds.indices) {
            val round = rounds[index]
            if (!round.sentAsMessage) continue
            val place = held.indices.firstOrNull { place ->
                val sentAt = held[place].sentAt ?: return@firstOrNull place == next && held[place].you == round.you
                place >= next && sentAt == round.at
            } ?: continue
            rounds[index] = round.replying(held[place]); next = place + 1
        }
        val sent = held.take(lag).mapIndexed { place, said ->
            PhoneConversationRound.held(said, if (place == 0) "held:${said.you}" else "held:1:${said.you}")
        }
        return (sent + rounds).take(count)
    }

    /**
     * A round the phone made itself, which no page of the computer's holds: one held before a read, or the last turn's
     * on a computer that cannot answer the read.
     */
    fun heldOnPhone(round: PhoneConversationRound): Boolean = round.at == 0.0

    /**
     * What the reading clock waits on before the older round may dissolve, or null while it must stay: a message's
     * completed reply line, or a card round, which is complete as it is drawn.
     */
    fun fadeKey(round: PhoneConversationRound): String? {
        if (round.sentAsMessage) {
            val reply = round.reply ?: return null
            if (reply.problem == true || reply.eligibility != "completed") return null
            return "${round.you}\u0000${reply.text}"
        }
        return round.id
    }

    /** A card the captain answered, once with their newest act on it. */
    data class Answered(val card: PhoneConversationRound.Card, val at: Double, val round: PhoneConversationRound)

    /** The cards the captain answered, newest first, each once, leaving out the ones still waiting on them. */
    fun answered(rounds: List<PhoneConversationRound>, waiting: Set<String>): List<Answered> {
        val seen = mutableSetOf<String>()
        return rounds.mapNotNull { round ->
            val card = round.card ?: return@mapNotNull null
            if (card.id in waiting || !seen.add(card.id)) null else Answered(card, round.at, round)
        }
    }

    /** A card's kind as a round names it (`cardPresentation`): a note has no buttons, a host's card asks for attention. */
    fun presentation(card: PhoneCard): String =
        if (card.actions.isEmpty()) "note" else if (card.author == "host") "attention" else "decision"

    /**
     * Cards waiting on the captain, newest first: every live card the computer shows, those put aside included; a card
     * its author ended, or one still waiting on its author's first close-out, waits on nothing of theirs (`onStage`).
     * The project focus leaves out the cards it holds off Home (`PhoneProjectFocus.holdsBack`).
     */
    fun waiting(cards: List<PhoneCard>, focus: String? = null, board: PhoneBoard? = null): List<PhoneCard> =
        cards.filter { (it.awaiting == null || it.sentBackAt != null) && it.value["ended"].isNull && !PhoneProjectFocus.holdsBack(it, focus, board) }
            .sortedByDescending { it.value["createdAt"].numeric ?: 0.0 }
}
