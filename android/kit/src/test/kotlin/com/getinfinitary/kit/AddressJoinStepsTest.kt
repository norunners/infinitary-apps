package com.getinfinitary.kit

import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.withContext
import org.apache.sshd.common.config.keys.PublicKeyEntry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The join by address's two rules, from the approved plan's "host keys are trusted on first use and kept per computer",
 * checked on every sequence of the person's taps and the sign-ins' answers up to [LENGTH] events, at two addresses with
 * two server keys:
 *
 * 1. A computer's key is kept for an address only when the person said yes to that key while that address's own
 *    sign-in showed it, and a kept key is never replaced.
 * 2. Only the attempt on the sheet acts on its sign-in's answer: a cancelled or replaced attempt's answer changes nothing.
 *
 * The sign-ins here answer whatever the sequence says, a key at any address included, and keep answering after their
 * attempt was cancelled, so the steps' own attempt check is what each rule rests on.
 */
class AddressJoinStepsTest {
    private val keys = List(2) {
        SshHostKey(PublicKeyEntry.toString(KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair().public))
    }
    private val addresses = listOf("kun@studio", "kun@attic")
    private val link = JoinLink.parse("infinitary://join?as=mac&at=studio.local:47623&key=" + "k".repeat(43) + "&code=" + "c".repeat(43))

    private sealed interface Answer {
        data class Unknown(val key: Int) : Answer
        data class Refused(val password: Boolean) : Answer
        data object Done : Answer
        data object Fails : Answer
    }

    private sealed interface Event {
        data class Start(val address: Int) : Event
        data object Trust : Event
        data object Password : Event
        data object Again : Event
        data object Cancel : Event
        /** Answers the oldest or the newest sign-in still waiting. */
        data class Answers(val newest: Boolean, val answer: Answer) : Event
    }

    private val events: List<Event> = listOf(Event.Start(0), Event.Start(1), Event.Trust, Event.Password, Event.Again, Event.Cancel) +
        listOf(false, true).flatMap { newest ->
            listOf(Answer.Unknown(0), Answer.Unknown(1), Answer.Refused(true), Answer.Refused(false), Answer.Done, Answer.Fails)
                .map { Event.Answers(newest, it) }
        }

    private class Call(val placing: Boolean, val address: SshAddress, val answer: CompletableDeferred<Answer>, var stale: Boolean = false)

    /** One run of a sequence against the real steps, with what the person saw and what each sign-in was. */
    private inner class Run {
        val scope = TestScope(StandardTestDispatcher())
        val calls = mutableListOf<Call>()
        var kept = TrustedHomes()
        val joins = mutableListOf<JoinLink>()
        /** Every (address, key) the screen showed for a yes when the person said it. */
        val saidYes = mutableSetOf<Pair<String, SshHostKey>>()
        val steps = AddressJoinSteps(
            scope,
            object : AddressSignIn {
                override suspend fun link(address: SshAddress, trusted: SshHostKey?): JoinLink {
                    check(trusted == kept.key(address)) { "signed in to ${address.trustName} trusting $trusted, kept ${kept.key(address)}" }
                    val call = Call(false, address, CompletableDeferred()).also { calls += it }
                    return when (val answer = withContext(NonCancellable) { call.answer.await() }) {
                        is Answer.Unknown -> throw SshJoinError.UnknownHost(keys[answer.key])
                        is Answer.Refused -> throw SshJoinError.KeyRefused(address.host, answer.password)
                        Answer.Done -> link
                        Answer.Fails -> throw SshJoinError.NotOpen(address.host)
                    }
                }

                override suspend fun placeKey(address: SshAddress, trusted: SshHostKey?, password: ByteArray) {
                    check(trusted == kept.key(address))
                    val call = Call(true, address, CompletableDeferred()).also { calls += it }
                    when (withContext(NonCancellable) { call.answer.await() }) {
                        Answer.Done -> Unit
                        else -> throw SshJoinError.WrongPassword(address.host)
                    }
                }
            },
            object : TrustedHomesStore {
                override fun read() = kept
                override fun keep(homes: TrustedHomes) { kept = homes }
            },
            { joins += it },
        )

        /** Plays one event; false when it cannot happen here, such as an answer with no sign-in waiting. */
        fun play(event: Event): Boolean {
            val before = Triple(steps.join.value, kept, joins.toList())
            when (event) {
                is Event.Start -> {
                    // A new attempt replaces the sheet's only when no sign-in is still running for it.
                    val running = calls.any { !it.answer.isCompleted && !it.stale }
                    steps.start(addresses[event.address], "")
                    if (running) assertEquals("a start during a sign-in changes nothing", before.first, steps.join.value)
                    else calls.forEach { it.stale = true }
                }
                Event.Trust -> {
                    val shown = steps.join.value
                    val step = shown?.step
                    if (step is AddressJoin.Step.Trust) saidYes += shown.address.trustName to step.key
                    steps.trust()
                }
                Event.Password -> steps.sendPassword("right horse")
                Event.Again -> steps.tryAgain()
                Event.Cancel -> { steps.cancel(); calls.forEach { it.stale = true } }
                is Event.Answers -> {
                    val waiting = calls.filter { !it.answer.isCompleted }
                    val call = (if (event.newest) waiting.lastOrNull() else waiting.firstOrNull()) ?: return false
                    val fits = if (call.placing) event.answer == Answer.Done || event.answer == Answer.Fails else true
                    if (!fits) return false
                    call.answer.complete(event.answer)
                    scope.testScheduler.runCurrent()
                    if (call.stale) {
                        // Rule 2: a cancelled or replaced attempt's answer changes nothing.
                        assertEquals("a stale answer changed the sheet", before.first, steps.join.value)
                        assertEquals("a stale answer kept a key", before.second, kept)
                        assertEquals("a stale answer joined", before.third, joins)
                    }
                    val step = steps.join.value?.step
                    if (step is AddressJoin.Step.Trust && step != before.first?.step) {
                        // What the person is asked about is the key this address's own sign-in showed.
                        assertEquals(event.answer, Answer.Unknown(keys.indexOf(step.key)))
                        assertEquals(call.address, steps.join.value?.address)
                    }
                }
            }
            scope.testScheduler.runCurrent()
            // Rule 1: every kept key is one the person said yes to at that address, and a kept key stays.
            for ((name, key) in kept.keys) assertTrue("kept $name without a yes", name to key in saidYes)
            for ((name, key) in before.second.keys) assertEquals("replaced the kept key for $name", key, kept.keys[name])
            return Triple(steps.join.value, kept, joins.toList()) != before || calls.size != callsBefore
        }

        private var callsBefore = 0
        fun mark() { callsBefore = calls.size }
    }

    @Test fun keepsOnlyAKeyItsPersonSaidYesToAndActsOnlyOnTheSheetsAttempt() {
        var sequences = 0
        fun explore(prefix: List<Event>) {
            sequences++
            if (prefix.size == LENGTH) return
            for (event in events) {
                val run = Run()
                for (earlier in prefix) { run.mark(); check(run.play(earlier)) }
                run.mark()
                // An event that changes nothing ends here: its longer sequences repeat shorter ones.
                if (!run.play(event)) continue
                explore(prefix + event)
            }
        }
        explore(emptyList())
        // The bound reached past a join's whole path: start, a key, yes, refused, password, placed, link.
        assertTrue("explored $sequences sequences", sequences > 10_000)
    }

    private companion object {
        const val LENGTH = 7
    }
}
