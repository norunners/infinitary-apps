package com.getinfinitary.kit

import java.io.File

/**
 * A Tailscale device that answers on this phone, for the JVM tests and the emulator journeys, which hand it to the app
 * through `PhoneHome`'s `tailscaleBackend`: it opens with `start`, closes with `stop` and reads Stopped while closed, and
 * hands out the proxy it was given.
 */
class PhoneTailscaleStandIn(
    @Volatile var current: PhoneTailscaleState = PhoneTailscaleState.Running("100.64.0.42", "infinitary-android.tail.ts.net", null),
    private val proxy: PhoneTailscaleProxy? = null,
) : PhoneTailscaleBackend {
    @Volatile var open = false
        private set
    @Volatile var starts = 0
        private set
    @Volatile var stops = 0
        private set

    override suspend fun start(stateDir: File, hostname: String) {
        if (open) return
        open = true; starts += 1
    }

    override suspend fun stop() { open = false; stops += 1 }

    override suspend fun status(): PhoneTailscaleState = if (open) current else PhoneTailscaleState.Stopped

    override suspend fun loopbackProxy(): PhoneTailscaleProxy = proxy?.takeIf { open } ?: throw PhoneError.Unavailable
}
