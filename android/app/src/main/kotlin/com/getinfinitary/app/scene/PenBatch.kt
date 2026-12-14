package com.getinfinitary.app.scene

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * What `ScenePen` records instead of painting when it draws for the graphics chip, as the iPhone's `PenBatch`: each fill
 * and stroke becomes instance records - exact discs, ellipses and rings, line pieces that know their neighbours,
 * convex-or-not polygons covered by their edges - in the order the painters drew them, which `ScenePenGles` draws in
 * one pass per blend run. Dashes are cut on the processor; a blurred layer is a target of its own.
 *
 * An instance is [FLOATS] floats in the iPhone's `PenInstance` order: quad, quadV (v.xy, kind, flags), geo0, geo1, geo2,
 * paint (shading kind, stop count, opacity, softening), paintGeo, color0 to color3 and stops. Softening is the Lean
 * glow's Gaussian spread in target pixels, 0 for a crisp edge.
 */
class PenBatch {
    /** One surface the batch draws: the frame itself (target 0), or a blurred layer laid over the target that made it. */
    class Target {
        var width = 0
        var height = 0
        var data = FloatArray(FLOATS * 64)
        var count = 0
        /** Where each run of one blend starts, as instance index and blend ordinal pairs. */
        var runs = IntArray(16)
        var runCount = 0
        /** A layer's box blur: the half width of each of its three passes, in the layer's pixels; 0 draws it unblurred. */
        var blurHalf = 0

        fun runStart(run: Int) = runs[run * 2]
        fun runBlend(run: Int) = if (runs[run * 2 + 1] == 1) PenBlend.ADDITIVE else PenBlend.NORMAL
        fun runEnd(run: Int) = if (run + 1 < runCount) runs[(run + 1) * 2] else count
        fun kind(index: Int) = data[index * FLOATS + 6]
    }

    private val targetList = ArrayList<Target>().apply { add(Target()) }
    var targetCount = 1
        private set

    fun target(index: Int): Target = targetList[index]

    /** The corners of every polygon, x and y in turn, which its instance names by first index and count. */
    var points = FloatArray(1024)
        private set
    var pointCount = 0
        private set

    /** Device pixels per point of the frame. */
    var scale = 1.0
        private set

    var glow = GlowQuality.FULL
        private set

    /** Starts a new frame `width` by `height` pixels, keeping every buffer's capacity. */
    fun reset(width: Int, height: Int, scale: Double, glow: GlowQuality = GlowQuality.FULL) {
        for (index in 0 until targetCount) { targetList[index].count = 0; targetList[index].runCount = 0 }
        targetCount = 1
        targetList[0].width = width; targetList[0].height = height; targetList[0].blurHalf = 0
        pointCount = 0
        this.scale = scale
        this.glow = glow
    }

    /** A new layer `width` by `height` pixels; the pen that made it then lays it over its own target. */
    fun addLayer(width: Int, height: Int, blurHalf: Int): Int {
        if (targetCount == targetList.size) targetList.add(Target())
        val index = targetCount++
        targetList[index].apply { this.width = width; this.height = height; this.blurHalf = blurHalf; count = 0; runCount = 0 }
        return index
    }

    private val scratch = FloatArray(FLOATS)

    private fun append(target: Int, blend: PenBlend) {
        val t = targetList[target]
        val kind = scratch[6]
        val lastRunBlend = if (t.runCount > 0) t.runs[(t.runCount - 1) * 2 + 1] else -1
        if (lastRunBlend != blend.ordinal || kind == KIND_LAYER || (t.count > 0 && t.kind(t.count - 1) == KIND_LAYER)) {
            if (t.runs.size < (t.runCount + 1) * 2) t.runs = t.runs.copyOf(t.runs.size * 2)
            t.runs[t.runCount * 2] = t.count; t.runs[t.runCount * 2 + 1] = blend.ordinal
            t.runCount++
        }
        if (t.data.size < (t.count + 1) * FLOATS) t.data = t.data.copyOf(t.data.size * 2)
        System.arraycopy(scratch, 0, t.data, t.count * FLOATS, FLOATS)
        t.count++
    }

    private fun addPoint(x: Float, y: Float) {
        if (points.size < (pointCount + 1) * 2) points = points.copyOf(points.size * 2)
        points[pointCount * 2] = x; points[pointCount * 2 + 1] = y
        pointCount++
    }

    // recording

    private val flat = PenOutline.Flattened()
    private val dashes = PenOutline.Flattened()
    private val paint = Paint()

    fun fill(path: PenPath, shading: Shading, opacity: Double, blend: PenBlend, m: Affine, target: Int, soften: Double = 0.0) {
        paint.set(shading, opacity, m)
        if (!paint.visible) return
        val ellipse = PenOutline.ellipse(path.elements)
        if (ellipse != null) {
            val center = m.apply(ellipse.center); val k = m.evenScale
            val rx = (ellipse.rx * k).toFloat(); val ry = (ellipse.ry * k).toFloat()
            if (rx <= 0 || ry <= 0) return
            paint.instance(scratch, KIND_ELLIPSE, soften)
            set(8, center.x.toFloat(), center.y.toFloat(), rx, ry)
            val reach = 1 + 3 * soften.toFloat()
            box(center.x.toFloat() - rx - reach, center.y.toFloat() - ry - reach, center.x.toFloat() + rx + reach, center.y.toFloat() + ry + reach)
            append(target, blend)
            return
        }
        PenOutline.flatten(path.elements, m, TOLERANCE, flat)
        for (o in 0 until flat.outlineCount) {
            val start = flat.outlineStart(o); val count = flat.outlineSize(o)
            if (count < 3) continue
            paint.instance(scratch, KIND_POLYGON, soften)
            val first = pointCount
            var lowX = flat.x(start); var lowY = flat.y(start); var highX = lowX; var highY = lowY
            var area = 0f
            for (index in 0 until count) {
                val px = flat.x(start + index); val py = flat.y(start + index)
                val next = start + (index + 1) % count
                addPoint(px, py)
                lowX = min(lowX, px); lowY = min(lowY, py); highX = max(highX, px); highY = max(highY, py)
                area += px * flat.y(next) - flat.x(next) * py
            }
            if (area == 0f) { pointCount -= count; continue }
            set(8, first.toFloat(), count.toFloat(), if (area > 0) 1f else -1f, 0f)
            val reach = 1 + 3 * soften.toFloat()
            box(lowX - reach, lowY - reach, highX + reach, highY + reach)
            append(target, blend)
        }
    }

    fun stroke(path: PenPath, shading: Shading, style: StrokeStyle, opacity: Double, blend: PenBlend, m: Affine, target: Int, soften: Double = 0.0) {
        paint.set(shading, opacity, m)
        if (!paint.visible || style.lineWidth <= 0) return
        val k = m.evenScale
        val half = (style.lineWidth * k / 2).toFloat()
        if (style.dash.isEmpty()) {
            val ellipse = PenOutline.ellipse(path.elements)
            if (ellipse != null && abs(ellipse.rx - ellipse.ry) <= 1e-6 * ellipse.rx) {
                val center = m.apply(ellipse.center); val radius = (ellipse.rx * k).toFloat()
                paint.instance(scratch, KIND_RING, soften)
                set(8, center.x.toFloat(), center.y.toFloat(), radius, half)
                val reach = radius + half + 1 + 3 * soften.toFloat()
                box(center.x.toFloat() - reach, center.y.toFloat() - reach, center.x.toFloat() + reach, center.y.toFloat() + reach)
                append(target, blend)
                return
            }
        }
        val cap = when (style.lineCap) { LineCap.ROUND -> 1f; LineCap.SQUARE -> 2f; LineCap.BUTT -> 0f }
        PenOutline.flatten(path.elements, m, TOLERANCE, flat)
        if (style.dash.isEmpty()) {
            for (o in 0 until flat.outlineCount) line(flat, o, half, cap, blend, target, soften)
        } else {
            val lengths = FloatArray(style.dash.size) { (style.dash[it] * k).toFloat() }
            dashes.clear()
            for (o in 0 until flat.outlineCount) PenOutline.dash(flat, o, lengths, (style.dashPhase * k).toFloat(), dashes)
            for (o in 0 until dashes.outlineCount) line(dashes, o, half, cap, blend, target, soften)
        }
    }

    /** Lays a layer over `target`, its texture stretched over `rect` in the pen's space, as Core Graphics draws an image. */
    fun lay(layer: Int, rect: Rect, opacity: Double, blend: PenBlend, m: Affine, target: Int) {
        if (opacity <= 0) return
        scratch.fill(0f)
        val origin = m.apply(Pt(rect.minX, rect.minY))
        val right = m.apply(Pt(rect.maxX, rect.minY)); val down = m.apply(Pt(rect.minX, rect.maxY))
        set(0, origin.x.toFloat(), origin.y.toFloat(), (right.x - origin.x).toFloat(), (right.y - origin.y).toFloat())
        set(4, (down.x - origin.x).toFloat(), (down.y - origin.y).toFloat(), KIND_LAYER, 0f)
        set(8, 1f, 1f, layer.toFloat(), 0f)
        set(20, 0f, 1f, opacity.toFloat(), 0f)
        append(target, blend)
    }

    /**
     * One line, piece by piece: each piece carries the points before and after it so the shader splits their joint
     * along the mitre line, and every pixel of a translucent line is painted once.
     */
    private fun line(f: PenOutline.Flattened, o: Int, half: Float, cap: Float, blend: PenBlend, target: Int, soften: Double) {
        val start = f.outlineStart(o); val closed = f.outlineClosed(o)
        var count = f.outlineSize(o)
        if (count <= 0) return
        fun px(i: Int) = f.x(start + i)
        fun py(i: Int) = f.y(start + i)
        if (closed && count > 1 && hypot(px(0) - px(count - 1), py(0) - py(count - 1)) < 1e-4f) count -= 1
        val spread = 3 * soften.toFloat()
        if (count == 1) {
            // A line of no length draws only its round cap, as Core Graphics does.
            if (cap != 1f) return
            paint.instance(scratch, KIND_ELLIPSE, soften)
            set(8, px(0), py(0), half, half)
            box(px(0) - half - 1 - spread, py(0) - half - 1 - spread, px(0) + half + 1 + spread, py(0) + half + 1 + spread)
            append(target, blend)
            return
        }
        val ring = closed && count > 2
        val pieces = if (ring) count else count - 1
        if (pieces <= 0) return
        for (index in 0 until pieces) {
            val a = index; val b = (index + 1) % count
            val hasPrev = ring || index > 0
            val hasNext = ring || index < pieces - 1
            val before = (index - 1 + count) % count; val after = (index + 2) % count
            paint.instance(scratch, KIND_SEGMENT, soften)
            scratch[7] = ((if (hasPrev) 1 else 0) or (if (hasNext) 2 else 0)).toFloat()
            set(8, px(a), py(a), px(b), py(b))
            set(12, px(before), py(before), px(after), py(after))
            set(16, half, cap, cap, 0f)
            val dx = px(b) - px(a); val dy = py(b) - py(a)
            val length = hypot(dx, dy)
            val ux = if (length > 0) dx / length else 1f; val uy = if (length > 0) dy / length else 0f
            val nx = -uy; val ny = ux
            // The quad reaches past each end by the width (a round joint or cap) and one pixel for the soft edge.
            val ext = half + 1 + spread
            val ox = px(a) - ux * ext - nx * ext; val oy = py(a) - uy * ext - ny * ext
            set(0, ox, oy, ux * (length + 2 * ext), uy * (length + 2 * ext))
            scratch[4] = nx * 2 * ext; scratch[5] = ny * 2 * ext
            append(target, blend)
        }
    }

    private fun set(at: Int, x: Float, y: Float, z: Float, w: Float) {
        scratch[at] = x; scratch[at + 1] = y; scratch[at + 2] = z; scratch[at + 3] = w
    }

    private fun box(lowX: Float, lowY: Float, highX: Float, highY: Float) {
        set(0, lowX, lowY, highX - lowX, 0f)
        scratch[4] = 0f; scratch[5] = highY - lowY
    }

    /** A shading in target pixels, with straight sRGB colours and up to four stops, reused from shape to shape. */
    private class Paint {
        var kind = 0f
        val colors = FloatArray(16)
        val stops = FloatArray(4)
        var count = 0
        val geo = FloatArray(4)
        var opacity = 0f
        var visible = false

        fun set(shading: Shading, opacity: Double, m: Affine) {
            this.opacity = opacity.toFloat()
            count = 0; kind = 0f; geo.fill(0f); visible = false
            var shown = false
            fun add(color: PenColor, location: Double) {
                if (count >= 4) return
                val alpha = color.alpha.coerceIn(0.0, 1.0).toFloat()
                shown = shown || alpha > 0
                for (slot in count until 4) {
                    colors[slot * 4] = color.red.toFloat(); colors[slot * 4 + 1] = color.green.toFloat()
                    colors[slot * 4 + 2] = color.blue.toFloat(); colors[slot * 4 + 3] = alpha
                    stops[slot] = location.toFloat()
                }
                count++
            }
            when (shading) {
                is Shading.Color -> add(shading.color, 0.0)
                is Shading.Radial -> {
                    val k = m.evenScale; val at = m.apply(shading.center)
                    kind = 1f
                    geo[0] = at.x.toFloat(); geo[1] = at.y.toFloat(); geo[2] = (shading.startRadius * k).toFloat(); geo[3] = (shading.endRadius * k).toFloat()
                    for (s in shading.gradient.stops) add(s.color, s.location)
                }
                is Shading.Linear -> {
                    val a = m.apply(shading.startPoint); val b = m.apply(shading.endPoint)
                    kind = 2f
                    geo[0] = a.x.toFloat(); geo[1] = a.y.toFloat(); geo[2] = b.x.toFloat(); geo[3] = b.y.toFloat()
                    for (s in shading.gradient.stops) add(s.color, s.location)
                }
            }
            visible = this.opacity > 0 && shown
        }

        fun instance(into: FloatArray, shape: Float, soften: Double) {
            into.fill(0f)
            into[6] = shape
            into[20] = kind; into[21] = count.toFloat(); into[22] = opacity; into[23] = soften.toFloat()
            System.arraycopy(geo, 0, into, 24, 4)
            System.arraycopy(colors, 0, into, 28, 16)
            if (count == 0) { into[44] = 0f; into[45] = 1f; into[46] = 1f; into[47] = 1f } else System.arraycopy(stops, 0, into, 44, 4)
        }
    }

    companion object {
        const val FLOATS = 48
        const val KIND_ELLIPSE = 0f
        const val KIND_RING = 1f
        const val KIND_SEGMENT = 2f
        const val KIND_POLYGON = 3f
        const val KIND_LAYER = 4f

        /** The flattening tolerance, in target pixels: a tenth of a pixel's error at most, which no reading separates. */
        const val TOLERANCE = 0.1f
    }
}

/**
 * Reading a path's elements: whether they are exactly an ellipse, as `PenPath.ellipse` makes one, and its outlines
 * flattened into points in target pixels.
 */
object PenOutline {
    class Ellipse(val center: Pt, val rx: Double, val ry: Double)

    /** Every subpath of a path, in one buffer of points kept from shape to shape. */
    class Flattened {
        var xy = FloatArray(512)
        var pointCount = 0
        /** Start, count and closed (0 or 1) of each outline. */
        var outlines = IntArray(48)
        var outlineCount = 0

        fun x(i: Int) = xy[i * 2]
        fun y(i: Int) = xy[i * 2 + 1]
        fun outlineStart(o: Int) = outlines[o * 3]
        fun outlineSize(o: Int) = outlines[o * 3 + 1]
        fun outlineClosed(o: Int) = outlines[o * 3 + 2] == 1

        fun clear() { pointCount = 0; outlineCount = 0 }

        private fun push(x: Float, y: Float) {
            if (xy.size < (pointCount + 1) * 2) xy = xy.copyOf(xy.size * 2)
            xy[pointCount * 2] = x; xy[pointCount * 2 + 1] = y; pointCount++
        }

        fun begin(x: Float, y: Float) {
            if (outlines.size < (outlineCount + 1) * 3) outlines = outlines.copyOf(outlines.size * 2)
            outlines[outlineCount * 3] = pointCount; outlines[outlineCount * 3 + 1] = 1; outlines[outlineCount * 3 + 2] = 0
            outlineCount++
            push(x, y)
        }

        fun add(x: Float, y: Float) {
            if (pointCount > 0 && hypot(x(pointCount - 1) - x, y(pointCount - 1) - y) <= 1e-4f) return
            push(x, y); outlines[(outlineCount - 1) * 3 + 1]++
        }

        fun closeLast() { outlines[(outlineCount - 1) * 3 + 2] = 1 }
    }

    /**
     * The ellipse `elements` draw, when they are a move, four quarter curves through the ellipse's four ends with every
     * control point on its bounding box, and a close: the shape `PenPath.ellipse` makes.
     */
    fun ellipse(elements: List<PathElement>): Ellipse? {
        if (elements.size != 6) return null
        val start = (elements[0] as? PathElement.Move)?.to ?: return null
        if (elements[5] != PathElement.Close) return null
        var minX = start.x; var maxX = start.x; var minY = start.y; var maxY = start.y
        for (index in 1..4) {
            val to = (elements[index] as? PathElement.Curve)?.to ?: return null
            minX = min(minX, to.x); maxX = max(maxX, to.x); minY = min(minY, to.y); maxY = max(maxY, to.y)
        }
        if (maxX <= minX || maxY <= minY) return null
        val cx = (minX + maxX) / 2; val cy = (minY + maxY) / 2
        val epsilon = 1e-6 * max(maxX - minX, maxY - minY)
        fun near(a: Double, b: Double) = abs(a - b) <= epsilon
        fun onBox(p: Pt) = near(p.x, minX) || near(p.x, maxX) || near(p.y, minY) || near(p.y, maxY)
        fun axisEnd(p: Pt): Int? = when {
            near(p.x, maxX) && near(p.y, cy) -> 0
            near(p.x, cx) && near(p.y, maxY) -> 1
            near(p.x, minX) && near(p.y, cy) -> 2
            near(p.x, cx) && near(p.y, minY) -> 3
            else -> null
        }
        val first = axisEnd(start) ?: return null
        var seen = 1 shl first
        var end = start
        for (index in 1..4) {
            val curve = elements[index] as PathElement.Curve
            val which = axisEnd(curve.to) ?: return null
            if (!onBox(curve.control1) || !onBox(curve.control2)) return null
            if (index < 4) seen = seen or (1 shl which)
            end = curve.to
        }
        if (seen != 0b1111 || !near(end.x, start.x) || !near(end.y, start.y)) return null
        return Ellipse(Pt(cx, cy), (maxX - minX) / 2, (maxY - minY) / 2)
    }

    /** Each subpath as points in target pixels, every curve cut into pieces no farther than `tolerance` from it. */
    fun flatten(elements: List<PathElement>, m: Affine, tolerance: Float, result: Flattened) {
        result.clear()
        var startX = 0f; var startY = 0f; var open = false
        fun lastX() = result.x(result.pointCount - 1)
        fun lastY() = result.y(result.pointCount - 1)
        for (element in elements) when (element) {
            is PathElement.Move -> {
                val p = m.apply(element.to); startX = p.x.toFloat(); startY = p.y.toFloat()
                result.begin(startX, startY); open = true
            }
            is PathElement.Line -> {
                if (!open) { result.begin(startX, startY); open = true }
                val p = m.apply(element.to); result.add(p.x.toFloat(), p.y.toFloat())
            }
            is PathElement.Quad -> {
                if (!open) { result.begin(startX, startY); open = true }
                val x0 = lastX(); val y0 = lastY()
                val c = m.apply(element.control); val t2 = m.apply(element.to)
                val x1 = c.x.toFloat(); val y1 = c.y.toFloat(); val x2 = t2.x.toFloat(); val y2 = t2.y.toFloat()
                val n = max(1, ceil(sqrt(0.25f * hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2) / tolerance)).toInt())
                for (step in 1..n) {
                    val t = step.toFloat() / n; val u = 1 - t
                    result.add(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2)
                }
            }
            is PathElement.Curve -> {
                if (!open) { result.begin(startX, startY); open = true }
                val x0 = lastX(); val y0 = lastY()
                val c1 = m.apply(element.control1); val c2 = m.apply(element.control2); val t3 = m.apply(element.to)
                val x1 = c1.x.toFloat(); val y1 = c1.y.toFloat(); val x2 = c2.x.toFloat(); val y2 = c2.y.toFloat()
                val x3 = t3.x.toFloat(); val y3 = t3.y.toFloat()
                val bend = max(hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3))
                val n = max(1, min(256, ceil(sqrt(0.75f * bend / tolerance)).toInt()))
                for (step in 1..n) {
                    val t = step.toFloat() / n; val u = 1 - t
                    val a = u * u * u; val b = 3 * u * u * t; val c = 3 * u * t * t; val d = t * t * t
                    result.add(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3)
                }
            }
            PathElement.Close -> {
                if (open) result.closeLast()
                open = false
            }
        }
    }

    /** The dashes of one outline, cut by length as Core Graphics cuts them: the pattern starts again on each subpath. */
    fun dash(all: Flattened, o: Int, lengths: FloatArray, phase: Float, result: Flattened) {
        val start = all.outlineStart(o); val size = all.outlineSize(o); val closed = all.outlineClosed(o)
        val pattern = FloatArray(lengths.size) { max(0f, lengths[it]) }
        val total = pattern.sum()
        if (total <= 0 || size <= 1) {
            if (size > 0) {
                result.begin(all.x(start), all.y(start))
                for (i in 1 until size) result.add(all.x(start + i), all.y(start + i))
                if (closed) result.closeLast()
            }
            return
        }
        val count = if (closed) size + 1 else size
        fun px(i: Int) = all.x(start + i % size)
        fun py(i: Int) = all.y(start + i % size)
        var index = 0; var left = pattern[0]; var on = true
        var offset = phase % total
        if (offset < 0) offset += total
        while (offset > 0) {
            if (offset >= left) { offset -= left; index = (index + 1) % pattern.size; left = pattern[index]; on = !on }
            else { left -= offset; offset = 0f }
        }
        // Points of the dash being cut, kept out of `result` until it has two.
        var pending = if (on) 1 else 0
        var firstX = px(0); var firstY = py(0)
        fun put(x: Float, y: Float) {
            if (pending == 1) { result.begin(firstX, firstY); pending = 2 }
            if (pending == 2) result.add(x, y)
        }
        for (k in 1 until count) {
            var fromX = px(k - 1); var fromY = py(k - 1)
            val toX = px(k); val toY = py(k)
            var remaining = hypot(toX - fromX, toY - fromY)
            while (remaining > 0) {
                if (left >= remaining) {
                    left -= remaining; remaining = 0f
                    if (on) put(toX, toY)
                } else {
                    val f = left / remaining
                    val cutX = fromX + (toX - fromX) * f; val cutY = fromY + (toY - fromY) * f
                    remaining -= left; fromX = cutX; fromY = cutY
                    if (on) { put(cutX, cutY); pending = 0 } else { firstX = cutX; firstY = cutY; pending = 1 }
                    on = !on; index = (index + 1) % pattern.size; left = pattern[index]
                }
            }
        }
    }
}
