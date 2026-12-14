package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * What a card's buttons do for each field and computer (`choice-attachments`): a computer that takes them carries the
 * field's photos and queued notes with whichever button is pressed and the footer names them in the Mac's words; one
 * without the change holds every button while one waits, so nothing is lost. The iPhone's `PhoneChoiceCarryTests`.
 */
class PhoneChoiceCarryTest {
    @Before fun words() = EnglishWords.use()

    @Test fun aComputerWithTheChangeCarriesThemAndNamesWhatGoesInTheMacsWords() {
        val carry = PhoneChoiceCarry.reading(photos = 1, notes = 1, homeTakes = true)
        assertFalse(carry.holds)
        assertEquals(PhoneChoiceCarry.Carries("1 picture and 1 note go with your choice"), carry)
        assertEquals(PhoneChoiceCarry.Carries("2 pictures go with your choice"), PhoneChoiceCarry.reading(photos = 2, notes = 0, homeTakes = true))
        assertEquals(PhoneChoiceCarry.Carries("1 note goes with your choice"), PhoneChoiceCarry.reading(photos = 0, notes = 1, homeTakes = true))
    }

    @Test fun aComputerWithoutTheChangeHoldsTheButtonsWhilePhotosOrNotesWait() {
        assertEquals(PhoneChoiceCarry.Holds(notesFirst = false), PhoneChoiceCarry.reading(photos = 1, notes = 0, homeTakes = false))
        // A note waiting says to send the notes first, as the Mac's footer does, photos or not.
        assertEquals(PhoneChoiceCarry.Holds(notesFirst = true), PhoneChoiceCarry.reading(photos = 0, notes = 2, homeTakes = false))
        assertEquals(PhoneChoiceCarry.Holds(notesFirst = true), PhoneChoiceCarry.reading(photos = 2, notes = 1, homeTakes = false))
        assertTrue(PhoneChoiceCarry.reading(photos = 1, notes = 0, homeTakes = false).holds)
    }

    @Test fun wordsAloneOrAnEmptyFieldChangeNothing() {
        assertEquals(PhoneChoiceCarry.None, PhoneChoiceCarry.reading(photos = 0, notes = 0, homeTakes = false))
        assertEquals(PhoneChoiceCarry.None, PhoneChoiceCarry.reading(photos = 0, notes = 0, homeTakes = true))
    }

    @Test fun aReplyGoesWithAPhotoOrNoteAloneButNeverPastItsLength() {
        assertFalse(PhoneCard.canSendReply("  "))
        assertTrue(PhoneCard.canSendReply("", carriesMore = true))
        assertTrue(PhoneCard.canSendReply("Print it", carriesMore = false))
        assertFalse(PhoneCard.canSendReply("a".repeat(PhoneLimits.reply + 1), carriesMore = true))
    }
}
