package com.getinfinitary.app

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.getinfinitary.kit.PhoneAppPanelList
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardFileOpening
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePanel
import com.getinfinitary.kit.PhonePanelCardEntry
import com.getinfinitary.kit.PhonePanelCards
import com.getinfinitary.kit.PhonePanelFailure
import com.getinfinitary.kit.PhonePanelFiles
import com.getinfinitary.kit.PhonePanelHeaderButton
import com.getinfinitary.kit.PhonePanelLayout
import com.getinfinitary.kit.PhonePanelLibrary
import com.getinfinitary.kit.PhonePanelList
import com.getinfinitary.kit.PhonePanelOrder
import com.getinfinitary.kit.PhonePanelPush
import com.getinfinitary.kit.PhonePanelRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.get
import com.getinfinitary.kit.text
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/** A button in a panel's status mark, as the desktop's details offer it. */
sealed class PanelStatusPress {
    data object Retry : PanelStatusPress()
    data object Update : PanelStatusPress()
    data object AskFirstmate : PanelStatusPress()
    data class AskAgain(val integration: String, val action: String) : PanelStatusPress()

    fun key(panel: String): String = when (this) {
        Retry -> "$panel/retry"
        Update -> "$panel/update"
        AskFirstmate -> "$panel/ask-firstmate"
        is AskAgain -> "$panel/ask-again/$integration/$action"
    }
}

/**
 * The computer's panels on their own tab, drawn one under another in the order its rails hold them (docs/android.md,
 * "Panels"), the iPhone's `PhonePanelsModel`. The tab shows only while the computer serves panels to a phone and has one
 * a rail would draw. A panel whose own code decides whether it shows (`rail.show`) runs out of sight and counts only once
 * it says it shows, so the tab never opens on an empty column. The model also holds the panels' cards on Home
 * (`PhonePanelCards`), presses their header buttons, and turns a panel's pointing into the phone's own ways of opening a
 * task, a card or Settings, or starting a message.
 */
class PanelsModel(private val session: PhoneSession, context: Context) {
    /** Every read, ask and page load of the panels; one that fails leaves the others, and [release] stops them all. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val caches = context.cacheDir
    private val prefs = context.getSharedPreferences("panels", Context.MODE_PRIVATE)
    private val fileStore = CardFileViewer.store(context)
    private val foldsKey = "folded." + session.mac.value.deviceId

    /** The panels the column draws, in the rails' order. */
    var panels by mutableStateOf<List<PhonePanel>>(emptyList())
        private set
    val pages = mutableStateMapOf<String, PanelPage>()
    /** The folded panels, kept on this device for this computer, so a fold survives closing the app. */
    var folded by mutableStateOf(prefs.getStringSet(foldsKey, emptySet())!!.toSet())
        private set
    /** Whether the column is on the screen: a panel that is not runs on, out of sight, and is never stopped for it. */
    var visible = false
        set(value) { if (value != field) { field = value; tellStates() } }
    /** The phone's project focus, which every page hears in its view as a computer window's panels do. */
    var focus: String? = null
        set(value) { if (value != field) { field = value; for (page in all()) page.setFocus(value) } }
    /** The status mark's presses on their way to the computer, by panel and button. */
    var pressing by mutableStateOf<Set<String>>(emptySet())
        private set

    /** The panels' cards on Home, which the session keeps past this model's window. */
    val cards = session.panelCards
    /** Counts the changes to [cards], which hold no state Compose reads. */
    private var cardsChanged by mutableIntStateOf(0)
    /** Counts the cards [seen] took off the new ones, apart from [cardsChanged] so Home's row is not built again. */
    private var cardsSeen by mutableIntStateOf(0)
    /** The page of the card Home shows. Only the shown card runs a page, as on the desktop. */
    val cardPages = mutableStateMapOf<String, PanelPage>()
    /** The entry Home shows, when it is one of the panels' cards. */
    var shownCard: String? = null
        set(value) { if (value != field) { field = value; releaseCardPages() } }

    /** Where a panel's pointing goes: Home's message box, Settings, a task's record, a card on Home. */
    var onDraft: (String) -> Unit = {}
    /** Opens Settings at a section the phone has, answering whether it did. */
    var onSettings: (String) -> Boolean = { false }
    var onTask: (String) -> Unit = {}

    // State, so a card on Home drawn before the panels were read finds its panel and page once they are.
    private var personal by mutableStateOf<List<PhonePanel>>(emptyList())
    private var app by mutableStateOf<List<PhonePanel>>(emptyList())
    private var layout = PhonePanelLayout()
    private val libraries = mutableMapOf<String, Deferred<PhonePanelLibrary>>()
    private val appPanelFiles = mutableMapOf<String, Deferred<PhonePanelFiles>>()
    private val everyPanel: List<PhonePanel> get() = personal + app

    /**
     * Each page's drawing height in dp, folded ones included: the same state that sizes its view, so the frost's GPU
     * limit (PhoneGpu) reads a page's growth in the composition that grows it and no frame draws it too tall under the
     * frost.
     */
    val pageHeights: List<Int> get() = all().map { it.contentHeight }

    val available: Boolean get() = session.servesPanels.value && drawn.isNotEmpty()

    /**
     * Whether the model has read the computer's panels and each panel that decides for itself has said whether it shows
     * or failed to load: until then an empty [drawn] says nothing, as when the window was made again for a new appearance
     * and its model starts empty.
     */
    val settled: Boolean get() = !patient || (listRead && undecided.all { pages[it.id]?.let(::answered) ?: true })
    private var listRead by mutableStateOf(false)
    /** A panel that never says whether it shows keeps a window made again on Panels only this long. */
    private var patient by mutableStateOf(true)
    private fun answered(page: PanelPage): Boolean = page.said != null || page.stand is PanelPage.Stand.CouldNotOpen || page.stand == PanelPage.Stand.Unresponsive

    /** The panels the column draws: every panel, except one that decides for itself and has not said it shows. */
    val drawn: List<PhonePanel> get() = panels.filter(::counts)
    /** The panels that decide for themselves and have not said they show: mounted out of sight until they do. */
    val undecided: List<PhonePanel> get() = panels.filterNot(::counts)
    private fun counts(panel: PhonePanel): Boolean = !panel.ownPresence || pages[panel.id]?.said == true

    /** Hears the computer's pushes for as long as the model lives, and reads its panels and layout now. */
    suspend fun run() {
        session.onPanelPush = { pushes -> heard(pushes) }
        session.onPanelResync = {
            for (page in all()) page.resync()
            scope.launch { read() }
        }
        session.onPanelGrant = { for (page in all()) page.regrant() }
        scope.launch { delay(SETTLE_MS); patient = false }
        read()
    }

    /** The model's pages go: the workspace left. */
    fun release() {
        session.onPanelPush = null; session.onPanelResync = null; session.onPanelGrant = null
        for (page in all()) page.release()
        pages.clear(); cardPages.clear()
        scope.cancel()
    }

    private suspend fun ask(channel: PhonePanelRequest, args: List<JsonElement> = emptyList()): JsonElement? = try {
        session.panelAsk(channel, args)
    } catch (error: CancellationException) { throw error } catch (_: Exception) { null }

    suspend fun read() {
        if (!session.servesPanels.value) { apply(emptyList(), emptyList(), PhonePanelLayout()); listRead = true; return }
        val (snapshot, prefs, shownApp) = coroutineScope {
            val list = async { ask(PhonePanelRequest.`pluginsPersonalList`) }
            val preferences = async { ask(PhonePanelRequest.`shellPreferences`) }
            // An older computer serves only the captain's panels: none of the app's own.
            val appList = async { if (session.servesAppPanels) ask(PhonePanelRequest.`pluginsAppPanels`) else JsonNull }
            Triple(list.await(), preferences.await(), appList.await())
        }
        val next = snapshot?.let(PhonePanelList::decode) ?: personal
        apply(next, shownApp?.let { PhoneAppPanelList.decode(it, next) } ?: app, prefs?.let(PhonePanelLayout::of) ?: layout)
        listRead = true
    }

    /** One live push, or a replay's pushes in order, which each page hears in one call. */
    private fun heard(pushes: List<PhonePanelPush>) {
        for (push in pushes) heardList(push.channel, push.payload)
        for (page in all()) page.push(pushes)
    }

    private fun heardList(channel: String, payload: JsonElement) {
        when (channel) {
            "inf:plugins:personal" -> {
                val next = PhonePanelList.decode(payload)
                apply(next, app.filter { panel -> next.none { it.id == panel.id } }, layout)
                // A panel of the captain's that leaves gives an app panel of its id back: the computer's list says it.
                if (session.servesAppPanels) scope.launch {
                    ask(PhonePanelRequest.`pluginsAppPanels`)?.let { apply(personal, PhoneAppPanelList.decode(it, personal), layout) }
                }
            }
            "inf:plugins:app-panels" -> apply(personal, PhoneAppPanelList.decode(payload, personal), layout)
            "inf:shell:preferences" -> apply(personal, app, PhonePanelLayout.of(payload))
        }
    }

    /** Every page the phone runs: each panel's, and the page of the card Home shows, which hear the same pushes. */
    private fun all(): List<PanelPage> = pages.values.toList() + cardPages.values.toList()

    private fun apply(next: List<PhonePanel>, nextApp: List<PhonePanel>, layout: PhonePanelLayout) {
        personal = next; app = nextApp; this.layout = layout
        // A System WebView that cannot carry the page's messages draws no panel, so the tab never shows.
        val shown = if (PanelPage.supported) PhonePanelOrder.shown(everyPanel, layout) else emptyList()
        for (panel in shown) {
            val page = pages[panel.id]
            if (page != null) page.update(panel) else pages[panel.id] = makePage(panel, null)
        }
        val kept = shown.map { it.id }.toSet()
        for (id in pages.keys.toList()) if (id !in kept) pages.remove(id)?.release()
        panels = shown
        // A panel that left the computer's list, or whose code is not built, takes its cards with it.
        cards.keepOnly(everyPanel.filter { it.frameVersion != null }.map { it.id }.toSet())
        syncCardPages()
        tellStates()
    }

    private fun makePage(panel: PhonePanel, card: PhonePanelCardEntry?): PanelPage {
        val page = PanelPage(
            panel, card, session, collapsed = card == null && panel.id in folded, focusedProjectId = focus, scope = scope,
            files = PhoneCardFileOpening(fileStore, scope), appFiles = ::appFiles, library = ::library,
        )
        val id = panel.id
        page.onCards = { payload -> cardCall(id, payload) }
        page.onPoint = ::point
        return page
    }

    // A panel's cards, header buttons and pointing

    /** The panels' cards as entries of Home's row, after the computer's cards. */
    val stackCards: List<PhoneCard> get() = cardsChanged.let { cards.entries.map(PhoneCard::panelCard) }

    fun entry(entryId: String): PhonePanelCardEntry? = cardsChanged.let { cards.entry(entryId) }

    fun panelOf(entryId: String): PhonePanel? = entry(entryId)?.let { entry -> everyPanel.firstOrNull { it.id == entry.panel } }

    /** The page of a card Home shows, made the first time it shows. */
    fun cardPage(entryId: String): PanelPage? {
        if (!PanelPage.supported) return null
        cardPages[entryId]?.let { return it }
        val entry = cards.entry(entryId) ?: return null
        val panel = everyPanel.firstOrNull { it.id == entry.panel && it.frameVersion != null } ?: return null
        val page = makePage(panel, entry)
        // A card's page runs while it shows on Home; it never folds.
        page.setState(collapsed = false, shown = true)
        cardPages[entryId] = page
        return page
    }

    /** The card showed on Home: it is no longer new. */
    fun seen(entryId: String) {
        if (entryId !in cards.unread) return
        cards.seen(entryId)
        cardsSeen += 1
    }

    /** Whether one of the panels' cards was put up behind the card being read and has not shown on Home since. */
    fun isNew(entryId: String): Boolean = cardsChanged.let { cardsSeen.let { entryId in cards.unread } }

    /** Hide on a panel's card: it leaves Home and its page closes. */
    fun hide(entryId: String) {
        val entry = cards.entry(entryId) ?: return
        cards.close(entry.panel, entry.id)
        changedCards()
    }

    /** A header button's press, the captain's own tap: its named card at the front of Home, or an ask into the panel. */
    fun press(button: PhonePanelHeaderButton, panel: PhonePanel) {
        val name = button.emits
        if (name != null) {
            val entryId = cards.emitNamed(panel, name, button.data) ?: return
            changedCards()
            session.show(entryId)
            return
        }
        // An ask button shows only while the panel shows its body, so its page is there to hear the press.
        pages[panel.id]?.ask(button.id)
    }

    /** A page's card actions, checked by the page against the desktop's schema and the panel's card views first. */
    private fun cardCall(panel: String, payload: JsonElement): JsonElement = when (payload["op"].text) {
        "emit" -> {
            val up = cards.emit(panel, payload["card"], front = payload["front"] == JsonPrimitive(true))
            changedCards()
            if (up.show) session.show(PhonePanelCardEntry.entryId(panel, up.id))
            JsonPrimitive(up.id)
        }
        "close" -> { cards.close(panel, payload["id"].text ?: ""); changedCards(); JsonNull }
        "keep" -> { cards.keep(panel, payload["id"].text ?: "", payload["kept"]); changedCards(); JsonNull }
        "open" -> cards.open(panel, shownCard)
        else -> throw PhoneError.Refused(PhoneMessages.`phonePanelWebCannotDo`())
    }

    /**
     * A page's pointing, from the captain's own tap in it: a task opens its record; a waiting card comes forward on Home;
     * words start the message on Home, unsent; Settings opens at a section the phone has. Each names something the phone
     * holds, or does nothing.
     */
    private fun point(payload: JsonElement): Boolean = when (payload["op"].text) {
        "draft" -> {
            // The trusted parent page checked the words against the desktop's own rule (`panelDraftSchema`).
            val text = payload["text"].text
            if (text.isNullOrEmpty()) false else { onDraft(text); true }
        }
        "settings" -> payload["section"].text?.let(onSettings) ?: false
        "task", "record" -> {
            val id = payload["taskId"].text
            val board = session.taskBoard.value
            // A task the board read without its closed rows may be closed work: its record reads it.
            if (id == null || board == null || (board.tasks.none { it.id == id } && board.closedLeftOut == null)) false
            else { onTask(id); true }
        }
        "card" -> {
            val id = payload["cardId"].text
            if (id == null || session.cards.value.none { it.id == id && !it.isPast }) false else { session.show(id); true }
        }
        else -> false
    }

    private fun changedCards() {
        cardsChanged += 1
        syncCardPages()
    }

    private fun syncCardPages() {
        for ((entryId, page) in cardPages.toMap()) {
            val entry = cards.entry(entryId)
            if (entry != null) page.revise(entry) else cardPages.remove(entryId)?.release()
        }
    }

    private fun releaseCardPages() {
        for (entryId in cardPages.keys.toList()) if (entryId != shownCard) cardPages.remove(entryId)?.release()
    }

    /** The library the panels' files were built for, read once a version and kept on this device. */
    private suspend fun library(version: String): PhonePanelLibrary {
        val read = libraries[version] ?: scope.async {
            withContext(Dispatchers.IO) { PhonePanelLibrary.load(caches, version) }?.let { return@async it }
            val answer = ask(PhonePanelRequest.`pluginsLibrary`, listOf(PhoneJson.obj("version" to JsonPrimitive(version))))
                ?: throw PhonePanelFailure.Unreadable
            val library = PhonePanelLibrary.read(answer, version)
            withContext(Dispatchers.IO) { runCatching { library.save(caches) } }
            library
        }.also { libraries[version] = it }
        return try { read.await() } catch (error: Exception) {
            if (libraries[version] === read) libraries.remove(version)
            if (error is CancellationException) throw error
            throw error as? PhonePanelFailure ?: PhonePanelFailure.Unreadable
        }
    }

    /** One of the app's own panels' files, read once a version and kept on this device as the library is. */
    private suspend fun appFiles(id: String, version: String): PhonePanelFiles {
        val key = "$id $version"
        val read = appPanelFiles[key] ?: scope.async {
            val folder = PhonePanelFiles.folder(caches, id, version)
            withContext(Dispatchers.IO) { PhonePanelFiles.load(folder) }?.let { return@async it }
            val answer = ask(PhonePanelRequest.`pluginsAppPanelFiles`, listOf(PhoneJson.obj("id" to JsonPrimitive(id), "version" to JsonPrimitive(version))))
                ?: throw PhonePanelFailure.Unreadable
            val files = PhonePanelFiles.readPinned(answer)
            withContext(Dispatchers.IO) { runCatching { files.save(folder) } }
            files
        }.also { appPanelFiles[key] = it }
        return try { read.await() } catch (error: Exception) {
            if (appPanelFiles[key] === read) appPanelFiles.remove(key)
            if (error is CancellationException) throw error
            throw error as? PhonePanelFailure ?: PhonePanelFailure.Unreadable
        }
    }

    fun toggleFold(id: String) {
        folded = if (id in folded) folded - id else folded + id
        prefs.edit().putStringSet(foldsKey, folded).apply()
        tellStates()
    }

    private fun tellStates() {
        for ((id, page) in pages) page.setState(collapsed = id in folded, shown = visible)
    }

    /** A button in a panel's status mark, sent once as the desktop's details send it. */
    fun statusPress(press: PanelStatusPress, panel: PhonePanel) {
        val key = press.key(panel.id)
        if (key in pressing) return
        pressing = pressing + key
        val id = JsonPrimitive(panel.id)
        scope.launch {
            try {
                when (press) {
                    PanelStatusPress.Retry -> ask(PhonePanelRequest.`pluginsRetry`, listOf(id))
                    PanelStatusPress.Update -> ask(PhonePanelRequest.`pluginsUpdate`, listOf(id))
                    PanelStatusPress.AskFirstmate -> ask(PhonePanelRequest.`pluginsAskFirstmate`, listOf(id))
                    is PanelStatusPress.AskAgain ->
                        ask(PhonePanelRequest.`pluginsAskAgain`, listOf(id, JsonPrimitive(press.integration), JsonPrimitive(press.action)))
                }
            } finally { pressing = pressing - key }
        }
    }

    private companion object {
        /** In milliseconds: long enough for a panel's page to load and say whether it shows on a slow phone. */
        const val SETTLE_MS = 15_000L
    }
}
