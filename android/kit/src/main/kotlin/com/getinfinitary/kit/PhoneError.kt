package com.getinfinitary.kit

/** Why something the phone asked failed, in the words the person reads (the iPhone kit's `PhoneError`). */
sealed class PhoneError(private val words: () -> String) : Exception() {
    override val message: String get() = words()

    data object DamagedLink : PhoneError({ PhoneMessages.`phoneJoinLinkDamaged`() })
    data object UnsupportedLink : PhoneError({ PhoneMessages.`phoneJoinLinkUnsupported`() })
    data object WrongMac : PhoneError({ PhoneMessages.`phoneJoinWrongComputer`() })
    data object Unavailable : PhoneError({ PhoneMessages.`phoneJoinUnavailable`() })
    data object InvalidReply : PhoneError({ PhoneMessages.`phoneJoinInvalidReply`() })

    /** A change was sent and its result never came back, so its outcome is unknown. */
    data object Unconfirmed : PhoneError({ PhoneMessages.`phoneJoinUnconfirmed`() })

    class Refused(val reason: String) : PhoneError({ reason })

    /** A kept approval key this phone refuses to sign with. */
    data object UnusableApproval : PhoneError({ PhoneMessages.`phoneApprovalUnusable`() })

    /** A kept approval record the phone reads but cannot use, which only the person's Set up approvals again replaces. */
    class DamagedApproval(val damage: ApprovalKey.Damage) : PhoneError({ PhoneMessages.`phoneApprovalDamaged`() })
}
