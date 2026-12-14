package com.getinfinitary.kit

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonPrimitive

/** Whether this phone shows card alerts: the person's answer to the one ask, and Android's own setting for the app. */
enum class PhonePushPermission { NotAsked, On, Off }

/** One alert shown now: its own name, the card it opens, which push of that card, and the computer whose key opened it. */
data class PhonePushShown(val id: String, val cardId: String?, val push: String?, val computer: String?)

/** What the phone's alerts reach outside the kit: Android, Firebase, the relay, the kept record and the computer. */
interface PhonePushEffects {
    /** The person's answer and Android's setting, read again each time: Android tells no app when its setting changes. */
    fun permission(): PhonePushPermission
    /** Whether this phone has Google Play services, which FCM needs; without them the app works and alerts are off. */
    fun available(): Boolean
    /** Android's own question, on Android 13 and later; true when the person allowed notifications. */
    suspend fun askPermission(): Boolean
    /** Whether the person answered the one ask, either way. */
    fun askedPerson(): Boolean
    /** Keeps the person's answer to the one ask: yes wants alerts even while Android's setting still says no. */
    fun noteAskedPerson(answer: Boolean)
    /** Starts FCM and answers its registration token, or null when none came. */
    suspend fun token(): String?
    /** Gives up the token and stops FCM starting by itself, once the last computer is forgotten. */
    suspend fun dropToken()
    /** Posts JSON to the relay; the answer's status, or null when none came. */
    suspend fun post(path: String, body: String): Int?
    /** The kept record, null when none is kept; it throws when the record cannot be read now. */
    fun load(): PhonePushHeld?
    /** Writes the record; it throws unless the write was confirmed. */
    fun save(held: PhonePushHeld)
    fun shown(): List<PhonePushShown>
    fun remove(ids: List<String>)
    fun now(): Long
    suspend fun wait(ms: Long)
}

/**
 * The phone's alerts over a run (docs/android.md, "Card alerts"; the iPhone's `PhonePushes`): it asks the person once
 * after joining, keeps its FCM token and the relay's grant current, and hands each computer it reaches its registration,
 * or null while alerts are off, at each welcome. Every kept computer shares the token and grant, and each has its own
 * sealing key. Used on one thread.
 */
class PhonePushes(private val effects: PhonePushEffects) {
    private val _permission = MutableStateFlow<PhonePushPermission?>(null)
    val permission: StateFlow<PhonePushPermission?> = _permission.asStateFlow()
    private val _asking = MutableStateFlow(false)
    /** The one-sentence ask shows now. */
    val asking: StateFlow<Boolean> = _asking.asStateFlow()
    private val _available = MutableStateFlow(true)
    val available: StateFlow<Boolean> = _available.asStateFlow()

    private var held: PhonePushHeld? = null
    private var token: String? = null
    private var askedFor: String? = null
    private var hand: (suspend (PhonePushRegistration?) -> Boolean)? = null
    private var reaching: String? = null
    private var takesWithdrawals = false
    private var lettering = false
    private var letterAgain = false

    /** The app came to the front: Android's setting is read again, and the token asked for while a computer is kept. */
    suspend fun opened() {
        refresh()
        if (_permission.value == PhonePushPermission.On && _available.value && keep()?.computers?.isNotEmpty() == true) fetchToken()
        update()
        handOver()
        writeLetters()
    }

    private fun refresh() {
        _available.value = effects.available()
        _permission.value = effects.permission()
    }

    /**
     * The computers the phone keeps, by pin and name, read from its own saved list: each gets its own key, and one
     * missing from the list was forgotten, so its key goes after a stop letter is made with it. An empty list lets go
     * of the token too. The record changes only once the write is confirmed; the next list tries again.
     */
    suspend fun kept(kept: List<Pair<String, String>>) {
        var next = keep() ?: return
        if (kept.isEmpty()) {
            if (next.computers.isNotEmpty() || next.token != null) reset(stopping(next.computers.map { it.key }, next))
            removeUnkept(); writeLetters(); return
        }
        val dropped = next.computers.filter { computer -> kept.none { it.first == computer.pin } }
        if (dropped.isNotEmpty()) next = stopping(dropped.map { it.key }, next)
        val computers = next.computers.filter { computer -> kept.any { it.first == computer.pin } }.map { computer ->
            computer.copy(name = kept.first { it.first == computer.pin }.second)
        } + kept.filter { (pin) -> next.computers.none { it.pin == pin } }.map { (pin, name) -> PhonePushComputer(pin, name, PhonePushSeal.newKey()) }
        next = next.copy(computers = computers)
        if (next != held && !commit(next)) return
        removeUnkept()
        writeLetters()
    }

    /**
     * A computer's welcome: `hand` asks `inf:devices:push` on that connection. Only a computer whose hello lists
     * `phone-push-fcm` takes an Android phone's registration; another is named for an update and gets none.
     */
    suspend fun reached(computer: String, takesPushes: Boolean, takesWithdrawals: Boolean, hand: suspend (PhonePushRegistration?) -> Boolean) {
        reaching = computer
        this.takesWithdrawals = takesWithdrawals
        this.hand = if (takesPushes) hand else null
        if (_permission.value == null) refresh()
        if (takesPushes && _permission.value == PhonePushPermission.On && _available.value && token == null) fetchToken()
        update()
        handOver()
    }

    /** The connection ended, or the phone stopped showing that computer. */
    fun left() { hand = null; reaching = null; update() }

    /**
     * FCM handed a token, a new one or the one it holds: one with no lasting grant asks the relay for one. FCM may hand
     * it to a process it started in the background, before anything read Android's setting.
     */
    suspend fun tokenArrived(token: String) {
        if (!PhonePushSeal.isToken(token)) return
        this.token = token
        if (_permission.value == null) refresh()
        val held = keep() ?: return
        if (needsGrant(held, token)) askRelay() else { handOver(); writeLetters() }
    }

    /**
     * The relay's grant arrived through FCM: it is kept and handed on, and each kept computer gets a renew letter. A
     * process FCM started for the grant holds no token of its own, and the kept one may predate the token the grant was
     * made for, so it reads FCM's current token before falling back to the kept one.
     */
    suspend fun grantArrived(grant: String) {
        if (_permission.value == null) refresh()
        val start = keep() ?: return
        val named = askedFor ?: token ?: effects.token()?.takeIf(PhonePushSeal::isToken) ?: start.token ?: return
        if (!commit(start.copy(token = named, grant = grant))) return
        askedFor = null
        handOver()
        writeLetters()
    }

    /** The person answered the one ask: yes goes on to Android's own question where Android asks one. */
    suspend fun answer(yes: Boolean) {
        _asking.value = false
        effects.noteAskedPerson(yes)
        if (!yes) { refresh(); handOver(); return }
        effects.askPermission()
        refresh()
        if (_permission.value == PhonePushPermission.On && _available.value) fetchToken()
        handOver()
    }

    /** Settings' Turn on, after the person said Not now. */
    suspend fun turnOn() = answer(true)

    /** A withdrawal one computer's key opened: the alerts of the pushes it names go, and any other push of the card stays. */
    fun withdraw(withdrawal: PhonePushWithdrawal, computer: String) {
        val gone = effects.shown().filter { it.computer == computer && it.cardId != null && withdrawal.names(it.cardId, it.push) }
        if (gone.isNotEmpty()) effects.remove(gone.map { it.id })
    }

    /**
     * The computer's cards are read: its alerts for cards no longer on its stage, or whose newest version was seen
     * anywhere, go. Other computers' alerts stay; one that opened no card goes only while one computer is kept.
     */
    fun clear(due: Set<String>, computer: String) {
        val one = (held?.computers?.size ?: 0) <= 1
        val gone = effects.shown().filter { shown ->
            if (shown.cardId == null) one else shown.computer == computer && shown.cardId !in due
        }
        if (gone.isNotEmpty()) effects.remove(gone.map { it.id })
    }

    /**
     * FCM dropped the messages it kept for this phone (`onDeletedMessages`: past 100 waiting, it drops them all), so
     * card pushes and withdrawals were lost alike. With `computer`'s cards read afresh, its alerts for cards no longer due
     * go, and each due card that shows no alert gets one, naming no push, since the push that stood for it is gone.
     */
    fun resynced(cards: List<PhoneCard>, computer: String): List<PhonePushNotice> {
        val held = keep() ?: return emptyList()
        val kept = held.computers.firstOrNull { it.pin == computer } ?: return emptyList()
        val due = due(cards)
        clear(due, computer)
        val showing = effects.shown().filter { it.computer == computer }.mapNotNull { it.cardId }.toSet()
        val subtitle = kept.name.takeIf { held.computers.size > 1 }
        return cards.filter { it.id in due && it.id !in showing }.map { PhonePushNotice(it.title, "", it.id, null, computer, subtitle) }
    }

    /** The kept computers, for the alert service, which opens each push with their keys; empty while none can be read. */
    fun computers(): List<PhonePushComputer> = keep()?.computers.orEmpty()

    private fun update() {
        _asking.value = hand != null && _available.value && _permission.value == PhonePushPermission.NotAsked && !effects.askedPerson()
    }

    private suspend fun fetchToken() {
        val fresh = effects.token() ?: return
        tokenArrived(fresh)
    }

    private fun needsGrant(held: PhonePushHeld, token: String): Boolean {
        val expiry = held.grant?.let(PhonePushSeal::expiry)
        if (held.token != token || expiry == null || expiry <= effects.now()) return true
        return expiry - effects.now() < RENEW_BEFORE_MS
    }

    private suspend fun handOver() {
        val hand = hand ?: return
        when (_permission.value) {
            null, PhonePushPermission.NotAsked -> return
            PhonePushPermission.Off -> runCatching { hand(null) }
            PhonePushPermission.On -> {
                if (!_available.value) { runCatching { hand(null) }; return }
                val held = keep() ?: return
                val token = token ?: held.token ?: return
                val grant = held.grant?.takeIf { held.token == token && (PhonePushSeal.expiry(it) ?: 0) > effects.now() } ?: return
                val key = held.computers.firstOrNull { it.pin == reaching }?.key ?: return
                val registration = PhonePushRegistration(token, grant, key, takesWithdrawals)
                val kept = runCatching { hand(registration) }.getOrNull() ?: return
                if (kept) return
                // The computer did not keep the grant: the relay refused it this run, so the phone asks for a new one. Only
                // that grant goes, so a key kept or forgotten meanwhile stays.
                val refused = keep()?.takeIf { it.grant == registration.grant } ?: return
                if (!commit(refused.copy(grant = null))) return
                askRelay()
            }
        }
    }

    private suspend fun askRelay() {
        val token = token ?: return
        if (_permission.value != PhonePushPermission.On) return
        val held = keep() ?: return
        val now = effects.now()
        held.asked?.let { if (now - it in 0 until ASK_EVERY_MS) return }
        // An ask the phone could not note waits, so a failing write never asks the relay more than once in ASK_EVERY_MS.
        if (!commit(held.copy(asked = now))) return
        askedFor = token
        val body = PhoneJson.write(PhoneJson.obj("service" to JsonPrimitive("fcm"), "token" to JsonPrimitive(token), "environment" to JsonPrimitive("production")))
        // 202: the grant comes through FCM. Anything else waits for the next ask.
        effects.post(REGISTER, body)
    }

    /** The last computer is forgotten: no handover, no token, and every key gone; waiting stop letters stay. */
    private suspend fun reset(from: PhonePushHeld) {
        left()
        token = null; askedFor = null
        effects.dropToken()
        commit(PhonePushHeld(stops = from.stops, letterAt = from.letterAt))
    }

    private fun stopping(keys: List<String>, held: PhonePushHeld): PhonePushHeld {
        val token = held.token ?: return held
        val grant = held.grant ?: return held
        val expiry = PhonePushSeal.expiry(grant) ?: return held
        if (expiry - effects.now() <= LETTER_GRANT_LEAST_MS) return held
        var next = held
        val made = keys.mapNotNull { key ->
            val at = nextLetterAt(next).also { next = next.copy(letterAt = it) }
            val box = PhonePushSeal.letterBox(key) ?: return@mapNotNull null
            val sealed = PhonePushSeal.sealLetter(PhonePushSeal.stopLetter(at), key) ?: return@mapNotNull null
            PhonePushStop(box, sealed, token, grant)
        }
        return next.copy(stops = held.stops + made)
    }

    private fun nextLetterAt(held: PhonePushHeld): Long = maxOf(effects.now(), (held.letterAt ?: 0) + 1)

    private fun commit(next: PhonePushHeld): Boolean {
        try { effects.save(next) } catch (_: Exception) { return false }
        held = next
        return true
    }

    /** Every alert of a computer no longer kept goes, and every one while none is kept. */
    private fun removeUnkept() {
        val computers = held?.computers ?: return
        val gone = effects.shown().filter { shown ->
            computers.isEmpty() || (shown.computer != null && computers.none { it.pin == shown.computer })
        }
        if (gone.isNotEmpty()) effects.remove(gone.map { it.id })
    }

    /** The kept record, made on first use; null while it cannot be read, which is asked again next time rather than taken for none. */
    private fun keep(): PhonePushHeld? {
        held?.let { return it }
        val found = try { effects.load() } catch (_: Exception) { return null }
        if (found != null) { held = found; return found }
        return if (commit(PhonePushHeld())) held else null
    }

    /** Writes the stop letters waiting, then a renew letter for each kept computer lettered under another grant. One pass at a time. */
    private suspend fun writeLetters() {
        if (lettering) { letterAgain = true; return }
        lettering = true
        try {
            do {
                letterAgain = false
                writeStops()
                writeRenewals()
            } while (letterAgain)
        } finally { lettering = false }
    }

    private suspend fun writeStops() {
        val waiting = keep()?.stops.orEmpty()
        if (waiting.isEmpty()) return
        val answered = waiting.filter { stop ->
            val status = postLetter(stop.token, stop.grant, stop.box, stop.sealed)
            status != null && (status in 200..299 || status == 403 || status == 404)
        }
        val held = keep() ?: return
        if (answered.isNotEmpty()) commit(held.copy(stops = held.stops - answered.toSet()))
    }

    private suspend fun writeRenewals() {
        if (_permission.value != PhonePushPermission.On) return
        val start = keep() ?: return
        val token = start.token ?: return
        val grant = start.grant ?: return
        val expiry = PhonePushSeal.expiry(grant) ?: return
        if (expiry - effects.now() <= LETTER_GRANT_LEAST_MS) return
        for (computer in start.computers.filter { it.lettered != grant }) {
            var held = keep()?.takeIf { it.grant == grant } ?: return
            if (held.computers.none { it.pin == computer.pin && it.key == computer.key }) continue
            val box = PhonePushSeal.letterBox(computer.key) ?: continue
            val at = nextLetterAt(held)
            held = held.copy(letterAt = at)
            val sealed = PhonePushSeal.sealLetter(PhonePushSeal.renewLetter(token, grant, at), computer.key) ?: continue
            if (!commit(held)) return
            when (val status = postLetter(token, grant, box, sealed)) {
                404 -> return
                403 -> {
                    val refused = keep()?.takeIf { it.grant == grant } ?: return
                    if (commit(refused.copy(grant = null))) askRelay()
                    return
                }
                else -> {
                    if (status == null || status !in 200..299) continue
                    val done = keep()?.takeIf { it.grant == grant } ?: return
                    commit(done.copy(computers = done.computers.map { if (it.pin == computer.pin && it.key == computer.key) it.copy(lettered = grant) else it }))
                }
            }
        }
    }

    /** Posts one letter; a 429 is written again a second later, at most LETTER_TRIES times in all. */
    private suspend fun postLetter(token: String, grant: String, box: String, sealed: String): Int? {
        val body = PhoneJson.write(PhoneJson.obj(
            "service" to JsonPrimitive("fcm"), "token" to JsonPrimitive(token), "environment" to JsonPrimitive("production"),
            "grant" to JsonPrimitive(grant), "box" to JsonPrimitive(box), "sealed" to JsonPrimitive(sealed),
        ))
        var status = effects.post(LETTER, body)
        var tries = 1
        while (status == 429 && tries < LETTER_TRIES) {
            effects.wait(1_000)
            status = effects.post(LETTER, body)
            tries += 1
        }
        return status
    }

    companion object {
        /**
         * The cards an alert may stand for: on the computer's stage, as the computer's `onStage` reads it, not ended, and
         * with a newest version no one has seen anywhere.
         */
        fun due(cards: List<PhoneCard>): Set<String> =
            cards.filter { (it.awaiting == null || it.sentBackAt != null) && !it.isPast && !it.currentUpdateSeen }.map { it.id }.toSet()

        /** The relay's register and letter requests, beside the address computers post to. */
        const val REGISTER = "register"
        const val LETTER = "letter"
        /** A grant lasts 30 days; the phone asks for the next one in its last three. */
        const val RENEW_BEFORE_MS = 3 * 86_400_000L
        /** The relay sends the grant as a message FCM keeps ten minutes, so the phone asks again only after that. */
        const val ASK_EVERY_MS = 10 * 60_000L
        /** The relay refuses a letter whose grant has less than a minute left. */
        const val LETTER_GRANT_LEAST_MS = 60_000L
        /** The relay takes one write a second to a box; the newest letter is written again a second later, three times at most. */
        const val LETTER_TRIES = 3
    }
}
