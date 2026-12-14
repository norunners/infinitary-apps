package com.getinfinitary.app

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneCardPlace
import com.getinfinitary.kit.PhoneCardReads
import com.getinfinitary.kit.PhoneCardWatchdog
import com.getinfinitary.kit.PhoneDraftSync
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.bool
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.security.MessageDigest
import java.util.Base64
import kotlin.math.abs

/**
 * One card's body: the generated card runtime (`CardHost.generated.js`) in a sandboxed Android System WebView, the
 * iPhone's `CardWebView` on Android. The trusted page is the app's own; the card's HTML runs only inside its opaque
 * frame, which can reach neither this host nor the network. The page reaches native code through one message listener
 * that answers only the app's own origin and only its main frame. The card's pictures, fonts, recordings and data files
 * come from `assets`, the card's closed namespace read through the pinned connection, never from an arbitrary URL or path.
 *
 * A script WebView starts in every frame (`FOCUS`), the iPhone's `CardFocus`, tells the trusted page where the frame's
 * focused text box lies, and the page passes it on as `focus`. Unlike the iPhone's, it runs beside the body's own scripts,
 * which could feed it a false place; a false place only moves the card's own scroller.
 *
 * With `covering`, the view is the cover of one of the body's parts, such as the architecture map (the iPhone's Card
 * diagram cover, INF-3881): the same body again, with no choices or draft, its part opened at `covering` and its frame
 * filling the view.
 *
 * The body's own script reads live what its open card declared (`PhoneCardReads`), asking `session` on a read's channel
 * and hearing its pushes and reloads while the card grants any; a cover reads nothing live.
 *
 * Out of sight with its card still on Home's row, as while another tab shows, the body parks: it keeps its page, its
 * drawing and its live reads, tells nobody, and tells the card page it returns to what it drew meanwhile (`CardBodyKeeper`).
 */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class CardBody(
    context: Context,
    private val card: PhoneCard,
    private val dark: Boolean,
    /** A built-in theme's id, an own theme's tokens, or null for the plain look (`colorTheme` on the card page). */
    private val colorTheme: JsonElement,
    private var fill: JsonElement,
    private var events: Events,
    private var scope: CoroutineScope,
    private val assets: PhoneCardAssets,
    private val session: PhoneSession,
    private val covering: PhoneCardPlace? = null,
) : PressWebView(context) {
    /** What the body tells the card around it. */
    interface Events {
        fun drawn(height: Int)
        fun answers(reading: JsonElement)
        fun draft(text: String)
        fun link(uri: Uri)
        fun notice(words: String)
        /** A picture, diagram, recording or proof log the captain pressed, as the page described it. */
        fun present(presentation: JsonElement)
        /** A sound clip the captain pressed Listen on, a minted clip's name this card's body names. */
        fun sound(clip: JsonElement)
        /** In a card, a part pressed to open live in its cover, where it stands; in a cover, where its part stands now. */
        fun expand(place: PhoneCardPlace)
        /**
         * The text box that holds the page's focus while the view holds the window's, in the view's dp from its top left,
         * or null when none does.
         */
        fun focus(box: RectF?) {}
        /** A choice the body's own button made; answers the computer's result, or throws its refusal. */
        suspend fun action(id: String, value: JsonElement): JsonElement
        /**
         * The box of the question a step marked, or the body's own Enter or Shift+Enter moved to, from the page's top in
         * its CSS pixels, which are the card's dp: the card's scroller brings it into view.
         */
        fun questioned(top: Double, height: Double) {}
        /** The body stopped answering while shown; the card removes it and offers Retry. */
        fun stopped() {}
    }

    private val main = Handler(Looper.getMainLooper())
    private val pages = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context)).build()
    private var closed = false
    /** The asset and data reads in flight, which closing the body stops. */
    private val loading = SupervisorJob()
    private val reads = CoroutineScope(loading + Dispatchers.Main)
    private var mounted = false
    private var ready = false
    /** The reads and views the body's script may subscribe to now, and the session's pushes it hears while it grants any. */
    private var granted = PhoneCardReads.granted(card, cover = covering != null)
    private var hearing: Any? = null
    /** What the body last told its card page, told again to the page it returns to after it parked. */
    private var drawnHeight: Int? = null
    private var lastReading: JsonElement? = null
    /** The focused text box the page last told of, whether or not the view holds the window's focus. */
    private var pageBox: RectF? = null
    private var loaded = false
    private val watch = PhoneCardWatchdog()

    /**
     * The card is the one at the front of Home's row, set by the card around the body. Only a body at the front, loaded and
     * in a window on the screen is counted, so a card paged away from or an app in the background is never stopped.
     */
    var front = false
    /** A cover's last place, handed back before the page could mount (a body drawn again after a turn), for the mount to pass on. */
    private var handedBack: PhoneCardPlace? = null

    /** The last height the page said it drew at, so the log names each new height once. */
    private var drawnAt = -1

    /**
     * One moment of the body's birth in the log: the page loaded, the body mounted, its frame ready, its height drawn. A
     * body that stays blank is read from which of them came, as a person cannot see why a card shows only its title.
     */
    private fun moment(what: String) { Log.i(TAG, "${card.id}${if (covering != null) " (cover)" else ""}: $what") }

    init {
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.domStorageEnabled = false
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.setGeolocationEnabled(false)
        settings.mediaPlaybackRequiresUserGesture = true
        // The page sizes its text from textScale alone; WebView would otherwise multiply it by the font scale again.
        settings.textZoom = 100
        setBackgroundColor(android.graphics.Color.TRANSPARENT)
        // The card's own scroller is the only one: the view is always as tall as its body, or a cover's frame fills it.
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        webViewClient = Client()
        check(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) { "This System WebView cannot host a card" }
        WebViewCompat.addWebMessageListener(this, BRIDGE, setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            // The opaque frame never reaches native code, even if a WebView gave it the listener.
            if (isMainFrame) receive(message, reply)
        }
        // The body's own sideways controls and its focused text box are measured inside its frame, which no listener
        // answers, and reach native code through the trusted page. A WebView without document-start scripts claims none,
        // so the row takes every sideways drag as before, and tells no box, so its card is left where the person scrolled it.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(this, CLAIMS, setOf("*"))
            WebViewCompat.addDocumentStartJavaScript(this, FOCUS, setOf("*"))
        }
        // Chromium's Android accessibility (System WebView 133 among others) remembers which nodes it shows as leaves by
        // their memory address, and forgets only when a node's children change in a WebView whose accessibility has
        // started. Started lazily, on the first question about a body that has already loaded, the body's nodes can take
        // the addresses of a closed body's nodes and their "a leaf, no children" answers: the words are drawn, but TalkBack
        // and the journeys read only the title. Started before the page loads, the load's own changes clear those answers.
        if (context.getSystemService(AccessibilityManager::class.java)?.isEnabled == true) getAccessibilityNodeProvider()
        loadDataWithBaseURL("$ORIGIN/card/", PAGE, "text/html", "utf-8", null)
        main.postDelayed(::look, LOOK_MS)
    }

    /**
     * INF-804's watchdog, as the iPhone's (docs/android.md, "Home"). WebView runs the body's frame on its page's renderer
     * thread, so a body whose script loops stops its page answering too, and the ping's callback never comes.
     */
    private fun look() {
        if (closed) return
        val shown = front && loaded && isShown && windowVisibility == VISIBLE
        when (val look = watch.look(shown)) {
            // A body pressed last holds focus, and Android hands a removed view's focus to the window's first field,
            // which raised the keyboard over the stopped card; cleared in touch mode, focus goes nowhere.
            PhoneCardWatchdog.Look.Stalled -> { clearFocus(); events.stopped(); return }
            is PhoneCardWatchdog.Look.Ping -> evaluateJavascript("window.phoneCard?.ping(${look.seq})") { if (!closed) watch.pageAnswered(look.seq) }
            PhoneCardWatchdog.Look.Wait -> {}
        }
        main.postDelayed(::look, LOOK_MS)
    }

    override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
        super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
        if (!closed) events.focus(pageBox?.takeIf { gainFocus })
    }

    /** The body's own sideways controls, as its frame last reported them, and the touch on them (`CardBodyTouches`). */
    private val touches = CardBodyTouches(ViewConfiguration.get(context).scaledTouchSlop)

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean =
        touches.route(event, keep = { parent?.requestDisallowInterceptTouchEvent(true) }) { super.onTouchEvent(it) }

    fun close() {
        closed = true
        hearing?.let(session::stopHearingReads)
        hearing = null
        loading.cancel()
        main.removeCallbacksAndMessages(null)
        stopLoading()
        destroy()
    }

    /** Parks the body out of sight: it keeps running and drawing, and its card page hears nothing until `rebind`. */
    fun park() {
        events = Parked
    }

    /** Puts a parked body on the card page that now shows it, with what it drew and read while it was parked. */
    fun rebind(events: Events, scope: CoroutineScope) {
        (parent as? android.view.ViewGroup)?.removeView(this)
        this.events = events
        this.scope = scope
        drawnHeight?.let(events::drawn)
        lastReading?.let(events::answers)
    }

    /** Lets the card's draft go of this body; set by whoever attached it. */
    var detach: (() -> Unit)? = null

    /**
     * Puts another screen's answers in the body: true once the body is ready and took them. Before then the body starts
     * with them, merged by name into the fill it mounts with, and false asks the draft to keep them for the next body too.
     */
    fun fill(answers: JsonElement): Boolean {
        if (closed || card.isPast) return false
        if (!ready) fill = JsonArray(PhoneDraftSync.withDraftAnswers(fill.list, answers.list))
        if (!mounted) return false
        // Before it is ready the page takes the whole fill, the mount's answers with every one that arrived since.
        evaluateJavascript("window.phoneCard?.fill(${PhoneJson.write(if (ready) answers else fill)})", null)
        return ready
    }

    private fun mount() {
        val effects = card.actions.filter { it["effect"] != null && it["effect"] !is JsonNull }.mapNotNull { it["id"].text }.toSet()
        val actions = card.actions.mapNotNull { it["id"].text }.filter { it !in effects }
        val fields = mutableMapOf<String, JsonElement>(
            "body" to JsonPrimitive(card.body),
            "theme" to JsonPrimitive(if (dark) "dark" else "light"),
            "colorTheme" to colorTheme,
            "textScale" to JsonPrimitive(PhoneTextSize.scale(resources.configuration.fontScale)),
            "language" to JsonPrimitive(resources.configuration.locales[0].toLanguageTag()),
            // A cover answers nothing, but its part's own buttons, Fit among them, stay pressable: read-only locks them all.
            "readOnly" to JsonPrimitive(covering == null && card.isPast),
            "fill" to fill,
            "actions" to JsonArray((if (card.isPast || covering != null) emptyList() else actions).map(::JsonPrimitive)),
            "width" to (card.value["width"]?.takeUnless { it is JsonNull } ?: JsonPrimitive("wide")),
            "keys" to JsonArray(emptyList()),
        )
        if (covering == null) {
            val facts = mutableMapOf<String, JsonElement>("actions" to JsonArray(card.actions))
            for (key in listOf("reviewTaskId", "risk")) card.value[key]?.takeUnless { it is JsonNull }?.let { facts[key] = it }
            fields["card"] = JsonObject(facts)
            fields["marks"] = card.value["changes"]["marks"]?.takeUnless { it is JsonNull } ?: JsonArray(emptyList())
        } else fields["expanded"] = covering.json
        fields += granted
        hearReads()
        evaluateJavascript("window.phoneCard.mount(${PhoneJson.write(JsonObject(fields))})", null)
        mounted = true
        moment("mounted")
        handedBack?.let { handBack(it) }
        handedBack = null
    }

    /**
     * The card changed under the body, as when its author ended it: a read it no longer grants ends at once in the page,
     * whose body keeps what it drew.
     */
    fun declare(next: PhoneCard) {
        val reads = PhoneCardReads.granted(next, cover = covering != null)
        if (closed || reads == granted) return
        granted = reads
        hearReads()
        if (mounted) evaluateJavascript("window.phoneCard?.reads(${PhoneJson.write(reads)})", null)
    }

    /** While the body may read live, the session hands the page each push and reload its reads read again on. */
    private fun hearReads() {
        val current = hearing
        if (granted.isNotEmpty() && current == null) {
            hearing = session.hearReads(
                push = { push ->
                    if (mounted && !closed) {
                        evaluateJavascript("window.phoneCard?.push(${PhoneJson.write(JsonPrimitive(push.channel))}, ${PhoneJson.write(push.payload)})", null)
                    }
                },
                resync = { if (mounted && !closed) evaluateJavascript("window.phoneCard?.resync()", null) },
            )
        } else if (granted.isEmpty() && current != null) {
            session.stopHearingReads(current)
            hearing = null
        }
    }

    /**
     * A step through the body's questions from the card's stepper or Ctrl+J (`window.phoneCard.question`); where it went
     * comes back as a `questioned` message, as the body's own Enter does. A key's step gives this view focus first, so
     * the page can give it to the question and the body's own keys answer it.
     */
    fun question(step: Int, unpicked: Boolean, keyboard: Boolean) {
        if (closed || covering != null || !ready) return
        if (keyboard) {
            // Out of touch mode, as after any key, every focus request also focuses the page's first control
            // (`setNeedInitialFocus`), even on a view that has focus: the step would then start from the first question.
            settings.setNeedInitialFocus(false)
            requestFocus()
            settings.setNeedInitialFocus(true)
        }
        val ask = PhoneJson.obj(
            "step" to JsonPrimitive(if (step < 0) -1 else 1), "unpicked" to JsonPrimitive(unpicked), "keyboard" to JsonPrimitive(keyboard),
        )
        evaluateJavascript(
            "Promise.resolve(window.phoneCard?.question(${PhoneJson.write(ask)})).then(function (where) { if (where && typeof where === 'object') " +
                "window.webkit.messageHandlers.cardHost.postMessage({ type: 'questioned', where: where }).catch(function () {}); })",
            null,
        )
    }

    /**
     * Where the part stood when its cover closed, so the card's own part goes there too. The page keeps a place handed
     * back before its body drew until it has; one handed back before the page mounted waits here for the mount.
     */
    fun handBack(place: PhoneCardPlace) {
        if (closed || covering != null) return
        if (!mounted) { handedBack = place; return }
        evaluateJavascript("window.phoneCard.expanded(${place.index}, ${PhoneJson.write(JsonPrimitive(place.state))})", null)
    }

    private fun receive(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        if (closed) return
        val asked = runCatching { PhoneJson.parse(message.data ?: return) }.getOrNull() ?: return
        val id = asked["id"].numeric ?: return
        val payload = asked["message"]
        fun answer(value: JsonElement?, error: String? = null) {
            if (closed) return
            val fields = mutableMapOf<String, JsonElement>("id" to JsonPrimitive(id), "ok" to JsonPrimitive(error == null))
            if (error == null) fields["value"] = value ?: JsonPrimitive(true) else fields["error"] = JsonPrimitive(error)
            reply.postMessage(PhoneJson.write(JsonObject(fields)))
        }
        when (payload["type"].text) {
            "hash" -> {
                val scripts = payload["scripts"].list.mapNotNull { it.text }
                if (scripts.sumOf { it.toByteArray(Charsets.UTF_8).size } > 262_144) return answer(null, PhoneMessages.`phoneCardWebTooLarge`())
                val digest = { text: String -> "sha256-" + Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))) }
                answer(JsonArray(scripts.map { JsonPrimitive(digest(it)) }))
            }
            "answers" -> {
                payload["reading"]?.let { reading -> lastReading = reading; events.answers(reading) }
                answer(null)
            }
            "drawn" -> {
                val height = (payload["height"].numeric ?: 48.0).coerceIn(48.0, 100_000.0).toInt()
                if (height != drawnAt) { drawnAt = height; moment("drawn at $drawnAt") }
                drawnHeight = height
                events.drawn(height)
                answer(null)
            }
            "link" -> {
                // The page checked the address against the Mac's own rule; this checks the scheme once more before it leaves.
                val uri = payload["href"].text?.let(Uri::parse)
                if (uri == null || uri.scheme?.lowercase() !in setOf("https", "http")) return answer(null, PhoneMessages.`phoneCardWebLinkRefused`())
                events.link(uri); answer(null)
            }
            "draft" -> {
                val text = payload["text"].text
                if (text.isNullOrEmpty()) return answer(null, PhoneMessages.`phoneCardWebCannotDo`())
                events.draft(text); answer(null)
            }
            "action" -> {
                val action = payload["id"].text
                val known = card.actions.any { it["id"].text == action && (it["effect"] == null || it["effect"] is JsonNull) }
                if (card.isPast || covering != null || action == null || !known) return answer(null, PhoneMessages.`phoneCardWebFooterOnly`())
                scope.launch {
                    try { answer(events.action(action, payload["value"] ?: JsonNull)) } catch (error: Exception) {
                        if (error is kotlinx.coroutines.CancellationException) throw error
                        answer(null, error.message ?: PhoneMessages.`phoneCardWebCannotDo`())
                    }
                }
            }
            "mac-only" -> { events.notice(PhoneMessages.`phoneCardsDoThisOn`(`computer` = PhoneMessages.`phoneJoinYourComputer`())); answer(null) }
            "ready" -> { ready = true; watch.bodyReady(); moment("ready"); answer(null) }
            "claims" -> {
                // Rectangles and a slider mark alone, which the body's own scripts could post too; that gives a body
                // nothing a canvas over its whole page does not, and a false slider only keeps its own touches from it.
                touches.claims = payload["boxes"].list.take(MAX_CLAIMS).mapNotNull { box ->
                    val values = box.list.mapNotNull { it.numeric }.takeIf { it.size == 5 } ?: return@mapNotNull null
                    val (x, y, width, height) = values
                    CardBodyClaim(RectF(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat()), slider = values[4] == 1.0)
                }
                answer(null)
            }
            "image", "demo", "log" -> { payload?.let(events::present); answer(null) }
            "sound" -> {
                // The page checked the clip is one this card's body names; this checks it is a minted clip's name once more.
                val src = payload["src"].text
                if (card.isPast || covering != null || src == null || !SOUND.matches(src)) return answer(null, PhoneMessages.`phoneCardWebCannotDo`())
                payload?.let(events::sound); answer(null)
            }
            "expand" -> {
                // The part's place is its own small JSON: a card opens its cover there, a cover keeps it for its close.
                val place = PhoneCardPlace.of(payload) ?: return answer(null, PhoneMessages.`phoneCardWebCannotDo`())
                events.expand(place); answer(null)
            }
            "data" -> {
                // The page checked the body names the file; `assets` checks it is a minted data file's name once more.
                val name = payload["name"].text ?: return answer(null, PhoneMessages.`phoneCardWebNoDataFile`())
                reads.launch {
                    try { answer(JsonPrimitive(assets.data(name))) } catch (error: Exception) {
                        if (error is CancellationException) throw error
                        answer(null, error.message ?: PhoneMessages.`phoneCardWebDataUnreadable`())
                    }
                }
            }
            "ask" -> {
                // One of the live reads the open card declared, asked as a panel's page asks it, on a read's channel alone:
                // never a change, a panel's store, files or background work. The page holds the grant per read and view.
                val channel = PhoneCardReads.allows(payload["channel"].text, granted) ?: return answer(null, PhoneMessages.`phoneCardWebCannotDo`())
                reads.launch {
                    try { answer(session.panelAsk(channel, payload["args"].list)) } catch (error: Exception) {
                        if (error is CancellationException) throw error
                        answer(null, error.message ?: PhoneMessages.`phoneCardWebCannotDo`())
                    }
                }
            }
            "questioned" -> {
                val where = payload["where"]
                val top = where["top"].numeric
                val height = where["height"].numeric
                if (covering == null && top != null && height != null) events.questioned(top, height)
                answer(null)
            }
            "focus" -> {
                val box = payload["box"].list.map { it.numeric }
                pageBox = if (box.size == 4 && box.all { it != null && it.isFinite() && abs(it) <= 1e6 } && box[2]!! > 0 && box[3]!! > 0) {
                    RectF(box[0]!!.toFloat(), box[1]!!.toFloat(), (box[0]!! + box[2]!!).toFloat(), (box[1]!! + box[3]!!).toFloat())
                } else null
                events.focus(pageBox?.takeIf { isFocused })
                answer(null)
            }
            "pong" -> { payload["seq"].numeric?.let { watch.bodyAnswered(it.toInt()) }; answer(null) }
            "mounted" -> { watch.pageMounted(); answer(null) }
            "annotation-idle", "point-exit" -> answer(null)
            else -> answer(null, PhoneMessages.`phoneCardWebCannotDo`())
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            // The trusted page itself reaches here as the data URL loadDataWithBaseURL makes of it; answering it with
            // the 404 below would leave every body on WebView's error page. Navigations away are refused below.
            if (request.isForMainFrame && url.scheme == "data") return null
            // The design system's fonts from the app's own copy, and the card's pictures, typefaces and recordings from
            // the computer, by their minted names alone (the frame's CSP allows images and fonts from this scheme).
            if (url.scheme == "app-frame" && request.method == "GET") served(url.toString(), assets, loading)?.let { return it }
            if (url.scheme == "https" && url.host == Uri.parse(ORIGIN).host) pages.shouldInterceptRequest(url)?.let { return it }
            // Nothing else loads: no network, no path and no address outside the card's namespace.
            return notFound()
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

        override fun onPageFinished(view: WebView, url: String) {
            if (closed) return
            loaded = true
            moment("page finished")
            mount()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            main.post { WebRenderer.gone() }
            return true
        }
    }

    /** A parked body's card page: nobody, so what the body says while out of sight reaches only its own record. */
    private object Parked : Events {
        override fun drawn(height: Int) {}
        override fun answers(reading: JsonElement) {}
        override fun draft(text: String) {}
        override fun link(uri: Uri) {}
        override fun notice(words: String) {}
        override fun present(presentation: JsonElement) {}
        override fun sound(clip: JsonElement) {}
        override fun expand(place: PhoneCardPlace) {}
        override suspend fun action(id: String, value: JsonElement): JsonElement = throw IllegalStateException(PhoneMessages.`phoneCardWebCannotDo`())
    }

    companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        /** The iPhone's interval between looks, so a body that stops answering is removed six to eight seconds later. */
        private const val LOOK_MS = 2_000L
        private const val TAG = "CardBody"
        private val SOUND = Regex("^app-frame://media/[A-Za-z0-9_-]{1,64}-[0-9a-f]{32}\\.(m4a|mp3|wav)$")
        /** The most of its own controls a body claims, which bounds each message the trusted page forwards. */
        private const val MAX_CLAIMS = 256

        /**
         * Measures the body's own sideways controls in its frame, the iPhone's `CardClaims` (PhoneCardRow.swift) with the
         * same rules, and posts their rectangles, in the frame's CSS pixels, each with 1 after it for a range input and 0
         * for any other, to the trusted page whenever they change.
         * Android has no content world of its own for it, so it runs beside the body's scripts, which can change only
         * what it reports. A frame nested inside the body reports nothing, since its rectangles are not the page's.
         */
        private val CLAIMS = """
            (() => {
              if (window === window.top || window.parent !== window.top) return;
              const pans = (value) => value !== "auto" && value !== "manipulation" && !value.includes("pan-x");
              const grabs = new Set(["grab", "grabbing", "move", "ew-resize", "col-resize", "e-resize", "w-resize"]);
              let queued = false, last = "", sized = false;
              const measure = () => {
                queued = false;
                if (!sized && document.documentElement) { sized = true; new ResizeObserver(queue).observe(document.documentElement); }
                const claims = [];
                for (const element of document.querySelectorAll("body *")) {
                  const style = getComputedStyle(element);
                  const scrolls = (style.overflowX === "auto" || style.overflowX === "scroll") && element.scrollWidth > element.clientWidth + 1;
                  const slider = element.localName === "input" && element.type === "range";
                  const own = slider || element.localName === "canvas"
                    || element.getAttribute("draggable") === "true" || pans(style.touchAction) || grabs.has(style.cursor) || scrolls;
                  if (!own) continue;
                  const box = element.getBoundingClientRect();
                  if (box.width > 0 && box.height > 0) claims.push([box.left, box.top, box.width, box.height].map(Math.round).concat(slider ? 1 : 0));
                }
                const said = JSON.stringify(claims);
                if (said === last) return;
                last = said;
                parent.postMessage({ cardClaims: claims }, "*");
              };
              const queue = () => { if (!queued) { queued = true; requestAnimationFrame(measure); } };
              new MutationObserver(queue).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
              addEventListener("load", queue);
              queue();
            })();
        """.trimIndent()

        /**
         * An address in `assets`' namespace, on one of `hosts` where they are named, read on the main thread where the
         * session lives while the WebView thread that asked waits for it; cancelling `job` stops the wait. A read waits
         * while the computer is out of reach, as the iPhone's does, so a card drawn before its pictures could be read
         * still shows them once the computer answers. Null for any other address.
         */
        fun served(address: String, assets: PhoneCardAssets, job: Job, hosts: Set<String>? = null): WebResourceResponse? {
            val (host, _) = PhoneCardAssets.served(address) ?: return null
            if ((hosts != null && host !in hosts) || Looper.myLooper() == Looper.getMainLooper()) return null
            val asset = runCatching { runBlocking { withContext(job + Dispatchers.Main) { assets.load(address) } } }.getOrNull() ?: return null
            // WebView writes the type and length from the response itself; naming them here too sends each twice.
            val headers = mapOf("Access-Control-Allow-Origin" to "*", "X-Content-Type-Options" to "nosniff")
            return WebResourceResponse(asset.contentType, null, 200, "OK", headers, ByteArrayInputStream(asset.bytes))
        }

        fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        /** A card's assets as the app reads them: its fonts from the app's own copy, the rest from the computer. */
        fun assets(context: Context, session: PhoneSession) = PhoneCardAssets(
            read = session::readCardFile,
            font = { name -> runCatching { context.assets.open("cards/$name").use { it.readBytes() } }.getOrNull() },
        )

        /** Whether this phone's System WebView can carry the page's messages; one from before 2020 cannot. */
        val supported: Boolean get() = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        private const val BRIDGE = "cardHostAndroid"

        /**
         * The focus script, in every frame WebView loads for the body: the card's frame posts its focused text box, as
         * [left, top, width, height] in its own CSS pixels or [] for none, to the trusted page above it, which adds where
         * the frame sits and passes it to native code. A box is an input that takes typed words, a text area or an editable
         * element, as the iPhone's `CardFocus` counts them; it is told only while the frame's page holds the focus. What it
         * reads is taken as the frame's document starts, before the body's own scripts can replace it.
         */
        private val FOCUS = """
            (function(){if(window===window.top)return;var host=window.parent,doc=document,raf=window.requestAnimationFrame.bind(window);
            var unTyped={button:1,checkbox:1,color:1,file:1,hidden:1,image:1,radio:1,range:1,reset:1,submit:1};
            function typed(e){return !!e&&(e.localName==="textarea"||e.isContentEditable||(e.localName==="input"&&!unTyped[e.type]));}
            var queued=false,last="";
            function measure(){queued=false;var e=doc.hasFocus()?doc.activeElement:null,box=[];
            if(typed(e)){var r=e.getBoundingClientRect();if(r.width>0&&r.height>0){var l=Math.floor(r.left),t=Math.floor(r.top);box=[l,t,Math.ceil(r.right)-l,Math.ceil(r.bottom)-t];}}
            var said=JSON.stringify(box);if(said===last)return;last=said;try{host.postMessage({cardFocus:box},"*");}catch(_){}}
            function queue(){if(!queued){queued=true;raf(measure);}}
            ["focusin","focusout","input"].forEach(function(type){doc.addEventListener(type,queue,true);});
            window.addEventListener("focus",queue);window.addEventListener("blur",queue);
            function watch(){if(doc.documentElement)new ResizeObserver(queue).observe(doc.documentElement);}
            if(doc.documentElement)watch();else doc.addEventListener("DOMContentLoaded",watch);})();
        """.trimIndent()

        /**
         * The trusted page: the same parent the iPhone loads, with the bridge's shim before the runtime. The runtime asks
         * `window.webkit.messageHandlers.cardHost` as on the iPhone, and the shim carries each ask to this host and back.
         * It also carries the claims the card's own frame posts (`CLAIMS`), moved from the frame's CSS pixels to this
         * view's pixels by where the frame sits on the page, each with its slider mark.
         */
        private val PAGE = """
            <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' $ORIGIN/assets/cards/; style-src 'unsafe-inline'; frame-src about:; img-src data: app-frame:; font-src app-frame:; base-uri 'none'; form-action 'none'">
            <style>html,body{margin:0;padding:0;background:transparent}iframe{width:100%;border:0}</style>
            <script>(function(){var port=window.$BRIDGE;var asks=new Map();var next=0;
            port.onmessage=function(event){var answer=JSON.parse(event.data);var ask=asks.get(answer.id);if(!ask)return;asks.delete(answer.id);
            if(answer.ok)ask.resolve(answer.value);else ask.reject(new Error(answer.error));};
            window.webkit={messageHandlers:{cardHost:{postMessage:function(message){return new Promise(function(resolve,reject){
            var id=++next;asks.set(id,{resolve:resolve,reject:reject});port.postMessage(JSON.stringify({id:id,message:message}));});}}}};
            addEventListener("message",function(event){var boxes=event.data&&event.data.cardClaims;if(!Array.isArray(boxes)||boxes.length>$MAX_CLAIMS)return;
            var frames=document.getElementsByTagName("iframe"),at=null;for(var i=0;i<frames.length;i++)if(frames[i].contentWindow===event.source)at=frames[i].getBoundingClientRect();
            if(!at)return;var ratio=window.devicePixelRatio||1,out=[];for(var j=0;j<boxes.length;j++){var box=boxes[j];
            if(!Array.isArray(box)||box.length!==5||!box.every(Number.isFinite))return;out.push([(at.left+box[0])*ratio,(at.top+box[1])*ratio,box[2]*ratio,box[3]*ratio,box[4]===1?1:0]);}
            window.webkit.messageHandlers.cardHost.postMessage({type:"claims",boxes:out}).catch(function(){});});
            window.addEventListener("message",function(event){var frame=document.querySelector("iframe");if(!frame||event.source!==frame.contentWindow)return;
            var box=event.data&&event.data.cardFocus;if(!Array.isArray(box))return;if(box.length===4){var at=frame.getBoundingClientRect();box=[box[0]+at.left,box[1]+at.top,box[2],box[3]];}
            window.webkit.messageHandlers.cardHost.postMessage({type:"focus",box:box}).catch(function(){});});})();</script>
            <script src="$ORIGIN/assets/cards/CardHost.generated.js"></script></head><body></body></html>
        """.trimIndent()
    }
}
