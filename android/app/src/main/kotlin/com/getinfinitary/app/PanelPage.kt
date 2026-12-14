package com.getinfinitary.app

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getinfinitary.kit.PhoneCardFileOpening
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePanel
import com.getinfinitary.kit.PhonePanelCardEntry
import com.getinfinitary.kit.PhonePanelFailure
import com.getinfinitary.kit.PhonePanelFile
import com.getinfinitary.kit.PhonePanelFiles
import com.getinfinitary.kit.PhonePanelGate
import com.getinfinitary.kit.PhonePanelLibrary
import com.getinfinitary.kit.PhonePanelPush
import com.getinfinitary.kit.PhonePanelRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import com.getinfinitary.kit.get
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayInputStream
import java.security.SecureRandom

/**
 * One of the captain's panels, drawn on the phone (docs/android.md, "Panels"), the iPhone's `PanelWebHost`. A System
 * WebView holds a trusted parent page (`PanelHost.generated.js`, built from ios/Infinitary/CardRuntime/panelHost.ts),
 * which frames the panel's own code in a sandboxed frame at its own host. Native code serves that frame only the panel's
 * own files and the library they were built for, each pinned in its import map, and passes the parent page's asks to the
 * computer only on the channels `PhonePanelGate` allows. The page reaches native code only through a web message listener
 * limited to the parent page's own origin and its main frame, never a JavaScript interface; neither realm reaches the
 * network or a file.
 *
 * Android serves the page's hosts at `https://<host>.appassets.androidplatform.net/` rather than the desktop's
 * `app-frame://<host>/`: a System WebView frame at a custom scheme runs no module script, since a module needs CORS,
 * which only http and https carry. The page is told the site (`site`) and maps the panel's own addresses there.
 */
@SuppressLint("SetJavaScriptEnabled")
class PanelPage(
    panel: PhonePanel,
    card: PhonePanelCardEntry? = null,
    private val session: PhoneSession,
    private var collapsed: Boolean,
    private var focusedProjectId: String?,
    /** The scope the page's reads and asks run on: the panels model's, on the main thread. */
    private val scope: CoroutineScope,
    /** The file `files.show` reads and the system viewer shows: its read stops and its copy goes with this page. */
    val files: PhoneCardFileOpening,
    private val appFiles: suspend (String, String) -> PhonePanelFiles,
    private val library: suspend (String) -> PhonePanelLibrary,
) {
    sealed class Stand {
        data object Loading : Stand()
        data object Drawn : Stand()
        /** Its files could not be used: the sentence after "This panel could not be opened." */
        data class CouldNotOpen(val failure: String) : Stand()
        /** Its page stopped answering, or its render process ended. */
        data object Unresponsive : Stand()
    }

    var stand by mutableStateOf<Stand>(Stand.Loading)
        private set
    /** The height its content asks for, in dp; a fill panel takes the column's room instead. */
    var contentHeight by mutableIntStateOf(48)
        private set
    /** What a panel whose own code decides whether it shows (`rail.show`) last said, or null before it said; it hides until it says it shows. */
    var said by mutableStateOf<Boolean?>(null)
        private set
    /** Counts the panel's pages, so the column makes a new view for a remounted one. */
    var generation by mutableIntStateOf(0)
        private set
    var panel by mutableStateOf(panel)
        private set
    /** Set when this page draws one of the panel's cards on Home. */
    var card by mutableStateOf(card)
        private set

    /** The page's card actions (`cards.emit`, `cards.close`, `cards.open`, `card.keep`), answered by the panels model. */
    var onCards: ((JsonElement) -> JsonElement)? = null
    /** The page's pointing at a task, a card, the message or Settings, answered with whether it happened. */
    var onPoint: ((JsonElement) -> Boolean)? = null

    private val mount = SecureRandom().let { random -> (0 until 16).map { "0123456789abcdef"[random.nextInt(16)] }.joinToString("") }
    private var view: WebView? = null
    private val main = Handler(Looper.getMainLooper())
    private var assets: Assets? = null
    private var loading: Job? = null
    private var input: JsonObject? = null
    private var dark = false
    private var colorTheme: JsonElement = JsonNull
    private var textScale = 1.0
    private var shown = false
    /** The presses of its header buttons that ask the panel, counted per button. */
    private val asks = mutableMapOf<String, Int>()
    /** Mounted again on its own after a stop: a second stop shows Retry (the desktop's FrameMount). */
    private var reloaded = false
    /** The granted settings its page was mounted with; a change of grant mounts it again. Null before its first load. */
    private var granted: List<String>? = null

    /** The panel's one view for this generation: made the first time it is asked for, then the same view. */
    fun makeView(context: Context, dark: Boolean, colorTheme: JsonElement, textScale: Double): WebView {
        view?.let { updateTheme(dark, colorTheme); return it }
        this.dark = dark
        this.colorTheme = colorTheme
        this.textScale = textScale
        check(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) { "This System WebView cannot host a panel" }
        val served = Assets(context, mount)
        assets = served
        val web = PressWebView(context)
        web.settings.javaScriptEnabled = true
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        web.settings.domStorageEnabled = false
        web.settings.setSupportZoom(false)
        web.settings.builtInZoomControls = false
        web.settings.setGeolocationEnabled(false)
        web.settings.mediaPlaybackRequiresUserGesture = true
        web.settings.setSupportMultipleWindows(false)
        // The page sizes its text from textScale alone; WebView would otherwise multiply it by the font scale again.
        web.settings.textZoom = 100
        web.setBackgroundColor(android.graphics.Color.TRANSPARENT)
        // The column's scroller is the only one: a content panel is as tall as it draws, a fill panel scrolls inside itself.
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        web.overScrollMode = WebView.OVER_SCROLL_NEVER
        web.webViewClient = Client(served)
        WebViewCompat.addWebMessageListener(web, BRIDGE, setOf(ORIGIN)) { source, message, _, isMainFrame, reply ->
            // The sandboxed frame never reaches native code, even if a WebView gave it the listener.
            if (isMainFrame && source === view) receive(message, reply)
        }
        view = web
        load()
        return web
    }

    /** Reads the panel's files and its library, then loads the parent page, which mounts it once loaded. */
    private fun load() {
        loading?.cancel()
        stand = Stand.Loading
        val panel = panel
        val card = card
        val granted = panel.grantedChanges(session.panelChangesOn)
        this.granted = granted
        loading = scope.launch {
            try {
                val version = panel.frameVersion ?: throw PhonePanelFailure.NotServed
                val files = if (panel.isApp) appFiles(panel.id, version) else {
                    val answer = try {
                        session.panelAsk(PhonePanelRequest.`pluginsFiles`, listOf(PhoneJson.obj(
                            "source" to JsonPrimitive(panel.filesSource), "id" to JsonPrimitive(panel.id), "version" to JsonPrimitive(version),
                        )))
                    } catch (error: CancellationException) { throw error } catch (_: Exception) { throw PhonePanelFailure.Unreadable }
                    PhonePanelFiles.read(answer)
                }
                val library = library(files.builtFor)
                assets?.serve(library.files, files.files)
                val fields = mutableMapOf<String, JsonElement>(
                    "mount" to JsonPrimitive(mount),
                    "site" to JsonPrimitive(SITE),
                    "panel" to PhoneJson.obj(
                        "id" to JsonPrimitive(panel.id), "source" to JsonPrimitive(panel.filesSource), "title" to JsonPrimitive(panel.title),
                        "size" to JsonPrimitive(panel.size), "reads" to JsonArray(panel.reads.map(::JsonPrimitive)),
                        "sql" to JsonArray(panel.sql.map(::JsonPrimitive)), "moves" to JsonPrimitive(panel.moves),
                        "server" to JsonPrimitive(panel.server != null), "decides" to JsonPrimitive(panel.ownPresence),
                        "settings" to JsonArray(granted.map(::JsonPrimitive)),
                    ),
                    "lib" to JsonObject(library.files.mapValues { JsonPrimitive(it.value.integrity) }),
                    "files" to JsonObject(files.files.mapValues { JsonPrimitive(it.value.integrity) }),
                    "cardViews" to JsonArray(panel.cardViews.map(::JsonPrimitive)),
                )
                card?.let { fields["card"] = cardInput(it) }
                input = JsonObject(fields)
                view?.loadDataWithBaseURL("$ORIGIN/panel/", PAGE, "text/html", "utf-8", null)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                stand = Stand.CouldNotOpen((error as? PhonePanelFailure ?: PhonePanelFailure.Unreadable).sentence)
            }
        }
    }

    private fun cardInput(card: PhonePanelCardEntry) = PhoneJson.obj(
        "id" to JsonPrimitive(card.id), "view" to JsonPrimitive(card.view), "title" to JsonPrimitive(card.title),
        "height" to JsonPrimitive(card.height), "data" to card.data, "kept" to card.kept, "revision" to JsonPrimitive(card.revision),
    )

    /** The panel's own Try again after its page stopped: a fresh page, from the files read again. */
    fun retry() {
        reloaded = false
        remount()
    }

    private fun remount() {
        close()
        generation += 1
    }

    /** Its page stopped answering or its render process ended: the first stop after a start mounts it again on its own. */
    private fun stopped() {
        if (reloaded) { stand = Stand.Unresponsive; return }
        reloaded = true
        remount()
    }

    /** The panel changed on the computer (a new version, a stop): a new version draws from its own files. */
    fun update(next: PhonePanel) {
        val reload = next.frameVersion != panel.frameVersion ||
            (granted?.let { it != next.grantedChanges(session.panelChangesOn) } ?: false)
        panel = next
        if (reload) remount()
    }

    /** The computer's welcome gave or took away a panel's setting changes: a page whose grant that changes mounts again. */
    fun regrant() {
        val now = granted ?: return
        if (now != panel.grantedChanges(session.panelChangesOn)) remount()
    }

    fun close() {
        loading?.cancel(); loading = null
        assets?.cancel(); assets = null
        view?.let { web ->
            WebViewCompat.removeWebMessageListener(web, BRIDGE)
            web.stopLoading()
            web.destroy()
        }
        view = null
        // What a self-deciding panel said stays through a remount, as the desktop keeps it until the panel leaves.
        input = null
        stand = Stand.Loading
    }

    /** The page and its file go: the panel left the column, or its card left Home. */
    fun release() {
        close()
        files.close()
    }

    fun updateTheme(dark: Boolean, colorTheme: JsonElement) {
        if (dark == this.dark && colorTheme == this.colorTheme) return
        this.dark = dark
        this.colorTheme = colorTheme
        if (stand != Stand.Drawn) return
        call("window.phonePanel?.theme(${PhoneJson.write(JsonPrimitive(if (dark) "dark" else "light"))}, ${PhoneJson.write(colorTheme)})")
    }

    /** The finger on the panel moved with the column's scroller: the page leaves that press alone. */
    fun pressMoved() {
        if (stand == Stand.Drawn) call("window.phonePanel?.pressMoved()")
    }

    /** The device's font scale: a page not yet mounted takes it with its mount, and a shown one redraws at it in place. */
    fun updateTextScale(scale: Double) {
        if (scale == textScale) return
        textScale = scale
        call("window.phonePanel?.textScale(${PhoneJson.write(JsonPrimitive(scale))})")
    }

    /** Folded, or on a tab that is not showing: its page keeps running and is never stopped for missed pings. */
    fun setState(collapsed: Boolean, shown: Boolean) {
        if (collapsed == this.collapsed && shown == this.shown) return
        this.collapsed = collapsed; this.shown = shown
        tellState()
    }

    /** A header button that asks the panel was pressed: its page hears the press as one more on that button. */
    fun ask(button: String) {
        asks[button] = (asks[button] ?: 0) + 1
        tellState()
    }

    /** The card this page draws was put up again or kept its place: its page hears the new data, revision and place. */
    fun revise(next: PhonePanelCardEntry) {
        val now = card ?: return
        if (now == next) return
        card = next
        if (stand == Stand.Drawn) call("window.phonePanel.card(${PhoneJson.write(next.state)})")
    }

    fun setFocus(focus: String?) {
        if (focus == focusedProjectId) return
        focusedProjectId = focus
        tellState()
    }

    private fun tellState() {
        if (stand != Stand.Drawn) return
        val state = PhoneJson.obj(
            "collapsed" to JsonPrimitive(collapsed), "shown" to JsonPrimitive(shown),
            "asks" to JsonObject(asks.mapValues { JsonPrimitive(it.value) }),
            "focusedProjectId" to (focusedProjectId?.let(::JsonPrimitive) ?: JsonNull),
        )
        call("window.phonePanel.state(${PhoneJson.write(state)})")
    }

    /** Pushes from the computer the page may hear: one alone, or a replay's in order in one call. */
    fun push(pushes: List<PhonePanelPush>) {
        if (stand != Stand.Drawn || pushes.isEmpty()) return
        if (pushes.size == 1) {
            val push = pushes[0]
            call("window.phonePanel.push(${PhoneJson.write(JsonPrimitive(push.channel))}, ${PhoneJson.write(push.payload)})")
            return
        }
        val list = JsonArray(pushes.map { PhoneJson.obj("channel" to JsonPrimitive(it.channel), "payload" to it.payload) })
        call("window.phonePanel.pushes(${PhoneJson.write(list)})")
    }

    /** The phone reloaded what it held: every read the page made runs again. */
    fun resync() {
        if (stand == Stand.Drawn) call("window.phonePanel?.resync()")
    }

    private fun call(script: String) { view?.evaluateJavascript(script, null) }

    /** The parent page finished loading: it mounts the panel, and says whether the mount drew. */
    private fun mount() {
        val fields = input?.toMutableMap() ?: return
        fields["theme"] = JsonPrimitive(if (dark) "dark" else "light")
        fields["colorTheme"] = colorTheme
        fields["collapsed"] = JsonPrimitive(collapsed)
        fields["textScale"] = JsonPrimitive(textScale)
        fields["focusedProjectId"] = focusedProjectId?.let(::JsonPrimitive) ?: JsonNull
        // A promise's outcome comes back as a message: evaluateJavascript answers only the expression's own value.
        call(
            "window.phonePanel.mount(${PhoneJson.write(JsonObject(fields))}).then(" +
                "function(){window.webkit.messageHandlers.panelHost.postMessage({type:'mounted'})}," +
                "function(){window.webkit.messageHandlers.panelHost.postMessage({type:'mount-failed'})})",
        )
    }

    private fun receive(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        val asked = runCatching { PhoneJson.parse(message.data ?: return) }.getOrNull() ?: return
        val id = asked["id"].numeric ?: return
        val payload = asked["message"]
        val web = view
        fun answer(value: JsonElement?, error: String? = null) {
            // A page closed or remounted meanwhile hears nothing.
            if (view !== web || web == null) return
            val fields = mutableMapOf<String, JsonElement>("id" to JsonPrimitive(id), "ok" to JsonPrimitive(error == null))
            if (error == null) fields["value"] = value ?: JsonPrimitive(true) else fields["error"] = JsonPrimitive(error)
            reply.postMessage(PhoneJson.write(JsonObject(fields)))
        }
        when (payload["type"].text) {
            "loaded" -> answer(null)
            "mounted" -> {
                stand = Stand.Drawn
                tellState()
                answer(null)
            }
            "mount-failed" -> { stand = Stand.CouldNotOpen(PhonePanelFailure.Unreadable.sentence); answer(null) }
            "hash" -> {
                val scripts = payload["scripts"].list.mapNotNull { it.text }
                if (scripts.sumOf { it.toByteArray(Charsets.UTF_8).size } > 262_144) return answer(null, PhoneMessages.`phonePanelWebTooLarge`())
                answer(JsonArray(scripts.map { JsonPrimitive(PhonePanelFile.pin(it.toByteArray(Charsets.UTF_8))) }))
            }
            "document" -> {
                val body = payload["body"].text
                val csp = payload["csp"].text
                if (body == null || csp == null || body.toByteArray(Charsets.UTF_8).size > 1_048_576) {
                    return answer(null, PhoneMessages.`phonePanelWebTooLarge`())
                }
                assets?.document = body.toByteArray(Charsets.UTF_8) to csp
                answer(null)
            }
            "height", "drawn" -> {
                contentHeight = (payload["height"].numeric ?: 1.0).coerceIn(1.0, 20_000.0).toInt()
                answer(null)
            }
            "shown" -> { said = payload["shown"] == JsonPrimitive(true); answer(null) }
            // The page goes after its answer, never inside WebView's own call.
            "unresponsive" -> { answer(null); main.post { if (view === web) stopped() } }
            "steady" -> { reloaded = false; answer(null) }
            "cards" -> {
                val cards = onCards ?: return answer(null, PhoneMessages.`phonePanelWebCannotDo`())
                try { answer(cards(payload ?: JsonNull)) } catch (error: PhoneError.Refused) { answer(null, error.reason) }
            }
            "point" -> answer(JsonPrimitive(onPoint?.invoke(payload ?: JsonNull) ?: false))
            "files" -> {
                // The page asks only after the captain's own tap; native code reads the file, so no byte reaches the page.
                val fileId = payload["id"].text
                if (payload["op"].text != "show" || fileId == null || panel.filesSource != "yours" || panel.server == null) {
                    return answer(JsonPrimitive(false))
                }
                val panelId = panel.id
                files.startKept(fileId, read = { offset ->
                    session.panelAsk(PhonePanelRequest.`pluginsKeptFile`, listOf(JsonPrimitive(panelId), JsonPrimitive(fileId), JsonPrimitive(offset)))
                }, answer = { answer(JsonPrimitive(it)) })
            }
            "ask" -> {
                val args = payload["args"].list
                val channel = PhonePanelGate.allows(payload["channel"].text, args, panel, granted ?: emptyList())
                    ?: return answer(null, PhoneMessages.`phonePanelWebCannotAsk`())
                scope.launch {
                    try { answer(session.panelAsk(channel, args)) } catch (error: CancellationException) { throw error } catch (error: Exception) {
                        answer(null, error.message ?: PhoneMessages.`phonePanelWebCannotDo`())
                    }
                }
            }
            else -> answer(null, PhoneMessages.`phonePanelWebCannotDo`())
        }
    }

    private inner class Client(private val served: Assets) : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            // The trusted page itself reaches here as the data URL loadDataWithBaseURL makes of it.
            if (request.isForMainFrame && request.url.scheme == "data") return null
            if (request.method != "GET") return notFound()
            return served.load(request.url) ?: notFound()
        }

        // Only the parent page, loaded by native code, and in it the panel's own document, which a frame's src loads
        // without asking here. Every other navigation, a meta refresh included, is refused.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            request.isForMainFrame || request.url.toString() != "https://panel-$mount.$SITE/"

        override fun onPageFinished(view: WebView, url: String) {
            if (view === this@PanelPage.view) mount()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // Every WebView of the ended process is gone; this page draws afresh once, then shows Retry.
            if (view === this@PanelPage.view) main.post { if (view === this@PanelPage.view) stopped() }
            return true
        }
    }

    /**
     * Serves one panel's page everything it loads, from memory: the bundled runtime and fonts, the library files and the
     * panel's own files, each checked against its pin before it arrived here, and the panel's document. Nothing else.
     * Requests arrive on WebView's own thread, so what is served is swapped whole.
     */
    private class Assets(private val context: Context, private val mount: String) {
        private val runtime = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context)).build()
        @Volatile private var library: Map<String, PhonePanelFile> = emptyMap()
        @Volatile private var files: Map<String, PhonePanelFile> = emptyMap()
        @Volatile var document: Pair<ByteArray, String>? = null

        fun serve(library: Map<String, PhonePanelFile>, files: Map<String, PhonePanelFile>) { this.library = library; this.files = files }
        fun cancel() { library = emptyMap(); files = emptyMap(); document = null }

        fun load(url: Uri): WebResourceResponse? {
            if (url.scheme != "https" || url.userInfo != null || url.port != -1 || url.query != null || url.fragment != null) return null
            val host = url.host ?: return null
            if (host == ORIGIN_HOST) {
                // The parent page's runtime alone, from the app's own copy.
                return if (url.path == "/assets/cards/PanelHost.generated.js") runtime.shouldInterceptRequest(url) else null
            }
            val path = (url.path ?: "/").removePrefix("/")
            if (path.split('/').any { it == ".." || it == "." }) return null
            return when (host) {
                "fonts.$SITE" -> {
                    if (!FONT.matches(path)) return null
                    val bytes = runCatching { context.assets.open("cards/$path").use { it.readBytes() } }.getOrNull() ?: return null
                    respond(bytes, "font/woff2")
                }
                "lib.$SITE" -> library[path]?.let { respond(it.data, type(path)) }
                "panel-$mount.$SITE" -> {
                    if (path.isEmpty()) {
                        val (body, csp) = document ?: return null
                        respond(body, "text/html", "utf-8", mapOf("Content-Security-Policy" to csp))
                    } else files[path]?.let { respond(it.data, type(path)) }
                }
                else -> null
            }
        }

        private fun respond(bytes: ByteArray, type: String, encoding: String? = null, extra: Map<String, String> = emptyMap()): WebResourceResponse {
            // The frame is sandboxed, so its origin is opaque: its module loads cross origins and need CORS.
            val headers = mapOf("Access-Control-Allow-Origin" to "*", "X-Content-Type-Options" to "nosniff") + extra
            return WebResourceResponse(type, encoding, 200, "OK", headers, ByteArrayInputStream(bytes))
        }

        private fun type(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
            "mjs", "js" -> "text/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "woff2" -> "font/woff2"
            else -> "application/octet-stream"
        }
    }

    companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        private const val ORIGIN_HOST = "appassets.androidplatform.net"
        /** The site every host of the page is served under: `https://<host>.<site>/`. */
        const val SITE = ORIGIN_HOST
        private const val BRIDGE = "panelHostAndroid"
        private val FONT = Regex("^[a-z0-9-]+\\.woff2$")

        /** Whether this phone's System WebView can carry the page's messages; one from before 2020 cannot. */
        val supported: Boolean get() = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)

        fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        /**
         * The trusted parent page: the runtime the iPhone loads, with the bridge's shim before it. The runtime asks
         * `window.webkit.messageHandlers.panelHost` as on the iPhone, and the shim carries each ask to this host and back.
         * It frames only the panel's own host.
         */
        private val PAGE = """
            <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' $ORIGIN/assets/cards/PanelHost.generated.js; style-src 'unsafe-inline'; frame-src https://*.$SITE; base-uri 'none'; form-action 'none'">
            <style>html,body{margin:0;padding:0;background:transparent;height:100%}</style>
            <script>(function(){var port=window.$BRIDGE;var asks=new Map();var next=0;
            port.onmessage=function(event){var answer=JSON.parse(event.data);var ask=asks.get(answer.id);if(!ask)return;asks.delete(answer.id);
            if(answer.ok)ask.resolve(answer.value);else ask.reject(new Error(answer.error));};
            window.webkit={messageHandlers:{panelHost:{postMessage:function(message){return new Promise(function(resolve,reject){
            var id=++next;asks.set(id,{resolve:resolve,reject:reject});port.postMessage(JSON.stringify({id:id,message:message}));});}}}};})();</script>
            <script src="$ORIGIN/assets/cards/PanelHost.generated.js"></script></head><body></body></html>
        """.trimIndent()
    }
}
