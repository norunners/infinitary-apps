package com.getinfinitary.app.scene

import com.getinfinitary.app.PhoneTheme

/**
 * The crew scene's painting, as the iPhone's `PhoneSceneRenderer.paint`: the warp's backdrop, the supernova's blast and a
 * meteor fidget's far sky, the crew, the first mate, the storm's nearest streaks, then the selection and brackets.
 * The main thread hands it a new [Input] when the board, the presence, the pan or the theme changes; the render thread
 * paints from the newest one each frame.
 */
class CrewScenePainter : SceneRenderer.ScenePainter {
    data class Input(
        val roster: PhoneSceneRoster,
        val state: CharacterState,
        val fold: CharacterFold = CharacterFold(),
        /** Where the scene's origin sits, in points from the surface's top left, and its zoom. */
        val offsetX: Double,
        val offsetY: Double,
        val scale: Double,
        val palette: CharacterPainter.Palette,
        /** The crewmate keyboard browsing selects, by its touch identity. */
        val selection: String? = null,
        /** The crewmate whose summary is open, by task id and the group it was opened in, which the brackets mark. */
        val bracketed: Pair<String, String>? = null,
        /** The project in light (`PhoneFocusLight`); null lights all. */
        val lit: String? = null,
        /** Whether `lit` names a computer rather than a project. */
        val litComputer: Boolean = false,
    )

    /**
     * The first mate's character. Each sight of the scene is a new one, as on the iPhone, where the scene is made again
     * each time the stage empties: only a character's first frame takes the greeting or the last-card fidget waiting
     * for it (`CharacterReactions`).
     */
    @Volatile var character = CharacterMotion()
        private set

    /** Hands the next sight a new character; called as the scene leaves the screen. */
    fun nextSight() { character = CharacterMotion() }
    val crew = PhoneSceneMotion({ android.os.SystemClock.uptimeMillis() / 1000.0 })

    @Volatile var input: Input? = null

    // The render thread's own.
    private val cache = CharacterPainter.Cache()
    private val lights = HashMap<String, Double>()

    override fun paint(pen: ScenePen, now: Double, still: Boolean, lightElapsed: Double): Boolean {
        val input = input ?: return false
        val roster = input.roster
        val clock = if (still) 0.0 else now
        val pose = if (still) CharacterPose.still(input.state, input.fold.folding, 0.0)
            else character.advance(clock, input.state, input.fold, cache.stormHome.asList())
        // A warp takes the home crew along, as the first mate's 280-point drawing plays it.
        val coreR = FIRSTMATE * 0.27
        val raw = crew.frame(
            roster, clock, still, CharacterWarp.frame(pose, coreR), CharacterSupernova.frame(pose, coreR),
            CharacterMeteors.frame(pose, coreR, cache.stormHome.asList()),
        )
        val (frame, lightMoving) = lit(raw, input.lit, input.litComputer, lightElapsed, if (still) 0.0 else PhoneTheme.surfaceMillis / 1000.0)
        val palette = input.palette
        pen.translateBy(input.offsetX, input.offsetY)
        pen.scaleBy(input.scale, input.scale)
        val home = Pt(roster.homeX, roster.height / 2)
        val ring = PhoneSceneRoster.ringScale
        crew.warp?.let { CharacterWarp.drawBackdrop(it, home, crew.riders, ring, palette, pen) }
        crew.supernova?.let { CharacterSupernova.drawBlast(it, home, ring, palette, pen) }
        val meteors = crew.meteors
        meteors?.let { CharacterMeteors.drawSky(it, home, ring, palette, false, pen) }
        PhoneCrewPainter.draw(frame, clock, still, pen, palette)
        val firstmate = pen.copy()
        firstmate.translateBy(roster.homeX - FIRSTMATE / 2, roster.height / 2 - FIRSTMATE / 2)
        CharacterPainter.draw(pose, firstmate, PenSize(FIRSTMATE, FIRSTMATE), cache, palette, "scene")
        meteors?.let { CharacterMeteors.drawSky(it, home, ring, palette, true, pen) }
        PhoneCrewPainter.drawMarks(frame, input.selection, input.bracketed, pen, palette)
        return lightMoving
    }

    /** The frame with each crewmate's light eased toward the lit project and folded into its alpha; nothing moves. */
    private fun lit(frame: PhoneSceneMotion.Frame, project: String?, byComputer: Boolean, elapsed: Double, duration: Double): Pair<PhoneSceneMotion.Frame, Boolean> {
        val members = frame.glyphs.map { PhoneFocusLight.Member(it.task.id, if (byComputer) PhoneSceneRoster.computerID(it.task) else it.task.projectId) }
        val moving = PhoneFocusLight.step(members, project, lights, elapsed, duration)
        if (lights.values.all { it == 1.0 }) return frame to moving
        val glyphs = frame.glyphs.map { glyph -> glyph.copy().also { it.alpha *= lights[it.task.id] ?: 1.0 } }
        return PhoneSceneMotion.Frame(glyphs, frame.marks, frame.packets, frame.links, frame.starJoins, frame.dust) to moving
    }

    companion object {
        /** The first mate's drawing, in points, as the iPhone's scene draws it. */
        const val FIRSTMATE = 280.0
    }
}
