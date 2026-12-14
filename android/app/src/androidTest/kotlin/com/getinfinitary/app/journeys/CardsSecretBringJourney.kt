package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-secret-bring` part (scripts/android-test-plan.ts), what the iPhone's `testSecretBringFromPhone` checks on
 * a phone: a bring card's tick rows are drawn by the phone, a new name arrives ticked and a kept one unticked, Bring into
 * Secrets waits while nothing is ticked, and only the ticked rows are kept. A `.env` read names nothing before Read it;
 * the names it found come back on a card of their own, and Don't bring ends it with nothing kept.
 *
 * Data: the real Secrets controller and SecretBrings over disposable custody, with invented values. Completion: Secrets
 * keeps the ticked name at version 1 and the unticked one unchanged, the read ends not brought, and no frame the phone
 * received held a value.
 */
@RunWith(AndroidJUnit4::class)
class CardsSecretBringJourney : SecretsJourney() {
    @Test fun secretBringFromPhone() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        home("secrets-ready")

        val asked = home("secrets-bring")
        assertEquals("waiting", asked.getString("state"))
        val title = asked.getString("title")
        val token = By.res("secret-bring-s1")
        val kept = By.res("secret-bring-s2")
        onCard(title, "secret-bring-s2", "the kept name's row")
        assertTrue("The new name arrives ticked\n${dump()}", device.findObject(token).isChecked)
        assertFalse("A name Secrets already keeps arrives unticked\n${dump()}", device.findObject(kept).isChecked)
        // The phone draws the rows, so the host leaves out the line sending the person to the computer.
        assertFalse(dump(), exists(By.text(asked.getString("elsewhere"))))
        val go = "card-action-${asked.getString("go")}"
        reveal(go, "Bring into Secrets")
        picture("0-secret-bring-rows")

        reveal("secret-bring-s2").click()
        eventually("The kept name never ticked") { device.findObject(kept).isChecked }
        device.findObject(kept).click()
        eventually("The kept name never unticked") { !device.findObject(kept).isChecked }
        reveal("secret-bring-s1").click()
        // With nothing ticked, Bring into Secrets waits for a tick.
        eventually("Bring into Secrets took a press with nothing ticked") { !reveal(go, "Bring into Secrets").isEnabled }
        picture("1-secret-bring-none")
        reveal("secret-bring-s1").click()
        waitUntilEnabled(By.res(go), "Bring into Secrets")
        reveal(go, "Bring into Secrets").click()
        cardGone(title)
        val brought = home("secrets-bring-state", method = "GET")
        assertEquals("$brought", "kept", brought.getJSONObject("bring").getString("state"))
        val entries = brought.list("entries")
        assertTrue("$entries", entries.any { it.optString("label") == "Staging token" && it.optString("environment") == "Staging" && it.optInt("version") == 1 })
        // The unticked name keeps the value it had.
        assertTrue("$entries", entries.any { it.optString("label") == "DB_PASSWORD" && it.optInt("version") == 1 })

        // A .env file is read first: Read it, then the names it found, and Don't bring ends it with nothing kept.
        val read = home("secrets-bring-read")
        assertEquals("waiting", read.getString("state"))
        val readTitle = read.getString("title")
        val readIt = "card-action-${read.getString("go")}"
        // The read's card can arrive again just after it shows and take the stage back to its neighbour, so Read it is
        // found on the read's card itself.
        onCard(readTitle, readIt, "Read it")
        assertFalse("A read names nothing before Read it\n${dump()}", exists(By.res("secret-bring-s1")))
        onCard(readTitle, readIt, "Read it").click()
        // Read it leaves at the tap as every choice does, so the phone shows the next card; the bring comes back under its
        // own id with what the read found, beside it in the pager.
        val found = read.getString("found")
        eventually("The read's names never came back", 20_000) { runCatching { showCard(found); true }.getOrDefault(false) }
        // The read's card can arrive again just after it shows and take the stage back to its neighbour, so the row is
        // read on the found card itself.
        eventually("The found name never showed ticked on the read's card") { onCard(found, "secret-bring-s1", "the found name's row").isChecked }
        picture("2-secret-bring-read")
        revealText(read.getString("dontBringLabel"), "Don't bring").click()
        cardGone(found)

        val state = home("secrets-bring-state", method = "GET")
        assertEquals("$state", "not-brought", state.getJSONObject("read").getString("state"))
        assertFalse("$state", state.list("entries").any { it.optString("label") == "API_KEY" })
        assertEquals("$state", 0, state.getJSONArray("cards").length())
        assertEquals("A frame the phone received held an invented value", 0, state.getInt("framesWithValue"))
    }
}
