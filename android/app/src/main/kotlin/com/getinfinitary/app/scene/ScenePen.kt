package com.getinfinitary.app.scene

import android.graphics.Bitmap
import android.graphics.BlendMode
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * What the scene's painters draw through, as the iPhone's `ScenePen`: the same drawing reaches the graphics chip through
 * a `PenBatch`, or an `android.graphics.Canvas`, the reference the chip's pictures are measured against. A pen carries
 * its own transform, opacity and blend; `copy()` stands in for Swift's value copy, so a painter that changes a copy
 * leaves the pen it was given as it was.
 */
class ScenePen private constructor(
    private val surface: Surface,
    /** Device pixels per point, which only the blurred layer reads to choose its own resolution. */
    val scale: Double,
    private val glow: GlowQuality,
) {
    private sealed interface Surface {
        val device: Affine

        class OnCanvas(val canvas: Canvas, override val device: Affine) : Surface

        class OnBatch(val batch: PenBatch, val target: Int, override val device: Affine) : Surface
    }

    var opacity = 1.0
    var blend = PenBlend.NORMAL
    var transform = Affine.IDENTITY
        private set

    /** The Gaussian spread, in device pixels, a Lean glow softens every shape's edge by; 0 draws edges crisp. */
    private var soften = 0.0

    /** A pen that paints into `canvas`, drawing top down in points, `scale` pixels to the point. */
    constructor(canvas: Canvas, scale: Double, glow: GlowQuality = GlowQuality.FULL) :
        this(Surface.OnCanvas(canvas, Affine.scale(scale, scale)), max(1.0, scale), glow)

    /** A pen that records into `batch`'s frame, drawing top down in points at the batch's scale. */
    constructor(batch: PenBatch) :
        this(Surface.OnBatch(batch, 0, Affine.scale(batch.scale, batch.scale)), max(1.0, batch.scale), batch.glow)

    fun copy(): ScenePen = ScenePen(surface, scale, glow).also {
        it.opacity = opacity; it.blend = blend; it.transform = transform; it.soften = soften
    }

    fun translateBy(x: Double, y: Double) { transform = transform.translatedBy(x, y) }

    fun scaleBy(x: Double, y: Double) { transform = transform.scaledBy(x, y) }

    fun fill(path: PenPath, shading: Shading) {
        if (opacity <= 0) return
        val m = transform.concatenating(surface.device)
        when (val s = surface) {
            is Surface.OnBatch -> s.batch.fill(path, shading, opacity, blend, m, s.target, soften)
            is Surface.OnCanvas -> paintOnCanvas(s.canvas, m, path, shading, null)
        }
    }

    fun stroke(path: PenPath, shading: Shading, lineWidth: Double = 1.0) = stroke(path, shading, StrokeStyle(lineWidth))

    fun stroke(path: PenPath, shading: Shading, style: StrokeStyle) {
        if (opacity <= 0) return
        val m = transform.concatenating(surface.device)
        when (val s = surface) {
            is Surface.OnBatch -> s.batch.stroke(path, shading, style, opacity, blend, m, s.target, soften)
            is Surface.OnCanvas -> paintOnCanvas(s.canvas, m, path, shading, style)
        }
    }

    /**
     * SwiftUI's blurred layer: `draw` paints into its own transparent layer over `bounds` (in this pen's space), which
     * is blurred as `.blur(radius:)` blurs (a Gaussian whose deviation is half the radius) and laid over this pen at
     * `layerOpacity`. Light blurs the layer at half the resolution; Lean draws no layer, softening each shape instead.
     */
    fun blurredLayer(bounds: Rect, radius: Double, layerOpacity: Double, draw: (ScenePen) -> Unit) {
        if (opacity * layerOpacity <= 0 || radius <= 0) return
        val sigma = radius / 2
        if (glow == GlowQuality.LEAN) {
            val inner = copy()
            inner.opacity *= layerOpacity
            inner.soften = sigma * transform.concatenating(surface.device).evenScale
            draw(inner)
            return
        }
        val outer = bounds.insetBy(-3 * sigma, -3 * sigma)
        // A wide blur needs no more pixels than one point each; a narrow one keeps the screen's resolution.
        val resolution = min(scale, max(1.0, 3 / sigma)) * if (glow == GlowQuality.LIGHT) 0.5 else 1.0
        val width = ceil(outer.width * resolution).toInt()
        val height = ceil(outer.height * resolution).toInt()
        // Three box passes approximate the Gaussian: each pass's variance is (w² - 1) / 12.
        var box = sqrt(4 * sigma * resolution * sigma * resolution + 1).roundToInt()
        if (box % 2 == 0) box += 1
        if (width <= 0 || height <= 0) return
        val inside = Affine.translation(-outer.minX, -outer.minY).concatenating(Affine.scale(resolution, resolution))
        when (val s = surface) {
            is Surface.OnBatch -> {
                // The graphics chip draws the layer into a texture of its own, blurs it with the same three box passes
                // and lays it over this target, stretched over the same rectangle.
                val layer = s.batch.addLayer(width, height, if (box > 1) box / 2 else 0)
                val inner = ScenePen(Surface.OnBatch(s.batch, layer, inside), max(1.0, resolution), glow)
                draw(inner)
                s.batch.lay(layer, outer, opacity * layerOpacity, blend, transform.concatenating(s.device), s.target)
            }
            is Surface.OnCanvas -> {
                val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                val inner = ScenePen(Surface.OnCanvas(Canvas(bitmap), inside), max(1.0, resolution), glow)
                draw(inner)
                if (box > 1) boxBlur(bitmap, box / 2)
                val m = transform.concatenating(s.device)
                s.canvas.save()
                s.canvas.concat(m.matrix())
                val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
                paint.alpha = alphaByte(opacity * layerOpacity)
                if (blend == PenBlend.ADDITIVE) paint.blendMode = BlendMode.PLUS
                s.canvas.drawBitmap(bitmap, null, RectF(outer.minX.toFloat(), outer.minY.toFloat(), outer.maxX.toFloat(), outer.maxY.toFloat()), paint)
                s.canvas.restore()
                bitmap.recycle()
            }
        }
    }

    private fun paintOnCanvas(canvas: Canvas, m: Affine, path: PenPath, shading: Shading, style: StrokeStyle?) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val matrix = m.matrix()
        // The shape is drawn in device pixels: a stroke is turned into its outline there, and every curve is cut into
        // lines a fiftieth of a pixel from it, since Skia's own cut lies up to a quarter pixel inside a curve, which
        // shrinks every disc, ring and round cap against Core Graphics' and the graphics chip's exact edge.
        var device = path.androidPath().apply { transform(matrix) }
        val circle = if (style != null && style.dash.isEmpty()) PenOutline.ellipse(path.elements)?.takeIf { abs(it.rx - it.ry) <= 1e-6 * it.rx } else null
        if (style != null && circle != null) {
            // A stroked circle is the band half the width each side of its four quarter curves, which run up to
            // 0.027% outside the true circle, as Core Graphics strokes them; Skia's stroker offsets them up to a fifth
            // of a pixel off, so the band is built here from the finely cut curve, each point moved along its radius.
            val center = m.apply(circle.center)
            val half = (style.lineWidth * m.evenScale / 2).toFloat()
            val points = device.approximate(0.01f)
            val radius = (circle.rx * m.evenScale).toFloat()
            val cx = center.x.toFloat(); val cy = center.y.toFloat()
            fun ring(outward: Float, path: Path, backward: Boolean) {
                val count = points.size / 3
                for (n in 0 until count) {
                    val i = if (backward) count - 1 - n else n
                    val x = points[i * 3 + 1]; val y = points[i * 3 + 2]
                    val l = hypot(x - cx, y - cy)
                    val ox = if (l > 0) x + (x - cx) / l * outward else x; val oy = if (l > 0) y + (y - cy) / l * outward else y
                    if (n == 0) path.moveTo(ox, oy) else path.lineTo(ox, oy)
                }
                path.close()
            }
            device = Path().apply {
                fillType = Path.FillType.WINDING
                ring(half, this, false)
                // A line wider than the circle fills it to the centre, with no hole.
                if (half < radius) ring(-half, this, true)
            }
        } else if (style != null) {
            val k = m.evenScale.toFloat()
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = style.lineWidth.toFloat() * k
            paint.strokeCap = when (style.lineCap) { LineCap.BUTT -> Paint.Cap.BUTT; LineCap.ROUND -> Paint.Cap.ROUND; LineCap.SQUARE -> Paint.Cap.SQUARE }
            paint.strokeJoin = when (style.lineJoin) { LineJoin.MITER -> Paint.Join.MITER; LineJoin.ROUND -> Paint.Join.ROUND; LineJoin.BEVEL -> Paint.Join.BEVEL }
            paint.strokeMiter = style.miterLimit.toFloat()
            if (style.dash.isNotEmpty()) {
                // Android needs an even count; Core Graphics repeats an odd pattern, which doubling it matches.
                val dash = if (style.dash.size % 2 == 0) style.dash else style.dash + style.dash
                paint.pathEffect = DashPathEffect(dash.map { it.toFloat() * k }.toFloatArray(), style.dashPhase.toFloat() * k)
            }
            val outline = Path()
            @Suppress("DEPRECATION") paint.getFillPath(device, outline)
            device = outline
            paint.pathEffect = null
        }
        paint.style = Paint.Style.FILL
        when (shading) {
            is Shading.Color -> {
                paint.color = shading.color.argb
                paint.alpha = alphaByte(shading.color.alpha.coerceIn(0.0, 1.0) * opacity)
            }
            is Shading.Radial -> {
                paint.shader = radial(shading)?.also { it.setLocalMatrix(matrix) }
                if (paint.shader == null) paint.color = shading.gradient.stops.last().color.argb
                paint.alpha = alphaByte(opacity * if (paint.shader == null) shading.gradient.stops.last().color.alpha else 1.0)
            }
            is Shading.Linear -> {
                val from = shading.startPoint; val to = shading.endPoint
                val (colors, positions) = straight(shading.gradient.stops.map { it.color to it.location })
                paint.shader = if (from == to) null else LinearGradient(
                    from.x.toFloat(), from.y.toFloat(), to.x.toFloat(), to.y.toFloat(), colors, positions, Shader.TileMode.CLAMP,
                ).also { it.setLocalMatrix(matrix) }
                if (paint.shader == null) paint.color = shading.gradient.stops.first().color.argb
                paint.alpha = alphaByte(opacity * if (paint.shader == null) shading.gradient.stops.first().color.alpha else 1.0)
            }
        }
        if (blend == PenBlend.ADDITIVE) paint.blendMode = BlendMode.PLUS
        if (soften > 0) {
            // Skia turns a mask radius into a deviation of 0.57735 r + 0.5; this asks for the deviation the glow needs.
            paint.maskFilter = BlurMaskFilter(max(0.5f, ((soften - 0.5) / 0.57735).toFloat()), BlurMaskFilter.Blur.NORMAL)
        }
        drawCovered(canvas, flattened(device), paint)
    }

    /**
     * Draws `path` (in the canvas's pixels) with `paint`, its edges measured as finely as Core Graphics measures them.
     * Skia covers a many-sided path by sampling four rows and four columns a pixel, which misses an edge's true share
     * by up to a sixteenth; a path that is not a rectangle is therefore covered at four times the resolution into a
     * mask, which averages back down to sixty-four samples each way, and the mask is painted with `paint`.
     */
    private fun drawCovered(canvas: Canvas, path: Path, paint: Paint) {
        val bounds = RectF()
        path.computeBounds(bounds, true)
        if (path.isRect(null) || bounds.isEmpty) { canvas.drawPath(path, paint); return }
        val left = kotlin.math.floor(bounds.left).toInt() - 1; val top = kotlin.math.floor(bounds.top).toInt() - 1
        val width = ceil(bounds.right).toInt() + 1 - left; val height = ceil(bounds.bottom).toInt() + 1 - top
        val fine = Bitmap.createBitmap(width * FINE, height * FINE, Bitmap.Config.ALPHA_8)
        Canvas(fine).apply {
            scale(FINE.toFloat(), FINE.toFloat())
            translate(-left.toFloat(), -top.toFloat())
            drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { this.style = Paint.Style.FILL })
        }
        val fineBytes = java.nio.ByteBuffer.allocate(fine.rowBytes * fine.height)
        fine.copyPixelsToBuffer(fineBytes)
        fine.recycle()
        val source = fineBytes.array(); val rowBytes = fineBytes.capacity() / (height * FINE)
        val mask = Bitmap.createBitmap(width, height, Bitmap.Config.ALPHA_8)
        val maskRow = mask.rowBytes
        val coarse = ByteArray(maskRow * height)
        for (y in 0 until height) for (x in 0 until width) {
            var sum = 0
            for (j in 0 until FINE) for (i in 0 until FINE) sum += source[(y * FINE + j) * rowBytes + x * FINE + i].toInt() and 0xff
            coarse[y * maskRow + x] = ((sum + FINE * FINE / 2) / (FINE * FINE)).toByte()
        }
        mask.copyPixelsFromBuffer(java.nio.ByteBuffer.wrap(coarse))
        if (paint.shader == null) {
            canvas.drawBitmap(mask, left.toFloat(), top.toFloat(), paint)
        } else {
            // Skia reads a shader under a mask from the mask's own corner, so a gradient is painted over the mask's
            // rectangle in a layer of its own, kept where the mask is, and the layer laid with the paint's blend.
            val rect = RectF(left.toFloat(), top.toFloat(), (left + width).toFloat(), (top + height).toFloat())
            canvas.saveLayer(rect, Paint().apply { blendMode = paint.blendMode ?: BlendMode.SRC_OVER })
            canvas.drawBitmap(mask, left.toFloat(), top.toFloat(), Paint().apply { maskFilter = paint.maskFilter })
            canvas.drawRect(rect, Paint(paint).apply { maskFilter = null; blendMode = BlendMode.SRC_IN })
            canvas.restore()
        }
        mask.recycle()
    }

    companion object {
        fun alphaByte(value: Double) = (value.coerceIn(0.0, 1.0) * 255 + 0.5).toInt()

        /**
         * Core Graphics' concentric radial gradient from `startRadius` to `endRadius`, clamped past both ends; Android's
         * starts at the centre, so the stops move outward and the first colour holds inside the start radius.
         */
        private fun radial(s: Shading.Radial): Shader? {
            val stops = s.gradient.stops
            val r1 = s.endRadius; val r0 = s.startRadius
            if (r1 <= 0) return null
            val moved = ArrayList<Pair<PenColor, Double>>()
            if (r0 > 0) moved += stops.first().color to 0.0
            for (stop in stops) moved += stop.color to ((r0 + stop.location * (r1 - r0)) / r1).coerceIn(0.0, 1.0)
            val (colors, positions) = straight(moved)
            return RadialGradient(s.center.x.toFloat(), s.center.y.toFloat(), r1.toFloat(), colors, positions, Shader.TileMode.CLAMP)
        }

        /**
         * Stops whose colours Skia's premultiplied blend between them reproduces Core Graphics' straight-colour blend:
         * each span is cut into short steps, each step's colour mixed straight, so a colour fading to a transparent
         * other keeps drifting toward that other's hue as it does on the iPhone and on the graphics chip.
         */
        private fun straight(stops: List<Pair<PenColor, Double>>): Pair<IntArray, FloatArray> {
            if (stops.size < 2) {
                val only = stops.firstOrNull()?.first ?: PenColor(0.0, 0.0, 0.0, 0.0)
                return intArrayOf(only.argb, only.argb) to floatArrayOf(0f, 1f)
            }
            val colors = ArrayList<Int>(); val positions = ArrayList<Float>()
            colors += stops[0].first.argb; positions += stops[0].second.toFloat()
            for (k in 1 until stops.size) {
                val (a, from) = stops[k - 1]; val (b, to) = stops[k]
                for (step in 1..GRADIENT_STEPS) {
                    val t = step.toDouble() / GRADIENT_STEPS
                    colors += PenColor(a.red + (b.red - a.red) * t, a.green + (b.green - a.green) * t, a.blue + (b.blue - a.blue) * t, a.alpha + (b.alpha - a.alpha) * t).argb
                    positions += (from + (to - from) * t).toFloat()
                }
            }
            return colors.toIntArray() to positions.toFloatArray()
        }

        private const val GRADIENT_STEPS = 32

        /** How many times finer the Canvas pen covers a shape's mask than the pixels it paints. */
        private const val FINE = 4

        /** `path`, in device pixels, with every curve cut into lines no farther than a fiftieth of a pixel from it. */
        private fun flattened(path: Path): Path {
            val points = path.approximate(0.02f)
            val flat = Path().apply { fillType = path.fillType }
            var i = 0
            var lastFraction = -1f
            while (i < points.size) {
                val fraction = points[i]; val x = points[i + 1]; val y = points[i + 2]
                // Two points at one fraction mark a jump between contours; the first point of all starts one too.
                if (i == 0 || fraction == lastFraction) flat.moveTo(x, y) else flat.lineTo(x, y)
                lastFraction = fraction
                i += 3
            }
            return flat
        }

        /**
         * Three box passes of half width `half` across and down a premultiplied bitmap, edges extended, as the
         * iPhone's `vImageBoxConvolve` passes run with `kvImageEdgeExtend`.
         */
        fun boxBlur(bitmap: Bitmap, half: Int) {
            val w = bitmap.width; val h = bitmap.height
            // The bitmap's own bytes are premultiplied R, G, B, A; the blur runs on them as the chip's does.
            val bytes = java.nio.ByteBuffer.allocate(w * h * 4)
            bitmap.copyPixelsToBuffer(bytes)
            val raw = bytes.array()
            val channels = Array(4) { k -> FloatArray(w * h) { i -> (raw[i * 4 + k].toInt() and 0xff) / 255f } }
            val scratch = FloatArray(maxOf(w, h))
            for (pass in 0 until 3) for (c in channels) {
                boxLine(c, w, h, 1, w, half, scratch)
                boxLine(c, h, w, w, 1, half, scratch)
            }
            for (k in 0 until 4) for (i in 0 until w * h) raw[i * 4 + k] = (channels[k][i].coerceIn(0f, 1f) * 255 + 0.5f).toInt().toByte()
            bytes.rewind()
            bitmap.copyPixelsFromBuffer(bytes)
        }

        /** One box pass along `count` lines of `length` samples, `step` apart within a line and `stride` between lines. */
        private fun boxLine(c: FloatArray, length: Int, count: Int, step: Int, stride: Int, half: Int, scratch: FloatArray) {
            val size = 2 * half + 1
            for (line in 0 until count) {
                val base = line * stride
                fun at(i: Int) = c[base + i.coerceIn(0, length - 1) * step]
                var sum = 0f
                for (i in -half..half) sum += at(i)
                for (i in 0 until length) {
                    scratch[i] = sum / size
                    sum += at(i + half + 1) - at(i - half)
                }
                for (i in 0 until length) c[base + i * step] = scratch[i]
            }
        }
    }
}

fun Affine.matrix(): Matrix = Matrix().also {
    it.setValues(floatArrayOf(a.toFloat(), c.toFloat(), tx.toFloat(), b.toFloat(), d.toFloat(), ty.toFloat(), 0f, 0f, 1f))
}

fun PenPath.androidPath(): Path {
    val path = Path()
    for (e in elements) when (e) {
        is PathElement.Move -> path.moveTo(e.to.x.toFloat(), e.to.y.toFloat())
        is PathElement.Line -> path.lineTo(e.to.x.toFloat(), e.to.y.toFloat())
        is PathElement.Quad -> path.quadTo(e.control.x.toFloat(), e.control.y.toFloat(), e.to.x.toFloat(), e.to.y.toFloat())
        is PathElement.Curve -> path.cubicTo(
            e.control1.x.toFloat(), e.control1.y.toFloat(), e.control2.x.toFloat(), e.control2.y.toFloat(), e.to.x.toFloat(), e.to.y.toFloat(),
        )
        PathElement.Close -> path.close()
    }
    return path
}
