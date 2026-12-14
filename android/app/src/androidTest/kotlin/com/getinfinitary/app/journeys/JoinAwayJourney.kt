package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `join-away` part (scripts/android-test-plan.ts), what the iPhone's `testAwayLeaveAndRemoved` checks: a short trip
 * away keeps the same connection and the phone returns in reach with what changed; Leave and Forget ask first and clear
 * the join; a phone the computer removes is told so after two authenticated refusals and no more, and joins again.
 *
 * Data: changes the home makes while the app is away, and its removal of the phone. Completion: the phone returns in
 * reach with what changed, leaves and forgets on request, and rejoins after each.
 */
@RunWith(AndroidJUnit4::class)
class JoinAwayJourney : Journey() {
    @Test fun awayLeaveAndRemoved() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        // A short trip away keeps the connection, as on the iPhone: the return is in reach at once, on the same
        // connection, with what changed meanwhile already read.
        val connections = readings().getInt("connections")
        device.pressHome()
        waitForStop()
        val whileAway = home("change")
        bringBack()
        assertFalse("No out-of-reach line shows on the return\n${dump()}", exists(By.res("reach-line")))
        assertEquals("The short trip made no new connection", connections, readings().getInt("connections"))
        val title = whileAway.getString("title")
        showCard(title)
        cardTitle(title)
        home("seen-wait", body = title)

        // A longer trip, past the time the connection is kept, closes it; the return reaches the computer again and
        // catches up on what it missed.
        device.pressHome()
        waitForStop()
        home("disconnected")
        val whileLongAway = home("change")
        bringBack()
        if (!waitForGone(By.res("reach-line"), 40000)) fail("The phone is not back in reach ${readings()}\n${dump()}")
        assertEquals("The return after a long trip opens one new connection", connections + 1, readings().getInt("connections"))
        val replayed = whileLongAway.getString("title")
        showCard(replayed)
        cardTitle(replayed)
        home("seen-wait", body = replayed)

        // Leave asks first, and Keep it leaves the join as it was.
        tap(By.res("settings-button"))
        tap(By.res("settings-computer"))
        tap(By.res("computer-leave"))
        seeText("Keep it")
        tap(By.text("Keep it"))
        assertTrue(waitForGone(By.text("Keep it")))
        tap(By.res("computer-leave"))
        tap(By.res("computer-leave-confirm"))
        requireVisible(By.res("join-paste"), "Leaving returns to the join screen", REACH_MS)
        assertEquals(0, state().getJSONArray("devices").length())
        join(linkFrom("link"))

        // A computer that cannot answer must not keep the phone joined forever: Forget replaces Leave.
        home("offline")
        tap(By.res("settings-button"))
        tap(By.res("settings-computer"))
        seeText("Forget", OUT_OF_REACH_MS)
        tap(By.res("computer-leave"))
        seeText("Keep it")
        picture("forget-confirmation")
        tap(By.res("computer-leave-confirm"))
        requireVisible(By.res("join-paste"), "By.res(\"join-paste\")")
        launch()
        requireVisible(By.res("join-paste"), "Forgotten stays forgotten after a relaunch")
        picture("forgotten")
        assertEquals("Forgetting locally does not claim the computer removed the phone", 1, state().getJSONArray("devices").length())
        home("online")
        join(linkFrom("link")) // A fresh link reuses the identity still listed on this computer

        // Removal: the computer drops the phone and the phone says so.
        home("remove")
        seeText("Removed from your computer", REACH_MS)
        picture("removed")
        tap(By.res("join-again"))
        requireVisible(By.res("join-paste"), "By.res(\"join-paste\")")
        // Two genuine refusals separated by an unreachable address still prove removal.
        submitLink(linkFrom("link-with-unreachable"))
        reach()
        device.pressHome()
        waitForStop()
        home("disconnected") // The removal below is proved by refusals, so the kept connection must have closed first.
        home("link") // Keep the real home listening after its final phone is removed.
        val removed = home("remove")
        launch()
        seeText("Removed from your computer", REACH_MS)
        val after = readings()
        val before = removed.getJSONObject("before")
        fun since(reading: String) = after.getInt(reading) - before.getInt(reading)
        assertEquals("Two authenticated refusals, and no more, prove removal", 2, since("refusals"))
        assertEquals("Removal survives a stalled handshake between refusals", since("homeAttempts"), since("stalledConnections"))
        tap(By.res("join-again"))
        requireVisible(By.res("join-paste"), "By.res(\"join-paste\")")
    }
}
