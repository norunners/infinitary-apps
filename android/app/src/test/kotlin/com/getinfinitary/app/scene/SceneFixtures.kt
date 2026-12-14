package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneJson
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import java.io.File

/** The scene's generated catalog and the desktop's recorded readings, as the JVM tests read them. */
object SceneFixtures {
    init {
        // Gradle runs the app's JVM tests in the module folder, where the app's own asset sits.
        CharacterCatalog.install { File("src/main/assets/PhoneSceneData.generated.json").readText() }
    }

    /** Installs the catalog; call before the first read of `CharacterCatalog.shared`. */
    fun install() = Unit

    /** A fixture written by scripts/generate-phone-scene.ts from the desktop's own code. */
    fun readings(name: String): JsonElement =
        PhoneJson.parse(javaClass.classLoader!!.getResource("fixtures/$name.generated.json")!!.readText())

    fun close(expected: Double, actual: Double, tolerance: Double, label: String) = assertEquals(label, expected, actual, tolerance)
}
