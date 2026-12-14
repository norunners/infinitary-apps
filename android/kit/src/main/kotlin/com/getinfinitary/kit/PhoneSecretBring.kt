package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Infinitary's own bring card, answered on the phone (docs/secrets.md, "Bringing secrets from another tool"), the iPhone's
 * `PhoneSecretBring`. A host card's Bring into Secrets button carries the rows it offers as its host effect's argument, as
 * the Mac reads them (`secretBringRows`, src/shared/secretBring.ts); the phone draws one tick box each and sends only the
 * button's one-time pass and the ticked rows' ids in their own request, never as a card choice. No value is ever on the
 * phone: Infinitary runs or reads the source itself on the computer the card names.
 */
data class PhoneSecretBring(
    /** The Bring into Secrets button's id, its one-time pass. */
    val pass: String,
    val rows: List<Row>,
) {
    data class Row(
        val id: String,
        /** The name Secrets keeps it under. */
        val name: String,
        val place: String? = null,
        /** The version of the kept secret it would replace: such a row arrives unticked. */
        val replaces: Int? = null,
        /** Whether the offer ticks it at first. */
        val ticked: Boolean,
        /** Why the source's value cannot be kept: such a row cannot be ticked. */
        val cannot: Cannot? = null,
    ) {
        enum class Cannot(val raw: String) { Empty("empty"), TooLarge("too-large"), NotText("not-text") }

        /** The line under its name, in the Mac's words: why it cannot be kept, else the version it would replace. */
        val note: String?
            get() = when (cannot) {
                Cannot.Empty -> PhoneMessages.`secretsBringCannotEmpty`()
                Cannot.TooLarge -> PhoneMessages.`secretsBringCannotTooLarge`()
                Cannot.NotText -> PhoneMessages.`secretsBringCannotNotText`()
                null -> replaces?.let { PhoneMessages.`secretsBringReplaces`(`version` = PhoneFormats.whole(it.toLong())) }
            }
    }

    /** The rows ticked when the card arrives: the offer's ticks, never one that cannot be kept. */
    val ticked: Set<String> get() = rows.filter { it.ticked && it.cannot == null }.map { it.id }.toSet()

    /** The result of one Bring, in the words the phone shows. */
    sealed interface Outcome {
        data object Brought : Outcome
        data class Refused(val words: String) : Outcome
    }

    /**
     * Sends the pass and the ids of the ticked rows, in the offer's order and only rows that can be kept. The home runs or
     * reads the source and keeps only those; a Bring it cannot finish leaves the card up and says why. A bring that gives
     * kept keys to its program also carries this phone's signed Allow (`PhoneSecrets.bringDecision`).
     */
    suspend fun bring(picked: Set<String>, home: SecretsHome, decision: JsonObject? = null): Outcome {
        val sent = rows.filter { it.id in picked && it.cannot == null }.map { JsonPrimitive(it.id) }
        val input = PhoneJson.obj("pass" to JsonPrimitive(pass), "picked" to JsonArray(sent), "decision" to decision)
        val answer = home.request(PhoneRequest.`secretBring`, listOf(input))
        return if (answer["brought"].flag) Outcome.Brought else Outcome.Refused(answer["words"].text ?: PhoneMessages.`phoneSecretsRefusedUnknown`())
    }

    companion object {
        /** The bring a card offers, or null: only an Infinitary card whose Bring button names its rows as the Mac reads them. */
        fun of(card: PhoneCard): PhoneSecretBring? {
            if (card.author != "host") return null
            for (action in card.actions.filter(::isBring)) {
                val pass = action["id"].text ?: return null
                val offer = action["effect"]["arg"].text?.let { runCatching { PhoneJson.parse(it) }.getOrNull() } ?: return null
                val rows = mutableListOf<Row>()
                for (row in offer["rows"].list) {
                    val id = row["id"].text ?: return null
                    val name = row["name"].text ?: return null
                    val ticked = row["ticked"].bool ?: return null
                    val cannot = row["cannot"].text?.let { named -> Row.Cannot.entries.firstOrNull { it.raw == named } ?: return null }
                    rows += Row(id, name, row["place"].text?.takeIf { it.isNotEmpty() }, row["replaces"]["version"].numeric?.toInt(), ticked, cannot)
                }
                return if (rows.isEmpty()) null else PhoneSecretBring(pass, rows)
            }
            return null
        }

        /** Whether this button is a bring's Bring into Secrets, whose click sends the ticked rows, never a card choice. */
        fun isBring(action: JsonElement): Boolean = action["effect"]["kind"].text == "host" && action["effect"]["op"].text == "secrets-bring"

        /**
         * Whether this button is a bring card's Don't bring or Read it: one-time choices (`secrets-decision`) that hand
         * nothing out, so the phone sends them as any other choice, unlike the confirmations other Secrets cards ask.
         */
        fun isDecision(action: JsonElement, card: PhoneCard): Boolean =
            card.author == "host" && card.id.startsWith(PhoneContract.secretBringCardPrefix) &&
                action["effect"]["kind"].text == "host" && action["effect"]["op"].text == "secrets-decision"
    }
}
