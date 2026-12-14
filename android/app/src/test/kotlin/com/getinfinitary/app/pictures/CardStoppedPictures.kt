package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.getinfinitary.app.CardStopped
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.PhoneTheme

/**
 * A card whose body stopped answering, in the body's place (docs/android.md, "Home"): with the line saying its choices use
 * the last saved answers, as when the body gave a reading, and without it, as when it gave none.
 */
@Composable
fun CardStoppedPicture() = PhoneLook {
    Column(
        Modifier.fillMaxSize().background(LocalPalette.current.background).padding(vertical = PhoneTheme.space5),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space5),
    ) {
        CardStopped(saved = true, enabled = true, onRetry = {})
        CardStopped(saved = false, enabled = true, onRetry = {})
    }
}
