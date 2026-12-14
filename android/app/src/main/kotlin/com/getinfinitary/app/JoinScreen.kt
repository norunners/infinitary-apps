package com.getinfinitary.app

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.UseCase
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.focusable
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.getinfinitary.kit.JoinLink
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneMessages
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.util.concurrent.Executors

/**
 * The first screen: the greeting, that the app needs Infinitary on a computer with a link to get it, the ways in, scanning
 * the computer's code, pasting its link or joining by its address, the sample to look around first, and Nearby. Every control is a Tab stop
 * that Enter or Space presses.
 */
@Composable
fun JoinScreen(home: PhoneHome) {
    val palette = LocalPalette.current
    val nearby by home.nearby.found.collectAsState()
    val refused by home.nearby.refused.collectAsState()
    val problem by home.problem.collectAsState()
    val joining by home.joining.collectAsState()
    val failedTailscaleJoin by home.failedTailscaleJoin.collectAsState()
    val tailscaleState by home.tailscale.state.collectAsState()
    val offer by home.offer.collectAsState()
    val kept by home.kept.collectAsState()
    // Over a kept computer the first screen adds another: no sample, and Cancel or back returns to the computer shown.
    val adding = kept.shown != null
    var scanning by rememberSaveable { mutableStateOf(false) }
    var pasting by rememberSaveable { mutableStateOf(false) }
    var addressing by rememberSaveable { mutableStateOf(false) }
    // Once the computer answers its link, the sheet closes and the phone joins with it.
    LaunchedEffect(joining) { if (joining) addressing = false }

    DisposableEffect(Unit) {
        home.nearby.start()
        onDispose { home.nearby.stop() }
    }

    if (scanning) {
        ScanScreen(onCode = { scanning = false; home.offer(it) }, onPaste = { scanning = false; pasting = true }, onClose = { scanning = false })
        return
    }

    androidx.activity.compose.BackHandler(enabled = adding && !joining, onBack = home::cancelAdding)
    // The screen itself holds focus as it opens, as the workspace does, so a hardware keyboard's first Tab moves to the
    // first control in reading order, the downloads link; with nothing focused, Compose's first Tab skipped past it.
    val start = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { start.requestFocus() } }
    // The Joining and problem lines sit last, under the ways in and Nearby, which fill a small screen or large type: the
    // column scrolls to its end when either shows, so a refused link says why where the person is looking.
    val scroll = rememberScrollState()
    LaunchedEffect(joining, problem) { if (joining || problem != null) scroll.animateScrollTo(scroll.maxValue) }
    Box(Modifier.fillMaxSize().background(palette.background).safeDrawingPadding().focusRequester(start).focusable(), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 560.dp).fillMaxWidth().verticalScroll(scroll).padding(horizontal = PhoneTheme.space4),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (adding) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
                    PhoneButton(PhoneMessages.`phoneCommonCancel`(), enabled = !joining, tag = "join-cancel", onClick = home::cancelAdding)
                }
                Spacer(Modifier.size(PhoneTheme.space3))
                Text(PhoneMessages.`phoneComputerAddTitle`(), style = PhoneFonts.display, color = palette.text, textAlign = TextAlign.Center)
                Spacer(Modifier.size(PhoneTheme.space2))
                Text(PhoneMessages.`phoneComputerAddLine`(), style = PhoneFonts.callout, color = palette.secondary, textAlign = TextAlign.Center)
            } else {
                Text(PhoneMessages.`phoneJoinWelcomeTitle`(), style = PhoneFonts.display, color = palette.text, textAlign = TextAlign.Center)
                Spacer(Modifier.size(PhoneTheme.space2))
                Text(PhoneMessages.`phoneJoinWelcomeLine`(), style = PhoneFonts.callout, color = palette.secondary, textAlign = TextAlign.Center)
                Spacer(Modifier.size(PhoneTheme.space3))
                // Without Infinitary on a computer there is nothing to join, so the screen says so, and where to get it, first.
                Text(PhoneMessages.`phoneJoinNeedsComputer`(), style = PhoneFonts.caption, color = palette.secondary, textAlign = TextAlign.Center)
                // A phone with no app for https links makes openUri throw, as a card link would; the press then does nothing.
                val links = LocalUriHandler.current
                Text(
                    PhoneMessages.`phoneJoinGetInfinitary`(), style = PhoneFonts.caption, color = palette.accent, textAlign = TextAlign.Center,
                    modifier = Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(PhoneTheme.controlRadius))
                        .clickable(role = Role.Button) { runCatching { links.openUri(PhoneContract.downloadsPage) } }
                        .padding(horizontal = PhoneTheme.space2, vertical = PhoneTheme.space3)
                        .wrapContentHeight(Alignment.CenterVertically).testTag("get-infinitary"),
                )
            }
            Spacer(Modifier.size(PhoneTheme.space3))
            Column(
                Modifier.fillMaxWidth().background(palette.panel, RoundedCornerShape(PhoneTheme.cardRadius))
                    .border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.cardRadius)),
            ) {
                WayIn(PhoneIcons.scan, PhoneMessages.`phoneJoinScanTitle`(), PhoneMessages.`phoneJoinScanLine`(), "join-scan") { scanning = true }
                HorizontalDivider(color = palette.line, modifier = Modifier.padding(start = 52.dp))
                WayIn(PhoneIcons.clipboard, PhoneMessages.`phoneJoinPasteTitle`(), PhoneMessages.`phoneJoinPasteLine`(), "join-paste") { pasting = true }
                HorizontalDivider(color = palette.line, modifier = Modifier.padding(start = 52.dp))
                // A computer away from this network, reached by the address its person signs in with.
                WayIn(PhoneIcons.at, PhoneMessages.`phoneJoinAddressTitle`(), PhoneMessages.`phoneJoinAddressLine`(), "join-by-address", enabled = !joining) { addressing = true }
            }
            // The sample: made-up work the app's own views draw, to look around before any computer is joined.
            if (!adding) Spacer(Modifier.size(PhoneTheme.space3))
            if (!adding) Column(
                Modifier.fillMaxWidth().background(palette.panel, RoundedCornerShape(PhoneTheme.cardRadius))
                    .border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.cardRadius)),
            ) {
                WayIn(PhoneIcons.card, PhoneMessages.`phoneSampleOpenTitle`(), PhoneMessages.`phoneSampleOpenLine`(), "open-sample", enabled = !joining, onPress = home::openSample)
            }
            Spacer(Modifier.size(PhoneTheme.space3))
            NearbyLine(nearby, refused) { scanning = true }
            if (joining) {
                Spacer(Modifier.size(PhoneTheme.space4))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(18.dp), color = palette.accent, strokeWidth = 2.dp)
                    Spacer(Modifier.size(PhoneTheme.space2))
                    Text(PhoneMessages.`phoneJoinJoining`(), style = PhoneFonts.callout, color = palette.secondary)
                }
            }
            problem?.let {
                Spacer(Modifier.size(PhoneTheme.space4))
                Text(it, style = PhoneFonts.callout, color = palette.warning, textAlign = TextAlign.Center, modifier = Modifier.testTag("join-problem"))
            }
            // A link no route answered while Tailscale in this app was off may answer through it: turning it on joins again.
            if (failedTailscaleJoin != null && !tailscaleState.isRunning && !joining) {
                Spacer(Modifier.size(PhoneTheme.space3))
                // On a short screen the offer lands below the fold under the problem it answers, so it scrolls into view.
                val offerInView = remember { BringIntoViewRequester() }
                LaunchedEffect(Unit) { offerInView.bringIntoView() }
                Box(Modifier.bringIntoViewRequester(offerInView)) {
                    PhoneButton(PhoneMessages.`phoneTailscaleTurnOnForJoin`(), primary = true, tag = "join-turn-on-tailscale", onClick = home::turnOnTailscaleForJoin)
                }
            }
        }
    }

    if (addressing) AddressSheet(home, onClose = { addressing = false })
    if (pasting) PasteSheet(onLink = { pasting = false; home.offer(it) }, onClose = { pasting = false })
    offer?.let { link -> JoinAlert(link, onJoin = home::join, onCancel = home::decline) }
}

@Composable
private fun WayIn(icon: ImageVector, title: String, line: String, tag: String, enabled: Boolean = true, onPress: () -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).clickable(enabled = enabled, onClick = onPress).testTag(tag).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = palette.accent, modifier = Modifier.size(24.dp))
        Spacer(Modifier.size(PhoneTheme.space3))
        Column(Modifier.weight(1f)) {
            Text(title, style = PhoneFonts.body, color = palette.text)
            Text(line, style = PhoneFonts.caption, color = palette.secondary)
        }
        Icon(PhoneIcons.chevronRight, contentDescription = null, tint = palette.muted, modifier = Modifier.size(20.dp))
    }
}

/** Nearby is one plain line under the list: the way to find a computer, or each computer announcing Infinitary. */
@Composable
private fun NearbyLine(found: List<NearbyComputer>, refused: Boolean, onScan: () -> Unit) {
    val palette = LocalPalette.current
    if (found.isEmpty()) {
        Text(
            if (refused) PhoneMessages.`phoneJoinNearbyRefused`() else PhoneMessages.`phoneJoinNearbyEmpty`(),
            style = PhoneFonts.caption, color = palette.secondary, textAlign = TextAlign.Center, modifier = Modifier.testTag("join-nearby"),
        )
        return
    }
    Column(Modifier.fillMaxWidth().testTag("join-nearby")) {
        for (computer in found) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClick = onScan).padding(horizontal = PhoneTheme.space4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(8.dp).background(palette.accent, CircleShape))
                Spacer(Modifier.size(PhoneTheme.space2))
                Text(computer.name, style = PhoneFonts.callout, color = palette.text, modifier = Modifier.weight(1f))
                Text(PhoneMessages.`phoneJoinNearbyScan`(), style = PhoneFonts.callout, color = palette.accent)
            }
        }
    }
}

/** The Join alert names the address the link reaches before anything is sent. */
@Composable
private fun JoinAlert(link: JoinLink, onJoin: () -> Unit, onCancel: () -> Unit) {
    val palette = LocalPalette.current
    AlertDialog(
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        onDismissRequest = onCancel,
        containerColor = palette.panel,
        title = { Text(PhoneMessages.`phoneJoinConfirmTitleNamed`(`computer` = link.computer), style = PhoneFonts.headline, color = palette.text) },
        text = { Text(PhoneMessages.`phoneJoinConfirmLine`(), style = PhoneFonts.callout, color = palette.secondary) },
        dismissButton = { PhoneButton(PhoneMessages.`phoneCommonCancel`(), onClick = onCancel) },
        confirmButton = { PhoneButton(PhoneMessages.`phoneJoinConfirmNamed`(`computer` = link.computer), primary = true, onClick = onJoin, tag = "join-confirm") },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PasteSheet(onLink: (String) -> Unit, onClose: () -> Unit) {
    val palette = LocalPalette.current
    var text by rememberSaveable { mutableStateOf("") }
    ModalBottomSheet(onDismissRequest = onClose, containerColor = palette.panel) {
        Column(Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4).padding(bottom = PhoneTheme.space5)) {
            Text(PhoneMessages.`phoneJoinPasteTitle`(), style = PhoneFonts.headline, color = palette.text)
            Spacer(Modifier.size(PhoneTheme.space2))
            Text(PhoneMessages.`phoneJoinPasteHelp`(), style = PhoneFonts.callout, color = palette.secondary)
            Spacer(Modifier.size(PhoneTheme.space3))
            PhoneField(text, { text = it }, PhoneMessages.`phoneJoinPasteField`(), tag = "join-paste-field", singleLine = true)
            Spacer(Modifier.size(PhoneTheme.space3))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                PhoneButton(PhoneMessages.`phoneCommonContinue`(), primary = true, enabled = text.isNotBlank(), tag = "join-paste-continue") { onLink(text) }
            }
        }
    }
}

/** Scan the code: the camera full screen with a square guide; a refused camera says how to allow it, beside Paste its link. */
@Composable
private fun ScanScreen(onCode: (String) -> Unit, onPaste: () -> Unit, onClose: () -> Unit) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    var allowed by remember { mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    var asked by rememberSaveable { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> allowed = granted; asked = true }
    DisposableEffect(Unit) {
        if (!allowed && !asked) ask.launch(Manifest.permission.CAMERA)
        onDispose {}
    }
    androidx.activity.compose.BackHandler(onBack = onClose)
    Box(Modifier.fillMaxSize().background(palette.background)) {
        if (allowed) CameraPreview(onCode)
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(PhoneTheme.space4), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(PhoneMessages.`phoneJoinScanTitle`(), style = PhoneFonts.headline, color = palette.text)
            Spacer(Modifier.weight(1f))
            if (allowed) {
                Box(Modifier.size(240.dp).border(BorderStroke(2.dp, palette.accent), RoundedCornerShape(PhoneTheme.cardRadius)))
                Spacer(Modifier.size(PhoneTheme.space4))
                Text(PhoneMessages.`phoneJoinScanLine`(), style = PhoneFonts.callout, color = palette.text, textAlign = TextAlign.Center)
            } else if (asked) {
                Text(PhoneMessages.`phoneJoinCameraNotAllowed`(), style = PhoneFonts.callout, color = palette.warning, textAlign = TextAlign.Center)
                Spacer(Modifier.size(PhoneTheme.space3))
                PhoneButton(PhoneMessages.`phoneJoinPasteTitle`(), primary = true, onClick = onPaste)
            }
            Spacer(Modifier.weight(1f))
            PhoneButton(PhoneMessages.`phoneCommonCancel`(), onClick = onClose)
        }
    }
}

@Composable
private fun CameraPreview(onCode: (String) -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val analyzer = remember { Executors.newSingleThreadExecutor() }
    var done by remember { mutableStateOf(false) }
    // The camera stays bound to the activity until it is unbound, so the scanner unbinds its own use cases when it
    // leaves; a provider that answers after that binds nothing.
    val bound = remember { arrayOfNulls<Pair<ProcessCameraProvider, Array<UseCase>>>(1) }
    var gone by remember { mutableStateOf(false) }
    DisposableEffect(Unit) {
        onDispose {
            gone = true
            bound[0]?.let { (provider, cases) -> provider.unbind(*cases) }
            bound[0] = null
            analyzer.shutdown()
        }
    }
    AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { viewContext ->
            val view = PreviewView(viewContext)
            val future = ProcessCameraProvider.getInstance(viewContext)
            future.addListener({
                val provider = future.get()
                val preview = Preview.Builder().build().also { it.surfaceProvider = view.surfaceProvider }
                val reader = MultiFormatReader().apply { setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE))) }
                val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                analysis.setAnalyzer(analyzer) { image ->
                    val text = decode(reader, image)
                    image.close()
                    if (text != null) ContextCompat.getMainExecutor(context).execute { if (!done) { done = true; onCode(text) } }
                }
                if (gone) return@addListener
                runCatching {
                    provider.unbindAll()
                    provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                    bound[0] = provider to arrayOf(preview, analysis)
                }
            }, ContextCompat.getMainExecutor(viewContext))
            view
        },
    )
}

/** Reads a QR code from the camera's brightness plane; null when the frame holds none. */
private fun decode(reader: MultiFormatReader, image: ImageProxy): String? {
    val plane = image.planes.firstOrNull() ?: return null
    val buffer = plane.buffer
    val bytes = ByteArray(buffer.remaining()).also { buffer.get(it) }
    val source = PlanarYUVLuminanceSource(bytes, plane.rowStride, image.height, 0, 0, image.width, image.height, false)
    return try { reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text } catch (_: Exception) { null } finally { reader.reset() }
}

/** The removed screen: the computer no longer lists this phone, and a new link joins it again. */
@Composable
fun RemovedScreen(home: PhoneHome) {
    val palette = LocalPalette.current
    Box(Modifier.fillMaxSize().background(palette.background).safeDrawingPadding(), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 560.dp).padding(PhoneTheme.space4), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(PhoneMessages.`phoneJoinRemovedTitle`(), style = PhoneFonts.title, color = palette.text, textAlign = TextAlign.Center)
            Spacer(Modifier.size(PhoneTheme.space2))
            Text(PhoneMessages.`phoneJoinRemovedLine`(), style = PhoneFonts.callout, color = palette.secondary, textAlign = TextAlign.Center)
            Spacer(Modifier.size(PhoneTheme.space4))
            PhoneButton(PhoneMessages.`phoneJoinAgain`(), primary = true, tag = "join-again", onClick = home::joinAgain)
        }
    }
}
