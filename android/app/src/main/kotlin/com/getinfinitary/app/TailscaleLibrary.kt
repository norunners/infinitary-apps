package com.getinfinitary.app

import android.content.Context
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneTailscaleBackend
import com.getinfinitary.kit.PhoneTailscaleProxy
import com.getinfinitary.kit.PhoneTailscaleSetting
import com.getinfinitary.kit.PhoneTailscaleState
import com.getinfinitary.kit.PhoneTailscaleStore
import com.getinfinitary.kit.PhoneTailscaleUnavailable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * The app's Tailscale device, `libinfinitary_tailscale.so` built from `android/tailscale` (docs/android.md, "Tailscale
 * in this app"); `tailscale_jni.c` holds these methods' other side. The library is loaded on first use, and a phone of
 * an ABI the app carries none for, such as a 32-bit x86 emulator, reads Unavailable.
 */
internal object TailscaleLibrary {
    val loaded: Boolean by lazy { runCatching { System.loadLibrary("infinitary_tailscale") }.isSuccess }

    /** Nothing once the device started, or why it did not. */
    external fun start(dir: String, hostname: String): String?
    /** The device's status as JSON (`PhoneTailscaleStore.state`). */
    external fun status(): String
    /** The loopback SOCKS5 address and its password, one per line, or nothing while no device runs. */
    external fun proxy(): String?
    external fun stop()
}

/** The real device: each call goes to the Go library off the main thread, since a start or stop can take seconds. */
class LibraryTailscale : PhoneTailscaleBackend {
    override suspend fun start(stateDir: File, hostname: String) = withContext(Dispatchers.IO) {
        if (!TailscaleLibrary.loaded) throw PhoneTailscaleUnavailable()
        TailscaleLibrary.start(stateDir.path, hostname)?.let { throw PhoneError.Refused(it) }
        Unit
    }

    override suspend fun stop() = withContext(Dispatchers.IO) { if (TailscaleLibrary.loaded) TailscaleLibrary.stop() }

    override suspend fun status(): PhoneTailscaleState = withContext(Dispatchers.IO) {
        if (!TailscaleLibrary.loaded) PhoneTailscaleState.Unavailable
        else PhoneTailscaleStore.state(TailscaleLibrary.status(), System.currentTimeMillis())
    }

    override suspend fun loopbackProxy(): PhoneTailscaleProxy = withContext(Dispatchers.IO) {
        val lines = (if (TailscaleLibrary.loaded) TailscaleLibrary.proxy() else null)?.split('\n') ?: throw PhoneError.Unavailable
        val address = lines.getOrNull(0).orEmpty()
        val port = address.substringAfterLast(':').toIntOrNull() ?: throw PhoneError.Unavailable
        PhoneTailscaleProxy(address.substringBeforeLast(':').removePrefix("[").removeSuffix("]"), port, lines.getOrNull(1).orEmpty())
    }
}

/** Tailscale in this app's on or off, kept in the app's own preferences. */
class PreferencesTailscale(context: Context) : PhoneTailscaleSetting {
    private val preferences = context.getSharedPreferences("tailscale", Context.MODE_PRIVATE)
    override var enabled: Boolean
        get() = preferences.getBoolean("enabled", false)
        set(value) { preferences.edit().putBoolean("enabled", value).apply() }
}
