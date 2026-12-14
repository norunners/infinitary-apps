package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayOutputStream
import java.net.URI
import java.util.Base64

/**
 * A card's closed file-name namespace, the iPhone's `CardAssets` (`docs/ios.md`, "Cards"): the app's own copies of the
 * design system's fonts, and minted picture, project-font, recording, sound-clip, proof-log and data-file names read from
 * the computer through the pinned connection. It never opens an arbitrary URL or path. One loader belongs to one card body
 * or viewer and keeps what it read in memory only, up to [CACHE_BYTES] in all; a data file's text is read each time.
 *
 * `read` asks the computer for a card's file (`PhoneSession.readCardFile` in the app); `font` gives the app's own copy
 * of a design-system font by its file name, or null.
 */
class PhoneCardAssets(
    private val read: suspend (PhoneCardRequest, List<JsonElement>) -> JsonElement,
    private val font: (String) -> ByteArray?,
) {
    class Asset(val bytes: ByteArray, val contentType: String)

    private val cache = HashMap<String, Asset>()

    /** The file an address names, or `PhoneError.InvalidReply` for an address outside the namespace or a bad answer. */
    suspend fun load(address: String): Asset {
        cache[address]?.let { return it }
        val (host, name) = served(address) ?: throw PhoneError.InvalidReply
        val asset = when (host) {
            FONTS -> Asset(font(name) ?: throw PhoneError.InvalidReply, "font/woff2")
            MEDIA -> recording(name)
            else -> file(KINDS.getValue(host).first, name)
        }
        if (cache.values.sumOf { it.bytes.size } + asset.bytes.size <= CACHE_BYTES) cache[address] = asset
        return asset
    }

    /** A recording or sound clip, read in pieces of at most [PIECE_BYTES] whose size must hold still. */
    private suspend fun recording(name: String): Asset {
        val bytes = ByteArrayOutputStream()
        var size = 1L
        var contentType = ""
        while (bytes.size() < size) {
            val part = read(PhoneCardRequest.`media`, listOf(JsonPrimitive(name), JsonPrimitive(bytes.size()), JsonPrimitive(PIECE_BYTES)))
            val total = part["size"].numeric ?: throw PhoneError.InvalidReply
            if (total <= 0 || total > MEDIA_BYTES || total != Math.floor(total)) throw PhoneError.InvalidReply
            val data = decode(part["data"]) ?: throw PhoneError.InvalidReply
            if (data.isEmpty()) throw PhoneError.InvalidReply
            if (bytes.size() > 0 && size != total.toLong()) throw PhoneError.InvalidReply
            size = total.toLong()
            bytes.write(data)
            contentType = part["contentType"].text.orEmpty()
            if (bytes.size() > size) throw PhoneError.InvalidReply
        }
        return Asset(bytes.toByteArray(), contentType)
    }

    private suspend fun file(kind: PhoneCardRequest, name: String): Asset {
        val file = read(kind, listOf(JsonPrimitive(name)))
        val data = decode(file["data"] ?: JsonPrimitive("")) ?: throw PhoneError.InvalidReply
        if (data.size > FILE_BYTES) throw PhoneError.InvalidReply
        return Asset(data, file["contentType"].text.orEmpty())
    }

    /**
     * The text of a data file the card's body names (`docs/card-authoring.md`, "Data by reference"), from the computer's
     * copy by its minted name alone. No address serves it: the body's script asks for it through the page, which checks
     * the body names it. A name that is not minted asks the computer nothing.
     */
    suspend fun data(name: String): String {
        if (!DATA.matches(name)) throw PhoneError.Refused(PhoneMessages.`phoneCardWebNoDataFile`())
        val file = read(PhoneCardRequest.`data`, listOf(JsonPrimitive(name)))
        val text = file["data"].text
        if (text == null || text.toByteArray(Charsets.UTF_8).size > FILE_BYTES) throw PhoneError.Refused(PhoneMessages.`phoneCardWebDataUnreadable`())
        return text
    }

    /**
     * A diagram the card wrote out as an SVG picture (`DRAWING_SOURCE_PREFIX`), with the app's fonts it names put inside
     * it, since a picture loads nothing; any other source comes back as it is.
     */
    suspend fun withFaces(source: String): String {
        if (!source.startsWith(DRAWING_PREFIX)) return source
        val markup = percentDecoded(source.substring(DRAWING_PREFIX.length)) ?: return source
        val faces = mutableMapOf<String, String>()
        for (match in FACE.findAll(markup)) {
            val address = match.value
            if (address in faces) continue
            val face = runCatching { load(address) }.getOrNull() ?: continue
            if (face.contentType == "font/woff2") faces[address] = "data:font/woff2;base64," + Base64.getEncoder().encodeToString(face.bytes)
        }
        var embedded = markup
        for ((address, face) in faces) embedded = embedded.replace(address, face)
        return "data:image/svg+xml;base64," + Base64.getEncoder().encodeToString(embedded.toByteArray(Charsets.UTF_8))
    }

    companion object {
        const val PIECE_BYTES = 1_048_576
        const val MEDIA_BYTES = 16 * 1024 * 1024
        const val FILE_BYTES = 8 * 1024 * 1024
        const val CACHE_BYTES = 32 * 1024 * 1024
        const val DRAWING_PREFIX = "data:image/svg+xml;charset=utf-8,"
        private const val FONTS = "fonts"
        private const val MEDIA = "media"
        private val FONT = Regex("^[a-z0-9-]+\\.woff2$")
        private val DATA = Regex("^[A-Za-z0-9_-]{1,64}-[0-9a-f]{32}\\.json$")
        private val FACE = Regex("app-frame://fonts/[a-z0-9-]+\\.woff2")

        /** Each host the computer serves: what it is asked with and its names' extensions. */
        private val KINDS = mapOf(
            "images" to (PhoneCardRequest.`picture` to "png|jpg|webp"),
            "typefaces" to (PhoneCardRequest.`typeface` to "woff2|woff|ttf|otf"),
            // A demo recording, or a card's sound clip (docs/card-authoring.md, "Sound clips").
            MEDIA to (PhoneCardRequest.`media` to "mp4|gif|m4a|mp3|wav"),
            "logs" to (PhoneCardRequest.`log` to "txt|log|json"),
        )
        private val NAMES = KINDS.mapValues { (host, kind) ->
            // A proof log is named by its own SHA-256, so its name carries 64 hex digits; every other minted name 32.
            Regex("^[A-Za-z0-9_-]{1,64}-[0-9a-f]{${if (host == "logs") 64 else 32}}\\.(${kind.second})$")
        }

        /**
         * The host and file name of an address in the namespace: `app-frame://<host>/<name>`, with no user, port, query,
         * fragment or further path, and a name its host mints. Any other address is null and is never asked for.
         */
        fun served(address: String): Pair<String, String>? {
            val uri = runCatching { URI(address) }.getOrNull() ?: return null
            if (uri.scheme != "app-frame" || uri.rawUserInfo != null || uri.port != -1 || uri.rawQuery != null || uri.rawFragment != null) return null
            val host = uri.host ?: return null
            val path = uri.rawPath ?: return null
            if (!path.startsWith("/")) return null
            val name = path.substring(1)
            val pattern = if (host == FONTS) FONT else NAMES[host] ?: return null
            return if (pattern.matches(name)) host to name else null
        }

        private fun decode(data: JsonElement?): ByteArray? {
            val text = data.text ?: return null
            return runCatching { Base64.getDecoder().decode(text) }.getOrNull()
        }

        /** `%XX` escapes read as UTF-8, as `encodeURIComponent` wrote them; a broken escape is null. */
        private fun percentDecoded(text: String): String? {
            val bytes = ByteArrayOutputStream()
            var index = 0
            while (index < text.length) {
                val escape = text.indexOf('%', index)
                val plain = if (escape < 0) text.length else escape
                bytes.write(text.substring(index, plain).toByteArray(Charsets.UTF_8))
                if (escape < 0) break
                if (escape + 3 > text.length) return null
                val hex = text.substring(escape + 1, escape + 3)
                if (!hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
                bytes.write(hex.toInt(16))
                index = escape + 3
            }
            return runCatching { Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes.toByteArray())).toString() }.getOrNull()
        }
    }
}
