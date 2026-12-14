package com.getinfinitary.kit

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import java.net.URI
import java.net.URISyntaxException

/** An invitation the computer shows as a code or a link: `infinitary://join?as=view&at=…&key=…&code=…&also=…`. */
data class JoinLink(
    val addresses: List<String>,
    val pin: String,
    val code: String,
    val kind: String,
    /** The address its person typed, at the link's port, tried before the link's own. */
    val first: String? = null,
) {
    val computer: String get() = host(first ?: addresses[0]) ?: PhoneMessages.`phoneJoinYourComputer`()

    /** The routes in the order a join tries them: the typed address, then the link's own. */
    val routes: List<String>
        get() {
            val rest = PhoneAddresses.preferred(addresses)
            return first?.let { listOf(it) + rest.filter { address -> address != it } } ?: rest
        }

    fun trying(first: String): JoinLink = copy(first = first)

    /** The address its person typed at the link's own port, as a route; throws when it is not one. */
    fun typedAddress(host: String): String {
        val port = addresses[0].substringAfterLast(':')
        val address = "$host:$port"
        url(address, PhoneContract.pairPath)
        return address
    }

    companion object {
        private val keyShape = Regex("^[A-Za-z0-9_-]{43}$")
        private val addressShape = Regex("^(?:\\[[0-9a-fA-F:.]+\\]|[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}):[0-9]{1,5}$")
        private val fieldNames = setOf("as", "at", "key", "code", "also", "via")

        fun parse(input: String): JoinLink {
            val text = input.trim()
            if (text.toByteArray(Charsets.UTF_8).size > 4096) throw PhoneError.DamagedLink
            val uri = try { URI(text) } catch (_: URISyntaxException) { throw PhoneError.DamagedLink }
            if (uri.scheme != "infinitary" || uri.rawAuthority != "join" || !uri.rawPath.isNullOrEmpty() ||
                uri.rawFragment != null
            ) throw PhoneError.DamagedLink
            val fields = mutableMapOf<String, String>()
            for (item in uri.rawQuery?.split('&').orEmpty()) {
                val equals = item.indexOf('=')
                if (equals < 0) throw PhoneError.DamagedLink
                val name = decode(item.substring(0, equals))
                val value = decode(item.substring(equals + 1))
                if (name !in fieldNames || name in fields) throw PhoneError.DamagedLink
                fields[name] = value
            }
            val kind = fields["as"]
            val at = fields["at"]
            val pin = fields["key"]
            val code = fields["code"]
            if (kind !in setOf("mac", "view", "work") || at == null || pin == null || code == null ||
                !validKey(pin) || !validKey(code)
            ) throw PhoneError.DamagedLink
            if (kind == "work" || fields["via"] != null) throw PhoneError.UnsupportedLink
            val also = fields["also"]?.split(',')?.filter { it.isNotEmpty() }.orEmpty()
            if (also.size > 8) throw PhoneError.DamagedLink
            val addresses = mutableListOf<String>()
            for (address in listOf(at) + also) {
                url(address, PhoneContract.pairPath)
                if (address !in addresses) addresses += address
            }
            return JoinLink(addresses, pin, code, kind!!)
        }

        fun validKey(value: String): Boolean = keyShape.matches(value)

        /** The `https` (or `wss`) address of one path at `host:port`; throws on anything else, a user or a path among them. */
        fun url(address: String, path: String, websocket: Boolean = false): String {
            if (!addressShape.matches(address)) throw PhoneError.DamagedLink
            val port = address.substringAfterLast(':').toIntOrNull()
            if (port == null || port !in 1..65535) throw PhoneError.DamagedLink
            return "${if (websocket) "wss" else "https"}://$address$path"
        }

        /** The host part of `host:port`, brackets kept off an IPv6 address. */
        fun host(address: String): String? {
            if (!addressShape.matches(address)) return null
            return address.substringBeforeLast(':').removePrefix("[").removeSuffix("]")
        }

        private fun decode(part: String): String {
            val bytes = java.io.ByteArrayOutputStream()
            var index = 0
            while (index < part.length) {
                val char = part[index]
                if (char == '%') {
                    if (index + 2 >= part.length) throw PhoneError.DamagedLink
                    val byte = part.substring(index + 1, index + 3).toIntOrNull(16) ?: throw PhoneError.DamagedLink
                    bytes.write(byte); index += 3
                } else {
                    bytes.write(char.toString().toByteArray(Charsets.UTF_8)); index += 1
                }
            }
            return bytes.toString(Charsets.UTF_8)
        }
    }
}

/** The computer this phone joined. No invitation code, private key, card or feed content is saved in it. */
@Serializable
data class JoinedMac(
    val addresses: List<String>,
    val pin: String,
    @SerialName("deviceID") val deviceId: String,
    val name: String,
    /** The highest home number this phone heard (docs/devices.md, "Moving the first mate"); none before a move. */
    val homeNumber: Int? = null,
    val takeOver: String? = null,
    /** The computers that keep a copy, as the home last listed them; kept whole for the phase that reads them. */
    val standbys: JsonArray? = null,
)

/** Route preference that survives a local fallback and a relaunch: the shared private range first, names never resolved. */
object PhoneAddresses {
    fun isPrivate(address: String): Boolean {
        val host = JoinLink.host(address) ?: return false
        val parts = host.split('.')
        if (parts.size != 4 || !parts.all { part -> part.toIntOrNull()?.let { it in 0..255 && it.toString() == part } == true }) return false
        return parts[0] == "100" && parts[1].toInt() in 64..127
    }

    fun preferred(addresses: List<String>): List<String> {
        val unique = mutableListOf<String>()
        for (address in addresses) {
            if (address in unique || JoinLink.host(address) == null) continue
            unique += address
        }
        return unique.filter(::isPrivate) + unique.filterNot(::isPrivate)
    }
}
