package com.getinfinitary.app.journeys

import android.os.SystemClock
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.fail
import java.util.regex.Pattern
import kotlin.math.abs

/**
 * What the parts reading a card's body share (`cards-reads` and the keyboard parts): the shown card's body, read as the
 * iPhone reads its `card-body` web view.
 *
 * The body's tag stays inside Compose: the WebView it wraps reports itself to UiAutomator by its class alone, under the
 * card's page, with the page's own elements beside it. So the shown body is the WebView inside the shown card's page.
 */
abstract class CardBodyJourney : Journey() {
    /** The shown card's page: of the pages drawn, the one more than half on screen nearest the row's middle. */
    protected fun shownPage(): UiObject2? = runCatching {
        val middle = device.displayWidth / 2
        device.findObjects(By.res(PAGE).clazz("android.widget.ScrollView"))
            .filter { it.visibleBounds.width() > device.displayWidth / 2 }
            .minByOrNull { abs(it.visibleBounds.centerX() - middle) }
    }.getOrNull()

    /** The shown card's body. A neighbour's body draws the same lines, so only the shown page's is read. */
    protected fun shownBody(): UiObject2? = runCatching { shownPage()?.findObject(By.clazz(WEB_VIEW)) }.getOrNull()

    /** The words the shown body draws, each node's own, as the iPhone reads its body's static texts. */
    protected fun bodyTexts(): List<String> = runCatching {
        shownBody()?.findObjects(By.text(DRAWN))?.mapNotNull { it.text }.orEmpty()
    }.getOrDefault(emptyList())

    /** INF-1651: the shown card's body is revealed once something inside it shows, as the iPhone's waits for. */
    protected fun waitForShownBodyRevealed() {
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (bodyTexts().isEmpty()) {
            if (SystemClock.uptimeMillis() >= deadline) {
                val page = shownPage()
                val classes = runCatching { page?.findObjects(By.clazz(Pattern.compile(".*")))?.map { it.className }?.distinct() }.getOrNull()
                fail("The shown card body was never revealed: page ${runCatching { page?.resourceName }.getOrNull()} holds $classes\n${dump()}")
            }
            SystemClock.sleep(150)
        }
    }

    companion object {
        private val PAGE = Pattern.compile("card-.+")
        private val DRAWN = Pattern.compile(".*\\S.*", Pattern.DOTALL)
        const val WEB_VIEW = "android.webkit.WebView"
    }
}
