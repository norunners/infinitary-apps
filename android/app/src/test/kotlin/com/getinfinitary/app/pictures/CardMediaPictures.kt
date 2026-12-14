package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.getinfinitary.app.CardLogReader
import com.getinfinitary.app.CardLogState
import com.getinfinitary.app.CardSound
import com.getinfinitary.app.CardSoundStrip
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.kit.PhoneLogBlocks
import java.util.Locale

/** A merge card's half-megabyte proof log in the log reader, as the phone test home keeps one (`tests/helpers/phoneHome.ts`). */
@Composable
fun CardLogPicture() = PhoneLook {
    // A log's line numbers are its own ASCII digits, whatever the app's language.
    val lines = (1..6_991).joinToString("") { "%05d  Measured the sample ferry arrival and matched the expected harbour.\n".format(Locale.ROOT, it) }
    val bytes = lines.toByteArray(Charsets.UTF_8).size.toLong()
    Box(Modifier.fillMaxSize().background(LocalPalette.current.background)) {
        CardLogReader("harbour-proof.txt", CardLogState.Read(PhoneLogBlocks.split(lines), bytes), bytes, onRetry = {}, onClose = {})
    }
}

/** A card's sound strip in each state a person meets: reading the clip, playing it, and played to its end. */
@Composable
fun CardSoundPicture() = PhoneLook {
    val caption = "The harbour bell at the north entrance."
    Column(
        Modifier.fillMaxSize().background(LocalPalette.current.background).padding(vertical = PhoneTheme.space5),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
    ) {
        CardSoundStrip(caption, CardSound.State.Loading, 0.0, 20.0, onToggle = {}, onSeek = {})
        CardSoundStrip(caption, CardSound.State.Playing, 7.0, 20.0, onToggle = {}, onSeek = {})
        CardSoundStrip(caption, CardSound.State.Ended, 20.0, 20.0, onToggle = {}, onSeek = {})
    }
}
