package com.getinfinitary.benchmark

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.ExperimentalMetricApi
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.TraceSectionMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import com.getinfinitary.benchmark.TestHome.clearStage
import com.getinfinitary.benchmark.TestHome.join
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The goal's frame-timing journeys (INF-10376): "Macrobenchmark journeys record frame timing for an idle 24-crew scene,
 * a card swipe and a Tasks scroll". The scene draws on its own thread, outside Compose's frames, so its journey reads
 * the renderer's own `CrewScene#frame` sections; the card swipe and the Tasks scroll read Compose's frames.
 */
@OptIn(ExperimentalMetricApi::class)
@RunWith(AndroidJUnit4::class)
class HomeBenchmarks {
    @get:Rule val rule = MacrobenchmarkRule()

    @Test fun idleCrewScene() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = listOf(
                TraceSectionMetric("CrewScene#frame", TraceSectionMetric.Mode.Average),
                TraceSectionMetric("CrewScene#frame", TraceSectionMetric.Mode.Max),
                TraceSectionMetric("CrewScene#frame", TraceSectionMetric.Mode.Count),
            ),
            compilationMode = CompilationMode.Partial(),
            // Cold: a process already running when the trace starts records the renderer's sections only some of the
            // time (12 to 417 of about 400 frames across warm passes on the emulator); one started under the trace
            // records every frame.
            startupMode = StartupMode.COLD,
            iterations = 5,
            setupBlock = {
                join()
                // Seeds 24 crewmates and raises one card, which the journey answers so the stage holds the scene alone.
                TestHome.post("scene-drift-card")
                clearStage()
                pressHome()
            },
        ) {
            startActivityAndWait()
            device.wait(Until.hasObject(By.res("settings-button")), 10_000)
            Thread.sleep(IDLE_MILLIS)
        }
    }

    @Test fun cardSwipe() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Partial(),
            startupMode = StartupMode.WARM,
            iterations = 5,
            setupBlock = {
                join()
                // Three cards in the row, the second a long decision.
                TestHome.postOnce("revised-scroll-card")
                pressHome()
                startActivityAndWait()
                check(device.wait(Until.hasObject(By.res("card-row")), 30_000)) { "Home's card row never showed" }
            },
        ) {
            val row = device.findObject(By.res("card-row"))
            row.setGestureMargin(device.displayWidth / 5)
            repeat(2) { row.fling(Direction.RIGHT); device.waitForIdle() }
            repeat(2) { row.fling(Direction.LEFT); device.waitForIdle() }
        }
    }

    @Test fun tasksScroll() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Partial(),
            startupMode = StartupMode.WARM,
            iterations = 5,
            setupBlock = {
                join()
                // 24 working crewmates fill Tasks past one screen; the card it raises is answered so Home is clear.
                TestHome.postOnce("scene-drift-card")
                clearStage()
                pressHome()
                startActivityAndWait()
                device.findObject(By.res("tab-tasks")).click()
                check(device.wait(Until.hasObject(By.res("tasks-list")), 10_000)) { "Tasks never showed its list" }
            },
        ) {
            val list = device.findObject(By.res("tasks-list"))
            list.setGestureMargin(device.displayHeight / 5)
            repeat(2) { list.fling(Direction.DOWN); device.waitForIdle() }
            repeat(2) { list.fling(Direction.UP); device.waitForIdle() }
        }
    }

    companion object {
        /** Long enough for the governor to read heat twice and the scene to settle. */
        const val IDLE_MILLIS = 6_000L
    }
}
