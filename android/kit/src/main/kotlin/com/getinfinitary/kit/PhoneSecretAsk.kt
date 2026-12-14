package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * Infinitary's own ask to keep a secret, typed on the phone (docs/secrets.md, "Asking to keep a secret"), the iPhone's
 * `PhoneSecretAsk`. A host card's Save secret button carries the secrets it asks for as its host effect's argument, as on
 * the Mac (`secretKeepFields`); the phone draws one masked field each and sends what was typed with that button's
 * one-time pass in its own request, never as a card choice, so a value never reaches a card answer, its thread or the
 * task record.
 */
data class PhoneSecretAsk(
    /** The Save secret button's id, its one-time pass. */
    val pass: String,
    val fields: List<Field>,
) {
    data class Field(
        val id: String,
        val name: String,
        val place: String?,
        /** The version of the saved secret this field replaces, which its label names. */
        val replaces: Int? = null,
    ) {
        /** What its label says beside the name, once: the place it is saved under and the version it replaces. */
        val details: List<String>
            get() = listOfNotNull(
                place?.takeIf { it.isNotEmpty() }?.let { PhoneMessages.`phoneSecretsAskPlace`(`place` = it) },
                replaces?.let { PhoneMessages.`phoneSecretsAskReplaces`(`version` = PhoneFormats.whole(it.toLong())) },
            )
    }

    /** The result of one Keep, in the words the phone shows. */
    sealed interface Outcome {
        data object Kept : Outcome
        data class Refused(val words: String) : Outcome
    }

    /**
     * Sends one value per field with the pass. The home keeps each value straight in Secrets and zero-fills its copy; a
     * Keep it cannot finish leaves the card up and says why. Nothing here keeps a value after the call.
     */
    suspend fun keep(values: Map<String, String>, home: SecretsHome): Outcome {
        val sent = JsonArray(fields.map { PhoneJson.obj("field" to JsonPrimitive(it.id), "value" to JsonPrimitive(values[it.id] ?: "")) })
        val answer = home.request(PhoneRequest.`secretKeep`, listOf(PhoneJson.obj("pass" to JsonPrimitive(pass), "values" to sent)))
        return if (answer["kept"].flag) Outcome.Kept else Outcome.Refused(answer["words"].text ?: PhoneMessages.`phoneSecretsRefusedUnknown`())
    }

    companion object {
        /** The ask a card carries, or null: only an Infinitary card whose button names the secrets as the Mac reads them. */
        fun of(card: PhoneCard): PhoneSecretAsk? {
            if (card.author != "host") return null
            for (action in card.actions.filter(::isKeep)) {
                val pass = action["id"].text ?: return null
                val offer = action["effect"]["arg"].text?.let { runCatching { PhoneJson.parse(it) }.getOrNull() } ?: return null
                val fields = offer["fields"].list.mapNotNull { field ->
                    val id = field["id"].text ?: return@mapNotNull null
                    val name = field["name"].text ?: return@mapNotNull null
                    Field(id, name, field["place"].text, field["replaces"]["version"].numeric?.toInt())
                }
                return if (fields.isEmpty()) null else PhoneSecretAsk(pass, fields)
            }
            return null
        }

        /** Whether this button is an ask's Save secret, whose click sends the typed values, never a card choice. */
        fun isKeep(action: JsonElement): Boolean = action["effect"]["kind"].text == "host" && action["effect"]["op"].text == "secrets-keep"
    }
}
