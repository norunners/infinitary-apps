package com.getinfinitary.app.scene

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.composed
import com.getinfinitary.kit.PhoneDiagnosticDevice
import com.getinfinitary.kit.PhoneSession

/**
 * Home's crew scene: the renderer, the level Home's frost follows, and the frosted surfaces floating over it. It lives as
 * long as Home does, so the scene keeps its place while a card takes the stage and comes back where it was.
 */
class CrewSceneHost(context: Context, private val session: PhoneSession) {
    private val main = Handler(Looper.getMainLooper())
    private val device = if (context.resources.configuration.smallestScreenWidthDp >= 600) PhoneDiagnosticDevice.`android_tablet`
        else PhoneDiagnosticDevice.`android_phone`

    // The painter's character reads the catalog as it is made, so the catalog's source is set first.
    private val installed = context.applicationContext.assets.let { assets ->
        CharacterCatalog.install { assets.open(CATALOG).bufferedReader().use { it.readText() } }
    }

    val painter = CrewScenePainter()

    /**
     * Where the captain panned and pinched the scene. The stage leaves composition while a card holds it, so the place is
     * kept here, with the host that lives as long as Home, and the stage comes back to it rather than to the center.
     */
    val pan = PanReading()
    val scale = mutableStateOf(1.0)

    /** Ctrl+Shift+C's asks to browse the crew, each counted once; the stage takes them while it is shown (`CrewStage`). */
    internal val browseAsked = mutableIntStateOf(0)
    internal var stageShown = false

    /** Starts crew browsing on the stage, as the iPhone's Shift-Command-C does; false while no stage shows the crew. */
    fun browse(): Boolean {
        if (!stageShown) return false
        browseAsked.intValue += 1
        return true
    }

    val renderer = SceneRenderer(context, painter, PreferencesLevelStore(context)) { level ->
        main.post { session.noteSceneLevel(level.wire, device) }
    }

    /** The level the scene keeps, read by Compose: the frost holds only while it is Full or Light. */
    val kept = mutableStateOf(renderer.kept)

    private val regions = LinkedHashMap<String, FrostRegion>()

    init {
        renderer.onKept = { level -> main.post { kept.value = level } }
    }

    /** The keys of the surfaces the scene frosts under now. */
    val frosting: Set<String> get() = regions.keys.toSet()

    /** Places or removes one frosted surface over the scene, in window pixels. */
    fun frost(key: String, region: FrostRegion?) {
        if (region == null) { if (regions.remove(key) == null) return } else { if (regions[key] == region) return; regions[key] = region }
        renderer.setFrost(regions.values.toList())
    }

    fun release() {
        main.removeCallbacksAndMessages(null)
        renderer.release()
    }

    private companion object {
        /** The scene's data, which `generate-phone-scene.ts` writes from the desktop's. */
        const val CATALOG = "PhoneSceneData.generated.json"
    }
}

/**
 * Marks a floating surface the scene frosts under: its window bounds, corner radius, tint and base. The surface itself
 * then draws only its border, since a view cannot blur the SurfaceView's pixels behind it.
 */
fun Modifier.sceneFrost(host: CrewSceneHost, key: String, radius: Dp, tint: Color, base: Color, blur: Dp): Modifier = composed {
    val density = LocalDensity.current
    DisposableEffect(host, key) { onDispose { host.frost(key, null) } }
    onGloballyPositioned { coordinates ->
        val bounds = coordinates.boundsInWindow()
        val r = with(density) { radius.toPx() }
        host.frost(key, FrostRegion(
            bounds.left, bounds.top, bounds.width, bounds.height, minOf(r, bounds.width / 2, bounds.height / 2),
            tint.pen(), base.copy(alpha = 1f).pen(), with(density) { blur.toPx() },
        ))
    }
}

private fun Color.pen() = PenColor(red.toDouble(), green.toDouble(), blue.toDouble(), alpha.toDouble())
