package com.getinfinitary.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The live proof of INF-10375 found the app ending in Android's render thread while the frosted top bar drew a card
 * body 10,146 pixels tall, the desktop's long revised decision, on an emulator GPU whose largest texture is 8,192
 * pixels; a 2,512-pixel body beside it drew. Home keeps the frost only while every kept body fits.
 */
class PhoneGpuTest {
    @Test fun aBodyTallerThanTheLargestTextureTurnsTheFrostOff() {
        assertFalse(PhoneGpu.bodiesFit(listOf(126, 10_146), largest = 8192))
    }

    @Test fun bodiesThatFitKeepTheFrost() {
        assertTrue(PhoneGpu.bodiesFit(listOf(126, 2512), largest = 8192))
        assertTrue(PhoneGpu.bodiesFit(listOf(8192), largest = 8192))
        assertTrue(PhoneGpu.bodiesFit(emptyList(), largest = 8192))
    }
}
