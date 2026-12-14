package com.getinfinitary.app.scene

import android.graphics.Bitmap
import android.graphics.Canvas
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES30
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin

/**
 * The approved Android plan's crew scene part (INF-10376): the scene's render thread draws through the graphics chip's
 * OpenGL ES pen, and the Canvas pen is its reference; at Full and Light both agree on at least 99.5% of pixels within
 * 4/255 on every channel, as the iPhone's `ScenePenAgreementTests` requires of its Metal pen. Each frame draws the
 * shapes the scene's painters draw - discs and glows, rings, wires with round joints and caps, dashed orbits, convex
 * polygons, gradients, plus lighter's sum and the busy halo's blurred layer - through both pens and compares them.
 * The `scene-pen` part of the Android check (scripts/android-test-plan.ts).
 */
@RunWith(AndroidJUnit4::class)
class ScenePenAgreementTest {
    private lateinit var display: EGLDisplay
    private lateinit var context: EGLContext
    private lateinit var surface: EGLSurface
    private val gles = ScenePenGles()

    @Before
    fun startChip() {
        display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        check(EGL14.eglInitialize(display, IntArray(1), 0, IntArray(1), 0))
        val configs = arrayOfNulls<EGLConfig>(1)
        val count = IntArray(1)
        val wanted = intArrayOf(
            EGL14.EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
            EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_NONE,
        )
        check(EGL14.eglChooseConfig(display, wanted, 0, configs, 0, 1, count, 0) && count[0] > 0) { "No OpenGL ES 3 configuration" }
        context = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0)
        surface = EGL14.eglCreatePbufferSurface(display, configs[0], intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0)
        check(EGL14.eglMakeCurrent(display, surface, surface, context))
        gles.init()
    }

    @After
    fun stopChip() {
        gles.release()
        EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        EGL14.eglDestroySurface(display, surface)
        EGL14.eglDestroyContext(display, context)
    }

    // The scene's colours, from its dark palette: wire, accent, the warm halo and the background.
    private val wire = PenColor(0.72, 0.80, 0.95)
    private val accent = PenColor(0.36, 0.62, 1.0)
    private val warm = PenColor(1.0, 0.86, 0.62)
    private val ink = PenColor(0.06, 0.07, 0.10)

    @Test
    fun discsAndEllipsesDrawTheSameThroughBothPens() = both("discs") { pen ->
        for (i in 0 until 12) {
            val r = 2.0 + i * 3.5
            pen.fill(PenPath.circle(Pt(30.0 + (i % 4) * 75, 40.0 + (i / 4) * 90), r), Shading.Color(wire.opacity(0.25 + i * 0.06)))
        }
        pen.fill(PenPath.ellipse(Rect(20.0, 260.0, 120.0, 34.0)), Shading.Color(accent.opacity(0.8)))
        pen.fill(PenPath.ellipse(Rect(170.0, 230.0, 40.0, 70.0)), Shading.Color(warm))
    }

    @Test
    fun ringsDrawTheSameThroughBothPens() = both("rings") { pen ->
        for (i in 0 until 8) {
            pen.stroke(PenPath.circle(Pt(156.0, 156.0), 12.0 + i * 17), Shading.Color(wire.opacity(0.3 + i * 0.08)), 0.6 + i * 0.5)
        }
    }

    @Test
    fun wiresWithRoundJointsAndCapsDrawTheSameThroughBothPens() = both("wires") { pen ->
        val points = (0..9).map { Pt(30.0 + it * 27, 60.0 + if (it % 2 == 0) 0.0 else 50.0) }
        pen.stroke(PenPath().addLines(points), Shading.Color(wire.opacity(0.7)), StrokeStyle(2.5, LineCap.ROUND, LineJoin.ROUND))
        for ((i, cap) in LineCap.entries.withIndex()) {
            pen.stroke(PenPath.line(Pt(40.0, 160.0 + i * 30), Pt(270.0, 175.0 + i * 30)), Shading.Color(accent), StrokeStyle(6.0, cap))
        }
        // A solid's edges, as the first mate's wire draws them: short pieces at every angle, thin and translucent.
        for (k in 0 until 24) {
            val a = k * PI / 12
            pen.stroke(PenPath.line(Pt(156.0, 270.0), Pt(156.0 + 30 * cos(a), 270.0 + 30 * sin(a))), Shading.Color(warm.opacity(0.6)), StrokeStyle(1.4, LineCap.ROUND))
        }
        // A line of no length draws its round cap alone.
        pen.stroke(PenPath.line(Pt(290.0, 290.0), Pt(290.0, 290.0)), Shading.Color(wire), StrokeStyle(4.0, LineCap.ROUND))
    }

    @Test
    fun dashesDrawTheSameThroughBothPens() = both("dashes") { pen ->
        pen.stroke(PenPath.line(Pt(20.0, 30.0), Pt(290.0, 40.0)), Shading.Color(wire.opacity(0.5)), StrokeStyle(1.0, dash = listOf(3.0, 4.0)))
        val orbit = PenPath().addLines((0..96).map { val a = it * 2 * PI / 96; Pt(156 + 110 * cos(a), 170 + 60 * sin(a)) })
        pen.stroke(orbit, Shading.Color(accent.opacity(0.25)), StrokeStyle(1.0, dash = listOf(2.0, 3.0)))
        pen.stroke(PenPath().addArc(Pt(156.0, 170.0), 40.0, 0.0, 4.5, false), Shading.Color(wire), StrokeStyle(1.0, dash = listOf(5.0, 2.0), dashPhase = 1.5))
    }

    @Test
    fun polygonsDrawTheSameThroughBothPens() = both("polygons") { pen ->
        pen.fill(PenPath.rect(Rect(20.0, 20.0, 100.0, 60.0)), Shading.Color(accent.opacity(0.6)))
        pen.fill(PenPath().moveTo(Pt(200.0, 20.0)).lineTo(Pt(290.0, 110.0)).lineTo(Pt(170.0, 90.0)).close(), Shading.Color(warm))
        val hexagon = PenPath().addLines((0 until 6).map { val a = it * PI / 3 + 0.2; Pt(90 + 60 * cos(a), 210 + 60 * sin(a)) }).close()
        pen.fill(hexagon, Shading.Color(wire.opacity(0.5)))
        pen.fill(PenPath.roundedRect(Rect(180.0, 180.0, 100.0, 100.0), 10.0), Shading.Color(accent.opacity(0.35)))
    }

    @Test
    fun gradientsDrawTheSameThroughBothPens() = both("gradients") { pen ->
        val glow = PenGradient.colors(accent.opacity(0.6), accent.opacity(0.0))
        pen.fill(PenPath.circle(Pt(80.0, 80.0), 60.0), Shading.Radial(glow, Pt(80.0, 80.0), 0.0, 60.0))
        val globe = PenGradient.colors(wire.opacity(0.0), wire.opacity(0.4))
        pen.fill(PenPath.circle(Pt(230.0, 80.0), 60.0), Shading.Radial(globe, Pt(230.0, 80.0), 33.0, 60.0))
        val beam = PenGradient(listOf(PenGradient.Stop(warm, 0.0), PenGradient.Stop(accent.opacity(0.5), 0.4), PenGradient.Stop(wire.opacity(0.0), 1.0)))
        pen.fill(PenPath.rect(Rect(20.0, 170.0, 270.0, 50.0)), Shading.Linear(beam, Pt(20.0, 170.0), Pt(290.0, 220.0)))
        pen.stroke(PenPath.line(Pt(30.0, 260.0), Pt(280.0, 290.0)), Shading.Linear(PenGradient.colors(warm, wire.opacity(0.0)), Pt(30.0, 260.0), Pt(280.0, 290.0)), StrokeStyle(3.0, LineCap.ROUND))
    }

    @Test
    fun plusLighterAddsTheSameThroughBothPens() = both("additive") { pen ->
        pen.fill(PenPath.rect(Rect(0.0, 0.0, 312.0, 312.0)), Shading.Color(ink))
        val add = pen.copy().also { it.blend = PenBlend.ADDITIVE }
        for (i in 0 until 6) {
            val a = i * PI / 3
            add.fill(PenPath.circle(Pt(156 + 50 * cos(a), 156 + 50 * sin(a)), 70.0), Shading.Color(accent.opacity(0.3)))
        }
    }

    @Test
    fun theHaloLayerDrawsTheSameThroughBothPensAtFull() = halo(GlowQuality.FULL)

    @Test
    fun theHaloLayerDrawsTheSameThroughBothPensAtLight() = halo(GlowQuality.LIGHT)

    /**
     * The busy first mate's halo, as `PhoneCharacter`'s painter draws it: its wire summed with plus lighter into a
     * blurred layer 7 points wide at full heat, laid over the frame, inside a moved and scaled pen.
     */
    private fun halo(glow: GlowQuality) = both("halo-${glow.name.lowercase()}", glow) { pen ->
        pen.fill(PenPath.rect(Rect(0.0, 0.0, 312.0, 312.0)), Shading.Color(ink))
        val moved = pen.copy()
        moved.translateBy(16.0, 16.0)
        moved.scaleBy(1.0, 1.0)
        for ((radius, heat) in listOf(7.0 to 0.9, 3.0 to 0.5)) {
            moved.blurredLayer(Rect(0.0, 0.0, 280.0, 280.0), radius, heat) { mask ->
                mask.blend = PenBlend.ADDITIVE
                for (k in 0 until 18) {
                    val a = k * PI / 9
                    mask.stroke(PenPath.line(Pt(140.0, 140.0), Pt(140 + 80 * cos(a), 140 + 80 * sin(a))), Shading.Color(warm.opacity(0.8)), StrokeStyle(1.4, LineCap.ROUND))
                }
                mask.stroke(PenPath.circle(Pt(140.0, 140.0), 80.0), Shading.Color(warm), 2.0)
            }
        }
        moved.stroke(PenPath.circle(Pt(140.0, 140.0), 80.0), Shading.Color(wire), 1.4)
    }

    /** Draws `body` through both pens at three pixels per point over 312 points square and compares the pictures. */
    private fun both(name: String, glow: GlowQuality = GlowQuality.FULL, body: (ScenePen) -> Unit) {
        val width = (SIZE * SCALE).toInt(); val height = width

        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        body(ScenePen(Canvas(bitmap), SCALE, glow))
        val expectedBuffer = ByteBuffer.allocate(width * height * 4)
        bitmap.copyPixelsToBuffer(expectedBuffer)
        val expected = expectedBuffer.array()

        val batch = PenBatch()
        batch.reset(width, height, SCALE, glow)
        body(ScenePen(batch))
        val drawn = chip(name, batch, width, height)

        var agreeing = 0; var worst = 0; var painted = 0
        for (pixel in 0 until width * height) {
            var difference = 0
            for (channel in 0 until 4) {
                difference = max(difference, abs((expected[pixel * 4 + channel].toInt() and 0xff) - (drawn[pixel * 4 + channel].toInt() and 0xff)))
            }
            if (difference <= WITHIN) agreeing++
            worst = max(worst, difference)
            if (expected[pixel * 4 + 3].toInt() != 0) painted++
        }
        val share = agreeing.toDouble() / (width * height)
        Log.i("PEN_AGREEMENT", "$name agreeing=${"%.5f".format(share)} worst=$worst painted=$painted instances=${batch.target(0).count}")
        if (share < AGREEING) keep(name, width, height, expected, drawn)
        assertTrue("$name: the frame drew something to compare", painted > 0)
        assertTrue("$name: $agreeing of ${width * height} pixels agree within $WITHIN/255; worst $worst/255", share >= AGREEING)
    }

    /** Draws `batch` through the chip pen into a texture of its frame's size and reads it back, top row first. */
    private fun chip(name: String, batch: PenBatch, width: Int, height: Int, frost: List<FrostRegion> = emptyList()): ByteArray {
        val ids = IntArray(1)
        GLES30.glGenFramebuffers(1, ids, 0); val framebuffer = ids[0]
        GLES30.glGenTextures(1, ids, 0); val texture = ids[0]
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, texture)
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8, width, height, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, framebuffer)
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, texture, 0)
        gles.draw(batch, null, framebuffer, frost)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, framebuffer)
        val drawn = gles.readPixels(width, height)
        val error = GLES30.glGetError()
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        GLES30.glDeleteFramebuffers(1, intArrayOf(framebuffer), 0)
        GLES30.glDeleteTextures(1, intArrayOf(texture), 0)
        assertTrue("$name: OpenGL ES failed the frame (0x${Integer.toHexString(error)})", error == GLES30.GL_NO_ERROR)
        return drawn
    }

    /**
     * The approved Android plan's frosted surfaces (INF-10376): a floating surface over the scene, such as the settings
     * button, shows the scene under it blurred and tinted inside its rounded rectangle, and leaves every pixel outside
     * that rectangle as the scene drew it. The scene is a sharp checkerboard, so a blur leaves the inside one even
     * colour: the checkerboard's mean with the tint laid over it.
     */
    @Test
    fun aFrostedSurfaceBlursAndTintsTheSceneOnlyInsideItsRoundedRectangle() {
        val width = (SIZE * SCALE).toInt(); val height = width
        val batch = PenBatch()
        batch.reset(width, height, SCALE, GlowQuality.FULL)
        val pen = ScenePen(batch)
        pen.fill(PenPath.rect(Rect(0.0, 0.0, SIZE, SIZE)), Shading.Color(ink))
        for (row in 0 until 39) for (column in 0 until 39) {
            if ((row + column) % 2 == 0) pen.fill(PenPath.rect(Rect(column * 8.0, row * 8.0, 8.0, 8.0)), Shading.Color(wire))
        }
        val plain = chip("frost-plain", batch, width, height)
        // Haze's 24dp blur radius at three pixels per point, and a white tint at 30% over the scene's dark base.
        val tint = PenColor(1.0, 1.0, 1.0, 0.3)
        val region = FrostRegion(left = 180f, top = 240f, width = 420f, height = 210f, radius = 60f, tint = tint, base = ink, sigma = 72f)
        val frosted = chip("frost", batch, width, height, listOf(region))

        // The checkerboard's mean, in the frame's own encoded bytes, with the tint over it.
        fun byte(v: Double) = (v * 255 + 0.5).toInt()
        val expected = intArrayOf(
            byte(tint.alpha + (1 - tint.alpha) * (wire.red + ink.red) / 2),
            byte(tint.alpha + (1 - tint.alpha) * (wire.green + ink.green) / 2),
            byte(tint.alpha + (1 - tint.alpha) * (wire.blue + ink.blue) / 2),
        )
        var outside = 0; var outsideChanged = 0; var inside = 0; var insideOff = 0; var worstInside = 0
        for (y in 0 until height) for (x in 0 until width) {
            val half = floatArrayOf(region.width / 2, region.height / 2)
            val qx = abs(x + 0.5f - (region.left + half[0])) - (half[0] - region.radius)
            val qy = abs(y + 0.5f - (region.top + half[1])) - (half[1] - region.radius)
            val d = kotlin.math.hypot(max(qx, 0f), max(qy, 0f)) + kotlin.math.min(max(qx, qy), 0f) - region.radius
            val at = (y * width + x) * 4
            if (d >= 1f) {
                outside++
                if ((0 until 4).any { frosted[at + it] != plain[at + it] }) outsideChanged++
            } else if (d <= -2f) {
                inside++
                var off = 0
                for (channel in 0 until 3) off = max(off, abs((frosted[at + channel].toInt() and 0xff) - expected[channel]))
                if ((frosted[at + 3].toInt() and 0xff) != 255) off = max(off, 255 - (frosted[at + 3].toInt() and 0xff))
                worstInside = max(worstInside, off)
                if (off > FROST_WITHIN) insideOff++
            }
        }
        Log.i("PEN_AGREEMENT", "frost outside=$outside changed=$outsideChanged inside=$inside off=$insideOff worst=$worstInside")
        if (outsideChanged > 0 || insideOff > 0) keep("frost", width, height, plain, frosted)
        assertTrue("frost: $outsideChanged of $outside pixels outside the rounded rectangle changed", outsideChanged == 0)
        assertTrue("frost: $insideOff of $inside pixels inside are not the tinted blur; worst $worstInside/255", insideOff == 0)
    }

    /** Keeps both pictures of a frame that disagrees in the app's files, for a person to compare. */
    private fun keep(name: String, width: Int, height: Int, expected: ByteArray, drawn: ByteArray) {
        val folder = InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir("pen-agreement") ?: return
        for ((label, bytes) in listOf("canvas" to expected, "chip" to drawn)) {
            val picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            picture.copyPixelsFromBuffer(ByteBuffer.wrap(bytes))
            File(folder, "pen-$name-$label.png").outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    private companion object {
        /** The plan's tolerance: the share of pixels, and the difference each may have. */
        const val AGREEING = 0.995
        const val WITHIN = 4
        const val SCALE = 3.0
        const val SIZE = 312.0
        const val EGL_OPENGL_ES3_BIT = 0x40

        /** How far a frosted pixel may sit from the checkerboard's tinted mean: the blur's leftover ripple and 8-bit steps. */
        const val FROST_WITHIN = 6
    }
}
