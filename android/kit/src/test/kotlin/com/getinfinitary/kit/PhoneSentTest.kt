package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * INF-7521's approved plan, part 3: the phone shows what the captain sent as the Mac does - each picture by the record
 * that sent it, each text file by its name and size - and never the preview, pointer or hint the first mate read (the
 * captain's words on the cut-file hint: "there's no need to show the user what we told first mate behind the scenes").
 * Each test replays the core's own readings (`scripts/generate-phone-conversation.ts`, `sent`). The iPhone's
 * `PhoneSentTests`, on the same recording.
 */
class PhoneSentTest {
    @Before fun words() = EnglishWords.use()

    private class Sent {
        private val json = iosFixture("PhoneConversation.generated.json")["sent"]!!
        val lastTurn = PhoneLastTurn.read(json["lastTurn"]!!)
        val strip = PhoneConversationPage.read(json["strip"]!!)
        val thread: List<JsonElement> = json["thread"].list
        val crew = json["crew"].list.map(PhoneCrew.Line::read)
    }

    private val sent by lazy { Sent() }

    @Test fun aMessageWithAPasteShowsItsWordsAndItsFiles() {
        val round = sent.strip.rounds.first()
        assertEquals("why is the build slow?", round.shown)
        assertEquals(listOf(PhoneMessages.sentFilePasted(), "vite.config.ts"), round.files.map { it.shownName })
        assertEquals(listOf(2869, 19), round.files.map { it.bytes })
        // `you`, which an older phone shows, names the files after the words and holds no preview either.
        assertEquals("why is the build slow?\n[attached pasted-text.txt, vite.config.ts]", round.you)
        assertFalse(round.shown.contains("full text:"))
    }

    @Test fun theStripsLastTurnCarriesTheSameWordsAndFiles() {
        val round = PhoneConversation.strip(sent.lastTurn, sent.strip.rounds, sent.lastTurn).first()
        assertEquals("why is the build slow?", round.shown)
        assertEquals(2, round.files.size)
        assertEquals("why is the build slow?", round.cue)
    }

    @Test fun aThreadLineShowsTheCaptainsWordsWithItsPicturesAndFilesApart() {
        val pictures = sent.thread.first()
        assertEquals("like this one", PhoneSentLine.words(pictures))
        val read = PhoneSentPictures.of(pictures["sent"])!!
        assertEquals(listOf("IMG_2041.png", "png"), read.pictures.map { it.name })
        assertEquals("card-message", read.owner["kind"].text)
        val paste = sent.thread.last()
        assertEquals("here is the build log", PhoneSentLine.words(paste))
        assertEquals(listOf(PhoneMessages.sentFilePasted()), PhoneSentFile.list(paste["files"]).map { it.shownName })
        assertNull(PhoneSentPictures.of(paste["sent"]))
    }

    @Test fun aLineThatSentOnlyPicturesCuesThemOnTheCollapsedThread() {
        val fields = sent.thread.first().jsonObject.toMutableMap()
        fields["words"] = JsonPrimitive("")
        assertEquals(PhoneMessages.shellLastTurnPictureOnly(), PhoneSentLine.cue(JsonObject(fields)))
    }

    @Test fun aCrewmateTabLineShowsTheCaptainsWordsAndItsFileRows() {
        val line = sent.crew.first()
        assertEquals("here is the build log", line.words)
        assertEquals(listOf(PhoneMessages.sentFilePasted()), line.files?.map { it.shownName })
        // An older phone reads `text`: the words and the file's name, never the preview.
        assertEquals("here is the build log\n[attached pasted-text.txt]", line.text)
    }

    @Test fun aCrewmateTabLineThatSentOnlyAFileIsNeverBlankForAnOlderPhone() {
        val line = sent.crew.last()
        assertEquals("", line.words)
        assertEquals(1, line.files?.size)
        assertEquals("[attached pasted-text.txt]", line.text)
    }

    @Test fun anOlderComputersLineShowsItsTextAsBefore() {
        val paste = sent.thread.last()
        val fields = paste.jsonObject.toMutableMap()
        fields.remove("words")
        fields.remove("files")
        assertEquals(paste["text"].text, PhoneSentLine.words(JsonObject(fields)))
    }
}
