package com.getinfinitary.benchmark

import androidx.benchmark.macro.junit4.BaselineProfileRule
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
 * Writes the app's Baseline Profile, `app/src/main/generated/baselineProfiles/baseline-prof.txt`, from the paths a
 * person takes first: the app's start, joining a computer, Home's cards, the crew scene drawing and scrolling Tasks.
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {
    @get:Rule val rule = BaselineProfileRule()

    @Test fun generate() {
        TestHome.require()
        rule.collect(packageName = TestHome.PACKAGE, includeInStartupProfile = true) {
            pressHome()
            startActivityAndWait()
            join()
            // Seeds 24 crewmates and raises a card on every pass; answering it leaves the stage to the crew scene.
            TestHome.post("scene-drift-card")
            check(device.wait(Until.hasObject(By.res("card-row")), 30_000)) { "Home's card row never showed" }
            clearStage()
            Thread.sleep(3_000)
            // The same 24 crewmates fill Tasks past one screen, so its rows compile ahead of a first scroll.
            device.findObject(By.res("tab-tasks")).click()
            check(device.wait(Until.hasObject(By.res("tasks-list")), 10_000)) { "Tasks never showed its list" }
            val list = device.findObject(By.res("tasks-list"))
            list.setGestureMargin(device.displayHeight / 5)
            list.fling(Direction.DOWN); device.waitForIdle()
            list.fling(Direction.UP); device.waitForIdle()
            device.findObject(By.res("tab-home")).click()
        }
    }
}
