package com.getinfinitary.app.scene

import java.util.Collections
import java.util.WeakHashMap

/** A scene event the crew reacts to: a report, a steer, a failed turn, or a turn's token usage. */
data class SceneSignal(val kind: Kind, val taskId: String, val tokens: Double) {
    enum class Kind { REPORT, STEER, FAILED, USAGE }
}

/** A crew scene on screen, which hears every signal that is not the first mate's own usage. */
fun interface SceneCrew {
    fun receive(signal: SceneSignal)
}

/**
 * Live-only reactions and the greeting handed between visible scenes. A scene's motion starts on its render thread while
 * presses and signals arrive on the main thread, so every entry takes the object's lock. Times are seconds since the
 * epoch.
 */
object CharacterReactions {
    private val lock = Any()

    /** The first character a person sees after the app opens or joins a computer greets once. */
    private var greeting = true

    /** The characters on screen now; a reaction reaches only these, never one shown later. */
    private val shownSet: MutableSet<CharacterMotion> = Collections.newSetFromMap(WeakHashMap())
    private val crewSet: MutableSet<SceneCrew> = Collections.newSetFromMap(WeakHashMap())

    /** This phone's own presses on cards, by card id; a card leaving within 15 s of one counts as the captain's. */
    private val pressedAt = HashMap<String, Double>()

    /** The last-card fidget's request time, while one waits for the next scene. */
    private var clearFidget: Double? = null

    private fun now() = System.currentTimeMillis() / 1000.0

    var greetingPending: Boolean
        get() = synchronized(lock) { greeting }
        set(value) { synchronized(lock) { greeting = value } }

    /** Takes the pending greeting for a character starting now, so exactly one character greets. */
    fun takeGreeting(): Boolean = synchronized(lock) { greeting.also { greeting = false } }

    fun greetOnNextSight() { greetingPending = true }

    /** The motions on screen now, for a scene to add itself as it shows and remove itself as it hides. */
    fun shown(motion: CharacterMotion, visible: Boolean) {
        synchronized(lock) { if (visible) shownSet += motion else shownSet -= motion }
    }

    fun isShown(motion: CharacterMotion): Boolean = synchronized(lock) { motion in shownSet }

    /** Registers a crew scene for the signals, held weakly as the shown characters are. */
    fun crew(scene: SceneCrew, visible: Boolean) {
        synchronized(lock) { if (visible) crewSet += scene else crewSet -= scene }
    }

    fun pressed(cardId: String, at: Double = now()) {
        synchronized(lock) {
            pressedAt.entries.removeAll { at - it.value > 15 }
            pressedAt[cardId] = at
        }
    }

    /** Whether every card that left a stage now empty was this phone's own press within 15 s. */
    fun clearedByPress(left: List<String>, at: Double = now()): Boolean = synchronized(lock) {
        left.isNotEmpty() && left.all { id -> pressedAt[id]?.let { at - it <= 15 } ?: false }
    }

    /**
     * The last-card fidget: the crew scene Home shows next plays one fidget, after any greeting. It waits a few seconds
     * at most, so a card coming up first leaves the next scene still.
     */
    fun fidgetOnNextSight(at: Double = now()) { synchronized(lock) { clearFidget = at } }

    fun takeClearFidget(at: Double = now()): Boolean = synchronized(lock) {
        val asked = clearFidget
        clearFidget = null
        asked != null && at - asked <= 3
    }

    /**
     * A character that leaves mid-greeting, such as the empty stage a join shows before its cards arrive, hands the
     * greeting on to the next one a person sees.
     */
    fun left(motion: CharacterMotion) {
        val greeted = motion.greeting
        synchronized(lock) {
            shownSet -= motion
            if (greeted) greeting = true
        }
    }

    /** The first mate's own usage flickers every shown character; every other signal goes to the crew scenes. */
    fun signal(signal: SceneSignal) {
        if (signal.kind == SceneSignal.Kind.USAGE && signal.taskId == CharacterCatalog.shared.firstmateID) {
            for (motion in synchronized(lock) { shownSet.toList() }) motion.flicker(signal.tokens)
        } else {
            for (scene in synchronized(lock) { crewSet.toList() }) scene.receive(signal)
        }
    }

    /** An emote the desktop played: every shown character plays it too, if it is one with a length. */
    fun reacted(emote: String) {
        val mode = CharacterMachine.Mode.of(emote) ?: return
        if (CharacterMachine.seconds(mode) == null) return
        for (motion in synchronized(lock) { shownSet.toList() }) motion.request(mode)
    }
}
