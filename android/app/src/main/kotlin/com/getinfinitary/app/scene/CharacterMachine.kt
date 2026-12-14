package com.getinfinitary.app.scene

import kotlin.math.max
import kotlin.math.min

/** Native counterpart of character/machine.ts. Real inputs win; emotes never invent activity. */
class CharacterMachine(now: Double, private val random: () -> Double = { Math.random() }) {
    enum class Mode {
        IDLE, LISTENING, WORKING, GREET, CELEBRATE, PONDER, CONFUSED, FIDGET, NOD, SALUTE, TICK, TUCK, AWW;

        /** The name the desktop and the catalog use. */
        val raw: String get() = name.lowercase()
        val reply: Boolean get() = this == NOD || this == SALUTE || this == TICK || this == TUCK || this == AWW

        companion object {
            fun of(raw: String): Mode? = entries.firstOrNull { it.raw == raw }
        }
    }

    enum class Fidget {
        ROLL, YAWN, ORBIT, ORION, DIPPER, SATURN, GALAXY, ALGOL, TUNNEL, SPHERE, CORKSCREW, SUPERNOVA, SHOWER, STORM, FIREBALL, BLACKHOLE;

        val raw: String get() = name.lowercase()

        companion object {
            fun of(raw: String): Fidget? = entries.firstOrNull { it.raw == raw }
        }
    }

    var mode = Mode.IDLE
        private set
    var variant: Fidget? = null
        private set
    private var lastFidget: Fidget? = null
    private var busy = false
    private var enteredAt = now
    private var fidgetAfter = 9 + random() * 7
    private var heldReply: Mode? = null
    private var listening = false

    /** The captain's press cleared the stage while another emote played: the fidget it plays next. */
    private var heldClearFidget = false

    private fun go(to: Mode, now: Double) {
        mode = to; enteredAt = now
        if (to == Mode.IDLE) fidgetAfter = 9 + random() * 7
        if (to != Mode.FIDGET) variant = null
    }

    fun setInputs(listening: Boolean, busy: Boolean, now: Double) {
        val fell = !busy && this.busy
        this.busy = busy
        val reply = if (fell) heldReply else null
        if (fell) heldReply = null
        this.listening = listening
        if (listening) heldClearFidget = false
        if (listening) {
            if (mode != Mode.LISTENING) go(Mode.LISTENING, now)
            return
        }
        if (mode == Mode.LISTENING) { go(if (busy) Mode.WORKING else Mode.IDLE, now); return }
        if (seconds(mode) != null) return
        if (reply != null) { go(reply, now); return }
        if (mode == Mode.IDLE && busy) go(Mode.WORKING, now)
        if (mode == Mode.WORKING && !busy) go(Mode.IDLE, now)
    }

    fun request(emote: Mode, now: Double, variant: Fidget? = null): Boolean {
        if (seconds(emote) == null) return false
        if (busy && emote.reply) {
            heldReply?.let { return it == emote }
            heldReply = emote; return true
        }
        if (mode != Mode.IDLE && mode != Mode.WORKING) return false
        if (emote == Mode.FIDGET) {
            val pool = Fidget.entries.filter { it != lastFidget }
            this.variant = variant ?: pool[min(pool.size - 1, (random() * pool.size).toInt())]
            lastFidget = this.variant
        }
        go(emote, now); return true
    }

    /** The captain's own press took the last card off the stage: one fidget, after any emote playing; attention wins. */
    fun stageCleared(now: Double): Boolean {
        if (listening) return false
        if (request(Mode.FIDGET, now)) return true
        heldClearFidget = true; return true
    }

    private val duration: Double?
        get() {
            if (mode == Mode.FIDGET) return (CharacterCatalog.shared.fidgets[(variant ?: Fidget.ROLL).raw] ?: 2300.0) / 1000
            return seconds(mode)
        }

    /** The mode now and how far through its emote, 0..1 (0 for a mode with no length). */
    fun update(now: Double): Pair<Mode, Double> {
        duration?.let { d ->
            if (now - enteredAt >= d) {
                go(if (busy) Mode.WORKING else Mode.IDLE, now)
                if (heldClearFidget) { heldClearFidget = false; request(Mode.FIDGET, now) }
            }
        }
        if (mode == Mode.IDLE && now - enteredAt >= fidgetAfter) request(Mode.FIDGET, now)
        return mode to (duration?.let { min(1.0, max(0.0, now - enteredAt) / it) } ?: 0.0)
    }

    companion object {
        fun seconds(mode: Mode): Double? = CharacterCatalog.shared.durations[mode.raw]?.let { it / 1000 }
    }
}
