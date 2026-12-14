package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.nio.file.Files

/**
 * INF-3830 piece 2 (done when: "each panel draws ... in the computer's order"), which INF-10380's plan carries to Android
 * as part android-panels: the phone's Panels column reads the computer's rails left top to right bottom. These replay the
 * desktop's own `arrangePanels` over the same layouts, which scripts/generate-phone-scene.ts records, and check the list
 * the column draws and the library's pins. The iPhone's `PhonePanelsTests`.
 */
class PhonePanelsTest {
    @Before fun words() = EnglishWords.use()

    @Test fun theColumnReadsAsTheComputersRails() {
        val all = iosFixture("PhonePanelOrder.generated.json").list
        assertEquals(6, all.size)
        for (reading in all) {
            val panels = reading["panels"].list.map {
                PhonePanelOrder.Panel(it["id"].text!!, PhonePanel.Placement(it["preferred"]["x"].text!!, it["preferred"]["y"].text!!), it["order"].whole!!)
            }
            val known = panels.map { it.id }.toSet()
            val layout = PhonePanelLayout.of(PhoneJson.obj("layout" to reading["layout"]))
            val column = PhonePanelOrder.column(layout, panels).filter { it in known }
            assertEquals(reading["name"].text, reading["column"].list.map { it.text }, column)
        }
    }

    private fun panel(id: String, present: Boolean = true, built: Boolean = true, by: String? = null, order: Int = 100): JsonElement = json(
        mapOf(
            "id" to id, "source" to if (by == null) "personal" else "installed", "by" to by, "title" to id.replaceFirstChar { it.uppercase() },
            "placement" to mapOf("x" to "left", "y" to "top"), "order" to order, "size" to "content", "present" to present, "ownPresence" to false,
            "moves" to false, "running" to false, "reads" to listOf("tasks.board"), "sql" to emptyList<String>(), "panel" to null,
            "frame" to if (built) mapOf("version" to "0123456789abcdef") else null, "cardViews" to emptyList<String>(),
            "cards" to emptyMap<String, Any>(), "header" to emptyList<Any>(), "commands" to emptyList<Any>(), "server" to null, "error" to null,
        ),
    )

    @Test fun theColumnDrawsWhatARailWouldDraw() {
        val snapshot = json(mapOf("extensions" to listOf(
            panel("tokens", order = 2), panel("absent", present = false), panel("broken", built = false),
            panel("hidden"), panel("reviews", by = "Review Desk", order = 1), mapOf("id" to "unreadable"),
        )))
        val shown = PhonePanelOrder.shown(PhonePanelList.decode(snapshot), PhonePanelLayout(hiddenPanels = mapOf("hidden" to true)))
        assertEquals(listOf("reviews", "tokens"), shown.map { it.id })
        // The captain, on the panel status mark: remove the "yours" label; only an added panel names its maker.
        assertEquals(listOf("Review Desk", null), shown.map { it.owner })
        assertEquals(listOf("installed", "yours"), shown.map { it.filesSource })
    }

    /**
     * The captain's own panel as the computer lists it with everything its status mark can say, in the desktop's words
     * (`PersonalExtensionView`): the mark reads stopped work first, then failing reads, a call waiting on them, paused work
     * and a call they turned down, as the desktop's `panelStatusSections` orders them.
     */
    @Test fun theStatusMarkSaysTheMostUrgentFirst() {
        val entry = (panel("tokens") as JsonObject) + mapOf(
            "integrationAsks" to json(listOf(
                mapOf("integration" to "int-1", "place" to "GitHub", "action" to "list_pulls", "label" to "Read from GitHub", "state" to "declined"),
                mapOf("integration" to "int-2", "place" to "Linear", "action" to "issues", "label" to "Read issues", "state" to "asking"),
            )),
            "paused" to json(mapOf("api" to 1, "serves" to listOf(2), "asked" to false)),
            "failing" to json(listOf(mapOf(
                "read" to mapOf("kind" to "background", "task" to "usage"), "since" to "2026-11-24T09:00:00.000Z", "tries" to 6,
                "answer" to "Error: 429 Too Many Requests: rate limit reached for this hour", "asked" to false,
            ))),
            "stopped" to json(mapOf("reason" to "unresponsive", "at" to "2026-11-24T10:00:00.000Z", "version" to "abc")),
        )
        val decoded = PhonePanelList.decode(json(mapOf("extensions" to listOf(JsonObject(entry))))).single()
        assertEquals(listOf("stopped", "failing", "asking", "paused", "declined"), decoded.statusSections.map { it.key })
        assertEquals(listOf("warn", "warn", "captain", "idle", "idle"), decoded.statusSections.map { it.tone })
        val rows = (decoded.statusSections[1] as PhonePanelStatus.Failing).reads
        assertEquals("usage", rows.first().task)
        assertEquals(6, rows.first().tries)
        // A panel the computer says nothing about draws no mark.
        assertTrue(PhonePanelList.decode(json(mapOf("extensions" to listOf(panel("quiet"))))).single().statusSections.isEmpty())
    }

    /** The desktop's `framedCode` shows paused only while no task builds the panel; the phone holds it back the same way. */
    @Test fun aPausedPanelATaskIsBuildingShowsNoPausedSection() {
        val paused = (panel("building") as JsonObject) + ("paused" to json(mapOf("api" to 1, "serves" to listOf(2), "asked" to false)))
        val building = PhonePanelList.decode(json(mapOf("extensions" to listOf(JsonObject(paused + ("running" to JsonPrimitive(true))))))).single()
        assertTrue(building.statusSections.isEmpty())
        val idle = PhonePanelList.decode(json(mapOf("extensions" to listOf(JsonObject(paused + ("running" to JsonPrimitive(false))))))).single()
        assertEquals(listOf("paused"), idle.statusSections.map { it.key })
    }

    @Test fun aLibraryFileThatFailsItsPinIsRefused() {
        val good = "export const a = 1;".toByteArray()
        fun answer(pin: String) = json(mapOf("version" to "1.0.0", "files" to listOf(mapOf(
            "path" to "boot.mjs", "integrity" to pin, "data" to java.util.Base64.getEncoder().encodeToString(good),
        ))))
        val library = PhonePanelLibrary.read(answer(PhonePanelFile.pin(good)), "1.0.0")
        assertArrayEquals(good, library.files["boot.mjs"]?.data)
        assertEquals(PhonePanelFailure.Integrity, runCatching { PhonePanelLibrary.read(answer(PhonePanelFile.pin("other".toByteArray())), "1.0.0") }.exceptionOrNull())
        assertEquals(PhonePanelFailure.NotServed, runCatching { PhonePanelLibrary.read(JsonNull, "1.0.0") }.exceptionOrNull())

        val caches = Files.createTempDirectory("phone-panels-tests").toFile()
        try {
            library.save(caches)
            assertEquals(library.files, PhonePanelLibrary.load(caches, "1.0.0")?.files)
            PhonePanelLibrary.folder(caches, "1.0.0").resolve("0.bin").writeText("tampered")
            assertNull(PhonePanelLibrary.load(caches, "1.0.0"))
        } finally {
            caches.deleteRecursively()
        }
    }

    /** One entry of `inf:plugins:app-panels` as the computer answers it: no source, maker or presence of its own. */
    private fun appPanel(id: String, title: String, order: Int, actions: List<String>? = null): JsonElement = json(
        buildMap {
            putAll(mapOf(
                "id" to id, "title" to title, "placement" to mapOf("x" to "right", "y" to "top"), "order" to order, "size" to "content",
                "ownPresence" to (id != "activity"), "moves" to false, "reads" to listOf("tasks.board"), "sql" to emptyList<String>(),
                "cardViews" to emptyList<String>(), "cards" to emptyMap<String, Any>(), "header" to emptyList<Any>(),
                "frame" to mapOf("version" to "89abcdef01234567"),
            ))
            if (actions != null) put("actions", actions)
        },
    )

    /**
     * Part 2 of the approved plan for the Batches panel's controls on the phone (the captain asked why the Batches panel on
     * their phone shows no Start or Pause buttons): the phone reads each panel's granted settings from both lists, hands a
     * page only those that live with the first mate, and none from a computer that does not take a panel's change from a
     * view, from one whose list names no grant, or while this phone may only read.
     */
    @Test fun aPanelsPageIsHandedOnlyTheSharedSettingsItWasGranted() {
        // The Batches panel's manifest grants these two; theme is a window's own and start-at-login the computer's own.
        val granted = listOf("project-batch-control", "project-batch-answer", "theme", "start-at-login")
        val batches = PhoneAppPanelList.decode(json(mapOf("panels" to listOf(appPanel("batches-panel", "Batches", 50, granted))))).single()
        assertEquals(granted, batches.actions)
        assertEquals(listOf("project-batch-control", "project-batch-answer"), batches.grantedChanges(on = true))
        assertEquals(emptyList<String>(), batches.grantedChanges(on = false))

        val listed = JsonObject((panel("look") as JsonObject) + ("actions" to json(granted)))
        val personal = PhonePanelList.decode(json(mapOf("extensions" to listOf(listed)))).single()
        assertEquals(listOf("project-batch-control", "project-batch-answer"), personal.grantedChanges(on = true))

        // An older computer lists no grant: its panels draw without a single setting to change.
        val older = PhoneAppPanelList.decode(json(mapOf("panels" to listOf(appPanel("batches-panel", "Batches", 50))))).single()
        assertEquals(emptyList<String>(), older.grantedChanges(on = true))
    }

    /** The captain, on INF-6295: show the built-in panels on the Panels tab "unless there's a dedicated native tab for it (tasks, activities)". */
    @Test fun theAppsOwnPanelsJoinTheColumnButTheOnesDrawnAsTabs() {
        val answer = json(mapOf("panels" to listOf(
            appPanel("activity", "Activity", 10), appPanel("now", "Tasks", 20), appPanel("automation", "Automation", 40),
            appPanel("batches-panel", "Batches", 50), appPanel("tokens", "Tokens", 60),
        )))
        val personal = PhonePanelList.decode(json(mapOf("extensions" to listOf(panel("tokens")))))
        val app = PhoneAppPanelList.decode(answer, besides = personal)
        assertEquals(listOf("automation", "batches-panel"), app.map { it.id })
        assertTrue(app.all { it.isApp && it.owner == null && it.filesSource == "app" && it.present })
    }

    @Test fun anAppPanelsFilesAreCheckedAgainstTheirPinsWhenReadAndWhenKept() {
        val panel = "export default () => null;".toByteArray()
        val cards = "export default {};".toByteArray()
        fun base64(bytes: ByteArray) = java.util.Base64.getEncoder().encodeToString(bytes)
        fun answer(cardsPin: String) = json(mapOf("builtFor" to "1.0.0", "files" to listOf(
            mapOf("path" to "panel.mjs", "integrity" to PhonePanelFile.pin(panel), "data" to base64(panel)),
            mapOf("path" to "cards.mjs", "integrity" to cardsPin, "data" to base64(cards)),
        )))
        val files = PhonePanelFiles.readPinned(answer(PhonePanelFile.pin(cards)))
        assertEquals("1.0.0", files.builtFor)
        assertArrayEquals(cards, files.files["cards.mjs"]?.data)
        assertEquals(PhonePanelFailure.Integrity, runCatching { PhonePanelFiles.readPinned(answer(PhonePanelFile.pin(panel))) }.exceptionOrNull())
        assertEquals(PhonePanelFailure.NotServed, runCatching { PhonePanelFiles.readPinned(JsonNull) }.exceptionOrNull())

        // Kept on the device by panel and version, and refused when a kept file no longer matches its pin.
        val caches = Files.createTempDirectory("phone-panels-tests").toFile()
        try {
            val folder = PhonePanelFiles.folder(caches, "knowledge", "89abcdef01234567")
            files.save(folder)
            val kept = PhonePanelFiles.load(folder)
            assertNotNull(kept)
            assertEquals("1.0.0", kept!!.builtFor)
            assertEquals(files.files, kept.files)
            val cardsFile = folder.list()!!.sorted().first { it.endsWith(".bin") }
            folder.resolve(cardsFile).writeText("tampered")
            assertNull(PhonePanelFiles.load(folder))
        } finally {
            caches.deleteRecursively()
        }
    }
}
