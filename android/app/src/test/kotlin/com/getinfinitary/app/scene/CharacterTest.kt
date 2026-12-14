package com.getinfinitary.app.scene

import com.getinfinitary.app.PhonePalette
import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * The phone's character greets when the app opens or joins and nods when a reply is sent, with the desktop character's
 * own rules (src/renderer/src/character/machine.ts), as the iPhone's PhoneCharacterTests check them. Inputs replay what
 * the phone hears in a real turn: firstmate_state busy, the first mate's firstmate_emote nod during the turn, then busy
 * ending.
 */
class CharacterTest {
    init { SceneFixtures.install() }

    @Test
    fun greetsOnceOnFirstSightAndAgainAfterAJoin() {
        CharacterReactions.greetingPending = true
        val opened = CharacterMotion()
        assertEquals("The first character seen after opening greets", Mode.GREET, opened.advance(100.0, CharacterState.IDLE).mode)
        assertEquals(Mode.GREET, opened.advance(101.0, CharacterState.IDLE).mode)
        assertEquals("The greeting lasts the desktop's 2.1 seconds", Mode.IDLE, opened.advance(102.2, CharacterState.IDLE).mode)
        assertEquals("Another screen's character does not greet again", Mode.IDLE, CharacterMotion().advance(103.0, CharacterState.IDLE).mode)
        CharacterReactions.greetOnNextSight()
        assertEquals("Joining a computer greets once more", Mode.GREET, CharacterMotion().advance(104.0, CharacterState.IDLE).mode)
    }

    @Test
    fun aCharacterLeavingMidGreetingHandsTheGreetingOn() {
        CharacterReactions.greetOnNextSight()
        val flashed = CharacterMotion()
        CharacterReactions.shown(flashed, true)
        assertEquals(Mode.GREET, flashed.advance(0.0, CharacterState.IDLE).mode)
        CharacterReactions.left(flashed)
        assertEquals(
            "The empty stage a join flashes before its cards arrive does not use up the greeting",
            Mode.GREET, CharacterMotion().advance(0.5, CharacterState.IDLE).mode,
        )
        CharacterReactions.greetOnNextSight()
        val greeted = CharacterMotion()
        assertEquals(Mode.GREET, greeted.advance(1.0, CharacterState.IDLE).mode)
        assertEquals(Mode.IDLE, greeted.advance(3.2, CharacterState.IDLE).mode)
        CharacterReactions.left(greeted)
        assertFalse("A finished greeting is not played again", CharacterReactions.greetingPending)
    }

    @Test
    fun replyNodWaitsForTheTurnToEnd() {
        val machine = CharacterMachine(0.0)
        machine.setInputs(listening = false, busy = true, now = 1.0)
        assertEquals(Mode.WORKING, machine.update(1.0).first)
        assertTrue(machine.request(Mode.NOD, 2.0))
        assertEquals("A nod during the turn is held, not played over the work", Mode.WORKING, machine.update(2.0).first)
        machine.setInputs(listening = false, busy = false, now = 5.0)
        assertEquals("The held nod plays as the turn ends", Mode.NOD, machine.update(5.0).first)
        assertEquals("The nod lasts the desktop's 1.4 seconds, then rests", Mode.IDLE, machine.update(6.5).first)
        machine.setInputs(listening = false, busy = true, now = 7.0)
        machine.setInputs(listening = false, busy = false, now = 8.0)
        assertEquals("A turn with no reply ends without a nod", Mode.IDLE, machine.update(8.0).first)
    }

    /** A starting turn keeps the emote playing and the ember shows the turn, as on the desktop. */
    @Test
    fun aTurnHeatsAnEmoteAndListeningInterruptsIt() {
        val machine = CharacterMachine(0.0)
        machine.request(Mode.GREET, 0.0)
        machine.setInputs(listening = false, busy = true, now = 0.5)
        assertEquals("A starting turn lets the greeting play on", Mode.GREET, machine.update(0.5).first)
        assertEquals("The greeting ends into work", Mode.WORKING, machine.update(2.2).first)
        machine.setInputs(listening = false, busy = false, now = 3.0)
        machine.request(Mode.NOD, 3.0)
        machine.setInputs(listening = true, busy = false, now = 3.2)
        assertEquals("Attention interrupts the nod", Mode.LISTENING, machine.update(3.2).first)
        assertFalse("No emote plays over listening", machine.request(Mode.NOD, 3.3))
    }

    /** The captain's ask: closing the last card plays a random fidget, on the phone as on the desktop (machine.ts stageCleared). */
    @Test
    fun stageClearedFidgetsNowOrRightAfterAnEmoteAndAttentionWins() {
        val machine = CharacterMachine(0.0) { 0.5 }
        assertTrue(machine.stageCleared(1.0))
        assertEquals("An idle first mate fidgets at once", Mode.FIDGET, machine.update(1.0).first)
        assertNotNull(machine.variant)

        val greeting = CharacterMachine(0.0)
        greeting.request(Mode.GREET, 0.0)
        greeting.stageCleared(0.5)
        assertEquals("The greeting is not cut", Mode.GREET, greeting.update(0.5).first)
        assertEquals("The fidget follows the greeting", Mode.FIDGET, greeting.update(2.1).first)

        val typing = CharacterMachine(0.0)
        typing.setInputs(listening = true, busy = false, now = 0.0)
        assertFalse("Nothing plays while the captain types", typing.stageCleared(0.1))
        typing.setInputs(listening = false, busy = false, now = 0.2)
        typing.request(Mode.GREET, 0.2)
        typing.stageCleared(0.3)
        typing.setInputs(listening = true, busy = false, now = 0.4)
        typing.setInputs(listening = false, busy = false, now = 0.5)
        typing.request(Mode.PONDER, 0.5)
        assertEquals("Attention dropped the waiting fidget", Mode.IDLE, typing.update(3.31).first)
    }

    @Test
    fun thisPhonesPressOnTheLastCardFidgetsTheNextSceneAfterAnyGreeting() {
        val now = System.currentTimeMillis() / 1000.0
        CharacterReactions.pressed("last", now)
        assertTrue("A card leaving within 15 s is the captain's", CharacterReactions.clearedByPress(listOf("last"), now + 15))
        assertFalse(CharacterReactions.clearedByPress(listOf("last"), now + 15.1))
        assertFalse("A card withdrawn or closed elsewhere stays still", CharacterReactions.clearedByPress(listOf("withdrawn"), now))
        assertFalse("A stage that held no card stays still", CharacterReactions.clearedByPress(emptyList(), now))

        CharacterReactions.greetingPending = false
        CharacterReactions.fidgetOnNextSight()
        assertEquals("The scene shown next fidgets", Mode.FIDGET, CharacterMotion().advance(0.0, CharacterState.IDLE).mode)
        assertEquals("Only once", Mode.IDLE, CharacterMotion().advance(0.0, CharacterState.IDLE).mode)

        CharacterReactions.greetingPending = true
        CharacterReactions.fidgetOnNextSight()
        val greeted = CharacterMotion()
        assertEquals(Mode.GREET, greeted.advance(0.0, CharacterState.IDLE).mode)
        assertEquals("The greeting first, then the fidget", Mode.FIDGET, greeted.advance(2.15, CharacterState.IDLE).mode)

        CharacterReactions.fidgetOnNextSight(System.currentTimeMillis() / 1000.0 - 3.1)
        assertEquals("A scene shown long after, past a card, stays still", Mode.IDLE, CharacterMotion().advance(0.0, CharacterState.IDLE).mode)
    }

    @Test
    fun everyApprovedEmoteReachesOnlyCharactersOnScreen() {
        CharacterReactions.greetingPending = false
        for (emote in Mode.entries) {
            if (CharacterMachine.seconds(emote) == null) continue
            val shown = CharacterMotion(); val hidden = CharacterMotion()
            shown.advance(0.0, CharacterState.IDLE); hidden.advance(0.0, CharacterState.IDLE)
            CharacterReactions.shown(shown, true)
            CharacterReactions.reacted(emote.raw)
            assertEquals(emote, shown.advance(0.1, CharacterState.IDLE).mode)
            assertEquals("Off-screen characters save no reactions", Mode.IDLE, hidden.advance(0.1, CharacterState.IDLE).mode)
            CharacterReactions.shown(shown, false)
        }
    }

    @Test
    fun everyReplyWaitsForTheTurnAndFirstReplyWins() {
        for (emote in Mode.entries) {
            if (!emote.reply) continue
            val machine = CharacterMachine(0.0)
            machine.setInputs(listening = false, busy = true, now = 0.0)
            assertTrue(machine.request(emote, 0.1))
            assertFalse(machine.request(if (emote == Mode.NOD) Mode.TICK else Mode.NOD, 0.2))
            assertEquals(Mode.WORKING, machine.update(0.3).first)
            machine.setInputs(listening = false, busy = false, now = 1.0)
            assertEquals(emote, machine.update(1.0).first)
            assertEquals(Mode.IDLE, machine.update(1 + CharacterMachine.seconds(emote)!! + 0.01).first)
        }
    }

    /** The cinch the captain picked plays for the whole shortening over working, as the desktop's does. */
    @Test
    fun shorteningDrawsTheWorkingBodyTightWithoutChangingItsState() {
        CharacterReactions.greetingPending = false
        val motion = CharacterMotion()
        var fold = CharacterFold()
        var time = 0.0
        fun run(end: Double, state: CharacterState): CharacterPose {
            var pose = motion.advance(time, state, fold)
            while (time < end) { time += 1.0 / 60; pose = motion.advance(time, state, fold) }
            return pose
        }
        assertNull("A turn with no shortening plays no cinch", run(1.0, CharacterState.WORKING).cinch)
        fold = CharacterFold(folding = true, starts = 1)
        val tight = run(3.0, CharacterState.WORKING)
        assertEquals("The cinch is a look over working, never a state", Mode.WORKING, tight.mode)
        assertEquals(CharacterCinch.Frame.Phase.HOLD, tight.cinch?.phase)
        assertTrue("Drawn tight while the shortening runs", tight.cinchK > 0.85)
        fold = fold.copy(folding = false)
        assertEquals("The ring loosens once the shortening ends", CharacterCinch.Frame.Phase.OUT, run(3.3, CharacterState.WORKING).cinch?.phase)
        assertNull("Then the body is back at rest", run(4.5, CharacterState.WORKING).cinch)
        // One heard starting and ending at once still plays: the start, then the end.
        fold = CharacterFold(folding = false, starts = 2)
        assertEquals(CharacterCinch.Frame.Phase.IN, run(4.8, CharacterState.WORKING).cinch?.phase)
        assertEquals(CharacterCinch.Frame.Phase.OUT, run(5.7, CharacterState.WORKING).cinch?.phase)
        assertNull(run(6.7, CharacterState.WORKING).cinch)
    }

    @Test
    fun reducedMotionHoldsTheTightPoseWhileTheShorteningRuns() {
        val still = CharacterPose.still(CharacterState.WORKING, folding = true, time = 0.0)
        assertEquals(1.0, still.cinchK, 0.0)
        assertEquals(CharacterCatalog.shared.cinch["tightness"]!!, CharacterCinch.body(still.cinchK).scale, 0.000001)
        assertNull(CharacterPose.still(CharacterState.WORKING, time = 0.0).cinch)
    }

    @Test
    fun fidgetsUseDesktopDurationsAndDoNotRepeatTheLastPick() {
        for (variant in Fidget.entries) {
            val machine = CharacterMachine(0.0) { 0.0 }
            assertTrue(machine.request(Mode.FIDGET, 0.0, variant))
            assertEquals(variant, machine.variant)
            val duration = CharacterCatalog.shared.fidgets[variant.raw]!! / 1000
            assertEquals(0.5, machine.update(duration / 2).second, 0.000001)
            assertEquals(Mode.IDLE, machine.update(duration).first)
            machine.update(duration + 9)
            assertEquals(Mode.FIDGET, machine.mode)
            assertNotEquals(variant, machine.variant)
        }
    }

    /**
     * People feel unwell watching the first mate spin while it listens, and the captain asked for the spin to become the
     * calm slow breath. The rings hold the app icon's pose, so the drawing four seconds in and nine seconds in differ only
     * by the slow breath's light. The iPhone compares pixels; this compares what the pen records for the graphics chip,
     * which is every shape, place and colour the frame draws.
     */
    @Test
    fun theFirstMateListensInTheIconsPose() {
        CharacterReactions.greetingPending = false
        val motion = CharacterMotion()
        var early: CharacterPose? = null
        var late = CharacterPose()
        for (frame in 0..540) {
            val pose = motion.advance(frame / 60.0, CharacterState.LISTENING)
            if (frame == 240) early = pose
            late = pose
        }
        val breathing = early!!
        // The breath's light differs between the two, so the comparison sees a change.
        assertTrue(differing(recorded(breathing), recorded(late)) > 100)
        // Hold everything but the rings' place equal: the breath's light, the eyes and the clock.
        val first = breathing.copy(calm = breathing.calm?.copy(ring = 0.0), eyeX = 0.0, eyeY = 0.0, lid = 0.0, milliseconds = late.milliseconds)
        val last = late.copy(calm = late.calm?.copy(ring = 0.0), eyeX = 0.0, eyeY = 0.0, lid = 0.0)
        val held = recorded(first)
        assertTrue(held.isNotEmpty())
        assertEquals("The rings stand where they stood", 0, differing(held, recorded(last)))
    }

    /** Every float the pen records for one 280-point frame on the dark theme: each target's instances, then the polygon points. */
    private fun recorded(pose: CharacterPose): FloatArray {
        val batch = PenBatch()
        batch.reset(280, 280, 1.0)
        CharacterPainter.draw(pose, ScenePen(batch), PenSize(280.0, 280.0), CharacterPainter.Cache(), CharacterPainter.Palette.of(PhonePalette.Dark, dark = true), "test")
        val out = ArrayList<Float>()
        for (index in 0 until batch.targetCount) {
            val target = batch.target(index)
            out += target.count.toFloat()
            for (i in 0 until target.count * PenBatch.FLOATS) out += target.data[i]
        }
        for (i in 0 until batch.pointCount * 2) out += batch.points[i]
        return out.toFloatArray()
    }

    /** Recorded floats that differ by more than a thousandth: a shape added or gone counts as every float after it. */
    private fun differing(a: FloatArray, b: FloatArray): Int {
        if (a.size != b.size) return maxOf(a.size, b.size)
        return a.indices.count { abs(a[it] - b[it]) > 0.001f }
    }
}
