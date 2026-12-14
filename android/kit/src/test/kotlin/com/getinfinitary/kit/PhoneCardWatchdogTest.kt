package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * INF-11875: on Android, a card whose body stops answering offers Retry, as the iPhone's native watchdog does
 * (docs/ios.md, "A native watchdog removes a body that stops answering"). The rule, in the words of that page: the
 * watchdog counts only while the body is on screen and only once its page has run something, the card's mount or an
 * answer; the card's page answers each ping until the body's bridge says ready, whose first word answers every ping
 * before it, and from then only the body's own answers count; any answer since its last look counts, however slow; and
 * three looks in a row on screen that heard nothing are a stall.
 *
 * A bounded check: every order of the page's and body's events, up to [DEPTH] events, played on the real watchdog, with
 * the verdict each look should give worked out from the trace by that rule.
 */
class PhoneCardWatchdogTest {
    private sealed interface Event {
        data class Look(val shown: Boolean) : Event
        /** The page ran the card's mount. */
        data object Mounted : Event
        /** The page ran the oldest ping it had not run, and its callback reached the host. */
        data object PageRuns : Event
        /** The body's bridge said it is listening. */
        data object Ready : Event
        /** The body answered the oldest ping the page handed it after it was ready. */
        data object Pong : Event
    }

    /** What happened so far, as the host's page and body did it; the watchdog sees only the calls below. */
    private class World {
        val trace = mutableListOf<Event>()
        /** For each event, the newest ping answered once it happened. */
        val answeredAfter = mutableListOf<Int>()
        var sent = 0
        var pageRan = 0
        var mounted = false
        var ready = false
        val handed = ArrayDeque<Int>()
        var stalled = false

        fun answeredBefore(event: Int) = if (event == 0) 0 else answeredAfter[event - 1]

        fun choices(): List<Event> = buildList {
            add(Event.Look(true)); add(Event.Look(false))
            if (!mounted) add(Event.Mounted)
            if (pageRan < sent) add(Event.PageRuns)
            if (!ready) add(Event.Ready)
            if (handed.isNotEmpty()) add(Event.Pong)
        }
    }

    @Test fun aBodyIsStoppedExactlyAtTheThirdLookInARowOnScreenThatHeardNothingOnceItsPageRan() {
        var cases = 0
        var stalls = 0
        fun explore(world: World) {
            if (world.trace.size == DEPTH || world.stalled) return
            for (event in world.choices()) {
                val next = replay(world.trace + event)
                cases += 1
                if (next.stalled) stalls += 1
                explore(next)
            }
        }
        explore(World())
        // The counts were worked out apart from this file, by walking the same choices, so a choice the walk stops offering
        // shrinks the bound visibly instead of passing on fewer orders.
        assertEquals("Orders walked", 631_512, cases)
        assertEquals("Orders ending in a stall", 10_417, stalls)
    }

    /** Plays `events` on a new watchdog and checks each look's verdict against the rule. */
    private fun replay(events: List<Event>): World {
        val world = World()
        val watch = PhoneCardWatchdog()
        for (event in events) {
            var newest = world.answeredAfter.lastOrNull() ?: 0
            world.trace += event
            when (event) {
                is Event.Look -> {
                    val expected = expectedLook(world)
                    val look = watch.look(event.shown)
                    assertEquals("After ${world.trace.dropLast(1)}", expected, look)
                    if (look is PhoneCardWatchdog.Look.Ping) world.sent = look.seq
                    world.stalled = look == PhoneCardWatchdog.Look.Stalled
                }
                Event.Mounted -> { world.mounted = true; watch.pageMounted() }
                Event.PageRuns -> {
                    world.pageRan += 1
                    if (world.ready) world.handed.addLast(world.pageRan) else newest = maxOf(newest, world.pageRan)
                    watch.pageAnswered(world.pageRan)
                }
                Event.Ready -> { world.ready = true; newest = maxOf(newest, world.sent); watch.bodyReady() }
                Event.Pong -> { val seq = world.handed.removeFirst(); newest = maxOf(newest, seq); watch.bodyAnswered(seq) }
            }
            world.answeredAfter += newest
        }
        return world
    }

    /** The verdict the rule gives the look just added to the world's trace, before the look's own ping goes. */
    private fun expectedLook(world: World): PhoneCardWatchdog.Look {
        if (!(world.trace.last() as Event.Look).shown) return PhoneCardWatchdog.Look.Wait
        val inARow = world.trace.indices.filter { world.trace[it] is Event.Look }.takeLast(3)
        if (inARow.size == 3 && inARow.all { heardNothing(world, it) }) return PhoneCardWatchdog.Look.Stalled
        return PhoneCardWatchdog.Look.Ping(world.sent + 1)
    }

    /**
     * The look at `look` was on screen and heard nothing: the page had run something before it, a ping was still
     * unanswered, and no answer came since the last look on screen before it.
     */
    private fun heardNothing(world: World, look: Int): Boolean {
        if (!(world.trace[look] as Event.Look).shown) return false
        val before = world.trace.subList(0, look)
        if (before.none { it == Event.Mounted || it == Event.PageRuns || it == Event.Ready }) return false
        val lastShown = (look - 1 downTo 0).firstOrNull { (world.trace[it] as? Event.Look)?.shown == true } ?: return false
        val pingsSent = before.count { it == Event.Look(true) }
        val answered = world.answeredBefore(look)
        return answered < pingsSent && answered == world.answeredBefore(lastShown)
    }

    private companion object {
        /** Long enough for a stall after an answer, a look off screen and a late ready. */
        const val DEPTH = 10
    }
}
