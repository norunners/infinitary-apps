package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.getinfinitary.app.PhonePalette
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.app.R

/**
 * The generated theme and words the app's screens are drawn from, laid out as a card on the launch background: the
 * resources each look switches (night colors, Arabic words and direction, the system's font scale) all reach it.
 */
@Composable
fun ThemeSheet() {
    val palette = if (isSystemInDarkTheme()) PhonePalette.Dark else PhonePalette.Light
    val card = RoundedCornerShape(PhoneTheme.cardRadius)
    val control = RoundedCornerShape(PhoneTheme.controlRadius)
    Box(
        Modifier.fillMaxSize().background(colorResource(R.color.launch_background)).padding(PhoneTheme.space5),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 560.dp).background(palette.surface, card).border(1.dp, palette.line, card)
                .padding(PhoneTheme.space5),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
        ) {
            Text(stringResource(R.string.devicesAddressFormTitle), color = palette.text, fontSize = 20.sp)
            Text(stringResource(R.string.devicesAddressFormOpen), color = palette.secondary, fontSize = 15.sp)
            Text(stringResource(R.string.devicesAddressFormSetUp), color = palette.muted, fontSize = 13.sp)
            // Buttons wrap to a new line at large text sizes rather than squeezing their words.
            FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                Text(
                    stringResource(R.string.devicesAddressFormOpenButton),
                    color = palette.onAccent,
                    modifier = Modifier.background(palette.accent, control).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2),
                )
                Text(
                    stringResource(R.string.devicesAddressFormNotNow),
                    color = palette.text,
                    modifier = Modifier.border(1.dp, palette.lineStrong, control).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                for (state in listOf(palette.ok, palette.warning, palette.danger, palette.idle, palette.captain)) {
                    Box(Modifier.size(12.dp).background(state, CircleShape))
                }
            }
        }
    }
}
