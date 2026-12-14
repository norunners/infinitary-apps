package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.coroutines.ContinuationInterceptor
import kotlin.coroutines.EmptyCoroutineContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import java.net.URI
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** What the computer says of its connections (`inf:integrations:list`), as far as Google's row reads it. */
data class PhoneIntegrations(val integrations: List<Row>, val addable: List<Addable>) {
    /**
     * What the computer says of the person's own client for a row whose sign-in runs as it (`IntegrationClientView`).
     * A computer from before that change sends none, and its sign-in needs no setup.
     */
    data class Client(
        val kept: Boolean,
        val refused: String? = null,
        val runClient: Boolean? = null,
        /** When Google ends the sign-in, in milliseconds on the computer's clock. */
        val endsAt: Double? = null,
        /** A computer from before the move to Google's MCP servers sends none. */
        val mcp: Mcp? = null,
        /** The sign-in left out Drive, Docs and Sheets; Gmail and Calendar still work. */
        val withoutDrive: Boolean? = null,
    ) {
        /**
         * Google refused the sign-in's calls to its MCP servers, though the sign-in stands: the client is not marked for
         * an AI-powered agent (`agent`), or the MCP services of `off` are off (`service`). `link` is the Google Cloud page
         * that fixes it. A computer from before Drive names Gmail and Calendar in `services` alone.
         */
        data class Mcp(val refused: String, val services: List<String>? = null, val off: List<String>? = null, val link: String)

        companion object {
            fun read(value: JsonElement?): Client? {
                if (value.isNull) return null
                val mcp = value["mcp"].takeUnless { it.isNull }?.let { m ->
                    Mcp(
                        refused = m["refused"].text ?: return@let null,
                        services = m["services"].takeUnless { it.isNull }?.list?.mapNotNull { it.text },
                        off = m["off"].takeUnless { it.isNull }?.list?.mapNotNull { it.text },
                        link = m["link"].text ?: return@let null,
                    )
                }
                return Client(
                    kept = value["kept"].flag,
                    refused = value["refused"].text,
                    runClient = value["runClient"].bool,
                    endsAt = value["endsAt"].numeric,
                    mcp = mcp,
                    withoutDrive = value["withoutDrive"].bool,
                )
            }
        }
    }

    data class Row(val id: String, val kind: String, val account: String?, val health: String, val client: Client?)
    data class Addable(val kind: String, val client: Client?)

    companion object {
        fun read(value: JsonElement): PhoneIntegrations {
            val rows = value["integrations"] as? kotlinx.serialization.json.JsonArray ?: throw PhoneError.InvalidReply
            return PhoneIntegrations(
                integrations = rows.mapNotNull { row ->
                    Row(
                        id = row["id"].text ?: return@mapNotNull null,
                        kind = row["kind"].text ?: return@mapNotNull null,
                        account = row["account"].text,
                        health = row["health"].text ?: "",
                        client = Client.read(row["client"]),
                    )
                },
                addable = value["addable"].list.mapNotNull { entry ->
                    Addable(entry["kind"].text ?: return@mapNotNull null, Client.read(entry["client"]))
                },
            )
        }
    }
}

/**
 * What the Google row says of its client when that outranks its health, and its one next step: the computer's
 * `googleClientState` (src/renderer/src/settings/GoogleClientSetup.tsx), in the same order, as the iPhone's
 * `PhoneGoogleClientState` says it.
 */
data class PhoneGoogleClientState(
    val words: String,
    val detail: String,
    val tone: Tone,
    val next: Next,
    val off: Off? = null,
) {
    /**
     * `Open` opens the Google Cloud page that marks the client for agents, `TurnOn` the one that turns refused services
     * on; `SignInAgain` signs in to grant what the sign-in left out.
     */
    sealed class Next {
        data object SetUpAgain : Next()
        data class Open(val url: String) : Next()
        data class TurnOn(val url: String) : Next()
        data object SignInAgain : Next()

        /** Google Cloud's page for an `Open` or `TurnOn` step, which reads nothing on the computer. */
        val link: String?
            get() = when (this) {
                is Open -> url
                is TurnOn -> url
                else -> null
            }
    }

    /** The services Google refused, by name, for the words while it still does and once it stops. */
    data class Off(val count: Int, val services: String)

    /** `Quiet`: the sign-in works, and the line only offers more. */
    enum class Tone { Danger, Warning, Quiet }

    val nextWords: String
        get() = when (next) {
            Next.SetUpAgain -> PhoneMessages.`integrationsGoogleSetUpAgain`()
            is Next.Open -> PhoneMessages.`integrationsGoogleOpenCloud`()
            is Next.TurnOn -> PhoneMessages.`integrationsGoogleTurnOnCloud`()
            Next.SignInAgain -> PhoneMessages.`phoneGoogleSignInAgain`()
        }

    companion object {
        /**
         * Sentences as one line: one ending in a full-width stop, as Chinese and Japanese write it, takes no space after
         * (the computer's `sentences`).
         */
        internal fun sentences(parts: List<String>): String = parts.filter { it.isNotEmpty() }.fold("") { line, part ->
            when {
                line.isEmpty() -> part
                line.last() in setOf('。', '！', '？') -> line + part
                else -> "$line $part"
            }
        }

        private fun name(service: String): String = when (service) {
            "gmail" -> PhoneMessages.`integrationsGoogleServiceGmail`()
            "calendar" -> PhoneMessages.`integrationsGoogleServiceCalendar`()
            "drive" -> PhoneMessages.`integrationsGoogleServiceDrive`()
            "docs" -> PhoneMessages.`integrationsGoogleServiceDocs`()
            else -> PhoneMessages.`integrationsGoogleServiceSheets`()
        }

        /** The date Google ends a sign-in, as the row says it: the phone's own medium date. */
        internal fun day(at: Double, zone: ZoneId = ZoneId.systemDefault()): String =
            DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(PhoneFormats.locale)
                .format(Instant.ofEpochMilli(at.toLong()).atZone(zone))

        /** `computer` is the computer's name, where the sign-in lives. */
        fun of(client: PhoneIntegrations.Client?, health: String?, computer: String): PhoneGoogleClientState? {
            client ?: return null
            if (client.refused != null) {
                return PhoneGoogleClientState(
                    PhoneMessages.`integrationsGoogleStopped`(), PhoneMessages.`integrationsGoogleStoppedDetail`(),
                    Tone.Danger, Next.SetUpAgain,
                )
            }
            if (health == null || health == "needs_reauth") return null
            val mcp = client.mcp
            if (mcp != null && runCatching { URI(mcp.link).scheme }.getOrNull() == "https") {
                if (mcp.refused == "agent") {
                    return PhoneGoogleClientState(
                        PhoneMessages.`integrationsGoogleAgentRefused`(), PhoneMessages.`integrationsGoogleAgentRefusedDetail`(),
                        Tone.Warning, Next.Open(mcp.link),
                    )
                }
                if (mcp.refused == "service") {
                    val off = mcp.off ?: mcp.services ?: emptyList()
                    val names = PhoneFormats.list(off.map(::name))
                    val count = maxOf(off.size, 1)
                    // What still works: the rest, less Drive, Docs and Sheets while the sign-in leaves them out.
                    val works = listOf("gmail", "calendar", "drive", "docs", "sheets").filter { service ->
                        service !in off && !(client.withoutDrive == true && service in setOf("drive", "docs", "sheets"))
                    }
                    return PhoneGoogleClientState(
                        words = if (off.size in 1..3) PhoneMessages.`integrationsGoogleTurnOn`(`services` = names)
                            else PhoneMessages.`integrationsGoogleTurnOnAll`(),
                        detail = sentences(listOf(
                            if (works.isEmpty()) "" else PhoneMessages.`integrationsGoogleServiceWorks`(
                                `count` = works.size, `services` = PhoneFormats.list(works.map(::name)),
                            ),
                            PhoneMessages.`integrationsGoogleServiceOffDetail`(`count` = count, `services` = names),
                            PhoneMessages.`integrationsGoogleTurnOnSteps`(),
                        )),
                        tone = Tone.Warning, next = Next.TurnOn(mcp.link), off = Off(count, names),
                    )
                }
            }
            client.endsAt?.let { endsAt ->
                val date = day(endsAt)
                return PhoneGoogleClientState(
                    PhoneMessages.`integrationsGoogleStops`(`date` = date), PhoneMessages.`integrationsGoogleStopsDetail`(`date` = date),
                    Tone.Warning, Next.SetUpAgain,
                )
            }
            if (client.withoutDrive == true) {
                return PhoneGoogleClientState(
                    PhoneMessages.`integrationsGoogleWithoutDrive`(), PhoneMessages.`phoneGoogleWithoutDriveDetail`(`computer` = computer),
                    Tone.Quiet, Next.SignInAgain,
                )
            }
            return null
        }
    }
}

/**
 * Google's row in the phone's Settings (docs/android.md, "Google in Settings"), the iPhone's `PhoneGoogle`. The sign-in
 * runs on the computer, which keeps Google's keys; this phone shows its page, catches the browser's return on its own
 * loopback address and passes it to the computer, or passes the address the person pastes when it cannot listen.
 *
 * Every member is used on `scope`'s one thread, the main thread in the app, as the session's are.
 */
class PhoneGoogle(private val session: PhoneSession, private val scope: CoroutineScope, private val wall: () -> Long = System::currentTimeMillis) {
    sealed class Stage {
        data object Idle : Stage()
        /** Google's notice is up; nothing is asked of the computer until it is accepted. */
        data object Notice : Stage()
        /** The setup of the person's own client is up: Google's page, then its client file for the computer to keep. */
        data object Setup : Stage()
        /**
         * The computer's sign-in waits. `page` is its page once heard; `caught` says this phone listens for the return,
         * and false asks for the address instead.
         */
        data class Waiting(val page: PhoneSignInPage?, val caught: Boolean) : Stage()
    }

    /** What the row draws, as one value, so the screen redraws whenever any of it changes. */
    data class State(
        /** Google's connection on the computer, or null when it has none. */
        val row: PhoneIntegrations.Row? = null,
        /** The computer's facts on the person's own Google client, from its row or, with none, its addable entry. */
        val client: PhoneIntegrations.Client? = null,
        /** Why the computer refused the client file, under the setup's field. */
        val setupProblem: String? = null,
        /** The computer answered its connections: the row shows only then. */
        val read: Boolean = false,
        val stage: Stage = Stage.Idle,
        val problem: String? = null,
        /** The pasted address's refusal, under its field. */
        val refused: String? = null,
        val busy: Boolean = false,
        /** The page to show now; the app opens it in the phone's browser over the app and clears it once opened. */
        val showing: String? = null,
        /** The return check runs on the computer. */
        val checking: Boolean = false,
        /** When the return check began: the computer keeps checking for `FOLLOW_UP_WINDOW_MS` after it. */
        val checkedAt: Long? = null,
        /** Said once when Google stops refusing after a return check. */
        val cleared: String? = null,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()
    private var current: State
        get() = _state.value
        set(value) { _state.value = value }

    /** The row's Google Cloud step was pressed: the app's return asks the computer to check Google again. */
    var returning = false; private set
    private var listener: PhoneSignInReturnListener? = null
    private var asking = 0
    private var cancelling = false
    /**
     * The refusal as it stood at the press: the computer's follow-ups clear services one at a time, and the words name
     * every one that came back on.
     */
    private var pressedOn: PhoneGoogleClientState? = null
    private var following: Job? = null
    /** Ends a wait the computer has stopped, when no word of that end can reach the phone, such as after its restart. */
    private var waitLimit: Job? = null

    init {
        session.onSignInPage = { heard(it) }
        session.onSignInEnded = { ended(it) }
    }

    /** The computer takes a sign-in's return from this phone; an older one is named instead of the Sign in button. */
    val homeTakesReturn: Boolean get() = session.homeTakesSignInReturn

    /** Reads the computer's connections again. One that refuses the read hides the row. */
    suspend fun refresh() {
        try {
            take(PhoneIntegrations.read(session.ask(PhoneRequest.`integrations`)))
            if (current.checkedAt != null) noteCleared()
        } catch (error: CancellationException) {
            throw error
        } catch (error: PhoneError.Unavailable) {
            return
        } catch (_: Exception) {
            current = current.copy(read = false)
        }
    }

    /** Google signs in only as the person's own client: with none kept, or one Google refused, a sign-in is its setup. */
    val needsSetup: Boolean
        get() {
            val client = current.client ?: return false
            return (!client.kept && client.runClient != true) || client.refused != null
        }

    /** The row's client state, when it outranks the row's health. */
    val clientState: PhoneGoogleClientState?
        get() = PhoneGoogleClientState.of(current.client, current.row?.health, session.mac.value.name)

    /**
     * The row's Google Cloud step was pressed: the next return to the app checks again. A phone that only reads cannot
     * ask its computer to check, so nothing is armed and its row stays as it is.
     */
    fun pressedGoogleCloud() {
        if (!session.canChange) return
        returning = true; pressedOn = clientState
        current = current.copy(cleared = null)
    }

    /**
     * Back from Google Cloud: the computer asks Google again (`inf:integrations:check`), and keeps asking for a few
     * minutes after (docs/integrations.md, "Google").
     */
    suspend fun returned(now: Long = wall()) {
        val row = current.row
        if (!returning || row == null) return
        returning = false
        current = current.copy(checking = true, checkedAt = now)
        try {
            take(PhoneIntegrations.read(session.ask(PhoneRequest.`integrationCheck`, listOf(JsonPrimitive(row.id)))))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            current = current.copy(problem = error.message)
        } finally {
            current = current.copy(checking = false)
        }
        noteCleared()
        if (pressedOn != null) follow(now)
    }

    /**
     * Nothing tells the phone when the computer's follow-ups clear a refusal, so it reads the connections again on the
     * same schedule, a moment after each follow-up (which waits for Google's answer first), and its waiting line goes
     * when the schedule ends.
     */
    private fun follow(start: Long) {
        following?.cancel()
        following = scope.launch {
            for (wait in PhoneGoogleWords.followUpWaits) {
                delay(((wait + 2) * 1000).toLong())
                if (current.checkedAt != start) return@launch
                refresh()
            }
            if (current.checkedAt == start) current = current.copy(checkedAt = null)
        }
    }

    /** The line under the row while Google still refuses services inside the computer's follow-up window. */
    fun waitingDetail(now: Long = wall()): String? {
        val checkedAt = current.checkedAt ?: return null
        if (now - checkedAt >= FOLLOW_UP_WINDOW_MS) return null
        val off = clientState?.off ?: return null
        return PhoneMessages.`integrationsGoogleNotOnYet`(`count` = off.count)
    }

    private fun noteCleared() {
        val pressed = pressedOn ?: return
        if (pressed.next.link == null || clientState?.next?.link != null) return
        val words = pressed.off?.let { PhoneMessages.`integrationsGoogleServicesOn`(`count` = it.count, `services` = it.services) }
            ?: PhoneMessages.`integrationsGoogleAgentOn`()
        current = current.copy(cleared = words, checkedAt = null)
        pressedOn = null
    }

    /**
     * Sign in: shows Google's notice first, which must be accepted before anything is asked of the computer; with no
     * client of the person's kept, the setup comes first.
     */
    fun begin() {
        current = current.copy(problem = null, refused = null, setupProblem = null, stage = if (needsSetup) Stage.Setup else Stage.Notice)
    }

    /** Set up (again): the setup, whatever is kept now. */
    fun beginSetup() {
        current = current.copy(problem = null, refused = null, setupProblem = null, stage = Stage.Setup)
    }

    fun declineNotice() { if (current.stage == Stage.Notice) current = current.copy(stage = Stage.Idle) }

    fun declineSetup() { if (current.stage == Stage.Setup) current = current.copy(stage = Stage.Idle) }

    /**
     * Hands the client file to the computer, which keeps its secret in Secrets and answers its connections; kept, the
     * sign-in goes on to Google's notice, as on the computer.
     */
    suspend fun keepClient(file: String) {
        if (current.stage != Stage.Setup || file.isBlank()) return
        current = current.copy(busy = true, setupProblem = null)
        try {
            take(PhoneIntegrations.read(session.ask(PhoneRequest.`keepClient`, listOf(JsonPrimitive(PhoneGoogleWords.kind), JsonPrimitive(file)))))
            if (current.stage == Stage.Setup) current = current.copy(stage = Stage.Notice)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            current = current.copy(setupProblem = error.message)
        } finally {
            current = current.copy(busy = false)
        }
    }

    /** The notice was accepted: the computer starts its sign-in and answers once the browser came back. */
    fun accept() {
        if (current.stage != Stage.Notice) return
        cancelling = false
        current = current.copy(problem = null, refused = null, stage = Stage.Waiting(null, false))
        session.holdsWhileAway = true
        asking += 1
        val mine = asking
        waitLimit?.cancel()
        waitLimit = scope.launch {
            delay(PhoneGoogleWords.signInWaitMs)
            if (mine != asking || current.stage !is Stage.Waiting) return@launch
            waitLimit = null
            finish()
            refresh()
        }
        scope.launch {
            try {
                val answer = session.ask(
                    PhoneRequest.`signIn`,
                    listOf(JsonPrimitive(PhoneGoogleWords.kind), PhoneJson.obj("noticeAccepted" to JsonPrimitive(true))),
                    waits = false,
                )
                take(PhoneIntegrations.read(answer["view"] ?: throw PhoneError.InvalidReply))
                if (mine == asking) finish()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (mine != asking) return@launch
                // Out of reach or unconfirmed: the sign-in still waits there, and its end says when it stopped.
                if (error is PhoneError.Unavailable || error is PhoneError.Unconfirmed) return@launch
                if (!cancelling) current = current.copy(problem = error.message)
                finish()
            }
        }
    }

    fun openAgain() {
        val stage = current.stage
        if (stage is Stage.Waiting && stage.page != null) current = current.copy(showing = stage.page.url)
    }

    /** The app opened the page, or could not: either way it is no longer asked for. */
    fun shown() { current = current.copy(showing = null) }

    suspend fun cancel() {
        cancelling = true
        current = current.copy(busy = true)
        try {
            take(PhoneIntegrations.read(session.ask(PhoneRequest.`signInCancel`)))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            current = current.copy(problem = error.message)
        } finally {
            current = current.copy(busy = false)
        }
        finish()
    }

    /** Hands the address the browser ended on to the computer, which passes it to its waiting sign-in once. */
    suspend fun paste(address: String) {
        val page = (current.stage as? Stage.Waiting)?.page ?: return
        val said = address.trim()
        if (said.isEmpty()) return
        current = current.copy(busy = true, refused = null)
        try {
            val answer = PhoneSignInAnswer.read(session.ask(PhoneRequest.`signInReturn`, listOf(returnArgs(page.id, said))))
            if (answer.status != 200) current = current.copy(refused = PhoneGoogleWords.pasteRefused)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            current = current.copy(refused = error.message)
        } finally {
            current = current.copy(busy = false)
        }
    }

    /** Signs out: the computer forgets Google's sign-in and removes the connection. */
    suspend fun signOut() {
        val row = current.row ?: return
        current = current.copy(busy = true, problem = null)
        try {
            take(PhoneIntegrations.read(session.ask(PhoneRequest.`integrationRemove`, listOf(JsonPrimitive(row.id)))))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            current = current.copy(problem = error.message)
        } finally {
            current = current.copy(busy = false)
        }
    }

    /** Stops listening, as the row leaves for good. */
    fun close() {
        following?.cancel()
        waitLimit?.cancel(); waitLimit = null
        listener?.stop(); listener = null
        session.holdsWhileAway = false
        if (session.onSignInPage != null) { session.onSignInPage = null; session.onSignInEnded = null }
    }

    /** The computer's sign-in opened its page for its views. Only a sign-in this phone asked for shows it here. */
    private fun heard(page: PhoneSignInPage) {
        val stage = current.stage
        if (stage !is Stage.Waiting || stage.page != null) return
        current = current.copy(stage = Stage.Waiting(page, false))
        scope.launch {
            val started = PhoneSignInReturnListener.start(page.port) { path ->
                val answer = handBack(page.id, path)
                if (answer.status == 502) scope.launch { lost(page.id) }
                answer
            }
            val now = current.stage
            if (now !is Stage.Waiting || now.page?.id != page.id) { started?.stop(); return@launch }
            listener = started
            current = current.copy(stage = Stage.Waiting(page, started != null), showing = page.url)
        }
    }

    /** Passes the browser's return to the computer and answers the page it said; one it cannot pass says why. */
    private suspend fun handBack(id: String, address: String): PhoneSignInAnswer = try {
        // The session is used on its scope's one thread; the listener answers on its own.
        withContext(scope.coroutineContext[ContinuationInterceptor] ?: EmptyCoroutineContext) {
            PhoneSignInAnswer.read(session.ask(PhoneRequest.`signInReturn`, listOf(returnArgs(id, address))))
        }
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        PhoneSignInAnswer(502, "<!doctype html><meta charset=utf-8><p>${escape(error.message.orEmpty())}</p>")
    }

    /** The return could not reach the computer: the address is asked for instead, as on the computers. */
    private fun lost(id: String) {
        val stage = current.stage
        if (stage !is Stage.Waiting || !stage.caught || stage.page?.id != id) return
        current = current.copy(stage = Stage.Waiting(stage.page, false))
    }

    /** The computer's sign-in stopped waiting, whatever ended it. */
    private fun ended(id: String) {
        val stage = current.stage
        if (stage !is Stage.Waiting || stage.page?.id != id) return
        finish()
        scope.launch { refresh() }
    }

    private fun finish() {
        waitLimit?.cancel(); waitLimit = null
        listener?.stop(); listener = null
        session.holdsWhileAway = false
        current = current.copy(stage = Stage.Idle, showing = null)
    }

    private fun take(view: PhoneIntegrations) {
        val row = view.integrations.firstOrNull { it.kind == PhoneGoogleWords.kind }
        current = current.copy(
            row = row,
            client = row?.client ?: view.addable.firstOrNull { it.kind == PhoneGoogleWords.kind }?.client,
            read = true,
        )
    }

    companion object {
        /** How long the computer keeps checking after a check that finds a refusal. */
        val FOLLOW_UP_WINDOW_MS: Long = (PhoneGoogleWords.followUpWaits.sum() * 1000).toLong()

        private fun returnArgs(id: String, address: String) =
            PhoneJson.obj("id" to JsonPrimitive(id), "address" to JsonPrimitive(address))

        private fun escape(words: String) = words.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    }
}
