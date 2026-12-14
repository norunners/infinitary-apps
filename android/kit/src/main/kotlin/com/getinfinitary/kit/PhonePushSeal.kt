package com.getinfinitary.kit

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Card alerts' shapes and seal (docs/phone-push.md; the iPhone's `PhonePushSeal` and `PhonePush`): each computer seals a
 * card push, a withdrawal or a letter under the key this phone handed it, with AES-256-GCM, and sends base64url of the
 * 12-byte nonce, the ciphertext and the 16-byte tag. Nothing here reaches the network.
 */

/** One kept computer's sealing key: the key that opens a push names the computer it came from. */
@Serializable
data class PhonePushComputer(
    /** The computer's pin, which names it in the saved list and on each alert it opens. */
    val pin: String,
    /** Its name, which an alert shows under its title while the phone keeps more than one computer. */
    val name: String,
    /** 32 random bytes in base64url, for AES-256-GCM. */
    val key: String,
    /** The grant the last letter the relay took for this computer carried, so a letter is written again only for another. */
    val lettered: String? = null,
)

/** A stop letter for a forgotten computer, kept until the relay answers it, made while its key was still kept. */
@Serializable
data class PhonePushStop(val box: String, val sealed: String, val token: String, val grant: String)

/**
 * What the phone keeps for its alerts (`PhonePushStore` in the app keeps it wrapped by a Keystore key): each kept
 * computer's key, and the FCM token and the relay's grant every kept computer shares.
 */
@Serializable
data class PhonePushHeld(
    val computers: List<PhonePushComputer> = emptyList(),
    val token: String? = null,
    val grant: String? = null,
    /** When the phone last asked the relay for a grant, in milliseconds by its clock. */
    val asked: Long? = null,
    val stops: List<PhonePushStop> = emptyList(),
    /** When the newest letter was written, in milliseconds; each letter is later than the one before. */
    val letterAt: Long? = null,
)

/** What one sealed card push says once opened (`phonePushCardSchema`). */
data class PhonePushCard(val kind: String, val cardId: String, val title: String, val body: String, val push: String?)

/** What one sealed withdrawal says once opened (`phonePushWithdrawalSchema`): each card with the pushes of it that go. */
data class PhonePushWithdrawal(val cards: List<Card>) {
    data class Card(val cardId: String, val pushes: List<String>)

    /** Whether it names this push of this card. A notification that names no push is never withdrawn. */
    fun names(cardId: String, push: String?): Boolean = push != null && cards.any { it.cardId == cardId && push in it.pushes }
}

/** What the phone hands its computer (`inf:devices:push` with `service: "fcm"`, `phonePushRegistrationSchema`). */
data class PhonePushRegistration(val token: String, val grant: String, val key: String, val withdrawals: Boolean = false) {
    val argument: JsonObject
        get() = PhoneJson.obj(
            "service" to JsonPrimitive("fcm"),
            "token" to JsonPrimitive(token),
            "environment" to JsonPrimitive("production"),
            "grant" to JsonPrimitive(grant),
            "key" to JsonPrimitive(key),
            "withdrawals" to if (withdrawals) JsonPrimitive(true) else null,
        )
}

/** What one alert shows for a push a kept key opened: its words, the card it opens and the computer whose key opened it. */
data class PhonePushNotice(
    val title: String,
    val body: String,
    val cardId: String,
    val push: String?,
    val computer: String,
    /** The computer's name, shown while the phone keeps more than one. */
    val subtitle: String?,
)

/** What an FCM data message from the relay carries, once opened with the kept keys. */
sealed interface PhonePushArrival {
    /** The relay's grant for this phone's token. */
    data class Grant(val grant: String) : PhonePushArrival
    data class Card(val notice: PhonePushNotice) : PhonePushArrival
    data class Withdraw(val withdrawal: PhonePushWithdrawal, val computer: String) : PhonePushArrival
    /** Sealed text no kept key opens: from a computer this phone forgot, or one it never joined. */
    data object Unopened : PhonePushArrival
    /** Nothing this build reads. */
    data object Unknown : PhonePushArrival
}

object PhonePushSeal {
    /** The HKDF-SHA256 labels a letter's box and its sealing key derive with, with no salt (`LETTER_BOX_INFO`, `LETTER_SEAL_INFO`). */
    private const val LETTER_BOX_INFO = "infinitary-push letter box v1"
    private const val LETTER_SEAL_INFO = "infinitary-push letter seal v1"
    private const val NONCE = 12
    private const val TAG_BITS = 128

    private val FCM_TOKEN = Regex("^[A-Za-z0-9_:-]{64,512}$")
    private val GRANT = Regex("^(\\d{10})\\.[A-Za-z0-9_-]{43}$")
    private val random = SecureRandom()

    fun newKey(): String = base64url(ByteArray(32).also(random::nextBytes))

    fun isToken(token: String): Boolean = FCM_TOKEN.matches(token)

    /** When a grant expires, in milliseconds; null for text that is no grant. */
    fun expiry(grant: String): Long? = GRANT.matchEntire(grant)?.groupValues?.get(1)?.toLongOrNull()?.times(1000)

    /** The plain bytes of one sealed push, withdrawal or letter, or null when this key did not seal it. */
    fun openBytes(sealed: String, key: String): ByteArray? {
        val bytes = fromBase64url(sealed) ?: return null
        val keyBytes = fromBase64url(key) ?: return null
        if (bytes.size <= NONCE + TAG_BITS / 8 || keyBytes.size != 32) return null
        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(TAG_BITS, bytes, 0, NONCE))
            cipher.doFinal(bytes, NONCE, bytes.size - NONCE)
        }.getOrNull()
    }

    fun sealBytes(plain: ByteArray, key: ByteArray): String {
        val nonce = ByteArray(NONCE).also(random::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonce))
        return base64url(nonce + cipher.doFinal(plain))
    }

    /** One sealed card push opened with `key`, or null when this key did not seal it or it says nothing this build reads. */
    fun openCard(sealed: String, key: String): PhonePushCard? {
        val value = openJson(sealed, key) ?: return null
        val kind = value["kind"].text
        val cardId = value["cardId"].text
        if (value["v"].whole != 1 || kind !in setOf("card", "reply") || cardId.isNullOrEmpty()) return null
        return PhonePushCard(kind!!, cardId, value["title"].text ?: return null, value["body"].text ?: return null, value["push"].text)
    }

    /** One sealed withdrawal opened with `key`, or null for anything else. */
    fun openWithdrawal(sealed: String, key: String): PhonePushWithdrawal? {
        val value = openJson(sealed, key) ?: return null
        if (value["v"].whole != 1 || value["kind"].text != "withdraw") return null
        val cards = value["cards"].list.mapNotNull { card ->
            val id = card["cardId"].text ?: return@mapNotNull null
            PhonePushWithdrawal.Card(id, card["pushes"].list.mapNotNull { it.text })
        }
        return PhonePushWithdrawal(cards)
    }

    private fun openJson(sealed: String, key: String): JsonObject? =
        openBytes(sealed, key)?.let { runCatching { PhoneJson.parse(it.decodeToString()) as? JsonObject }.getOrNull() }

    /**
     * What an FCM data message says (`{ "grant", "v" }` or `{ "sealed", "v" }`, docs/phone-push.md, "An Android phone"),
     * opened with each kept computer's key in turn: the key that opens it names its computer.
     */
    fun arrival(data: Map<String, String>, computers: List<PhonePushComputer>): PhonePushArrival {
        if (data["v"] != "1") return PhonePushArrival.Unknown
        data["grant"]?.let { grant -> return if (expiry(grant) != null) PhonePushArrival.Grant(grant) else PhonePushArrival.Unknown }
        val sealed = data["sealed"] ?: return PhonePushArrival.Unknown
        val several = computers.size > 1
        for (computer in computers) {
            openCard(sealed, computer.key)?.let { card ->
                return PhonePushArrival.Card(
                    PhonePushNotice(card.title, card.body, card.cardId, card.push, computer.pin, computer.name.takeIf { several }),
                )
            }
            openWithdrawal(sealed, computer.key)?.let { return PhonePushArrival.Withdraw(it, computer.pin) }
        }
        return PhonePushArrival.Unopened
    }

    /** The box a kept computer's letters wait in, derived from its key; the relay sees the box, never the key. */
    fun letterBox(key: String): String? = derive(key, LETTER_BOX_INFO)?.let(::base64url)

    /** One letter sealed as a card push is, under the key derived for letters from the computer's key. */
    fun sealLetter(letter: JsonObject, key: String): String? =
        derive(key, LETTER_SEAL_INFO)?.let { sealBytes(PhoneJson.write(letter).encodeToByteArray(), it) }

    /** A letter sealed under `key`'s letter key, opened; null when it was not. */
    fun openLetter(sealed: String, key: String): JsonObject? {
        val letterKey = derive(key, LETTER_SEAL_INFO) ?: return null
        return openJson(sealed, base64url(letterKey))
    }

    /** A renew letter: the token and grant every kept computer shares, for an FCM token (`phonePushLetterSchema`). */
    fun renewLetter(token: String, grant: String, at: Long): JsonObject = PhoneJson.obj(
        "v" to JsonPrimitive(1), "kind" to JsonPrimitive("renew"), "service" to JsonPrimitive("fcm"),
        "token" to JsonPrimitive(token), "environment" to JsonPrimitive("production"), "grant" to JsonPrimitive(grant),
        "at" to JsonPrimitive(at),
    )

    fun stopLetter(at: Long): JsonObject = PhoneJson.obj("v" to JsonPrimitive(1), "kind" to JsonPrimitive("stop"), "at" to JsonPrimitive(at))

    /** HKDF-SHA256 (RFC 5869) with an empty salt, one 32-byte block. */
    private fun derive(key: String, info: String): ByteArray? {
        val input = fromBase64url(key)?.takeIf { it.size == 32 } ?: return null
        val extract = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(ByteArray(32), "HmacSHA256")) }.doFinal(input)
        val expand = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(extract, "HmacSHA256")) }
        return expand.doFinal(info.encodeToByteArray() + byteArrayOf(1))
    }

    fun base64url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun fromBase64url(text: String): ByteArray? = runCatching { Base64.getUrlDecoder().decode(text.trimEnd('=')) }.getOrNull()
}
