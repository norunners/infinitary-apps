package com.getinfinitary.app.scene

import android.graphics.PixelFormat
import android.graphics.Rect
import android.hardware.HardwareBuffer
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.view.Surface
import android.view.SurfaceHolder
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Collections

/**
 * The approved Android plan's crew scene part (INF-10376): the scene draws on its own render thread with its own
 * Choreographer clock, never the main thread, so a stalled main thread never holds the motion. The renderer draws into
 * an offscreen surface while the main thread sleeps for two seconds; every frame is painted on the render thread and
 * the frames keep coming through the stall at no less than half the slowest moving level's rate.
 */
@RunWith(AndroidJUnit4::class)
class SceneRendererThreadTest {
    @Test
    fun theSceneKeepsDrawingOffTheMainThreadWhileTheMainThreadStalls() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val frames = Collections.synchronizedList(mutableListOf<Pair<Long, String>>())
        val painter = SceneRenderer.ScenePainter { _, _, _, _ ->
            frames += SystemClock.uptimeMillis() to Thread.currentThread().name
            true
        }
        val store = object : SceneRenderer.LevelStore {
            override fun load(): SceneLevel? = null
            override fun save(level: SceneLevel) {}
        }
        val drain = HandlerThread("offscreen-drain").apply { start() }
        val reader = ImageReader.newInstance(WIDTH, HEIGHT, PixelFormat.RGBA_8888, 3, HardwareBuffer.USAGE_GPU_COLOR_OUTPUT)
        // The renderer swaps into this reader; each image is let go at once so a swap never waits for a free buffer.
        reader.setOnImageAvailableListener({ it.acquireLatestImage()?.close() }, Handler(drain.looper))
        val holder = OffscreenHolder(reader.surface)
        val renderer = SceneRenderer(context, painter, store)
        try {
            renderer.setTopRate(60f)
            renderer.surfaceCreated(holder)
            renderer.surfaceChanged(holder, PixelFormat.RGBA_8888, WIDTH, HEIGHT)
            waitFor { frames.size >= WARM_FRAMES }

            var stallStart = 0L
            var stallEnd = 0L
            instrumentation.runOnMainSync {
                stallStart = SystemClock.uptimeMillis()
                Thread.sleep(STALL_MILLIS)
                stallEnd = SystemClock.uptimeMillis()
            }
            val during = synchronized(frames) { frames.filter { it.first in stallStart..stallEnd } }
            val threads = synchronized(frames) { frames.map { it.second }.toSet() }

            assertEquals(setOf("crew-scene-render"), threads)
            // The slowest moving level, Lean, draws 30 frames a second: 60 over the stall, so 30 leaves room for a busy emulator.
            assertTrue("only ${during.size} frames drew while the main thread slept", during.size >= 30)
        } finally {
            renderer.surfaceDestroyed(holder)
            renderer.release()
            reader.close()
            drain.quitSafely()
        }
    }

    private fun waitFor(condition: () -> Boolean) {
        val until = SystemClock.uptimeMillis() + 10_000
        while (!condition()) {
            check(SystemClock.uptimeMillis() < until) { "the scene drew no frames" }
            Thread.sleep(20)
        }
    }

    /** The one part of a SurfaceHolder the renderer reads: its surface. */
    private class OffscreenHolder(private val surface: Surface) : SurfaceHolder {
        override fun getSurface(): Surface = surface
        override fun addCallback(callback: SurfaceHolder.Callback?) {}
        override fun removeCallback(callback: SurfaceHolder.Callback?) {}
        override fun isCreating(): Boolean = false
        @Deprecated("Deprecated in Java") override fun setType(type: Int) {}
        override fun setFixedSize(width: Int, height: Int) {}
        override fun setSizeFromLayout() {}
        override fun setFormat(format: Int) {}
        override fun setKeepScreenOn(screenOn: Boolean) {}
        override fun lockCanvas(): android.graphics.Canvas? = null
        override fun lockCanvas(dirty: Rect?): android.graphics.Canvas? = null
        override fun unlockCanvasAndPost(canvas: android.graphics.Canvas?) {}
        override fun getSurfaceFrame(): Rect = Rect(0, 0, WIDTH, HEIGHT)
    }

    private companion object {
        const val WIDTH = 360
        const val HEIGHT = 640
        const val WARM_FRAMES = 10
        const val STALL_MILLIS = 2_000L
    }
}
