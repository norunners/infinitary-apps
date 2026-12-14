package com.getinfinitary.app.journeys

import android.graphics.Bitmap
import android.graphics.Rect
import android.view.MotionEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiSelector
import com.getinfinitary.app.PhoneLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-diagram` part (scripts/android-test-plan.ts), what the iPhone's `testCardDiagramCover` checks: INF-3881, the
 * captain: "the diagram part needs the ability to full screen like picture views. don't let scroll zoom it because that
 * breaks the card scroll flow ... also take care of the same on phone".
 *
 * Data: a first mate card holding the Advanced architecture map part filled with this project's own map files, with
 * words under it so the card is taller than the screen. Completion: one finger dragged up from the map in the card
 * scrolls the card and opens nothing; a tap on the map opens the Card diagram cover with the live map, where a pinch
 * enlarges a box, a drag moves it, Fit fits it again, a tap chooses the box, a tap on the chosen box goes into it, and
 * turning the phone keeps the box on the screen; Done closes the cover and the card's map stands where the cover left it.
 */
@RunWith(AndroidJUnit4::class)
class CardsDiagramJourney : Journey() {
    @Test fun diagramOpensInItsCover() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("map-card")
        val title = fixture.getString("title")
        val part = fixture.getString("part")
        requireVisible(By.res("card-title").text(title), "the map card", REACH_MS)
        val box = { CardNodes.read(instrumentation).firstOrNull { it.label == part }?.bounds }
        if (!CardNodes.waitUntil(20_000) { box() != null }) fail("The card's map never drew $part\n${tree()}")
        val facts = Facts(::tree)

        facts.check("One finger dragged up from the map in the card scrolls the card and opens nothing") {
            val before = CardNodes.reveal(device, box) ?: run { fail("The card never shows $part\n${tree()}"); error("unreachable") }
            steady(box)
            picture("0-map-in-card")
            // A slow drag that rests before the lift, so the card reads all of it as a scroll and nothing as a tap.
            device.swipe(before.centerX(), before.centerY(), before.centerX(), before.centerY() - DRAG_UP, DRAG_STEPS)
            val after = steady(box) ?: run { fail("The map lost $part after a drag\n${tree()}"); error("unreachable") }
            assertTrue("A drag on the map scrolls the card: $before to $after\n${tree()}", after.top < before.top - 80)
            assertEquals("A drag on the map in the card leaves the map's size alone", before.width().toFloat(), after.width().toFloat(), 1f)
            requireAbsent(By.text(COVER_TITLE), "A drag on the map opens nothing")
        }

        val inner = { inCover { it.label == part }?.bounds }
        var fitted = Rect()
        var fittedDrawing: Bitmap? = null
        val opened = facts.check("A tap on the map opens the Card diagram cover with the live map, fitted") {
            CardNodes.reveal(device, box) ?: run { fail("The card never shows $part again\n${tree()}"); error("unreachable") }
            val shown = steady(box) ?: run { fail("The map lost $part\n${tree()}"); error("unreachable") }
            device.click(shown.centerX(), shown.centerY())
            requireVisible(By.text(COVER_TITLE), "the Card diagram cover after one tap on the map")
            if (!CardNodes.waitUntil(20_000) { inner() != null }) fail("The cover never drew $part\n${tree()}")
            fitted = steady(inner) ?: run { fail("The cover lost $part\n${tree()}"); error("unreachable") }
            val cover = coverFrame()
            assertTrue("The cover opens fitted: $fitted in $cover\n${tree()}", cover != null && cover.contains(fitted))
            picture("1-cover-fitted")
            fittedDrawing = still() ?: run { fail("The cover's map never stood still\n${tree()}"); error("unreachable") }
        }
        if (!opened) facts.requireAll()

        facts.check("A pinch enlarges the map") {
            // Two fingers part around the box, which a pinch zooms about: one around the cover's middle, as the iPhone's,
            // takes a box at this narrow screen's side off its edge.
            val middleX = fitted.exactCenterX()
            val middleY = fitted.exactCenterY()
            fun finger(side: Int) = Array(PINCH_STEPS + 1) { step ->
                MotionEvent.PointerCoords().apply {
                    x = middleX
                    y = middleY + side * (PINCH_FROM + (PINCH_TO - PINCH_FROM) * step / PINCH_STEPS.toFloat())
                    pressure = 1f
                    size = 1f
                }
            }
            val pinched = device.findObject(UiSelector().className("android.webkit.WebView")).performMultiPointerGesture(finger(-1), finger(1))
            assertTrue("The phone took the pinch", pinched)
            if (!CardNodes.waitUntil(WAIT_MS) { (inner()?.width() ?: 0) > fitted.width() * 1.3 }) {
                val drawn = still()
                val changed = drawn != null && fittedDrawing?.let { !drawn.sameAs(it) } == true
                fail("A pinch enlarges the map: ${inner()} from $fitted, and the drawing ${if (changed) "changed" else "stood as it opened"}\n${tree()}")
            }
            picture("2-cover-pinched")
        }
        facts.check("A drag moves the map") {
            val pinched = still()
            val middle = coverFrame() ?: run { fail("The cover closed\n${tree()}"); error("unreachable") }
            device.swipe(middle.centerX(), middle.centerY(), middle.centerX() + 100, middle.centerY(), DRAG_STEPS / 2)
            if (!CardNodes.waitUntil(WAIT_MS) { drawing().let { it != null && pinched != null && !it.sameAs(pinched) } }) fail("A drag moves the map\n${tree()}")
            picture("2-cover-dragged")
        }
        facts.check("Fit draws the map as it opened") {
            val fit = inCover { it.label == "Fit" }?.bounds ?: run { fail("The cover offers no Fit\n${tree()}"); error("unreachable") }
            device.click(fit.centerX(), fit.centerY())
            if (!CardNodes.waitUntil(WAIT_MS) { drawing()?.sameAs(fittedDrawing) == true }) fail("Fit draws the map as it opened\n${tree()}")
        }

        // A tap chooses a box, which the status line names; a tap on the chosen box goes into it. The map stands as it
        // opened, so the box is where it was drawn then.
        val chosen = { inCover { it.label.startsWith("$part:") } }
        facts.check("A tap chooses the box") {
            val unchosen = still()
            device.click(fitted.centerX(), fitted.centerY())
            if (!CardNodes.waitUntil(WAIT_MS) { chosen() != null }) {
                val drawn = still()
                val changed = drawn != null && unchosen != null && !drawn.sameAs(unchosen)
                fail("A tap chooses $part, and the drawing ${if (changed) "changed" else "stood as it was"}\n${tree()}")
            }
            still()
            picture("3-cover-chosen")
        }
        facts.check("A tap on the chosen box goes into it, where nothing is chosen yet") {
            device.click(fitted.centerX(), fitted.centerY())
            if (!CardNodes.waitUntil(WAIT_MS) { inCover { it.className == "Button" && it.label == part } != null })
                fail("A tap on the chosen box goes into $part\n${tree()}")
            if (!CardNodes.waitUntil(WAIT_MS) { chosen() == null }) fail("Inside a box nothing is chosen yet\n${tree()}")
            still()
            picture("4-cover-inside")
        }

        // The layout a quarter turn shows, read before the turn as the iPhone reads it: the turned window's height is the
        // upright one's width, and a window short of the regular height keeps the strip in the bar.
        val density = instrumentation.targetContext.resources.displayMetrics.density
        if (device.displayWidth / density < PhoneLayout.REGULAR_HEIGHT) {
            try {
                device.setOrientationLeft()
                var light: Bitmap? = null
                facts.check("Turned, the cover refits the map on its side") {
                    assertTrue("Turned, the app shows the layout read before the turn", device.displayWidth > device.displayHeight)
                    val anyBox = { inCoverPage { it.className == "TextView" && it.label.isNotEmpty() }?.bounds }
                    if (!CardNodes.waitUntil(WAIT_MS) { val frame = coverFrame(); val one = anyBox(); frame != null && one != null && frame.contains(one) && frame.width() > frame.height() })
                        fail("Turning refits the map: ${anyBox()} in ${coverFrame()}\n${tree()}")
                    light = still()
                    picture("5-cover-on-its-side-light")
                }
                facts.check("The cover follows the phone into dark") {
                    val shown = light ?: still()
                    device.executeShellCommand("cmd uimode night yes")
                    if (!CardNodes.waitUntil(WAIT_MS) { drawing().let { it != null && shown != null && !it.sameAs(shown) } })
                        fail("The cover follows the phone into dark\n${tree()}")
                    still()
                    picture("5-cover-on-its-side-dark")
                }
            } finally {
                device.executeShellCommand("cmd uimode night no")
                device.setOrientationNatural()
                device.unfreezeRotation()
            }
        }

        facts.check("Done closes the cover and the card's map stands where the cover left it") {
            // As the iPhone's turn back waits for the cover's box to move, Done waits for the upright cover's map to stand.
            val upright = steady { inCoverPage { it.className == "TextView" && it.label.isNotEmpty() }?.bounds }
            if (upright == null || coverFrame()?.let { it.height() > it.width() } != true) fail("The cover never stood upright again\n${tree()}")
            tap(By.text("Done"))
            assertTrue("Done closes the cover\n${dump()}", waitForGone(By.text(COVER_TITLE)))
            val handed = { CardNodes.topmost(instrumentation).firstOrNull { it.className == "Button" && it.label == part }?.bounds }
            if (!CardNodes.waitUntil(WAIT_MS) { handed() != null }) fail("The card's map goes into $part too\n${tree()}")
            CardNodes.reveal(device, handed)
            picture("6-card-after-cover")
        }
        facts.requireAll()
    }

    /** The node in the cover's window that `test` names, or null while no cover shows it. */
    private fun inCover(test: (CardNode) -> Boolean): CardNode? {
        val nodes = CardNodes.topmost(instrumentation)
        if (nodes.none { it.label == COVER_TITLE }) return null
        return nodes.firstOrNull(test)
    }

    /** The node of the cover's page, its web view's own, that `test` names. */
    private fun inCoverPage(test: (CardNode) -> Boolean): CardNode? {
        val nodes = CardNodes.topmost(instrumentation)
        if (nodes.none { it.label == COVER_TITLE }) return null
        return nodes.dropWhile { it.className != "WebView" }.drop(1).firstOrNull(test)
    }

    /** The cover's page: its web view, which fills the cover under the head. */
    private fun coverFrame(): Rect? = inCover { it.className == "WebView" }?.bounds

    /**
     * The map as the cover draws it, above its own bar, whose words and buttons a press can change: the cover's page from
     * its top to the bar's Fit.
     */
    private fun drawing(): Bitmap? {
        val frame = coverFrame() ?: return null
        val bar = inCover { it.label == "Fit" }?.bounds ?: return null
        val shot = CardNodes.screen(instrumentation) ?: return null
        val area = Rect(frame.left, frame.top, frame.right, bar.top - 4)
        if (!area.intersect(0, 0, shot.width, shot.height) || area.isEmpty) return null
        return Bitmap.createBitmap(shot, area.left, area.top, area.width(), area.height())
    }

    /** The drawing once two readings in a row agree, or the last one read. */
    private fun still(): Bitmap? {
        var last: Bitmap? = null
        var now: Bitmap? = null
        CardNodes.waitUntil(WAIT_MS) {
            now = drawing()
            val same = now != null && last != null && now!!.sameAs(last)
            last = now
            same
        }
        return now
    }

    /** The bounds `where` reads once two readings in a row agree, as the iPhone's `waitForSteadyTarget` waits. */
    private fun steady(where: () -> Rect?): Rect? {
        var last: Rect? = null
        CardNodes.waitUntil(WAIT_MS) {
            val now = where()
            val same = now != null && now == last
            last = now
            same
        }
        return last
    }

    private fun tree(): String = CardNodes.tree(instrumentation)

    private companion object {
        const val COVER_TITLE = "Card diagram"
        const val DRAG_UP = 240
        /** About five milliseconds a step: 240 pixels over a second and a half. */
        const val DRAG_STEPS = 300
        /** Each finger's distance from the box as the pinch starts and ends: a pinch to two and two fifths as large. */
        const val PINCH_FROM = 25f
        const val PINCH_TO = 60f
        /** About five milliseconds a step. */
        const val PINCH_STEPS = 40
    }
}
