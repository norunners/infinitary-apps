package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/** The iPhone kit's `CardValuesTests` on a card's words, replayed on Android against the English catalog. */
class PhoneCardValuesTest {
    @Before fun words() = EnglishWords.use()

    private fun escaped(text: String) =
        text.replace("&", "&amp;").replace("\"", "&quot;").replace("'", "&#39;").replace("<", "&lt;").replace(">", "&gt;")

    /** The Mac's move card (`MOVE_CARD_SAID`) saved before its English was reworded: "to" where the catalog now says "into". */
    private val facts = """[{"text":"Move shop-kit to shop-web?","said":{"m":"projectsMoveTitleInto","a":{"repositories":"shop-kit","project":"shop-web"}}},{"text":"Apply","said":{"m":"projectsMoveApply"}}]"""

    private fun card(mark: String, ending: JsonElement? = null) = PhoneCard.read(PhoneJson.obj(
        "id" to JsonPrimitive("card-project-change-project-move-p1"), "title" to JsonPrimitive("Move shop-kit to shop-web?"),
        "author" to JsonPrimitive("firstmate"),
        "body" to JsonPrimitive("<template ${PhoneContract.cardWordsMark}=\"$mark\"></template><p>shop-kit moves.</p>"),
        "actions" to JsonArray(listOf(
            PhoneJson.obj("id" to JsonPrimitive("apply"), "label" to JsonPrimitive("Apply")),
            PhoneJson.obj("id" to JsonPrimitive("keep"), "label" to JsonPrimitive("Keep it")),
        )),
        "ending" to ending,
    ))

    /**
     * INF-11882, as the iPhone's INF-5005 review: a card the Mac saved with the facts its title and buttons were worded
     * from (`cardWordsMark`) reads them in the app's words, as the Mac's `wordedCardText`. The words shown can only come
     * from the fact, since the saved English differs; a label with no fact, and a mark the phone cannot read, keep the
     * words as saved.
     */
    @Test fun aCardWithItsWordedFactsReadsItsTitleAndButtonsFromThem() {
        val worded = card(escaped(facts))
        assertEquals("Move shop-kit into shop-web?", worded.title)
        assertEquals(listOf("Apply move", "Keep it"), worded.actions.map(worded::label))
        // Answered, the line that names the chosen button reads it as the button does.
        val answered = card(escaped(facts), PhoneJson.obj(
            "how" to JsonPrimitive("chose"), "label" to JsonPrimitive("Apply"), "actionId" to JsonPrimitive("apply"),
        ))
        assertEquals("Apply move", answered.endingForWords["label"].text)
        assertEquals("Apply", answered.value["ending"]["label"].text)
        val unreadable = card(escaped("[{\"text\":"))
        assertEquals("Move shop-kit to shop-web?", unreadable.title)
        assertEquals(listOf("Apply", "Keep it"), unreadable.actions.map(unreadable::label))
    }

    /** The iPhone's INF-499 #2: a choice the card's own page made names the card's author, and the saved ending keeps "frame". */
    @Test fun aFrameChoiceNamesItsAuthorWithoutRewritingTheEnding() {
        val card = PhoneCard.read(PhoneJson.obj(
            "id" to JsonPrimitive("card-fm-phone-conversation"), "title" to JsonPrimitive("Read the harbour chart"),
            "author" to JsonPrimitive("firstmate"), "body" to JsonPrimitive("<p>The survey is ready for your reply.</p>"),
            "actions" to JsonArray(emptyList()), "ending" to PhoneJson.obj(
                "how" to JsonPrimitive("chose"), "actionId" to JsonPrimitive("body"), "label" to JsonPrimitive("Keep this chart"),
                "by" to JsonPrimitive("frame"),
            ),
        ))
        assertEquals("firstmate", card.endingForWords["by"].text)
        assertEquals("frame", card.value["ending"]["by"].text)
    }
}
