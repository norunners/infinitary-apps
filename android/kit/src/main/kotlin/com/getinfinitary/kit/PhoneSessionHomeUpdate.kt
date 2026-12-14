package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * The computer's own update as [PhoneSession] shows and asks for it; the session builds one and is its only caller.
 * Used on the session's one thread.
 */
internal class PhoneSessionHomeUpdate(
    private val scope: CoroutineScope,
    private val sessionContact: () -> PhoneReach,
    private val sessionAccess: () -> String,
    private val computerName: () -> String,
    private val ask: suspend (PhoneRequest) -> JsonElement,
) {
    private val contact: PhoneReach get() = sessionContact()

    var homeUpdates = false; private set
    private val _homeUpdate = MutableStateFlow<PhoneHomeUpdate?>(null)
    val homeUpdate: StateFlow<PhoneHomeUpdate?> = _homeUpdate.asStateFlow()
    private val _homeRestarting = MutableStateFlow(false)
    val homeRestarting: StateFlow<Boolean> = _homeRestarting.asStateFlow()
    private val _homeNotBack = MutableStateFlow(false)
    val homeNotBack: StateFlow<Boolean> = _homeNotBack.asStateFlow()
    private var homeRestartTimer: Job? = null
    private val _homeUpdateLine = MutableStateFlow<String?>(null)
    val homeUpdateLine: StateFlow<String?> = _homeUpdateLine.asStateFlow()
    private val _homeUpdatePolls = MutableStateFlow(false)
    val homeUpdatePolls: StateFlow<Boolean> = _homeUpdatePolls.asStateFlow()

    fun welcomed(protocolVersion: String?, changes: Set<String>) {
        homeUpdates = PhoneHomeUpdate.supported(protocolVersion, changes)
        if (!homeUpdates) _homeUpdate.value = null
    }

    /**
     * A connection that ends while the computer is about to restart is the restart; one that comes back ends it, and
     * the update is read again, so what the phone says next is what the computer answers.
     */
    fun noteHomeContact(was: PhoneReach) {
        if (contact == PhoneReach.InReach) {
            homeRestartTimer?.cancel(); homeRestartTimer = null
            // What the computer said before it restarted no longer holds: nothing shows until it answers again.
            if (_homeRestarting.value) _homeUpdate.value = null
            _homeRestarting.value = false; _homeNotBack.value = false
            if (homeUpdates) scope.launch { runCatching { readHomeUpdate() } }
            refreshHomeUpdateLine()
            return
        }
        refreshHomeUpdateLine()
        if (was != PhoneReach.InReach || _homeRestarting.value || _homeUpdate.value?.aboutToRestart != true) return
        _homeRestarting.value = true
        refreshHomeUpdateLine()
        homeRestartTimer = scope.launch {
            delay(PhoneHomeUpdate.RESTART_PATIENCE_MS)
            if (_homeRestarting.value) { _homeNotBack.value = true; refreshHomeUpdateLine() }
        }
    }

    private fun refreshHomeUpdateLine() {
        val name = computerName()
        _homeUpdateLine.value = when {
            _homeNotBack.value -> PhoneMessages.`viewHomeUpdateNotBack`(`name` = name)
            _homeRestarting.value -> PhoneMessages.`viewHomeUpdateRestarting`(`name` = name)
            !homeUpdates || contact != PhoneReach.InReach -> null
            else -> _homeUpdate.value?.line(name)
        }
        _homeUpdatePolls.value = homeUpdates && contact == PhoneReach.InReach &&
            (_homeUpdate.value?.underWay == true || sessionAccess() != "full")
    }

    suspend fun readHomeUpdate() {
        if (!homeUpdates) return
        _homeUpdate.value = PhoneHomeUpdate.read(ask(PhoneRequest.`homeUpdate`))
        refreshHomeUpdateLine()
    }

    suspend fun installHomeUpdate() {
        if (!homeUpdates) throw PhoneError.Unavailable
        _homeUpdate.value = PhoneHomeUpdate.read(ask(PhoneRequest.`homeUpdateInstall`))
        refreshHomeUpdateLine()
    }

    suspend fun laterHomeUpdate() {
        if (!homeUpdates) throw PhoneError.Unavailable
        _homeUpdate.value = PhoneHomeUpdate.read(ask(PhoneRequest.`homeUpdateLater`))
        refreshHomeUpdateLine()
    }
}
