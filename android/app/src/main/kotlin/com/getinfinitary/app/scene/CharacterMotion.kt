package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** The first mate's three real states, which its conversation supplies. */
enum class CharacterState { IDLE, LISTENING, WORKING }

/** The desktop's per-state targets (FM_STATES), which the drawing eases toward. */
data class CharacterTargets(
    val sa: Double, val sb: Double, val pulse: Double, val glow: Double, val shimmer: Double, val breath: Double,
    val flat: Double, val scale: Double, val lidBase: Double, val eyeScale: Double, val jitter: Double,
) {
    fun eased(toward: CharacterTargets, k: Double): CharacterTargets {
        fun ease(from: Double, to: Double) = from + (to - from) * k
        return CharacterTargets(
            ease(sa, toward.sa), ease(sb, toward.sb), ease(pulse, toward.pulse), ease(glow, toward.glow),
            ease(shimmer, toward.shimmer), ease(breath, toward.breath), ease(flat, toward.flat), ease(scale, toward.scale),
            ease(lidBase, toward.lidBase), ease(eyeScale, toward.eyeScale), ease(jitter, toward.jitter),
        )
    }

    companion object {
        fun of(mode: Mode): CharacterTargets = CharacterCatalog.shared.targets[mode.raw]!!
    }
}

/** Everything one frame draws from, independent of the drawing's size. */
data class CharacterPose(
    var mode: Mode = Mode.IDLE,
    var progress: Double = 0.0,
    var variant: Fidget? = null,
    var flicker: Double = 0.0,
    var cur: CharacterTargets = CharacterTargets.of(Mode.IDLE),
    var heat: Double = 0.0,
    var a: Double = 0.4, var b: Double = 0.9,
    var milliseconds: Double = 0.0,
    var eyeX: Double = 0.0, var eyeY: Double = 0.0,
    var lid: Double = 0.0, var wink: Double = 0.0, var happy: Double = 0.0,
    /** The cinch's frame while one plays, and how far the working state lets it show (attention and emotes ease it out). */
    var cinch: CharacterCinch.Frame? = null,
    var cinchGate: Double = 0.0,
    var still: Boolean = false,
    /** The rings' slow breath while listening in a moving frame; null in reduced motion's still (CharacterCalm). */
    var calm: CharacterCalm? = null,
) {
    /** The cinch's tightness as drawn. */
    val cinchK: Double get() = (cinch?.k ?: 0.0) * cinchGate

    /** A copy that shares nothing mutable with this pose, so a render thread may hold it while the motion moves on. */
    fun snapshot(): CharacterPose = copy(calm = calm?.copy())

    companion object {
        /**
         * Reduced motion's still: the state's targets settled, eyes open and on the state's own look. A shortening shows
         * its tight pose, with no ring throw, glint or motes.
         */
        fun still(state: CharacterState, folding: Boolean = false, time: Double): CharacterPose {
            val mode = when (state) {
                CharacterState.LISTENING -> Mode.LISTENING
                CharacterState.WORKING -> Mode.WORKING
                CharacterState.IDLE -> Mode.IDLE
            }
            val pose = CharacterPose(mode = mode, cur = CharacterTargets.of(mode), heat = if (state == CharacterState.WORKING) 1.0 else 0.0, milliseconds = time * 1000)
            pose.still = true
            pose.cinch = CharacterCinch.still(folding)
            pose.cinchGate = if (mode == Mode.WORKING) 1.0 else 0.0
            val body = CharacterCinch.body(pose.cinchK)
            pose.a += pose.cur.sa * body.spin * time
            pose.b += pose.cur.sb * body.spin * time
            if (mode == Mode.WORKING) { pose.eyeX = body.look.first; pose.eyeY = body.look.second }
            pose.lid = max(pose.cur.lidBase, body.lid)
            return pose
        }
    }
}

/** The desktop's Spring (face.ts): a damped spring stepped in pieces short enough to stay stable. */
private class Spring {
    var x = 0.0
    var v = 0.0
    private val freq = 2.2
    private val zeta = 0.9

    fun step(target: Double, dt: Double) {
        val w = 2 * PI * freq; val n = max(1, ceil(dt * w / 0.5).toInt()); val h = dt / n
        repeat(n) {
            v += (-2 * zeta * w * v - w * w * (x - target)) * h
            x += v * h
        }
    }
}

/** The desktop's Blinker (face.ts): blinks every few seconds, now and then twice. */
private class Blinker(private val random: () -> Double) {
    private var next = 1.5 + random() * 3
    private var t = -1.0
    private var again = false

    fun update(dt: Double, suppressed: Boolean): Double {
        if (t < 0) {
            if (!suppressed) {
                next -= dt
                if (next <= 0) { t = 0.0; again = random() < 0.22 }
            }
            return 0.0
        }
        t += dt
        val length = 0.16
        if (t >= length) {
            if (again) { again = false; t = 0.0; return 0.0 }
            t = -1.0; next = 2.4 + random() * 4.2
            return 0.0
        }
        return sin(t / length * PI)
    }
}

/** The desktop's Gaze (face.ts): a wandering look at rest, or a held one. */
private class Gaze(private val random: () -> Double) {
    private val sx = Spring()
    private val sy = Spring()
    private var tx = 0.0
    private var ty = 0.0
    private var next = 1 + random() * 2

    /** A held look, or null to wander. */
    fun update(dt: Double, look: Pair<Double, Double>?): Pair<Double, Double> {
        val target: Pair<Double, Double>
        if (look != null) {
            target = look
        } else {
            next -= dt
            if (next <= 0) {
                next = 1.2 + random() * 2.6
                val angle = random() * 2 * PI; val radius = random() * 0.7
                if (random() < 0.3) { tx = 0.0; ty = 0.0 } else { tx = cos(angle) * radius; ty = sin(angle) * radius * 0.6 }
            }
            target = tx to ty
        }
        sx.step(target.first, dt); sy.step(target.second, dt)
        return sx.x to sy.x
    }
}

/**
 * One character's running motion: the machine, the eased targets, the ember, the turning and the face. The scene
 * advances it on its render thread while reactions arrive on the main thread, so every entry takes its lock.
 */
class CharacterMotion(private val random: () -> Double = { Math.random() }) {
    private val lock = Any()
    private var machine: CharacterMachine? = null
    private var last: Double? = null
    private val pose = CharacterPose()
    private val blinker = Blinker(random)
    private val gaze = Gaze(random)
    private var cinch: CharacterCinch.Clock? = null

    /** The fireball's turn of the frame last frame, so the turn is added as it changes (CharacterMeteors). */
    private var meteorFollow = 0.0
    private val requests = ArrayList<Pair<Mode, Fidget?>>()
    private var flickerAt = Double.NEGATIVE_INFINITY
    private var flickerBoost = 0.0

    fun request(emote: Mode, variant: Fidget? = null) { synchronized(lock) { requests += emote to variant } }

    fun flicker(tokens: Double) {
        synchronized(lock) {
            val last = last ?: return
            flickerBoost = max(CharacterFlicker.intensity(tokens), flickerBoost * CharacterFlicker.envelope(last - flickerAt))
            flickerAt = last
        }
    }

    fun discardReactions() { synchronized(lock) { requests.clear(); flickerBoost = 0.0 } }

    val greeting: Boolean get() = synchronized(lock) { machine?.mode == Mode.GREET }

    /**
     * The pose at `time` seconds on the scene's clock. `stormHome` is where the drawing last put the storm's points
     * (CharacterPainter.Cache), which the eyes follow home.
     */
    fun advance(time: Double, state: CharacterState, fold: CharacterFold = CharacterFold(), stormHome: List<Double> = emptyList()): CharacterPose =
        synchronized(lock) { advanceLocked(time, state, fold, stormHome).snapshot() }

    private fun advanceLocked(time: Double, state: CharacterState, fold: CharacterFold, stormHome: List<Double>): CharacterPose {
        if (machine == null) {
            val fresh = CharacterMachine(time, random)
            if (CharacterReactions.takeGreeting()) fresh.request(Mode.GREET, time)
            if (CharacterReactions.takeClearFidget()) fresh.stageCleared(time)
            machine = fresh
        }
        // The cinch keeps its own clock beside the machine, which never hears it: a starting count from before the
        // character was drawn plays nothing.
        val clock = cinch ?: CharacterCinch.Clock(fold.starts).also { cinch = it }
        clock.update(time, fold)
        val machine = machine!!
        // Inputs first, then the request: a nod asked for as a turn starts is held for that turn's end.
        machine.setInputs(state == CharacterState.LISTENING, state == CharacterState.WORKING, time)
        for ((emote, variant) in requests) machine.request(emote, time, variant)
        requests.clear()
        val (mode, et) = machine.update(time)
        val dt = min(max(0.0, time - (last ?: time)), 0.05)
        last = time
        pose.mode = mode
        pose.progress = et
        pose.variant = machine.variant
        pose.flicker = flickerBoost * CharacterFlicker.envelope(time - flickerAt)
        pose.cur = pose.cur.eased(CharacterTargets.of(mode), min(dt * 4, 1.0))
        pose.heat += ((if (state == CharacterState.WORKING) 1.0 else 0.0) - pose.heat) * min(dt * 3, 1.0)
        pose.still = false
        pose.cinch = clock.frame(time)
        pose.cinchGate += ((if (mode == Mode.WORKING) 1.0 else 0.0) - pose.cinchGate) * min(dt * 3, 1.0)
        val body = CharacterCinch.body(pose.cinchK)
        val warp = CharacterWarp.pose(pose)
        val supernova = if (machine.variant == Fidget.SUPERNOVA && mode == Mode.FIDGET) CharacterSupernova.eyes(et) else null
        // A meteor fidget (CharacterMeteors): the hush slows the turn, the fireball turns the frame to follow it.
        val meteor = CharacterMeteors.body(pose)
        val meteorEyes = CharacterMeteors.eyes(pose, if (stormHome.size == 32) stormHome else List(32) { 0.0 })
        val meteorSpin = meteor?.spin ?: 1.0
        pose.a += (pose.cur.sa * body.spin * meteorSpin + (warp?.sa ?: 0.0) + (CharacterSupernova.body(pose)?.spin ?: 0.0)) * dt
        pose.b += (pose.cur.sb * body.spin * meteorSpin + (warp?.sb ?: 0.0)) * dt
        val follow = if (pose.variant == Fidget.FIREBALL) meteor?.follow ?: 0.0 else 0.0
        if (meteor != null && pose.variant == Fidget.FIREBALL) pose.a += (follow - meteorFollow) * 0.55
        meteorFollow = follow
        pose.milliseconds += dt * 1000
        val calm = pose.calm ?: CharacterCalm()
        calm.step(mode == Mode.LISTENING, dt, time)
        pose.calm = calm
        val reply = CharacterReply.frame(mode, et)
        var look: Pair<Double, Double>? = reply.gaze?.let { it.x to it.y }
        when (mode) {
            Mode.LISTENING -> look = 0.0 to 0.0
            Mode.WORKING -> look = body.look
            Mode.PONDER -> look = -0.8 to -0.9
            Mode.CONFUSED -> look = CharacterSky.twinkle(pose.milliseconds / 1000 * 6) * 0.8 to CharacterSky.twinkle(pose.milliseconds / 1000 * 5 + 9) * 0.5
            Mode.FIDGET -> {
                look = when {
                    machine.variant == Fidget.ORBIT -> {
                        val angle = -PI / 2 + easeInOut(clamp01((et - 0.1) / 0.75)) * 2 * PI
                        cos(angle) * 0.9 to sin(angle) * 0.7
                    }
                    machine.variant == Fidget.YAWN -> 0.0 to -0.35 * pulse(et, 0.12, 0.62)
                    machine.variant == Fidget.BLACKHOLE -> 0.0 to 0.12
                    machine.variant == Fidget.SATURN -> 0.0 to 0.1
                    warp != null -> warp.look
                    supernova != null -> supernova.look
                    meteorEyes != null -> meteorEyes.look
                    else -> 0.0 to 0.0
                }
                CharacterCatalog.shared.constellations[machine.variant?.raw ?: ""]?.let { look = it.gaze[0] to it.gaze[1] }
            }
            else -> {}
        }
        val eyes = gaze.update(dt, look)
        pose.eyeX = eyes.first; pose.eyeY = eyes.second
        pose.lid = max(
            pose.cur.lidBase,
            max(reply.lid, blinker.update(dt, mode == Mode.LISTENING || mode == Mode.CELEBRATE || reply.suppressBlink)),
        )
        // The cinch narrows the eyes, and its end gives one slow blink.
        pose.lid = max(pose.lid, body.lid)
        pose.cinch?.let { if (it.phase == CharacterCinch.Frame.Phase.OUT) pose.lid = max(pose.lid, pulse(it.u, 0.1, 0.65) * pose.cinchGate) }
        if (machine.variant == Fidget.ROLL) pose.lid = max(pose.lid, band(et, 0.3, 0.15, 0.6, 0.22))
        if (machine.variant == Fidget.YAWN) pose.lid = max(pose.lid, pulse(et, 0.12, 0.62) * 0.95)
        if (machine.variant == Fidget.BLACKHOLE) pose.lid = max(pose.lid, CharacterSky.envelope(pose) * 0.3)
        if (warp != null) pose.lid = max(pose.lid, warp.lid)
        if (supernova != null) pose.lid = max(pose.lid, supernova.lid)
        if (meteorEyes != null) pose.lid = max(pose.lid, meteorEyes.lid)
        if (machine.variant == Fidget.GALAXY) pose.lid = max(pose.lid, CharacterSky.envelope(pose) * CharacterCatalog.shared.galaxy["lid"]!!)
        pose.wink = if (mode == Mode.GREET) band(et, 0.42, 0.1, 0.68, 0.12) else 0.0
        pose.happy = when (mode) {
            Mode.GREET -> band(et, 0.12, 0.18, 0.82, 0.18)
            Mode.CELEBRATE -> band(et, 0.08, 0.15, 0.85, 0.15)
            else -> max(reply.happy, meteorEyes?.happy ?: 0.0)
        }
        return pose
    }
}
