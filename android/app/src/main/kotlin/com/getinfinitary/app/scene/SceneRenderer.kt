package com.getinfinitary.app.scene

import android.animation.ValueAnimator
import android.content.Context
import android.hardware.display.DisplayManager
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES30
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.PerformanceHintManager
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.os.Trace
import android.util.Log
import android.view.Choreographer
import android.view.Display
import android.view.Surface
import android.view.SurfaceHolder

/**
 * The crew scene's renderer, as the iPhone's `PhoneSceneRenderer`: it draws on a thread of its own, paced by that
 * thread's own Choreographer, so work on the main thread - a board read, a card's web view, Compose's layout - never
 * holds the motion. The main thread only hands it what to draw when that changes. Each frame the painters record into
 * a `PenBatch`, which `ScenePenGles` draws into the SurfaceView's EGL surface.
 *
 * The quality level comes from `SceneGovernor`: the renderer reports late frames, thermal headroom, Battery Saver, the
 * animator duration scale and whether the scene is on screen, asks the display for the level's rate with
 * `Surface.setFrameRate`, skips vsyncs to keep it where the display does not follow, and tells an ADPF hint session
 * how long each frame's work took.
 */
class SceneRenderer(
    context: Context,
    /** Paints one frame. Called on the render thread only. */
    private val painter: ScenePainter,
    /** Where the last steady level is kept, so a relaunch starts there. */
    private val store: LevelStore,
    /** Hears each level the scene settles at: held for the calm period, once per change. */
    private val onSettled: (SceneLevel) -> Unit = {},
) : SurfaceHolder.Callback {
    fun interface ScenePainter {
        /**
         * Paints the scene into `pen`, in points from the surface's top left. `now` is the scene's clock in seconds,
         * which stops while the scene is still; `lightElapsed` is real time since the last frame, for eases that run
         * even while the clock stands.
         */
        fun paint(pen: ScenePen, now: Double, still: Boolean, lightElapsed: Double): Boolean
    }

    interface LevelStore {
        fun load(): SceneLevel?
        fun save(level: SceneLevel)
    }

    private val appContext = context.applicationContext
    private val power = appContext.getSystemService(PowerManager::class.java)
    private val displays = appContext.getSystemService(DisplayManager::class.java)
    private val thread = HandlerThread("crew-scene-render", Process.THREAD_PRIORITY_DISPLAY).apply { start() }
    private val handler = Handler(thread.looper)

    // The render thread's own, from here down to the lock-guarded fields.
    private val governor = SceneGovernor(store.load() ?: SceneLevel.FULL, now = seconds())
    private var choreographer: Choreographer? = null
    private var egl: Egl? = null
    private var gles: ScenePenGles? = null
    private val batch = PenBatch()
    private var width = 0
    private var height = 0
    private var scale = 1.0
    private var topRate = 60f
    private var votedRate = -1f
    /** The interval the display delivers frames at now, from its current mode; read once a second. */
    private var deliveredNanos = 0L
    private var lastDrawnNanos = 0L
    private var lastLightNanos = 0L
    private var clock = 0.0
    private var lastClockNanos = 0L
    private var scheduled = false
    private var settledReported: SceneLevel? = null
    private var lastReadingNanos = 0L
    private var hint: Any? = null
    private var hintTarget = 0L
    private var moving = false
    private var renderTid = 0

    // Written on the main thread, read on the render thread.
    @Volatile private var background = SceneBackground(0.0, 0.0, 0.0)
    @Volatile private var visible = true
    @Volatile private var running = true
    @Volatile private var frost: List<FrostRegion> = emptyList()

    /** The level the scene draws at now. */
    @Volatile var level: SceneLevel = governor.level
        private set

    /** The level the scene keeps while it moves, Still aside; the frost holds only while it is Full or Light. */
    @Volatile var kept: SceneLevel = governor.kept
        private set

    /** Hears every change of the kept level, on the render thread. */
    @Volatile var onKept: (SceneLevel) -> Unit = {}

    init {
        handler.post {
            renderTid = Process.myTid()
            choreographer = Choreographer.getInstance()
        }
    }

    data class SceneBackground(val red: Double, val green: Double, val blue: Double)

    // main thread

    /** The colour the scene clears to, opaque, since the surface sits behind the window. */
    fun setBackground(color: SceneBackground) { background = color; wake() }

    /** Whether the scene is on screen and the app in front; a hidden scene draws one settled frame and stops. */
    fun setVisible(value: Boolean) { visible = value; wake() }

    /** Whether the scene's clock advances: a stopped clock leaves the scene standing where it is. */
    fun setRunning(value: Boolean) { running = value; wake() }

    /** The display's top refresh rate, read from its modes. */
    fun setTopRate(rate: Float) { handler.post { topRate = rate.coerceAtLeast(1f); votedRate = -1f; schedule() } }

    /**
     * The floating surfaces over the scene, in window pixels. A view cannot blur a SurfaceView's pixels, so the scene
     * frosts under them itself, and only at Full or Light: the same levels Home keeps its frost at elsewhere.
     */
    fun setFrost(regions: List<FrostRegion>) { if (regions != frost) { frost = regions; wake() } }

    /** Asks for a frame after something the painter reads has changed. */
    fun wake() { handler.post { schedule() } }

    override fun surfaceCreated(holder: SurfaceHolder) {
        val surface = holder.surface
        handler.post { attach(surface) }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        handler.post {
            this.width = width; this.height = height
            scale = appContext.resources.displayMetrics.density.toDouble()
            schedule()
        }
    }

    /** Waits for the render thread to let go of the surface: Android takes it back as this call returns. */
    override fun surfaceDestroyed(holder: SurfaceHolder) {
        val done = java.util.concurrent.CountDownLatch(1)
        handler.post { detach(); done.countDown() }
        done.await(2, java.util.concurrent.TimeUnit.SECONDS)
    }

    /** Ends the render thread; the renderer draws nothing more. */
    fun release() {
        handler.post {
            detach()
            gles?.release(); gles = null
            egl?.release(); egl = null
            (hint as? AutoCloseable)?.close(); hint = null
            thread.quitSafely()
        }
    }

    // render thread

    private fun attach(surface: Surface) {
        val e = egl ?: Egl().also { egl = it }
        e.attach(surface)
        if (gles == null) gles = ScenePenGles().also { it.init() }
        votedRate = -1f
        attachedNanos = System.nanoTime()
        this.surface = surface
        schedule()
    }

    private var surface: Surface? = null
    private var attachedNanos = 0L

    private fun detach() {
        egl?.detach()
        surface = null
        scheduled = false
        lastDrawnNanos = 0L
    }

    private fun schedule() {
        if (scheduled || surface == null) return
        scheduled = true
        choreographer?.postFrameCallback(frameCallback)
    }

    private val frameCallback = Choreographer.FrameCallback { frameNanos -> frame(frameNanos) }

    private fun frame(frameNanos: Long) {
        scheduled = false
        val surface = surface ?: return
        read(frameNanos)
        val drawn = governor.level
        level = drawn
        if (governor.kept != kept) { kept = governor.kept; onKept(kept) }
        vote(surface, drawn)
        val still = drawn == SceneLevel.STILL
        val interval = if (still) 0L else (1_000_000_000L / drawn.rate(topRate)).toLong()
        // The display may stay faster than the level asks; a frame then waits for its own slot.
        if (!still && lastDrawnNanos != 0L && frameNanos - lastDrawnNanos < interval - SLACK_NANOS) {
            schedule()
            return
        }
        val gap = if (lastDrawnNanos == 0L) 0L else frameNanos - lastDrawnNanos
        val started = SystemClock.elapsedRealtimeNanos()
        // The frame-timing journeys read this section (benchmark/HomeBenchmarks.kt): Compose's frame metrics miss this thread.
        Trace.beginSection(TRACE_FRAME)
        val ticking = running && !still
        if (ticking) {
            if (lastClockNanos != 0L) clock += (frameNanos - lastClockNanos).coerceAtLeast(0L) / 1e9
            lastClockNanos = frameNanos
        } else {
            lastClockNanos = 0L
        }
        val lightElapsed = if (lastLightNanos == 0L) 0.0 else (frameNanos - lastLightNanos).coerceAtLeast(0L) / 1e9
        lastLightNanos = frameNanos
        moving = try { draw(still, lightElapsed) } finally { Trace.endSection() }
        val work = SystemClock.elapsedRealtimeNanos() - started
        report(work, FrameSlot.of(interval, deliveredNanos))
        if (!still) {
            // The first frames after the surface arrives build the pen's programs and textures: they are never counted late.
            val warming = frameNanos - attachedNanos < WARM_UP_NANOS
            val late = !warming && FrameSlot.late(work, gap, interval, deliveredNanos)
            governor.frame(seconds(), late)
            lastDrawnNanos = frameNanos
        } else {
            lastDrawnNanos = 0L
        }
        settle()
        if (ticking || moving) {
            schedule()
        } else {
            lastLightNanos = 0L
            // A scene that rested is not late when it moves again: the next frame starts a new gap.
            lastDrawnNanos = 0L
            // A still scene on screen looks again each second, so animations turned back on bring the motion back.
            if (still && visible) lookAgainLater()
        }
    }

    /** Draws again only when animations came back on; a still scene otherwise keeps its one settled frame. */
    private val stillCheck: Runnable = Runnable {
        if (ValueAnimator.areAnimatorsEnabled() && visible) { lastReadingNanos = 0L; schedule() }
        else if (visible && surface != null) lookAgainLater()
    }

    /** One look a second at most: every wake of a still scene draws a frame that asks again, so the earlier ask goes. */
    private fun lookAgainLater() {
        handler.removeCallbacks(stillCheck)
        handler.postDelayed(stillCheck, 1000)
    }

    private fun draw(still: Boolean, lightElapsed: Double): Boolean {
        val e = egl ?: return false
        val g = gles ?: return false
        if (width <= 0 || height <= 0 || !e.current()) return false
        batch.reset(width, height, scale, level.glow)
        val pen = ScenePen(batch)
        val moving = painter.paint(pen, if (still) 0.0 else clock, still, lightElapsed)
        val b = background
        GLES30.glViewport(0, 0, width, height)
        val frosted = if (kept.frosts) frost else emptyList()
        g.draw(batch, PenColor(b.red, b.green, b.blue, 1.0), frost = frosted)
        e.swap()
        return moving
    }

    /** Reads what the phone says about heat, power and animation, at most once a second. */
    private fun read(frameNanos: Long) {
        governor.visible = visible
        if (lastReadingNanos != 0L && frameNanos - lastReadingNanos < 1_000_000_000L) return
        lastReadingNanos = frameNanos
        governor.batterySaver = power.isPowerSaveMode
        governor.animatorsOn = ValueAnimator.areAnimatorsEnabled()
        displays.getDisplay(Display.DEFAULT_DISPLAY)?.refreshRate?.takeIf { it > 0f }?.let { deliveredNanos = (1e9 / it).toLong() }
        val now = seconds()
        // A phone whose thermal service gives no forecast answers NaN; its status still tells heat, so the scene steps
        // down there too.
        val forecast = if (Build.VERSION.SDK_INT >= 30) power.getThermalHeadroom(HEADROOM_FORECAST_SECONDS) else Float.NaN
        val headroom = if (forecast.isNaN()) SceneGovernor.headroomOfStatus(power.currentThermalStatus) else forecast.toDouble()
        governor.headroom(now, headroom)
    }

    private fun vote(surface: Surface, level: SceneLevel) {
        val rate = level.rate(topRate)
        if (rate == votedRate || Build.VERSION.SDK_INT < 30) return
        votedRate = rate
        runCatching { surface.setFrameRate(rate, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT) }
        Log.i(TAG, "level ${level.wire} asks ${rate} Hz on ${Thread.currentThread().name}")
    }

    /** Reports the frame's work to the ADPF hint session, made on first use with this thread's id. */
    private fun report(work: Long, interval: Long) {
        if (Build.VERSION.SDK_INT < 31 || interval <= 0) return
        val manager = appContext.getSystemService(PerformanceHintManager::class.java) ?: return
        var session = hint as? PerformanceHintManager.Session
        if (session == null) {
            session = manager.createHintSession(intArrayOf(renderTid), interval) ?: return
            hint = session; hintTarget = interval
            Log.i(TAG, "hint session targets ${interval / 1000} us")
        } else if (hintTarget != interval) {
            session.updateTargetWorkDuration(interval); hintTarget = interval
        }
        session.reportActualWorkDuration(work.coerceAtLeast(1L))
    }

    /** Keeps and reports the steady level once it has held for the calm period. */
    private fun settle() {
        val settled = governor.settled ?: return
        if (settled == settledReported) return
        settledReported = settled
        store.save(settled)
        Log.i(TAG, "settled at ${settled.wire}")
        onSettled(settled)
    }

    private fun seconds() = SystemClock.elapsedRealtime() / 1000.0

    /** The scene's EGL display, its OpenGL ES 3 context and the window surface it draws into. */
    private class Egl {
        val display: EGLDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        val config: EGLConfig
        val context: EGLContext
        var window: EGLSurface = EGL14.EGL_NO_SURFACE

        init {
            check(EGL14.eglInitialize(display, IntArray(1), 0, IntArray(1), 0))
            val configs = arrayOfNulls<EGLConfig>(1)
            val count = IntArray(1)
            val wanted = intArrayOf(
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_RENDERABLE_TYPE, EGLExt.EGL_OPENGL_ES3_BIT_KHR, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
                EGL14.EGL_NONE,
            )
            check(EGL14.eglChooseConfig(display, wanted, 0, configs, 0, 1, count, 0) && count[0] > 0)
            config = configs[0]!!
            context = EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0)
            check(context != EGL14.EGL_NO_CONTEXT)
            // A context with no surface is current with none, so the pen's programs build before the first window.
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, context)
        }

        fun attach(surface: Surface) {
            detach()
            window = EGL14.eglCreateWindowSurface(display, config, surface, intArrayOf(EGL14.EGL_NONE), 0)
        }

        fun current(): Boolean = window != EGL14.EGL_NO_SURFACE && EGL14.eglMakeCurrent(display, window, window, context)

        fun swap() { EGL14.eglSwapBuffers(display, window) }

        fun detach() {
            if (window == EGL14.EGL_NO_SURFACE) return
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, context)
            EGL14.eglDestroySurface(display, window)
            window = EGL14.EGL_NO_SURFACE
        }

        fun release() {
            detach()
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
            EGL14.eglDestroyContext(display, context)
            // The display stays initialized: PhoneGpu shares it.
        }
    }

    companion object {
        const val TAG = "CrewScene"
        const val TRACE_FRAME = "CrewScene#frame"
        /** How far ahead the thermal forecast looks, the next few frames' worth of a second. */
        private const val HEADROOM_FORECAST_SECONDS = 1
        /** A vsync this close to a frame's slot counts as reaching it, so 60 Hz on a 120 Hz display takes every other. */
        private const val SLACK_NANOS = 2_000_000L
        /** How long after the surface arrives frames are not judged, while the pen builds its programs and textures. */
        private const val WARM_UP_NANOS = 1_000_000_000L
    }
}
