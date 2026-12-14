package com.getinfinitary.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.getinfinitary.kit.PhoneGoogle
import com.getinfinitary.kit.PhoneGoogleClientState
import com.getinfinitary.kit.PhoneGoogleWords
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneSignInPage
import kotlinx.coroutines.launch

/**
 * Google's row under Settings, Integrations, the iPhone's `PhoneGoogleSection` (docs/android.md, "Google in Settings").
 * The sign-in and Google's keys stay on the computer: this row shows its notice and page, and passes the browser's
 * return back. Google's page opens in a Custom Tab, the phone's own browser over the app: Google refuses its sign-in in
 * an app's own web view.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GoogleSection(session: PhoneSession, google: PhoneGoogle) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val state by google.state.collectAsState()
    val mac by session.mac.collectAsState()
    // Read for its changes: whether this phone may change anything follows the reach and the access.
    session.reach.collectAsState().value
    session.access.collectAsState().value

    LaunchedEffect(state.showing) {
        val url = state.showing ?: return@LaunchedEffect
        open(context, url)
        google.shown()
    }
    // Back from Google Cloud, the computer checks Google again (docs/android.md, "Google in Settings").
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (google.returning) scope.launch { google.returned() }
    }

    Column(Modifier.fillMaxWidth().testTag("google-section"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Text(PhoneGoogleWords.name, style = PhoneFonts.headline, color = palette.text, modifier = Modifier.semantics { heading() })
        when (val stage = state.stage) {
            is PhoneGoogle.Stage.Waiting -> Waiting(google, stage.page, stage.caught, mac.name, state.busy, state.refused)
            else -> Standing(session, google, state, mac.name) { open(context, it) }
        }
        state.problem?.let {
            Text(it, style = PhoneFonts.callout, color = palette.warning, modifier = Modifier.testTag("google-problem"))
        }
    }

    when (state.stage) {
        PhoneGoogle.Stage.Setup -> GoogleSetup(google, state.busy, state.setupProblem, state.client?.refused != null, mac.name)
        PhoneGoogle.Stage.Notice -> GoogleNotice(google)
        else -> {}
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Standing(session: PhoneSession, google: PhoneGoogle, state: PhoneGoogle.State, mac: String, browse: (String) -> Unit) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    var confirmingSignOut by remember { mutableStateOf(false) }
    val row = state.row
    if (row != null) {
        Text(
            row.account?.let { PhoneMessages.`phoneGoogleSignedInAs`(`account` = it, `computer` = mac) }
                ?: PhoneMessages.`phoneGoogleSignedIn`(`computer` = mac),
            style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("google-account"),
        )
        val clientState = google.clientState
        if (clientState != null) {
            Text(
                clientState.words, style = PhoneFonts.callout,
                color = when (clientState.tone) {
                    PhoneGoogleClientState.Tone.Danger -> palette.danger
                    PhoneGoogleClientState.Tone.Warning -> palette.warning
                    PhoneGoogleClientState.Tone.Quiet -> palette.secondary
                },
                modifier = Modifier.testTag("google-client-state"),
            )
            Text(
                google.waitingDetail() ?: clientState.detail, style = PhoneFonts.callout, color = palette.secondary,
                modifier = Modifier.testTag("google-client-detail"),
            )
        } else if (row.health == "needs_reauth") {
            Text(PhoneMessages.`phoneGoogleSignInAgainNeeded`(), style = PhoneFonts.callout, color = palette.warning)
        }
        if (state.cleared != null && clientState?.next?.link == null) {
            Text(
                state.cleared!!, style = PhoneFonts.callout, color = palette.secondary,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("google-client-cleared"),
            )
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            if (clientState != null) {
                val link = clientState.next.link
                PhoneButton(
                    if (state.checking) PhoneMessages.`integrationsGoogleChecking`() else clientState.nextWords,
                    primary = clientState.tone != PhoneGoogleClientState.Tone.Quiet,
                    enabled = !state.checking && (link != null || (!state.busy && session.canChange && google.homeTakesReturn)),
                    tag = "google-client-next",
                ) {
                    when (clientState.next) {
                        is PhoneGoogleClientState.Next.Open, is PhoneGoogleClientState.Next.TurnOn -> {
                            google.pressedGoogleCloud(); browse(link!!)
                        }
                        PhoneGoogleClientState.Next.SetUpAgain -> google.beginSetup()
                        PhoneGoogleClientState.Next.SignInAgain -> google.begin()
                    }
                }
            } else if (row.health == "needs_reauth") {
                SignIn(session, google, state.busy, PhoneMessages.`phoneGoogleSignInAgain`())
            }
            PhoneButton(
                PhoneMessages.`phoneGoogleSignOut`(), enabled = !state.busy && session.canChange, tag = "google-sign-out",
            ) { confirmingSignOut = true }
        }
    } else {
        Text(PhoneMessages.`phoneGoogleInvite`(`computer` = mac), style = PhoneFonts.callout, color = palette.secondary)
        if (google.homeTakesReturn) {
            if (google.needsSetup) {
                PhoneButton(
                    PhoneMessages.`integrationsGoogleSetUp`(), primary = true, enabled = !state.busy && session.canChange,
                    tag = "google-set-up",
                ) { google.begin() }
            } else {
                SignIn(session, google, state.busy, PhoneMessages.`phoneGoogleSignIn`())
            }
        } else {
            Text(
                PhoneGoogleWords.updateThere(mac), style = PhoneFonts.callout, color = palette.secondary,
                modifier = Modifier.testTag("google-update-there"),
            )
        }
    }

    if (confirmingSignOut) {
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            onDismissRequest = { confirmingSignOut = false },
            containerColor = palette.panel,
            title = { Text(PhoneMessages.`phoneGoogleSignOutAsk`(`computer` = mac), style = PhoneFonts.headline, color = palette.text) },
            text = { Text(PhoneMessages.`phoneGoogleSignOutWarning`(), style = PhoneFonts.callout, color = palette.secondary) },
            dismissButton = { PhoneButton(PhoneMessages.`phoneCommonCancel`()) { confirmingSignOut = false } },
            confirmButton = {
                PhoneButton(PhoneMessages.`phoneGoogleSignOut`(), danger = true, tag = "google-sign-out-confirm") {
                    confirmingSignOut = false
                    scope.launch { google.signOut() }
                }
            },
        )
    }
}

@Composable
private fun SignIn(session: PhoneSession, google: PhoneGoogle, busy: Boolean, words: String) {
    PhoneButton(
        words, primary = true, enabled = !busy && session.canChange && google.homeTakesReturn, tag = "google-sign-in",
    ) { google.begin() }
}

/**
 * The computer's sign-in waits. With the return caught here nothing more is asked; one this phone cannot catch, or one
 * that could not reach the computer, asks for the address the browser ended on.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Waiting(google: PhoneGoogle, page: PhoneSignInPage?, caught: Boolean, mac: String, busy: Boolean, refused: String?) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    var address by remember { mutableStateOf("") }
    val send = { scope.launch { google.paste(address) }; Unit }
    Text(PhoneGoogleWords.waiting, style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("google-waiting"))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        PhoneButton(PhoneGoogleWords.again, enabled = page != null, tag = "google-open-again") { google.openAgain() }
        PhoneButton(PhoneGoogleWords.stop, enabled = !busy, tag = "google-cancel") { scope.launch { google.cancel() } }
    }
    if (page != null && !caught) {
        Text(PhoneGoogleWords.pasteLead, style = PhoneFonts.callout, color = palette.secondary)
        PhoneField(
            address, { address = it }, PhoneGoogleWords.pastePlaceholder, singleLine = true, tag = "google-paste",
            keyboard = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, imeAction = ImeAction.Send),
            actions = KeyboardActions(onSend = { if (address.isNotBlank()) send() }),
            label = PhoneGoogleWords.pasteLabel,
        )
        refused?.let {
            Text(it, style = PhoneFonts.callout, color = palette.danger, modifier = Modifier.testTag("google-paste-refused"))
        }
        PhoneButton(
            PhoneGoogleWords.send(mac), primary = true, enabled = !busy && address.isNotBlank(), tag = "google-paste-send",
            onClick = send,
        )
    }
}

/**
 * The setup of the person's own Google client, in the computer's Settings words: Google's page opens in the browser,
 * where the person makes a Desktop app client, and the file Google gives for it is chosen or pasted here. The file goes
 * to the computer whole, which keeps its secret in Secrets; the field clears either way.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GoogleSetup(google: PhoneGoogle, busy: Boolean, setupProblem: String?, refused: Boolean, computer: String) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var file by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<String?>(null) }
    var unread by remember { mutableStateOf<String?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        unread = null
        uri ?: return@rememberLauncherForActivityResult
        val read = readClientFile(context, uri)
        if (read == null) unread = PhoneMessages.`integrationsGoogleClientFileNotJson`()
        else { file = read.second; chosen = read.first }
    }

    PhoneSheet(frosted = false, onClose = google::declineSetup, tall = true) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PhoneTheme.space5)
                .padding(bottom = PhoneTheme.space5).testTag("google-setup"),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
        ) {
            Text(PhoneMessages.`integrationsGoogleSetupTitle`(), style = PhoneFonts.title, color = palette.text, modifier = Modifier.semantics { heading() })
            if (refused) {
                Text(
                    PhoneMessages.`integrationsGoogleStoppedDetail`(), style = PhoneFonts.callout, color = palette.danger,
                    modifier = Modifier.testTag("google-setup-refused"),
                )
            }
            Text(PhoneMessages.`integrationsGoogleSetupLead`(), style = PhoneFonts.callout, color = palette.secondary)
            Step(1, PhoneMessages.`integrationsGoogleSetupStepPage`())
            Column(
                Modifier.padding(start = PhoneTheme.space4).testTag("google-setup-page-steps"),
                verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
            ) {
                for (line in listOf(
                    PhoneMessages.`integrationsGoogleSetupStepName`(), PhoneMessages.`integrationsGoogleSetupStepPolicy`(),
                    PhoneMessages.`integrationsGoogleSetupStepContinue`(),
                )) Text("• $line", style = PhoneFonts.callout, color = palette.text)
                Text(PhoneMessages.`integrationsGoogleSetupStepLeave`(), style = PhoneFonts.callout, color = palette.text)
            }
            PhoneButton(PhoneMessages.`integrationsGoogleSetupOpenPage`(), tag = "google-setup-page") {
                open(context, PhoneGoogleWords.setupPage)
            }
            Step(2, PhoneMessages.`phoneGoogleSetupStepFile`())
            PhoneField(
                file, { file = it; if (it.isEmpty()) chosen = null }, PhoneMessages.`integrationsGoogleSetupField`(),
                singleLine = true, tag = "google-setup-file", secret = true,
                label = PhoneMessages.`integrationsGoogleSetupField`(),
            )
            PhoneButton(PhoneMessages.`integrationsGoogleSetupChoose`(), enabled = !busy, tag = "google-setup-choose") {
                picker.launch(arrayOf("application/json", "text/plain", "application/octet-stream"))
            }
            chosen?.let {
                Text(
                    PhoneMessages.`integrationsGoogleSetupChosen`(`name` = it), style = PhoneFonts.callout, color = palette.secondary,
                    modifier = Modifier.testTag("google-setup-chosen"),
                )
            }
            (unread ?: setupProblem)?.let {
                Text(it, style = PhoneFonts.callout, color = palette.danger, modifier = Modifier.testTag("google-setup-problem"))
            }
            Text(PhoneMessages.`phoneGoogleSetupStays`(`computer` = computer), style = PhoneFonts.callout, color = palette.secondary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                PhoneButton(
                    if (busy) PhoneMessages.`integrationsGoogleSetupKeeping`() else PhoneMessages.`integrationsGoogleSetupKeep`(),
                    primary = true, enabled = file.isNotBlank() && !busy, tag = "google-setup-keep",
                ) {
                    val text = file
                    file = ""; chosen = null; unread = null
                    scope.launch { google.keepClient(text) }
                }
                PhoneButton(PhoneMessages.`integrationsSignInCancel`(), tag = "google-setup-cancel") { google.declineSetup() }
            }
        }
    }
}

@Composable
private fun Step(number: Int, words: String) {
    val palette = LocalPalette.current
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("$number. ") }
            append(words)
        },
        style = PhoneFonts.callout, color = palette.text,
    )
}

/** Google's notice, word for word as the computer's Settings shows it; nothing is asked of the computer until Accept. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GoogleNotice(google: PhoneGoogle) {
    val palette = LocalPalette.current
    PhoneSheet(frosted = false, onClose = google::declineNotice, tall = true) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PhoneTheme.space5)
                .padding(bottom = PhoneTheme.space5).testTag("google-notice"),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
        ) {
            Text(PhoneGoogleWords.noticeTitle, style = PhoneFonts.title, color = palette.text, modifier = Modifier.semantics { heading() })
            Text(PhoneGoogleWords.noticeLead, style = PhoneFonts.callout, color = palette.secondary)
            for (group in PhoneGoogleWords.noticeGroups) {
                Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                    Text(group.heading, style = PhoneFonts.headline, color = palette.text)
                    for (item in group.items) {
                        Text(
                            buildAnnotatedString {
                                item.name?.let { withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("$it. ") } }
                                append(item.text)
                            },
                            style = PhoneFonts.callout, color = palette.text,
                        )
                    }
                }
            }
            Text(PhoneGoogleWords.noticeClosing, style = PhoneFonts.callout, color = palette.secondary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                PhoneButton(PhoneGoogleWords.accept, primary = true, tag = "google-accept") { google.accept() }
                PhoneButton(PhoneGoogleWords.cancel, tag = "google-notice-cancel") { google.declineNotice() }
            }
        }
    }
}

/**
 * Opens a page in a Custom Tab over the app, so the app stays open to catch the return; a phone with no browser that
 * offers one opens it in whatever browser it has, and one with none opens nothing.
 */
private fun open(context: Context, url: String) {
    val uri = Uri.parse(url)
    // launchUrl sends a plain view intent, which any browser opens, Custom Tabs or not. A phone with no browser at all
    // keeps the waiting row, with Open again for once one is installed and Stop.
    try {
        CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri)
    } catch (_: ActivityNotFoundException) {
    }
}

/** Google's client file is a few hundred bytes; a larger file is not one, and is never read. Answers its name and text. */
private fun readClientFile(context: Context, uri: Uri): Pair<String, String>? = runCatching {
    val resolver = context.contentResolver
    var name = uri.lastPathSegment ?: ""
    var size = -1L
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
            cursor.getString(0)?.let { name = it }
            if (!cursor.isNull(1)) size = cursor.getLong(1)
        }
    }
    if (size > PhoneGoogleWords.clientFileBytes) return null
    val bytes = java.io.ByteArrayOutputStream()
    resolver.openInputStream(uri)?.use { input ->
        val buffer = ByteArray(4096)
        while (bytes.size() <= PhoneGoogleWords.clientFileBytes) {
            val read = input.read(buffer)
            if (read < 0) break
            bytes.write(buffer, 0, read)
        }
    } ?: return null
    if (bytes.size() > PhoneGoogleWords.clientFileBytes) return null
    name to bytes.toString(Charsets.UTF_8.name())
}.getOrNull()
