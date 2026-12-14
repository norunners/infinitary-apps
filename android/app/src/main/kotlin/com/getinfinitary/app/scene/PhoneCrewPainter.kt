package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterPainter.Palette
import com.getinfinitary.app.scene.CharacterPainter.RGB
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** Solids share the desktop's vertices, edges, depth projection, heat, the banked background-wait ring and the waiting-on-you beacon. */
object PhoneCrewPainter {
    /** The theme's control corner radius, in points, which the browsing outline rounds by. */
    private const val CONTROL_RADIUS = 10.0
    private val WARM_WHITE = RGB(255.0, 246.0, 230.0)
    private val STAR_WHITE = RGB(255.0, 244.0, 224.0)

    private fun circle(at: Pt, r: Double) = circlePath(at.x, at.y, r)
    private fun fade(color: RGB, alpha: Double, center: Pt, r: Double): Shading =
        Shading.Radial(PenGradient.colors(color.color(alpha), color.color(0.0)), center, 0.0, r)
    private fun solid(color: PenColor): Shading = Shading.Color(color)

    fun draw(frame: PhoneSceneMotion.Frame, now: Double, still: Boolean, pen: ScenePen, palette: Palette) {
        // The large fleet's star dust lies under everything else, each grain its own mix of the accent and the quiet foreground.
        for (grain in frame.dust) if (grain.alpha > 0.005) {
            pen.fill(circle(grain.point, grain.size), solid(palette.acc.mix(palette.quiet, grain.tint).color(grain.alpha * palette.boost)))
        }
        // As on the desktop, no orbit is outlined and another computer's group has no ring at its center.
        for (link in frame.links) {
            val from = link.from; val to = link.to
            val path = PenPath().moveTo(from).lineTo(to)
            val angle = atan2(to.y - from.y, to.x - from.x); val at = Pt(to.x - cos(angle) * 20, to.y - sin(angle) * 20)
            path.moveTo(Pt(at.x - cos(angle - 0.5) * 6, at.y - sin(angle - 0.5) * 6))
            path.lineTo(at); path.lineTo(Pt(at.x - cos(angle + 0.5) * 6, at.y - sin(angle + 0.5) * 6))
            pen.stroke(
                path, solid((if (link.review) palette.hot else palette.dim).color(0.5)),
                StrokeStyle(lineWidth = 1.0, dash = if (link.review) emptyList() else listOf(3.0, 4.0)),
            )
        }
        for (mark in frame.marks) program(mark, pen, palette)
        // The hairline joining the fixed stars lies under them.
        if (frame.starJoins.isNotEmpty()) {
            val byId = HashMap<String, SceneGlyph>(); for (glyph in frame.glyphs) byId.putIfAbsent(glyph.taskId, glyph)
            for ((fromId, toId) in frame.starJoins) {
                val from = byId[fromId]; val to = byId[toId]
                if (from != null && to != null) starJoin(from, to, pen, palette)
            }
        }
        for (glyph in frame.glyphs) {
            streak(glyph, pen, palette)
            draw(glyph, now, still, pen, palette)
        }
        for (packet in frame.packets) {
            pen.fill(circle(packet.point, 5.0), fade(palette.acc, 0.6 * packet.strength, packet.point, 5.0))
            pen.fill(circle(packet.point, 2.0), solid(palette.acc.color(packet.strength)))
        }
    }

    /**
     * A program as the desktop's drawConstellation draws it: the faint rings its running parts circle on, brighter in
     * front of the mark, the mark, and the gem inside it, one wire for each share of the program finished.
     */
    private fun program(mark: PhoneSceneMotion.Mark, pen: ScenePen, palette: Palette) {
        val tuning = CharacterCatalog.shared.program
        for (line in mark.rings) {
            for (i in 1 until line.size) {
                pen.stroke(
                    PenPath.line(line[i - 1].point, line[i].point),
                    solid(palette.dim.color(if (line[i - 1].near) tuning["ringLineNear"]!! else tuning["ringLineFar"]!!)), 1.0,
                )
            }
        }
        pen.stroke(circle(mark.point, tuning["rootMarkPx"]!!), solid(palette.acc.color(0.8)), 1.2)
        if (mark.gem <= 0) return
        val solidShape = CharacterCatalog.shared.solids["high"]!!; val px = tuning["gemPx"]!!
        val ca = cos(mark.spin); val sa = sin(mark.spin); val cb = cos(mark.spin * 0.6); val sb = sin(mark.spin * 0.6)
        val at = solidShape.v.map { v ->
            val x1 = v[0] * ca - v[2] * sa; val z1 = v[0] * sa + v[2] * ca
            Pt(mark.point.x + x1 * px, mark.point.y + (v[1] * cb - z1 * sb) * px) to v[1] * sb + z1 * cb
        }
        val wires = CharacterCatalog.shared.gemWires
        val count = max(1, SeatBook.swiftRound(wires.size * min(1.0, mark.gem)).toInt())
        for (wire in wires.take(count)) {
            val (a, za) = at[wire[0]]; val (b, zb) = at[wire[1]]
            pen.stroke(PenPath.line(a, b), solid(palette.acc.color(min(1.0, (0.34 + 0.1 * (za + zb)) * palette.boost))), 1.0)
        }
    }

    /** The corner brackets round the crewmate whose summary is open, as the desktop draws them: five points a side. */
    fun brackets(square: Rect, reach: Double): PenPath {
        val arm = 5.0; val box = Rect(square.midX - reach, square.midY - reach, 2 * reach, 2 * reach)
        val path = PenPath()
        for ((corner, dx, dy) in listOf(
            Triple(Pt(box.minX, box.minY), 1.0, 1.0), Triple(Pt(box.maxX, box.minY), -1.0, 1.0),
            Triple(Pt(box.minX, box.maxY), 1.0, -1.0), Triple(Pt(box.maxX, box.maxY), -1.0, -1.0),
        )) {
            path.moveTo(Pt(corner.x + dx * arm, corner.y))
            path.lineTo(corner)
            path.lineTo(Pt(corner.x, corner.y + dy * arm))
        }
        return path
    }

    /**
     * Keyboard browsing's accent outline round the selected crewmate's 44-point square, and the desktop's corner brackets
     * round the crewmate whose summary is open, drawn with the frame they belong to. `bracketed` is its task id and the
     * group it was opened in.
     */
    fun drawMarks(frame: PhoneSceneMotion.Frame, selection: String?, bracketed: Pair<String, String>?, pen: ScenePen, palette: Palette) {
        if (selection == null && bracketed == null) return
        class Target(val id: String, val task: String, val computer: String, val point: Pt, val reach: Double)
        val glyphs = frame.glyphs.map { Target(it.taskId, it.taskId, it.group, it.point, it.size / 2 + 4) }
        val marks = frame.marks.map { Target(it.id, it.task.id, it.computerID, it.point, CharacterCatalog.shared.program["rootMarkPx"]!! + 4) }
        for (target in glyphs + marks) {
            val square = PhoneSceneTouches.square(target.point)
            if (selection == target.id) pen.stroke(PenPath.roundedRect(square, CONTROL_RADIUS), solid(palette.accent), 1.5)
            if (bracketed != null && bracketed.first == target.task && bracketed.second == target.computer) {
                pen.stroke(brackets(square, target.reach), solid(palette.muted), 1.0)
            }
        }
    }

    /** A fixed star's light: the crewmate's own, lifted toward white, as the desktop's starColor. */
    private fun starColor(glyph: SceneGlyph, palette: Palette): RGB {
        val work = if (glyph.unknown) 0.0 else glyph.work; val wait = if (glyph.unknown) 0.0 else glyph.wait
        return palette.acc.mix(palette.hot, max(work, wait * glyph.job)).mix(STAR_WHITE, CharacterCatalog.shared.fixedStars.lift)
    }

    /** The hairline between two fixed stars, in the later star's light, leaving a gap round each solid. */
    private fun starJoin(from: SceneGlyph, to: SceneGlyph, pen: ScenePen, palette: Palette) {
        val stars = CharacterCatalog.shared.fixedStars
        val dx = to.point.x - from.point.x; val dy = to.point.y - from.point.y; val length = hypot(dx, dy); val gap = from.size * stars.joinGap
        if (length <= gap * 2) return
        val k = min(from.star, to.star) * min(from.alpha, to.alpha)
        if (k <= 0.01) return
        val path = PenPath.line(
            Pt(from.point.x + dx / length * gap, from.point.y + dy / length * gap),
            Pt(to.point.x - dx / length * gap, to.point.y - dy / length * gap),
        )
        pen.stroke(path, solid(starColor(to, palette).color(min(1.0, stars.joinLight * k * palette.boost))), StrokeStyle(lineWidth = 1.0, lineCap = LineCap.ROUND))
    }

    /**
     * The glint of a fixed star, as the desktop's drawGlint: a glow one glyph across and four tapered rays, the long ones
     * up and down, breathing with its twinkle, under the solid.
     */
    private fun glint(glyph: SceneGlyph, at: Pt, pen: ScenePen, palette: Palette) {
        val on = glyph.star * glyph.alpha * glyph.unfold
        if (on <= 0.01) return
        val stars = CharacterCatalog.shared.fixedStars; val tw = glyph.twinkle; val color = starColor(glyph, palette)
        val a = on * (stars.light + stars.twinkleLight * tw) * palette.boost
        val s = glyph.size; val long = stars.rays * s * (1 + stars.twinkleLength * tw)
        pen.fill(circle(at, s), fade(color, stars.glow * a, at, s))
        val w = stars.rayWidth
        for ((dx, dy, share) in listOf(Triple(0.0, -1.0, 1.0), Triple(0.0, 1.0, 1.0), Triple(-1.0, 0.0, stars.sideRay), Triple(1.0, 0.0, stars.sideRay))) {
            val tip = Pt(at.x + dx * long * share, at.y + dy * long * share)
            val ray = PenGradient(listOf(PenGradient.Stop(color.color(a), 0.0), PenGradient.Stop(color.color(a * 0.5), 0.4), PenGradient.Stop(color.color(0.0), 1.0)))
            val path = PenPath().moveTo(Pt(at.x - dy * w, at.y + dx * w)).lineTo(tip).lineTo(Pt(at.x + dy * w, at.y - dx * w)).close()
            pen.fill(path, Shading.Linear(ray, at, tip))
        }
    }

    /** A warp rider's light trail (CharacterWarp.ride), in its own light lifted toward white, thinning and fading away from it. */
    private fun streak(glyph: SceneGlyph, pen: ScenePen, palette: Palette) {
        val points = glyph.streak; val segments = points.size - 1
        if (segments <= 0 || glyph.unfold <= 0.01) return
        val color = palette.acc.mix(palette.hot, if (glyph.unknown) 0.0 else max(glyph.work, glyph.wait * glyph.job)).mix(WARM_WHITE, 0.25)
        for (i in 0 until segments) {
            val fade = 1 - i.toDouble() / segments
            pen.stroke(
                PenPath.line(points[i], points[i + 1]),
                solid(color.color(min(1.0, 0.42 * fade * fade * glyph.alpha * glyph.unfold * palette.boost))),
                StrokeStyle(lineWidth = max(0.6, glyph.size * 0.2 * fade), lineCap = LineCap.ROUND),
            )
        }
    }

    private fun draw(glyph: SceneGlyph, now: Double, still: Boolean, pen: ScenePen, palette: Palette) {
        val solids = CharacterCatalog.shared.solids
        val shape = solids[glyph.task.tier ?: "low"] ?: solids["low"]!!
        val work = if (glyph.unknown) 0.0 else glyph.work
        // A background wait banks to idle strength; its wires stay ember only for local work, ice cyan for checks.
        val waits = CharacterCatalog.shared.wait; val wait = if (glyph.unknown) 0.0 else glyph.wait
        // A supernova's flash and kick or a passing meteor light it toward white, as the desktop's flash does.
        val color = palette.acc.mix(palette.hot, max(work, wait * glyph.job)).mix(WARM_WHITE, min(1.0, glyph.flash * 0.5))
        val beacon = CharacterCatalog.shared.captain
        val working = 0.55 + 0.45 * work; val banked = working + (waits["strength"]!! - working) * wait
        val strength = (banked + (beacon["wire"]!! - banked) * glyph.captain) * glyph.alpha * (if (glyph.unknown) 0.45 else 1.0) * palette.boost
        val jitter = glyph.nudge * 3
        val at = Pt(glyph.point.x + CharacterSky.twinkle(now * 14) * jitter, glyph.point.y + CharacterSky.twinkle(now * 13) * jitter)
        val radius = glyph.size * 0.4; val angle = glyph.spin
        val points = shape.v.map { v ->
            val x = v[0] * cos(angle) - v[2] * sin(angle); val z = v[0] * sin(angle) + v[2] * cos(angle)
            val y = v[1] * cos(angle * 0.6) - z * sin(angle * 0.6); val z2 = v[1] * sin(angle * 0.6) + z * cos(angle * 0.6)
            val depth = 3 / (3 - z2)
            Pt(at.x + x * depth * radius * glyph.unfold, at.y + y * depth * radius * glyph.unfold) to depth
        }
        glint(glyph, at, pen, palette)
        // The beacon: the Waiting on you ring under a soft halo, breathing; a still frame holds mid light.
        val waiting = glyph.captain * glyph.alpha * glyph.unfold
        if (waiting > 0.01) {
            val breath = if (still) 0.5 else 0.5 - 0.5 * cos(2 * PI * (now - glyph.captainSince) / (beacon["breathMs"]!! / 1000))
            val haloR = glyph.size * beacon["haloReach"]!!; val haloA = beacon["halo"]!! * (0.4 + 0.6 * breath) * waiting
            pen.fill(circle(at, haloR), fade(palette.acc, haloA, at, haloR))
            val ringR = glyph.size * beacon["ring"]!! * (1 + beacon["swell"]!! * (breath - 0.5))
            val light = (beacon["lo"]!! + (beacon["hi"]!! - beacon["lo"]!!) * breath) * waiting * palette.boost
            pen.stroke(circle(at, ringR), solid(palette.acc.color(min(1.0, light))), beacon["line"]!!)
        }
        val spill = glyph.flicker * CharacterCatalog.shared.flicker["glowSpill"]!!
        if (work > 0 || spill > 0) {
            val halo = glyph.size * (0.95 + 0.2 * spill); val alpha = (0.14 * work + 0.5 * spill) * glyph.alpha * glyph.unfold
            pen.fill(circle(at, halo), fade(color, alpha, at, halo))
        }
        if (glyph.unfold < 1) pen.fill(circle(at, 2.8 * (1 - glyph.unfold)), solid(palette.acc.color(glyph.alpha)))
        // The wait ring: dashed, never the beacon's full ring, with a brighter arc travelling round it; a still frame holds it whole.
        val ringK = wait * glyph.alpha * glyph.unfold
        if (ringK > 0.01 && glyph.batch) {
            val gate = CharacterCatalog.shared.batch
            val half = gate["arcDeg"]!! * PI / 360
            val turn = if (glyph.batchRunning && !still) now * gate["turnRadPerS"]!! else 0.0
            for (middle in listOf(0.0, PI)) {
                val arc = PenPath().addArc(at, glyph.size * gate["ring"]!!, middle - half + turn, middle + half + turn, false)
                pen.stroke(arc, solid(palette.acc.color(min(1.0, gate["alpha"]!! * ringK * palette.boost))), StrokeStyle(lineWidth = gate["line"]!!, lineCap = LineCap.ROUND))
            }
        } else if (ringK > 0.01) {
            val ringR = glyph.size * waits["ring"]!!; val dash = 2 * PI * ringR / waits["dashes"]!!
            pen.stroke(
                circle(at, ringR), solid(palette.acc.color(min(1.0, (if (still) 0.6 else 0.3) * ringK * palette.boost))),
                StrokeStyle(lineWidth = 1.0, dash = listOf(dash * waits["dashShare"]!!, dash * (1 - waits["dashShare"]!!))),
            )
            if (!still) {
                val arc = CharacterSky.path(20) { t ->
                    val a = now * waits["arcRate"]!! + t * waits["arc"]!!
                    Pt(at.x + cos(a) * ringR, at.y + sin(a) * ringR)
                }
                pen.stroke(arc, solid(palette.acc.mix(STAR_WHITE, 0.2).color(min(1.0, 0.9 * ringK))), StrokeStyle(lineWidth = 1.4, lineCap = LineCap.ROUND))
            }
        }
        val width = max(1.0, min(1.6, 1.4 * glyph.size / 30)) * shape.ink[1]
        for ((index, edge) in shape.e.withIndex()) {
            val a = points[edge[0]]; val b = points[edge[1]]; val flicker = glyph.flicker * CharacterFlicker.wire(index, now * 1000)
            val alpha = max(0.35, min(0.9, 0.4 + ((a.second + b.second) / 2 - 0.85) * 0.9)) * strength * shape.ink[0]
            pen.stroke(
                PenPath.line(a.first, b.first), solid(color.mix(WARM_WHITE, min(1.0, flicker * 0.7)).color(min(1.0, alpha * (1 + 0.9 * flicker)))),
                StrokeStyle(lineWidth = width, lineCap = LineCap.ROUND),
            )
        }
        if (work > 0.05 && glyph.unfold > 0.9 && !still) {
            val cycle = now / 0.9; val fraction = cycle - floor(cycle)
            if (fraction < 0.3) {
                val edge = shape.e[cycle.toInt() % shape.e.size]
                pen.stroke(
                    PenPath.line(points[edge[0]].first, points[edge[1]].first),
                    solid(color.mix(WARM_WHITE, 0.75).color(sin(fraction / 0.3 * PI) * work * glyph.alpha)), width * 0.6,
                )
            }
        }
        for (index in 0 until (shape.nodes ?: points.size)) {
            val point = points[index]; val pulse = 1 + 0.5 * work * max(0.0, sin(now / 0.3 + index * 1.3))
            val r = 1.2 * glyph.size / 28 * pulse * (0.4 + 0.6 * glyph.unfold) * shape.ink[2]
            pen.fill(circle(point.first, r), solid(color.color(max(0.5, min(1.0, 0.5 + (point.second - 0.85) * 0.8)) * strength * shape.ink[0])))
        }
    }
}
