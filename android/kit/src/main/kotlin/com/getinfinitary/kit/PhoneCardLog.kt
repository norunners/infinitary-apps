package com.getinfinitary.kit

import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToLong

/**
 * A proof log cut into blocks that each draw, the iPhone's `PhoneLogBlocks` (INF-3887): whole lines while they fit, and
 * a line longer than a block cut at the block's length. Both caps keep one block's wrapped text well under the tallest
 * layer the phone draws: the characters for long lines, the lines for many short or blank ones. A whole half-megabyte
 * log in one text once drew nothing on the iPhone.
 */
object PhoneLogBlocks {
    const val BLOCK_LENGTH = 2_000
    const val BLOCK_LINES = 80

    fun split(text: String): List<String> {
        val blocks = mutableListOf<String>()
        val lines = mutableListOf<String>()
        var length = 0
        fun close() { if (lines.isNotEmpty()) { blocks += lines.joinToString("\n"); lines.clear(); length = 0 } }
        for (line in text.split('\n')) {
            var start = 0
            while (line.length - start > BLOCK_LENGTH) {
                // A cut never parts the two halves of a character outside the Basic Multilingual Plane.
                val cut = start + BLOCK_LENGTH - if (Character.isHighSurrogate(line[start + BLOCK_LENGTH - 1])) 1 else 0
                close()
                blocks += line.substring(start, cut)
                start = cut
            }
            val rest = line.substring(start)
            if (lines.isNotEmpty() && (length + rest.length + 1 > BLOCK_LENGTH || lines.size >= BLOCK_LINES)) close()
            lines += rest
            length += rest.length + 1
        }
        close()
        return blocks
    }

    /** A log's text, or null when its bytes are not UTF-8. */
    fun text(bytes: ByteArray): String? = runCatching {
        Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString()
    }.getOrNull()
}

/** A log's size as the card's line says it, "24 KB" or "1.5 MB" (`fileSizeWords`, src/shared/attachments.ts). */
object PhoneLogSize {
    fun words(bytes: Long): String = when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> "${max(1L, (bytes / 1024.0).roundToLong())} KB"
        else -> String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0))
    }
}
