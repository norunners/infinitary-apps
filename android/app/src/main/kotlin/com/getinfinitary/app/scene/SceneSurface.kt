package com.getinfinitary.app.scene

import android.content.Context
import android.view.SurfaceView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver

/** The last steady level, kept in the app's own preferences so a relaunch starts there. */
class PreferencesLevelStore(context: Context) : SceneRenderer.LevelStore {
    private val prefs = context.applicationContext.getSharedPreferences("crew-scene", Context.MODE_PRIVATE)
    override fun load(): SceneLevel? = SceneLevel.steady(prefs.getString(KEY, null))
    override fun save(level: SceneLevel) { prefs.edit().putString(KEY, level.wire).apply() }

    private companion object {
        const val KEY = "steady-level"
    }
}

/**
 * The scene's surface: a SurfaceView the renderer's thread fills. It sits behind the window, so whatever Compose draws
 * over it must leave it uncovered where the scene shows. The app in the background is Still: the lifecycle's stop hides
 * the scene and its start shows it again.
 */
@Composable
fun SceneSurface(renderer: SceneRenderer, modifier: Modifier = Modifier) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, renderer) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> renderer.setVisible(true)
                Lifecycle.Event.ON_STOP -> renderer.setVisible(false)
                else -> {}
            }
        }
        lifecycle.addObserver(observer)
        renderer.setVisible(lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED))
        onDispose {
            lifecycle.removeObserver(observer)
            renderer.setVisible(false)
        }
    }
    AndroidView(
        factory = { context ->
            SurfaceView(context).apply {
                holder.addCallback(renderer)
                // The display's top rate, at most what the scene ever asks for. The view knows its display only once
                // it is in a window: a context that is not a window's throws when asked for one.
                addOnAttachStateChangeListener(object : android.view.View.OnAttachStateChangeListener {
                    override fun onViewAttachedToWindow(view: android.view.View) {
                        val modes = view.display?.supportedModes.orEmpty()
                        renderer.setTopRate(modes.maxOfOrNull { it.refreshRate }?.coerceAtMost(SceneLevel.MAX_RATE) ?: 60f)
                    }
                    override fun onViewDetachedFromWindow(view: android.view.View) {}
                })
                importantForAccessibility = android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
        },
        modifier = modifier,
    )
}
