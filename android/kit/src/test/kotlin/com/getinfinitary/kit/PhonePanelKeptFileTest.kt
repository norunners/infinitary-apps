package com.getinfinitary.kit

import kotlinx.coroutines.CompletableDeferred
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Base64

/**
 * INF-9687's plan, part panel-files-phone, as the captain approved it for the iPhone and INF-10380's plan carries to
 * Android as part android-panels: on the phone a panel's `files.show` reads the file its background work kept a piece of
 * 1 MB at a time through `inf:plugins:kept-file`, checked against the size and sha256 the computer's first piece names, and
 * keeps the copy only while the viewer shows it. The iPhone's `PhonePanelKeptFileTests`.
 */
class PhonePanelKeptFileTest {
    private lateinit var store: PhoneCardFileStore

    @Before fun setUp() {
        EnglishWords.use()
        store = PhoneCardFileStore(Files.createTempDirectory("phone-panel-files-tests").toFile().resolve("card-files"))
    }

    @After fun tearDown() {
        store.root.parentFile.deleteRecursively()
    }

    private fun leftovers(): List<String> = store.root.list()?.toList() ?: emptyList()

    /** The computer's answer to `inf:plugins:kept-file` (`PanelKeptFiles.piece`): name, size, sha256, offset and at most 1 MB, base64. */
    private fun piece(data: ByteArray, offset: Int, sha256: String = sha256(data)): JsonElement {
        val end = minOf(data.size, offset + 1024 * 1024)
        return json(mapOf(
            "name" to NAME, "bytes" to data.size, "sha256" to sha256, "offset" to offset,
            "data" to Base64.getEncoder().encodeToString(data.copyOfRange(offset, end)),
        ))
    }

    /** The page's `files.show`: what `startKept` answers it, once the read it started has run. */
    private suspend fun show(opening: PhoneCardFileOpening, id: String = ID, read: suspend (Int) -> JsonElement): Boolean {
        val answered = CompletableDeferred<Boolean>()
        opening.startKept(id, read) { answered.complete(it) }
        return answered.await()
    }

    @Test fun aShownFileArrivesWholeAndGoesWhenTheViewerReturns() = runTest {
        val asked = mutableListOf<Int>()
        val opening = PhoneCardFileOpening(store, this)
        val started = show(opening) { offset -> asked += offset; piece(REPORT, offset) }
        assertTrue(started)
        assertEquals(PhoneCardFile(ID, NAME, REPORT.size, sha256(REPORT)), opening.state.value.kept)
        opening.pending?.join()
        val copy = opening.state.value.shown!!
        assertEquals(NAME, copy.name)
        assertArrayEquals(REPORT, copy.readBytes())
        // The first piece names the file and is kept: each piece is asked once.
        assertEquals(listOf(0, 1_048_576, 2_097_152), asked)
        opening.dismiss()
        assertTrue(leftovers().isEmpty())
    }

    @Test fun aFirstPieceOfAnotherFileOpensNothing() = runTest {
        val other = "%PDF-1.4\n% another report\n".toByteArray()
        val asked = mutableListOf<Int>()
        val opening = PhoneCardFileOpening(store, this)
        val started = show(opening) { offset -> asked += offset; piece(other, offset) }
        assertFalse(started)
        opening.pending?.join()
        assertEquals(listOf(0), asked)
        val state = opening.state.value
        assertTrue(state.kept == null && state.reading == null && state.shown == null)
        assertEquals(PhoneMessages.`phonePanelFileMismatch`(), state.failures[ID])
        assertTrue(leftovers().isEmpty())
    }

    /** The strip showed from the press, so a refused first piece leaves the computer's words under it. */
    @Test fun aRefusedFirstPieceSaysWhyAndOpensNothing() = runTest {
        val opening = PhoneCardFileOpening(store, this)
        val started = show(opening) { throw PhoneError.Refused("This panel keeps no such file.") }
        assertFalse(started)
        opening.pending?.join()
        val state = opening.state.value
        assertTrue(state.kept == null && state.reading == null && state.shown == null)
        assertEquals("This panel keeps no such file.", state.failures[ID])
        assertTrue(leftovers().isEmpty())
    }

    /** With the computer out of reach, the strip shows from the press with Cancel, and Cancel stops the wait and answers no. */
    @Test fun aShowWhileTheComputerIsOutOfReachWaitsWithCancel() = runTest {
        val asked = CompletableDeferred<Unit>()
        val answered = CompletableDeferred<Boolean>()
        val opening = PhoneCardFileOpening(store, this)
        opening.startKept(ID, { asked.complete(Unit); awaitCancellation() }) { answered.complete(it) }
        assertEquals(ID, opening.state.value.keptId)
        assertNull(opening.state.value.kept)
        assertEquals(PhoneCardFileOpening.Reading(ID, 0), opening.state.value.reading)
        asked.await()
        opening.cancel()
        assertFalse(answered.await())
        val state = opening.state.value
        assertTrue(state.reading == null && state.shown == null && state.failures.isEmpty())
        assertTrue(leftovers().isEmpty())
    }

    @Test fun anIdThatIsNotAKeptFilesIsNeverAsked() = runTest {
        val opening = PhoneCardFileOpening(store, this)
        for (id in listOf("", "../reports", ID.uppercase(), ID.dropLast(1), sha256(REPORT))) {
            assertFalse(id, show(opening, id) { throw AssertionError("$id was asked for") })
        }
    }

    @Test fun aSecondShowWhileOneReadsAnswersNo() = runTest {
        val held = CompletableDeferred<Unit>()
        val opening = PhoneCardFileOpening(store, this)
        assertTrue(show(opening) { offset ->
            if (offset > 0) { held.complete(Unit); awaitCancellation() }
            piece(REPORT, offset)
        })
        val read = opening.pending!!
        held.await()
        assertFalse(show(opening) { offset -> piece(REPORT, offset) })
        assertEquals(1_048_576, opening.state.value.reading?.received)
        opening.cancel()
        read.join()
        assertTrue(opening.state.value.shown == null && opening.state.value.failures.isEmpty())
        assertTrue(leftovers().isEmpty())
    }

    @Test fun aLaterMismatchSaysThePanelsFileNotACard() = runTest {
        val changed = REPORT.copyOf().also { it[it.size - 10] = '9'.code.toByte() }
        val opening = PhoneCardFileOpening(store, this)
        assertTrue(show(opening) { offset -> piece(changed, offset, sha256(REPORT)) })
        opening.pending?.join()
        assertEquals(PhoneMessages.`phonePanelFileMismatch`(), opening.state.value.failures[ID])
        assertTrue(opening.state.value.failures[ID] != PhoneMessages.phoneCardFileMismatch())
        assertNull(opening.state.value.shown)
        assertTrue(leftovers().isEmpty())
    }

    private enum class Fault { Offset, Size, Sha256, Byte, Empty, Overlong }

    /** [answer], the true piece at [offset], with one [fault] the computer could answer instead. */
    private fun faulted(fault: Fault, answer: JsonElement, offset: Int): JsonElement {
        val fields = (answer as JsonObject).toMutableMap()
        when (fault) {
            Fault.Offset -> fields["offset"] = JsonPrimitive(offset + 1)
            Fault.Size -> fields["bytes"] = JsonPrimitive(REPORT.size - 1)
            Fault.Sha256 -> fields["sha256"] = JsonPrimitive(ID + "0".repeat(32))
            Fault.Byte -> {
                val bytes = Base64.getDecoder().decode(fields["data"].text!!)
                bytes[0] = (bytes[0].toInt() xor 0x01).toByte()
                fields["data"] = JsonPrimitive(Base64.getEncoder().encodeToString(bytes))
            }
            Fault.Empty -> fields["data"] = JsonPrimitive("")
            Fault.Overlong -> fields["data"] = JsonPrimitive(Base64.getEncoder().encodeToString(REPORT.copyOfRange(offset, minOf(REPORT.size, offset + 1024 * 1024 + 1))))
        }
        return JsonObject(fields)
    }

    /**
     * Formal verification, bounded check. The rule: a copy the viewer shows for a panel holds exactly the bytes whose
     * sha256 begins with the id the panel asked for; any piece the computer answers out of place, oversize, empty, of
     * another size or sha256, or with a byte changed leaves no copy. Every fault kind at every one of the three pieces,
     * one at a time, on the real `startKept` and its read.
     */
    @Test fun everySingleFaultAtEveryPieceLeavesNoCopy() = runTest {
        val sha = sha256(REPORT)
        var cases = 0
        for (fault in Fault.entries) {
            for (faultAt in listOf(0, 1_048_576, 2_097_152)) {
                // The last piece holds fewer than 1 MB: one more byte from it is the file's end, not an overlong piece.
                if (fault == Fault.Overlong && faultAt == 2_097_152) continue
                val opening = PhoneCardFileOpening(store, this)
                val started = show(opening) { offset ->
                    val answer = piece(REPORT, offset, sha)
                    if (offset == faultAt) faulted(fault, answer, offset) else answer
                }
                opening.pending?.join()
                assertNull("$fault at $faultAt showed a copy", opening.state.value.shown)
                // A first piece at another offset names no file; every other fault stops the read after it named one.
                assertEquals("$fault at $faultAt", !(faultAt == 0 && fault == Fault.Offset), started)
                assertEquals("$fault at $faultAt", PhoneMessages.`phonePanelFileMismatch`(), opening.state.value.failures[ID])
                assertTrue("$fault at $faultAt left a copy", leftovers().isEmpty())
                cases += 1
            }
        }
        assertEquals(17, cases)
    }

    private companion object {
        const val NAME = "harbour-tides.pdf"

        /** A harbour report a panel's server might keep: a PDF whose one page lists a season of tide readings, in three pieces. */
        val REPORT: ByteArray = run {
            val lines = StringBuilder()
            var reading = 0
            val times = listOf("04:12", "10:27", "16:40", "22:55")
            while (lines.length < 2_400_000) {
                val day = String.format(java.util.Locale.ROOT, "2026-%02d-%02d", reading / 112 % 12 + 1, reading / 4 % 28 + 1)
                lines.append("72 ${700 - reading % 50 * 12} Td ($day ${times[reading % 4]} 4.31 m) Tj\n")
                reading += 1
            }
            val stream = "BT /F1 9 Tf\n${lines}ET"
            ("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
                "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length ${stream.length} >>\n" +
                "stream\n$stream\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n").toByteArray()
        }

        fun sha256(data: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

        /** `context.files.keep`'s id: the first half of the file's sha256 (src/shared/personal/keptFiles.ts). */
        val ID: String = sha256(REPORT).take(32)
    }
}
