package com.getinfinitary.app.pictures

import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziComposeOptions
import com.github.takahirom.roborazzi.RoborazziComposeSetupOption
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.fontScale
import com.github.takahirom.roborazzi.locale
import com.github.takahirom.roborazzi.size
import com.github.takahirom.roborazzi.uiMode
import android.content.res.Configuration
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.annotation.GraphicsMode
import java.io.File
import javax.imageio.ImageIO

/**
 * The approved Android plan (INF-10335, its quality answer): every screen is pictured in light, dark, Arabic, 200%
 * text and the compact, wide and folded sizes on every Android check, and the check keeps the pictures as its
 * `android-pictures` artifact. Robolectric draws each with Android's own graphics on the JVM, so no emulator runs.
 */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreenPicturesTest(private val screen: PicturedScreen, private val variant: PictureVariant) {
    @Test
    fun picture() {
        val file = File(PICTURES, "${screen.name}-${variant.label}.png")
        val options = RoborazziComposeOptions {
            size(widthDp = variant.widthDp, heightDp = variant.heightDp)
            uiMode(if (variant.dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO)
            locale(variant.locale)
            fontScale(variant.fontScale)
            addOption(Xhdpi)
        }
        captureRoboImage(file, roborazziComposeOptions = options) { screen.content() }

        // The look's size reached the drawing: a picture at another size drew some other window.
        val picture = ImageIO.read(file)
        assertEquals(variant.widthDp * PICTURE_DENSITY, picture.width)
        assertEquals(variant.heightDp * PICTURE_DENSITY, picture.height)
    }

    private object Xhdpi : RoborazziComposeSetupOption {
        override fun configure(configBuilder: RoborazziComposeSetupOption.ConfigBuilder) {
            configBuilder.addRobolectricQualifier("xhdpi")
        }
    }

    companion object {
        /** Where android.yml uploads the pictures from. */
        private val PICTURES = File("build/outputs/roborazzi")

        @JvmStatic
        @Parameters(name = "{0}-{1}")
        fun cases(): List<Array<Any>> =
            PICTURED_SCREENS.flatMap { screen -> PictureVariant.entries.map { arrayOf(screen, it) } }
    }
}
