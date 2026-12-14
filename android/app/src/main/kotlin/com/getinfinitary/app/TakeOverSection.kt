package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneStandby
import com.getinfinitary.kit.PhoneTakeOverOffer
import com.getinfinitary.kit.PinnedTransport
import com.getinfinitary.kit.StandbyLinkError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

/** How one computer that keeps a copy last answered: still asked, its offer, or why it could not be read. */
private sealed interface StandbyRead {
    data object Reading : StandbyRead
    data class Read(val offer: PhoneTakeOverOffer) : StandbyRead
    data class Failed(val words: String) : StandbyRead
}

/**
 * Take over on Your computer while the home is out of reach (docs/devices.md, "Taking over from a phone"), the iPhone's
 * `PhoneTakeOverSection`. Each computer that keeps a copy is read live: when its copy is from, where the home stands as
 * it hears it, and every other copy with whether it may be newer, as its own window shows them. Take over asks once in
 * place, then the fingerprint, face or screen lock, and that computer takes over as its own window would; the phone then
 * finds the home there with no new code.
 */
@Composable
internal fun TakeOverSection(home: PhoneHome, computer: String, standbys: List<PhoneStandby>) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val offers = remember { mutableStateMapOf<String, StandbyRead>() }
    val said = remember { mutableStateMapOf<String, String>() }
    var asking by remember { mutableStateOf<PhoneStandby?>(null) }
    var taking by remember { mutableStateOf<String?>(null) }
    // One ask per confirmation, so the same ask sent again after a dropped link is the same takeover.
    var ask by remember { mutableStateOf<Pair<String, String>?>(null) }
    val link = home.standbyLink

    suspend fun read(standby: PhoneStandby): StandbyRead = try {
        StandbyRead.Read(withContext(Dispatchers.IO) { link.offer(standby) })
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        StandbyRead.Failed(words(error, standby))
    }

    /** Reads again while a takeover runs there, as one this phone asked before this row appeared, until it answered. */
    suspend fun readUntilAnswered(standby: PhoneStandby) {
        while (true) {
            val read = read(standby)
            offers[standby.deviceId] = read
            val offer = (read as? StandbyRead.Read)?.offer ?: return
            // Its own answer replaces what this phone said when the link dropped, and one it answered is never asked again.
            offer.asked?.let { asked ->
                said.remove(standby.deviceId)
                if (asked.state != PhoneTakeOverOffer.Asked.Running && ask?.first == standby.deviceId) ask = null
            }
            if (offer.asked?.state != PhoneTakeOverOffer.Asked.Running) return
            delay(PinnedTransport.PING_EVERY_MS)
        }
    }

    suspend fun takeOver(standby: PhoneStandby) {
        said.remove(standby.deviceId)
        if (!home.prompt.confirm(PhoneMessages.`phoneApprovalPromptTitle`(), PhoneMessages.`phoneTakeOverReason`(`name` = standby.name))) return
        val id = ask?.takeIf { it.first == standby.deviceId }?.second ?: UUID.randomUUID().toString()
        ask = standby.deviceId to id
        taking = standby.deviceId
        try {
            val answer = withContext(Dispatchers.IO) { link.takeOver(standby, id) }
            said[standby.deviceId] = answer.text
            if (answer.state != PhoneTakeOverOffer.Asked.Running) ask = null
            // Once it started the first mate that computer keeps no copy: its answer is the last word here, and its row
            // stays taking over until the phone finds the home there.
            if (answer.state == PhoneTakeOverOffer.Asked.Started) return
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            said[standby.deviceId] = words(error, standby, failed = true)
        }
        taking = null
        readUntilAnswered(standby)
    }

    Column(Modifier.fillMaxWidth().testTag("take-over"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Text(PhoneMessages.`phoneTakeOverHeading`(), style = PhoneFonts.headline, color = palette.text)
        Text(PhoneMessages.`phoneTakeOverExplain`(`computer` = computer), style = PhoneFonts.callout, color = palette.secondary)
        for (standby in standbys) {
            // Each computer is read on its own, so one out of reach never holds up the others.
            LaunchedEffect(standby) { if (taking != standby.deviceId) readUntilAnswered(standby) }
            val state = offers[standby.deviceId] ?: StandbyRead.Reading
            val offer = (state as? StandbyRead.Read)?.offer
            val running = taking == standby.deviceId || offer?.asked?.state == PhoneTakeOverOffer.Asked.Running
            val shape = RoundedCornerShape(PhoneTheme.controlRadius)
            Column(
                Modifier.fillMaxWidth().background(palette.surface, shape).border(1.dp, palette.line, shape)
                    .padding(PhoneTheme.space4).testTag("standby-${standby.deviceId}"),
                verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(6.dp).background(if (offer?.canTakeOver == true) palette.accent else palette.warning, CircleShape))
                    Spacer(Modifier.size(PhoneTheme.space2))
                    Text(standby.name, style = PhoneFonts.headline, color = palette.text)
                }
                for ((text, newer) in lines(state, offer?.homeName ?: computer)) {
                    Text(text, style = if (newer) PhoneFonts.micro else PhoneFonts.callout, color = if (newer) palette.warning else palette.secondary)
                }
                (said[standby.deviceId] ?: offer?.asked?.takeIf { it.state != PhoneTakeOverOffer.Asked.Running }?.text)?.let {
                    Text(it, style = PhoneFonts.callout, color = palette.text, modifier = Modifier.testTag("take-over-said"))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    PhoneButton(
                        if (running) PhoneMessages.`phoneTakeOverTaking`() else PhoneMessages.`phoneTakeOverButton`(),
                        enabled = !running && offer?.canTakeOver == true, tag = "take-over-${standby.deviceId}",
                    ) { asking = standby }
                }
            }
        }
    }
    asking?.let { standby ->
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            onDismissRequest = { asking = null },
            containerColor = palette.panel,
            title = { Text(PhoneMessages.`phoneTakeOverAsk`(`name` = standby.name), style = PhoneFonts.headline, color = palette.text) },
            text = {
                Text(PhoneMessages.`phoneTakeOverAskDetail`(`computer` = computer, `name` = standby.name), style = PhoneFonts.callout, color = palette.secondary)
            },
            dismissButton = { PhoneButton(PhoneMessages.`phoneTakeOverNotNow`(), tag = "take-over-not-now") { asking = null } },
            confirmButton = {
                PhoneButton(PhoneMessages.`phoneTakeOverButton`(), danger = true, tag = "confirm-take-over") {
                    asking = null
                    scope.launch { takeOver(standby) }
                }
            },
        )
    }
}

/** What that computer says Take over rests on, in the order its own window says it. */
private fun lines(read: StandbyRead, home: String): List<Pair<String, Boolean>> = when (read) {
    StandbyRead.Reading -> listOf(PhoneMessages.`phoneTakeOverAsking`() to false)
    is StandbyRead.Failed -> listOf(read.words to false)
    is StandbyRead.Read -> buildList {
        val offer = read.offer
        add((offer.copyAt?.let { PhoneMessages.`phoneTakeOverCopyFrom`(`time` = PhoneFormats.since(it.toDouble())) } ?: PhoneMessages.`phoneTakeOverCopyNone`()) to false)
        add(when (offer.contact) {
            PhoneTakeOverOffer.Contact.InReach -> PhoneMessages.`phoneTakeOverHomeInReach`(`computer` = home)
            PhoneTakeOverOffer.Contact.Closed -> PhoneMessages.`phoneTakeOverHomeQuit`(`computer` = home)
            PhoneTakeOverOffer.Contact.Lost, PhoneTakeOverOffer.Contact.Reaching ->
                if (offer.slept) PhoneMessages.`phoneTakeOverHomeSlept`(`computer` = home) else PhoneMessages.`phoneTakeOverHomeLost`(`computer` = home)
        } to false)
        for (copy in offer.copies) {
            add((copy.copyAt?.let { PhoneMessages.`phoneTakeOverOtherCopy`(`name` = copy.name, `time` = PhoneFormats.since(it.toDouble())) }
                ?: PhoneMessages.`phoneTakeOverOtherCopyNone`(`name` = copy.name)) to false)
            if (copy.newer) add(PhoneMessages.`phoneTakeOverNewer`() to true)
        }
        if (!offer.ready) add(PhoneMessages.`phoneTakeOverNeverTold`(`computer` = home) to false)
    }
}

private fun words(error: Exception, standby: PhoneStandby, failed: Boolean = false): String = when (error) {
    StandbyLinkError.NeedsUpdate -> PhoneMessages.`phoneTakeOverNeedsUpdate`()
    StandbyLinkError.NotListed -> PhoneMessages.`phoneTakeOverNotListed`()
    is StandbyLinkError.Refused if error.words.isNotEmpty() -> error.words
    StandbyLinkError.Unreachable if !failed -> PhoneMessages.`phoneTakeOverUnreachable`()
    else -> PhoneMessages.`phoneTakeOverFailed`(`name` = standby.name)
}
