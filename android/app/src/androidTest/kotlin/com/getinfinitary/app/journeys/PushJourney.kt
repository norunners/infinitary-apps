package com.getinfinitary.app.journeys

import android.Manifest
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import com.getinfinitary.app.CardAlertStore
import com.getinfinitary.app.CardAlerts
import com.getinfinitary.app.PhoneApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.net.Socket
import java.net.URL
import java.security.MessageDigest

/**
 * The `push` part (scripts/android-test-plan.ts), what the iPhone's `testCardPushes` checks, on Android (INF-11631;
 * docs/android.md, "Card alerts"). Intent: the phone asks once after joining, hands its computer an FCM registration,
 * and a new card on the computer reaches the phone as an alert with the card's own words whose tap opens that card.
 *
 * Data: the test home's real phone sender and real cards; a stand-in relay (tests/helpers/phonePushRelay.ts) stands in
 * for Infinitary's and records each message it would send through FCM. An emulator journey reaches neither FCM nor the
 * relay, so the app takes a stand-in token, posts to the stand-in relay, and is handed each recorded message as FCM's
 * service would hand it; `PhonePushesTest` owns opening each sealed text and which alerts a withdrawal names.
 * Completion: the home keeps the phone's registration naming FCM and the phone's letter, a fresh `CardAlertStore` reads
 * the kept record back, Settings says alerts are on, a push while Home shows that computer posts nothing, the alert
 * shows the card's title, a view seeing a second card withdraws only that card's alert, the first alert's tap opens its
 * card with no paging, and after a relaunch the welcome hands the held grant again with no new relay ask and no second
 * question. Null once alerts are off is `PhonePushesTest`'s.
 */
@RunWith(AndroidJUnit4::class)
class PushJourney : CardLayoutJourney() {
    private val context get() = instrumentation.targetContext
    private val alerts get() = (context.applicationContext as PhoneApp).alerts
    /** How many recorded FCM messages this journey has handed the app. */
    private var handed = 0

    @After fun noStandIn() { CardAlerts.standIn = null }

    @Test fun cardAlerts() {
        val relay = home("push-state", method = "GET").getString("relay").substringBeforeLast('/') + "/"
        // The app calls the stand-in from its main thread, where Android refuses a socket, as the real relay's own call does.
        CardAlerts.standIn = CardAlerts.StandIn(TOKEN) { path, body -> withContext(Dispatchers.IO) { post(relay + path, body) } }
        launchFresh()
        // The ask's window can open before Home is read and hides Home's views from UiAutomator, so the ask is what joining
        // waits for here.
        submitLink()

        val ask = requireVisible(By.res("push-ask"), "the one ask after joining", REACH_MS)
        assertTrue(dump(), ask.findObject(By.textContains("cannot read it")) != null)
        picture("push-ask")
        tap(By.res("push-turn-on"))
        allowNotifications()

        // The phone asked the stand-in relay for a grant; FCM's service hands the app the grant the relay sent.
        deliver("grant")
        val registered = home("push-registered")
        assertEquals("$registered", true, registered.getBoolean("registered"))
        assertEquals("One ask of the relay for one token: $registered", 1, registered.getInt("asks"))
        val lettered = home("push-lettered")
        assertEquals("$lettered", true, lettered.getBoolean("lettered"))
        assertEquals("One letter for one computer: $lettered", 1, lettered.getInt("letters"))
        // What FCM's service reads when it starts a stopped app: a store of its own over the same file opens the record
        // through the Keystore key, holding the token, a grant and the key this computer was handed.
        val kept = requireNotNull(CardAlertStore(context.noBackupFilesDir).read()) { "No record read back" }
        assertEquals(TOKEN, kept.token)
        assertTrue("A grant is kept: $kept", kept.grant != null)
        assertEquals(registered.getJSONArray("keys").getString(0), sha256(kept.computers.single().key).take(16))

        tap(By.res("settings-button"))
        val state = requireVisible(By.res("push-state"), "Settings' Notifications line")
        assertTrue(state.text, state.text.startsWith("On."))
        picture("push-settings-on")
        back()

        // In front with this computer in reach, Home shows a new card itself, and its push posts no alert.
        reach()
        val front = listed(home("homes-card").getString("title")).id
        deliver("push")
        assertEquals("No alert while Home shows the card: ${posted()}", emptyList<String>(), posted())

        // Away from Infinitary, a new card on the computer arrives as an alert with its own words.
        device.pressHome()
        waitForStop()
        val title = home("homes-card").getString("title")
        deliver("push")
        device.openNotification()
        requireVisible(By.textContains(title), "the alert naming the new card", REACH_MS)
        val first = listed(title).id
        // Android adds an alert on its own thread after notify() returns: by now one posted in front would show too.
        assertEquals("Only the away card's alert, none for $front", listOf(first), posted())
        picture("push-notification")

        // A second card's alert goes once a view on the computer sees that card, by the withdrawal FCM brings; the first
        // card's alert stays.
        val seen = home("homes-card").getString("title")
        deliver("push")
        requireVisible(By.textContains(seen), "the alert naming the second card", REACH_MS)
        val second = listed(seen).id
        assertEquals("Both away cards' alerts show", setOf(first, second), posted().toSet())
        home("shared-seen-mark", body = JSONObject().put("title", seen).toString())
        deliverUntil("withdraw") { second !in posted() }
        assertEquals("The first card's alert stays", listOf(first), posted())

        // The tap shows that very card, with no paging.
        requireVisible(By.textContains(title), "the alert naming the first card").click()
        reach()
        if (!restsOn(title)) fail("The alert's tap opens its card: ${shownTitles()}\n${dump()}")
        picture("push-opened")

        // A relaunch: the home lets go of the registration, and the welcome hands the held grant again with no new ask.
        val cleared = home("push-cleared")
        assertFalse("$cleared", cleared.getBoolean("registered"))
        launch()
        reach()
        val again = home("push-registered")
        assertEquals("The welcome handed the held grant again: $again", true, again.getBoolean("registered"))
        assertEquals("No second ask of the relay while the grant lasts: $again", 1, again.getInt("asks"))
        assertFalse("The question is asked once", exists(By.res("push-ask")))
    }

    /**
     * Says Allow to the question Android 13 and later asks once the person says Turn on, again while the question stays
     * up without the app holding the permission. The question's window can show before the system routes touches to
     * it, and the system then drops a tap ("Not sending touch gesture to ... GrantPermissionsActivity because it has
     * config NO_INPUT_CHANNEL") and leaves the question up. The permission is read before each tap, since the system
     * grants it before the question's window goes, so a tap that landed is never followed by one on Home underneath.
     */
    private fun allowNotifications() {
        var allow = waitFor(By.res(ALLOW), WAIT_MS)
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (allow != null && !notificationsAllowed() && SystemClock.uptimeMillis() < deadline) {
            allow.click()
            waitForGone(By.res(ALLOW), RETAP_MS)
            allow = device.findObject(By.res(ALLOW))
        }
        assertTrue("Allow on Android's notification question never granted the app the permission\n${dump()}", notificationsAllowed())
    }

    /** What the app's own ask reads: Android before 13 has no notification permission to grant. */
    private fun notificationsAllowed(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /**
     * The card ids of the alerts showing on the Cards channel, from the extra the app puts on each; the alert's own title
     * is the push's ask line, such as Decision, not the card's title.
     */
    private fun posted(): List<String> = context.getSystemService(NotificationManager::class.java).activeNotifications
        .filter { it.notification.channelId == CardAlerts.CHANNEL }
        .mapNotNull { it.notification.extras.getString(CardAlerts.CARD) }

    /** Hands the app each FCM message of `kind` the stand-in relay records until `done`, as FCM's service would. */
    private fun deliverUntil(kind: String, done: () -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + WITHDRAW_MS
        while (!done()) {
            if (SystemClock.uptimeMillis() > deadline) fail("The $kind messages never got there: ${posted()}")
            deliver(kind, WITHDRAW_MS)
        }
    }

    private fun sha256(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

    /**
     * Waits for the stand-in relay to record the next FCM message of `kind`, then hands it to the app as FCM's service
     * does, a card push at high priority.
     */
    private fun deliver(kind: String, timeout: Long = REACH_MS) {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            val messages = home("push-state", method = "GET").getJSONArray("fcm")
            for (index in handed until messages.length()) {
                val message = messages.getJSONObject(index)
                handed = index + 1
                if (message.getString("kind") != kind) continue
                val payload = message.getJSONObject("message")
                val data = payload.getJSONObject("data").let { data -> data.keys().asSequence().associateWith(data::getString) }
                assertEquals("$payload", TOKEN, payload.getString("token"))
                val high = payload.getJSONObject("android").getString("priority") == "HIGH"
                runBlocking { withContext(Dispatchers.Main) { alerts.arrived(data, high) } }
                return
            }
            SystemClock.sleep(250)
        }
        fail("The stand-in relay never sent a $kind message")
    }

    /** A JSON post to the stand-in relay over a plain socket: the app's network policy refuses cleartext to 127.0.0.1. */
    private fun post(address: String, body: String): Int? = runCatching {
        val target = URL(address)
        val payload = body.toByteArray()
        Socket(target.host, target.port).use { socket ->
            socket.soTimeout = 20_000
            socket.getOutputStream().apply {
                write(("POST ${target.path} HTTP/1.1\r\nHost: ${target.host}:${target.port}\r\nConnection: close\r\n" +
                    "Content-Type: application/json\r\nContent-Length: ${payload.size}\r\n\r\n").toByteArray())
                write(payload); flush()
            }
            socket.getInputStream().readBytes().toString(Charsets.UTF_8).substringBefore("\r\n").split(" ")[1].toInt()
        }
    }.getOrNull()

    private companion object {
        /** An FCM registration token in the shape the relay takes. */
        val TOKEN = "fcm:" + "c3RhbmQtaW4tdG9rZW4tZm9yLXRoZS1hbmRyb2lkLXB1c2gtam91cm5leQ".repeat(2)
        const val ALLOW = "com.android.permissioncontroller:id/permission_allow_button"
        /** How long a tap on Allow has to close the question before the journey taps again. */
        const val RETAP_MS = 2_000L
        /** The computer sends an Android phone's withdrawals 10 seconds apart, each within a minute of its card being seen. */
        const val WITHDRAW_MS = 70_000L
    }
}
