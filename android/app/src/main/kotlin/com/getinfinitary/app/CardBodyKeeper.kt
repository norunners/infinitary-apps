package com.getinfinitary.app

import com.getinfinitary.kit.PhoneCard

/**
 * Home's card bodies across a trip to another tab, the iPhone's `PhoneCardBodies` on Android. A compact window shows one
 * tab at a time, so Home's row leaves composition for Tasks, Activity or Panels and its pages release their bodies. A
 * body whose card the row still keeps parks here instead, with its page, its drawing and its live reads, and the card's
 * page takes it back on return; so a card its author ended still shows what it drew, as on the iPhone. Every other body
 * closes, so the row's cap on loaded bodies holds: a body leaves the row's window, its card leaves the stage, or a new
 * offer, theme or renderer makes the card's body anew.
 *
 * Main thread only, as the composition that drives it.
 */
class CardBodyKeeper {
    /** The body each card's page draws now, so only a card's newest body parks. */
    private val drawn = mutableMapOf<String, CardBody>()
    /** Parked bodies by card, each with the key it was made for. */
    private val parked = mutableMapOf<String, Pair<List<Any?>, CardBody>>()
    private var stage: Set<String> = emptySet()
    private var row: Set<String> = emptySet()

    /** The parked body of this card made for this same key; one made for another key closes and the page makes its own. */
    fun take(card: String, key: List<Any?>): CardBody? {
        val (made, body) = parked.remove(card) ?: return null
        if (made == key) return body
        shut(body)
        return null
    }

    /** The body this card's page draws from now on. */
    fun drawing(card: String, body: CardBody) {
        drawn[card] = body
    }

    /**
     * A card's page let its body go. It parks, and true says so, only when it is the card's newest body, its page still
     * kept it (`wanted`) and the card is on the stage and in the row's window; otherwise the page closes it.
     */
    fun park(card: String, key: List<Any?>, body: CardBody, wanted: Boolean): Boolean {
        if (drawn[card] !== body) return false
        drawn.remove(card)
        if (!wanted || card !in stage || card !in row) return false
        parked.remove(card)?.second?.let(::shut)
        body.park()
        parked[card] = key to body
        return true
    }

    /**
     * The cards on the stage now, on any tab: a parked body whose card left closes, and one whose card its author ended
     * stops its live reads at once, as a shown body does.
     */
    fun onStage(cards: List<PhoneCard>) {
        stage = cards.map { it.id }.toSet()
        closeOutside()
        for (card in cards) parked[card.id]?.second?.declare(card)
    }

    /** The cards whose bodies Home's row keeps: the shown card's and its neighbours'. A parked body outside them closes. */
    fun keep(only: Set<String>) {
        row = only
        closeOutside()
    }

    /** Closes every parked body, as the workspace leaves. */
    fun close() {
        for ((_, body) in parked.values) shut(body)
        parked.clear()
        drawn.clear()
    }

    private fun closeOutside() {
        for (card in parked.keys.filter { it !in stage || it !in row }) parked.remove(card)?.second?.let(::shut)
    }

    private fun shut(body: CardBody) {
        body.detach?.invoke()
        body.close()
    }
}
