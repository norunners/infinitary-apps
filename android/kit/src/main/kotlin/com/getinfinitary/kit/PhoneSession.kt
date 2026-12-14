package com.getinfinitary.kit

import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/** How the phone stands with its computer, as the reach line says it. */
enum class PhoneReach { Reaching, InReach, Lost, CatchingUp, Removed }

/** A catch-up after the phone was in reach before: the missed pushes replayed, or everything read again. */
enum class PhoneCatchUp { Replay, Reload }

/** Opens one connection to the computer at an address; a test's stand-in answers on the JVM. */
fun interface PhoneDialer {
    suspend fun open(address: String): PhoneSocket

    /** Opens one through the phone's own Tailscale device; a dialer that cannot has nothing there. */
    suspend fun open(address: String, tailscale: PhoneTailscaleProxy): PhoneSocket = throw PhoneError.Unavailable
}

/** Whether a dial round may reach the computer through the phone's own Tailscale device, and its proxy then. */
interface PhoneTailscaleRoute {
    val enabled: Boolean

    /** The device's proxy, waiting up to `waitMs` for a device still starting; nothing while it is off or not running. */
    suspend fun proxy(waitMs: Long): PhoneTailscaleProxy?
}

/** The dialer of a joined computer: a pinned transport per attempt, closed with the socket it opened. */
class PinnedDialer(private val pin: () -> String, private val phone: PhoneIdentity) : PhoneDialer {
    override suspend fun open(address: String): PhoneSocket = through(address, null)

    override suspend fun open(address: String, tailscale: PhoneTailscaleProxy): PhoneSocket = through(address, tailscale)

    private suspend fun through(address: String, tailscale: PhoneTailscaleProxy?): PhoneSocket {
        val transport = PinnedTransport(pin(), phone, PinnedTransport.Purpose.Connection, tailscale = tailscale)
        return try {
            ClosingSocket(transport.socket(address), transport)
        } catch (error: Throwable) {
            transport.close()
            if (transport.pinRejected) throw PhoneError.WrongMac
            throw error
        }
    }

    private class ClosingSocket(private val inner: PhoneSocket, private val transport: PinnedTransport) : PhoneSocket by inner {
        override fun cancel(code: Int) { inner.cancel(code); transport.close() }
    }
}

/**
 * The phone's connection to its computer, ported from the iPhone's `ReadOnlySession`: the hello and welcome, replay and
 * catch-up, frame parts, pings and the silence watch, dial rounds with backoff, the reach states, frames decoded off the
 * session's thread, and the ledger of changes shown at the tap.
 *
 * Every member is used on `scope`'s one thread (the main thread in the app), as the iPhone's session is main-actor bound.
 * `now` is a monotonic clock in milliseconds, the one the deadlines use; `wall` is the time of day the words show.
 */
class PhoneSession(
    mac: JoinedMac,
    private val dialer: PhoneDialer,
    private val scope: CoroutineScope,
    private val appVersion: String? = null,
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
    private val wall: () -> Long = System::currentTimeMillis,
    private val random: () -> Double = { Random.nextDouble(1.0, 1.25) },
    private val decoding: CoroutineDispatcher = Dispatchers.Default,
    /** The made-up computer the first screen offers (`PhoneSampleHome`): its connection is answered on this phone. */
    private val sampleHome: PhoneSampleHome? = null,
    /** The phone's own Tailscale device, which a dial round tries after the direct addresses (`PhoneTailscaleRoutePolicy`). */
    private val tailscale: PhoneTailscaleRoute? = null,
) {
    /** Whether this is the sample rather than a joined computer. */
    val isSample: Boolean get() = sampleHome != null

    private val _mac = MutableStateFlow(mac)
    val mac: StateFlow<JoinedMac> = _mac.asStateFlow()
    /** Called whenever the saved computer changes: its name, addresses or home number. */
    var onMacChanged: ((JoinedMac) -> Unit)? = null
    /** Called once the computer removed this phone. */
    var onRemoved: (() -> Unit)? = null
    /** Called when the computer says its Secrets changed (`inf:secrets:changed`) and each time it comes back in reach. */
    var onSecretsChanged: (() -> Unit)? = null
    private val _homeLost = MutableStateFlow(false)
    /**
     * A whole round failed to reach the home, and it has not answered since. A reopen says it is reaching again without
     * the home answering, so what rests on the home being out of reach, Take over among it, stays until the home is in
     * reach again. A deliberate stop lost nothing, so it never sets this.
     */
    val homeLost: StateFlow<Boolean> = _homeLost.asStateFlow()

    private val _overTailscale = MutableStateFlow(false)
    /** Whether the connection in use goes through the phone's own Tailscale device, which the reach words name. */
    val overTailscale: StateFlow<Boolean> = _overTailscale.asStateFlow()
    private val _homeTakesTailscale = MutableStateFlow(false)
    /** Whether the computer takes the phone's Tailscale reading (`phone-tailscale`), as its last welcome said. */
    val homeTakesTailscale: StateFlow<Boolean> = _homeTakesTailscale.asStateFlow()

    private val _reach = MutableStateFlow(PhoneReach.Reaching)
    /** The words the reach line says; In reach stays until the computer was last heard `PATIENCE` ago. */
    val reach: StateFlow<PhoneReach> = _reach.asStateFlow()
    private var contact = PhoneReach.Lost
    private val _catchingUp = MutableStateFlow<PhoneCatchUp?>(null)
    val catchingUp: StateFlow<PhoneCatchUp?> = _catchingUp.asStateFlow()
    private val _heardAt = MutableStateFlow<Long?>(null)
    /** When the computer was last heard, by the time of day, for "since" on the out of reach line. */
    val heardAt: StateFlow<Long?> = _heardAt.asStateFlow()
    private val _access = MutableStateFlow("read")
    val access: StateFlow<String> = _access.asStateFlow()

    private val _cards = MutableStateFlow<List<PhoneCard>>(emptyList())
    /** The computer's cards with the person's pending changes folded over them. */
    val cards: StateFlow<List<PhoneCard>> = _cards.asStateFlow()
    private val _threads = MutableStateFlow<Map<String, JsonElement>>(emptyMap())
    val threads: StateFlow<Map<String, JsonElement>> = _threads.asStateFlow()
    private val _changeNotice = MutableStateFlow<PhoneChangeNotice?>(null)
    /** Why a change shown at the tap was taken back; the screen clears it once shown (`noticeShown`). */
    val changeNotice: StateFlow<PhoneChangeNotice?> = _changeNotice.asStateFlow()
    private val _notice = MutableStateFlow<PhoneNotice?>(null)
    /**
     * The newest card that arrived while the app was open and is still unread, which the in-app notice names until the
     * card is shown on Home, the notice is opened or dismissed, or the connection stops (the iPhone's `notice`).
     */
    val notice: StateFlow<PhoneNotice?> = _notice.asStateFlow()
    /** Each card the phone has heard of, by id, and whether it waited on its author then. */
    private var notified: Map<String, Boolean> = emptyMap()
    /** Cards that waited on the author's answer, so one that comes back is that answer, not a new card. */
    private var awaited: Set<String> = emptySet()
    /** The first cards read since the phone joined or the computer reloaded were learned, not announced. */
    private var primed = false
    private val _firstmateBusy = MutableStateFlow(false)
    val firstmateBusy: StateFlow<Boolean> = _firstmateBusy.asStateFlow()
    private val _firstmateObserved = MutableStateFlow(false)
    /**
     * Whether this connection has heard the first mate's activity: the computer's busy read, a numbered
     * `firstmate_state` or a replay's busy. Until it has, the scene says Activity unknown rather than guess idle, as the
     * iPhone's `firstmateObserved` does; an older computer that sends neither keeps it unknown.
     */
    val firstmateObserved: StateFlow<Boolean> = _firstmateObserved.asStateFlow()
    private val _computers = MutableStateFlow<List<PhoneComputerPresence>>(emptyList())
    /** The joined home's computers and whether each is in reach, read where the home offers scene observations. */
    val computers: StateFlow<List<PhoneComputerPresence>> = _computers.asStateFlow()
    private val _sceneSignals = MutableSharedFlow<PhoneSceneSignal>(extraBufferCapacity = 64)
    /** Effects the crew scene plays, heard live while in reach; a replay while reconnecting sends none. */
    val sceneSignals: SharedFlow<PhoneSceneSignal> = _sceneSignals.asSharedFlow()
    private val _emotes = MutableSharedFlow<String>(extraBufferCapacity = 16)
    /** The emotes the computer's first mate plays (a `firstmate_emote`), heard live; a replay is not a reaction now. */
    val emotes: SharedFlow<String> = _emotes.asSharedFlow()
    /**
     * The board as Tasks, Activity and the focus read it, in the phone's words, decoded off the session's thread
     * (`PhoneFrame`), with each start, ending and stop the person made drawn on its row at the tap.
     */
    private val _taskBoard = MutableStateFlow<PhoneBoard?>(null)
    val taskBoard: StateFlow<PhoneBoard?> = _taskBoard.asStateFlow()
    private var syncedBoard: PhoneBoard? = null
    private val _intents = MutableStateFlow<List<PhoneIntent>>(emptyList())
    /** The person's changes still waiting on the computer, which the task record draws over its own read. */
    val intents: StateFlow<List<PhoneIntent>> = _intents.asStateFlow()
    private val _feed = MutableStateFlow<JsonElement?>(null)
    val feed: StateFlow<JsonElement?> = _feed.asStateFlow()
    private val _lastTurn = MutableStateFlow<JsonElement?>(null)
    /** The computer's last turn, with each message this phone is taking back marked taken back at the tap. */
    val lastTurn: StateFlow<JsonElement?> = _lastTurn.asStateFlow()
    private var syncedTurn: JsonElement? = null
    private val _pastCards = MutableStateFlow<List<PhoneCard>>(emptyList())
    /** Closed cards the computer opened again, newest first, each as its last read gave it (the iPhone's `pastCards`). */
    val pastCards: StateFlow<List<PhoneCard>> = _pastCards.asStateFlow()
    private val strip = PhoneSessionStrip(scope, { contact }, { generation }, { channel, args -> read(channel, args) })
    /**
     * INF-6366, the iPhone's `stripRounds`: the message area's rounds, newest first, from the conversation's newest page
     * with each message's reply taken from the last turn (`PhoneConversation.strip`); the last turn's two messages alone
     * before the first read and while the computer cannot answer it.
     */
    val stripRounds: StateFlow<List<PhoneConversationRound>> = strip.stripRounds
    /** The iPhone's `conversationRevision`: moves only when the strip reads a newest page unlike the one it held, so an open Conversation reads again. */
    val conversationRevision: StateFlow<Int> = strip.conversationRevision
    private val _shownCard = MutableStateFlow<PhoneShown?>(null)
    /** A card another screen showed, which Home turns to; each show is its own value, so the same card shows again. */
    val shownCard: StateFlow<PhoneShown?> = _shownCard.asStateFlow()
    private var shows = 0L
    private val _taps = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
    /** The one soft tap, on the iPhone's moments: a footer choice or reply the computer accepted, and a return after the words said out of reach. */
    val taps: SharedFlow<Unit> = _taps.asSharedFlow()

    /** Each open card's unsent answers, words and notes, shared through a computer that keeps drafts. */
    val drafts = PhoneCardDrafts(
        send = { card, draft -> change(PhoneCardRequest.`draft`, listOf(JsonPrimitive(card), draft)) },
        canSend = { canChange },
        later = { action -> val job = scope.launch { delay(PhoneContract.draftQuietMs.toLong()); action() }; PhoneDraftTimer { job.cancel() } },
        scope = scope,
    )

    /** What the computer's welcome said it takes; each is a contract change name or folded into a major. */
    var homeReadsSkips = false; private set
    private val _homeTakesPushes = MutableStateFlow<Boolean?>(null)
    /**
     * Whether the computer takes this phone's card alert registration: its welcome lists `phone-push-fcm`. Null before
     * the first welcome; false names the computer for an update in Settings (docs/android.md, "Card alerts").
     */
    val homeTakesPushes: StateFlow<Boolean?> = _homeTakesPushes.asStateFlow()
    /** The computer's welcome lists `phone-push-withdraw`, so the registration says this phone takes withdrawals. */
    var homeTakesWithdrawals = false; private set
    /** Called each time the computer comes in reach, once its first reads answered. */
    var onReached: (() -> Unit)? = null
    var cardNotes = false; private set
    private var homeKeepsDrafts = false
    /** The computer's contract major is below this phone's, so a reads-only phone names the computer as the side to update. */
    private var olderComputer = false
    private var homeHearsShown = false
    private var homeLeavesClosed = false
    /** Tasks showed Done, a search or a tag on this connection, so every board read brings the closed rows too. */
    private var closedRowsWanted = false
    /** The computer hears a phone's plain words while it only reads (`messages-while-reading`, folded into major 16). */
    private var homeHearsWhileReading = false
    private var homeHoldsTranscripts = false
    private var sceneObservations = false
    private val _crewGrouping = MutableStateFlow("computer")
    /**
     * How the computer's crew animation groups the crew (`crew-grouping`, docs/android.md, "The crew scene"): `project`
     * seats each project's crew together, as the computer's own Appearance chose.
     */
    val crewGrouping: StateFlow<String> = _crewGrouping.asStateFlow()
    private val _homeGroupsCrew = MutableStateFlow(false)
    /** The computer reads and sets the grouping, so the phone's Appearance offers its switch. */
    val homeGroupsCrew: StateFlow<Boolean> = _homeGroupsCrew.asStateFlow()
    /** The computer takes the scene's settled level: it lists the Android device kinds and the event's change. */
    private var homeTakesSceneLevel = false
    private val usageWaiting = PhoneDiagnosticsQueue()

    val canChange: Boolean get() = contact == PhoneReach.InReach && _access.value == "full"
    /** Whether the revert icon and Edit may stand beside the newest message now. */
    val canTakeBack: Boolean get() = _homeTakesBack.value && canChange
    /** Reading only, the message box still sends words alone to a computer that hears them. */
    private val messagesWhileReading: Boolean get() = contact == PhoneReach.InReach && _access.value != "full" && homeHearsWhileReading
    private val _canMessage = MutableStateFlow(false)
    /** Whether the message box sends: everything while changes are on, plain words while the computer hears them reading only. */
    val canMessage: StateFlow<Boolean> = _canMessage.asStateFlow()

    private val _changesOff = MutableStateFlow<String?>(PhoneMessages.`phoneSessionOutOfReach`())
    /** `changeRefusal` as it changes, for screens that turn their controls off with it. */
    val changesOff: StateFlow<String?> = _changesOff.asStateFlow()
    private val _messageLine = MutableStateFlow<String?>(null)
    /** The line under the message box while reading only and the computer still hears this phone's words: that it does, naming the side to update. */
    val messageLine: StateFlow<String?> = _messageLine.asStateFlow()
    private val _homeTakesPictureSets = MutableStateFlow(false)
    /** The computer takes a message's pictures up to a whole set's size (`message-picture-sets`), not one each. */
    val homeTakesPictureSets: StateFlow<Boolean> = _homeTakesPictureSets.asStateFlow()
    private val _homeTakesBack = MutableStateFlow(false)
    /**
     * The computer takes back the person's newest message (`take-back-message`), so the strip offers the revert icon
     * and Edit while changes are on (docs/android.md, "The message box and the Conversation").
     */
    val homeTakesBack: StateFlow<Boolean> = _homeTakesBack.asStateFlow()
    private val _homeTakesChoiceAttachments = MutableStateFlow(false)
    /**
     * The computer takes a card button's press carrying the field's photos and queued notes (`choice-attachments`); one
     * without it refuses such a press, so the buttons wait while either waits (`PhoneChoiceCarry`).
     */
    val homeTakesChoiceAttachments: StateFlow<Boolean> = _homeTakesChoiceAttachments.asStateFlow()
    private val _homeWorksOwnThemes = MutableStateFlow(false)
    /** The computer works out the person's own themes for the phone (`own-themes-worked`). */
    val homeWorksOwnThemes: StateFlow<Boolean> = _homeWorksOwnThemes.asStateFlow()

    /**
     * A sign-in page the computer would open for its view, heard live, and a sign-in there that stopped waiting, heard
     * live or replayed (docs/android.md, "Google in Settings").
     */
    var onSignInPage: ((PhoneSignInPage) -> Unit)? = null
    var onSignInEnded: ((String) -> Unit)? = null
    /** The computer takes a sign-in's return from this phone (`sign-in-return`), said in its welcome or folded into major 16. */
    var homeTakesSignInReturn = false; private set

    /**
     * A sign-in waits on the browser, which opens over the app and so sends it away: the connection stays while it
     * waits, so the browser's return reaches the computer, and the away wait starts once it ends (docs/android.md, "Google in Settings").
     */
    var holdsWhileAway = false
        set(value) {
            field = value
            if (!value && awayHeld) { awayHeld = false; away() }
        }
    private var awayHeld = false

    private val update = PhoneSessionHomeUpdate(scope, { contact }, { _access.value }, { _mac.value.name }, { ask(it) })
    /**
     * The computer answers its own update's requests (`home-update`), said in its welcome or implied by the major that
     * folded it in; `homeUpdate` is its last answer (docs/android.md, "Updating the computer").
     */
    val homeUpdates: Boolean get() = update.homeUpdates
    val homeUpdate: StateFlow<PhoneHomeUpdate?> = update.homeUpdate
    /**
     * The connection ended just as the computer was about to restart for its update: the line says Restarting, never
     * Out of reach, and after `PhoneHomeUpdate.RESTART_PATIENCE_MS` says it has not come back. It never claims the update worked.
     */
    val homeRestarting: StateFlow<Boolean> = update.homeRestarting
    val homeNotBack: StateFlow<Boolean> = update.homeNotBack
    /** The line under the message box about the computer's update, naming it; null when there is nothing to say. */
    val homeUpdateLine: StateFlow<String?> = update.homeUpdateLine
    /**
     * The phone reads the update again every few seconds only while it moves on by itself, or while the versions
     * differ, when bringing the computer up to date is the way back to changes.
     */
    val homeUpdatePolls: StateFlow<Boolean> = update.homeUpdatePolls

    private fun refreshChangesOff() {
        _changesOff.value = changeRefusal
        _canMessage.value = canChange || messagesWhileReading
        _messageLine.value = if (!messagesWhileReading) null
            else if (olderComputer) PhoneMessages.`phoneSessionHearsComputer`() else PhoneMessages.`phoneSessionHearsThisPhone`()
    }

    /** The words a refused change says: changes are off while the computer is out of reach or lets this phone only read. */
    val changeRefusal: String?
        get() = when {
            contact != PhoneReach.InReach -> PhoneMessages.`phoneSessionOutOfReach`()
            _access.value != "full" -> if (olderComputer) PhoneMessages.`phoneSessionUpdateComputer`() else PhoneMessages.`phoneSessionUpdatePhone`()
            else -> null
        }

    private val ledger = PhoneIntentLedger()

    /**
     * What each change cleared at the tap, by intent: a lost result keeps it until the snapshot after reconnecting
     * settles the change, which takes it back with its words only when it contradicts it (the iPhone's `restorers`).
     */
    private val restorers = mutableMapOf<Int, () -> Unit>()
    private var syncedCards: List<PhoneCard> = emptyList()
    private var syncedThreads: Map<String, JsonElement> = emptyMap()
    /**
     * Sightings the computer did not take, sent again the next time it comes back in reach (INF-7399), as the iPhone's
     * `owedSightings`: without them a card the person read stayed new on the phone.
     */
    private val owedSightings = mutableSetOf<PhoneIntent.Kind.Seen>()
    private var welcomes = 0
    private var welcomeSeq = 0
    private var epoch: String? = null
    private var sequence = 0
    private var nextId = 0
    private val pending = mutableMapOf<Int, String>()
    private val waitingSince = mutableMapOf<Int, Long>()
    private val dirty = mutableSetOf<String>()
    private val ready = mutableSetOf<String>()
    private val owed = mutableSetOf<String>()
    private val calls = mutableMapOf<Int, Pair<Boolean, CancellableContinuation<JsonElement>>>()
    private var refused = 0
    private var removed = false
    private var generation = 0
    private var loop: Job? = null
    private var socket: PhoneSocket? = null
    private var serving: String? = null
    private var heard: Long? = null
    private var framed: Long? = null
    private var pongsHeard = 0
    private var reachTimer: Job? = null
    private var caughtUp = false
    private var missed = false
    private var reaches = 0
    private val _reachCount = MutableStateFlow(0)

    /**
     * How many times contact came In reach, a redial the words never showed included: what the iPhone's rows key their
     * reads again on (`session.contact`), since the words stay In reach through a quick reconnect.
     */
    val reachCount: StateFlow<Int> = _reachCount.asStateFlow()
    private val reachWaiters = mutableListOf<CompletableDeferred<Unit>>()

    private val _servesPanels = MutableStateFlow(false)

    /**
     * The computer serves its panels to a phone (`panels-on-the-phone`), said in its welcome or folded into major 16; an
     * older computer shows no panel here (docs/android.md, "Panels").
     */
    val servesPanels: StateFlow<Boolean> = _servesPanels.asStateFlow()

    /** The computer also serves the app's own panels it shows (`app-panels-on-the-phone`); an older one answers only the captain's. */
    var servesAppPanels = false
        private set

    /**
     * The panels' cards on Home, held on this phone only and never told to the computer. They live with the session, not
     * the window, so a window made again for a new appearance or a turn keeps them, as the iPhone's single window does.
     */
    val panelCards = PhonePanelCards()

    /**
     * A panel's page is handed its granted settings: the computer takes a panel's change from a view
     * (`panel-settings-from-a-view`) and its welcome gave this phone changes. Set at each welcome only, so a drop keeps the
     * grant, and a press meanwhile fails as any change does out of reach.
     */
    var panelChangesOn = false
        private set

    /** Hears [panelChangesOn] change, so each panel's page is mounted again with its grant or without it. */
    var onPanelGrant: (() -> Unit)? = null

    /**
     * The pushes a panel's page hears (`PhonePanelRequest.pushes`), in order: each live one alone, and a welcome's replayed
     * ones together once the replay is read.
     */
    var onPanelPush: ((List<PhonePanelPush>) -> Unit)? = null

    /** A welcome reloaded what the phone held: every panel read runs again once the phone is back in reach. */
    var onPanelResync: (() -> Unit)? = null

    /** The card bodies that read live ([hearReads]), each with the push and reload it hears. */
    private val readPages = mutableMapOf<Any, Pair<(PhonePanelPush) -> Unit, () -> Unit>>()

    /**
     * A card's body that reads live hears each push a panel's page hears, as it arrives, a replayed one included, and each
     * reload once the phone is back in reach, until [stopHearingReads] with the returned handle.
     */
    fun hearReads(push: (PhonePanelPush) -> Unit, resync: () -> Unit): Any = Any().also { readPages[it] = push to resync }

    fun stopHearingReads(handle: Any) { readPages.remove(handle) }

    /**
     * A welcome reloaded what the phone held, and the pages hear it once the phone is back in reach: a page's store
     * catch-up lists its slice over `inf:plugins:db`, which is sent once and refused until then.
     */
    private var resyncOnReach = false
    private var helloSent: Long? = null
    private var held: HeldCatchUp? = null
    private var pause: CompletableDeferred<Unit>? = null
    private var woken = false
    private var checking: PhoneSocket? = null
    private var cutting: Cut? = null
    private var leave: CompletableDeferred<Unit>? = null
    private var leaveStarted: Long? = null
    private var awayEnd: Job? = null

    /** Why the last connection that opened ended, for the tests. */
    enum class Cut { Unanswered, Quiet, Failed }
    var lastCut: Cut? = null; private set

    private class HeldCatchUp(val cards: List<PhoneCard>, var boardSeq: Int) {
        var cardsChanged = false
        var busy: Boolean? = null
        var computers: List<PhoneComputerPresence>? = null
        /** Board deltas not yet applied: a run on one base folds with one sort (`PhoneBoard.applying(run)`). */
        val deltas = mutableListOf<PhoneBoardDelta>()
        /** The replay's panel pushes, which each page then hears in one call. */
        val panelPushes = mutableListOf<PhonePanelPush>()
    }

    private val reachReads: List<String>
        get() = listOf(PhoneContract.cards, PhoneContract.feed, PhoneRequest.`lastTurn`.raw, PhoneRequest.`firstRun`.raw) +
            if (sceneObservations) listOf(PhoneRequest.`conversationState`.raw, PhoneRequest.`computers`.raw) else emptyList()
    private val initialReads: List<String> get() = reachReads + PhoneRequest.`board`.raw

    private val awaitsAnswer: Boolean get() = contact != PhoneReach.InReach || waitingSince.isNotEmpty()

    // MARK: the loop

    /** The app's reopen and a change of network start the loop or, while it runs, look again at once. */
    fun start() {
        awayEnd?.cancel(); awayEnd = null
        awayHeld = false
        if (removed) return
        if (loop != null) { lookAgain(); return }
        generation += 1
        val current = generation
        setContact(PhoneReach.Reaching)
        loop = scope.launch { run(current) }
    }

    /**
     * The app left the screen: the connection stays for `AWAY_KEEP_MS`, so a short trip away comes back in reach on it
     * with what changed meanwhile already read (the iPhone's background time, INF-1528), and then closes as `stop` does.
     * A `start` before then keeps it and checks that it still answers.
     */
    fun away() {
        if (holdsWhileAway) { awayHeld = true; return }
        if (awayEnd != null) return
        awayEnd = scope.launch {
            delay(AWAY_KEEP_MS)
            awayEnd = null
            stop()
        }
    }

    fun stop() {
        awayEnd?.cancel(); awayEnd = null
        awayHeld = false
        showHeld()
        generation += 1
        loop?.cancel(); loop = null
        endPause()
        finishLeave(PhoneError.Unavailable)
        failCalls()
        _notice.value = null
        _access.value = "read"; _firstmateBusy.value = false; _firstmateObserved.value = false; refreshChangesOff()
        socket?.cancel(1001); socket = null; serving = null
        // A deliberate close has nothing to be patient about: a reopen reads Reaching until its dial is in reach.
        heard = null
        setContact(PhoneReach.Lost)
    }


    private fun alive(current: Int) = scope.isActive && !removed && current == generation

    private suspend fun run(current: Int) {
        var attempt = 0
        while (alive(current)) {
            failCalls()
            pending.clear(); waitingSince.clear(); dirty.clear(); ready.clear()
            _catchingUp.value = null
            _access.value = "read"; _firstmateBusy.value = false; _firstmateObserved.value = false; refreshChangesOff()
            // Out of reach stays while later rounds try again on their own; a reopen says it is reaching.
            if (attempt == 0 || woken) setContact(PhoneReach.Reaching)
            woken = false
            val dialed = dial(PhoneAddresses.preferred(_mac.value.addresses), current)
            if (!alive(current)) { dialed?.socket?.cancel(); return }
            if (dialed != null) _overTailscale.value = dialed.overTailscale
            if (dialed != null && serve(dialed.address, dialed.socket, current)) { attempt = 0; continue }
            if (!alive(current)) return
            setContact(PhoneReach.Lost)
            _homeLost.value = true
            finishLeave(PhoneError.Unavailable)
            attempt += 1
            waitBetweenRounds(wait(attempt, random()))
        }
    }

    /**
     * One round: the private network's addresses dial at once, the rest `PRIVATE_LEAD_MS` later, and with Tailscale in
     * this app on, the computer's Tailscale addresses through the device `TAILSCALE_LEAD_MS` later, all within
     * `DIAL_LIMIT_MS`; the first to open wins and the others are closed. Two refusals in a row as a phone it no longer
     * lists (401) mean this phone was removed.
     */
    private suspend fun dial(addresses: List<String>, current: Int): Dialed? {
        sampleHome?.let { return Dialed(it.address, it.connect(), overTailscale = false) }
        val route = tailscale?.takeIf { it.enabled }
        val tailnet = if (route == null) emptyList() else PhoneTailscaleRoutePolicy.tailscaleAddresses(addresses)
        if (addresses.isEmpty()) return null
        val outcome = Channel<Pair<Dialed?, Throwable?>>(Channel.UNLIMITED)
        fun deliver(address: String, through: Boolean, result: Result<PhoneSocket>) {
            val sent = outcome.trySend(result.fold({ Dialed(address, it, through) to null }, { null to it }))
            // The limit may close the channel while this dial was still opening: a socket nobody can receive is closed.
            if (sent.isFailure) result.getOrNull()?.cancel(1001)
        }
        val attempts = addresses.map { address ->
            scope.launch {
                if (!PhoneAddresses.isPrivate(address) && addresses.any(PhoneAddresses::isPrivate)) delay(PRIVATE_LEAD_MS)
                deliver(address, false, runCatching { dialer.open(address) })
            }
        } + if (route == null || tailnet.isEmpty()) emptyList() else listOf(scope.launch {
            delay(PhoneTailscaleRoutePolicy.TAILSCALE_LEAD_MS)
            val proxy = route.proxy(DIAL_LIMIT_MS - PhoneTailscaleRoutePolicy.TAILSCALE_LEAD_MS)
            if (proxy == null) { tailnet.forEach { deliver(it, true, Result.failure(PhoneError.Unavailable)) }; return@launch }
            for (address in tailnet) launch { deliver(address, true, runCatching { dialer.open(address, proxy) }) }
        })
        val limit = scope.launch { delay(DIAL_LIMIT_MS); outcome.close() }
        var left = addresses.size + tailnet.size
        var won: Dialed? = null
        try {
            while (left > 0 && won == null) {
                val (dialed, error) = outcome.receiveCatching().getOrNull() ?: break
                left -= 1
                if (!alive(current)) break
                if (dialed != null) { won = dialed; continue }
                if (error is CancellationException) throw error
                if (recordDialFailure((error as? PhoneDialStatus)?.status)) return null
            }
        } finally {
            limit.cancel()
            attempts.forEach { it.cancel() }
            // A socket that opened after another won is closed, never kept.
            outcome.close()
            while (true) {
                val late = outcome.tryReceive().getOrNull() ?: break
                late.first?.socket?.takeIf { it !== won?.socket }?.cancel(1001)
            }
        }
        return won
    }

    /** The socket a round opened, its address, and whether it goes through the phone's own Tailscale device. */
    private class Dialed(val address: String, val socket: PhoneSocket, val overTailscale: Boolean)

    private fun recordDialFailure(status: Int?): Boolean {
        if (status == 401) refused += 1 else if (status != null) refused = 0
        if (refused < 2) return false
        becomeRemoved()
        return true
    }

    private fun becomeRemoved() {
        removed = true; clearContent(); setContact(PhoneReach.Removed)
        finishLeave(null); onRemoved?.invoke()
    }

    private suspend fun waitBetweenRounds(waitMs: Long) {
        val gate = CompletableDeferred<Unit>()
        pause = gate
        val timer = scope.launch { delay(waitMs); endPause() }
        try { gate.await() } finally { timer.cancel() }
    }

    private fun endPause() {
        val gate = pause; pause = null
        gate?.complete(Unit)
    }

    /** A reopen ends a wait between rounds now, and a kept connection must show it still answers within a ping. */
    private fun lookAgain() {
        if (pause != null) { woken = true; setContact(PhoneReach.Reaching) }
        endPause()
        val socket = socket ?: return
        if (contact != PhoneReach.InReach || checking === socket) return
        checking = socket
        val since = heard ?: now()
        scope.launch {
            // OkHttp pings on its own clock, so a kept connection has its next ping's interval plus the reopen's answer.
            delay(PinnedTransport.PING_EVERY_MS + REOPEN_ANSWER_MS)
            if (this@PhoneSession.socket !== socket || checking !== socket) return@launch
            checking = null
            if ((heard ?: 0) <= since) cut(socket, Cut.Unanswered)
        }
    }

    // MARK: one connection

    /** Greets the opened socket and reads it until it ends; true when the computer was in reach on it. */
    private suspend fun serve(address: String, socket: PhoneSocket, current: Int): Boolean {
        this.socket = socket; serving = address; cutting = null; pongsHeard = socket.pongs
        var reached = false
        val opened = now()
        val watchdog = scope.launch {
            while (isActive) {
                delay(1_000)
                if (this@PhoneSession.socket !== socket) return@launch
                if (socket.pongs != pongsHeard) { pongsHeard = socket.pongs; hear() }
                if (leaveStarted?.let { now() - it > LEAVE_WAIT_MS } == true) { cut(socket, Cut.Quiet); return@launch }
                val since = maxOf(opened, heard ?: opened)
                if (now() - since > if (awaitsAnswer) ANSWER_WAIT_MS else PATIENCE_MS) { cut(socket, Cut.Quiet); return@launch }
                // A computer that answers pings but not a read, while it sends nothing else, is stuck.
                val oldest = waitingSince.values.minOrNull()
                if (oldest != null && now() - oldest > ANSWER_WAIT_MS && now() - maxOf(opened, framed ?: opened) > ANSWER_WAIT_MS) {
                    cut(socket, Cut.Quiet); return@launch
                }
            }
        }
        val parts = PhoneParts()
        var welcomed = false
        try {
            helloSent = now()
            send(hello(), socket)
            while (true) {
                val text = socket.receive()
                if (current != generation) break
                // Each part of a long frame is the computer sending, heard as it arrives; a welcome is heard only once
                // it is this phone's home, so neither are its parts.
                val whole = parts.read(text)
                if (whole == null) {
                    if (welcomed) { hear(); framed = now() }
                    continue
                }
                val frame = PhoneFrame.decode(whole, pending.toMap(), decoding, _mac.value.name)
                if (current != generation) break
                receive(frame, socket)
                if (frame.kind == "welcome") welcomed = true
                if (current != generation || removed) break
                if (contact == PhoneReach.InReach) { refused = 0; reached = true }
            }
        } catch (error: Throwable) {
            if (error is CancellationException && current != generation) { socket.cancel(1001); throw error }
            if (current == generation) {
                lastCut = cutting ?: Cut.Failed; cutting = null
                if (socket.closeCode == 4401) becomeRemoved() else finishLeave(PhoneError.Unavailable)
            }
        } finally {
            watchdog.cancel()
        }
        if (current == generation) showHeld()
        owed += pending.values
        failCalls(); _firstmateBusy.value = false; _firstmateObserved.value = false
        socket.cancel(1001)
        if (current != generation) return reached
        this.socket = null; serving = null; checking = null
        return reached
    }

    private fun hello(): JsonObject {
        val fields = mutableMapOf<String, JsonElement>(
            "t" to JsonPrimitive("hello"),
            "protocolVersion" to JsonPrimitive(PhoneContract.version),
            "as" to JsonPrimitive("view"),
            "viewFloor" to JsonPrimitive(PhoneContract.viewFloor),
            "system" to JsonPrimitive(PinnedTransport.SYSTEM),
            "spellings" to JsonArray(listOf(JsonPrimitive("inf"))),
            "changes" to JsonArray(HELLO_CHANGES.map(::JsonPrimitive)),
        )
        epoch?.let { fields["cursor"] = PhoneJson.obj("epoch" to JsonPrimitive(it), "seq" to JsonPrimitive(sequence)) }
        appVersion?.let { fields["appVersion"] = JsonPrimitive(it) }
        return JsonObject(fields)
    }

    private fun cut(socket: PhoneSocket, why: Cut) {
        if (this.socket !== socket) return
        // The first reason holds: cancelling fails every read still out, which is not why it was cut.
        if (cutting == null) cutting = why
        socket.cancel(1001)
    }

    /** Anything from the computer: a frame or a pong. */
    private fun hear() {
        heard = now(); _heardAt.value = wall()
        settleReach()
    }

    private fun setContact(value: PhoneReach) {
        val was = contact
        contact = value
        if (value == PhoneReach.InReach || value == PhoneReach.Removed) _homeLost.value = false
        refreshChangesOff()
        settleReach()
        if (value != was) update.noteHomeContact(was)
    }

    /** Reads the computer's own update; a computer that does not answer it leaves nothing to read. */
    suspend fun readHomeUpdate() = update.readHomeUpdate()

    /** Update: the computer saves its crew's work and installs the offered version, as its own Version row does. */
    suspend fun installHomeUpdate() = update.installHomeUpdate()

    /** Update later: the computer keeps its version, as its own update notice's button does. */
    suspend fun laterHomeUpdate() = update.laterHomeUpdate()

    /** The words follow `contact`, except that In reach stays until the computer was last heard `PATIENCE_MS` ago. */
    private fun settleReach() {
        reachTimer?.cancel(); reachTimer = null
        val shown = _reach.value
        val lastHeard = heard
        if (shown == PhoneReach.InReach && contact != PhoneReach.InReach && contact != PhoneReach.Removed && lastHeard != null) {
            val due = lastHeard + PATIENCE_MS
            if (now() < due) {
                reachTimer = scope.launch { delay(due - now()); settleReach() }
                return
            }
        }
        // Once the words left In reach, a catch-up is named until what was missed is read; a redial they never showed stays In reach.
        val target = if (_catchingUp.value != null && shown != PhoneReach.InReach &&
            (contact == PhoneReach.InReach || contact == PhoneReach.Reaching)
        ) PhoneReach.CatchingUp else contact
        if (shown == target) return
        _reach.value = target
        // Only Out of reach said while the phone keeps trying makes the next In reach a return.
        if (target == PhoneReach.Lost && loop != null) missed = true
    }

    private suspend fun receive(decoded: PhoneFrame, socket: PhoneSocket) {
        val frame = decoded.frame
        val kind = decoded.kind ?: throw PhoneError.InvalidReply
        // A welcome is heard only once it is this phone's home: a home it refuses never keeps the words at In reach.
        if (kind != "welcome") { hear(); framed = now() }
        // A held catch-up covers only the run of replayed pushes; anything else shows it first.
        if (kind != "push") showHeld()
        when (kind) {
            "welcome" -> welcome(frame, socket)
            "push" -> push(decoded, socket)
            "result" -> result(decoded, socket)
            "live" -> when (frame["channel"].text) {
                "inf:cards:draft" -> frame["payload"]?.let(PhoneCardDraft::read)?.let(drafts::heard)
                // The computers that keep a copy, and the routes, as the home now lists them.
                PhoneStandbyContract.routes -> PhoneTakeOver.routed(_mac.value, frame["payload"])?.let(::updateMac)
            }
            "unpaired" -> {
                // The computer waits for the phone to close: a close that arrives while a read is being sent is lost.
                becomeRemoved()
                socket.cancel(1000)
            }
            // Later frame kinds do not widen what this phone sends.
            else -> {}
        }
    }

    private suspend fun welcome(frame: JsonObject, socket: PhoneSocket) {
        val epoch = frame["epoch"].text
        val seq = frame["seq"].whole
        val catchUp = frame["catchUp"].text
        if (epoch.isNullOrEmpty() || seq == null || seq < 0 || catchUp !in setOf("replay", "reload")) throw PhoneError.InvalidReply
        // A home a move left behind is never this phone's home again.
        val number = frame["homeNumber"].whole
        val known = _mac.value.homeNumber
        if (known != null && (number == null || number < known)) throw PhoneError.WrongMac
        // A second first mate that says the same number after another takeover is refused too.
        if (PhoneTakeOver.secondHome(frame, _mac.value)) throw PhoneError.WrongMac
        hear(); framed = now()
        PhoneTakeOver.welcomed(_mac.value, frame)?.let(::updateMac)
        if (number != null && number != known) updateMac(_mac.value.copy(homeNumber = number))
        if (catchUp == "reload") { sequence = seq; caughtUp = false; owed.clear(); unprime() }
        _access.value = if (frame["access"].text == "full") "full" else "read"
        this.epoch = epoch
        welcomeSeq = seq
        if (catchUp == "replay" && seq > sequence) held = HeldCatchUp(syncedCards, syncedBoard?.seq ?: -1)
        welcomes += 1
        refused = 0
        frame["name"].text?.takeIf { it.isNotEmpty() }?.let { if (it != _mac.value.name) updateMac(_mac.value.copy(name = it)) }
        frame["addresses"]?.list?.mapNotNull { it.text }?.let { alternatives ->
            // Metadata belongs to this pinned, authenticated socket, never to discovery; old fallbacks are kept.
            val refreshed = PhoneAddresses.preferred(alternatives + _mac.value.addresses).take(25)
            if (refreshed.isNotEmpty() && refreshed != _mac.value.addresses) updateMac(_mac.value.copy(addresses = refreshed))
        }
        // A home lists the names an older build may know in `changes` and every later one in `laterChanges`
        // (docs/contract.md, "Two lists of names"); a feature waiting for a name finds it in either.
        val changes = (frame["changes"].list + frame["laterChanges"].list).mapNotNull { it.text }.toSet()
        val major = frame["protocolVersion"].text?.substringBefore('.')?.toIntOrNull() ?: 0
        olderComputer = major in 1 until (PhoneContract.version.substringBefore('.').toIntOrNull() ?: 0)
        refreshChangesOff()
        val folded = major >= PhoneContract.foldedInto16Since
        sceneObservations = major >= PhoneContract.sceneObservationsSince || PhoneContract.sceneObservations in changes
        cardNotes = folded || PhoneContract.cardAnnotations in changes
        homeLeavesClosed = folded || PhoneContract.boardWithoutClosed in changes
        closedRowsWanted = false
        homeHearsWhileReading = folded || PhoneContract.messagesWhileReading in changes
        homeHoldsTranscripts = PhoneContract.crewmateTranscriptHeld in changes
        homeReadsSkips = PhoneContract.cardAnswerSkipped in changes
        homeKeepsDrafts = PhoneContract.cardDrafts in changes
        homeHearsShown = PhoneContract.catchUpShown in changes
        homeTakesSceneLevel = PhoneContract.androidSystem in changes && PhoneContract.phoneSceneLevel in changes
        _homeGroupsCrew.value = PhoneContract.crewGrouping in changes
        if (!_homeGroupsCrew.value) _crewGrouping.value = "computer"
        _homeTakesTailscale.value = PhoneContract.phoneTailscale in changes
        _homeTakesPictureSets.value = PhoneContract.pictureSets in changes
        _homeTakesBack.value = PhoneContract.takeBackMessage in changes
        _homeTakesChoiceAttachments.value = PhoneContract.choiceAttachments in changes
        _homeWorksOwnThemes.value = PhoneContract.ownThemesWorked in changes
        _servesPanels.value = folded || PhonePanelRequest.change in changes
        servesAppPanels = _servesPanels.value && PhonePanelRequest.appPanelsChange in changes
        val grants = _servesPanels.value && PhonePanelRequest.settingsChange in changes && _access.value == "full"
        if (grants != panelChangesOn) { panelChangesOn = grants; onPanelGrant?.invoke() }
        if (catchUp == "reload") resyncOnReach = true
        homeTakesSignInReturn = folded || PhoneGoogleWords.signInReturn in changes
        update.welcomed(frame["protocolVersion"].text, changes)
        _homeTakesPushes.value = PhoneContract.phonePushFcm in changes
        homeTakesWithdrawals = PhoneContract.phonePushWithdraw in changes
        setContact(PhoneReach.Reaching)
        // A replay brings every push the phone missed, so what it holds is current once the replay is read; only reads a
        // cut left unanswered go again, unawaited. A change whose result was lost still waits on the full reads.
        val lost = ledger.intents.any { it.state is PhoneIntent.State.Unknown }
        val named = reaches > 0
        if (catchUp == "replay" && caughtUp && !lost) {
            _catchingUp.value = if (named && seq > sequence) PhoneCatchUp.Replay else null
            ready += initialReads
            markReady(PhoneContract.cards)
            for (channel in owed.sorted()) {
                if (this.socket !== socket) return
                refresh(channel, socket)
            }
            return
        }
        _catchingUp.value = if (named) PhoneCatchUp.Reload else null
        settleReach()
        for (channel in initialReads) {
            if (this.socket !== socket) return
            refresh(channel, socket)
        }
    }

    private suspend fun push(decoded: PhoneFrame, socket: PhoneSocket) {
        val frame = decoded.frame
        val seq = frame["seq"].whole
        if (epoch == null || seq == null) throw PhoneError.InvalidReply
        if (seq <= sequence) return
        if (seq != sequence + 1) { epoch = null; throw PhoneError.InvalidReply }
        sequence = seq
        val replayed = seq <= welcomeSeq
        if (!replayed) showHeld()
        val holding = held != null
        val channel = frame["channel"].text
        val payload = frame["payload"]
        try {
            when {
                channel == "inf:cards" && payload != null -> {
                    syncedCards = decoded.cards()
                    if (holding) { held?.cardsChanged = true; saw(PhoneSnapshot.Cards(syncedCards), show = false) }
                    else {
                        drafts.cards(syncedCards).also { if (it) readDrafts() }
                        observeCards(syncedCards)
                        saw(PhoneSnapshot.Cards(syncedCards))
                        if (!replayed) supersede(PhoneContract.cards)
                    }
                }
                channel == "inf:tasks" && payload != null -> {
                    val board = decoded.board()
                    syncedBoard = board
                    if (holding) { held?.deltas?.clear(); held?.boardSeq = board.seq }
                    saw(PhoneSnapshot.Board(board), show = !holding)
                    if (!replayed && !holding) supersede(PhoneRequest.`board`.raw)
                }
                // A delta folds onto the board held, as on the Mac; a full read is the contract's resync path for a delta
                // with no base to apply to.
                channel == "inf:tasks:delta" && payload != null -> {
                    val delta = decoded.delta()
                    val catchUp = held
                    if (catchUp != null) {
                        when {
                            // Older than the board held, as `applying` passes it over.
                            delta.seq <= catchUp.boardSeq -> {}
                            syncedBoard != null && delta.baseSeq == catchUp.boardSeq -> {
                                catchUp.deltas += delta; catchUp.boardSeq = delta.seq
                                // A change waiting on the computer sees every board, as it does one push at a time.
                                if (ledger.intents.isNotEmpty()) foldHeldBoard()
                            }
                            else -> { foldHeldBoard(); refresh(PhoneRequest.`board`.raw, socket) }
                        }
                    } else {
                        val base = syncedBoard
                        val next = base?.applying(delta)
                        if (next == null) refresh(PhoneRequest.`board`.raw, socket)
                        else if (next.seq != base.seq) {
                            syncedBoard = next; saw(PhoneSnapshot.Board(next))
                            if (!replayed) supersede(PhoneRequest.`board`.raw)
                        }
                    }
                }
                channel == "inf:cards:thread" && payload != null -> payload["cardId"].text?.let { id ->
                    syncedThreads = syncedThreads + (id to payload)
                    saw(PhoneSnapshot.Thread(id, payload), show = !holding)
                }
                channel == "inf:event" && payload != null -> event(payload, replayed, holding, socket)
                // A page opens only as it is asked; an ending still ends the wait after a reconnect.
                channel == "inf:app:sign-in-page" && !replayed -> PhoneSignInPage.read(payload)?.let { onSignInPage?.invoke(it) }
                channel == "inf:app:sign-in-ended" -> payload["id"].text?.let { onSignInEnded?.invoke(it) }
                channel == "inf:secrets:changed" -> onSecretsChanged?.invoke()
                channel == "inf:computers:presence" && sceneObservations -> PhoneComputerPresence.list(payload)?.let { list ->
                    if (holding) held?.computers = list else _computers.value = list
                    if (!replayed && !holding) supersede(PhoneRequest.`computers`.raw)
                }
            }
            // The look, pushed whole whenever a screen changes it; a computer that lists the change always names its grouping's absence.
            if (_homeGroupsCrew.value && channel == "inf:shell:preferences") (payload["appearance"] as? JsonObject)?.let { look ->
                _crewGrouping.value = look["crewGrouping"].text ?: "computer"
            }
            if ((onPanelPush != null || readPages.isNotEmpty()) && _servesPanels.value && channel != null &&
                channel in PhonePanelRequest.pushes && payload != null
            ) {
                val push = PhonePanelPush(channel, payload)
                // Each panel's reads then run once for the whole replay rather than once a push.
                val catchUp = held
                if (catchUp != null) catchUp.panelPushes += push else onPanelPush?.invoke(listOf(push))
                for ((page, _) in readPages.values.toList()) page(push)
            }
        } finally {
            if (seq >= welcomeSeq) { showHeld(); settleCatchUp() }
        }
    }

    private suspend fun event(event: JsonElement, replayed: Boolean, holding: Boolean, socket: PhoneSocket) {
        val type = event["type"].text ?: return
        if (type == "firstmate_state") event["busy"].bool?.let { busy ->
            if (holding) held?.busy = busy else { _firstmateBusy.value = busy; _firstmateObserved.value = true }
            if (sceneObservations) supersede(PhoneRequest.`conversationState`.raw)
        }
        if (contact == PhoneReach.InReach && !replayed) {
            PhoneSceneSignal.read(event)?.let { _sceneSignals.tryEmit(it) }
            if (type == "firstmate_emote") event["emote"].text?.let { _emotes.tryEmit(it) }
        }
        if (type == "user_turn" || type == "firstmate_reply") refresh(PhoneRequest.`lastTurn`.raw, socket)
        if (type == "open_card_shown" && !replayed) event["cardId"].text?.let(::show)
        // A closed card is read first, so Home finds it among the past cards when the show reaches it; the read runs off
        // the frame loop, which must not wait on its own answer. Home still turns to it when the read fails, as on the iPhone.
        if (type == "past_card_shown" && !replayed) event["cardId"].text?.let { id ->
            scope.launch {
                try { readPast(id) } catch (error: CancellationException) { throw error } catch (_: Exception) {}
                show(id)
            }
        }
        // The computer owns the feed's wording; only the kinds that can change it are read again.
        if (FeedChange.entries.any { it.raw == type } && (type != "task_event" || event["feed"].flag)) {
            refresh(PhoneContract.feed, socket)
        }
    }

    private suspend fun result(decoded: PhoneFrame, socket: PhoneSocket) {
        val frame = decoded.frame
        val id = frame["id"].whole ?: throw PhoneError.InvalidReply
        calls.remove(id)?.let { (_, continuation) ->
            waitingSince.remove(id)
            val value = frame["value"]
            if (frame["ok"].flag && value != null) continuation.resume(value)
            else continuation.resumeWithException(PhoneError.Refused(
                frame["error"]["message"].text ?: frame["error"].text ?: PhoneMessages.`phoneSessionRequestRefused`(),
            ))
            return
        }
        val channel = pending.remove(id) ?: return
        waitingSince.remove(id)
        val value = frame["value"]
        if (!frame["ok"].flag || value == null) throw PhoneError.InvalidReply
        when (channel) {
            PhoneContract.cards -> {
                syncedCards = decoded.cards()
                if (drafts.cards(syncedCards)) readDrafts()
                observeCards(syncedCards)
                saw(PhoneSnapshot.Cards(syncedCards))
            }
            PhoneContract.feed -> _feed.value = value
            PhoneRequest.`board`.raw -> { val board = decoded.board(); syncedBoard = board; saw(PhoneSnapshot.Board(board)) }
            PhoneRequest.`conversationState`.raw -> value["busy"].bool?.let { _firstmateBusy.value = it; _firstmateObserved.value = true }
            PhoneRequest.`computers`.raw -> PhoneComputerPresence.list(value)?.let { _computers.value = it }
            PhoneRequest.`lastTurn`.raw -> { syncedTurn = value.takeUnless { it is JsonNull }; saw(PhoneSnapshot.Turn(syncedTurn)) }
        }
        markReady(channel)
        if (dirty.remove(channel)) refresh(channel, socket)
    }

    private fun supersede(channel: String) {
        pending.entries.firstOrNull { it.value == channel }?.key?.let { pending.remove(it); waitingSince.remove(it) }
        markReady(channel)
    }

    private fun markReady(channel: String) {
        ready += channel; owed -= channel
        if (initialReads.all { it in ready }) caughtUp = true
        if (!reachReads.all { it in ready }) return
        val reached = contact != PhoneReach.InReach
        setContact(PhoneReach.InReach)
        if (missed) { missed = false; _taps.tryEmit(Unit) }
        if (reached) {
            reaches += 1
            _reachCount.value = reaches
            onSecretsChanged?.invoke()
            wakeReachWaiters()
            readDrafts()
            readCrewGrouping()
            handUsage()
            sendOwedSightings()
            strip.reached()
            if (resyncOnReach) {
                resyncOnReach = false
                onPanelResync?.invoke()
                for ((_, resync) in readPages.values.toList()) resync()
            }
            onReached?.invoke()
            serving?.let { address ->
                val preferred = PhoneAddresses.preferred(_mac.value.addresses + address).take(25)
                if (preferred != _mac.value.addresses) updateMac(_mac.value.copy(addresses = preferred))
            }
        }
        settleCatchUp()
    }

    /** The catch-up ends once every first read has answered and the replay's last push is shown. */
    private fun settleCatchUp() {
        if (contact != PhoneReach.InReach || !caughtUp || sequence < welcomeSeq || held != null) return
        tellShown()
        _catchingUp.value = null
        settleReach()
    }

    /** The computer's catch-up line hears how long this connection's catch-up took to show, by this phone's clock. */
    private fun tellShown() {
        val sent = helloSent ?: return
        val socket = socket ?: return
        helloSent = null
        if (!homeHearsShown) return
        runCatching { send(PhoneJson.obj("t" to JsonPrimitive("shown"), "ms" to JsonPrimitive(maxOf(0L, now() - sent))), socket) }
    }

    /** The screens change once, when the replay's pushes are read: what they showed stays until then. */
    private fun showHeld() {
        if (held == null) return
        foldHeldBoard()
        val catchUp = held ?: return
        held = null
        catchUp.busy?.let { _firstmateBusy.value = it; _firstmateObserved.value = true }
        catchUp.computers?.let { _computers.value = it }
        if (catchUp.cardsChanged) {
            if (drafts.cards(syncedCards)) readDrafts()
            observeCards(syncedCards)
        }
        refold()
        strip.readStrip()
        if (catchUp.panelPushes.isNotEmpty()) onPanelPush?.invoke(catchUp.panelPushes.toList())
    }

    /** Applies the held board deltas with one sort. A change waiting on the computer has already seen each one. */
    private fun foldHeldBoard() {
        val catchUp = held ?: return
        if (catchUp.deltas.isEmpty()) return
        val run = catchUp.deltas.toList()
        catchUp.deltas.clear()
        val next = syncedBoard?.applying(run) ?: return
        syncedBoard = next
        saw(PhoneSnapshot.Board(next), show = false)
    }

    private suspend fun refresh(channel: String, socket: PhoneSocket) {
        if (channel in pending.values) { dirty += channel; return }
        nextId += 1
        pending[nextId] = channel; waitingSince[nextId] = now()
        // The board leaves out its closed rows until Tasks shows Done, a search or a tag.
        val args = if (channel == PhoneRequest.`board`.raw && homeLeavesClosed && !closedRowsWanted) {
            JsonArray(listOf(PhoneJson.obj("closed" to JsonPrimitive(false))))
        } else JsonArray(emptyList())
        send(PhoneJson.obj("t" to JsonPrimitive("invoke"), "id" to JsonPrimitive(nextId), "channel" to JsonPrimitive(channel), "args" to args), socket)
    }

    private fun send(value: JsonObject, socket: PhoneSocket) = socket.send(PhoneJson.write(value))

    /**
     * Tasks shows Done, a search or a tag, or a key names a row the first read left out, so the closed rows are read
     * now, and every board read on this connection reads them too.
     */
    fun readClosedRows() {
        if (closedRowsWanted) return
        closedRowsWanted = true
        val socket = socket ?: return
        if (syncedBoard?.closedLeftOut == null || contact != PhoneReach.InReach) return
        scope.launch { runCatching { refresh(PhoneRequest.`board`.raw, socket) }.onFailure { if (it is CancellationException) throw it } }
    }

    private fun updateMac(next: JoinedMac) {
        _mac.value = next
        onMacChanged?.invoke(next)
    }

    // MARK: asks and changes

    /** A read of the computer's; no read is queued or retried, and one sent while out of reach fails at once. */
    suspend fun read(channel: String, args: List<JsonElement> = emptyList()): JsonElement = invoke(channel, changes = false, args)

    /**
     * A card's own file: a picture, a typeface, a proof log or a piece of a recording or sound clip. It waits for In reach
     * rather than failing for good, and one a reconnect fails is asked again on the next reach, as the iPhone's are
     * (INF-1059): Home draws a card from the first cards read while the other first reads are still out, and a reconnect
     * fails every read in flight. Only a removed phone or the caller's cancellation ends the wait.
     */
    suspend fun readCardFile(channel: PhoneCardRequest, args: List<JsonElement>): JsonElement = readAcrossReaches(channel.raw, args)

    private suspend fun readAcrossReaches(channel: String, args: List<JsonElement>): JsonElement {
        var asked = -1
        while (true) {
            inReach(after = asked)
            asked = reaches
            try { return invoke(channel, changes = false, args) } catch (_: PhoneError.Unavailable) {}
        }
    }

    /**
     * One picture the captain sent, by its record and number from 1 (`inf:pictures:sent`), waiting like a card's file:
     * a reconnect inside `PATIENCE_MS` fails the read while the words never leave In reach, so a row waiting on the words
     * would never read again. Null when the computer refused it or its answer cannot be read.
     */
    suspend fun sentPicture(sent: PhoneSentPictures, number: Int): PhoneSentPictureRead? = try {
        PhoneSentPictureRead.read(readAcrossReaches(PhoneRequest.`sentPicture`.raw, listOf(sent.owner, JsonPrimitive(number))))
    } catch (error: CancellationException) {
        throw error
    } catch (_: Exception) {
        null
    }

    /**
     * One of the asks a panel's page makes, on a channel the generated list allows. A read waits for the computer to be in
     * reach and asks again after a reconnect, so a panel out of reach keeps what it last drew; a change is sent once and never repeated.
     */
    suspend fun panelAsk(channel: PhonePanelRequest, args: List<JsonElement>): JsonElement {
        if (!_servesPanels.value) throw PhoneError.Unavailable
        if (channel.changes) return invoke(channel.raw, changes = true, args)
        return readAcrossReaches(channel.raw, args)
    }

    /** Returns once contact is In reach on a reach other than `after`. */
    private suspend fun inReach(after: Int) {
        while (contact != PhoneReach.InReach || reaches == after) {
            if (removed) throw PhoneError.Unavailable
            val gate = CompletableDeferred<Unit>()
            reachWaiters += gate
            try { gate.await() } finally { reachWaiters -= gate }
        }
    }

    private fun wakeReachWaiters() {
        val waiters = reachWaiters.toList()
        reachWaiters.clear()
        waiters.forEach { it.complete(Unit) }
    }

    /**
     * A change the computer makes, which is never queued or retried. A lost reply is an unknown outcome
     * (`PhoneError.Unconfirmed`), never a failure the phone may send again.
     */
    suspend fun change(channel: PhoneCardRequest, args: List<JsonElement>): JsonElement = invoke(channel.raw, changes = true, args)

    suspend fun change(channel: PhoneRequest, args: List<JsonElement>): JsonElement = invoke(channel.raw, changes = true, args)

    /**
     * A read or change of the computer's by its contract name. `waits` false is for an answer that comes only once
     * something outside the computer happened, such as a sign-in's once the browser is back, so its wait never counts
     * toward the computer having stopped answering.
     */
    suspend fun ask(channel: PhoneRequest, args: List<JsonElement> = emptyList(), waits: Boolean = true): JsonElement =
        invoke(channel.raw, changes = channel.changes, args, waits)

    /**
     * A change shown at the tap: `kind` is drawn over the computer's snapshot at once and kept until the computer's own
     * snapshot holds it; a refusal takes it back and says why, and `restore` puts back what the tap cleared.
     * `taps` plays the soft tap once the computer accepted it, as the iPhone does for a footer choice or a reply.
     */
    suspend fun change(kind: PhoneIntent.Kind, channel: PhoneCardRequest, args: List<JsonElement>, restore: (() -> Unit)? = null, taps: Boolean = false): JsonElement =
        shown(kind, channel.raw, args, restore, taps)

    /** A message, a start, a stop or a steer shown at the tap, as a card's change is. */
    suspend fun change(kind: PhoneIntent.Kind, channel: PhoneRequest, args: List<JsonElement>, restore: (() -> Unit)? = null): JsonElement =
        shown(kind, channel.raw, args, restore, taps = false)

    private suspend fun shown(kind: PhoneIntent.Kind, channel: String, args: List<JsonElement>, restore: (() -> Unit)?, taps: Boolean): JsonElement {
        val id = ledger.add(kind, wall())
        restore?.let { restorers[id] = it }
        refold()
        try {
            val value = invoke(channel, changes = true, args)
            ledger.accept(id)
            restorers.remove(id)
            if (taps) _taps.tryEmit(Unit)
            refold()
            return value
        } catch (error: Throwable) {
            when (error) {
                // A caller that stopped waiting never learns the outcome, which stays the computer's to report.
                is PhoneError.Unconfirmed, is kotlinx.coroutines.CancellationException -> ledger.lose(id, welcomes)
                else -> {
                    // Out of reach, the notice says what the message box's line says, that nothing goes later, as the
                    // iPhone's `settle` does: `Unavailable`'s own words are the join screen's, which ask to check the network.
                    val words = (if (error is PhoneError.Unavailable) changeRefusal else null)
                        ?: error.message ?: PhoneMessages.`phoneSessionRequestRefused`()
                    // A sighting the computer did not take only leaves the card new, as on the iPhone; nobody asked for it.
                    ledger.drop(id)?.takeIf { it.kind !is PhoneIntent.Kind.Seen }
                        ?.let { _changeNotice.value = PhoneChangeNotice(words, it.place) }
                    restorers.remove(id)?.invoke()
                }
            }
            refold()
            throw error
        }
    }

    /**
     * Takes back the newest message: the strip reads it Reverted at the tap, and settles on the last turn read again
     * once the computer accepts. A refusal takes the mark back with the phone's words for it, or the computer's.
     */
    suspend fun takeBack(ask: String) {
        if (!canTakeBack) return
        val id = ledger.add(PhoneIntent.Kind.TakeBack(ask), wall())
        refold()
        val refusal = try {
            val result = PhoneTakeBackResult.read(invoke(PhoneRequest.`takeBack`.raw, changes = true, listOf(PhoneJson.obj("askId" to JsonPrimitive(ask)))))
            if (result.holds) null else PhoneMessages.`refuseNoMessageToRevert`()
        } catch (error: CancellationException) {
            ledger.lose(id, welcomes); refold(); throw error
        } catch (error: PhoneError.Unconfirmed) {
            // The outcome stays the computer's to report: the snapshot after reconnecting settles the mark.
            ledger.lose(id, welcomes); refold(); return
        } catch (error: Exception) {
            error.message ?: PhoneMessages.`phoneSessionRequestRefused`()
        }
        if (refusal != null) {
            ledger.drop(id)?.let { _changeNotice.value = PhoneChangeNotice(refusal, it.place) }
        } else {
            ledger.accept(id)
            // No push follows a take back, so the phone reads the last turn that holds the mark itself.
            readTurn()
        }
        refold()
    }

    private fun readTurn() {
        val live = socket ?: return
        scope.launch { runCatching { refresh(PhoneRequest.`lastTurn`.raw, live) }.onFailure { if (it is CancellationException) throw it } }
    }

    /**
     * A message that replaces the newest one (`replaces` on `inf:converse`): the computer takes that one back as it keeps
     * this one, so the strip shows both at the tap, and a refusal takes both back.
     */
    suspend fun replace(ask: String, send: PhoneIntent.Kind, args: List<JsonElement>, restore: (() -> Unit)? = null): JsonElement {
        val mark = ledger.add(PhoneIntent.Kind.TakeBack(ask), wall())
        refold()
        try {
            val value = change(send, PhoneRequest.`converse`, args, restore)
            ledger.accept(mark)
            refold()
            return value
        } catch (error: Throwable) {
            if (ledger.intent(mark)?.state == PhoneIntent.State.Sent) {
                if (error is PhoneError.Unconfirmed || error is CancellationException) ledger.lose(mark, welcomes) else ledger.drop(mark)
                refold()
            }
            throw error
        }
    }

    /** Turns Home to a card, as a row of Tasks or a line of Activity asks. */
    fun show(card: String) {
        shows += 1
        _shownCard.value = PhoneShown(card, shows)
    }

    /** Brings a card put aside back to Home, on the phone at once and on every computer once it accepts. */
    suspend fun bringBack(card: String) {
        change(PhoneIntent.Kind.BringBack(card), PhoneCardRequest.`minimize`, listOf(JsonPrimitive(card), JsonPrimitive(false)))
    }

    /**
     * A card press that answers nothing, a plan's Critique (#426): it goes with no intent, so the card neither leaves the
     * stage nor waits as chosen, and the computer redraws it in place. A refusal says why at `place`; a lost reply stays
     * the computer's to report, as `change`'s does.
     */
    suspend fun pressInPlace(channel: PhoneCardRequest, args: List<JsonElement>, place: String, taps: Boolean = false): JsonElement {
        try {
            val value = invoke(channel.raw, changes = true, args)
            if (taps) _taps.tryEmit(Unit)
            return value
        } catch (error: Throwable) {
            if (error !is PhoneError.Unconfirmed && error !is kotlinx.coroutines.CancellationException) {
                say(error.message ?: PhoneMessages.`phoneSessionRequestRefused`(), place)
            }
            throw error
        }
    }

    /** Words the phone itself says in the change notice, such as an answer the card needs before its default choice. */
    fun say(words: String, place: String? = null) {
        _changeNotice.value = PhoneChangeNotice(words, place)
    }

    /**
     * Runs a screen's change on the session's own scope, so it outlives the card or screen that made it: a card that
     * leaves at the tap must still hear its refusal.
     */
    fun launch(block: suspend PhoneSession.() -> Unit): Job = scope.launch { block() }

    fun noticeShown(notice: PhoneChangeNotice) {
        if (_changeNotice.value?.id == notice.id) _changeNotice.value = null
    }

    /** The person opened or dismissed the new card's notice; a newer card's notice that replaced it stays. */
    fun dismissNotice(notice: PhoneNotice) {
        if (_notice.value == notice) _notice.value = null
    }

    /**
     * Raises the notice for the newest card that arrived since the last snapshot, as the iPhone's `observeCards` does.
     * The first snapshot after joining or a reload only learns the cards; a card put aside is not news; a card that comes
     * back after waiting on its author is that author's answer, which this phone does not announce; and the computer's
     * Notifications switch must be on, read when the card arrives.
     */
    private fun observeCards(snapshot: List<PhoneCard>) {
        val live = snapshot.filter { it.awaiting == null || it.sentBackAt != null }
        val news = live.filter { !it.minimized && primed && (notified[it.id] == null || (notified[it.id] == true && it.awaiting == null)) }
        val newest = news.lastOrNull()
        val answer = newest != null && (notified[newest.id] == true || newest.id in awaited)
        notified = live.associate { it.id to (it.awaiting != null) }
        awaited = snapshot.filter { it.awaiting == "answer" || (it.awaiting != null && it.id in awaited) }.mapTo(HashSet()) { it.id }
        primed = true
        if (newest == null || answer || contact != PhoneReach.InReach) return
        val current = generation
        scope.launch {
            val enabled = try {
                read(PhoneRequest.`notifications`.raw).bool
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Throwable) {
                null
            }
            if (enabled != true || current != generation || contact != PhoneReach.InReach) return@launch
            // The stage may have shown the card while the switch was read, which read it.
            if (_cards.value.firstOrNull { it.id == newest.id }?.currentUpdateSeen == true) return@launch
            _notice.value = PhoneNotice(newest.id, newest.title)
        }
    }

    private fun unprime() { primed = false; notified = emptyMap(); awaited = emptySet() }

    /**
     * The person read this card's current update: its body drew while it was shown at rest. N new and the row's marks
     * skip it at once, before the home's own mark returns.
     */
    fun markSeen(card: PhoneCard) {
        if (_notice.value?.cardId == card.id) _notice.value = null
        val update = card.currentUpdateId ?: return
        val lifecycle = card.lifecycleId ?: return
        if (card.currentUpdateSeen || !canChange) return
        sendSighting(PhoneIntent.Kind.Seen(card.id, lifecycle, update))
    }

    /** Sends a sighting shown at once; one the computer did not take leaves the card new and is owed until it is back in reach. */
    private fun sendSighting(kind: PhoneIntent.Kind.Seen) {
        if (ledger.intents.any { it.kind == kind }) return
        scope.launch {
            // Checked again where the intent is added, with no suspension between, so a sighting goes once at a time.
            if (ledger.intents.any { it.kind == kind }) return@launch
            try {
                change(kind, PhoneCardRequest.`seenUpdate`, listOf(JsonPrimitive(kind.card), JsonPrimitive(kind.lifecycle), JsonPrimitive(kind.update)))
                owedSightings -= kind
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Throwable) {
                owedSightings += kind
            }
        }
    }

    /** A sighting owed for an update the card no longer shows, or one the computer has marked since, is let go. */
    private fun sendOwedSightings() {
        val owed = owedSightings.toList()
        owedSightings.clear()
        for (kind in owed) {
            val card = syncedCards.firstOrNull { it.id == kind.card } ?: continue
            if (card.lifecycleId != kind.lifecycle || card.currentUpdateId != kind.update || card.currentUpdateSeen) continue
            sendSighting(kind)
        }
    }

    /** Reads a closed card again, as `inf:cards:past` gives it, and keeps it first among the past cards; one gone reads nothing. */
    suspend fun readPast(id: String) {
        val value = read(PhoneCardRequest.`past`.raw, listOf(JsonPrimitive(id)))
        if (value is JsonNull) return
        val card = PhoneCard.read(value)
        _pastCards.value = listOf(card) + _pastCards.value.filter { it.id != id }
    }

    /** Reads a card's thread; its pushes keep it current while the card is open. */
    suspend fun readThread(id: String) {
        val value = read(PhoneCardRequest.`thread`.raw, listOf(JsonPrimitive(id)))
        syncedThreads = syncedThreads + (id to value)
        saw(PhoneSnapshot.Thread(id, value))
    }

    /** Hands the computer this phone's card alert registration, or null to stop; true when the computer kept it. */
    suspend fun handPush(registration: PhonePushRegistration?): Boolean {
        val answer = invoke(PhoneRequest.`devicesPush`.raw, changes = false, listOf(registration?.argument ?: JsonNull))
        return answer["kept"].flag
    }

    /** Leave: the computer forgets this phone, which waits for its answer while in reach. */
    suspend fun leave() {
        val socket = socket
        if (contact != PhoneReach.InReach || socket == null || leave != null) throw PhoneError.Unavailable
        val done = CompletableDeferred<Unit>()
        leave = done; leaveStarted = now()
        try {
            send(PhoneJson.obj("t" to JsonPrimitive("leave")), socket)
            done.await()
        } finally { leave = null; leaveStarted = null }
    }

    private fun finishLeave(error: Throwable?) {
        val done = leave ?: return
        if (error == null) done.complete(Unit) else done.completeExceptionally(error)
    }

    /**
     * Notes the level the crew scene settled at, `full`, `light` or `lean`, as one usage event from a phone of kind
     * `device`: it waits in memory until the computer is in reach, then is handed over once (docs/sharing.md).
     */
    fun noteSceneLevel(level: String, device: PhoneDiagnosticDevice) {
        val version = appVersion ?: return
        if (removed || version.isEmpty()) return
        usageWaiting.note(PhoneDiagnosticEvent.`sceneLevel`, device, level, wall())
        handUsage()
    }

    /**
     * Hands every waiting event to a computer in reach. One that does not take them, or that this phone may only read
     * from, is sent nothing and keeps nothing. A lost answer is never sent again.
     */
    private fun handUsage() {
        val version = appVersion ?: return
        if (contact != PhoneReach.InReach || socket == null) return
        if (!homeTakesSceneLevel || _access.value != "full") { usageWaiting.drop(); return }
        for (argument in usageWaiting.handOver(version)) {
            scope.launch { runCatching { invoke(PhoneDiagnosticEvent.request, changes = true, args = listOf(argument)) } }
        }
    }

    private suspend fun invoke(channel: String, changes: Boolean, args: List<JsonElement>, waits: Boolean = true): JsonElement {
        val socket = socket
        if (contact != PhoneReach.InReach || socket == null || removed) throw PhoneError.Unavailable
        if (changes && !(messagesWhileReading && plainWords(channel, args)) && !(homeUpdates && homeUpdateAsk(channel, args))) {
            changeRefusal?.let { throw PhoneError.Refused(it) }
        }
        nextId += 1
        val id = nextId
        val text = PhoneJson.write(PhoneJson.obj("t" to JsonPrimitive("invoke"), "id" to JsonPrimitive(id), "channel" to JsonPrimitive(channel), "args" to JsonArray(args)))
        if (overLimit(text, minOf(PhoneContract.maxFrameBytes, PhoneSocket.MOST_BYTES))) throw PhoneError.Refused(PhoneMessages.`phoneComposerTooLong`())
        return suspendCancellableCoroutine { continuation ->
            calls[id] = changes to continuation
            if (waits) waitingSince[id] = now()
            // A cancelled read stops waiting at once and its late answer finds no call; a change keeps waiting, since
            // its outcome is the computer's to report.
            continuation.invokeOnCancellation { if (!changes) { calls.remove(id); waitingSince.remove(id) } }
            try { socket.send(text) } catch (_: Throwable) { failCall(id) }
        }
    }

    private fun failCall(id: Int) {
        val (changes, continuation) = calls.remove(id) ?: return
        waitingSince.remove(id)
        if (changes) {
            continuation.resumeWithException(PhoneError.Unconfirmed)
        } else continuation.resumeWithException(PhoneError.Unavailable)
    }

    private fun failCalls() { calls.keys.toList().forEach(::failCall) }

    private fun clearContent() {
        wakeReachWaiters()
        syncedCards = emptyList(); syncedThreads = emptyMap(); ledger.clear(); restorers.clear(); owedSightings.clear()
        syncedBoard = null
        _notice.value = null; unprime()
        _cards.value = emptyList(); _threads.value = emptyMap(); _pastCards.value = emptyList(); _taskBoard.value = null; _computers.value = emptyList(); _intents.value = emptyList(); _feed.value = null; _lastTurn.value = null; syncedTurn = null
        strip.clear()
    }

    /** Reads the computer's crew grouping at each reach; a look push carries each later change. */
    private fun readCrewGrouping() {
        if (!_homeGroupsCrew.value || contact != PhoneReach.InReach) return
        scope.launch {
            val value = runCatching { read(PhoneRequest.`crewGrouping`.raw) }.getOrNull() ?: return@launch
            if (_homeGroupsCrew.value) value["grouping"].text?.let { _crewGrouping.value = it }
        }
    }

    /** The phone's Appearance switch: the computer's own look changes, and every screen of it follows. */
    suspend fun setCrewGrouping(grouping: String) {
        val value = change(PhoneRequest.`crewGroupingSet`, listOf(PhoneJson.obj("grouping" to JsonPrimitive(grouping))))
        _crewGrouping.value = value["grouping"].text ?: grouping
    }

    private fun readDrafts() {
        if (!homeKeepsDrafts || contact != PhoneReach.InReach) return
        scope.launch {
            val value = runCatching { read(PhoneCardRequest.`drafts`.raw) }.getOrNull() ?: return@launch
            if (homeKeepsDrafts) drafts.welcome(value.list.mapNotNull(PhoneCardDraft::read))
        }
    }

    /** A task's whole record, which also settles a start, finish or stop shown at the tap. */
    suspend fun readDetail(id: String): JsonElement =
        read(PhoneRequest.`detail`.raw, listOf(JsonPrimitive(id))).also { saw(PhoneSnapshot.Task(it)) }

    /**
     * The Crewmate tab's transcript, which also settles a steer shown at the tap; null when `holding`, the transcript
     * the record already draws, still stands. Only a computer that lists `crewmate-transcript-held` is told its
     * revision, since an older one refuses a second argument.
     */
    suspend fun readCrew(id: String, holding: PhoneCrew? = null): PhoneCrew? {
        val held = holding?.takeIf { it.taskId == id }
        val revision = held?.revision
        val args = if (revision != null && homeHoldsTranscripts) listOf(JsonPrimitive(id), JsonPrimitive(revision)) else listOf(JsonPrimitive(id))
        val value = read(PhoneRequest.`crew`.raw, args)
        val answer = try { PhoneCrewRead.read(value) } catch (_: Exception) { throw PhoneError.InvalidReply }
        val standing = answer.standing(held)
        // This phone names no tail in its hello, so a tail it cannot apply is read again whole.
        if (answer is PhoneCrewRead.tail && standing == null) return readCrew(id)
        standing?.let { saw(PhoneSnapshot.Crew(it)) }
        return if (answer is PhoneCrewRead.unchanged) null else standing
    }

    /** Settles the ledger against a snapshot the home sent, and says why each change it contradicts was taken back. */
    private fun saw(snapshot: PhoneSnapshot, show: Boolean = true) {
        val before = ledger.intents.map { it.id }
        val contradicted = ledger.saw(snapshot, welcomes)
        contradicted.forEach { restorers.remove(it.id)?.invoke() }
        val after = ledger.intents.mapTo(HashSet()) { it.id }
        before.filterNot(after::contains).forEach { restorers.remove(it) }
        _intents.value = ledger.intents
        contradicted.lastOrNull()?.let { _changeNotice.value = PhoneChangeNotice(PhoneError.Unconfirmed.message.orEmpty(), it.place) }
        if (!show) return
        refold()
        // A card's press, a line under a card or a message each change the rounds; cards and threads push for the first two.
        if (snapshot is PhoneSnapshot.Cards || snapshot is PhoneSnapshot.Thread || snapshot is PhoneSnapshot.Turn) strip.readStrip()
    }

    /**
     * The phone's project focus as the conversation's reads ask for it (docs/project-focus.md): null for All projects and
     * until the board is read. A focus that moves off the one the strip was read for reads the strip again, and so does
     * one that moves while a read is out: that read, for the focus left, will not show, and the page it would have
     * replaced may predate a change it was asked for.
     */
    fun focusConversation(project: String?) = strip.focusConversation(project)

    private fun refold() {
        _intents.value = ledger.intents
        // The last turn shows as soon as it is read, as it did before it held marks, catch-up or not.
        _lastTurn.value = PhoneIntentFold.lastTurn(syncedTurn, ledger.intents)
        // The strip reads the folded turn, so a message taken back shows struck there at the tap too.
        strip.folded(_lastTurn.value)
        if (held != null) return
        _cards.value = PhoneIntentFold.cards(syncedCards, ledger.intents)
        _threads.value = PhoneIntentFold.threads(syncedThreads, ledger.intents)
        _taskBoard.value = PhoneIntentFold.board(syncedBoard, ledger.intents)
    }


    companion object {
        /**
         * The sample: every read and change goes to a home on this phone, so the app's own views draw it, and nothing
         * dials a computer or uses this phone's key.
         */
        fun sample(scope: CoroutineScope, home: PhoneSampleHome = PhoneSampleHome()): PhoneSession =
            PhoneSession(home.mac, { throw PhoneError.Unavailable }, scope, sampleHome = home)

        /** Two missed heartbeats: In reach may stay this long on a quiet connection. */
        const val PATIENCE_MS = 20_000L
        /** How long the phone waits on an answer before the silence counts, while a greeting or read is out. */
        const val ANSWER_WAIT_MS = 40_000L
        const val REOPEN_ANSWER_MS = 5_000L
        /** The longest wait between failed rounds, so a computer that comes back is found within 15 seconds. */
        const val LONGEST_WAIT_MS = 14_000L
        /** The private network's lead over the other addresses, so it wins when both answer (RFC 8305's attempt delay). */
        const val PRIVATE_LEAD_MS = 250L
        const val DIAL_LIMIT_MS = 10_000L
        const val LEAVE_WAIT_MS = 15_000L
        /** How long a session the app left keeps its connection: about the background time iOS gives the iPhone app. */
        const val AWAY_KEEP_MS = 30_000L

        /** The contract changes this phone understands, which the computer reads in its hello. */
        val HELLO_CHANGES = listOf(
            PhoneContract.frameParts, PhoneContract.cardAnswerSkipped, PhoneContract.cardDrafts,
            PhoneContract.cardAnsweredByCrewmate, PhoneContract.catchUpShown, PhoneContract.removalNotice,
            PhoneContract.planStepsInBody, PhoneContract.sentPictures, PhoneContract.sentFiles, PhoneContract.pastCardFiles,
            PhoneContract.secretsAsk, PhoneContract.secretsBring,
            // A panel that reads the computer's settings is sent to a phone that says it reads them.
            PhoneContract.settingsCurrent,
            PhoneGoogleWords.signInReturn,
            // The look's crew grouping, which a computer leaves out of the look for a phone that does not list it.
            PhoneContract.crewGrouping,
        )

        /**
         * Update and Update later of the computer's own update, with no arguments: the other changes a reading-only phone
         * sends, the shape the computer's `READ_ONLY_ASKS` lets through (src/shared/contractFeatures.ts).
         */
        internal fun homeUpdateAsk(channel: String, args: List<JsonElement>): Boolean =
            args.isEmpty() && (channel == PhoneRequest.`homeUpdateInstall`.raw || channel == PhoneRequest.`homeUpdateLater`.raw)

        /** Plain words to the first mate, the one change a computer that hears them takes from a phone reading only. */
        internal fun plainWords(channel: String, args: List<JsonElement>): Boolean {
            if (channel != PhoneRequest.`converse`.raw || args.size != 1) return false
            val words = (args[0] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return false
            return words.isNotBlank()
        }

        /** 2, 4, 8 seconds and so on between failed rounds, each up to a quarter longer at random, never past `LONGEST_WAIT_MS`. */
        fun wait(attempt: Int, random: Double): Long {
            val doubling = 2.0.pow(min(maxOf(attempt, 1), 5))
            return (min(LONGEST_WAIT_MS / 1000.0, doubling * random) * 1000).toLong()
        }
    }
}

/** A card a screen or the computer showed; `id` tells two shows of the same card apart. */
data class PhoneShown(val card: String, val id: Long)

/** A new card's arrival, which the in-app notice names by the card's title. */
data class PhoneNotice(val cardId: String, val title: String)
