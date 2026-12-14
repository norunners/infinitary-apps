package com.getinfinitary.app.journeys

import android.content.ClipboardManager
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import com.getinfinitary.app.SshComputer
import com.getinfinitary.app.SshNearby
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `address` part (scripts/android-test-plan.ts), what the iPhone's `testJoinByAddress` checks of joining by an
 * address (docs/android.md, "Joining by its address"): the test home's own OpenSSH server signs the phone in, asks its
 * fingerprint once, refuses its key and a wrong password in plain words, lets in the key the phone shows, and the phone
 * joins with the link the home's door answers, never shown. The emulator reaches the computer's loopback, where that
 * server listens, at 10.0.2.2.
 *
 * The phone never looks on a real network here: one announced computer stands in for the network's announcements, and
 * the sweep tries only the test home's server, whose real sign-in banner it reads.
 */
@RunWith(AndroidJUnit4::class)
class AddressJourney : Journey() {
    @After fun noStandIn() { SshNearby.standIn = null }

    @Test fun joinsByItsAddress() {
        val ssh = home("ssh-start")
        val account = ssh.getString("address").substringBefore('@')
        val port = ssh.getInt("port")
        val address = "$account@$HOST"
        // An announced computer at a documentation address, which nothing answers; the sweep finds the real server.
        SshNearby.standIn = SshNearby.StandIn(listOf(SshComputer("Test computer", ANNOUNCED, 22)), listOf(HOST to port))
        launchFresh()
        requireVisible(By.res("join-by-address"), "The first screen offers Join by its address")
        picture("join-with-address")

        tap(By.res("join-by-address"))
        val announced = requireVisible(By.res("nearby-ssh-$ANNOUNCED:22"), "the announced computer")
        assertFalse("A tap waits for the account it fills in", announced.isEnabled)
        requireVisible(By.text("Test computer"), "the announced computer's name")
        picture("address-nearby")

        // The sweep asks first; only the yes tries the addresses.
        tap(By.res("ssh-sweep"))
        tap(By.res("ssh-sweep-confirm"))
        val swept = requireVisible(By.res("nearby-ssh-$HOST:$port"), "the computer the sweep found", 20_000)
        assertTrue("The swept row says it answered a sign-in", swept.hasObject(By.text("Answers a sign-in, not announced")))
        picture("address-swept")

        // The account fills the whole address from a row: the announced row, then the found one.
        requireVisible(By.res("ssh-account"), "the account field").text = account
        tap(By.res("nearby-ssh-$ANNOUNCED:22"))
        assertEquals("$account@$ANNOUNCED", requireVisible(By.res("ssh-address")).text)
        tap(By.res("nearby-ssh-$HOST:$port"))
        assertEquals(address, requireVisible(By.res("ssh-address")).text)
        assertEquals(port.toString(), requireVisible(By.res("ssh-port")).text)
        picture("address-filled")
        reveal(By.res("ssh-continue")).click()

        // The first sign-in asks about the computer's key, and Not this one sends nothing.
        val fingerprint = requireVisible(By.res("ssh-fingerprint"), "the computer's fingerprint", 30_000)
        assertTrue(fingerprint.text, fingerprint.text.startsWith("SHA256:"))
        picture("address-fingerprint")
        reveal(By.res("ssh-not-this-one")).click()
        requireVisible(By.res("join-by-address"), "Not this one returns to the first screen")
        assertEquals("Not this one joins nothing", 0, state().getJSONArray("devices").length())

        // Asked again, since no yes was kept; then trusted.
        tap(By.res("join-by-address"))
        requireVisible(By.res("ssh-port")).text = port.toString()
        requireVisible(By.res("ssh-address")).text = address
        reveal(By.res("ssh-continue")).click()
        requireVisible(By.res("ssh-fingerprint"), "the fingerprint, asked again", 30_000)
        reveal(By.res("ssh-trust")).click()

        // The computer does not know this phone's key and takes a password; a wrong one keeps nothing.
        val password = requireVisible(By.res("ssh-password"), "the password field", 30_000)
        val key = reveal(By.res("ssh-public-key")).text
        assertTrue(key, Regex("^ecdsa-sha2-nistp256 [A-Za-z0-9+/=]+ infinitary-phone$").matches(key))
        picture("address-password")
        password.text = "not the password"
        reveal(By.res("ssh-send-password")).click()
        val problem = reveal(By.res("ssh-problem"), 30_000)
        assertEquals("$HOST did not take that password. Nothing was kept.", problem.text)
        assertEquals("A wrong password joins nothing", 0, state().getJSONArray("devices").length())
        picture("address-wrong-password")

        // Copy this phone's key gives the line shown, which the person adds to their account there, then tries again.
        reveal(By.res("ssh-copy-key")).click()
        var copied: String? = null
        instrumentation.runOnMainSync {
            copied = instrumentation.targetContext.getSystemService(ClipboardManager::class.java).primaryClip
                ?.getItemAt(0)?.text?.toString()
        }
        assertEquals("The copied key is the line shown", key, copied)
        // SystemUI's copied-text preview opens over the screen's lower left, where Try again sits on the check's 320 by
        // 640 emulator, and takes its tap; a person waits for it to leave, which it does on its own after six seconds.
        waitFor(CLIPBOARD_PREVIEW, 5_000)
        assertTrue("SystemUI's copied-text preview left", waitForGone(CLIPBOARD_PREVIEW, 20_000))
        home("ssh-authorize", body = key)
        reveal(By.res("ssh-try-again")).click()
        reach(30_000)
        cardTitle("Your phone is reading your Mac")
        val devices = state().getJSONArray("devices")
        assertEquals(1, devices.length())
        assertEquals("view", devices.getJSONObject(0).getString("kind"))
        assertEquals("android", devices.getJSONObject(0).getString("system"))
        picture("address-joined")
    }

    /**
     * The sheet scrolls where it is taller than the screen, as on the check's 320 by 640 emulator, where its lower
     * controls start below the screen; this scrolls it down until [selector] shows, as a person would, for up to
     * [timeout], since some controls come only with a sign-in's answer.
     */
    private fun reveal(selector: BySelector, timeout: Long = WAIT_MS): UiObject2 {
        val until = SystemClock.uptimeMillis() + timeout
        while (true) {
            waitFor(selector, 500)?.let { return it }
            if (SystemClock.uptimeMillis() > until) return requireVisible(selector, "$selector, with the sheet scrolled down", 0)
            waitFor(By.res("ssh-sheet"), 500)?.scroll(Direction.DOWN, 0.5f)
        }
    }

    private companion object {
        /** The emulator's name for the computer's own loopback. */
        const val HOST = "10.0.2.2"
        /** A documentation address (RFC 5737): announced, never answering. */
        const val ANNOUNCED = "192.0.2.10"
        /** SystemUI's clipboard overlay (`clipboard_overlay.xml`), which shows after every copy. */
        val CLIPBOARD_PREVIEW: BySelector = By.res("com.android.systemui", "clipboard_ui")
    }
}
