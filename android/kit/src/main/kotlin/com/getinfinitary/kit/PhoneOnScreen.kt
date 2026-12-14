package com.getinfinitary.kit

/**
 * Whether the app is on screen, counted from its window's starts and stops, and the joined computer's session that
 * follows it (INF-1528). Android can start a window made again, such as a relaunch over the shown one, before the old
 * one stops, so only the last stop sends the session away, where it keeps its connection for
 * `PhoneSession.AWAY_KEEP_MS`. Used on the session's thread.
 */
class PhoneOnScreen(private val session: () -> PhoneSession?) {
    private var started = 0

    val shown: Boolean get() = started > 0

    /** A window started: the session reaches its computer, or checks the connection it kept still answers. */
    fun started() {
        started += 1
        session()?.start()
    }

    /** A window stopped: once none is left, the session keeps its connection a short while and then closes it. */
    fun stopped() {
        if (started == 0) return
        started -= 1
        if (started == 0) session()?.away()
    }

    /** A new network is a reason to look again at once rather than wait out the backoff, while the app is on screen. */
    fun networkChanged() {
        if (shown) session()?.start()
    }
}
