package com.getinfinitary.app.scene

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Port the crew scene's painters and replay the desktop traces from generate-phone-scene.ts. The iPhone's own intent
 * (PhoneSceneRosterTests): the approved pan-and-zoom plan keeps the camera's zoom between the scale that fits the whole
 * stage and full size, around the point under the pinch.
 */
class PhoneSceneViewportTest {
    @Test
    fun cameraZoomKeepsTheSceneBetweenStageFitAndFullSize() {
        // The stage shows a scene wider than either phone viewport.
        val full = PhoneSceneViewport(PenSize(1200.0, 560.0), Pt(420.0, 280.0), PenSize(400.0, 500.0), 1)
        val anchor = Pt(300.0, 250.0)
        val (middle, point) = full.zooming(0.8, full.centered, anchor)
        assertEquals(0.8, middle.scale, 0.0)
        assertEquals(116.0, point.x, 0.000001)
        assertEquals(0.0, point.y, 0.000001)
        val (fitted, fitPoint) = middle.zooming(0.01, point, anchor)
        assertEquals(1.0 / 3.0, fitted.scale, 0.000001)
        assertEquals(0.0, fitPoint.x, 0.0); assertEquals(0.0, fitPoint.y, 0.0)
        val (back, _) = fitted.zooming(100.0, fitPoint, anchor)
        assertEquals(1.0, back.scale, 0.0)
    }
}
