package com.getinfinitary.app

import com.getinfinitary.kit.TrustedHomes
import com.getinfinitary.kit.TrustedHomesStore
import java.io.File
import com.getinfinitary.kit.PhoneJson

/**
 * The computers' SSH keys this phone said yes to, in `TrustedHomes.json` beside the joined computers, in the folder
 * Android never backs up, as the iPhone keeps its own: a yes said on one phone is never another's.
 */
class TrustedHomesFile(folder: File) : TrustedHomesStore {
    private val file = File(folder, "TrustedHomes.json")

    override fun read(): TrustedHomes = runCatching { PhoneJson.format.decodeFromString(TrustedHomes.serializer(), file.readText()) }.getOrDefault(TrustedHomes())

    override fun keep(homes: TrustedHomes) {
        // Written whole and renamed into place, so a yes cut short leaves the yeses as they were.
        file.parentFile?.mkdirs()
        val next = File(file.parentFile, file.name + ".new")
        next.writeText(PhoneJson.format.encodeToString(TrustedHomes.serializer(), homes))
        if (!next.renameTo(file)) error("Could not keep $file")
    }
}
