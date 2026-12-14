package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The kept computers' order, as docs/ios.md and docs/android.md, "Several computers", say it: a computer joined or
 * shown is the one shown, the computer shown before it is first among the others, a computer joined again replaces its
 * record, each pin is kept once, and forgetting the shown computer shows the one shown most recently.
 *
 * A bounded check: every sequence of up to five joins, shows and forgets over three computers runs on `PhoneKeptMacs`,
 * and each result is compared with a list ordered by when each computer last showed, worked out here step by step.
 */
class PhoneKeptMacsTest {
    private val pins = listOf("a", "b", "c").map { it.repeat(43) }

    private sealed interface Step {
        val pin: String
        data class Join(override val pin: String) : Step
        data class Show(override val pin: String) : Step
        data class Forget(override val pin: String) : Step
    }

    private fun mac(pin: String, at: Int) =
        JoinedMac(listOf("192.168.1.${20 + at}:47623"), pin, "phone-$at", "Computer ${pin.first()} joined at step $at")

    @Test fun everySequenceOfJoinsShowsAndForgetsKeepsTheMostRecentlyShownOrder() {
        val steps = pins.flatMap { listOf(Step.Join(it), Step.Show(it), Step.Forget(it)) }
        var sequences = listOf(emptyList<Step>())
        var checked = 0
        repeat(5) {
            sequences = sequences.flatMap { sequence -> steps.map { sequence + it } }
            for (sequence in sequences) {
                check(sequence)
                checked += 1
            }
        }
        // 9 + 81 + 729 + 6561 + 59049 sequences.
        assertEquals(66429, checked)
    }

    private fun check(sequence: List<Step>) {
        var kept = PhoneKeptMacs()
        // The expected list: the most recently shown computer first, each with the record of its last join.
        var recent = listOf<JoinedMac>()
        sequence.forEachIndexed { at, step ->
            when (step) {
                is Step.Join -> {
                    val joined = mac(step.pin, at)
                    kept = kept.joined(joined)
                    recent = listOf(joined) + recent.filter { it.pin != step.pin }
                }
                is Step.Show -> {
                    val held = recent.firstOrNull { it.pin == step.pin }
                    val shown = kept.show(step.pin)
                    if (held == null) {
                        assertNull("$sequence: showing a computer not kept", shown)
                    } else {
                        kept = shown!!
                        recent = listOf(held) + recent.filter { it.pin != step.pin }
                    }
                }
                is Step.Forget -> {
                    kept = kept.forget(step.pin)
                    recent = recent.filter { it.pin != step.pin }
                }
            }
            assertEquals("$sequence: shown", recent.firstOrNull(), kept.shown)
            assertEquals("$sequence: others", recent.drop(1), kept.others)
        }
    }

    @Test fun aListSavedHalfWayThroughASwitchKeepsTheShownComputerOnce() {
        val studio = mac(pins[0], 0)
        val laptop = mac(pins[1], 1)
        val tidy = PhoneKeptMacs(studio, listOf(laptop, studio.copy(name = "Studio before"))).tidy()
        assertEquals(PhoneKeptMacs(studio, listOf(laptop)), tidy)
    }
}
