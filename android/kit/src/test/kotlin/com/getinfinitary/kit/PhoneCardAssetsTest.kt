package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.util.Base64
import kotlin.random.Random

/**
 * A card body's pictures, fonts, recordings, sound clips, proof logs and data files on Android, read as the iPhone's
 * `CardAssets` and card host read them (`docs/ios.md`, "Cards"; `docs/android.md`, "Cards and panels"): only a minted
 * name in the card's own namespace reaches the computer, and a recording comes back exactly as the computer holds it,
 * piece by piece.
 */
class PhoneCardAssetsTest {
    @Before fun words() = EnglishWords.use()

    /** What the loader asked the computer, and what a computer holding `files` answers. */
    private class Computer(val answer: (PhoneCardRequest, List<JsonElement>) -> JsonElement) {
        val asked = mutableListOf<Pair<PhoneCardRequest, List<JsonElement>>>()
        val fonts = mutableListOf<String>()
        val assets = PhoneCardAssets(
            read = { kind, args -> asked += kind to args; answer(kind, args) },
            font = { name -> fonts += name; WOFF2 },
        )
    }

    private fun refused(load: suspend () -> Unit): Boolean = runBlocking {
        try { load(); false } catch (_: PhoneError.InvalidReply) { true }
    }

    private fun file(data: ByteArray, type: String) =
        PhoneJson.obj("data" to JsonPrimitive(Base64.getEncoder().encodeToString(data)), "contentType" to JsonPrimitive(type))

    private fun piece(size: Number, data: ByteArray, type: String = "video/mp4") = PhoneJson.obj(
        "size" to JsonPrimitive(size), "data" to JsonPrimitive(Base64.getEncoder().encodeToString(data)),
        "contentType" to JsonPrimitive(type),
    )

    // Formal verification, the namespace rule (INF-11052): a card body's address reaches the computer only when it is
    // a minted picture, project-font, recording, sound-clip or proof-log name in its host's namespace, or the app's own
    // font by its file name; any other address asks the computer nothing. Each case takes a real name's shape and
    // changes one part of its address, so the expected answer is the change's own.
    @Test fun onlyAMintedNameInItsHostsNamespaceReachesTheComputer() {
        val random = Random(SEED)
        var reached = 0
        repeat(CASES) { case ->
            val host = HOSTS.keys.random(random)
            val name = mintedName(host, random)
            val change = CHANGES.filter { it.fits(host) }.random(random)
            val address = change.apply("app-frame://$host/$name", host, name, random)
            val computer = Computer { kind, _ ->
                if (kind == PhoneCardRequest.`media`) piece(4, MP4_START.copyOf(4)) else file(PNG_START, "image/png")
            }
            val wasRefused = refused { computer.assets.load(address) }
            val why = "case $case, ${change.name}: $address"
            if (change == Unchanged) {
                reached += 1
                assertFalse(why, wasRefused)
                if (host == "fonts") {
                    assertEquals(why, listOf(name), computer.fonts)
                    assertTrue("The app's own fonts never ask the computer: $why", computer.asked.isEmpty())
                } else {
                    val (kind, args) = computer.asked.single()
                    assertEquals(why, HOSTS.getValue(host).kind, kind)
                    assertEquals(why, JsonPrimitive(name), args.first())
                }
            } else {
                assertTrue(why, wasRefused)
                assertTrue("Nothing was asked for $why", computer.asked.isEmpty() && computer.fonts.isEmpty())
            }
        }
        assertTrue("Some cases keep a real name", reached > CASES / 20)
    }

    // Formal verification, the reading-back rule (INF-11052): a recording read in pieces gives back exactly the
    // computer's bytes, asked from where the last piece ended, and a size that changes between pieces, a size past 16 MB
    // or none, an empty piece, or bytes past the size are refused. Every size up to MAX_SIZE bytes, every way the
    // computer may cut it into pieces, and each fault at each piece.
    @Test fun aRecordingReadInPiecesIsTheComputersBytesOrRefused() {
        var cuts = 0
        for (size in 1..MAX_SIZE) {
            val bytes = MP4_START.copyOf(size)
            for (lengths in compositions(size)) {
                cuts += 1
                // The computer cuts its own bytes: its nth answer is the nth length from wherever it was asked, unless
                // `fault` answers that piece instead.
                fun computer(fault: (index: Int, piece: ByteArray) -> JsonElement?): Computer {
                    var answered = 0
                    return Computer { kind, args ->
                        assertEquals(PhoneCardRequest.`media`, kind)
                        assertEquals("Each piece is asked at most the piece length", JsonPrimitive(PhoneCardAssets.PIECE_BYTES), args[2])
                        val start = args[1].numeric!!.toInt()
                        val index = answered++
                        val piece = bytes.copyOfRange(minOf(start, size), minOf(size, start + lengths.getOrElse(index) { size }))
                        fault(index, piece) ?: piece(size, piece)
                    }
                }

                val whole = computer { _, _ -> null }
                val read = runBlocking { whole.assets.load(RECORDING) }
                assertArrayEquals("$lengths", bytes, read.bytes)
                assertEquals("video/mp4", read.contentType)
                val starts = lengths.runningFold(0) { at, length -> at + length }.dropLast(1)
                assertEquals("$lengths", starts.map { JsonPrimitive(it) }, whole.asked.map { it.second[1] })

                for (at in lengths.indices) {
                    fun refusedWhen(what: String, fault: (piece: ByteArray) -> JsonElement) = assertTrue("$what at piece $at of $lengths", refused {
                        computer { index, piece -> if (index == at) fault(piece) else null }.assets.load(RECORDING)
                    })
                    refusedWhen("an empty piece") { piece(size, ByteArray(0)) }
                    refusedWhen("no size") { PhoneJson.obj("data" to JsonPrimitive(Base64.getEncoder().encodeToString(it))) }
                    refusedWhen("a size of nothing") { piece(0, it) }
                    refusedWhen("a size past 16 MB") { piece(PhoneCardAssets.MEDIA_BYTES + 1, it) }
                    refusedWhen("a size in part of a byte") { piece(size + 0.5, it) }
                    if (at > 0) refusedWhen("a size that changed") { piece(size + 1, it) }
                    if (at == lengths.lastIndex) refusedWhen("a byte past the size") { piece(size, it + 0x2A) }
                }
            }
        }
        assertEquals("Every way to cut each size", (1..MAX_SIZE).sumOf { 1 shl (it - 1) }, cuts)
    }

    @Test fun aRecordingAsLongAs16MbIsReadAndOneByteMoreIsRefused() {
        val limit = PhoneCardAssets.MEDIA_BYTES
        val pieceBytes = PhoneCardAssets.PIECE_BYTES
        val recording = ByteArray(limit) { (it % 251).toByte() }
        val computer = Computer { _, args ->
            val start = args[1].numeric!!.toInt()
            piece(limit, recording.copyOfRange(start, minOf(limit, start + pieceBytes)))
        }
        val read = runBlocking { computer.assets.load(RECORDING) }
        assertArrayEquals(recording, read.bytes)
        assertEquals(limit / pieceBytes, computer.asked.size)
        assertTrue(refused { Computer { _, _ -> piece(limit + 1, ByteArray(pieceBytes)) }.assets.load(RECORDING) })
    }

    @Test fun aPictureOrLogPast8MbIsRefused() {
        val limit = PhoneCardAssets.FILE_BYTES
        val atLimit = Computer { _, _ -> file(ByteArray(limit), "image/png") }
        assertEquals(limit, runBlocking { atLimit.assets.load(PICTURE) }.bytes.size)
        assertTrue(refused { Computer { _, _ -> file(ByteArray(limit + 1), "text/plain") }.assets.load(LOG) })
    }

    @Test fun aFileReadOnceIsKeptForTheBodyAndNotAskedAgain() {
        val computer = Computer { _, _ -> file(PNG_START, "image/png") }
        val first = runBlocking { computer.assets.load(PICTURE) }
        val again = runBlocking { computer.assets.load(PICTURE) }
        assertArrayEquals(PNG_START, again.bytes)
        assertEquals(first.contentType, again.contentType)
        assertEquals(1, computer.asked.size)
    }

    @Test fun aDiagramCarriesTheAppsFontsItNamesInsideItself() {
        val markup = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 750 120"><style>@font-face{font-family:"Space Grotesk";""" +
            """src:url("app-frame://fonts/spacegrotesk-latin.woff2") format("woff2")}</style>""" +
            """<text x="120" y="66" font-family="Space Grotesk">Outer buoy</text></svg>"""
        val source = PhoneCardAssets.DRAWING_PREFIX + encodeUriComponent(markup)
        val computer = Computer { _, _ -> fail("A font is the app's own"); JsonPrimitive(0) }
        val drawn = runBlocking { computer.assets.withFaces(source) }

        val prefix = "data:image/svg+xml;base64,"
        assertTrue(drawn.startsWith(prefix))
        val embedded = String(Base64.getDecoder().decode(drawn.removePrefix(prefix)), Charsets.UTF_8)
        val face = "data:font/woff2;base64," + Base64.getEncoder().encodeToString(WOFF2)
        assertEquals(markup.replace("app-frame://fonts/spacegrotesk-latin.woff2", face), embedded)
        assertEquals(listOf("spacegrotesk-latin.woff2"), computer.fonts)
        assertEquals("A picture is not a diagram", PICTURE, runBlocking { computer.assets.withFaces(PICTURE) })
    }

    // Formal verification, the data-file rule (INF-11137): a card body's request for a data file reaches the computer
    // only for a minted data-file name - an owner of 1 to 64 letters, digits, underscores or hyphens, a hyphen, 32
    // lowercase hex digits and `.json` (docs/card-authoring.md, "Data by reference") - and asks for exactly that name;
    // any other name asks the computer nothing and is refused with the words the card's script hears. Each case takes a
    // real name's shape and changes one part of it, so the expected answer is the change's own.
    @Test fun onlyAMintedDataFileNameReachesTheComputer() {
        val random = Random(DATA_SEED)
        var reached = 0
        repeat(CASES) { case ->
            val name = "${OWNERS.random(random)}-${hex(32, random)}.json"
            val change = DATA_CHANGES.random(random)
            val asked = change.apply(name, random)
            val computer = Computer { _, _ -> PhoneJson.obj("data" to JsonPrimitive(MAP_DATA)) }
            val read = runBlocking { runCatching { computer.assets.data(asked) } }
            val why = "case $case, ${change.name}: $asked"
            if (change == DataUnchanged) {
                reached += 1
                assertEquals(why, MAP_DATA, read.getOrThrow())
                assertEquals(why, listOf(PhoneCardRequest.`data` to listOf<JsonElement>(JsonPrimitive(name))), computer.asked)
            } else {
                assertEquals(why, PhoneMessages.`phoneCardWebNoDataFile`(), (read.exceptionOrNull() as? PhoneError.Refused)?.reason)
                assertTrue("Nothing was asked for $why", computer.asked.isEmpty() && computer.fonts.isEmpty())
            }
        }
        assertTrue("Some cases keep a real name", reached > CASES / 20)
    }

    @Test fun aDataFileIsItsTextUpTo8MbOrRefusedAsUnreadable() {
        // docs/card-authoring.md, "Data by reference": a data file is at most 8 MB (MAX_DATA_FILE_BYTES). Two-byte
        // letters fill it, so the bound counts the text's UTF-8 bytes, not its letters.
        val full = "é".repeat(8 * 1024 * 1024 / 2)
        fun read(answer: JsonElement) = runBlocking { runCatching { Computer { _, _ -> answer }.assets.data(DATA_FILE) } }
        assertEquals(full, read(PhoneJson.obj("data" to JsonPrimitive(full))).getOrThrow())
        for ((what, answer) in listOf(
            "a byte past 8 MB" to PhoneJson.obj("data" to JsonPrimitive(full + "a")),
            "no text" to PhoneJson.obj("contentType" to JsonPrimitive("application/json")),
            "a number" to PhoneJson.obj("data" to JsonPrimitive(42)),
        )) assertEquals(what, PhoneMessages.`phoneCardWebDataUnreadable`(), (read(answer).exceptionOrNull() as? PhoneError.Refused)?.reason)
    }

    @Test fun aDataFileHasNoAddressThatLoads() {
        // docs/card-authoring.md, "Data by reference": no host of the frame scheme serves a data file's address.
        val computer = Computer { _, _ -> fail("A data file is read only through the body's request"); JsonPrimitive(0) }
        assertTrue(refused { computer.assets.load("app-frame://data/$DATA_FILE") })
        assertTrue(computer.asked.isEmpty())
    }

    /** One way a data file's name can differ from a minted one. */
    private class DataChange(val name: String, val apply: (name: String, random: Random) -> String)

    /** One way an address can differ from a minted one: what it does to the address, given its host and name. */
    private class Change(
        val name: String,
        val fits: (host: String) -> Boolean = { true },
        val apply: (address: String, host: String, name: String, random: Random) -> String,
    )

    /** Writes text as JavaScript's `encodeURIComponent` does, as a card's runtime writes a diagram's source. */
    private fun encodeUriComponent(text: String): String = buildString {
        for (byte in text.toByteArray(Charsets.UTF_8)) {
            val char = (byte.toInt() and 0xFF).toChar()
            if (char.isLetterOrDigit() && char.code < 128 || char in "-_.!~*'()") append(char) else append("%%%02X".format(byte.toInt() and 0xFF))
        }
    }

    private data class Host(val kind: PhoneCardRequest?, val extensions: List<String>, val digits: Int)

    private companion object {
        const val SEED = 11052L
        const val DATA_SEED = 11137L
        const val CASES = 6_000
        const val MAX_SIZE = 8

        /** The first bytes of an MP4 recording's `ftyp` box, then its brand. */
        val MP4_START = byteArrayOf(0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D)
        val PNG_START = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        val WOFF2 = byteArrayOf(0x77, 0x4F, 0x46, 0x32, 0, 1, 0, 0)

        const val PICTURE = "app-frame://images/8e3f395c-0f9a1c2e4b6d8f00a1b2c3d4e5f60718.png"
        const val RECORDING = "app-frame://media/8e3f395c-9c0d1e2f3a4b5c6d7e8f901a2b3c4d5e.mp4"
        const val LOG = "app-frame://logs/8e3f395c-4b1f0e2d3c4a5968778695a4b3c2d1e0f0e1d2c3b4a5968778695a4b3c2d1e0f.log"
        const val DATA_FILE = "8e3f395c-5d4c3b2a19087f6e5d4c3b2a19087f6e.json"

        /** The start of an architecture map's data, as a card's map part reads it, with letters past ASCII. */
        const val MAP_DATA = "{\"version\":1,\"title\":\"Phone app\",\"parts\":[{\"id\":\"cards\",\"name\":\"Cards\"," +
            "\"why\":\"Draws the computer’s cards — 卡片 — in a sandboxed frame\"}]}"

        /** Each host the computer serves, with the extensions its names carry (`src/shared/cardPictures.ts`). */
        val HOSTS = mapOf(
            "images" to Host(PhoneCardRequest.`picture`, listOf("png", "jpg", "webp"), 32),
            "typefaces" to Host(PhoneCardRequest.`typeface`, listOf("woff2", "woff", "ttf", "otf"), 32),
            "media" to Host(PhoneCardRequest.`media`, listOf("mp4", "gif", "m4a", "mp3", "wav"), 32),
            "logs" to Host(PhoneCardRequest.`log`, listOf("txt", "log", "json"), 64),
            // The design system's own fonts, which the app keeps: never asked of the computer.
            "fonts" to Host(null, listOf("woff2"), 0),
        )

        /** Who keeps a card's files: a task's id, a crewmate's, or the startup note's own owner. */
        val OWNERS = listOf("8e3f395c", "phone-fixture", "release-notes", "c7d2a91f-41b8-4e0a-9d6c-2b5f8e3a1c70", "task_42")
        val FONTS = listOf("spacegrotesk-latin.woff2", "jetbrainsmono-latin.woff2", "spacegrotesk-latin-ext.woff2")
        val HEX = "0123456789abcdef"

        fun hex(count: Int, random: Random) = String(CharArray(count) { HEX[random.nextInt(16)] })

        fun mintedName(host: String, random: Random): String {
            if (host == "fonts") return FONTS.random(random)
            val kind = HOSTS.getValue(host)
            return "${OWNERS.random(random)}-${hex(kind.digits, random)}.${kind.extensions.random(random)}"
        }

        val Unchanged = Change("unchanged") { address, _, _, _ -> address }

        val CHANGES = listOf(
            Unchanged, Unchanged, Unchanged,
            Change("another scheme") { address, _, _, random ->
                listOf("https", "http", "file", "content", "app-frames", "javascript").random(random) + address.removePrefix("app-frame")
            },
            Change("another host") { _, _, name, random ->
                "app-frame://${listOf("pictures", "image", "font", "log", "localhost", "appassets.androidplatform.net").random(random)}/$name"
            },
            Change("a user") { _, host, name, _ -> "app-frame://card@$host/$name" },
            Change("a port") { _, host, name, random -> "app-frame://$host:${random.nextInt(1, 65_536)}/$name" },
            Change("a query") { address, _, _, _ -> "$address?v=2" },
            Change("a fragment") { address, _, _, _ -> "$address#top" },
            Change("a further path") { _, host, name, random ->
                listOf("app-frame://$host/sub/$name", "app-frame://$host/../$name", "app-frame://$host//$name", "app-frame://$host/$name/").random(random)
            },
            Change("an escaped character") { _, host, name, random ->
                val at = random.nextInt(name.length)
                "app-frame://$host/${name.substring(0, at)}%${"%02X".format(name[at].code)}${name.substring(at + 1)}"
            },
            Change("another extension") { _, host, name, random ->
                val own = HOSTS.getValue(host).extensions
                val other = (HOSTS.values.flatMap { it.extensions } + listOf("svg", "html", "js", "PNG")).filter { it !in own }.random(random)
                "app-frame://$host/${name.substringBeforeLast('.')}.$other"
            },
            Change("a hash one digit short or long", fits = { it != "fonts" }) { _, host, name, random ->
                val stem = name.substringBeforeLast('.')
                val changed = if (random.nextBoolean()) stem.dropLast(1) else stem + HEX[random.nextInt(16)]
                "app-frame://$host/$changed.${name.substringAfterLast('.')}"
            },
            Change("a capital in the name") { _, host, name, _ ->
                // The owner may hold capitals; the hash and a design-system font's name may not.
                val stem = name.substringBeforeLast('.')
                val hash = if (host == "fonts") stem else stem.substringAfterLast('-')
                val changed = stem.dropLast(hash.length) + hash.uppercase().let { if (it == hash) it + "A" else it }
                "app-frame://$host/$changed.${name.substringAfterLast('.')}"
            },
            Change("an owner outside the minted set") { _, host, name, random ->
                val rest = if (host == "fonts") name.removePrefix(name.substringBefore('-')) else "-" + name.substringAfterLast('-')
                val owner = listOf("a".repeat(65), "", "task.one", "task one", "täsk").random(random)
                "app-frame://$host/${if (host == "fonts") "$owner.$rest" else owner + rest}"
            },
            Change("a space or line break") { address, _, _, random -> address + listOf(" ", "%20", "\n", "%0A").random(random) },
        )

        val DataUnchanged = DataChange("unchanged") { name, _ -> name }

        val DATA_CHANGES = listOf(
            DataUnchanged, DataUnchanged, DataUnchanged,
            DataChange("its address") { name, random -> listOf("app-frame://data/", "app-frame://images/", "https://example.com/").random(random) + name },
            DataChange("a path") { name, random -> listOf("../$name", "sub/$name", "/$name", "./$name", "$name/").random(random) },
            DataChange("another extension") { name, random ->
                name.removeSuffix(".json") + listOf(".JSON", ".json5", ".txt", ".js", ".html", ".png", "").random(random)
            },
            DataChange("a hash one digit short or long") { name, random ->
                val stem = name.removeSuffix(".json")
                (if (random.nextBoolean()) stem.dropLast(1) else stem + HEX[random.nextInt(16)]) + ".json"
            },
            DataChange("a capital in the hash") { name, _ ->
                val hash = name.removeSuffix(".json").substringAfterLast('-')
                name.removeSuffix("$hash.json") + hash.uppercase().let { if (it == hash) it + "A" else it } + ".json"
            },
            DataChange("an owner outside the minted set") { name, random ->
                listOf("a".repeat(65), "", "task.one", "task one", "täsk").random(random) + "-" + name.substringAfterLast('-')
            },
            DataChange("an escaped character") { name, random ->
                val at = random.nextInt(name.length)
                "${name.substring(0, at)}%${"%02X".format(name[at].code)}${name.substring(at + 1)}"
            },
            DataChange("a space, line break or nothing byte") { name, random ->
                val extra = listOf(" ", "\n", "\u0000", "%20").random(random)
                if (random.nextBoolean()) extra + name else name + extra
            },
        )

        /** Every way to cut `size` bytes into pieces of at least one byte, in order. */
        fun compositions(size: Int): List<List<Int>> =
            if (size == 0) listOf(emptyList()) else (1..size).flatMap { first -> compositions(size - first).map { listOf(first) + it } }
    }
}
