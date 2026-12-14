package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.kit.bool
import com.getinfinitary.kit.get
import com.getinfinitary.kit.isNull
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Replay the desktop traces from generate-phone-scene.ts: the replies and the cinch the desktop's own replies.ts and
 * cinch.ts drew, read back on the phone's port with the iPhone's tolerances. The cinch is the captain's pick: it plays for
 * the whole shortening, as the Mac's does, with the Mac's numbers.
 */
class CharacterTracesTest {
    init { SceneFixtures.install() }

    private fun JsonElement?.n(key: String): Double = this[key].numeric!!

    @Test
    fun repliesMatchTheDesktopsChoreography() {
        val traces = SceneFixtures.readings("PhoneSceneTraces").list
        assertFalse(traces.isEmpty())
        for (trace in traces) {
            val emote = trace["emote"].text!!; val progress = trace.n("progress"); val label = "$emote at $progress"
            val frame = CharacterReply.frame(Mode.of(emote)!!, progress)
            val expected = trace["frame"]
            val pairs = listOf(
                "pitch" to frame.pitch, "spin" to frame.spin, "rot" to frame.rot, "tx" to frame.tx, "ty" to frame.ty,
                "sx" to frame.sx, "sy" to frame.sy, "lid" to frame.lid, "happy" to frame.happy, "glow" to frame.glow,
            )
            for ((key, mine) in pairs) assertEquals("$label: $key", expected.n(key), mine, 0.000000001)
            val gaze = expected["gaze"]
            assertEquals(label, if (gaze.isNull) 0.0 else gaze.n("x"), frame.gaze?.x ?: 0.0, 0.000000001)
            assertEquals(label, if (gaze.isNull) 0.0 else gaze.n("y"), frame.gaze?.y ?: 0.0, 0.000000001)
            assertEquals(label, expected["pointer"].bool, frame.pointer)
            assertEquals(label, expected["suppressBlink"].bool, frame.suppressBlink)
        }
    }

    @Test
    fun theCinchMatchesTheDesktopsReadings() {
        val readings = SceneFixtures.readings("PhoneCinchTraces").list
        assertFalse(readings.isEmpty())
        for (reading in readings) {
            val endedAt = reading["endedAt"].numeric
            val t = reading.n("t")
            val label = "ended ${endedAt ?: "never"} at $t"
            val frame = CharacterCinch.frame(t, endedAt)
            val expected = reading["frame"]
            if (expected.isNull) { assertNull(label, frame); continue }
            assertNotNull(label, frame)
            val native = frame!!
            assertEquals(label, expected["phase"].text, native.phase.name.lowercase())
            val pairs = listOf("k" to native.k, "vis" to native.vis, "lift" to native.lift, "holdS" to native.holdS, "u" to native.u)
            for ((key, mine) in pairs) assertEquals("$label: $key", expected.n(key), mine, 0.000001)
            val (motes, arrival) = CharacterCinch.motes(native)
            val desktop = reading["motes"].list
            assertEquals(label, desktop.map { it["slot"].whole }, motes.map { it.slot })
            for ((mine, theirs) in motes.zip(desktop)) assertEquals(label, theirs.n("u"), mine.u, 0.000001)
            assertEquals(label, reading.n("arrival"), arrival, 0.000001)
        }
    }
}
