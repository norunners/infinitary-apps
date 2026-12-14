package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/** A point in the pen's space: points, top down, as the iPhone scene's Core Graphics points are. */
data class Pt(val x: Double, val y: Double) {
    operator fun plus(o: Pt) = Pt(x + o.x, y + o.y)
    operator fun minus(o: Pt) = Pt(x - o.x, y - o.y)
    operator fun times(k: Double) = Pt(x * k, y * k)

    companion object {
        val ZERO = Pt(0.0, 0.0)
    }
}

data class PenSize(val width: Double, val height: Double)

data class Rect(val x: Double, val y: Double, val width: Double, val height: Double) {
    val minX get() = x
    val minY get() = y
    val maxX get() = x + width
    val maxY get() = y + height
    val midX get() = x + width / 2
    val midY get() = y + height / 2

    fun insetBy(dx: Double, dy: Double) = Rect(x + dx, y + dy, width - 2 * dx, height - 2 * dy)
}

/**
 * Core Graphics' affine transform, with its conventions: a point maps to (a x + c y + tx, b x + d y + ty), and
 * `first.concatenating(second)` applies `first`, then `second`.
 */
data class Affine(val a: Double, val b: Double, val c: Double, val d: Double, val tx: Double, val ty: Double) {
    fun apply(p: Pt) = Pt(a * p.x + c * p.y + tx, b * p.x + d * p.y + ty)

    fun concatenating(t: Affine) = Affine(
        a * t.a + b * t.c, a * t.b + b * t.d,
        c * t.a + d * t.c, c * t.b + d * t.d,
        tx * t.a + ty * t.c + t.tx, tx * t.b + ty * t.d + t.ty,
    )

    /** Moves the space first, as `CGAffineTransform.translatedBy` does. */
    fun translatedBy(x: Double, y: Double) = translation(x, y).concatenating(this)

    fun scaledBy(x: Double, y: Double) = scale(x, y).concatenating(this)

    /** The scale of a transform that only moves, turns and scales evenly, as every pen transform does. */
    val evenScale get() = hypot(a, b)

    companion object {
        val IDENTITY = Affine(1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
        fun translation(x: Double, y: Double) = Affine(1.0, 0.0, 0.0, 1.0, x, y)
        fun scale(x: Double, y: Double) = Affine(x, 0.0, 0.0, y, 0.0, 0.0)
    }
}

/** One element of a path, as SwiftUI's `Path.Element` names them. */
sealed interface PathElement {
    data class Move(val to: Pt) : PathElement
    data class Line(val to: Pt) : PathElement
    data class Quad(val to: Pt, val control: Pt) : PathElement
    data class Curve(val to: Pt, val control1: Pt, val control2: Pt) : PathElement
    data object Close : PathElement
}

/**
 * The scene's path: the elements SwiftUI's `Path` would hold for the same calls, so `PenBatch` recognises the same
 * ellipses and flattens the same curves on both phones.
 */
class PenPath {
    val elements = ArrayList<PathElement>(8)
    private var current: Pt? = null
    private var start: Pt? = null

    fun moveTo(p: Pt): PenPath { elements += PathElement.Move(p); current = p; start = p; return this }

    fun lineTo(p: Pt): PenPath {
        if (current == null) return moveTo(p)
        elements += PathElement.Line(p); current = p; return this
    }

    fun quadTo(to: Pt, control: Pt): PenPath {
        if (current == null) moveTo(control)
        elements += PathElement.Quad(to, control); current = to; return this
    }

    fun curveTo(to: Pt, control1: Pt, control2: Pt): PenPath {
        if (current == null) moveTo(control1)
        elements += PathElement.Curve(to, control1, control2); current = to; return this
    }

    fun close(): PenPath {
        if (current != null) { elements += PathElement.Close; current = start }
        return this
    }

    fun addLines(points: List<Pt>): PenPath {
        points.forEachIndexed { i, p -> if (i == 0) moveTo(p) else lineTo(p) }
        return this
    }

    /**
     * Core Graphics' arc, angles in radians from +x toward +y. `clockwise` false sweeps toward growing angles, which a
     * top-down screen shows turning clockwise. A path with a current point first draws a line to the arc's start.
     */
    fun addArc(center: Pt, radius: Double, startAngle: Double, endAngle: Double, clockwise: Boolean): PenPath {
        var sweep = endAngle - startAngle
        val full = 2 * PI
        if (!clockwise) {
            if (sweep < 0) sweep = sweep % full + full
            if (sweep > full) sweep = full
        } else {
            if (sweep > 0) sweep = sweep % full - full
            if (sweep < -full) sweep = -full
        }
        val first = Pt(center.x + radius * cos(startAngle), center.y + radius * sin(startAngle))
        if (current == null) moveTo(first) else lineTo(first)
        if (sweep == 0.0) return this
        // Each piece turns at most a quarter, the most a cubic follows with no visible error.
        val pieces = maxOf(1, kotlin.math.ceil(abs(sweep) / (PI / 2) - 1e-9).toInt())
        val step = sweep / pieces
        val k = 4.0 / 3.0 * kotlin.math.tan(step / 4)
        var angle = startAngle
        for (i in 0 until pieces) {
            val next = angle + step
            val c0 = cos(angle); val s0 = sin(angle); val c1 = cos(next); val s1 = sin(next)
            curveTo(
                Pt(center.x + radius * c1, center.y + radius * s1),
                Pt(center.x + radius * (c0 - k * s0), center.y + radius * (s0 + k * c0)),
                Pt(center.x + radius * (c1 + k * s1), center.y + radius * (s1 - k * c1)),
            )
            angle = next
        }
        return this
    }

    companion object {
        /** The control distance Core Graphics gives each quarter of an ellipse. */
        const val KAPPA = 0.5522847498

        /** `Path(ellipseIn:)`: a move to the right end and four quarter curves turning toward growing angles. */
        fun ellipse(r: Rect): PenPath {
            val cx = r.midX; val cy = r.midY; val rx = r.width / 2; val ry = r.height / 2
            val kx = rx * KAPPA; val ky = ry * KAPPA
            return PenPath().apply {
                moveTo(Pt(r.maxX, cy))
                curveTo(Pt(cx, r.maxY), Pt(r.maxX, cy + ky), Pt(cx + kx, r.maxY))
                curveTo(Pt(r.minX, cy), Pt(cx - kx, r.maxY), Pt(r.minX, cy + ky))
                curveTo(Pt(cx, r.minY), Pt(r.minX, cy - ky), Pt(cx - kx, r.minY))
                curveTo(Pt(r.maxX, cy), Pt(cx + kx, r.minY), Pt(r.maxX, cy - ky))
                close()
            }
        }

        fun circle(center: Pt, radius: Double) = ellipse(Rect(center.x - radius, center.y - radius, radius * 2, radius * 2))

        /** `Path(CGRect)`. */
        fun rect(r: Rect) = PenPath().apply {
            moveTo(Pt(r.minX, r.minY)); lineTo(Pt(r.maxX, r.minY)); lineTo(Pt(r.maxX, r.maxY)); lineTo(Pt(r.minX, r.maxY)); close()
        }

        /**
         * A rounded rectangle. SwiftUI's continuous corners blend into the sides over a longer run; the only rounded
         * rectangle the scene draws is the 44-point selection square's thin outline, where circular corners of the
         * same radius differ by under half a pixel.
         */
        fun roundedRect(r: Rect, radius: Double): PenPath {
            val k = minOf(radius, r.width / 2, r.height / 2)
            val q = k * (1 - KAPPA)
            return PenPath().apply {
                moveTo(Pt(r.minX + k, r.minY))
                lineTo(Pt(r.maxX - k, r.minY))
                curveTo(Pt(r.maxX, r.minY + k), Pt(r.maxX - q, r.minY), Pt(r.maxX, r.minY + q))
                lineTo(Pt(r.maxX, r.maxY - k))
                curveTo(Pt(r.maxX - k, r.maxY), Pt(r.maxX, r.maxY - q), Pt(r.maxX - q, r.maxY))
                lineTo(Pt(r.minX + k, r.maxY))
                curveTo(Pt(r.minX, r.maxY - k), Pt(r.minX + q, r.maxY), Pt(r.minX, r.maxY - q))
                lineTo(Pt(r.minX, r.minY + k))
                curveTo(Pt(r.minX + k, r.minY), Pt(r.minX, r.minY + q), Pt(r.minX + q, r.minY))
                close()
            }
        }

        fun line(from: Pt, to: Pt) = PenPath().moveTo(from).lineTo(to)
    }
}
