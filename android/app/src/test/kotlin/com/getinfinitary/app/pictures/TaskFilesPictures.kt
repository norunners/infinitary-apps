package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.Modifier
import com.getinfinitary.app.CardFileRows
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.app.SentRows
import com.getinfinitary.app.Tabs
import com.getinfinitary.app.TaskFilesContent
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneCardFile
import com.getinfinitary.kit.PhoneRecord
import com.getinfinitary.kit.PhoneSentFile
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskFiles
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.Json

/**
 * A task whose two cards hold what the phone test home's task-files fixture keeps (`raiseTaskFiles`,
 * tests/helpers/phoneTaskFiles.ts): the past card the letter, the gauge note and two pictures, the open card the same
 * letter, the repair form, the gauge picture again, a picture of its own, a recording and a sound clip.
 */
internal val HARBOUR_TASK: PhoneTask = PhoneTask.read(Json.parseToJsonElement(
    """
    {"id":"task-harbour","key":"INF-42","projectId":"p","kind":"work","title":"Fix the heating in flat 4","status":"idle",
     "createdAt":1764600000000,"startedAt":1764600100000,"blockedBy":[],
     "activityLog":[{"id":1,"at":1764600200000,"kind":"note","text":"Asked the landlord about the boiler."}],
     "cards":[
      {"id":"card-repair","kind":"decision","title":"Send the repair request?","state":"open","at":1764600300000,
       "files":[
        {"id":"f-letter","name":"letter-to-landlord.txt","bytes":1184,"sha256":"${"a".repeat(64)}"},
        {"id":"f-form","name":"repair-form.pdf","bytes":48211,"sha256":"${"b".repeat(64)}"}],
       "pictures":[
        {"src":"app-frame://images/gauge-${"0".repeat(32)}.png","alt":"The boiler's pressure gauge","width":1200,"height":800,"sha256":"${"c".repeat(64)}"},
        {"src":"app-frame://images/radiator-${"1".repeat(32)}.png","alt":"The cold radiator in the hall","width":1200,"height":800,"sha256":"${"d".repeat(64)}"},
        {"src":"app-frame://images/poster-${"2".repeat(32)}.png","alt":"The boiler starting","width":1200,"height":800,"sha256":"${"e".repeat(64)}",
         "demo":{"src":"app-frame://media/boiler-${"3".repeat(32)}.mp4","kind":"mp4","durationMs":6000,"sha256":"${"f".repeat(64)}","caption":"The boiler lights and goes out"}}],
       "sounds":[{"src":"app-frame://media/knock-${"4".repeat(32)}.m4a","caption":"The knocking in the pipes","durationMs":9000}]},
      {"id":"card-gauge","kind":"note","title":"The gauge reads low","state":"closed","ending":"answered","at":1764600250000,
       "files":[
        {"id":"f-letter-old","name":"letter-to-landlord.txt","bytes":1184,"sha256":"${"a".repeat(64)}"},
        {"id":"f-note","name":"gauge-note.txt","bytes":412,"sha256":"${"9".repeat(64)}"}],
       "pictures":[
        {"src":"app-frame://images/gauge-${"5".repeat(32)}.png","alt":"The boiler's pressure gauge","width":1200,"height":800,"sha256":"${"c".repeat(64)}"},
        {"src":"app-frame://images/valve-${"6".repeat(32)}.png","alt":"The filling valve under the boiler","width":1200,"height":800,"sha256":"${"8".repeat(64)}"}]}]}
    """.trimIndent(),
))

/** The record's tab strip for that task, as the record draws it: Files counts what the task's cards hold. */
@Composable
fun RecordTabsPicture() = PhoneLook {
    Column(Modifier.fillMaxSize().background(LocalPalette.current.background).padding(PhoneTheme.space4)) {
        Tabs(PhoneRecord.tabs(HARBOUR_TASK, files = PhoneTaskFiles.list(HARBOUR_TASK.cards.orEmpty()).count), "info") {}
    }
}

/**
 * A session that never dials: the rows and tiles draw as they stand before the computer answers, which is all a picture
 * on the JVM can show; the emulator journeys read the files through a computer.
 */
@Composable
private fun pictureSession(): PhoneSession {
    val scope = rememberCoroutineScope()
    return remember { PhoneSession(JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio"), { StandInComputer() }, scope, "1.0.0") }
}

/** Five files on a card, folded to three and the counting row, as the harbour answer note carries them. */
@Composable
fun CardFilesPicture() = PhoneLook {
    val session = pictureSession()
    val files = listOf(
        "harbour-launch-window.pdf" to 48_211, "tide-table.csv" to 1_300_000, "crew-rota.txt" to 1_184,
        "survey-2026.mov" to 24_800_000, "mooring-plan.png" to 412_000,
    ).mapIndexed { index, (name, bytes) -> PhoneCardFile("task-$index", name, bytes, "$index".repeat(64)) }
    Column(Modifier.fillMaxSize().background(LocalPalette.current.raised).padding(vertical = PhoneTheme.space4)) {
        CardFileRows(session, "card-harbour", files)
    }
}

/** The harbour task's Files tab, its thumbnails drawn as the record holds them once read. */
@Composable
fun TaskFilesPicture() = PhoneLook {
    val session = pictureSession()
    val palette = LocalPalette.current
    val thumbnails = remember {
        mutableStateMapOf<String, ImageBitmap>().apply {
            val shades = listOf(palette.accent, palette.ok, palette.warning, palette.secondary, palette.danger)
            HARBOUR_TASK.cards.orEmpty().flatMap { it.pictures.list }.forEachIndexed { index, picture ->
                put(picture["src"].text!!, ImageBitmap(180, 120).also { image ->
                    androidx.compose.ui.graphics.Canvas(image).drawRect(0f, 0f, 180f, 120f, Paint().apply { color = shades[index % shades.size] })
                })
            }
        }
    }
    Column(Modifier.fillMaxSize().background(palette.background).padding(PhoneTheme.space4)) {
        TaskFilesContent(session, HARBOUR_TASK, thumbnails) {}
    }
}

/** A captain's thread line that sent two text files, one of them pasted, as the card thread draws it. */
@Composable
fun SentFilesPicture() = PhoneLook {
    val session = pictureSession()
    Column(Modifier.fillMaxSize().background(LocalPalette.current.raised).padding(PhoneTheme.space4)) {
        SentRows(session, null, listOf(PhoneSentFile("boiler-service-log.txt", 6_144), PhoneSentFile("paste-1.txt", 900, pasted = true)))
    }
}
