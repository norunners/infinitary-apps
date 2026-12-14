package com.getinfinitary.app.scene

import kotlin.math.max
import kotlin.math.min

/**
 * One owner for the scene's placement: roster growth preserves the viewed world point, while a new connection centers
 * home. Whatever scrolls the scene must not also resize-anchor its content. Sizes and points are in the screen's points;
 * a scroll place is the top-left corner of the window onto the content.
 */
class PhoneSceneViewport(
    /** The scene's own size and the first mate's place in it, as the roster lays them out. */
    val scene: PenSize,
    val sceneHome: Pt,
    /** The window the scene shows through. */
    val size: PenSize,
    val generation: Int,
    scale: Double = 1.0,
) {
    val fit: Double = fittedScale(scene, size)
    val scale: Double = min(1.0, max(fit, scale))

    /** The scrollable content, the scene centered in it, and where home sits in it. */
    val content: PenSize
    val offset: PenSize
    val home: Pt

    init {
        val drawn = PenSize(scene.width * this.scale, scene.height * this.scale)
        val at = Pt(sceneHome.x * this.scale, sceneHome.y * this.scale)
        // Even a wide viewport can center home without asking for a negative scroll offset.
        val margin = if (this.scale == 1.0) max(0.0, size.width / 2 - at.x) else 0.0
        content = PenSize(max(drawn.width + margin * 2, size.width), max(drawn.height, size.height))
        offset = PenSize((content.width - drawn.width) / 2, (content.height - drawn.height) / 2)
        home = Pt(at.x + offset.width, at.y + offset.height)
    }

    val centered: Pt get() = clamped(Pt(home.x - size.width / 2, home.y - size.height / 2))

    /** Where the scroller goes for `point`, read in `read`: the same place around home, or home centered before any reading. */
    fun placing(point: Pt, readIn: PhoneSceneViewport?): Pt = readIn?.let { preserving(point, it) } ?: centered

    fun preserving(point: Pt, previous: PhoneSceneViewport): Pt {
        if (generation != previous.generation) return centered
        val from = Pt(previous.size.width / 2, previous.size.height / 2)
        val to = Pt(size.width / 2, size.height / 2)
        return placing(point, previous, from, to)
    }

    /** The viewport `magnification` times nearer, and the scroll place that keeps what is under `anchor` there. */
    fun zooming(magnification: Double, point: Pt, anchor: Pt): Pair<PhoneSceneViewport, Pt> {
        val next = PhoneSceneViewport(scene, sceneHome, size, generation, scale * magnification)
        return next to next.placing(point, this, anchor, anchor)
    }

    private fun placing(point: Pt, previous: PhoneSceneViewport, anchor: Pt, target: Pt): Pt {
        val ratio = scale / previous.scale
        val x = home.x + (point.x + anchor.x - previous.home.x) * ratio - target.x
        val y = home.y + (point.y + anchor.y - previous.home.y) * ratio - target.y
        return clamped(Pt(x, y))
    }

    fun clamped(point: Pt): Pt = Pt(
        min(max(0.0, content.width - size.width), max(0.0, point.x)),
        min(max(0.0, content.height - size.height), max(0.0, point.y)),
    )

    override fun equals(other: Any?): Boolean = other is PhoneSceneViewport && other.scene == scene && other.sceneHome == sceneHome &&
        other.size == size && other.generation == generation && other.scale == scale

    override fun hashCode(): Int = listOf(scene, sceneHome, size, generation, scale).hashCode()

    companion object {
        private fun fittedScale(scene: PenSize, size: PenSize): Double {
            // A stage in its first layout can briefly have no size; it cannot anchor a pinch yet.
            if (size.width <= 0 || size.height <= 0) return 1.0
            return minOf(1.0, size.width / max(1.0, scene.width), size.height / max(1.0, scene.height))
        }
    }
}

/**
 * The scene's place: the scroller's latest offset, or the one the scene last asked for until the scroller reads it, with
 * the viewport that place is in. Kept outside Compose's state so a pan never recomposes the scene. No viewport means no
 * place yet.
 */
class PanReading {
    var point = Pt.ZERO
    var viewport: PhoneSceneViewport? = null
}
