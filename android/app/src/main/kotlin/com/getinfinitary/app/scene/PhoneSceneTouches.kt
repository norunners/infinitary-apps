package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneMessages

/**
 * The crew answer touch, the keyboard and accessibility from the frame the render thread drew, read only when a touch, a
 * key or an accessibility query arrives, so nothing lays out a control per crewmate every frame. Each crewmate and
 * program keeps its 44-point square, nearer centers winning where squares overlap ([cell]).
 */
object PhoneSceneTouches {
    /** A crewmate or program as touch and accessibility read it, its point in the scroller's content. */
    data class Target(val id: String, val task: SceneTask, val computer: String, val point: Pt, val label: String, val words: String)

    /**
     * Every crewmate and program `frame` drew, in content coordinates (`offset` and `scale` are the viewport's), in the
     * roster's order.
     */
    fun targets(frame: PhoneSceneMotion.Frame, roster: PhoneSceneRoster, offset: PenSize, scale: Double): List<Target> {
        fun shifted(point: Pt) = Pt(point.x * scale + offset.width, point.y * scale + offset.height)
        val glyphs = frame.glyphs.map { glyph ->
            val computer = roster.computers.firstOrNull { it.id == glyph.group }
            val words = computer?.let { PhoneSceneRoster.words(glyph.task, it) } ?: glyph.task.state
            Target(glyph.taskId, glyph.task, glyph.group, shifted(glyph.point), glyph.task.key + ", " + glyph.task.title, words) to
                (roster.order[glyph.taskId] ?: roster.tasks.size)
        }
        val marks = frame.marks.map { mark ->
            Target(
                mark.id, mark.task, mark.computerID, shifted(mark.point), mark.task.key + ", " + mark.task.title,
                PhoneMessages.`phoneSceneProgramParts`(mark.parts.size),
            ) to (roster.order[mark.task.id] ?: roster.tasks.size)
        }
        return (glyphs + marks).sortedWith(compareBy<Pair<Target, Int>>({ it.second }, { it.first.id })).map { it.first }
    }

    /** The target whose 44-point square holds `point`, the nearer center winning where squares overlap. */
    fun target(at: Pt, targets: List<Target>): Target? {
        val centers = targets.map { it.point }
        return targets.firstOrNull { contains(cell(it.point, centers, square(it.point)), at) }
    }

    fun square(point: Pt): Rect = Rect(point.x - 22, point.y - 22, 44.0, 44.0)

    /**
     * The part of `rect` that answers touch for the crewmate at `center`: the square, cut wherever another crewmate's
     * center is nearer, so overlapping squares never let a neighbor take a tap aimed at a crewmate's own center.
     */
    fun cell(center: Pt, neighbors: List<Pt>, rect: Rect): List<Pt> {
        var polygon = listOf(Pt(rect.minX, rect.minY), Pt(rect.maxX, rect.minY), Pt(rect.maxX, rect.maxY), Pt(rect.minX, rect.maxY))
        val mid = Pt(rect.midX, rect.midY)
        for (other in neighbors) {
            val nx = other.x - center.x; val ny = other.y - center.y
            val reach = nx * nx + ny * ny
            if (reach == 0.0 || reach > 2 * rect.width * rect.width) continue
            // Keep the half nearer this center: (p - mid) . n <= |n|^2 / 2.
            fun side(p: Pt) = (p.x - mid.x) * nx + (p.y - mid.y) * ny - reach / 2
            val kept = ArrayList<Pt>()
            for ((i, a) in polygon.withIndex()) {
                val b = polygon[(i + 1) % polygon.size]; val sa = side(a); val sb = side(b)
                if (sa <= 0) kept += a
                if ((sa < 0) != (sb < 0) && sa != sb) {
                    val t = sa / (sa - sb)
                    kept += Pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
                }
            }
            polygon = kept
        }
        return polygon
    }

    /** Whether the closed polygon holds `point`, as a filled path's hit test does. */
    fun contains(polygon: List<Pt>, point: Pt): Boolean {
        if (polygon.size < 3) return false
        var inside = false
        var j = polygon.size - 1
        for (i in polygon.indices) {
            val a = polygon[i]; val b = polygon[j]
            if ((a.y > point.y) != (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside
            j = i
        }
        return inside
    }

    /** A crewmate or program keyboard browsing can select, its point in the scene's own coordinates. */
    data class KeyboardTarget(val id: String, val task: SceneTask, val computer: String, val point: Pt)

    /** What keyboard browsing steps through on `frame`, in the roster's order: its crew and the program marks it still holds. */
    fun keyboardTargets(frame: PhoneSceneMotion.Frame, roster: PhoneSceneRoster): List<KeyboardTarget> {
        val glyphs = frame.glyphs.filter { roster.order[it.taskId] != null }.map { KeyboardTarget(it.taskId, it.task, it.group, it.point) }
        val marks = frame.marks.filter { mark ->
            roster.computers.any { computer -> computer.id == mark.computerID && computer.programs.any { it.id == mark.task.id } }
        }.map { KeyboardTarget(it.id, it.task, it.computerID, it.point) }
        return (glyphs + marks).sortedWith(
            compareBy<KeyboardTarget>({ roster.order[it.task.id] ?: roster.tasks.size }, { it.id }),
        )
    }

    /** Tab's step: the target after `selected`, the first when none is, and the scroll place that centers it; null with none to select. */
    fun browseNext(targets: List<KeyboardTarget>, selected: String?, viewport: PhoneSceneViewport): Pair<KeyboardTarget, Pt>? {
        if (targets.isEmpty()) return null
        val index = selected?.let { id -> targets.indexOfFirst { it.id == id } } ?: -1
        val target = targets[(index + 1) % targets.size]
        return target to viewport.clamped(
            Pt(
                target.point.x * viewport.scale + viewport.offset.width - viewport.size.width / 2,
                target.point.y * viewport.scale + viewport.offset.height - viewport.size.height / 2,
            ),
        )
    }

    /** The plus and minus keys' zoom (1.25 and 0.8) about the window's middle: the new viewport and its scroll place. */
    fun zoom(factor: Double, viewport: PhoneSceneViewport, pan: Pt): Pair<PhoneSceneViewport, Pt> =
        viewport.zooming(factor, pan, Pt(viewport.size.width / 2, viewport.size.height / 2))

    /** The 0 key: back to full size, home centered. */
    fun resetZoom(viewport: PhoneSceneViewport, pan: Pt): Pair<PhoneSceneViewport, Pt> {
        val (full, _) = viewport.zooming(1 / viewport.scale, pan, Pt.ZERO)
        return full to full.centered
    }

    /** An arrow key's pan, 44 points a press. */
    fun panBy(dx: Double, dy: Double, viewport: PhoneSceneViewport, pan: Pt): Pt = viewport.clamped(Pt(pan.x + dx, pan.y + dy))
}
