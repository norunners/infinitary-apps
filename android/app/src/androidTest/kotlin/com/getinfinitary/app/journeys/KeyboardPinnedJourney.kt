package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `keyboard-pinned` part (scripts/android-test-plan.ts), what the iPhone's `testKeyboardOverPinnedCard` checks for
 * INF-2568, the captain: "both the main chat input and a card's reply input don't always stay in viewport when ios
 * keyboard is up. that makes typing very difficult".
 *
 * Data: the hero card, with the first mate's reading note beside it. Completion: with the keyboard up on the message
 * box or the card's reply, upright, on its side and turned with the keyboard up, at one line and five, the field and the
 * message box stay between the bar and the keyboard, the reply clear of the card's lower edge with its choices or a
 * margin under it, and the message box and the pager step aside while the reply types.
 */
@RunWith(AndroidJUnit4::class)
class KeyboardPinnedJourney : KeyboardJourney() {
    @Test fun keepsTheFieldsInViewOverAPinnedCard() {
        launchFresh()
        join()
        home("empty-cards")
        val hero = home("hero-card").getString("title")
        cardTitle(hero)
        withANeighbour(hero)
        waitForShownBodyRevealed()
        try {
            focus("message-input"); viewportProbe("message box, hero card", "message-input")
            dismissKeyboard()
            turn(onItsSide = true)
            keepsCard(hero)
            press("message-input"); viewportProbe("message box, hero card, on its side", "message-input")
            dismissKeyboard()
            // On a short stage the whole card scrolls, its reply inside.
            revealForProbe("card-reply")
            press("card-reply"); viewportProbe("reply, hero card, on its side", "card-reply")
            dismissKeyboard()
            turn(onItsSide = false)
            keepsCard(hero)
            revealForProbe("card-reply")
            focus("card-reply"); viewportProbe("reply, hero card", "card-reply")
            turn(onItsSide = true)
            keepsCard(hero)
            viewportProbe("reply, hero card, turned on its side with the keyboard up", "card-reply")
            turn(onItsSide = false)
            keepsCard(hero)
            // The turn above is recorded when it loses the reply's keyboard; the five lines are typed into the reply again.
            if (!keyboardUp() || look()?.part("card-reply")?.focused != true) {
                revealForProbe("card-reply")
                focus("card-reply")
            }
            typeInto("card-reply", "\ntwo\nthree\nfour\nfive")
            viewportProbe("reply, hero card, five lines", "card-reply")
            dismissKeyboard()
            focus("message-input"); viewportProbe("message box, hero card, five-line reply draft", "message-input")
            dismissKeyboard()
        } finally {
            upright()
        }
        finishKeyboardChecks()
    }
}
