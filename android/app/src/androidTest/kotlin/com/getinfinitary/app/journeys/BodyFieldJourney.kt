package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `body-field` part (scripts/android-test-plan.ts), what the iPhone's `testCardBodyFieldKeyboard` checks for
 * INF-3427, the captain's report: "when i tap on a textbox inside of a card body, the keyboard pops up, and the textbox
 * would no longer be in the viewport.. it gets scrolled away. so i can't see what i type".
 *
 * Data: the cards fixture's choice card, whose body holds a labelled text input ("A note", value "Morning tide"), and
 * the phone home's `field-card`, a decision whose text box sits at the end of a longer body, with the first mate's
 * reading note beside it. Completion: with the keyboard up on the input, the input lies wholly inside the card's visible
 * scroller, below the bar and above the keyboard and the message box, 16 dp above the visible card's foot where the room
 * holds it, and keeps the keyboard's focus; typed words show in it. On a phone on its side, where the room left is
 * shorter than the box, the box fills that room with its middle inside it. With the keyboard up the pager and message
 * box step aside, back once it closes (INF-3468). A marked (`holdsPlace`) card arriving while the long card's box holds
 * the keyboard waits as new: the long card and the box's keyboard stay.
 *
 * A body's input is read through the WebView's own accessibility nodes, which report only the part its scrollers show,
 * so each probe also measures the box against its height read whole at rest: a box that shows shorter is cut by the
 * card's edge.
 */
@RunWith(AndroidJUnit4::class)
class BodyFieldJourney : KeyboardJourney() {
    private class Reading(val field: Rect, val natural: Int)

    @Test fun keepsTheBodysTextBoxInView() {
        launchFresh()
        join()
        val choice = home("cards-fixture").getString("choice")
        showCard(choice)
        requireVisible(By.text("effect refused · network refused · parent refused · native refused"), "the body's boundary line", 20_000)
        waitForShownBodyRevealed()
        val tide = { webField("Morning tide") }
        revealField("the body's text input \"A note\"", tide)
        val resting = bodyFieldProbe("A as opened, before the tap", tide, keyboardExpected = false)
        focusField("the note", tide)
        bodyFieldProbe("A as opened, focused", tide, since = resting)
        typeInto(tide, " and evening", "Morning tide and evening")
        bodyFieldProbe("A as opened, typed", tide, since = resting)
        dismissKeyboard()
        readAfterTheKeyboard(tide)
        bodyFieldProbe("A after the keyboard closed", tide, keyboardExpected = false, since = resting)
        // B: the card scrolled on so the note sits high in the card's visible scroller, as after reading down past it.
        val scroller = look()?.scroller
        val shown = tide()?.visibleBounds
        if (scroller != null && shown != null) {
            val dy = scroller.top + dp(60) - shown.centerY()
            if (kotlin.math.abs(dy) > dp(20)) {
                drag(margin(scroller), scroller.centerY(), margin(scroller), scroller.centerY() + dy, millis = 400, holdMillis = 300)
                steadyLook { listOf(it.scroller, tide()?.visibleBounds) }
            }
        }
        val high = bodyFieldProbe("B high in the card, before the tap", tide, keyboardExpected = false, since = resting)
        if (pressable(tide)) {
            focusField("the note", tide)
            bodyFieldProbe("B high in the card, focused", tide, since = high)
            typeInto(tide, " tide", "Morning tide and evening tide")
            bodyFieldProbe("B high in the card, typed", tide, since = high)
            dismissKeyboard()
            readAfterTheKeyboard(tide)
        } else {
            note("BODY FIELD B skipped: the note is not pressable after the drag")
        }

        // C: a decision whose text box sits at the end of a longer body, upright, then D on its side.
        home("empty-cards")
        val fieldCard = home("field-card").getString("title")
        cardTitle(fieldCard)
        withANeighbour(fieldCard)
        waitForShownBodyRevealed()
        val crew = { webField(null) }
        revealField("the body's text box \"Anything the crew should know\"", crew)
        val resting2 = bodyFieldProbe("C long card, before the tap", crew, keyboardExpected = false)
        try {
            focusField("the crew's text box", crew)
            bodyFieldProbe("C long card, focused", crew, since = resting2)
            typeInto(crew, "Watch the first hour", "Watch the first hour")
            bodyFieldProbe("C long card, typed", crew, since = resting2)
            // The captain passed on a person's report: a marked card arrived while they typed in a card's text box, closed
            // the keyboard and took the stage. The field card's thread gains a line in the same update; once the field
            // card shows that line, the phone holds the marked card too. The field card stays, the box keeps the keyboard.
            val line = home("marked-card").getString("line")
            if (waitForLookOrNull(20_000) { look -> look.lines.any { it.contains(line) } } == null) {
                fail("The field card's new line never showed: the marked card took the stage\n${dump()}")
            }
            assertEquals("A marked arrival took the stage from the card being typed in\n${dump()}", fieldCard, look()?.part("card-title")?.text)
            // A box under the keyboard reads nowhere; the words typed after the arrival land in it only if it kept the focus.
            if (look()?.keyTop == null || readable(crew) && crew()?.isFocused != true) fail("A marked arrival took the box's keyboard\n${dump()}")
            typeInto(crew, " and the berth", "Watch the first hour and the berth")
            dismissKeyboard()
            readAfterTheKeyboard(crew)
            turn(onItsSide = true)
            keepsCard(fieldCard)
            revealField("the crew's text box", crew)
            val resting3 = bodyFieldProbe("D long card on its side, before the tap", crew, keyboardExpected = false)
            if (pressable(crew)) {
                // The probe records whether the tap took the keyboard on a phone on its side, as the upright probes do.
                pressField("the crew's text box", crew)
                bodyFieldProbe("D long card on its side, focused", crew, since = resting3)
                dismissKeyboard()
            } else {
                note("BODY FIELD D skipped: the text box is not pressable on its side")
            }
            turn(onItsSide = false)
        } finally {
            upright()
        }
        finishKeyboardChecks()
    }

    /** The shown body's text input holding these words, or its only one. */
    private fun webField(holding: String?): UiObject2? = runCatching {
        val field = By.clazz("android.widget.EditText")
        shownBody()?.findObject(if (holding == null) field else field.textContains(holding))
    }.getOrNull()

    private fun visible(field: () -> UiObject2?): Rect? = runCatching { field()?.visibleBounds }.getOrNull()?.takeIf { !it.isEmpty }

    /**
     * Whether the body reports the input. The WebView reports an input only where it shows above the keyboard: one the
     * keyboard covers whole reads nowhere, though it keeps the keyboard's focus and takes typing.
     */
    private fun readable(field: () -> UiObject2?): Boolean = visible(field) != null

    /** The words typed while the input read nowhere, read once the keyboard is down and the input shows again. */
    private var unread: String? = null

    /** The input shows whole inside what the card shows, where a press reaches it. */
    private fun pressable(field: () -> UiObject2?): Boolean {
        val view = look()?.let(::cardView) ?: return false
        val shown = visible(field) ?: return false
        return shown.top > view.top && shown.bottom < view.bottom
    }

    private fun revealField(why: String, field: () -> UiObject2?) = reveal(why) { visible(field) }

    /** Taps the input and waits for the keyboard; the probe that follows reads whether the input shows with it. */
    private fun focusField(why: String, field: () -> UiObject2?) {
        pressField(why, field)
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            if (look()?.keyTop != null && (!readable(field) || runCatching { field()?.isFocused }.getOrNull() == true)) return
            SystemClock.sleep(100)
        }
        fail("$why never held the keyboard's focus with the keyboard up\n${dump()}")
    }

    private fun pressField(why: String, field: () -> UiObject2?) {
        val shown = visible(field) ?: run { fail("$why is not on the screen to press\n${dump()}"); error("unreachable") }
        device.click(shown.centerX(), shown.centerY())
    }

    private fun typeInto(field: () -> UiObject2?, words: String, reads: String) {
        if (readable(field)) return type(words, reads) { runCatching { field()?.text }.getOrNull() }
        typeKeys(words)
        unread = reads
    }

    private fun readAfterTheKeyboard(field: () -> UiObject2?) {
        val reads = unread ?: return
        unread = null
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            if (runCatching { field()?.text }.getOrNull() == reads) return
            SystemClock.sleep(100)
        }
        fail("The input typed under the keyboard never read \"$reads\": it reads \"${runCatching { field()?.text }.getOrNull()}\"\n${dump()}")
    }

    /**
     * Records where the body's text input sits against the room it is visible in: the card's scroller, the bar's foot,
     * the keyboard's top and the message box. `since` carries the box's height read whole at rest.
     */
    private fun bodyFieldProbe(situation: String, field: () -> UiObject2?, keyboardExpected: Boolean = true, since: Reading? = null): Reading {
        if (keyboardExpected) waitForLookOrNull { it.keyTop != null }
        else waitForLookOrNull { it.keyTop == null }
        val (look, held) = steadyLook { listOf(it.keyTop, it.scroller, it.part("message-box")?.shown, visible(field)) }
        val f = visible(field)
        val problems = mutableListOf<String>()
        if (look == null) {
            failed("BODY FIELD $situation: the screen was never read")
            return Reading(Rect(), since?.natural ?: 0)
        }
        val natural = maxOf(since?.natural ?: 0, f?.height() ?: 0)
        val composer = look.part("message-box")?.shown?.takeIf { !it.isEmpty }
        val pager = look.part("card-pager")?.shown?.takeIf { !it.isEmpty }
        val scroll = look.scroller
        val top = maxOf(scroll?.top ?: look.window.top, look.barFoot)
        var foot = minOf(scroll?.bottom ?: look.window.bottom, look.keyTop ?: look.window.bottom)
        if (composer != null) foot = minOf(foot, composer.top)
        val tolerance = dp(1)
        if (f == null || f.bottom < top || f.top > foot) {
            problems += "it is wholly out of view"
        } else if (natural > foot - top) {
            // A phone on its side leaves less room than the box is tall: the box fills it, its typing line in the middle.
            if (f.top > top + tolerance || f.bottom < foot - tolerance || f.centerY() < top || f.centerY() > foot) {
                problems += "the room is ${foot - top} px, shorter than the box's $natural px, and the box does not fill it with its middle inside"
            }
        } else {
            if (f.top < top - tolerance) problems += "its top is ${top - f.top} px above the visible card's top"
            // INF-3468, the captain: "have a little margin between the focused textbox and the bottom edge of the card":
            // 16 dp under the box, where the room holds the box and that margin.
            if (f.bottom > foot + tolerance) {
                problems += "its foot is ${f.bottom - foot} px below the visible card's foot"
            } else if (keyboardExpected && natural + dp(16) <= foot - top && f.bottom > foot - dp(16) + tolerance) {
                problems += "its foot is ${foot - f.bottom} px above the visible card's foot, under the 16 dp margin"
            }
            // The card's scroller cuts a box at its edge, where the box shows shorter than it is.
            if (f.height() < natural - tolerance) problems += "the card's edge cuts it to ${f.height()} of its $natural px"
        }
        // INF-3468, the captain: "hide pager and everything below the card (the main chat input etc) to make more space.
        // they come back when the keyboard gets collapsed".
        if (keyboardExpected) {
            if (look.keyTop == null) problems += "the keyboard is down"
            if (composer != null) problems += "the message box stayed in view"
            if (pager != null) problems += "the pager stayed in view"
            if (f != null && runCatching { field()?.isFocused }.getOrNull() != true) problems += "it lost the keyboard's focus"
        } else {
            if (composer == null) problems += "the message box is not in view"
            if (pager == null) problems += "the pager is not in view"
        }
        val line = "BODY FIELD $situation: held $held field $f natural $natural visible $top...$foot keyboard-top ${look.keyTop ?: "absent"}" +
            " bar-foot ${look.barFoot} card-scroll $scroll composer ${composer ?: "absent"} pager ${pager ?: "absent"} window ${look.window} -> " +
            (if (problems.isEmpty()) "in view" else problems.joinToString("; "))
        note(line)
        picture("body field $situation")
        if (problems.isNotEmpty()) failed(line)
        return Reading(f ?: Rect(), natural)
    }
}
