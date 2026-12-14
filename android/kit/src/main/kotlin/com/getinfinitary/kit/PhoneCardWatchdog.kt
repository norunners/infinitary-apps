package com.getinfinitary.kit

/**
 * Whether a shown card's body stopped answering, the iPhone's `CardWatchdog` (`docs/ios.md`, "A native watchdog"; INF-804,
 * INF-1338). The host looks every two seconds and pings; three looks in a row that heard nothing since the one before
 * are a stall.
 */
class PhoneCardWatchdog {
    sealed interface Look {
        /** The card is not shown, so nothing counts and no ping goes. */
        data object Wait : Look
        data class Ping(val seq: Int) : Look
        data object Stalled : Look
    }

    private var sent = 0
    private var heard = 0
    private var answered = 0
    private var missed = 0
    private var born = false
    private var running = false

    fun look(shown: Boolean): Look {
        if (!shown) { missed = 0; return Look.Wait }
        // INF-2076: a loaded page that has run nothing yet is the WebView still starting it, as a page still loading is.
        if (running) {
            // A stall is a card that answered nothing since the last look; a slow answer is still an answer.
            if (heard >= sent || heard > answered) missed = 0 else missed += 1
            answered = heard
            if (missed >= 3) return Look.Stalled
        }
        sent += 1
        return Look.Ping(sent)
    }

    /**
     * The page ran the card's mount, which tells the host before it builds the body, so from here a card that stops
     * answering is the card's own, a body whose script loops as it loads included.
     */
    fun pageMounted() { running = true }

    /**
     * Until the body's frame can answer, the card's page answers each ping for it. A body still loading on a busy device
     * is never counted, and one that wedges as it loads stops its page answering too, since the frame runs on its page's thread.
     */
    fun pageAnswered(seq: Int) { running = true; if (!born) heard = maxOf(heard, seq) }

    /** The body's bridge is listening. Its first word answers every ping before it; from here only its own pongs count. */
    fun bodyReady() { running = true; born = true; heard = sent }

    fun bodyAnswered(seq: Int) { heard = maxOf(heard, seq) }
}
