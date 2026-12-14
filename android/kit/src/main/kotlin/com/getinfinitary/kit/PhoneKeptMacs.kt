package com.getinfinitary.kit

import kotlinx.serialization.Serializable

/**
 * The computers this phone joined, one shown at a time (docs/android.md, "Several computers"; the iPhone's
 * `PhoneKeptMacs`). A computer is named by its pin, the key a home keeps through a move, so joining one again replaces
 * its record rather than adding a second.
 */
@Serializable
data class PhoneKeptMacs(
    /** The computer the phone shows, or none before the first join. */
    val shown: JoinedMac? = null,
    /** The other kept computers, the one shown most recently first. */
    val others: List<JoinedMac> = emptyList(),
) {
    /** A record saved half way through a switch can list the shown computer among the others too: shown wins. */
    fun tidy(): PhoneKeptMacs {
        val seen = mutableSetOf<String>().apply { shown?.let { add(it.pin) } }
        return copy(others = others.filter { seen.add(it.pin) })
    }

    val all: List<JoinedMac> get() = listOfNotNull(shown) + others

    /** A computer joined: it shows, the one shown before stays first among the others, and one joined again replaces its record. */
    fun joined(mac: JoinedMac): PhoneKeptMacs {
        val before = shown?.takeIf { it.pin != mac.pin }
        return PhoneKeptMacs(mac, listOfNotNull(before) + others.filter { it.pin != mac.pin }).tidy()
    }

    /** Shows the kept computer `pin` names, the one shown before first among the others; null when none such is kept. */
    fun show(pin: String): PhoneKeptMacs? {
        if (shown?.pin == pin) return this
        val next = others.firstOrNull { it.pin == pin } ?: return null
        return PhoneKeptMacs(next, listOfNotNull(shown) + others.filter { it.pin != pin })
    }

    /** The shown computer's newer record, such as its new addresses; any other record is left as it is. */
    fun update(mac: JoinedMac): PhoneKeptMacs = if (shown?.pin == mac.pin) copy(shown = mac) else this

    /** Forgets the computer `pin` names; forgetting the shown one shows the one shown most recently, or none. */
    fun forget(pin: String): PhoneKeptMacs =
        if (shown?.pin == pin) PhoneKeptMacs(others.firstOrNull(), others.drop(1))
        else copy(others = others.filter { it.pin != pin })
}
