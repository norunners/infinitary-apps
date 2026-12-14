package com.getinfinitary.app

import android.content.ClipData
import android.content.ClipboardManager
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.AddressJoin
import com.getinfinitary.kit.PhoneMessages
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Join by its address (docs/android.md, "Joining by its address"): one field for the account and computer, such as
 * kun@studio, and an optional port, with the computers on this network under them; then, as the join needs them, the
 * computer's fingerprint asked once, and the password typed once or this phone's key to copy. The link the computer
 * answers is never shown: the phone joins with it, and the sheet closes.
 */
@Composable
fun AddressSheet(home: PhoneHome, onClose: () -> Unit) {
    val join by home.address.join.collectAsState()
    val computers by home.sshNearby.computers.collectAsState()
    val refused by home.sshNearby.refused.collectAsState()
    val sweep by home.sshNearby.sweep.collectAsState()
    val password by home.addressPassword.collectAsState()
    val context = LocalContext.current
    var asking by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    // Keystore makes the key the first time it is read, which can take a moment in StrongBox.
    val keyLine by produceState<String?>(null, join?.step) {
        if (join?.step is AddressJoin.Step.KeyRefused) value = withContext(Dispatchers.IO) { runCatching { home.sshKeys.key().line }.getOrNull() }
    }
    val close = { home.addressPassword.value = ""; home.address.cancel(); onClose() }
    // The typed password lasts only while the sheet asks for it.
    val askingPassword = join?.step is AddressJoin.Step.KeyRefused
    LaunchedEffect(askingPassword) { if (!askingPassword) home.addressPassword.value = "" }

    // The list looks only while the person types an address.
    val typing = join == null
    DisposableEffect(typing) {
        if (typing) home.sshNearby.start() else home.sshNearby.stop()
        onDispose { home.sshNearby.stop() }
    }

    PhoneSheet(frosted = false, onClose = close, tall = true) {
        Row(Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4), verticalAlignment = Alignment.CenterVertically) {
            Text(PhoneMessages.`phoneJoinAddressTitle`(), style = PhoneFonts.headline, color = LocalPalette.current.text, modifier = Modifier.weight(1f).semantics { heading() })
            PhoneButton(PhoneMessages.`phoneCommonCancel`(), tag = "ssh-cancel", onClick = close)
        }
        AddressSheetBody(
            join = join, computers = computers, refused = refused, sweep = sweep, keyLine = keyLine, copied = copied, problem = problem,
            onSubmit = { address, port -> problem = home.address.start(address, port) },
            onTrust = home.address::trust,
            onNotThisOne = close,
            password = password,
            onPasswordChange = { home.addressPassword.value = it },
            onPassword = { typed -> home.addressPassword.value = ""; home.address.sendPassword(typed) },
            onTryAgain = home.address::tryAgain,
            onAskSweep = { asking = true },
            onCopy = { line ->
                context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(PhoneMessages.`phoneAddressCopyKey`(), line))
                copied = true
            },
        )
    }

    if (asking) AlertDialog(
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        onDismissRequest = { asking = false },
        containerColor = LocalPalette.current.panel,
        title = { Text(PhoneMessages.`phoneAddressSweepAsk`(), style = PhoneFonts.headline, color = LocalPalette.current.text) },
        text = { Text(PhoneMessages.`phoneAddressSweepWarning`(), style = PhoneFonts.callout, color = LocalPalette.current.secondary) },
        dismissButton = { PhoneButton(PhoneMessages.`phoneCommonCancel`(), onClick = { asking = false }) },
        confirmButton = {
            PhoneButton(PhoneMessages.`phoneAddressSweepLook`(), primary = true, tag = "ssh-sweep-confirm") {
                asking = false
                home.sshNearby.sweepNetwork()
            }
        },
    )
}

/** The sheet's steps, each saying what it has to say, then its reason, then its buttons in one row, the default last. */
@Composable
internal fun AddressSheetBody(
    join: AddressJoin?,
    computers: List<SshComputer>,
    refused: Boolean,
    sweep: SshNearby.Sweep,
    keyLine: String?,
    copied: Boolean,
    /** Why the typed address is not one. */
    problem: String?,
    onSubmit: (String, String) -> Unit,
    onTrust: () -> Unit,
    onNotThisOne: () -> Unit,
    onPassword: (String) -> Unit,
    onTryAgain: () -> Unit,
    onAskSweep: () -> Unit,
    onCopy: (String) -> Unit,
    typed: String = "",
    account: String = "",
    /** The typed password, held by PhoneHome in memory and never in the saved-state Bundle. */
    password: String = "",
    onPasswordChange: (String) -> Unit = {},
) {
    Column(
        Modifier.widthIn(max = 560.dp).fillMaxWidth().testTag("ssh-sheet").verticalScroll(rememberScrollState())
            .padding(horizontal = PhoneTheme.space4).padding(top = PhoneTheme.space3, bottom = PhoneTheme.space5),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
    ) {
        if (join == null) Typing(computers, refused, sweep, typed, account, problem, onSubmit, onAskSweep)
        else Step(join, keyLine, copied, password, onPasswordChange, onTrust, onNotThisOne, onPassword, onTryAgain, onCopy)
    }
}

@Composable
private fun Typing(
    computers: List<SshComputer>,
    refused: Boolean,
    sweep: SshNearby.Sweep,
    typed: String,
    typedAccount: String,
    problem: String?,
    onSubmit: (String, String) -> Unit,
    onAskSweep: () -> Unit,
) {
    val palette = LocalPalette.current
    var address by rememberSaveable { mutableStateOf(typed) }
    var port by rememberSaveable { mutableStateOf("") }
    var account by rememberSaveable { mutableStateOf(typedAccount) }
    val submit = { if (address.isNotBlank()) onSubmit(address, port) }
    Text(PhoneMessages.`phoneAddressTypingHelp`(), style = PhoneFonts.callout, color = palette.secondary)
    PhoneField(
        address, { address = it }, "kun@studio", tag = "ssh-address", singleLine = true,
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, imeAction = ImeAction.Go), onDone = submit,
    )
    PhoneField(
        port, { next -> port = next.filter(Char::isDigit).take(5) }, PhoneMessages.`phoneAddressPortField`(), tag = "ssh-port", singleLine = true,
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Go), onDone = submit,
    )

    // The computers here with Remote Login on, under a field for the account so a tap fills the whole address, and a
    // sweep of the other addresses only after a yes.
    Text(PhoneMessages.`phoneAddressOnThisNetwork`().uppercase(), style = PhoneFonts.micro, color = palette.secondary, modifier = Modifier.semantics { heading() })
    if (computers.isEmpty()) {
        Text(
            if (refused) PhoneMessages.`phoneAddressLookingFailed`() else PhoneMessages.`phoneAddressLooking`(),
            style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("nearby-ssh-state"),
        )
    } else {
        PhoneField(
            account, { account = it }, PhoneMessages.`phoneAddressAccountField`(), tag = "ssh-account", singleLine = true,
            keyboard = KeyboardOptions(autoCorrectEnabled = false),
        )
        Text(PhoneMessages.`phoneAddressAccountHelp`(), style = PhoneFonts.caption, color = palette.secondary)
        Column(
            Modifier.fillMaxWidth().background(palette.panel, RoundedCornerShape(PhoneTheme.cardRadius))
                .border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.cardRadius)),
        ) {
            computers.forEachIndexed { index, computer ->
                if (index > 0) HorizontalDivider(color = palette.line, modifier = Modifier.padding(start = 52.dp))
                val enabled = account.isNotBlank()
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 56.dp)
                        .clickable(enabled = enabled, role = Role.Button) {
                            address = "${account.trim()}@${computer.host}"
                            port = if (computer.port == 22) "" else computer.port.toString()
                        }
                        .testTag("nearby-ssh-${computer.id}")
                        .padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val alpha = if (enabled) 1f else 0.45f
                    Icon(PhoneIcons.computer, contentDescription = null, tint = palette.accent.copy(alpha = alpha), modifier = Modifier.size(24.dp))
                    Spacer(Modifier.size(PhoneTheme.space3))
                    Column(Modifier.weight(1f)) {
                        Text(computer.name, style = PhoneFonts.body, color = palette.text.copy(alpha = alpha))
                        if (computer.swept) Text(PhoneMessages.`phoneAddressSweptLine`(), style = PhoneFonts.caption, color = palette.secondary.copy(alpha = alpha))
                        else Text(computer.host, style = PhoneFonts.mono, color = palette.secondary.copy(alpha = alpha))
                    }
                }
            }
        }
    }
    when (sweep) {
        SshNearby.Sweep.Idle -> Text(
            PhoneMessages.`phoneAddressSweepOffer`(), style = PhoneFonts.caption, color = palette.accent,
            modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onAskSweep).testTag("ssh-sweep")
                .padding(vertical = PhoneTheme.space3),
        )
        is SshNearby.Sweep.Sweeping -> Row(Modifier.heightIn(min = 48.dp).testTag("ssh-sweeping"), verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(16.dp), color = palette.accent, strokeWidth = 2.dp)
            Spacer(Modifier.size(PhoneTheme.space2))
            Text(PhoneMessages.`phoneAddressSweeping`(`count` = sweep.addresses), style = PhoneFonts.caption, color = palette.secondary)
        }
        SshNearby.Sweep.Done -> if (computers.none { it.swept }) {
            Text(PhoneMessages.`phoneAddressSweptNone`(), style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("ssh-swept"))
        }
        SshNearby.Sweep.NoNetwork ->
            Text(PhoneMessages.`phoneAddressNoNetwork`(), style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("ssh-swept"))
    }
    problem?.let { Text(it, style = PhoneFonts.callout, color = palette.warning, modifier = Modifier.testTag("ssh-problem")) }
    Choices {
        PhoneButton(PhoneMessages.`phoneCommonContinue`(), primary = true, enabled = address.isNotBlank(), tag = "ssh-continue", onClick = submit)
    }
}

@Composable
private fun Step(
    join: AddressJoin,
    keyLine: String?,
    copied: Boolean,
    password: String,
    onPasswordChange: (String) -> Unit,
    onTrust: () -> Unit,
    onNotThisOne: () -> Unit,
    onPassword: (String) -> Unit,
    onTryAgain: () -> Unit,
    onCopy: (String) -> Unit,
) {
    val palette = LocalPalette.current
    val host = join.address.host
    when (val step = join.step) {
        AddressJoin.Step.Working -> Row(Modifier.fillMaxWidth().heightIn(min = 96.dp).testTag("ssh-working"), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(18.dp), color = palette.accent, strokeWidth = 2.dp)
            Spacer(Modifier.size(PhoneTheme.space2))
            Text(PhoneMessages.`phoneAddressSigningIn`(`computer` = host), style = PhoneFonts.callout, color = palette.secondary)
        }
        is AddressJoin.Step.Trust -> {
            Text(PhoneMessages.`phoneAddressTrustAsk`(`computer` = host), style = PhoneFonts.headline, color = palette.text)
            Text(PhoneMessages.`phoneAddressTrustLine`(`computer` = host), style = PhoneFonts.callout, color = palette.secondary)
            SelectionContainer {
                Text(
                    step.key.fingerprint, style = PhoneFonts.mono, color = palette.text,
                    modifier = Modifier.fillMaxWidth().background(palette.panel, RoundedCornerShape(PhoneTheme.controlRadius))
                        .border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.controlRadius)).padding(PhoneTheme.space3).testTag("ssh-fingerprint"),
                )
            }
            Text(PhoneMessages.`phoneAddressTrustWarning`(), style = PhoneFonts.caption, color = palette.secondary)
            Problem(join)
            Choices {
                PhoneButton(PhoneMessages.`phoneAddressNotThisOne`(), tag = "ssh-not-this-one", onClick = onNotThisOne)
                PhoneButton(PhoneMessages.`phoneAddressTrustNamed`(`computer` = host), primary = true, tag = "ssh-trust", onClick = onTrust)
            }
        }
        is AddressJoin.Step.KeyRefused -> {
            val send = { if (password.isNotEmpty()) onPassword(password) }
            if (step.password) {
                Text(PhoneMessages.`phoneAddressKeyRefusedPassword`(`computer` = host), style = PhoneFonts.callout, color = palette.secondary)
                PhoneField(password, onPasswordChange, PhoneMessages.`phoneAddressPasswordField`(`computer` = host), tag = "ssh-password", singleLine = true, secret = true, onDone = send)
                Text(PhoneMessages.`phoneAddressCopyKeyInstead`(), style = PhoneFonts.caption, color = palette.secondary)
            } else {
                Text(PhoneMessages.`phoneAddressKeyRefused`(`computer` = host), style = PhoneFonts.callout, color = palette.secondary)
            }
            if (keyLine != null) Row(
                Modifier.fillMaxWidth().background(palette.panel, RoundedCornerShape(PhoneTheme.controlRadius))
                    .border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.controlRadius)).padding(start = PhoneTheme.space3),
                verticalAlignment = Alignment.Top,
            ) {
                SelectionContainer(Modifier.weight(1f).padding(vertical = PhoneTheme.space3)) {
                    Text(keyLine, style = PhoneFonts.micro, color = palette.text, modifier = Modifier.testTag("ssh-public-key"))
                }
                val label = if (copied) PhoneMessages.`phoneCommonCopied`() else PhoneMessages.`phoneAddressCopyKey`()
                Icon(
                    if (copied) PhoneIcons.check else PhoneIcons.copy, contentDescription = null, tint = palette.accent,
                    modifier = Modifier.size(48.dp).clickable(role = Role.Button) { onCopy(keyLine) }
                        .semantics { contentDescription = label }.testTag("ssh-copy-key").padding(PhoneTheme.space3),
                )
            }
            Problem(join)
            Choices {
                PhoneButton(PhoneMessages.`phoneCommonTryAgain`(), primary = !step.password, tag = "ssh-try-again", onClick = onTryAgain)
                if (step.password) PhoneButton(PhoneMessages.`phoneAddressSignInOnce`(), primary = true, enabled = password.isNotEmpty(), tag = "ssh-send-password", onClick = send)
            }
        }
        AddressJoin.Step.Stopped -> {
            Problem(join)
            Choices { PhoneButton(PhoneMessages.`phoneCommonTryAgain`(), primary = true, tag = "ssh-try-again", onClick = onTryAgain) }
        }
    }
}

@Composable
private fun Problem(join: AddressJoin) {
    join.problem?.let { Text(it, style = PhoneFonts.callout, color = LocalPalette.current.warning, modifier = Modifier.testTag("ssh-problem")) }
}

@Composable
private fun Choices(content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2, Alignment.End), verticalAlignment = Alignment.CenterVertically) { content() }
}
