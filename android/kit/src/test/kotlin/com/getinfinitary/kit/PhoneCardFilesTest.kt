package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Base64
import kotlin.random.Random

/**
 * INF-7850 part 2, as the captain approved it for the iPhone and INF-10380's plan carries to Android: Open reads a card's
 * file from the computer a piece at a time, checks each piece's offset, size and sha256 and the whole file's sha256, and
 * keeps its copy in the app's private cache only while the viewer shows it, removing it when the viewer returns and at each
 * start. The iPhone's `PhoneCardFilesTests`.
 */
class PhoneCardFilesTest {
    private lateinit var store: PhoneCardFileStore

    @Before fun setUp() {
        EnglishWords.use()
        store = PhoneCardFileStore(Files.createTempDirectory("phone-card-files-tests").toFile().resolve("card-files"))
    }

    @After fun tearDown() {
        store.root.parentFile.deleteRecursively()
    }

    private fun leftovers(): List<String> = store.root.list()?.toList() ?: emptyList()

    @Test fun aFileArrivesWholeUnderItsOwnName() = runTest {
        val data = tideTable
        val file = reference(data)
        val heard = mutableListOf<Int>()
        val copy = PhoneCardFileFetch.fetch(file, store, { piece(file, data, it) }) { heard += it }
        assertEquals("tide-table.csv", copy.name)
        assertArrayEquals(data, copy.readBytes())
        assertEquals(listOf(1_048_576, data.size), heard)
        store.remove(copy)
        assertTrue(leftovers().isEmpty())
    }

    @Test fun refusesAPieceAtAnotherOffset() = runTest {
        val file = reference(tideTable)
        assertMismatch(file) { piece(file, tideTable, 0) }
    }

    @Test fun refusesAPieceOfAnotherFile() = runTest {
        val file = reference(tideTable)
        val other = reference("date,time,height_m,kind\n".toByteArray())
        assertMismatch(file) { with(piece(file, tideTable, it), "sha256", JsonPrimitive(other.sha256)) }
    }

    @Test fun refusesAPieceThatGivesTheFileAnotherSize() = runTest {
        val file = reference(tideTable)
        assertMismatch(file) { with(piece(file, tideTable, it), "bytes", JsonPrimitive(tideTable.size + 1)) }
    }

    @Test fun refusesAFileWhoseBytesChangedOnTheWay() = runTest {
        val file = reference(tideTable)
        val changed = tideTable.copyOf().also { it[it.size - 2] = '9'.code.toByte() }
        assertMismatch(file) { piece(file, changed, it) }
    }

    @Test fun refusesAnEmptyOrOverlongPiece() = runTest {
        val file = reference(tideTable)
        for (body in listOf(ByteArray(0), tideTable.copyOf(1024 * 1024 + 1))) {
            assertMismatch(file) { with(piece(file, tideTable, it), "data", JsonPrimitive(Base64.getEncoder().encodeToString(body))) }
        }
    }

    @Test fun refusesAFileLargerThanACardCarriesWithoutReading() = runTest {
        val file = PhoneCardFile("task-0123456789abcdef0123456789abcdef", "survey.mov", 1024 * 1024 * 1024 + 1, "0".repeat(64))
        try {
            PhoneCardFileFetch.fetch(file, store, { fail("A file over 1 GB was read"); JsonNull })
            fail("A file over 1 GB opened")
        } catch (_: PhoneCardFileRefusal.TooLarge) {}
        assertTrue(leftovers().isEmpty())
    }

    @Test fun cancelLeavesNothingBehind() = runTest {
        val data = tideTable
        val file = reference(data)
        val asked = CompletableDeferred<Unit>()
        val open = async {
            PhoneCardFileFetch.fetch(file, store, { offset ->
                if (offset > 0) {
                    // The second piece waits, as a slow computer's would, until Cancel.
                    asked.complete(Unit)
                    awaitCancellation()
                }
                piece(file, data, offset)
            })
        }
        asked.await()
        assertEquals(1, leftovers().size)
        open.cancel()
        try { open.await(); fail("A cancelled open arrived") } catch (_: CancellationException) {}
        assertTrue(leftovers().isEmpty())
    }

    @Test fun aStartRemovesEveryCopyLeftBehind() = runTest {
        val file = reference(tideTable)
        PhoneCardFileFetch.fetch(file, store, { piece(file, tideTable, it) })
        assertEquals(1, leftovers().size)
        store.sweep()
        assertFalse(store.root.exists())
    }

    @Test fun removeNeverReachesOutsideTheStore() {
        val outside = store.root.parentFile.resolve("outside").also { it.mkdirs() }
        val kept = outside.resolve("tide-table.csv").also { it.writeText("date,time,height_m,kind\n") }
        store.remove(kept)
        assertTrue(kept.exists())
    }

    @Test fun aCopyTakesOnlyTheLastPartOfItsName() {
        assertEquals("tide-table.csv", PhoneCardFileStore.copyName("../../Library/Preferences/tide-table.csv"))
        assertEquals("harbour.pdf", PhoneCardFileStore.copyName("reports\\harbour.pdf"))
        assertEquals("profile", PhoneCardFileStore.copyName(".profile"))
        assertEquals("tide-table.csv", PhoneCardFileStore.copyName("tide\u0007-table.csv"))
        assertEquals("file", PhoneCardFileStore.copyName(".."))
        assertEquals("file", PhoneCardFileStore.copyName(" .."))
        assertEquals("file", PhoneCardFileStore.copyName(". .."))
        assertEquals("tide-table.csv", PhoneCardFileStore.copyName(". . tide-table.csv"))
        assertEquals("tide-table.csv", PhoneCardFileStore.copyName(" . tide-table.csv"))
    }

    @Test fun readsTheCardsReferencesAndSkipsAnyItCannotUse() {
        val sha = "a".repeat(64)
        val good = PhoneJson.obj(
            "id" to JsonPrimitive("task-${sha.take(32)}"), "name" to JsonPrimitive("tide-table.csv"),
            "bytes" to JsonPrimitive(6144), "sha256" to JsonPrimitive(sha), "path" to JsonPrimitive("/kept/x.file"),
            "kind" to JsonPrimitive("text/csv"),
        )
        val noSize = PhoneJson.obj("id" to JsonPrimitive("task-b"), "name" to JsonPrimitive("notes.txt"), "sha256" to JsonPrimitive(sha))
        assertEquals(
            listOf(PhoneCardFile("task-${sha.take(32)}", "tide-table.csv", 6144, sha)),
            PhoneCardFile.list(PhoneJson.list(listOf(good, noSize))),
        )
    }

    @Test fun sizesReadAsTheDesktopsDo() {
        assertEquals("900 B", PhoneFileSize.words(900))
        assertEquals("6 KB", PhoneFileSize.words(6_144))
        assertEquals("180 KB", PhoneFileSize.words(184_320))
        assertEquals("1.2 MB", PhoneFileSize.words(1_300_000))
        assertEquals("1.5 GB", PhoneFileSize.words(1_610_612_736))
    }

    // The open as the rows run it (`PhoneCardFileOpening`): its copy lives only while the viewer shows it.

    @Test fun theViewerReturningRemovesItsCopy() = runTest {
        val file = reference(tideTable)
        val opening = PhoneCardFileOpening(store, this)
        opening.start(file) { piece(file, tideTable, it) }
        assertEquals(file.id, opening.state.value.reading?.id)
        opening.pending?.join()
        val copy = opening.state.value.shown
        assertNotNull(copy)
        assertArrayEquals(tideTable, copy!!.readBytes())
        assertNull(opening.state.value.reading)
        opening.dismiss()
        assertNull(opening.state.value.shown)
        assertTrue(leftovers().isEmpty())
    }

    @Test fun rowsGoingAwayTakeTheCopyTheViewerShows() = runTest {
        val file = reference(tideTable)
        val opening = PhoneCardFileOpening(store, this)
        opening.start(file) { piece(file, tideTable, it) }
        opening.pending?.join()
        assertEquals(1, leftovers().size)
        opening.close()
        assertTrue(leftovers().isEmpty())
    }

    @Test fun anotherOpenTakesTheCopyTheViewerShowed() = runTest {
        val file = reference(tideTable)
        val note = "date,time,height_m,kind\n".toByteArray()
        val other = reference(note, "notes.csv")
        val opening = PhoneCardFileOpening(store, this)
        opening.start(file) { piece(file, tideTable, it) }
        opening.pending?.join()
        val first = opening.state.value.shown!!
        opening.start(other) { piece(other, note, it) }
        opening.pending?.join()
        assertFalse(first.exists())
        assertEquals("notes.csv", opening.state.value.shown?.name)
        assertEquals(1, leftovers().size)
        opening.close()
    }

    @Test fun aCopyLentToTheShareSheetStaysUntilTheNextOpenOrTheRowsGo() = runTest {
        val file = reference(tideTable)
        val note = "date,time,height_m,kind\n".toByteArray()
        val other = reference(note, "notes.csv")
        val opening = PhoneCardFileOpening(store, this)
        opening.start(file) { piece(file, tideTable, it) }
        opening.pending?.join()
        val lent = opening.state.value.shown!!
        opening.lend()
        assertNull(opening.state.value.shown)
        assertArrayEquals(tideTable, lent.readBytes())
        opening.start(other) { piece(other, note, it) }
        opening.pending?.join()
        assertFalse(lent.exists())
        opening.lend()
        assertEquals(listOf("notes.csv"), store.root.walkTopDown().filter { it.isFile }.map { it.name }.toList())
        opening.close()
        assertTrue(leftovers().isEmpty())
    }

    @Test fun cancelWhileALaterPieceIsHeldLeavesNothing() = runTest {
        val file = reference(tideTable)
        val asked = CompletableDeferred<Unit>()
        val opening = PhoneCardFileOpening(store, this)
        opening.start(file) { offset ->
            if (offset > 0) { asked.complete(Unit); awaitCancellation() }
            piece(file, tideTable, offset)
        }
        val read = opening.pending!!
        asked.await()
        assertEquals(1_048_576, opening.state.value.reading?.received)
        opening.cancel()
        assertNull(opening.state.value.reading)
        read.join()
        assertNull(opening.state.value.shown)
        assertTrue(opening.state.value.failures.isEmpty())
        assertTrue(leftovers().isEmpty())
    }

    @Test fun aRefusalReadsInTheComputersWords() = runTest {
        val file = reference(tideTable)
        val words = "The app no longer keeps tide-table.csv: its card copies were removed. Ask for the file again."
        val opening = PhoneCardFileOpening(store, this)
        opening.start(file) { throw PhoneError.Refused(words) }
        opening.pending?.join()
        assertEquals(words, opening.state.value.failures[file.id])
        assertNull(opening.state.value.reading)
        assertNull(opening.state.value.shown)
        assertTrue(leftovers().isEmpty())
    }

    @Test fun aMismatchReadsInThePhonesWords() = runTest {
        val file = reference(tideTable)
        val opening = PhoneCardFileOpening(store, this)
        opening.start(file) { piece(file, tideTable, 0) }
        opening.pending?.join()
        assertEquals(PhoneMessages.phoneCardFileMismatch(), opening.state.value.failures[file.id])
    }

    /**
     * Formal verification, property test: an open hands over a copy only when the bytes it holds are exactly the file the
     * card names, and a mismatched piece, a refusal or Cancel at any piece leaves nothing in the store. Each case varies the
     * file's size across piece boundaries, its bytes, and which fault strikes at which piece, if any; the seed is fixed.
     */
    @Test fun anOpenHandsOverOnlyTheNamedBytesAndOtherwiseLeavesNothing() = runTest {
        val random = Random(SEED)
        val piece = PhoneCardFileFetch.PIECE_BYTES
        val sizes = listOf(1, 2, piece - 1, piece, piece + 1, 2 * piece, 2 * piece + 3)
        repeat(CASES) { case ->
            val size = if (random.nextBoolean()) sizes.random(random) else random.nextInt(1, 2 * piece + 4)
            val data = random.nextBytes(size)
            val file = reference(data, "case-$case.bin")
            val pieces = (size + piece - 1) / piece
            val fault = Fault.entries.random(random)
            val at = random.nextInt(pieces)
            val read: suspend (Int) -> JsonElement = { offset ->
                val answer = piece(file, data, offset)
                if (fault == Fault.None || offset / piece != at) answer else when (fault) {
                    Fault.FlipByte -> {
                        val changed = data.copyOf().also { val i = offset + random.nextInt(minOf(piece, size - offset)); it[i] = (it[i] + 1).toByte() }
                        piece(file, changed, offset)
                    }
                    Fault.Offset -> with(answer, "offset", JsonPrimitive(offset + 1))
                    Fault.Size -> with(answer, "bytes", JsonPrimitive(size + 1))
                    Fault.Sha -> with(answer, "sha256", JsonPrimitive("f".repeat(64)))
                    Fault.Short -> with(answer, "data", JsonPrimitive(""))
                    Fault.Long -> with(answer, "data", JsonPrimitive(Base64.getEncoder().encodeToString(ByteArray(minOf(piece, size - offset) + 1))))
                    Fault.Refused -> throw PhoneError.Refused("refused")
                    Fault.Cancel -> throw CancellationException("cancel")
                    Fault.None -> answer
                }
            }
            val copy = runCatching { PhoneCardFileFetch.fetch(file, store, read) }.getOrNull()
            val name = "case $case: $size bytes, ${fault.name} at piece $at"
            if (copy != null) {
                assertEquals("$name: arrives only with no fault", Fault.None, fault)
                assertArrayEquals("$name: the copy is the named bytes", data, copy.readBytes())
                assertEquals("$name: and the only thing kept", 1, leftovers().size)
                store.remove(copy)
            } else {
                assertTrue("$name: an open with no fault arrives", fault != Fault.None)
            }
            assertTrue("$name: nothing left behind", leftovers().isEmpty())
        }
    }

    private enum class Fault { None, FlipByte, Offset, Size, Sha, Short, Long, Refused, Cancel }

    private suspend fun assertMismatch(file: PhoneCardFile, read: suspend (Int) -> JsonElement) {
        try {
            PhoneCardFileFetch.fetch(file, store, read)
            fail("A mismatched file opened")
        } catch (_: PhoneCardFileRefusal.Mismatch) {}
        assertTrue(leftovers().isEmpty())
    }

    private companion object {
        const val SEED = 7850
        const val CASES = 120

        /** A tide table a crewmate might hand the captain, long enough to arrive in two pieces. */
        val tideTable: ByteArray by lazy {
            val table = StringBuilder("date,time,height_m,kind\n")
            var day = 0
            while (table.length < 1_300_000) {
                val date = "2026-%02d-%02d".format(day / 28 % 12 + 1, day % 28 + 1)
                table.append("$date,04:12,4.31,high\n$date,10:27,0.62,low\n$date,16:40,4.18,high\n$date,22:55,0.71,low\n")
                day += 1
            }
            table.toString().toByteArray()
        }

        fun sha256(data: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

        fun reference(data: ByteArray, name: String = "tide-table.csv"): PhoneCardFile {
            val sha = sha256(data)
            return PhoneCardFile("task-${sha.take(32)}", name, data.size, sha)
        }

        /**
         * The computer's answer to `inf:cards:file` (`CardFileReads.piece`, src/core/files/cardFileReads.ts): the card's
         * name, size and sha256, the offset asked and at most 1 MB from it, base64.
         */
        fun piece(file: PhoneCardFile, data: ByteArray, offset: Int): JsonElement {
            val end = minOf(data.size, offset + 1024 * 1024)
            return PhoneJson.obj(
                "name" to JsonPrimitive(file.name), "bytes" to JsonPrimitive(file.bytes), "sha256" to JsonPrimitive(file.sha256),
                "offset" to JsonPrimitive(offset), "data" to JsonPrimitive(Base64.getEncoder().encodeToString(data.copyOfRange(offset, end))),
            )
        }

        fun with(answer: JsonElement, key: String, value: JsonElement): JsonElement =
            JsonObject((answer as JsonObject) + (key to value))
    }
}
