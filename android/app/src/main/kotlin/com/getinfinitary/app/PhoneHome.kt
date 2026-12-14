package com.getinfinitary.app

import android.content.Context
import android.os.Build
import android.provider.Settings
import com.getinfinitary.app.scene.CharacterReactions
import com.getinfinitary.kit.AddressJoinSteps
import com.getinfinitary.kit.AddressSignIn
import com.getinfinitary.kit.ApprovalKeys
import com.getinfinitary.kit.JoinLink
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneAddresses
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneGoogle
import com.getinfinitary.kit.PhoneKeptMacs
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneOnScreen
import com.getinfinitary.kit.PhonePushes
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSecrets
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PinnedStandbyDialer
import com.getinfinitary.kit.StandbyLink
import com.getinfinitary.kit.secretsHome
import com.getinfinitary.kit.PinnedDialer
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhonePrivateNetwork
import com.getinfinitary.kit.PhoneTailscaleBackend
import com.getinfinitary.kit.PhoneTailscaleController
import com.getinfinitary.kit.PhoneTailscaleJoin
import com.getinfinitary.kit.PhoneTailscaleProxy
import com.getinfinitary.kit.PhoneTailscaleReading
import com.getinfinitary.kit.PhoneTailscaleReporter
import com.getinfinitary.kit.PhoneTailscaleRoute
import com.getinfinitary.kit.PhoneTailscaleRoutePolicy
import com.getinfinitary.kit.PhoneTailscaleState
import com.getinfinitary.kit.PhoneTailscaleStore
import com.getinfinitary.kit.PinnedTransport
import com.getinfinitary.kit.SshAddress
import com.getinfinitary.kit.SshHostKey
import com.getinfinitary.kit.SshJoin
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

/**
 * What the app shows and holds: the joining screen until a computer is joined, the shown computer's session once one
 * is, the sample's while it shows, and the removed screen once the last kept computer forgets this phone. The phone
 * keeps every computer it joined and shows one at a time (docs/android.md, "Several computers"); each kept computer
 * keeps its own session while the app runs, so its drafts and cards wait for it while another shows. Used on the main
 * thread.
 */
class PhoneHome(
    private val context: Context,
    private val scope: CoroutineScope,
    private val appVersion: String?,
    /** The Tailscale device: the Go library, or a journey's stand-in (`PhoneTailscaleStandIn`). */
    tailscaleBackend: PhoneTailscaleBackend = LibraryTailscale(),
    private val alerts: CardAlerts? = null,
    /** The system's question before a Secrets approval is signed or a computer that keeps a copy takes over. */
    val prompt: ApprovalPrompt = ApprovalPrompt(),
    private val approvals: ApprovalKeys = KeystoreApprovalKeys(context, prompt),
) {
    sealed interface Screen {
        /** The first screen; while a computer is kept it is the way to add another, and Cancel returns to that computer. */
        data object Join : Screen
        class Joined(val session: PhoneSession) : Screen
        data object Removed : Screen
    }

    val keys = PhoneKeys(context)
    private val store = JoinedStore(context.noBackupFilesDir)
    val nearby = NearbyComputers(context)
    /** The phone's SSH key, which a join by address signs in with (docs/android.md, "Joining by its address"). */
    val sshKeys = PhoneSshKeys(context)
    /** The computers with Remote Login on that the address sheet lists. */
    val sshNearby = SshNearby(context, scope)

    /**
     * Join by its address's steps: the phone signs in with its own key, asks the open Infinitary there for a link, and
     * joins with it as with a scanned code, typed address first. The link is never shown.
     */
    val address = AddressJoinSteps(
        scope,
        object : AddressSignIn {
            override suspend fun link(address: SshAddress, trusted: SshHostKey?): JoinLink =
                SshJoin.link(address, trusted, withContext(Dispatchers.IO) { sshKeys.key() })

            override suspend fun placeKey(address: SshAddress, trusted: SshHostKey?, password: ByteArray) =
                SshJoin.placeKey(address, trusted, withContext(Dispatchers.IO) { sshKeys.key() }, password)
        },
        TrustedHomesFile(context.noBackupFilesDir),
    ) { link -> join(link) }

    /**
     * The password typed on Join by its address's sheet, held here rather than in the sheet's saved state: Android keeps
     * a stopped activity's Bundle outside the app and restores it after the process ends, and the sheet keeps none of it.
     */
    val addressPassword = MutableStateFlow("")

    private val _screen = MutableStateFlow<Screen>(Screen.Join)
    val screen: StateFlow<Screen> = _screen.asStateFlow()
    private val _kept = MutableStateFlow(PhoneKeptMacs())
    /** Every computer this phone joined, the shown one first. */
    val kept: StateFlow<PhoneKeptMacs> = _kept.asStateFlow()
    private val _answering = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    /** Whether each other kept computer answered the phone's last look; a computer not in the map is still being looked at. */
    val answering: StateFlow<Map<String, Boolean>> = _answering.asStateFlow()
    private var looking: Job? = null
    private val _offer = MutableStateFlow<JoinLink?>(null)
    /** A link waiting for the person's Join, which names the address before anything is sent. */
    val offer: StateFlow<JoinLink?> = _offer.asStateFlow()
    private val _joining = MutableStateFlow(false)
    val joining: StateFlow<Boolean> = _joining.asStateFlow()
    private val _problem = MutableStateFlow<String?>(null)
    /** Why the last join or link failed, in the words the joining screen shows. */
    val problem: StateFlow<String?> = _problem.asStateFlow()
    private val sessions = mutableMapOf<String, PhoneSession>()
    private val secrets = mutableMapOf<PhoneSession, PhoneSecrets>()
    /** One ask on a computer that keeps a copy of the record, pinned to that computer's own key. */
    val standbyLink = StandbyLink(PinnedStandbyDialer(keys))
    /** The session a Leave is under way on, whose closing is the Leave's answer rather than a removal. */
    private var leaving: PhoneSession? = null
    private val onScreen = PhoneOnScreen { (_screen.value as? Screen.Joined)?.session }
    private var google: Pair<PhoneSession, PhoneGoogle>? = null

    /**
     * Google's row under Settings, Integrations, kept with the session rather than a window, so a waiting sign-in, its
     * listener and its return check outlive a rotation or theme change that makes the window again; the sample has no
     * computer to sign in on (docs/android.md, "Google in Settings").
     */
    fun google(session: PhoneSession): PhoneGoogle? {
        if (session.isSample) return null
        google?.takeIf { it.first === session }?.let { return it.second }
        closeGoogle()
        return PhoneGoogle(session, scope).also { google = session to it }
    }

    private fun closeGoogle() {
        google?.second?.close()
        google = null
    }

    /** The phone's card alerts, which Settings reads and the ask answers; none in a screen test's home. */
    val pushes: PhonePushes? get() = alerts?.pushes
    /** Clears the shown computer's alerts for cards seen or gone, each time its cards change while it is in reach. */
    private var clearing: Job? = null

    /**
     * Tailscale in this app (docs/android.md, "Tailscale in this app"): off until the person turns it on, it runs while
     * the app is on screen and as long after as the connection stays, and its state stays in no-backup storage.
     */
    val tailscale = PhoneTailscaleController(
        tailscaleBackend, PhoneTailscaleStore.deviceHostname(deviceName()), PreferencesTailscale(context),
        { File(context.noBackupFilesDir, "InfinitaryTailscale") }, scope,
    )
    private val tailscaleRoute = object : PhoneTailscaleRoute {
        override val enabled: Boolean get() = tailscale.enabled.value
        override suspend fun proxy(waitMs: Long): PhoneTailscaleProxy? = tailscale.activeProxy(waitMs)
    }
    private val tailscaleReport = PhoneTailscaleReporter(scope)
    private var reporting: Job? = null
    private var tailscaleAway: Job? = null
    private val _failedTailscaleJoin = MutableStateFlow<JoinLink?>(null)
    /** A link whose join no route answered while Tailscale in this app was off, which the first screen offers to retry through it. */
    val failedTailscaleJoin: StateFlow<JoinLink?> = _failedTailscaleJoin.asStateFlow()
    private val _signIn = MutableSharedFlow<String>(extraBufferCapacity = 1)
    /** Tailscale's sign-in pages to open in a Custom Tab, which the window opens over itself. */
    val signIn: SharedFlow<String> = _signIn.asSharedFlow()
    /** True from opening a sign-in page until the app is on screen again, so the device keeps running meanwhile. */
    private var signingIn = false
    /** True while the sign-in open came from the first screen's offer, whose return turns Tailscale off again if no sign-in finished. */
    private var signingInForJoin = false
    private var signInReturn: Job? = null

    init {
        tailscale.onReady = {
            (_screen.value as? Screen.Joined)?.session?.takeIf { onScreen.shown }?.start()
            lookAtOthers()
            _failedTailscaleJoin.value?.let { pending -> _failedTailscaleJoin.value = null; join(pending) }
        }
        _kept.value = store.read()
        _kept.value.shown?.let { open(it) }
        alerts?.let { alerts ->
            alerts.inFront = ::inFront
            // Each kept computer has its own sealing key; one left or forgotten gets a stop letter before its key goes.
            scope.launch { _kept.collect { kept -> alerts.pushes.kept(kept.all.map { it.pin to it.name }) } }
        }
    }

    /**
     * Whether the app is in front with `computer`'s cards on Home, in reach, so an alert for it would only repeat what
     * shows; with no computer named, whether any computer shows so.
     */
    private fun inFront(computer: String?): Boolean {
        val shown = (_screen.value as? Screen.Joined)?.session ?: return false
        return onScreen.shown && !shown.isSample && shown.reach.value == PhoneReach.InReach &&
            (computer == null || shown.mac.value.pin == computer)
    }

    /** True while the first screen shows over a kept computer, so it offers Cancel and no sample. */
    val adding: Boolean get() = _screen.value == Screen.Join && _kept.value.shown != null

    /**
     * Shows the kept computer's session, made the first time it shows, and lets go of the one shown before: its
     * connection closes, and its drafts and cards wait in its session for the next time it shows.
     */
    private fun open(mac: JoinedMac) {
        (_screen.value as? Screen.Joined)?.session?.takeIf { it.mac.value.pin != mac.pin }?.let { it.stop(); alerts?.pushes?.left() }
        val session = sessions.getOrPut(mac.pin) { session(mac) }
        // A sign-in waiting on another computer ends with that computer's connection.
        if (google?.first !== session) closeGoogle()
        _screen.value = Screen.Joined(session)
        if (onScreen.shown) session.start()
        report(session)
        lookAtOthers()
        clearing?.cancel()
        clearing = alerts?.let { alerts ->
            scope.launch {
                session.cards.collect { cards ->
                    if (session.reach.value == PhoneReach.InReach) alerts.pushes.clear(PhonePushes.due(cards), mac.pin)
                }
            }
        }
    }

    /**
     * Hands the shown computer this phone's Tailscale reading at each welcome and whenever it changes (`phone-tailscale`),
     * while that computer shows.
     */
    private fun report(session: PhoneSession) {
        reporting?.cancel()
        tailscaleReport.stop()
        val shown = { (_screen.value as? Screen.Joined)?.session === session }
        reporting = scope.launch {
            session.reachCount.collect { reaches ->
                if (reaches == 0 || !shown()) return@collect
                tailscaleReport.reached(
                    takesReport = session.homeTakesTailscale.value,
                    alive = shown,
                    read = {
                        PhoneTailscaleReading.of(tailscale.enabled.value, tailscale.state.value, PhonePrivateNetwork.holds(PhonePrivateNetwork.ownAddresses()))
                    },
                    // The contract counts the report as a read, as the iPhone sends it, so a view-only phone reports too.
                    send = { reading -> session.read(PhoneRequest.`devicesPhoneTailscale`.raw, listOf(reading.argument)) },
                )
            }
        }
    }

    private fun session(mac: JoinedMac): PhoneSession {
        val session = PhoneSession(mac, PinnedDialer({ mac.pin }, keys), scope, appVersion, tailscale = tailscaleRoute)
        session.onMacChanged = { changed ->
            val next = _kept.value.update(changed)
            if (next != _kept.value) runCatching { store.write(next) }.onSuccess { _kept.value = next }
        }
        session.onRemoved = { if (leaving !== session) removed(session) }
        session.onReached = { reached(session) }
        val phoneSecrets = PhoneSecrets(session.secretsHome, deviceName(), approvals, scope)
        secrets[session] = phoneSecrets
        session.onSecretsChanged = { phoneSecrets.changed() }
        return session
    }

    /** The shown computer's Secrets approvals on this phone; none for the sample, which has no Secrets. */
    fun secrets(session: PhoneSession): PhoneSecrets? = secrets[session]

    /**
     * Each welcome hands the computer this phone's alert registration, or null while alerts are off, then clears its
     * alerts for cards seen or gone. A computer that is no longer shown by then gets nothing.
     */
    private fun reached(session: PhoneSession) {
        val alerts = alerts ?: return
        if ((_screen.value as? Screen.Joined)?.session !== session) return
        val pin = session.mac.value.pin
        scope.launch {
            alerts.pushes.reached(pin, session.homeTakesPushes.value == true, session.homeTakesWithdrawals) { registration ->
                session.handPush(registration)
            }
            if ((_screen.value as? Screen.Joined)?.session !== session) return@launch
            alerts.pushes.clear(PhonePushes.due(session.cards.value), pin)
        }
    }

    /**
     * The computer removed this phone. While another computer is kept, the one shown most recently shows, and a line
     * there says this one removed the phone; the last one shows the removed screen. The phone never forgets a computer
     * that is not shown because another removed it.
     */
    private fun removed(session: PhoneSession) {
        val mac = session.mac.value
        session.stop()
        sessions.remove(mac.pin)?.let(secrets::remove)
        if (google?.first === session) closeGoogle()
        val next = _kept.value.forget(mac.pin)
        runCatching { store.write(next) }
        _kept.value = next
        val shownNow = (_screen.value as? Screen.Joined)?.session === session
        if (!shownNow) { lookAtOthers(); return }
        val following = next.shown
        if (following == null) { _screen.value = Screen.Removed; return }
        open(following)
        (_screen.value as? Screen.Joined)?.session?.say(PhoneMessages.`phoneModelRemovedShowingNext`(`computer` = mac.name))
    }

    /** A window of the app started: the session reaches its computer, or checks the connection it kept. */
    fun front() {
        tailscaleAway?.cancel(); tailscaleAway = null
        tailscale.activate()
        onScreen.started()
        lookAtOthers()
        if (signingIn) returnedFromSignIn()
        alerts?.let { scope.launch { it.pushes.opened() } }
    }

    /**
     * A window of the app stopped: once none shows, the connection stays a short while for a quick return, then closes,
     * and Tailscale in this app stops with it, unless its sign-in page is what covers the app.
     */
    fun back() {
        onScreen.stopped()
        if (onScreen.shown) return
        tailscaleAway?.cancel()
        tailscaleAway = scope.launch {
            delay(PhoneSession.AWAY_KEEP_MS)
            if (!onScreen.shown && !signingIn) tailscale.deactivate()
        }
    }

    /** The network changed: while the app is on screen, the session looks again at once, and so does the look at the others. */
    fun networkChanged() {
        onScreen.networkChanged()
        if (onScreen.shown) lookAtOthers()
    }

    /**
     * Shows another kept computer, as a press on Your computer asks: the phone never switches by itself. False when the
     * list could not be saved, and the shown computer stays.
     */
    fun show(pin: String): Boolean {
        val shown = _screen.value as? Screen.Joined
        if (shown != null && !shown.session.isSample && shown.session.mac.value.pin == pin) return true
        val next = _kept.value.show(pin) ?: return false
        if (runCatching { store.write(next) }.isFailure) {
            shown?.session?.say(PhoneMessages.`phoneModelShowFailed`())
            return false
        }
        _kept.value = next
        _offer.value = null; _problem.value = null
        open(next.shown!!)
        return true
    }

    /**
     * Looks at each other kept computer with the pinned check a join sends first, which opens no session, and marks the
     * ones that answer. The phone looks when it opens, when the network changes, and when Your computer opens.
     */
    fun lookAtOthers() {
        looking?.cancel()
        val others = _kept.value.others
        _answering.value = emptyMap()
        if (others.isEmpty() || !onScreen.shown) { looking = null; return }
        looking = scope.launch {
            val proxy = tailscale.activeProxy()
            for (mac in others) launch {
                val answers = withContext(Dispatchers.IO) { answers(mac, proxy) }
                _answering.value = _answering.value + (mac.pin to answers)
            }
        }
    }

    /** Whether a kept computer answers its direct addresses, or else its Tailscale addresses through the phone's own device. */
    private suspend fun answers(mac: JoinedMac, proxy: PhoneTailscaleProxy?): Boolean {
        val transport = PinnedTransport(mac.pin, keys, PinnedTransport.Purpose.Pairing)
        try { if (transport.answers(PhoneAddresses.preferred(mac.addresses))) return true } finally { transport.close() }
        val tailnet = PhoneTailscaleRoutePolicy.tailscaleAddresses(mac.addresses)
        if (proxy == null || tailnet.isEmpty()) return false
        val through = PinnedTransport(mac.pin, keys, PinnedTransport.Purpose.Pairing, tailscale = proxy)
        try { return through.answers(tailnet) } finally { through.close() }
    }

    /**
     * The first screen's Look around a sample (docs/android.md, "The sample"): made-up work the app's own views draw. It
     * keeps nothing, so a relaunch shows the first screen again, and opening it again starts over.
     */
    fun openSample() {
        if (_screen.value != Screen.Join || _joining.value || adding) return
        _offer.value = null; _problem.value = null
        val session = PhoneSession.sample(scope)
        _screen.value = Screen.Joined(session)
        if (onScreen.shown) session.start()
    }

    /** Leaving returns to the first screen; the sample's answers and messages go with it. */
    fun leaveSample() {
        val session = (_screen.value as? Screen.Joined)?.session?.takeIf { it.isSample } ?: return
        session.stop()
        _screen.value = Screen.Join
    }

    /** Your computer's Add another computer: the first screen's ways in, with Cancel back to the computer shown. */
    fun addAnother() {
        if (_kept.value.shown == null || _screen.value !is Screen.Joined) return
        _offer.value = null; _problem.value = null
        toFirstScreen()
    }

    /** The first screen over the shown computer: its connection closes until Cancel or a switch shows it again. */
    private fun toFirstScreen() {
        (_screen.value as? Screen.Joined)?.session?.stop()
        _screen.value = Screen.Join
    }

    /** Cancel on the first screen while adding: the computer shown before shows again. */
    fun cancelAdding() {
        if (!adding || _joining.value) return
        _offer.value = null; _problem.value = null
        _kept.value.shown?.let { open(it) }
    }

    /**
     * A code scanned, a link pasted or an `infinitary://join` link opened: read it, and wait for the person's Join. A link
     * opened while the sample shows leaves it, and one opened while a computer shows opens the first screen to add
     * another, so the first screen asks the Join and its Cancel returns to that computer.
     */
    fun offer(text: String) {
        leaveSample()
        if (_screen.value is Screen.Joined) toFirstScreen()
        _problem.value = null
        _failedTailscaleJoin.value = null
        try {
            _offer.value = JoinLink.parse(text)
        } catch (error: PhoneError) {
            _problem.value = error.message
        }
    }

    fun decline() { _offer.value = null }

    /**
     * Joins through the offered link: the pinned preflight, then the one pairing request; nothing is sent twice. The
     * joined computer shows, and the one shown before stays kept; a computer joined again replaces its record.
     */
    fun join() {
        val link = _offer.value ?: return
        _offer.value = null
        join(link)
    }

    /**
     * A join no route answered while Tailscale in this app was off tries the link's Tailscale addresses once it runs; a
     * join a direct route answered is never sent again (`PhoneTailscaleJoin`).
     */
    private fun join(link: JoinLink) {
        if (_joining.value) return
        _joining.value = true
        _problem.value = null
        _failedTailscaleJoin.value = null
        scope.launch {
            try {
                val name = deviceName()
                val direct = PinnedTransport(link.pin, keys, PinnedTransport.Purpose.Pairing)
                val outcome = try {
                    PhoneTailscaleJoin.pair(
                        link,
                        direct = { withContext(Dispatchers.IO) { direct.pair(link, name) } },
                        directPreflightAnswered = { direct.preflightAnswered },
                        tailscaleEnabled = { tailscale.enabled.value },
                        tailscaleProxy = { tailscale.activeProxy() },
                        tailscalePair = { routes, proxy ->
                            val through = PinnedTransport(link.pin, keys, PinnedTransport.Purpose.Pairing, tailscale = proxy)
                            try { withContext(Dispatchers.IO) { through.pair(link, name, routes) } } finally { through.close() }
                        },
                    )
                } finally { direct.close() }
                val mac = when (outcome) {
                    is PhoneTailscaleJoin.Outcome.Joined -> outcome.mac
                    PhoneTailscaleJoin.Outcome.NeedsTailscaleEnabled -> {
                        _failedTailscaleJoin.value = link
                        throw PhoneError.Unavailable
                    }
                }
                val next = _kept.value.joined(mac)
                withContext(Dispatchers.IO) { store.write(next) }
                _kept.value = next
                // A computer joined again starts a new session on its new record.
                sessions.remove(mac.pin)?.let { it.stop(); secrets.remove(it) }
                nearby.stop()
                // The first character a person sees after joining greets them, as on the iPhone.
                CharacterReactions.greetOnNextSight()
                open(mac)
            } catch (error: CancellationException) {
                throw error
            } catch (error: PhoneError) {
                _problem.value = error.message
            } catch (error: Exception) {
                _problem.value = PhoneMessages.`phoneJoinUnavailable`()
            } finally {
                _joining.value = false
            }
        }
    }

    /**
     * Leave tells the computer `session` reaches, the one shown, to forget this phone first, then forgets it here. The
     * computer answers a Leave by closing as it closes on a phone it removed, so that close is the Leave's own and runs
     * no removal: the next computer shows without a line saying this one removed the phone, and the list is saved once.
     */
    fun leave(session: PhoneSession, onRefused: (String) -> Unit) {
        leaving = session
        scope.launch {
            try {
                session.leave()
                forget(session.mac.value.pin)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                onRefused(error.message ?: PhoneMessages.`phoneJoinUnavailable`())
            } finally {
                if (leaving === session) leaving = null
            }
        }
    }

    /**
     * Forget, while a computer is out of reach, forgets it here alone. Forgetting the shown computer shows the one shown
     * most recently next, or the first screen once none is kept.
     */
    fun forget(pin: String) {
        val next = _kept.value.forget(pin)
        runCatching { store.write(next) }
        _kept.value = next
        sessions.remove(pin)?.let { it.stop(); secrets.remove(it) }
        if (google?.first?.mac?.value?.pin == pin) closeGoogle()
        val shown = (_screen.value as? Screen.Joined)?.session
        if (shown == null || shown.isSample || shown.mac.value.pin == pin) {
            next.shown?.let { open(it) } ?: run { _screen.value = Screen.Join }
        } else {
            lookAtOthers()
        }
    }

    /**
     * The first screen's Turn on Tailscale in this app, after a join no route answered: it turns Tailscale on, opens its
     * sign-in when it asks for one, and joins through the link once the device runs (`tailscale.onReady`).
     */
    fun turnOnTailscaleForJoin() {
        if (_failedTailscaleJoin.value == null) return
        signInReturn?.cancel(); signInReturn = null
        tailscale.onNeedsLogin = { url -> if (_failedTailscaleJoin.value != null) openSignIn(url, forJoin = true) }
        val state = tailscale.state.value
        when {
            !tailscale.enabled.value -> tailscale.setEnabled(true)
            state is PhoneTailscaleState.NeedsLogin -> openSignIn(state.url, forJoin = true)
            else -> tailscale.signInAgain()
        }
    }

    /** Settings' Sign in and Sign in again: Tailscale's own page, in a Custom Tab over the app. */
    fun openSignIn(url: String, forJoin: Boolean = false) {
        signingIn = true
        signingInForJoin = forJoin
        _signIn.tryEmit(url)
    }

    /**
     * The app is on screen again after Tailscale's sign-in page: tsnet takes a moment to run after a finished sign-in, so
     * this looks for up to five seconds. A sign-in the first screen asked for that never finished turns Tailscale off
     * again while no computer is kept, as if it had never been turned on.
     */
    private fun returnedFromSignIn() {
        signingIn = false
        val forJoin = signingInForJoin
        signingInForJoin = false
        signInReturn?.cancel()
        signInReturn = scope.launch {
            val deadline = System.nanoTime() / 1_000_000 + SIGN_IN_SETTLE_MS
            tailscale.refreshStatus()
            while (forJoin && tailscale.enabled.value && !tailscale.state.value.isRunning && _kept.value.all.isEmpty() &&
                System.nanoTime() / 1_000_000 < deadline) {
                delay(250)
                tailscale.refreshStatus()
            }
            if (forJoin && !tailscale.state.value.isRunning && _kept.value.all.isEmpty()) {
                tailscale.setEnabled(false)
                _failedTailscaleJoin.value = null
            }
        }
    }

    /**
     * An alert's tap: its computer shows, as a press on Your computer shows it, and Home turns to the card once its
     * cards are read. An alert from a computer no longer kept opens the app as it was.
     */
    fun openAlert(card: String, computer: String) {
        if (_kept.value.all.none { it.pin == computer }) return
        leaveSample()
        if (!show(computer)) return
        (_screen.value as? Screen.Joined)?.session?.show(card)
    }

    /**
     * After FCM dropped the messages it kept for this phone: each kept computer is read afresh, on the connection Home
     * holds for the computer it shows in front and on one of its own for each other, and its alerts are posted or
     * cancelled to match its cards (`PhonePushes.resynced`). A computer not in reach within `RESYNC_REACH_MS` keeps the
     * alerts it has.
     *
     * The job usually runs with no window shown, so a dial through Tailscale in this app starts the device; once the
     * reads end it stops again, as `back()` would stop it, unless a window shows, a sign-in page covers the app or
     * `back()`'s own short wait still runs.
     */
    suspend fun resync() {
        val alerts = alerts ?: return
        try {
            for (mac in _kept.value.all) {
                val shown = (_screen.value as? Screen.Joined)?.session?.takeIf { onScreen.shown && !it.isSample && it.mac.value.pin == mac.pin }
                val session = shown ?: PhoneSession(mac, PinnedDialer({ mac.pin }, keys), scope, appVersion, tailscale = tailscaleRoute)
                    .also { it.start() }
                try {
                    val reached = withTimeoutOrNull(RESYNC_REACH_MS) { session.reach.first { it == PhoneReach.InReach } } != null
                    if (reached) alerts.pushes.resynced(session.cards.value, mac.pin).forEach(alerts::post)
                } finally {
                    if (session !== shown) session.stop()
                }
            }
        } finally {
            if (!onScreen.shown && !signingIn && tailscaleAway?.isActive != true) tailscale.deactivate()
        }
    }

    /** The removed screen's Join again. */
    fun joinAgain() { _screen.value = Screen.Join }

    private companion object {
        const val SIGN_IN_SETTLE_MS = 5_000L
        const val RESYNC_REACH_MS = 30_000L
    }

    /** The name the computer lists this phone by: the phone's own name, or its model. */
    private fun deviceName(): String =
        Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() }?.take(64)
            ?: Build.MODEL.take(64)
}
