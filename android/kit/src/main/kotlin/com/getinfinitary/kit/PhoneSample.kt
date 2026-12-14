package com.getinfinitary.kit

import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The made-up computer the first screen offers beside the ways in (docs/ios.md, "The sample"; docs/android.md, "The
 * sample"), the iPhone's `PhoneSampleHome`. It answers the connection's frames on this phone, in the computer's own
 * shapes, so the app's own views draw its cards, tasks and Activity, and no server is involved. Answers and messages stay
 * here: a card answered leaves the stack, a reply or a message gets one fixed answer, and anything else the sample cannot
 * do is refused in words that say so. Its words come from the catalog, so the sample reads in the phone's language.
 */
class PhoneSampleHome(now: Long = System.currentTimeMillis(), private val wall: () -> Long = System::currentTimeMillis) {
    /** Where the session says it dialed; nothing shows it. */
    val address = "sample" // i18n-exempt: an address the session keeps, never shown

    // A pin no real computer has, since a real one is a key's 43 letters, so nothing kept under a pin meets it.
    val mac = JoinedMac(addresses = emptyList(), pin = "sample", deviceId = "sample", name = PhoneMessages.`phoneSampleComputer`())

    private val lock = Any()
    private val cards: MutableList<MutableMap<String, JsonElement>> = sampleCards(now).toMutableList()
    private val tasks: MutableList<MutableMap<String, JsonElement>> = sampleTasks(now).toMutableList()
    private val feed: JsonArray = sampleFeed(now)
    private var turn: JsonObject? = null
    private val threads = mutableMapOf<String, List<JsonElement>>()
    private var sequence = 0
    private var boardSeq = 1
    private var socket: PhoneSampleSocket? = null

    /** A new connection to the sample; the one before it ends. */
    fun connect(): PhoneSampleSocket {
        val next = PhoneSampleSocket(this)
        val before = synchronized(lock) { socket.also { socket = next } }
        before?.cancel(1001)
        return next
    }

    /** Reads one frame from the phone and answers it, as the computer would, on the socket it came on. */
    internal fun hear(text: String, on: PhoneSampleSocket) {
        val frame = runCatching { PhoneJson.parse(text) }.getOrNull() as? JsonObject ?: return
        val answers: List<JsonObject> = synchronized(lock) {
            when (frame["t"].text) {
                "hello" -> listOf(PhoneJson.obj(
                    "t" to JsonPrimitive("welcome"), "epoch" to JsonPrimitive("sample"), "seq" to JsonPrimitive(sequence),
                    "catchUp" to JsonPrimitive("reload"), "access" to JsonPrimitive("full"),
                    "protocolVersion" to JsonPrimitive(PhoneContract.version), "name" to JsonPrimitive(mac.name),
                    "changes" to JsonArray(emptyList()),
                ))
                "invoke" -> {
                    val id = frame["id"].whole
                    val channel = frame["channel"].text
                    if (id == null || channel == null) emptyList() else invoke(id, channel, frame["args"].list)
                }
                else -> emptyList()
            }
        }
        for (answer in answers) on.deliver(PhoneJson.write(answer))
    }

    // MARK: answers, read under `lock`.

    private fun invoke(id: Int, channel: String, args: List<JsonElement>): List<JsonObject> {
        fun result(value: JsonElement) = PhoneJson.obj(
            "t" to JsonPrimitive("result"), "id" to JsonPrimitive(id), "ok" to JsonPrimitive(true), "value" to value,
        )
        val none = JsonObject(emptyMap())
        val card = args.firstOrNull().text
        when (channel) {
            PhoneContract.cards -> return listOf(result(cardList()))
            PhoneContract.feed -> return listOf(result(feed))
            PhoneRequest.`lastTurn`.raw -> return listOf(result(turn ?: JsonNull))
            PhoneRequest.`firstRun`.raw -> return listOf(result(PhoneJson.obj(
                "gateOpen" to JsonPrimitive(false), "welcomedAt" to JsonNull, "firstTurnAt" to JsonPrimitive(1),
            )))
            PhoneRequest.`board`.raw -> return listOf(result(board()))
            PhoneRequest.`conversationState`.raw -> return listOf(result(PhoneJson.obj("busy" to JsonPrimitive(false))))
            PhoneRequest.`computers`.raw -> return listOf(result(JsonArray(listOf(PhoneJson.obj(
                "id" to JsonPrimitive(mac.deviceId), "name" to JsonPrimitive(mac.name), "inReach" to JsonPrimitive(true),
            )))))
            PhoneRequest.`detail`.raw -> tasks.firstOrNull { it["id"].text == card }?.let { return listOf(result(JsonObject(it))) }
            // A started task's Crewmate tab reads both; an empty transcript keeps it from saying the session is unreadable.
            PhoneRequest.`crew`.raw -> return listOf(result(PhoneJson.obj(
                "taskId" to JsonPrimitive(card.orEmpty()), "earlier" to JsonPrimitive(0), "lines" to JsonArray(emptyList()),
            )))
            PhoneRequest.`live`.raw -> return listOf(result(PhoneJson.obj("text" to JsonPrimitive(""), "since" to JsonNull)))
            PhoneCardRequest.`thread`.raw -> return listOf(result(thread(card.orEmpty())))
            PhoneCardRequest.`seen`.raw, PhoneCardRequest.`seenUpdate`.raw -> return listOf(result(none))
            PhoneCardRequest.`act`.raw, PhoneCardRequest.`close`.raw, PhoneCardRequest.`noteDone`.raw -> {
                val index = cards.indexOfFirst { it["id"].text == card }
                if (index >= 0) {
                    val answered = cards.removeAt(index)
                    val pushes = mutableListOf(push("inf:cards", cardList()))
                    answered["taskId"].text?.let { task -> if (finish(task)) pushes += push("inf:tasks", board()) }
                    return listOf(result(none)) + pushes
                }
            }
            PhoneCardRequest.`minimize`.raw -> {
                val index = cards.indexOfFirst { it["id"].text == card }
                if (index >= 0) {
                    cards[index]["minimized"] = JsonPrimitive(args.getOrNull(1).bool ?: true)
                    return listOf(result(none), push("inf:cards", cardList()))
                }
            }
            PhoneCardRequest.`reply`.raw -> if (card != null && cards.any { it["id"].text == card }) {
                val words = args.getOrNull(1)["text"].text.orEmpty()
                val at = JsonPrimitive(wall())
                threads[card] = threads[card].orEmpty() + listOf(
                    PhoneJson.obj("who" to JsonPrimitive("captain"), "text" to JsonPrimitive(words), "at" to at),
                    PhoneJson.obj("who" to JsonPrimitive("firstmate"), "text" to JsonPrimitive(PhoneMessages.`phoneSampleReply`()), "at" to at),
                )
                return listOf(result(none), push("inf:cards:thread", thread(card)))
            }
            PhoneRequest.`converse`.raw -> {
                val first = args.firstOrNull()
                val words = first.text ?: first["text"].text.orEmpty()
                val previous = turn?.let { PhoneJson.obj("you" to (it["you"] ?: JsonPrimitive("")), "reply" to (it["reply"] ?: JsonNull)) } ?: JsonNull
                turn = PhoneJson.obj(
                    "you" to JsonPrimitive(words.trim()), "previous" to previous, "sentAt" to JsonPrimitive(wall()),
                    "reply" to PhoneJson.obj("text" to JsonPrimitive(PhoneMessages.`phoneSampleReply`())),
                )
                return listOf(result(PhoneJson.obj("ok" to JsonPrimitive(true))), push("inf:event", PhoneJson.obj("type" to JsonPrimitive("firstmate_reply"))))
            }
        }
        return listOf(PhoneJson.obj(
            "t" to JsonPrimitive("result"), "id" to JsonPrimitive(id), "ok" to JsonPrimitive(false),
            "error" to PhoneJson.obj("message" to JsonPrimitive(PhoneMessages.`phoneSampleRefused`())),
        ))
    }

    private fun push(channel: String, payload: JsonElement): JsonObject {
        sequence += 1
        return PhoneJson.obj(
            "t" to JsonPrimitive("push"), "seq" to JsonPrimitive(sequence), "channel" to JsonPrimitive(channel), "payload" to payload,
        )
    }

    private fun cardList() = JsonArray(cards.map(::JsonObject))

    private fun thread(card: String) = PhoneJson.obj("cardId" to JsonPrimitive(card), "messages" to JsonArray(threads[card].orEmpty()))

    /** The task a card was about is done once the card is answered, as the crew would finish it. */
    private fun finish(id: String): Boolean {
        val task = tasks.firstOrNull { it["id"].text == id } ?: return false
        task["status"] = JsonPrimitive("done"); task["activity"] = JsonPrimitive("idle"); task["closedReason"] = JsonPrimitive("completed")
        task["waitingCardId"] = JsonNull; task["closedAt"] = JsonPrimitive(wall())
        task["flags"] = PhoneJson.obj("blocked" to JsonPrimitive(false), "held" to JsonPrimitive(false), "needsYou" to JsonPrimitive(false))
        boardSeq += 1
        return true
    }

    private fun board() = PhoneJson.obj(
        "seq" to JsonPrimitive(boardSeq), "tasks" to JsonArray(tasks.map(::JsonObject)), "links" to JsonArray(emptyList()),
        "projects" to JsonArray(listOf(PhoneJson.obj(
            "id" to JsonPrimitive("p-sample"), "key" to JsonPrimitive("GDN"), "name" to JsonPrimitive(PhoneMessages.`phoneSampleProject`()),
            "archived" to JsonPrimitive(false),
        ))),
    )

    // MARK: the made-up work, in the phone's language.

    private companion object {
        const val MINUTE = 60_000L

        fun action(id: String, label: String, default: Boolean = false): JsonObject = PhoneJson.obj(
            "id" to JsonPrimitive(id), "label" to JsonPrimitive(label), "default" to if (default) JsonPrimitive(true) else null,
        )

        fun card(id: String, author: String, task: String?, at: Long, title: String, body: String, actions: List<JsonObject>) =
            mutableMapOf<String, JsonElement>(
                "id" to JsonPrimitive(id), "author" to JsonPrimitive(author), "createdAt" to JsonPrimitive(at),
                "title" to JsonPrimitive(title), "body" to JsonPrimitive(paragraph(body)), "actions" to JsonArray(actions),
            ).also { if (task != null) it["taskId"] = JsonPrimitive(task) }

        fun sampleCards(now: Long) = listOf(
            card("sample-photo", "firstmate", "sample-1", now - 12 * MINUTE,
                PhoneMessages.`phoneSampleCardPhotoTitle`(), PhoneMessages.`phoneSampleCardPhotoBody`(),
                listOf(action("sunflowers", PhoneMessages.`phoneSampleCardPhotoSunflowers`(), default = true),
                    action("beds", PhoneMessages.`phoneSampleCardPhotoBeds`()))),
            card("sample-friday", "firstmate", null, now - 30 * MINUTE,
                PhoneMessages.`phoneSampleCardFridayTitle`(), PhoneMessages.`phoneSampleCardFridayBody`(),
                listOf(action("friday", PhoneMessages.`phoneSampleCardFridayYes`(), default = true),
                    action("monday", PhoneMessages.`phoneSampleCardFridayNo`()))),
            card("sample-swap", "crewmate", "sample-2", now - 55 * MINUTE,
                PhoneMessages.`phoneSampleCardSwapTitle`(), PhoneMessages.`phoneSampleCardSwapBody`(), emptyList()),
        )

        fun sampleTasks(now: Long): List<MutableMap<String, JsonElement>> {
            fun task(number: Int, title: String, status: String, activity: String, minutes: Long, policy: String = "when-ready", waiting: String? = null) =
                mutableMapOf<String, JsonElement>(
                    "id" to JsonPrimitive("sample-$number"), "key" to JsonPrimitive("GDN-$number"), "projectId" to JsonPrimitive("p-sample"),
                    "parentId" to JsonNull, "kind" to JsonPrimitive("work"), "title" to JsonPrimitive(title), "goal" to JsonPrimitive(title),
                    "priority" to JsonPrimitive(2), "status" to JsonPrimitive(status), "activity" to JsonPrimitive(activity),
                    "closedReason" to if (status == "done") JsonPrimitive("completed") else JsonNull, "startPolicy" to JsonPrimitive(policy),
                    "flags" to PhoneJson.obj("blocked" to JsonPrimitive(false), "held" to JsonPrimitive(false), "needsYou" to JsonPrimitive(waiting != null)),
                    "blockedBy" to JsonArray(emptyList()), "children" to PhoneJson.obj("total" to JsonPrimitive(0), "closed" to JsonPrimitive(0)),
                    "assignee" to JsonPrimitive("crewmate"), "waitingCardId" to PhoneJson.of(waiting),
                    "createdAt" to JsonPrimitive(now - minutes * MINUTE), "updatedAt" to JsonPrimitive(now - minutes * MINUTE / 2),
                    "startedAt" to if (status == "open") JsonNull else JsonPrimitive(now - minutes * MINUTE / 2),
                    "closedAt" to if (status == "done") JsonPrimitive(now - minutes * MINUTE / 3) else JsonNull,
                )
            return listOf(
                task(1, PhoneMessages.`phoneSampleTaskPhoto`(), "active", "idle", 90, waiting = "sample-photo"),
                task(2, PhoneMessages.`phoneSampleTaskSwap`(), "done", "idle", 180),
                task(3, PhoneMessages.`phoneSampleTaskNewsletter`(), "active", "running", 40),
                task(4, PhoneMessages.`phoneSampleTaskContact`(), "open", "idle", 20, policy = "on-request"),
            )
        }

        fun sampleFeed(now: Long): JsonArray {
            fun line(kind: String, key: String?, text: String, at: Long) = PhoneJson.obj(
                "kind" to JsonPrimitive(kind), "taskKey" to key?.let(::JsonPrimitive), "text" to JsonPrimitive(text), "at" to JsonPrimitive(at),
            )
            return JsonArray(listOf(
                line("task_event", "GDN-4", PhoneMessages.`phoneSampleLineContact`(), now - 20 * MINUTE),
                line("task_event", "GDN-3", PhoneMessages.`phoneSampleLineNewsletter`(), now - 25 * MINUTE),
                line("firstmate_note", null, PhoneMessages.`phoneSampleLinePhoto`(), now - 12 * MINUTE),
                line("task_event", "GDN-2", PhoneMessages.`phoneSampleLineSwap`(), now - 60 * MINUTE),
            ).sortedByDescending { it["at"].numeric ?: 0.0 })
        }

        fun paragraph(words: String) = "<p>" + words.replace("&", "&amp;").replace("<", "&lt;") + "</p>"
    }
}

/**
 * The sample's connection: frames the session sends are answered by `PhoneSampleHome`, and its answers wait here for
 * the session's one reader, in order.
 */
class PhoneSampleSocket internal constructor(private val home: PhoneSampleHome) : PhoneSocket {
    private val messages = Channel<String>(Channel.UNLIMITED)
    @Volatile private var ended = false
    private var looked = 0

    override fun send(text: String) {
        if (ended) throw PhoneSocketEnded(null)
        home.hear(text, this)
    }

    override suspend fun receive(): String = messages.receiveCatching().getOrNull() ?: throw PhoneSocketEnded(null)

    internal fun deliver(text: String) { if (!ended) messages.trySend(text) }

    // The session's silence watch counts a pong it has not seen before as hearing the computer. The sample is on this
    // phone and always answers, as the iPhone's sample answers each ping at once, so every look finds one more pong.
    override val pongs: Int get() = ++looked

    override val closeCode: Int? get() = null

    override fun cancel(code: Int) {
        ended = true
        messages.close()
    }
}
