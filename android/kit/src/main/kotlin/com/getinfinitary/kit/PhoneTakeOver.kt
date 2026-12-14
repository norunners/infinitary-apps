package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The phone's side of taking over (docs/devices.md, "Taking over from a phone"; `src/shared/standbyPhone.ts`), the
 * iPhone's `PhoneStandby`: each welcome names the computers that keep a copy of the record, with the pin of each one's
 * own key and where it listens, and the phone keeps them with its joined record. While the home is out of reach the
 * phone reaches each one there, shows what Take over rests on, and asks one to take over once the person confirmed it
 * with their fingerprint, face or screen lock. The computer that took over answers at the home's own key with the next
 * home number, which the phone already follows.
 */
data class PhoneStandby(val deviceId: String, val name: String, val pin: String, val listens: List<String>) {
    companion object {
        /**
         * The list a welcome or `inf:home:routes` carries; null when it carries none, as a home from before. An entry
         * that is not whole is left out, never guessed.
         */
        fun list(value: JsonElement?): List<PhoneStandby>? {
            val entries = value as? JsonArray ?: return null
            return entries.take(64).mapNotNull { entry ->
                val id = entry["deviceId"].text?.takeIf { it.isNotEmpty() && it.length <= 64 } ?: return@mapNotNull null
                val name = entry["name"].text?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                val pin = entry["pin"].text?.takeIf(JoinLink::validKey) ?: return@mapNotNull null
                val listens = (entry["listens"] as? JsonArray)?.map { it.text ?: return@mapNotNull null } ?: return@mapNotNull null
                PhoneStandby(id, name, pin, PhoneAddresses.preferred(listens).take(9))
            }
        }

        /** The computers that keep a copy, as the joined record keeps them. */
        fun of(mac: JoinedMac): List<PhoneStandby> = list(mac.standbys).orEmpty()

        internal fun json(standbys: List<PhoneStandby>): JsonArray = JsonArray(standbys.map {
            PhoneJson.obj("deviceId" to JsonPrimitive(it.deviceId), "name" to JsonPrimitive(it.name), "pin" to JsonPrimitive(it.pin),
                "listens" to JsonArray(it.listens.map(::JsonPrimitive)))
        })
    }
}

/** What one computer that keeps a copy says Take over rests on there (`inf:standby:offer`), as its own window shows it. */
data class PhoneTakeOverOffer(
    /** When its copy is from, in milliseconds since 1970; null while it holds no whole copy. */
    val copyAt: Long?,
    val homeName: String?,
    /** Where the home stands as that computer hears it. */
    val contact: Contact,
    /** When that computer last heard the home. */
    val heardAt: Long?,
    /** The home said it went to sleep before that computer lost it. */
    val slept: Boolean,
    val homeNumber: Int,
    /** Every other copy, as the home last said it, with whether it may be newer than this one. */
    val copies: List<Copy>,
    /** The home told that computer what taking over needs. */
    val ready: Boolean,
    /** That computer's answer to the last ask, in its own words. */
    val asked: Answer?,
) {
    enum class Contact(val raw: String) { Reaching("reaching"), InReach("in-reach"), Lost("lost"), Closed("closed") }
    data class Copy(val name: String, val copyAt: Long?, val newer: Boolean)
    enum class Asked(val raw: String) { Running("running"), Started("started"), Refused("refused") }
    /** That computer's answer to an ask, in its own words. */
    data class Answer(val state: Asked, val text: String)

    /**
     * Take over is offered there only while that computer has a whole copy, knows what it needs, and has lost the home
     * too: a home it still hears refuses the takeover there anyway.
     */
    val canTakeOver: Boolean get() = copyAt != null && ready && contact != Contact.InReach && asked?.state != Asked.Running

    companion object {
        fun read(value: JsonElement?): PhoneTakeOverOffer? {
            val home = value["home"] as? JsonObject ?: return null
            val contact = Contact.entries.firstOrNull { it.raw == home["contact"].text } ?: return null
            val number = value["homeNumber"].whole?.takeIf { it >= 1 } ?: return null
            val copies = value["copies"] as? JsonArray ?: return null
            val ready = value["ready"].bool ?: return null
            fun date(of: JsonElement?): Long? = of.numeric?.toLong()
            val asked = value["asked"].let { asked ->
                val state = Asked.entries.firstOrNull { it.raw == asked["state"].text }
                val text = asked["text"].text?.takeIf { it.isNotEmpty() }
                if (state != null && text != null) Answer(state, text) else null
            }
            return PhoneTakeOverOffer(
                copyAt = date(value["copyAt"]),
                homeName = home["name"].text?.takeIf { it.isNotEmpty() },
                contact = contact,
                heardAt = date(home["heardAt"]),
                slept = home["slept"].bool ?: false,
                homeNumber = number,
                copies = copies.take(64).mapNotNull { copy ->
                    val name = copy["name"].text?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                    Copy(name, date(copy["copyAt"]), copy["newer"].bool ?: false)
                },
                ready = ready,
                asked = asked,
            )
        }
    }
}

object PhoneTakeOver {
    /** The number a home says when its welcome names none: the first home's. */
    const val FIRST_HOME_NUMBER = 1

    /**
     * Whether a welcome is from a second home: the number this phone heard last, said with a takeover other than the one
     * it heard with that number (docs/devices.md, "Two homes with one number"). A phone that heard no takeover with that
     * number, as one from before, takes it.
     */
    fun secondHome(frame: JsonElement, mac: JoinedMac): Boolean {
        val heard = mac.takeOver ?: return false
        val number = frame["homeNumber"].whole ?: FIRST_HOME_NUMBER
        return number == (mac.homeNumber ?: FIRST_HOME_NUMBER) && frame["takeOver"].text != heard
    }

    /**
     * The joined record after a welcome it accepted: the takeover that made this home, kept beside its number, and the
     * computers that keep a copy; null when nothing changed. Read before the welcome's number is kept: a higher number
     * keeps its own takeover, or none when a move made it.
     */
    fun welcomed(mac: JoinedMac, frame: JsonElement): JoinedMac? {
        var next = mac
        val id = frame["takeOver"].text?.takeIf { it.isNotEmpty() && it.length <= 64 }
        val number = frame["homeNumber"].whole ?: FIRST_HOME_NUMBER
        val known = mac.homeNumber ?: FIRST_HOME_NUMBER
        if (number > known) next = next.copy(takeOver = id) else if (number == known && id != null) next = next.copy(takeOver = id)
        PhoneStandby.list(frame["standbys"])?.let { next = next.copy(standbys = PhoneStandby.json(it)) }
        return if (next == mac) null else next
    }

    /**
     * The joined record after `inf:home:routes`: the computers that keep a copy as the home now lists them. Its addresses
     * are the welcome's own, refreshed the same way.
     */
    fun routed(mac: JoinedMac, payload: JsonElement?): JoinedMac? {
        val routes = payload as? JsonObject ?: return null
        var next = mac
        (routes["addresses"] as? JsonArray)?.mapNotNull { it.text }?.let { addresses ->
            val refreshed = PhoneAddresses.preferred(addresses + mac.addresses).take(25)
            if (refreshed.isNotEmpty()) next = next.copy(addresses = refreshed)
        }
        PhoneStandby.list(routes["standbys"])?.let { next = next.copy(standbys = PhoneStandby.json(it)) }
        return if (next == mac) null else next
    }
}

/** Why an ask on a computer that keeps a copy did not answer. */
sealed class StandbyLinkError : Exception() {
    /** No address of that computer answered. */
    data object Unreachable : StandbyLinkError()
    /** That computer answered from before taking over from a phone. */
    data object NeedsUpdate : StandbyLinkError()
    /** That computer does not list this phone on its copy of the record. */
    data object NotListed : StandbyLinkError()
    /** It answered, refusing the ask, in its own words. */
    data class Refused(val words: String) : StandbyLinkError()
}

/** How the phone opens a link to a computer that keeps a copy: pinned to that computer's key, or a test's stand-in. */
fun interface StandbyDialer {
    suspend fun open(standby: PhoneStandby, address: String): PhoneSocket
}

/** The pinned dialer for a computer that keeps a copy: its own key, its `/phone` path and frame limit, this phone's key. */
class PinnedStandbyDialer(private val phone: PhoneIdentity) : StandbyDialer {
    override suspend fun open(standby: PhoneStandby, address: String): PhoneSocket {
        val transport = PinnedTransport(standby.pin, phone, PinnedTransport.Purpose.Connection)
        return try {
            val inner = transport.socket(address, PhoneStandbyContract.path, PhoneStandbyContract.maxFrameBytes)
            object : PhoneSocket by inner { override fun cancel(code: Int) { inner.cancel(code); transport.close() } }
        } catch (error: Throwable) {
            transport.close()
            throw error
        }
    }
}

/**
 * One ask on a computer that keeps a copy, over its own link for phones (`/phone`), pinned to that computer's own key and
 * answered only for a phone its copy of the record lists. Each ask opens its own link and closes it.
 */
class StandbyLink(private val dialer: StandbyDialer, private val dialLimitMs: Long = 10_000) {
    suspend fun ask(standby: PhoneStandby, channel: String, args: List<JsonElement> = emptyList()): JsonElement? {
        var lastError: StandbyLinkError = StandbyLinkError.Unreachable
        for (address in PhoneAddresses.preferred(standby.listens)) {
            val socket = try {
                withTimeoutOrNull(dialLimitMs) { dialer.open(standby, address) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                when ((error as? PhoneDialStatus)?.status) {
                    404 -> lastError = StandbyLinkError.NeedsUpdate
                    401, 403 -> lastError = StandbyLinkError.NotListed
                }
                null
            } ?: continue
            try {
                socket.send(PhoneJson.write(PhoneJson.obj("t" to JsonPrimitive("ask"), "id" to JsonPrimitive(1),
                    "channel" to JsonPrimitive(channel), "args" to JsonArray(args))))
                // A takeover may take as long as its work does, so the wait has no end of its own; a computer that drops off
                // the network meanwhile is found by the pings OkHttp sends, which end the socket once one goes unanswered.
                while (true) {
                    val text = try { socket.receive() } catch (error: CancellationException) { throw error } catch (_: Exception) { throw StandbyLinkError.Unreachable }
                    val answer = runCatching { PhoneJson.parse(text) }.getOrNull() as? JsonObject ?: continue
                    if (answer["id"].whole != 1) continue
                    when (answer["t"].text) {
                        "answer" -> return answer["value"]
                        "refused" -> throw StandbyLinkError.Refused(answer["error"].text ?: "")
                    }
                }
            } finally {
                socket.cancel(1000)
            }
        }
        throw lastError
    }

    /** What Take over rests on there. */
    suspend fun offer(standby: PhoneStandby): PhoneTakeOverOffer =
        PhoneTakeOverOffer.read(ask(standby, PhoneStandbyContract.offer)) ?: throw PhoneError.InvalidReply

    /**
     * The person's Take over, confirmed on this phone. `id` names the ask, so one asked again after a dropped link is the
     * same takeover. Answers once the work there started the first mate or refused.
     */
    suspend fun takeOver(standby: PhoneStandby, id: String): PhoneTakeOverOffer.Answer {
        val value = ask(standby, PhoneStandbyContract.takeOver, listOf(PhoneJson.obj("id" to JsonPrimitive(id.lowercase()))))
        val state = PhoneTakeOverOffer.Asked.entries.firstOrNull { it.raw == value["state"].text } ?: throw PhoneError.InvalidReply
        val text = value["text"].text ?: throw PhoneError.InvalidReply
        return PhoneTakeOverOffer.Answer(state, text)
    }
}
