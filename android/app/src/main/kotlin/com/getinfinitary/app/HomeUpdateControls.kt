package com.getinfinitary.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import com.getinfinitary.kit.PhoneHomeUpdate
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The computer's own update, seen and started from the phone, the iPhone's `PhoneHomeUpdateControls` (docs/android.md,
 * "Updating the computer"). The line under the message box shows while the versions differ or an update moves or
 * failed; Settings, General always shows the row. Update asks first, naming the work that finishes before the restart.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HomeUpdateControls(session: PhoneSession, row: Boolean = false) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val update by session.homeUpdate.collectAsState()
    val line by session.homeUpdateLine.collectAsState()
    val polls by session.homeUpdatePolls.collectAsState()
    val restartingNow by session.homeRestarting.collectAsState()
    val notBack by session.homeNotBack.collectAsState()
    val reach by session.reach.collectAsState()
    val access by session.access.collectAsState()
    val mac by session.mac.collectAsState()
    var confirming by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val restarting = restartingNow || notBack
    val name = mac.name
    val reads = session.homeUpdates && reach == PhoneReach.InReach

    LaunchedEffect(reads) { if (reads) runCatching { session.readHomeUpdate() } }
    LaunchedEffect(polls) {
        while (polls) {
            delay(PhoneHomeUpdate.POLL_MS)
            runCatching { session.readHomeUpdate() }.exceptionOrNull()?.let { if (it is CancellationException) throw it }
        }
    }

    fun press(ask: suspend () -> Unit, then: () -> Unit = {}) {
        busy = true
        problem = null
        scope.launch {
            try { ask() } catch (error: CancellationException) { throw error } catch (error: Exception) { problem = error.message }
            busy = false
            then()
        }
    }

    // The confirmation names what the restart stops now, so Update reads the computer again first.
    val arm = { press({ session.readHomeUpdate() }) { if (problem == null && session.homeUpdate.value?.offersUpdate == true) confirming = true } }

    val buttons: @Composable () -> Unit = {
        val shown = update
        if (!restarting && shown != null && (shown.offersUpdate || shown.offersLater)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                if (shown.offersUpdate) {
                    PhoneButton(
                        if (shown.step == "failed") PhoneMessages.`viewHomeUpdateTryAgain`() else PhoneMessages.`viewHomeUpdateButton`(`name` = name),
                        enabled = !busy, tag = "home-update", onClick = arm,
                    )
                }
                if (shown.offersLater) {
                    PhoneButton(PhoneMessages.`viewHomeUpdateLater`(), enabled = !busy, tag = "home-update-later") {
                        press({ session.laterHomeUpdate() })
                    }
                }
            }
        }
        problem?.let { Text(it, style = PhoneFonts.caption, color = palette.warning, modifier = Modifier.testTag("home-update-problem")) }
    }

    if (row) {
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Text(PhoneMessages.`viewHomeUpdateRow`(`name` = name), style = PhoneFonts.headline, color = palette.text, modifier = Modifier.semantics { heading() })
            Text(
                (if (restarting) line else null) ?: update?.status(name) ?: "", style = PhoneFonts.callout, color = palette.secondary,
                modifier = Modifier.testTag("home-update-status"),
            )
            buttons()
        }
    } else if (line != null && (restarting || access != "full" || update?.underWay == true || update?.step == "failed")) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Text(
                line!!, style = PhoneFonts.caption, color = palette.secondary, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().testTag("home-update-line"),
            )
            buttons()
        }
    }

    if (confirming) {
        val shown = update
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            onDismissRequest = { confirming = false },
            containerColor = palette.panel,
            title = {
                Text(
                    PhoneMessages.`viewHomeUpdateConfirmTitle`(`name` = name, `version` = shown?.offered ?: shown?.version ?: ""),
                    style = PhoneFonts.headline, color = palette.text,
                )
            },
            text = {
                Text((shown?.confirmLines(name) ?: emptyList()).joinToString("\n"), style = PhoneFonts.callout, color = palette.secondary)
            },
            dismissButton = { PhoneButton(PhoneMessages.`viewHomeUpdateNotNow`(), tag = "home-update-not-now") { confirming = false } },
            confirmButton = {
                PhoneButton(PhoneMessages.`viewHomeUpdateButton`(`name` = name), primary = true, tag = "home-update-confirm") {
                    confirming = false
                    press({ session.installHomeUpdate() })
                }
            },
        )
    }
}
