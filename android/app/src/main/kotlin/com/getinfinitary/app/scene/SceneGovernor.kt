package com.getinfinitary.app.scene

/**
 * How finely the scene draws, from finest to plainest. A level changes only softness and smoothness - the frame rate
 * it asks for and how its glow is blurred - never where the crew sits, the paths they take or their state colours.
 */
enum class SceneLevel(val wire: String, val glow: GlowQuality) {
    /** Up to the display's top rate, at most 120 Hz, with the glow blurred at full size. */
    FULL("full", GlowQuality.FULL),
    /** 60 Hz, the glow blurred at half size. */
    LIGHT("light", GlowQuality.LIGHT),
    /** 30 Hz, the glow drawn from its pre-drawn profile with no blur passes. */
    LEAN("lean", GlowQuality.LEAN),
    /** One settled frame and no clock. */
    STILL("still", GlowQuality.LEAN);

    /** Whether floating surfaces are frosted at this level; Lean draws the solid panel (the captain's glass answer). */
    val frosts: Boolean get() = this == FULL || this == LIGHT

    /** The frame rate this level asks the display for, given the display's top rate; 0 asks for none. */
    fun rate(top: Float): Float = when (this) {
        FULL -> minOf(top, MAX_RATE)
        LIGHT -> minOf(top, 60f)
        LEAN -> minOf(top, 30f)
        STILL -> 0f
    }

    companion object {
        const val MAX_RATE = 120f
        fun steady(wire: String?): SceneLevel? = entries.firstOrNull { it.wire == wire && it != STILL }
    }
}

/**
 * Chooses the scene's level from what the phone reports: late frames, thermal headroom, Battery Saver, whether animations
 * are on and whether the scene is on screen. Times are seconds on one monotonic clock.
 *
 * The steady level moves among Full, Light and Lean one step at a time: down on the third late frame within two seconds
 * or on headroom past 0.75, up after twenty seconds with no late frame and no change while headroom is under 0.5.
 * Battery Saver caps what is drawn at Lean and Still overrides everything, but neither moves the steady level, so the
 * scene comes back where it was. Pure, with no Android types, so every order of events can be run on it.
 */
class SceneGovernor(start: SceneLevel = SceneLevel.FULL, now: Double = 0.0) {
    /** The level the phone has kept up with, which a relaunch starts at. */
    var steady: SceneLevel = if (start == SceneLevel.STILL) SceneLevel.FULL else start
        private set

    var batterySaver = false
    var animatorsOn = true
    var visible = true

    /** The level to draw at now. */
    val level: SceneLevel
        get() = if (!animatorsOn || !visible) SceneLevel.STILL else kept

    /** The level the scene keeps while it moves: the steady one, capped by Battery Saver. Home's frost follows it. */
    val kept: SceneLevel
        get() = if (batterySaver && steady < SceneLevel.LEAN) SceneLevel.LEAN else steady

    /** The last thermal headroom read; null until one is, which counts as cool. */
    var headroom: Double? = null
        private set

    private val late = DoubleArray(LATE_FRAMES)
    private var lateCount = 0
    private var lastLate = Double.NEGATIVE_INFINITY
    private var lastChange = now

    /**
     * The last steady level that held for [CALM_SECONDS], which a relaunch starts at and diagnostics hear; null until one
     * has. It is noted before anything at the same moment can move the level: the step-up probe fires at the same twenty
     * seconds, so a phone that cannot hold the level above still settles at its own.
     */
    var settled: SceneLevel? = null
        private set

    private fun noteHeld(now: Double) {
        if (now - lastChange >= CALM_SECONDS) settled = steady
    }

    /** A frame drawn at `now`, late when it missed its slot at the current level's rate. */
    fun frame(now: Double, late: Boolean) {
        noteHeld(now)
        if (level == SceneLevel.STILL) return
        if (late) {
            lastLate = now
            if (lateCount == LATE_FRAMES) {
                System.arraycopy(this.late, 1, this.late, 0, LATE_FRAMES - 1)
                lateCount--
            }
            this.late[lateCount++] = now
            if (lateCount == LATE_FRAMES && now - this.late[0] <= LATE_WINDOW) stepDown(now)
        } else {
            maybeStepUp(now)
        }
    }

    /** A thermal headroom reading: 0 is cool, 1 is where the phone starts to throttle. */
    fun headroom(now: Double, value: Double) {
        noteHeld(now)
        headroom = value
        if (value > HOT) stepDown(now) else maybeStepUp(now)
    }

    /** Time passing with no frame, such as a calm moment between readings. */
    fun tick(now: Double) {
        noteHeld(now)
        maybeStepUp(now)
    }

    private fun stepDown(now: Double) {
        if (steady < SceneLevel.LEAN) {
            steady = SceneLevel.entries[steady.ordinal + 1]
            lastChange = now
        }
        lateCount = 0
    }

    private fun maybeStepUp(now: Double) {
        if (steady == SceneLevel.FULL || level == SceneLevel.STILL) return
        if ((headroom ?: 0.0) >= COOL) return
        if (now - lastLate < CALM_SECONDS || now - lastChange < CALM_SECONDS) return
        steady = SceneLevel.entries[steady.ordinal - 1]
        lastChange = now
        lateCount = 0
    }

    companion object {
        const val LATE_FRAMES = 3
        const val LATE_WINDOW = 2.0
        const val CALM_SECONDS = 20.0
        const val HOT = 0.75
        const val COOL = 0.5

        /**
         * Android 10, and a phone whose thermal service gives no forecast, has only a thermal status; each status stands
         * for the headroom it is reached at, so the same thresholds apply: none is cool, light is warm but under the
         * step-down, moderate and above step down.
         */
        fun headroomOfStatus(status: Int): Double = when {
            status <= 0 -> 0.0
            status == 1 -> 0.6
            status == 2 -> 0.85
            else -> 1.0
        }
    }
}

/** When a drawn frame counts as late, in nanoseconds. Pure, so a display held below the level's rate can be tested. */
object FrameSlot {
    /**
     * A frame's slot is the level's interval or the display's own, whichever is longer: a display the person or the
     * system holds below the level's rate delivers its own pace, and frames at that pace are not late. `delivered` is 0
     * while the display's pace is unknown.
     */
    fun of(interval: Long, delivered: Long): Long = maxOf(interval, delivered)

    /** Late: the frame's own work overran its slot, or it reached the screen a slot and a half after the last. */
    fun late(work: Long, gap: Long, interval: Long, delivered: Long): Boolean {
        val slot = of(interval, delivered)
        return work > slot || (gap > 0 && gap > slot * 3 / 2)
    }
}
