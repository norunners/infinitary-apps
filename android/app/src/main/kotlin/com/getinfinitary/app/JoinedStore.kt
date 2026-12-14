package com.getinfinitary.app

import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneKeptMacs
import java.io.File

/**
 * The computers this phone joined, with their addresses, pins, this phone's id on each and their names, kept in the
 * app's no-backup folder, so neither Android's backup nor a move to a new phone carries a joined computer along. The
 * list is one file, `kept.json`, written whole and renamed into place, so a switch or a forget cut short leaves the list
 * as it was before or after, never a computer missing. A phone that joined one computer before keeps it in
 * `joined.json`, which is read as that computer, shown, until the first save replaces it.
 */
class JoinedStore(folder: File) {
    private val file = File(folder, "kept.json")
    private val staged = File(folder, "kept.json.new")
    private val legacy = File(folder, "joined.json")

    /** The kept list; a damaged file reads as no computer kept rather than stopping the app. */
    fun read(): PhoneKeptMacs {
        val read = runCatching {
            when {
                file.exists() -> PhoneJson.format.decodeFromString(PhoneKeptMacs.serializer(), file.readText())
                legacy.exists() -> PhoneKeptMacs(PhoneJson.format.decodeFromString(JoinedMac.serializer(), legacy.readText()))
                else -> PhoneKeptMacs()
            }
        }.getOrDefault(PhoneKeptMacs()).tidy()
        // A list saved with none shown shows the one shown most recently.
        return if (read.shown == null && read.others.isNotEmpty()) PhoneKeptMacs(read.others.first(), read.others.drop(1)) else read
    }

    /**
     * Writes the whole list, then lets go of the one record from before, which this list now holds. The rename is the
     * save, and `joined.json` is never read once `kept.json` exists, so a phone that stops between the two keeps one list.
     */
    fun write(kept: PhoneKeptMacs) {
        staged.writeText(PhoneJson.format.encodeToString(PhoneKeptMacs.serializer(), kept))
        if (!staged.renameTo(file)) error("The joined computers could not be saved")
        legacy.delete()
    }
}
