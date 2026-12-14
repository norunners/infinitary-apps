package com.getinfinitary.app

import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneKeptMacs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * The saved list of joined computers (docs/android.md, "Several computers"): what is saved reads back the same, and a
 * phone that joined one computer before this list keeps it on its first launch, as the brief's "migrating today's
 * joined.json on first launch" asks.
 */
class JoinedStoreTest {
    @get:Rule val folder = TemporaryFolder()

    private val studio = JoinedMac(listOf("192.168.1.20:47623", "100.64.0.7:47623"), "a".repeat(43), "phone-1", "Studio", homeNumber = 3)
    private val laptop = JoinedMac(listOf("10.0.0.4:47623"), "b".repeat(43), "phone-2", "Laptop")
    private val office = JoinedMac(listOf("172.16.3.9:47623"), "c".repeat(43), "phone-3", "Office")

    /** Bounded check: every list reached by up to four joins, shows and forgets over three computers reads back as saved. */
    @Test fun everyReachedListReadsBackAsSaved() {
        val macs = listOf(studio, laptop, office)
        val steps: List<(PhoneKeptMacs) -> PhoneKeptMacs> = macs.flatMap { mac ->
            listOf({ kept: PhoneKeptMacs -> kept.joined(mac) }, { kept -> kept.show(mac.pin) ?: kept }, { kept -> kept.forget(mac.pin) })
        }
        var lists = setOf(PhoneKeptMacs())
        repeat(4) { lists = lists + lists.flatMap { kept -> steps.map { it(kept) } } }
        for (kept in lists) {
            val home = folder.newFolder()
            JoinedStore(home).write(kept)
            assertEquals(kept, JoinedStore(home).read())
        }
    }

    @Test fun theComputerJoinedBeforeShowsAndTheFirstSaveReplacesItsFile() {
        val home = folder.root
        // joined.json as the one-computer app saved it.
        File(home, "joined.json").writeText(
            """{"addresses":["192.168.1.20:47623","100.64.0.7:47623"],"pin":"${"a".repeat(43)}","deviceID":"phone-1","name":"Studio","homeNumber":3}""",
        )
        assertEquals(PhoneKeptMacs(studio), JoinedStore(home).read())

        JoinedStore(home).write(JoinedStore(home).read().joined(laptop))

        assertFalse(File(home, "joined.json").exists())
        assertEquals(PhoneKeptMacs(laptop, listOf(studio)), JoinedStore(home).read())
    }

    @Test fun aDamagedListReadsAsNoComputerKept() {
        File(folder.root, "kept.json").writeText("{\"shown\":")
        assertEquals(PhoneKeptMacs(), JoinedStore(folder.root).read())
    }
}
