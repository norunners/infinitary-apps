package com.getinfinitary.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaDataSource
import android.media.MediaPlayer
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderState
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.get
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonElement
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.max
import kotlin.math.min

/**
 * A card's sound clip as the phone plays it (docs/card-authoring.md, "Sound clips"), the iPhone's `CardSound`: the one
 * sound in the whole app, started only by the captain's press on a clip's Listen button. Its bytes come through the pinned
 * connection into memory and the system player plays them from there, so nothing is written to disk. It takes the sound
 * when a press starts it and lets it go when the clip pauses, ends or stops; it stops when its card leaves the front, and
 * pauses when the captain leaves the app or another app, such as a call, takes the sound. Used on the main thread only.
 */
object CardSound {
    /** The clip a press asked for: its card, served name, caption and the length the home wrote on its figure. */
    data class Clip(val cardId: String, val src: String, val caption: String, val durationMs: Double, val press: Int)

    enum class State { Loading, Playing, Paused, Ended, Failed }

    var clip by mutableStateOf<Clip?>(null); private set
    var state by mutableStateOf(State.Loading); private set
    /** Where the clip stands and how long it is, in seconds. */
    var time by mutableDoubleStateOf(0.0); private set
    var length by mutableDoubleStateOf(0.0); private set

    private val scope = MainScope()
    private var player: MediaPlayer? = null
    private var loading: Job? = null
    private var clock: Job? = null
    private var presses = 0
    private var audio: AudioManager? = null
    private var held: AudioFocusRequest? = null

    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private val types = setOf("audio/mp4", "audio/mpeg", "audio/wav")

    /** A press on a clip's Listen button: it replaces any sound before it and plays once its bytes are in. */
    fun play(context: Context, card: String, payload: JsonElement, assets: PhoneCardAssets) {
        val src = payload["src"].text ?: return
        stop()
        presses += 1
        val clip = Clip(card, src, payload["caption"].text.orEmpty(), max(0.0, payload["durationMs"].numeric ?: 0.0), presses)
        this.clip = clip
        length = clip.durationMs / 1000
        state = State.Loading
        audio = context.applicationContext.getSystemService(AudioManager::class.java)
        loading = scope.launch {
            try {
                val asset = assets.load(src)
                if (this@CardSound.clip != clip || asset.contentType !in types) throw PhoneError.InvalidReply
                val prepared = prepare(asset.bytes)
                if (this@CardSound.clip != clip) { prepared.release(); return@launch }
                prepared.setOnCompletionListener { if (player === it) ended(failed = false) }
                prepared.setOnErrorListener { which, _, _ -> if (player === which) ended(failed = true); true }
                player = prepared
                if (prepared.duration > 0) length = prepared.duration / 1000.0
                start()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Throwable) {
                if (this@CardSound.clip == clip) state = State.Failed
            }
        }
    }

    /** Play, Pause or Replay, as the strip's button reads. */
    fun toggle() {
        val player = player ?: return
        when (state) {
            State.Playing -> pause()
            State.Ended -> { player.seekTo(0); time = 0.0; start() }
            State.Paused -> start()
            State.Loading, State.Failed -> {}
        }
    }

    fun seek(seconds: Double) {
        val player = player ?: return
        if (!seconds.isFinite()) return
        time = seconds.coerceIn(0.0, length)
        player.seekTo((time * 1000).toInt())
        if (state == State.Ended) state = State.Paused
    }

    fun pause() {
        val player = player ?: return
        if (state != State.Playing && state != State.Loading) return
        clock?.cancel()
        state = State.Paused
        player.pause()
        time = player.currentPosition / 1000.0
        letSoundGo()
    }

    /** The strip goes: its card left the front, or another clip replaced it. */
    fun stop(card: String? = null) {
        if (card != null && clip?.cardId != card) return
        loading?.cancel(); loading = null
        clock?.cancel(); clock = null
        player?.release(); player = null
        letSoundGo()
        clip = null; time = 0.0; length = 0.0; state = State.Loading
    }

    private fun start() {
        val player = player ?: return
        // Another app, such as a call, holds the sound: the clip waits paused for the next press.
        if (!holdSound()) { state = State.Paused; return }
        player.start()
        state = State.Playing
        clock?.cancel()
        clock = scope.launch {
            while (state == State.Playing && this@CardSound.player === player) {
                time = player.currentPosition / 1000.0
                delay(250)
            }
        }
    }

    private fun ended(failed: Boolean) {
        clock?.cancel()
        if (!failed) time = length
        state = if (failed) State.Failed else State.Ended
        letSoundGo()
    }

    private fun holdSound(): Boolean {
        val audio = audio ?: return false
        val request = held ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener { change ->
                if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) pause()
            }.build()
        held = request
        return audio.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    private fun letSoundGo() {
        held?.let { audio?.abandonAudioFocusRequest(it) }
        held = null
    }

    private suspend fun prepare(bytes: ByteArray): MediaPlayer = suspendCancellableCoroutine { done ->
        val player = MediaPlayer()
        done.invokeOnCancellation { player.release() }
        try {
            player.setAudioAttributes(attributes)
            player.setDataSource(MemoryMedia(bytes))
            player.setOnPreparedListener { if (done.isActive) done.resume(it) }
            player.setOnErrorListener { _, _, _ -> if (done.isActive) { player.release(); done.resumeWithException(PhoneError.InvalidReply) }; true }
            player.prepareAsync()
        } catch (error: Exception) {
            player.release()
            done.resumeWithException(PhoneError.InvalidReply)
        }
    }

    /** A clip's time as the strip shows it, minutes and seconds: 0:42. */
    fun clock(seconds: Double): String {
        val whole = if (seconds.isFinite()) max(0, seconds.toInt()) else 0
        return String.format(Locale.ROOT, "%d:%02d", whole / 60, whole % 60)
    }
}

/** A recording's or clip's bytes for the system player, read from memory: nothing is written to disk. */
class MemoryMedia(private val bytes: ByteArray) : MediaDataSource() {
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (position >= bytes.size) return -1
        val count = min(size.toLong(), bytes.size - position).toInt()
        System.arraycopy(bytes, position.toInt(), buffer, offset, count)
        return count
    }

    override fun getSize(): Long = bytes.size.toLong()

    override fun close() {}
}

/** The playing clip's strip under its card's body, read from [CardSound]. */
@Composable
fun CardSoundStrip() {
    val clip = CardSound.clip ?: return
    CardSoundStrip(clip.caption, CardSound.state, CardSound.time, CardSound.length, CardSound::toggle, CardSound::seek)
}

/**
 * The card's sound strip under its body (the design skill's ResponseCard, "A sound strip"), as the iPhone draws it: the
 * micro label and the caption, then Play, Pause or Replay, a seek slider and the time; a clip that cannot be played says
 * so in the slider's place.
 */
@Composable
fun CardSoundStrip(caption: String, state: CardSound.State, time: Double, length: Double, onToggle: () -> Unit, onSeek: (Double) -> Unit) {
    val palette = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).testTag("card-sound"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3), verticalAlignment = Alignment.CenterVertically) {
            Text(PhoneMessages.`cardSoundWord`().uppercase(), style = PhoneFonts.micro, color = palette.secondary, maxLines = 1)
            Text(caption, style = PhoneFonts.caption.ownDirection(), color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("card-sound-caption"))
        }
        MediaControls(state, time, length, onToggle, onSeek, PhoneMessages.`cardSoundUnplayable`(), "card-sound")
    }
}

/**
 * Play, Pause or Replay, a seek slider and the time, as the sound strip and the recording player draw them; `failure`
 * takes the slider's place once the media cannot be played. `tag` names the controls for the phone's tests.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaControls(state: CardSound.State, time: Double, length: Double, onToggle: () -> Unit, onSeek: (Double) -> Unit, failure: String, tag: String) {
    val palette = LocalPalette.current
    // Where a drag on the slider stands while it moves, so the clock does not pull it back.
    var dragging by remember { mutableStateOf<Double?>(null) }
    Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3), verticalAlignment = Alignment.CenterVertically) {
        val label = when (state) {
            CardSound.State.Ended -> PhoneMessages.`uiPictureViewerReplay`()
            CardSound.State.Playing -> PhoneMessages.`uiPictureViewerPause`()
            else -> PhoneMessages.`uiPictureViewerPlay`()
        }
        IconButton(
            onClick = onToggle, enabled = state != CardSound.State.Loading && state != CardSound.State.Failed,
            modifier = Modifier.size(48.dp).testTag("$tag-toggle").semantics { contentDescription = label },
        ) {
            val icon = when (state) {
                CardSound.State.Ended -> PhoneIcons.replay
                CardSound.State.Playing -> PhoneIcons.pause
                else -> PhoneIcons.play
            }
            Icon(icon, contentDescription = null, tint = palette.text, modifier = Modifier.size(18.dp))
        }
        if (state == CardSound.State.Failed) {
            Text(failure, style = PhoneFonts.caption, color = palette.warning, modifier = Modifier.weight(1f))
        } else {
            val shown = dragging ?: min(time, length)
            val seekValue = PhoneMessages.`uiPictureViewerSeekValue`(`length` = CardSound.clock(length), `time` = CardSound.clock(shown))
            // The slider runs over the share of the length played, so a length learned once the media loads moves no range.
            val slider = remember { SliderState() }
            SideEffect { if (dragging == null) slider.value = if (length > 0) (shown / length).toFloat() else 0f }
            Slider(
                state = slider,
                onValueChange = { slider.value = it; dragging = it * length },
                onValueChangeFinished = { dragging?.let(onSeek); dragging = null },
                enabled = state != CardSound.State.Loading,
                colors = SliderDefaults.colors(thumbColor = palette.accent, activeTrackColor = palette.accent, inactiveTrackColor = palette.line),
                modifier = Modifier.weight(1f).testTag("$tag-seek").semantics {
                    contentDescription = PhoneMessages.`uiPictureViewerSeek`()
                    stateDescription = seekValue
                },
            )
            Text(
                "${CardSound.clock(shown)} / ${CardSound.clock(length)}", style = PhoneFonts.mono, color = palette.secondary,
                maxLines = 1, modifier = Modifier.testTag("$tag-time"),
            )
        }
    }
}
