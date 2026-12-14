package com.getinfinitary.app

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.Surface
import android.view.TextureView
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewConfiguration
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * What a card's body asked to open, as the iPhone opens each (`docs/ios.md`, "Cards"): a picture or a diagram full
 * screen, and a recording or a proof log in a sheet of its own. Each reads its file from the computer by its served name.
 */
@Composable
fun CardPresentation(presentation: JsonElement, session: PhoneSession, onClose: () -> Unit) {
    val context = LocalContext.current
    val assets = remember(presentation) { CardBody.assets(context, session) }
    when (presentation["type"].text) {
        "log" -> CardLogSheet(presentation, assets, onClose)
        "demo" -> CardRecordingSheet(presentation, assets, onClose)
        else -> CardPictureViewer(presentation, assets, onClose)
    }
}

/**
 * Escape or the Back key closes a viewer or sheet as its Done does. The viewer takes the keyboard's focus as it opens,
 * since a new window holds no focus of its own and a key reaches only what holds it or holds what does.
 *
 * Back is taken here rather than left to the window: once a view inside, such as a card's web view after a tap, holds
 * the focus, Compose spends an unhandled Back on moving the focus out to this viewer (`FocusDirection.Exit`), so the
 * first press would close nothing. A back gesture sends no key and closes through the window's own dismissal.
 */
@Composable
internal fun escapeOrBackCloses(onClose: () -> Unit): Modifier {
    val focus = remember { FocusRequester() }
    LaunchedEffect(focus) { focus.requestFocus() }
    return Modifier.onPreviewKeyEvent {
        val closes = it.key == Key.Escape || it.key == Key.Back
        if (closes && it.type == KeyEventType.KeyUp) { onClose(); true } else closes
    }.focusRequester(focus).focusable()
}

/**
 * Words a card's author or a log wrote take their direction from their own first letter, as the iPhone's text does,
 * rather than from the app's language: in Arabic an English caption keeps its full stop at its end, and a log reads left
 * to right with its line numbers first.
 */
internal fun TextStyle.ownDirection() = copy(textDirection = TextDirection.Content)

/** A viewer's head: its title in the middle and Done at the trailing edge. */
@Composable
internal fun ViewerHead(title: String, onDone: () -> Unit, done: String = PhoneMessages.`phoneCommonDone`()) {
    val palette = LocalPalette.current
    Box(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = PhoneTheme.space2)) {
        Text(
            title, style = PhoneFonts.headline, color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
            modifier = Modifier.align(Alignment.Center).padding(horizontal = 88.dp).testTag("viewer-title"),
        )
        Box(
            Modifier.align(Alignment.CenterEnd).sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                .clickable(role = Role.Button, onClick = onDone).testTag("viewer-done"),
            contentAlignment = Alignment.Center,
        ) {
            Text(done, style = PhoneFonts.headline, color = palette.accent, modifier = Modifier.padding(horizontal = PhoneTheme.space2))
        }
    }
}

/**
 * A card's picture or diagram full screen (INF-3107 on the iPhone): fitted, with pinch from fitted to eight times
 * fitted, a double-tap to its own size centred where tapped and back, a drag to pan a zoomed one, a refit when the phone
 * turns, and Done, Back, Escape or a swipe down while fitted to close. Several pictures page with Previous and Next.
 */
@Composable
fun CardPictureViewer(presentation: JsonElement, assets: PhoneCardAssets, onClose: () -> Unit, title: String? = null) {
    val palette = LocalPalette.current
    val dark = LocalDark.current
    val pictures = presentation["pictures"].list
    var index by remember { mutableIntStateOf((presentation["index"].numeric ?: 0.0).toInt().coerceIn(0, max(0, pictures.size - 1))) }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.let { WindowCompat.getInsetsController(it, it.decorView).isAppearanceLightStatusBars = !dark } }
        // A dialog is a window of its own, which takes the app's tags as resource ids only when told again.
        Column(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.background(palette.background).safeDrawingPadding()
            .then(escapeOrBackCloses(onClose)).testTag("card-picture-viewer")) {
            val picture = pictures.getOrNull(index)
            val source = picture["src"].text
            val drawing = source?.startsWith(PhoneCardAssets.DRAWING_PREFIX) == true
            ViewerHead(title ?: if (drawing) PhoneMessages.`phoneMediaTitleDiagram`() else PhoneMessages.`phoneMediaTitlePicture`(), onClose)
            if (source == null) return@Column
            val alt = picture["alt"].text.orEmpty()
            // A picture's own key, where its caller gives one, keeps its view, and so its zoom, when pages join before it.
            key(picture["key"].text ?: index.toString()) {
                PassiveCardMedia(
                    source, alt, assets, CardMediaZoom(picture["width"].numeric ?: 0.0, picture["height"].numeric ?: 0.0, drawing),
                    onClose, Modifier.weight(1f).fillMaxWidth().testTag("card-picture"),
                )
            }
            Text(alt, style = PhoneFonts.caption.ownDirection(), color = palette.text, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(PhoneTheme.space3).testTag("card-picture-caption"))
            if (pictures.size > 1) {
                Row(
                    Modifier.fillMaxWidth().padding(PhoneTheme.space3),
                    horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PhoneButton(PhoneMessages.`phoneMediaPreviousPicture`(), enabled = index > 0, tag = "picture-previous") { index -= 1 }
                    Text(PhoneMessages.`phoneMediaPicturePosition`(`count` = pictures.size, `position` = (index + 1).toString()),
                        style = PhoneFonts.callout, color = palette.text, modifier = Modifier.testTag("picture-position"))
                    // The card's own name for the picture's column or section, such as After (INF-7148).
                    picture["where"].text?.let { Text(it, style = PhoneFonts.caption.ownDirection(), color = palette.secondary) }
                    PhoneButton(PhoneMessages.`phoneMediaNextPicture`(), enabled = index < pictures.size - 1, tag = "picture-next") { index += 1 }
                }
            }
        }
    }
}

/**
 * How the viewer zooms a picture or diagram: its own size, from the card, and whether it is a drawing, which may fill the
 * screen larger than its own size since it stays sharp at any zoom.
 */
data class CardMediaZoom(val width: Double, val height: Double, val drawing: Boolean) {
    /**
     * What a double-tap goes to, counted from fitted: the picture's own size, one unit to a CSS pixel, where that is
     * larger than fitted, and otherwise twice fitted. `roomWidth` and `roomHeight` are the viewer's size in CSS pixels.
     */
    fun doubleTapScale(roomWidth: Double, roomHeight: Double): Double {
        if (width <= 0 || height <= 0 || roomWidth <= 0 || roomHeight <= 0) return 2.0
        val fitted = minOf(if (drawing) Double.POSITIVE_INFINITY else 1.0, roomWidth / width, roomHeight / height)
        val own = 1 / fitted
        return min(DEEPEST, if (own > 1.05) own else 2.0)
    }

    companion object {
        /** The deepest pinch, counted from the fitted view. */
        const val DEEPEST = 8.0
    }
}

/**
 * A picture, diagram or GIF in a web view of its own with no script, no message listener, no file access and no network:
 * its page loads only the card's pictures and recordings by their served names, read through `assets`.
 */
@Composable
private fun PassiveCardMedia(source: String, alt: String, assets: PhoneCardAssets, zoom: CardMediaZoom?, close: () -> Unit, modifier: Modifier) {
    val background = LocalPalette.current.background
    key(WebRenderer.generation) { AndroidView(
        modifier = modifier,
        // A web view laid out to wrap its content sizes its page to that content, so a page's 100% height reads 0 and a
        // picture fitted to it draws nothing; this one fills the room Compose gives it.
        factory = { PassiveMediaView(it, assets, zoom).apply { layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT) } },
        update = { it.close = close; it.show(source, alt, css(background)) },
        onRelease = { it.release() },
    ) }
}

private fun css(color: Color) = "rgb(${(color.red * 255).roundToInt()},${(color.green * 255).roundToInt()},${(color.blue * 255).roundToInt()})"

@SuppressLint("ViewConstructor", "ClickableViewAccessibility")
private class PassiveMediaView(context: Context, private val assets: PhoneCardAssets, private val zoom: CardMediaZoom?) : WebView(context) {
    var close: () -> Unit = {}
    private val loading = SupervisorJob()
    private val scope = CoroutineScope(loading + Dispatchers.Main)
    private var shown: Triple<String, String, String>? = null
    /** The web view's scale at fitted, physical pixels to a CSS pixel, and its scale now. */
    private val fitted = resources.displayMetrics.density
    private var scale = fitted
    /** How far to scroll once a double-tap's zoom lands, so the point tapped ends in the middle. */
    private var anchor: Pair<Int, Int>? = null
    private val zoomed get() = scale > fitted * 1.01f
    private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDoubleTap(e: MotionEvent): Boolean {
            val zoom = zoom ?: return false
            if (zoomed) { zoomBy(fitted / scale); return true }
            val by = zoom.doubleTapScale(width / fitted.toDouble(), height / fitted.toDouble())
            // The web view zooms about its middle: the point tapped moves `by` times as far from it.
            anchor = ((e.x - width / 2f) * by).toInt() to ((e.y - height / 2f) * by).toInt()
            zoomBy(by.toFloat())
            return true
        }

        override fun onFling(e1: MotionEvent?, e2: MotionEvent, velocityX: Float, velocityY: Float): Boolean {
            val start = e1 ?: return false
            val down = e2.y - start.y
            if (zoom == null || zoomed || down < 48 * fitted || abs(velocityY) < abs(velocityX) * 2) return false
            if (velocityY < ViewConfiguration.get(context).scaledMinimumFlingVelocity) return false
            close(); return true
        }
    })

    init {
        settings.javaScriptEnabled = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.domStorageEnabled = false
        settings.setGeolocationEnabled(false)
        settings.blockNetworkLoads = true
        settings.mediaPlaybackRequiresUserGesture = true
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = false
        settings.setSupportZoom(zoom != null)
        settings.builtInZoomControls = zoom != null
        settings.displayZoomControls = false
        setBackgroundColor(android.graphics.Color.TRANSPARENT)
        isLongClickable = false
        setOnLongClickListener { true }
        webViewClient = Client()
        if (zoom != null) setOnTouchListener { _, event -> gestures.onTouchEvent(event); false }
    }

    /** Loads the page for `source`, with a diagram's fonts put inside it; the same picture in the same colors stays. */
    fun show(source: String, alt: String, background: String) {
        if (shown == Triple(source, alt, background)) return
        shown = Triple(source, alt, background)
        scope.launch {
            val drawn = if (zoom?.drawing == true) assets.withFaces(source) else source
            loadDataWithBaseURL(null, page(drawn, alt, background), "text/html", "utf-8", null)
        }
    }

    fun release() {
        loading.cancel()
        stopLoading()
        destroy()
    }

    /** Turning the phone refits the picture: a new size starts fitted again. */
    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (oldw != 0 && zoomed) zoomBy(fitted / scale)
    }

    /** Fitted at first: a drawing fills the view, a picture never grows past its own pixels. Pinch runs from fitted to 8x. */
    private fun page(source: String, alt: String, background: String): String {
        fun escaped(text: String) = text.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;")
        val viewport = if (zoom == null) "width=device-width,initial-scale=1"
            else "width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=${CardMediaZoom.DEEPEST.toInt()}"
        return """
            <!doctype html><html><head><meta name="viewport" content="$viewport">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: app-frame:; media-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
            <style>html,body{margin:0;height:100%;background:$background}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100%;object-fit:contain}img.drawing{width:100%;height:100%}</style>
            </head><body><img alt="${escaped(alt)}" src="${escaped(source)}"${if (zoom?.drawing == true) " class=\"drawing\"" else ""}></body></html>
        """.trimIndent()
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (request.isForMainFrame && url.scheme == "data") return null
            if (url.scheme == "app-frame" && request.method == "GET") CardBody.served(url.toString(), assets, loading, setOf("images", "media"))?.let { return it }
            return CardBody.notFound()
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            view.post { WebRenderer.gone() }
            return true
        }

        override fun onScaleChanged(view: WebView, oldScale: Float, newScale: Float) {
            scale = newScale
            anchor?.let { (x, y) -> anchor = null; view.post { view.scrollBy(x, y) } }
        }
    }
}

/**
 * A card's demo recording in a sheet of its own: an MP4 plays in the system player from memory, a GIF shows in the
 * passive web view with Play and Stop over its poster. A recording that cannot be read offers Retry.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CardRecordingSheet(presentation: JsonElement, assets: PhoneCardAssets, onClose: () -> Unit) {
    val palette = LocalPalette.current
    var recording by remember { mutableStateOf<PhoneCardAssets.Asset?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        val source = presentation["src"].text ?: return@LaunchedEffect
        failure = null
        try {
            // The native player reads only these checked bytes, never a network or file address.
            val asset = assets.load(source)
            if (asset.contentType != "video/mp4" && asset.contentType != "image/gif") throw PhoneError.InvalidReply
            recording = asset
        } catch (error: CancellationException) {
            throw error
        } catch (_: Throwable) {
            failure = PhoneMessages.`phoneMediaRecordingLoadFailed`()
        }
    }
    ModalBottomSheet(onDismissRequest = onClose, sheetState = rememberBottomSheetState(SheetValue.Hidden, enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded)), containerColor = palette.background) {
        Column(
            Modifier.fillMaxWidth().semantics { testTagsAsResourceId = true }.padding(bottom = PhoneTheme.space4).then(escapeOrBackCloses(onClose))
                .testTag("card-recording-sheet"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
        ) {
            ViewerHead(PhoneMessages.`phoneMediaTitleRecording`(), onClose)
            val shown = recording
            val failed = failure
            when {
                shown != null && shown.contentType == "video/mp4" -> MemoryRecordingPlayer(shown.bytes, presentation["play"].flag)
                shown != null -> GifRecording(presentation, assets)
                failed != null -> {
                    Text(failed, style = PhoneFonts.callout, color = palette.warning, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = PhoneTheme.space4))
                    PhoneButton(PhoneMessages.`phoneCommonRetry`(), tag = "recording-retry") { attempt += 1 }
                }
                else -> Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(color = palette.accent, modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text(PhoneMessages.`phoneMediaLoadingRecording`(), style = PhoneFonts.callout, color = palette.secondary)
                }
            }
            Text(presentation["caption"].text.orEmpty(), style = PhoneFonts.caption.ownDirection(), color = palette.text, textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = PhoneTheme.space4))
        }
    }
}

/** A GIF recording: its poster until Play, then the GIF itself, in the passive web view. */
@Composable
private fun GifRecording(presentation: JsonElement, assets: PhoneCardAssets) {
    var playing by remember { mutableStateOf(presentation["play"].flag) }
    val poster = presentation["poster"]
    val width = poster["width"].numeric ?: 0.0
    val height = poster["height"].numeric ?: 0.0
    val source = if (playing) presentation["src"].text else poster["src"].text
    val frame = Modifier.fillMaxWidth().aspectRatio(if (width > 0 && height > 0) (width / height).toFloat() else 16f / 9f).testTag("card-recording")
    if (source != null) PassiveCardMedia(source, presentation["caption"].text.orEmpty(), assets, null, {}, frame) else Box(frame)
    PhoneButton(if (playing) PhoneMessages.`phoneMediaStopRecording`() else PhoneMessages.`phoneMediaPlayRecording`(), tag = "recording-gif-toggle") {
        playing = !playing
    }
}

/**
 * An MP4 recording in the system player, which reads only the bytes it is handed and writes nothing to disk; it starts
 * at once when the body's Play opened it, says when it finished and offers Play again, and pauses when the app leaves
 * the screen.
 */
@Composable
private fun MemoryRecordingPlayer(bytes: ByteArray, play: Boolean) {
    val palette = LocalPalette.current
    val player = remember(bytes) { MediaPlayer() }
    var state by remember { mutableStateOf(CardSound.State.Loading) }
    var aspect by remember { mutableFloatStateOf(16f / 9f) }
    var time by remember { mutableDoubleStateOf(0.0) }
    var length by remember { mutableDoubleStateOf(0.0) }
    var finished by remember { mutableStateOf(false) }
    // The player is released when the sheet leaves, which can come before its picture's surface goes.
    val live = remember(player) { booleanArrayOf(true) }
    DisposableEffect(player) {
        player.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
        player.setOnPreparedListener {
            length = it.duration / 1000.0
            if (play) { it.start(); state = CardSound.State.Playing } else state = CardSound.State.Paused
        }
        player.setOnVideoSizeChangedListener { _, width, height -> if (width > 0 && height > 0) aspect = width.toFloat() / height }
        player.setOnCompletionListener { time = length; state = CardSound.State.Ended; finished = true }
        player.setOnErrorListener { _, _, _ -> state = CardSound.State.Failed; true }
        try {
            player.setDataSource(MemoryMedia(bytes))
            player.prepareAsync()
        } catch (_: Exception) {
            state = CardSound.State.Failed
        }
        onDispose { live[0] = false; player.release() }
    }
    LaunchedEffect(state) {
        while (state == CardSound.State.Playing) { time = player.currentPosition / 1000.0; delay(250) }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        if (state == CardSound.State.Playing) { player.pause(); state = CardSound.State.Paused }
    }
    fun start() { player.start(); state = CardSound.State.Playing; finished = false }
    AndroidView(
        modifier = Modifier.fillMaxWidth().aspectRatio(aspect).testTag("card-recording"),
        factory = { context ->
            TextureView(context).apply {
                surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    private var surface: Surface? = null
                    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
                        surface = Surface(texture).also { if (live[0]) player.setSurface(it) }
                    }
                    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) {}
                    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                        if (live[0]) player.setSurface(null)
                        surface?.release(); surface = null
                        return true
                    }
                    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {}
                }
            }
        },
    )
    Box(Modifier.padding(horizontal = PhoneTheme.space3)) {
        MediaControls(
            state, time, length,
            onToggle = {
                when (state) {
                    CardSound.State.Playing -> { player.pause(); state = CardSound.State.Paused }
                    CardSound.State.Ended -> { player.seekTo(0); time = 0.0; start() }
                    CardSound.State.Paused -> start()
                    else -> {}
                }
            },
            onSeek = { seconds ->
                time = seconds.coerceIn(0.0, length)
                player.seekTo((time * 1000).toInt())
                if (state == CardSound.State.Ended) state = CardSound.State.Paused
            },
            failure = PhoneMessages.`phoneMediaRecordingFailed`(), tag = "recording",
        )
    }
    if (finished) {
        Text(PhoneMessages.`phoneMediaRecordingFinished`(), style = PhoneFonts.caption, color = palette.text, modifier = Modifier.testTag("recording-finished"))
        PhoneButton(PhoneMessages.`phoneMediaPlayAgain`(), tag = "recording-play-again") { player.seekTo(0); time = 0.0; start() }
    }
}
