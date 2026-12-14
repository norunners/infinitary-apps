package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneTailscaleController
import com.getinfinitary.kit.PhoneTailscaleState
import com.getinfinitary.kit.PhoneTailscaleStore

/**
 * Your computer's Tailscale in this app (docs/android.md, "Tailscale in this app"): off until turned on, it signs in
 * through Tailscale's own page in a Custom Tab, never a typed key, and says how the phone's own Tailscale device stands.
 */
@Composable
internal fun TailscaleSection(home: PhoneHome) {
    val palette = LocalPalette.current
    val tailscale = home.tailscale
    val enabled by tailscale.enabled.collectAsState()
    val state by tailscale.state.collectAsState()
    // A Sign in again with no page yet starts a new sign-in, whose page opens once the device names it.
    var awaitingPage by remember { mutableStateOf(false) }
    LaunchedEffect(state, awaitingPage) {
        val page = state as? PhoneTailscaleState.NeedsLogin
        if (awaitingPage && page != null) { awaitingPage = false; home.openSignIn(page.url) }
    }
    Column(
        Modifier.fillMaxWidth().background(palette.raised, RoundedCornerShape(PhoneTheme.cardRadius))
            .border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.cardRadius)).padding(PhoneTheme.space3).testTag("tailscale-section"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(PhoneMessages.`phoneTailscaleToggle`(), style = PhoneFonts.headline, color = palette.text, modifier = Modifier.weight(1f))
            Switch(
                checked = enabled,
                onCheckedChange = { tailscale.setEnabled(it) },
                colors = SwitchDefaults.colors(
                    checkedThumbColor = palette.onAccent, checkedTrackColor = palette.accent,
                    uncheckedThumbColor = palette.secondary, uncheckedTrackColor = palette.panel, uncheckedBorderColor = palette.lineStrong,
                ),
                modifier = Modifier.testTag("tailscale-toggle").semantics { contentDescription = PhoneMessages.`phoneTailscaleToggle`() },
            )
        }
        Text(statusLine(tailscale, enabled, state), style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("tailscale-state"))
        when {
            !enabled -> NoAccount()
            state is PhoneTailscaleState.NeedsLogin -> {
                PhoneButton(PhoneMessages.`phoneTailscaleSignIn`(), primary = true, tag = "tailscale-sign-in") {
                    home.openSignIn((state as PhoneTailscaleState.NeedsLogin).url)
                }
                NoAccount()
            }
            state is PhoneTailscaleState.KeyExpired -> PhoneButton(PhoneMessages.`phoneTailscaleSignInAgain`(), primary = true, tag = "tailscale-sign-in-again") {
                val page = (state as PhoneTailscaleState.KeyExpired).url
                if (page != null) home.openSignIn(page) else { awaitingPage = true; tailscale.signInAgain() }
            }
        }
    }
}

/** For a person with no Tailscale account: a free one is a page away. */
@Composable
private fun NoAccount() {
    val palette = LocalPalette.current
    // A phone with no app for https links makes openUri throw; the press then does nothing.
    val links = LocalUriHandler.current
    Text(PhoneMessages.`phoneTailscaleNoAccount`(), style = PhoneFonts.callout, color = palette.secondary)
    Text(
        PhoneMessages.`phoneTailscaleSignUp`(), style = PhoneFonts.callout, color = palette.accent,
        modifier = Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(PhoneTheme.controlRadius))
            .clickable(role = Role.Button) { runCatching { links.openUri(PhoneTailscaleStore.SIGN_UP_URL) } }
            .wrapContentHeight(Alignment.CenterVertically).testTag("tailscale-signup"),
    )
}

private fun statusLine(tailscale: PhoneTailscaleController, enabled: Boolean, state: PhoneTailscaleState): String {
    if (!enabled) return PhoneMessages.`phoneTailscaleOff`()
    return when (state) {
        PhoneTailscaleState.Stopped, PhoneTailscaleState.Starting -> PhoneMessages.`phoneTailscaleStarting`()
        is PhoneTailscaleState.NeedsLogin -> PhoneMessages.`phoneTailscaleNeedsLogin`(`device` = tailscale.hostname)
        is PhoneTailscaleState.Running -> state.ip?.takeIf { it.isNotEmpty() }
            ?.let { PhoneMessages.`phoneTailscaleSignedInWithIP`(`device` = tailscale.hostname, `ip` = it) }
            ?: PhoneMessages.`phoneTailscaleSignedIn`(`device` = tailscale.hostname)
        is PhoneTailscaleState.KeyExpired -> PhoneMessages.`phoneTailscaleKeyExpired`()
        PhoneTailscaleState.Unavailable -> PhoneMessages.`phoneTailscaleUnavailable`()
        is PhoneTailscaleState.Failed -> PhoneMessages.`phoneTailscaleStartFailed`()
    }
}
