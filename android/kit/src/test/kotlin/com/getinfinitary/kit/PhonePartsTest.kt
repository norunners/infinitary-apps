package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** A long frame arrives in parts the computer announces, and is read once whole (iPhone's `PhoneFrameTests`). */
class PhonePartsTest {
    private val frame = """{"t":"push","seq":7,"channel":"inf:tasks","payload":{"tasks":[""" +
        (1..400).joinToString(",") { """{"id":"t-$it","title":"Chart the buoys é😀 $it"}""" } + "]}}"

    @Test fun aFrameInPartsIsReadOnceWhole() {
        val bytes = frame.toByteArray(Charsets.UTF_8)
        val pieces = mutableListOf<String>()
        var start = 0
        while (start < bytes.size) {
            var end = minOf(start + 4096, bytes.size)
            while (end < bytes.size && (bytes[end].toInt() and 0xC0) == 0x80) end -= 1
            pieces += String(bytes, start, end - start, Charsets.UTF_8)
            start = end
        }
        assert(pieces.size > 2)
        val parts = PhoneParts()
        assertNull(parts.read("""{"t":"parts","bytes":${bytes.size}}"""))
        for (piece in pieces.dropLast(1)) assertNull(parts.read(piece))
        assertEquals(frame, parts.read(pieces.last()))
        val short = """{"t":"push","seq":8,"channel":"parts","payload":"é😀"}"""
        assertEquals(short, parts.read(short))
    }

    @Test fun partsPastTheirLengthAreRefused() {
        val parts = PhoneParts()
        parts.read("""{"t":"parts","bytes":4}""")
        assertThrows(PhoneError.InvalidReply::class.java) { parts.read("{} {}") }
        assertEquals("{}", PhoneParts().also { it.read("""{"t":"parts","bytes":2}""") }.read("{}"))
        assertThrows(PhoneError.InvalidReply::class.java) { PhoneParts().read("""{"t":"parts","bytes":${PhoneContract.maxFrameBytes + 1}}""") }
        assertThrows(PhoneError.InvalidReply::class.java) { PhoneParts().read("""{"t":"parts"}""") }
    }

    /** Review finding: the frame limit counts UTF-8 bytes, so a frame of two-byte letters at the limit's length is refused. */
    @Test fun theFrameLimitCountsBytesNotCharacters() {
        val limit = 12
        assertFalse(overLimit("a".repeat(12), limit))
        assertTrue("Twelve letters of two bytes each are 24 bytes", overLimit("é".repeat(12), limit))
        assertFalse(overLimit("é".repeat(6), limit))
        assertTrue("Four emoji are 16 bytes", overLimit("😀".repeat(4), limit))
        assertFalse(overLimit("😀".repeat(3), limit))
    }
}
