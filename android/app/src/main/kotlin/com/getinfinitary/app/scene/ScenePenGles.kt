package com.getinfinitary.app.scene

import android.opengl.GLES30
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * A frosted surface floating over the scene, such as the settings button: the scene under its rounded rectangle is
 * blurred by `sigma`, laid over `base` where the scene is clear, and tinted by `tint`. Every length is in the window's
 * pixels, measured from its top left; `tint` is straight colour with alpha and `base` is opaque.
 */
data class FrostRegion(
    val left: Float,
    val top: Float,
    val width: Float,
    val height: Float,
    val radius: Float,
    val tint: PenColor,
    val base: PenColor,
    val sigma: Float,
)

/**
 * Draws a finished `PenBatch` on the graphics chip with OpenGL ES 3.0, as the iPhone's `ScenePenGPU` draws it with
 * Metal. Each blurred layer is drawn into a small texture, blurred with three box passes each way and laid over its
 * target; the frame itself is drawn into the bound framebuffer in the order the painters drew. Colours stay
 * sRGB-encoded and premultiplied, as the Canvas pen paints them, so the two pens blend alike.
 *
 * Every call runs on the thread whose EGL context (OpenGL ES 3.0) is current; nothing here touches another thread.
 */
class ScenePenGles {
    private var shapes = 0
    private var layers = 0
    private var blur = 0
    private var vertexArray = 0
    private var instanceBuffer = 0
    private var pointsTexture = 0
    private var pointsRows = 0
    private var profileTexture = 0
    private var framebuffer = 0
    private var frostDown = 0
    private var frost = 0

    /** The frame drawn offscreen while frost reads it, kept while the window keeps its size. */
    private var frameFramebuffer = 0
    private var frameTexture = 0
    private var frameWidth = 0
    private var frameHeight = 0

    /** A frosted region's quarter-size scene and the scratch its blur passes alternate with, kept while they fit. */
    private val frostTextures = IntArray(2)
    private var frostWidth = 0
    private var frostHeight = 0

    /** Two textures per layer, the layer and the scratch its blur passes alternate with, kept while they fit. */
    private val layerTextures = ArrayList<IntArray>()
    private val layerSizes = ArrayList<IntArray>()

    private var upload: FloatBuffer = floatBuffer(PenBatch.FLOATS * 256)
    private var pointsUpload: FloatBuffer = floatBuffer(POINTS_WIDE * 2)
    private val offsets = IntArray(64)

    private class Locations(program: Int) {
        val viewport = GLES30.glGetUniformLocation(program, "uViewport")
        val flip = GLES30.glGetUniformLocation(program, "uFlip")
        val points = GLES30.glGetUniformLocation(program, "uPoints")
        val profile = GLES30.glGetUniformLocation(program, "uProfile")
        val layer = GLES30.glGetUniformLocation(program, "uLayer")
        val source = GLES30.glGetUniformLocation(program, "uSource")
        val size = GLES30.glGetUniformLocation(program, "uSize")
        val step = GLES30.glGetUniformLocation(program, "uStep")
        val reach = GLES30.glGetUniformLocation(program, "uReach")
    }

    private lateinit var shapeAt: Locations
    private lateinit var layerAt: Locations
    private lateinit var blurAt: Locations

    /** Compiles the shaders and makes the buffers; throws when the driver refuses them. */
    fun init() {
        shapes = program(ScenePenShaders.vertex, ScenePenShaders.fragment)
        layers = program(ScenePenShaders.vertex, ScenePenShaders.layerFragment)
        blur = program(ScenePenShaders.blurVertex, ScenePenShaders.blurFragment)
        frostDown = program(ScenePenShaders.blurVertex, ScenePenShaders.frostDownFragment)
        frost = program(ScenePenShaders.frostVertex, ScenePenShaders.frostFragment)
        shapeAt = Locations(shapes); layerAt = Locations(layers); blurAt = Locations(blur)
        val ids = IntArray(4)
        GLES30.glGenVertexArrays(1, ids, 0); vertexArray = ids[0]
        GLES30.glGenBuffers(1, ids, 0); instanceBuffer = ids[0]
        GLES30.glGenFramebuffers(1, ids, 0); framebuffer = ids[0]
        GLES30.glGenTextures(2, ids, 0); pointsTexture = ids[0]; profileTexture = ids[1]
        GLES30.glBindVertexArray(vertexArray)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, instanceBuffer)
        for (index in ScenePenShaders.attributes.indices) {
            GLES30.glEnableVertexAttribArray(index)
            GLES30.glVertexAttribDivisor(index, 1)
        }
        GLES30.glBindVertexArray(0)
        texture(pointsTexture, GLES30.GL_NEAREST)
        texture(profileTexture, GLES30.GL_LINEAR)
        // The Lean glow's pre-drawn profile: the share of a Gaussian lying past an edge, from four spreads outside it
        // to four inside, which each shape's edge reads instead of its one-pixel coverage.
        val profile = ByteBuffer.allocateDirect(PROFILE_SIZE)
        for (i in 0 until PROFILE_SIZE) {
            val s = (i.toDouble() / (PROFILE_SIZE - 1) - 0.5) * 8
            profile.put((gaussianShare(s) * 255 + 0.5).toInt().coerceIn(0, 255).toByte())
        }
        profile.flip()
        GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 1)
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_R8, PROFILE_SIZE, 1, 0, GLES30.GL_RED, GLES30.GL_UNSIGNED_BYTE, profile)
        checkError("init")
    }

    /**
     * Draws `batch` into `target` (0 for the window surface), whose size is the batch's frame, first clearing it to
     * `clear` (straight colour, premultiplied here) or to transparent. With `frost`, the frame is drawn offscreen and
     * copied to `target`, then each region is frosted from it; without, the frame goes straight to `target`.
     */
    fun draw(batch: PenBatch, clear: PenColor? = null, target: Int = 0, frost: List<FrostRegion> = emptyList()) {
        val count = batch.targetCount
        // Every target's instances go in one buffer; each target's draws start at its own offset.
        var total = 0
        val offsets = if (count <= this.offsets.size) this.offsets else IntArray(count)
        for (index in 0 until count) { offsets[index] = total; total += batch.target(index).count }
        if (upload.capacity() < max(1, total) * PenBatch.FLOATS) upload = floatBuffer(max(1, total) * PenBatch.FLOATS * 3 / 2)
        upload.clear()
        for (index in 0 until count) {
            val t = batch.target(index)
            upload.put(t.data, 0, t.count * PenBatch.FLOATS)
        }
        // Each layer's quad reads only the part of its texture the layer drew.
        for (index in 1 until count) layerTexture(index - 1, batch.target(index).width, batch.target(index).height)
        for (index in 0 until count) {
            val t = batch.target(index)
            for (run in 0 until t.runCount) {
                val start = t.runStart(run)
                if (t.kind(start) != PenBatch.KIND_LAYER) continue
                val at = (offsets[index] + start) * PenBatch.FLOATS
                val layer = t.data[start * PenBatch.FLOATS + 10].toInt()
                val size = layerSizes[layer - 1]
                upload.put(at + 8, batch.target(layer).width.toFloat() / size[0])
                upload.put(at + 9, batch.target(layer).height.toFloat() / size[1])
            }
        }
        upload.position(0); upload.limit(total * PenBatch.FLOATS)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, instanceBuffer)
        // A new store each frame lets the driver keep drawing the last frame's while this one uploads.
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, max(1, total) * PenBatch.FLOATS * 4, if (total > 0) upload else null, GLES30.GL_STREAM_DRAW)
        uploadPoints(batch)

        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glDisable(GLES30.GL_SCISSOR_TEST)
        GLES30.glDisable(GLES30.GL_CULL_FACE)
        GLES30.glBindVertexArray(vertexArray)
        // Layers are drawn before whatever lays them, and a layer only ever lays one made after it.
        for (index in count - 1 downTo 1) {
            val layer = batch.target(index)
            val pair = layerTextures[index - 1]
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, framebuffer)
            GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, pair[0], 0)
            drawTarget(batch, index, offsets[index], flip = false, clear = null)
            if (layer.blurHalf <= 0) continue
            GLES30.glUseProgram(blur)
            GLES30.glDisable(GLES30.GL_BLEND)
            GLES30.glUniform2i(blurAt.size, layer.width, layer.height)
            GLES30.glUniform1i(blurAt.reach, layer.blurHalf)
            GLES30.glUniform1i(blurAt.source, 0)
            GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
            for (pass in 0 until 6) {
                // Across then down, three times: vImage's three square box passes, ending in the layer's own texture.
                val across = pass % 2 == 0
                val from = if (across) pair[0] else pair[1]
                val to = if (across) pair[1] else pair[0]
                GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, to, 0)
                GLES30.glViewport(0, 0, layer.width, layer.height)
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, from)
                GLES30.glUniform2i(blurAt.step, if (across) 1 else 0, if (across) 0 else 1)
                GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3)
            }
        }
        if (frost.isEmpty()) {
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, target)
            drawTarget(batch, 0, 0, flip = true, clear = clear)
            GLES30.glBindVertexArray(0)
            return
        }
        val width = batch.target(0).width; val height = batch.target(0).height
        frameTexture(width, height)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, frameFramebuffer)
        drawTarget(batch, 0, 0, flip = true, clear = clear)
        GLES30.glBindVertexArray(0)
        GLES30.glBindFramebuffer(GLES30.GL_READ_FRAMEBUFFER, frameFramebuffer)
        GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, target)
        GLES30.glBlitFramebuffer(0, 0, width, height, 0, 0, width, height, GLES30.GL_COLOR_BUFFER_BIT, GLES30.GL_NEAREST)
        for (region in frost) frostRegion(region, width, height, target)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, target)
    }

    /**
     * Frosts one region from the offscreen frame into `target`. The scene around the region by three spreads is
     * averaged down to a quarter of its size and blurred there with three box passes each way, as Haze blurs, then
     * scaled back up inside the rounded rectangle.
     */
    private fun frostRegion(region: FrostRegion, width: Int, height: Int, target: Int) {
        if (region.width <= 0f || region.height <= 0f) return
        // Whole quarter pixels around the region, at least four of them, so the scaled-up read inside the rectangle
        // never reaches past what the blur drew.
        val margin = (max(16, ceil(3 * region.sigma).toInt()) + 3) / 4 * 4
        val bottom = height - region.top - region.height
        val x0 = floor(region.left).toInt() - margin
        val y0 = floor(bottom).toInt() - margin
        val x1 = ceil(region.left + region.width).toInt() + margin
        val y1 = ceil(bottom + region.height).toInt() + margin
        val quarterWide = (x1 - x0 + 3) / 4; val quarterHigh = (y1 - y0 + 3) / 4
        frostTextures(quarterWide, quarterHigh)

        GLES30.glDisable(GLES30.GL_BLEND)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, framebuffer)
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, frostTextures[0], 0)
        GLES30.glViewport(0, 0, quarterWide, quarterHigh)
        GLES30.glUseProgram(frostDown)
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, frameTexture)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(frostDown, "uFrame"), 0)
        GLES30.glUniform2f(GLES30.glGetUniformLocation(frostDown, "uFrameSize"), width.toFloat(), height.toFloat())
        GLES30.glUniform2f(GLES30.glGetUniformLocation(frostDown, "uOrigin"), x0.toFloat(), y0.toFloat())
        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3)

        // Three boxes of width w spread a Gaussian's variance 3(w^2 - 1)/12, so w = sqrt(4 sigma^2 + 1), made odd.
        val sigma = region.sigma / 4
        var box = sqrt(4.0 * sigma * sigma + 1).roundToInt()
        if (box % 2 == 0) box += 1
        if (box > 1) {
            GLES30.glUseProgram(blur)
            GLES30.glUniform2i(blurAt.size, quarterWide, quarterHigh)
            GLES30.glUniform1i(blurAt.reach, box / 2)
            GLES30.glUniform1i(blurAt.source, 0)
            for (pass in 0 until 6) {
                val across = pass % 2 == 0
                val from = if (across) frostTextures[0] else frostTextures[1]
                val to = if (across) frostTextures[1] else frostTextures[0]
                GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, to, 0)
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, from)
                GLES30.glUniform2i(blurAt.step, if (across) 1 else 0, if (across) 0 else 1)
                GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3)
            }
        }

        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, target)
        GLES30.glViewport(0, 0, width, height)
        GLES30.glEnable(GLES30.GL_BLEND)
        GLES30.glBlendFunc(GLES30.GL_ONE, GLES30.GL_ONE_MINUS_SRC_ALPHA)
        GLES30.glUseProgram(frost)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, frostTextures[0])
        fun at(name: String) = GLES30.glGetUniformLocation(frost, name)
        GLES30.glUniform1i(at("uBlurred"), 0)
        GLES30.glUniform2f(at("uBlurredSize"), frostWidth.toFloat(), frostHeight.toFloat())
        GLES30.glUniform2f(at("uOrigin"), x0.toFloat(), y0.toFloat())
        GLES30.glUniform4f(at("uRect"), region.left, bottom, region.width, region.height)
        GLES30.glUniform2f(at("uViewport"), width.toFloat(), height.toFloat())
        GLES30.glUniform1f(at("uRadius"), region.radius.coerceIn(0f, min(region.width, region.height) / 2))
        val tint = region.tint
        GLES30.glUniform4f(at("uTint"), tint.red.toFloat(), tint.green.toFloat(), tint.blue.toFloat(), tint.alpha.coerceIn(0.0, 1.0).toFloat())
        val base = region.base
        GLES30.glUniform4f(at("uBase"), base.red.toFloat(), base.green.toFloat(), base.blue.toFloat(), 1f)
        GLES30.glDrawArrays(GLES30.GL_TRIANGLE_STRIP, 0, 4)
    }

    private fun frameTexture(width: Int, height: Int) {
        if (frameTexture != 0 && frameWidth == width && frameHeight == height) return
        if (frameTexture == 0) {
            val ids = IntArray(1)
            GLES30.glGenFramebuffers(1, ids, 0); frameFramebuffer = ids[0]
            GLES30.glGenTextures(1, ids, 0); frameTexture = ids[0]
        }
        // Exactly the frame's size, so a region's reads past the window's edge repeat its edge pixels.
        texture(frameTexture, GLES30.GL_LINEAR)
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8, width, height, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, frameFramebuffer)
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, frameTexture, 0)
        frameWidth = width; frameHeight = height
    }

    private fun frostTextures(width: Int, height: Int) {
        if (frostTextures[0] != 0 && frostWidth >= width && frostHeight >= height) return
        if (frostTextures[0] != 0) GLES30.glDeleteTextures(2, frostTextures, 0)
        frostWidth = (width + 63) / 64 * 64; frostHeight = (height + 63) / 64 * 64
        GLES30.glGenTextures(2, frostTextures, 0)
        for (id in frostTextures) {
            texture(id, GLES30.GL_LINEAR)
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8, frostWidth, frostHeight, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null)
        }
    }

    private fun drawTarget(batch: PenBatch, index: Int, offset: Int, flip: Boolean, clear: PenColor?) {
        val t = batch.target(index)
        GLES30.glViewport(0, 0, t.width, t.height)
        if (clear != null) {
            val a = clear.alpha.coerceIn(0.0, 1.0).toFloat()
            GLES30.glClearColor(clear.red.toFloat() * a, clear.green.toFloat() * a, clear.blue.toFloat() * a, a)
        } else {
            GLES30.glClearColor(0f, 0f, 0f, 0f)
        }
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)
        GLES30.glEnable(GLES30.GL_BLEND)
        GLES30.glBlendEquation(GLES30.GL_FUNC_ADD)
        for (run in 0 until t.runCount) {
            val start = t.runStart(run); val end = t.runEnd(run)
            if (end <= start) continue
            // Premultiplied source over, or plus lighter's sum; an 8-bit target clamps the sum at white as Skia does.
            val additive = t.runBlend(run) == PenBlend.ADDITIVE
            GLES30.glBlendFunc(GLES30.GL_ONE, if (additive) GLES30.GL_ONE else GLES30.GL_ONE_MINUS_SRC_ALPHA)
            pointAttributes(offset + start)
            if (t.kind(start) == PenBatch.KIND_LAYER) {
                val layer = t.data[start * PenBatch.FLOATS + 10].toInt()
                GLES30.glUseProgram(layers)
                uniforms(layerAt, t.width, t.height, flip)
                GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, layerTextures[layer - 1][0])
                GLES30.glUniform1i(layerAt.layer, 0)
                GLES30.glDrawArraysInstanced(GLES30.GL_TRIANGLE_STRIP, 0, 4, 1)
                continue
            }
            GLES30.glUseProgram(shapes)
            uniforms(shapeAt, t.width, t.height, flip)
            GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, pointsTexture)
            GLES30.glUniform1i(shapeAt.points, 0)
            GLES30.glActiveTexture(GLES30.GL_TEXTURE1)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, profileTexture)
            GLES30.glUniform1i(shapeAt.profile, 1)
            GLES30.glDrawArraysInstanced(GLES30.GL_TRIANGLE_STRIP, 0, 4, end - start)
        }
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
    }

    private fun uniforms(at: Locations, width: Int, height: Int, flip: Boolean) {
        GLES30.glUniform2f(at.viewport, width.toFloat(), height.toFloat())
        GLES30.glUniform1f(at.flip, if (flip) 1f else 0f)
    }

    /** Points every instance attribute at the record `first`, since OpenGL ES 3.0 draws have no first instance. */
    private fun pointAttributes(first: Int) {
        val stride = PenBatch.FLOATS * 4
        for (index in ScenePenShaders.attributes.indices) {
            GLES30.glVertexAttribPointer(index, 4, GLES30.GL_FLOAT, false, stride, first * stride + index * 16)
        }
    }

    private fun uploadPoints(batch: PenBatch) {
        val rows = max(1, (batch.pointCount + POINTS_WIDE - 1) / POINTS_WIDE)
        if (pointsUpload.capacity() < rows * POINTS_WIDE * 2) pointsUpload = floatBuffer(rows * POINTS_WIDE * 2)
        pointsUpload.clear()
        pointsUpload.put(batch.points, 0, batch.pointCount * 2)
        pointsUpload.position(0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, pointsTexture)
        GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 4)
        if (rows > pointsRows) {
            pointsRows = rows
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RG32F, POINTS_WIDE, rows, 0, GLES30.GL_RG, GLES30.GL_FLOAT, null)
        }
        if (batch.pointCount > 0) {
            GLES30.glTexSubImage2D(GLES30.GL_TEXTURE_2D, 0, 0, 0, POINTS_WIDE, rows, GLES30.GL_RG, GLES30.GL_FLOAT, pointsUpload)
        }
    }

    /**
     * A layer's textures, at least its size. A halo's layer changes size with its heat, so a texture is kept while the
     * layer fits, and a new one is rounded up to whole 64-pixel steps; the blur and the quad read only the layer's part.
     */
    private fun layerTexture(index: Int, width: Int, height: Int) {
        if (index < layerTextures.size && layerSizes[index][0] >= width && layerSizes[index][1] >= height) return
        val w = (width + 63) / 64 * 64; val h = (height + 63) / 64 * 64
        val ids = IntArray(2)
        if (index < layerTextures.size) GLES30.glDeleteTextures(2, layerTextures[index], 0)
        GLES30.glGenTextures(2, ids, 0)
        for (id in ids) {
            texture(id, GLES30.GL_LINEAR)
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8, w, h, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null)
        }
        if (index < layerTextures.size) { layerTextures[index] = ids; layerSizes[index] = intArrayOf(w, h) }
        else { layerTextures += ids; layerSizes += intArrayOf(w, h) }
    }

    /** Reads the bound framebuffer's `width` by `height` pixels as premultiplied RGBA bytes, top row first. */
    fun readPixels(width: Int, height: Int): ByteArray {
        val buffer = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.nativeOrder())
        GLES30.glPixelStorei(GLES30.GL_PACK_ALIGNMENT, 1)
        GLES30.glReadPixels(0, 0, width, height, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, buffer)
        val bottomUp = ByteArray(width * height * 4)
        buffer.get(bottomUp)
        val topDown = ByteArray(bottomUp.size)
        val row = width * 4
        for (y in 0 until height) System.arraycopy(bottomUp, (height - 1 - y) * row, topDown, y * row, row)
        return topDown
    }

    fun release() {
        if (shapes == 0) return
        GLES30.glDeleteProgram(shapes); GLES30.glDeleteProgram(layers); GLES30.glDeleteProgram(blur)
        GLES30.glDeleteProgram(frostDown); GLES30.glDeleteProgram(frost)
        if (frameTexture != 0) {
            GLES30.glDeleteFramebuffers(1, intArrayOf(frameFramebuffer), 0)
            GLES30.glDeleteTextures(1, intArrayOf(frameTexture), 0)
            frameTexture = 0; frameFramebuffer = 0; frameWidth = 0; frameHeight = 0
        }
        if (frostTextures[0] != 0) {
            GLES30.glDeleteTextures(2, frostTextures, 0)
            frostTextures.fill(0); frostWidth = 0; frostHeight = 0
        }
        GLES30.glDeleteVertexArrays(1, intArrayOf(vertexArray), 0)
        GLES30.glDeleteBuffers(1, intArrayOf(instanceBuffer), 0)
        GLES30.glDeleteFramebuffers(1, intArrayOf(framebuffer), 0)
        GLES30.glDeleteTextures(2, intArrayOf(pointsTexture, profileTexture), 0)
        for (pair in layerTextures) GLES30.glDeleteTextures(2, pair, 0)
        layerTextures.clear(); layerSizes.clear()
        shapes = 0; pointsRows = 0
    }

    companion object {
        /** The width of the polygon points' texture; its rows grow with the frame's points. */
        const val POINTS_WIDE = 1024

        /** The samples in the Lean glow's pre-drawn edge profile. */
        const val PROFILE_SIZE = 256

        /** The share of a unit Gaussian lying below `s`, by Abramowitz and Stegun's 7.1.26, within 1.5e-7. */
        fun gaussianShare(s: Double): Double {
            val x = s / sqrt(2.0)
            val t = 1 / (1 + 0.3275911 * kotlin.math.abs(x))
            val y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-x * x)
            return 0.5 * (1 + if (x >= 0) y else -y)
        }

        private fun floatBuffer(floats: Int): FloatBuffer =
            ByteBuffer.allocateDirect(floats * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()

        private fun texture(id: Int, filter: Int) {
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, id)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, filter)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, filter)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        }

        private fun shader(type: Int, source: String): Int {
            val shader = GLES30.glCreateShader(type)
            GLES30.glShaderSource(shader, source)
            GLES30.glCompileShader(shader)
            val ok = IntArray(1)
            GLES30.glGetShaderiv(shader, GLES30.GL_COMPILE_STATUS, ok, 0)
            check(ok[0] != 0) { "The scene pen's shader did not compile: ${GLES30.glGetShaderInfoLog(shader)}" }
            return shader
        }

        private fun program(vertex: String, fragment: String): Int {
            val v = shader(GLES30.GL_VERTEX_SHADER, vertex); val f = shader(GLES30.GL_FRAGMENT_SHADER, fragment)
            val program = GLES30.glCreateProgram()
            GLES30.glAttachShader(program, v); GLES30.glAttachShader(program, f)
            GLES30.glLinkProgram(program)
            val ok = IntArray(1)
            GLES30.glGetProgramiv(program, GLES30.GL_LINK_STATUS, ok, 0)
            check(ok[0] != 0) { "The scene pen's program did not link: ${GLES30.glGetProgramInfoLog(program)}" }
            GLES30.glDeleteShader(v); GLES30.glDeleteShader(f)
            return program
        }

        private fun checkError(step: String) {
            val error = GLES30.glGetError()
            check(error == GLES30.GL_NO_ERROR) { "OpenGL ES failed at $step: 0x${Integer.toHexString(error)}" }
        }
    }
}
