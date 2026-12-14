package com.getinfinitary.benchmark

import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Assume.assumeTrue
import java.net.HttpURLConnection
import java.net.URL
import java.util.regex.Pattern

/**
 * The disposable test home the journeys join (`scripts/phone-test-home.ts`), named by two instrumentation arguments:
 * `joinLink`, an `infinitary://join` link, and `control`, its control address. Both reach the phone through
 * `adb reverse`, so they name 127.0.0.1. Without them a journey is skipped: it measures nothing without a computer.
 */
object TestHome {
    const val PACKAGE = "com.getinfinitary.app"
    private val arguments get() = InstrumentationRegistry.getArguments()
    val joinLink: String? get() = arguments.getString("joinLink")
    private val control: String? get() = arguments.getString("control")

    fun require() = assumeTrue("joinLink and control name the test home", joinLink != null && control != null)

    /** Sends one of the test home's controls, such as `scene-drift-card`, and returns its answer. */
    fun post(name: String): String {
        val connection = URL("${control!!.trimEnd('/')}/$name").openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.outputStream.use { it.write("{}".toByteArray()) }
        return connection.inputStream.bufferedReader().use { it.readText() }.also { connection.disconnect() }
    }

    private val posted = mutableSetOf<String>()

    /**
     * Sends a control once per run: a control that raises fixed cards, such as `revised-scroll-card`, refuses a second
     * call because its tasks already exist, and the cards it raised stay for the next iteration.
     */
    fun postOnce(name: String) { if (posted.add(name)) post(name) }

    private var joined = false

    /**
     * Opens the join link and accepts the app's question, which joins the test home; a joined app shows Home at once.
     * The link's key joins once, so later iterations find the app already joined. Fails when Home never shows: a
     * journey that stopped at the join screen would time and profile the wrong screen.
     */
    fun MacrobenchmarkScope.join() {
        // Opened as a browser opens it, in a new task only: startActivityAndWait also clears the task, and the app then
        // stays backgrounded after the join (the old window's stop lands after the new one's start).
        // No shell reads the command: it splits on spaces, so the link goes unquoted, `&` and all.
        device.executeShellCommand("am start -W -a android.intent.action.VIEW -d $joinLink $PACKAGE")
        // The question's title is "Join <host>?"; its button reads "Join <host>", a label inside the clickable button.
        val question = device.wait(Until.findObject(By.text(Pattern.compile("Join [^?]+"))), 5_000)
        // An app still joined to an earlier test home opens that home's Home without asking, out of reach, and every
        // journey would then time an empty scene and a card row that never comes.
        check(joined || question != null) { "The app never asked to join this test home: uninstall it before the run" }
        question?.click()
        joined = true
        check(device.wait(Until.hasObject(By.res("settings-button")), 15_000)) { "Home never showed after joining" }
        // A first join asks once about card alerts where Play services are there; its dialog would take the journeys'
        // taps, and an alert ask belongs to no timed screen.
        if (question != null) device.wait(Until.findObject(By.res("push-not-now")), 5_000)?.click()
    }

    /** Answers the card on the stage with its Got it, leaving the stage to the crew scene. */
    fun MacrobenchmarkScope.clearStage() {
        repeat(4) {
            val gotIt = device.wait(Until.findObject(By.text("Got it")), 3_000) ?: return
            gotIt.click()
            device.waitForIdle()
        }
    }
}
