package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import kotlin.random.Random

/**
 * A merge card's proof log in the Android log reader, cut as the iPhone's `PhoneLogBlocks` cuts it (`CardLogView.swift`):
 * a half-megabyte log in one text draws nothing, so the reader draws it in short blocks.
 */
class PhoneCardLogTest {
    // Formal verification, the log rule (INF-11052): the reader's blocks hold the whole log in order, with nothing added
    // or dropped but the line break where one block ends and the next begins; a line is cut only when it is longer than
    // a block, never between the two halves of a character; and no block passes 2,000 characters or 80 lines. Each case
    // is a log written the way proof logs are: numbered lines, runs of blank lines, JSON, long single lines and emoji.
    @Test fun theBlocksHoldTheWholeLogInOrderAndEachStaysUnderTheCaps() {
        val random = Random(SEED)
        repeat(CASES) { case ->
            val log = log(random)
            val blocks = PhoneLogBlocks.split(log)
            val why = "case $case"
            var at = 0
            for ((index, block) in blocks.withIndex()) {
                if (!log.startsWith(block, at)) fail("$why: block $index is not the log's next text at $at")
                assertTrue("$why: block $index has ${block.length} characters", block.length <= PhoneLogBlocks.BLOCK_LENGTH)
                assertTrue("$why: block $index has too many lines", block.count { it == '\n' } < PhoneLogBlocks.BLOCK_LINES)
                at += block.length
                if (at == log.length) {
                    assertEquals("$why: the log ends with block $index", blocks.lastIndex, index)
                } else if (log[at] == '\n') {
                    at += 1
                } else {
                    // A block that ends inside a line is a cut of a line longer than a block, never between a pair.
                    val lineStart = log.lastIndexOf('\n', at - 1) + 1
                    val lineEnd = log.indexOf('\n', at).let { if (it < 0) log.length else it }
                    assertTrue("$why: block $index cuts a line that fits", lineEnd - lineStart > PhoneLogBlocks.BLOCK_LENGTH)
                    assertTrue("$why: block $index parts a character", !(log[at - 1].isHighSurrogate() && log[at].isLowSurrogate()))
                    assertTrue("$why: block $index holds more than the cut line", '\n' !in block)
                }
            }
            assertEquals("$why: the blocks hold the whole log", log.length, at)
        }
    }

    @Test fun aLogThatIsNotUtf8HasNoText() {
        assertEquals("Linked the buoy 🛟", PhoneLogBlocks.text("Linked the buoy 🛟".toByteArray(Charsets.UTF_8)))
        assertNull(PhoneLogBlocks.text(byteArrayOf(0x4C, 0xFF.toByte(), 0x6F)))
    }

    /** The reader's size bar says what the card's line says (`fileSizeWords`, src/shared/attachments.ts). */
    @Test fun theSizeReadsAsTheCardsLine() {
        assertEquals("900 B", PhoneLogSize.words(900))
        assertEquals("1 KB", PhoneLogSize.words(1_100))
        assertEquals("512 KB", PhoneLogSize.words(524_288))
        assertEquals("1.5 MB", PhoneLogSize.words(1_572_864))
    }

    private companion object {
        const val SEED = 11052L
        const val CASES = 500
        const val LIMIT = PhoneLogBlocks.BLOCK_LENGTH

        val WORDS = listOf("Measured", "the", "sample", "ferry", "arrival", "and", "matched", "expected", "harbour", "tide", "buoy", "✓", "🛟", "⚓️", "ok")

        /** A proof log of up to a few hundred lines of the kinds a run writes. */
        fun log(random: Random): String = buildString {
            val lines = random.nextInt(0, 400)
            for (number in 1..lines) {
                when (random.nextInt(10)) {
                    in 0..4 -> append("%05d ".format(number)).append(List(random.nextInt(1, 14)) { WORDS.random(random) }.joinToString(" "))
                    5 -> repeat(random.nextInt(1, 120)) { append('\n') }
                    6 -> append("""{"step":$number,"ok":${random.nextBoolean()},"note":"${WORDS.random(random)}"}""")
                    7 -> append(longLine(random))
                    8 -> append("  at harbour.Ferry.arrive(Ferry.kt:${random.nextInt(1, 900)})\r")
                    else -> {}
                }
                if (number < lines || random.nextBoolean()) append('\n')
            }
        }

        /** A line near or past a block's length, with a character outside the Basic Multilingual Plane where its first cut falls. */
        fun longLine(random: Random): String {
            val length = listOf(LIMIT - 1, LIMIT, LIMIT + 1, 2 * LIMIT, 2 * LIMIT + 1, random.nextInt(LIMIT + 2, 7 * LIMIT)).random(random)
            val pair = LIMIT - 1 + random.nextInt(0, 2)
            val line = StringBuilder()
            while (line.length < length) {
                when {
                    line.length == pair -> line.append("🛟")
                    line.length + 1 == pair || random.nextInt(40) != 0 -> line.append('a' + random.nextInt(26))
                    else -> line.append("🛟")
                }
            }
            return line.toString()
        }
    }
}
