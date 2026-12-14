package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.security.MessageDigest
import java.util.Base64

/**
 * The captain's panels on the phone, the iPhone kit's `PhonePanels.swift` (docs/android.md, "Panels"). The computer
 * answers its panels (`inf:plugins:personal:list`) and its layout (`inf:shell:preferences`); the phone draws the ones a
 * rail on the computer would draw, as one column in the rails' order, each from its own files and the library they were
 * built for.
 */
data class PhonePanel(
    val id: String,
    /** "personal" for the captain's own, "installed" for an added plugin's, "app" for one of the app's own. */
    val source: String,
    /** An added plugin's name, the header's owner word; null for the captain's own. */
    val by: String?,
    val title: String,
    val placement: Placement,
    val order: Int,
    /** "content" asks for its own height; "fill" for the room its rail has. */
    val size: String,
    val present: Boolean,
    /** Its own code decides whether it shows (`rail.show`). */
    val ownPresence: Boolean,
    val moves: Boolean,
    /** A task is building it right now; an older computer that sends none reads as not. */
    val running: Boolean?,
    val reads: List<String>,
    val sql: List<String>,
    /** The version of its built code, or null when it has none built. */
    val frameVersion: String?,
    /** Its background work's actions, or null when it has none. */
    val server: List<String>?,
    val stopped: String?,
    val paused: Paused?,
    val integrationAsks: List<IntegrationAsk>,
    val failing: List<FailingRead>,
    val cardViews: List<String>,
    val cards: Map<String, PhonePanelCardDeclaration>,
    val header: List<PhonePanelHeaderButton>,
    /** The settings its grant names, from the captain's panel list and the app panel list alike. */
    val actions: List<String>,
) {
    data class Placement(val x: String, val y: String)
    data class Paused(val asked: Boolean)

    /** An integration call that waits on the captain's approval card ("asking") or that they turned down ("declined"). */
    data class IntegrationAsk(val integration: String, val place: String, val action: String, val label: String, val state: String)

    /** A read that keeps failing (docs/personal-panels.md, "Reads that keep failing"). */
    data class FailingRead(
        val kind: String, val task: String?, val place: String?,
        /** The first failure in the row, ISO wall time. */
        val since: String, val tries: Int, val answer: String, val asked: Boolean,
    )

    /** One of the app's own panels, whose files come from `inf:plugins:app-panel-files`. */
    val isApp: Boolean get() = source == PhoneAppPanelList.SOURCE

    /** What `inf:plugins:files` names it by, or "app" for one of the app's own. */
    val filesSource: String get() = if (isApp) PhoneAppPanelList.SOURCE else if (source == "installed") "installed" else "yours"

    /** The header's owner word: an added plugin's name; none for the captain's own or the app's own, as on the desktop. */
    val owner: String? get() = if (isApp) null else by

    /** What the status mark by its name says, most urgent first, as the desktop's `panelStatusSections` orders it. */
    val statusSections: List<PhonePanelStatus>
        get() = buildList {
            stopped?.let { add(PhonePanelStatus.Stopped(exited = it == "exited")) }
            if (failing.isNotEmpty()) add(PhonePanelStatus.Failing(failing))
            val asking = integrationAsks.filter { it.state == "asking" }
            if (asking.isNotEmpty()) add(PhonePanelStatus.Asking(asking))
            // Not while a task builds it, as the desktop's `framedCode` holds it back.
            if (paused != null && running != true) add(PhonePanelStatus.Paused(paused.asked))
            val declined = integrationAsks.filter { it.state == "declined" }
            if (declined.isNotEmpty()) add(PhonePanelStatus.Declined(declined))
        }

    /**
     * The granted settings its page is handed: those that live with the first mate (`PhonePanelRequest.sharedChanges`),
     * and none unless `on`, the computer takes a panel's change from a view and this phone may change.
     */
    fun grantedChanges(on: Boolean): List<String> = if (on) actions.filter { it in PhonePanelRequest.sharedChanges } else emptyList()

    /** The header's buttons: one that puts up a card in both header states, one that asks the panel only while it shows its body. */
    fun headerButtons(folded: Boolean): List<PhonePanelHeaderButton> = header.filter { !folded || it.emits != null }

    companion object {
        /** One panel as the computer lists it, or null when a field the phone needs is missing or of another kind. */
        fun read(value: JsonElement): PhonePanel? {
            val fields = value as? JsonObject ?: return null
            val placement = fields["placement"]
            return PhonePanel(
                id = fields["id"].text ?: return null,
                source = fields["source"].text ?: return null,
                by = fields["by"].text,
                title = fields["title"].text ?: return null,
                placement = Placement(placement["x"].text ?: return null, placement["y"].text ?: return null),
                order = fields["order"].whole ?: return null,
                size = fields["size"].text ?: return null,
                present = fields["present"].bool ?: return null,
                ownPresence = fields["ownPresence"].bool ?: return null,
                moves = fields["moves"].bool ?: return null,
                running = fields["running"].bool,
                reads = strings(fields["reads"]) ?: return null,
                sql = strings(fields["sql"]) ?: return null,
                frameVersion = fields["frame"]?.takeUnless { it is JsonNull }?.let { it["version"].text ?: return null },
                server = fields["server"]?.takeUnless { it is JsonNull }?.let { strings(it["actions"]) ?: return null },
                stopped = fields["stopped"]?.takeUnless { it is JsonNull }?.let { it["reason"].text ?: return null },
                paused = fields["paused"]?.takeUnless { it is JsonNull }?.let { Paused(it["asked"].bool ?: return null) },
                integrationAsks = fields["integrationAsks"].list.map { ask ->
                    IntegrationAsk(
                        ask["integration"].text ?: return null, ask["place"].text ?: return null, ask["action"].text ?: return null,
                        ask["label"].text ?: return null, ask["state"].text ?: return null,
                    )
                },
                failing = fields["failing"].list.map { row ->
                    val read = row["read"] ?: return null
                    FailingRead(
                        kind = read["kind"].text ?: return null, task = read["task"].text, place = read["place"].text,
                        since = row["since"].text ?: return null, tries = row["tries"].whole ?: return null,
                        answer = row["answer"].text ?: return null, asked = row["asked"].bool ?: return null,
                    )
                },
                cardViews = strings(fields["cardViews"]) ?: emptyList(),
                cards = (fields["cards"] as? JsonObject)?.mapValues { (_, card) ->
                    PhonePanelCardDeclaration.read(card) ?: return null
                } ?: emptyMap(),
                header = fields["header"].list.map { PhonePanelHeaderButton.read(it) ?: return null },
                actions = strings(fields["actions"]) ?: emptyList(),
            )
        }

        private fun strings(value: JsonElement?): List<String>? =
            (value as? kotlinx.serialization.json.JsonArray)?.map { it.text ?: return null }
    }
}

/** One thing the status mark by a panel's name says (design skill Panel.prompt.md, "The status mark"). */
sealed class PhonePanelStatus(val key: String, val tone: String) {
    data class Stopped(val exited: Boolean) : PhonePanelStatus("stopped", "warn")
    data class Failing(val reads: List<PhonePanel.FailingRead>) : PhonePanelStatus("failing", "warn")
    data class Asking(val asks: List<PhonePanel.IntegrationAsk>) : PhonePanelStatus("asking", "captain")
    data class Paused(val asked: Boolean) : PhonePanelStatus("paused", "idle")
    data class Declined(val asks: List<PhonePanel.IntegrationAsk>) : PhonePanelStatus("declined", "idle")
}

/** A card the panel's manifest names, for a header button to put up (`cards` in manifest.json). */
data class PhonePanelCardDeclaration(val view: String, val title: String, val width: String?, val height: String?, val data: JsonElement?) {
    companion object {
        fun read(value: JsonElement): PhonePanelCardDeclaration? = PhonePanelCardDeclaration(
            view = value["view"].text ?: return null, title = value["title"].text ?: return null,
            width = value["width"].text, height = value["height"].text, data = value["data"],
        )
    }
}

/**
 * A button the app draws in a panel's header (`header` in manifest.json): it puts up one of the named cards (`emits`,
 * with `data` in place of the card's own), or, naming none, it is pressed into the panel as an ask.
 */
data class PhonePanelHeaderButton(val id: String, val icon: String, val label: String, val emits: String?, val data: JsonElement?) {
    companion object {
        fun read(value: JsonElement): PhonePanelHeaderButton? = PhonePanelHeaderButton(
            id = value["id"].text ?: return null, icon = value["icon"].text ?: return null,
            label = value["label"].text ?: return null, emits = value["emits"].text, data = value["data"],
        )
    }
}

/** The part of the computer's layout the phone reads: which panels its rails hide and where each one sits. */
data class PhonePanelLayout(
    val hiddenPanels: Map<String, Boolean> = emptyMap(),
    val placements: Map<String, PhonePanel.Placement> = emptyMap(),
    val panelOrder: List<String>? = null,
    val arrangement: Arrangement? = null,
) {
    data class Side(val top: List<String>, val bottom: List<String>)
    data class Arrangement(val left: Side, val right: Side)

    companion object {
        /** The layout in the computer's preferences, or an empty one when it holds none the phone can read. */
        fun of(preferences: JsonElement?): PhonePanelLayout {
            val layout = preferences["layout"] as? JsonObject ?: return PhonePanelLayout()
            return read(layout) ?: PhonePanelLayout()
        }

        private fun read(layout: JsonObject): PhonePanelLayout? {
            fun ids(value: JsonElement?): List<String>? = (value as? kotlinx.serialization.json.JsonArray)?.map { it.text ?: return null }
            fun side(value: JsonElement?): Side? = Side(ids(value["top"]) ?: return null, ids(value["bottom"]) ?: return null)
            val hidden = layout["hiddenPanels"]?.takeUnless { it is JsonNull }?.let { value ->
                (value as? JsonObject ?: return null).mapValues { (_, flag) -> flag.bool ?: return null }
            } ?: emptyMap()
            val placements = layout["placements"]?.takeUnless { it is JsonNull }?.let { value ->
                (value as? JsonObject ?: return null).mapValues { (_, at) ->
                    PhonePanel.Placement(at["x"].text ?: return null, at["y"].text ?: return null)
                }
            } ?: emptyMap()
            val order = layout["panelOrder"]?.takeUnless { it is JsonNull }?.let { ids(it) ?: return null }
            val arrangement = layout["arrangement"]?.takeUnless { it is JsonNull }?.let { value ->
                Arrangement(side(value["left"]) ?: return null, side(value["right"]) ?: return null)
            }
            return PhonePanelLayout(hidden, placements, order, arrangement)
        }
    }
}

/**
 * The rails' order as one column: the desktop's `arrangePanels` (src/shared/panelArrangement.ts), read left top, left
 * bottom, right top, right bottom. `PhonePanelsTest.theColumnReadsAsTheComputersRails` replays the desktop's own reading of the same layouts.
 */
object PhonePanelOrder {
    data class Panel(val id: String, val preferred: PhonePanel.Placement, val order: Int)

    private val slots = listOf("left" to "top", "left" to "bottom", "right" to "top", "right" to "bottom")

    fun column(layout: PhonePanelLayout, panels: List<Panel>): List<String> {
        fun slotOf(panel: Panel) = layout.placements[panel.id] ?: panel.preferred
        // The desktop sorts ids with `localeCompare` in English, which a code-point comparison does not match for mixed case.
        val collator = java.text.Collator.getInstance(java.util.Locale.ENGLISH)
        val declared = Comparator<Panel> { a, b -> if (a.order != b.order) a.order.compareTo(b.order) else collator.compare(a.id, b.id) }
        fun unique(ids: List<String>): List<String> = ids.distinct()
        val saved = layout.arrangement
        if (saved == null) {
            fun picked(id: String): Int = layout.panelOrder?.indexOf(id)?.takeIf { it >= 0 } ?: Int.MAX_VALUE
            return slots.flatMap { (x, y) ->
                val here = panels.filter { slotOf(it).x == x && slotOf(it).y == y }
                val sorted = here.sortedWith { a, b ->
                    val rankA = picked(a.id); val rankB = picked(b.id)
                    if (rankA != rankB) { if (y == "top") rankA.compareTo(rankB) else rankB.compareTo(rankA) } else declared.compare(a, b)
                }
                unique(sorted.map { it.id })
            }
        }
        val seen = mutableSetOf<String>()
        fun listed(ids: List<String>) = ids.filter { seen.add(it) }
        val columns = mutableListOf(listed(saved.left.top), listed(saved.left.bottom), listed(saved.right.top), listed(saved.right.bottom))
        val added = panels.filter { it.id !in seen }.sortedWith(declared)
        slots.forEachIndexed { index, (x, y) ->
            val here = unique(added.filter { slotOf(it).x == x && slotOf(it).y == y }.map { it.id })
            if (here.isEmpty()) return@forEachIndexed
            columns[index] = if (y == "top") columns[index] + here else here + columns[index]
        }
        return columns.flatten()
    }

    /** The panels the phone draws, in the column's order: each a rail on the computer would draw - present, built and not hidden. */
    fun shown(panels: List<PhonePanel>, layout: PhonePanelLayout): List<PhonePanel> {
        val drawable = panels.filter { it.present && it.frameVersion != null && layout.hiddenPanels[it.id] != true }
        val byId = LinkedHashMap<String, PhonePanel>().apply { for (panel in drawable) putIfAbsent(panel.id, panel) }
        return column(layout, panels.map { Panel(it.id, it.placement, it.order) }).mapNotNull { byId[it] }
    }
}

/** The computer's panels as the phone holds them, decoded leniently so one panel the phone cannot read leaves the others. */
object PhonePanelList {
    fun decode(snapshot: JsonElement?): List<PhonePanel> = snapshot["extensions"].list.mapNotNull(PhonePanel::read)
}

/**
 * The app's own panels the computer shows (`inf:plugins:app-panels`), drawn on the Panels tab as the captain's are. The
 * phone leaves out the ones it already draws as tabs of its own, and any whose id one of the captain's panels holds.
 */
object PhoneAppPanelList {
    const val SOURCE = "app"

    /** The Tasks panel and the Activity panel, which are the phone's own Tasks and Activity tabs. */
    val drawnAsTabs = setOf("now", "activity")

    fun decode(answer: JsonElement?, besides: List<PhonePanel> = emptyList()): List<PhonePanel> {
        val taken = besides.map { it.id }.toSet()
        return answer["panels"].list.mapNotNull { value ->
            val panel = value as? JsonObject ?: return@mapNotNull null
            val filled = JsonObject(panel + mapOf("source" to JsonPrimitive(SOURCE), "by" to JsonNull, "present" to JsonPrimitive(true)))
            PhonePanel.read(filled)?.takeIf { it.id !in drawnAsTabs && it.id !in taken }
        }
    }
}

/** One of the computer's pushes a panel's page hears (`PhonePanelRequest.pushes`). */
data class PhonePanelPush(val channel: String, val payload: JsonElement)

/** One file the phone serves a panel's frame: its bytes and the `sha256-<base64>` pin its import map carries. */
class PhonePanelFile(val data: ByteArray, val integrity: String) {
    override fun equals(other: Any?): Boolean = other is PhonePanelFile && other.integrity == integrity && other.data.contentEquals(data)
    override fun hashCode(): Int = integrity.hashCode()

    companion object {
        fun pin(data: ByteArray): String =
            "sha256-" + Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(data))
    }
}

/** Why a panel's files could not be used, in the sentence its place shows after "This panel could not be opened." */
sealed class PhonePanelFailure(private val words: () -> String) : Exception() {
    val sentence: String get() = words()
    override val message: String get() = words()

    /** The computer answered no files, or no library, for this version. */
    data object NotServed : PhonePanelFailure({ PhoneMessages.`phonePanelNotServed`() })

    /** A file's bytes do not match the pin the computer named for it. */
    data object Integrity : PhonePanelFailure({ PhoneMessages.`phonePanelIntegrity`() })

    /** The computer was out of reach or answered something the phone cannot read. */
    data object Unreadable : PhonePanelFailure({ PhoneMessages.`phonePanelUnreadable`() })
}

/** Files the phone keeps with their pins, read back only while every file still matches its pin. */
internal object PhonePinnedFiles {
    /** An answer's files, each with the pin the computer named, refused whole when any file's bytes do not match it. */
    fun read(entries: List<JsonElement>): Map<String, PhonePanelFile> {
        val files = mutableMapOf<String, PhonePanelFile>()
        for (entry in entries) {
            val path = entry["path"].text ?: throw PhonePanelFailure.Unreadable
            val integrity = entry["integrity"].text ?: throw PhonePanelFailure.Unreadable
            val data = decode(entry["data"].text) ?: throw PhonePanelFailure.Unreadable
            if (PhonePanelFile.pin(data) != integrity) throw PhonePanelFailure.Integrity
            files[path] = PhonePanelFile(data, integrity)
        }
        return files
    }

    fun decode(base64: String?): ByteArray? = base64?.let { runCatching { Base64.getDecoder().decode(it) }.getOrNull() }

    /** A folder name made only of characters every file system keeps. */
    fun safe(name: String): String = name.map { if (it.isLetterOrDigit() || it in "._-") it else '_' }.joinToString("")

    /** Writes each file and a list of their pins into the folder, replacing what it held. */
    fun save(files: Map<String, PhonePanelFile>, folder: File) {
        folder.deleteRecursively()
        check(folder.mkdirs() || folder.isDirectory)
        val pins = files.entries.sortedBy { it.key }.mapIndexed { index, (path, file) ->
            File(folder, "$index.bin").writeBytes(file.data)
            path to JsonPrimitive("$index ${file.integrity}")
        }.toMap()
        File(folder, "pins.json").writeText(PhoneJson.write(JsonObject(pins)))
    }

    /** The files kept in the folder, or null when none are kept or any kept file no longer matches its pin. */
    fun load(folder: File): Map<String, PhonePanelFile>? {
        val pins = runCatching { PhoneJson.parse(File(folder, "pins.json").readText()) }.getOrNull() as? JsonObject ?: return null
        val files = mutableMapOf<String, PhonePanelFile>()
        for ((path, line) in pins) {
            val parts = line.text?.split(" ", limit = 2) ?: return null
            if (parts.size != 2) return null
            val data = runCatching { File(folder, "${parts[0]}.bin").readBytes() }.getOrNull() ?: return null
            if (PhonePanelFile.pin(data) != parts[1]) return null
            files[path] = PhonePanelFile(data, parts[1])
        }
        return files
    }
}

/**
 * The panel library the phone keeps, one copy per version of the app the panels were built for. Every file is checked
 * against its pin when it arrives and again when it is read back.
 */
class PhonePanelLibrary(val version: String, val files: Map<String, PhonePanelFile>) {
    fun save(caches: File) = PhonePinnedFiles.save(files, folder(caches, version))

    companion object {
        /** Reads a library answer (`inf:plugins:library`), refusing it whole when any file fails its pin. */
        fun read(answer: JsonElement?, version: String): PhonePanelLibrary {
            if (answer !is JsonObject) throw PhonePanelFailure.NotServed
            if (answer["version"].text != version || answer["files"] !is kotlinx.serialization.json.JsonArray) throw PhonePanelFailure.Unreadable
            return PhonePanelLibrary(version, PhonePinnedFiles.read(answer["files"].list))
        }

        fun folder(caches: File, version: String): File = File(File(caches, "panel-library"), PhonePinnedFiles.safe(version))

        /** The kept library for this version, or null when none is kept or any kept file no longer matches its pin. */
        fun load(caches: File, version: String): PhonePanelLibrary? =
            PhonePinnedFiles.load(folder(caches, version))?.let { PhonePanelLibrary(version, it) }
    }
}

/** A panel's own built files (`inf:plugins:files`): the library version they import, and each file with its pin. */
class PhonePanelFiles(val builtFor: String, val files: Map<String, PhonePanelFile>) {
    fun save(folder: File) {
        PhonePinnedFiles.save(files, folder)
        File(folder, "built-for").writeText(builtFor)
    }

    companion object {
        fun read(answer: JsonElement?): PhonePanelFiles {
            if (answer !is JsonObject) throw PhonePanelFailure.NotServed
            val builtFor = answer["builtFor"].text ?: throw PhonePanelFailure.Unreadable
            if (answer["files"] !is kotlinx.serialization.json.JsonArray) throw PhonePanelFailure.Unreadable
            val files = answer["files"].list.associate { entry ->
                val path = entry["path"].text ?: throw PhonePanelFailure.Unreadable
                val data = PhonePinnedFiles.decode(entry["data"].text) ?: throw PhonePanelFailure.Unreadable
                path to PhonePanelFile(data, PhonePanelFile.pin(data))
            }
            if ("panel.mjs" !in files) throw PhonePanelFailure.Unreadable
            return PhonePanelFiles(builtFor, files)
        }

        /** One of the app's own panels' files (`inf:plugins:app-panel-files`), each checked against the computer's pin. */
        fun readPinned(answer: JsonElement?): PhonePanelFiles {
            if (answer !is JsonObject) throw PhonePanelFailure.NotServed
            val builtFor = answer["builtFor"].text ?: throw PhonePanelFailure.Unreadable
            if (answer["files"] !is kotlinx.serialization.json.JsonArray) throw PhonePanelFailure.Unreadable
            val files = PhonePinnedFiles.read(answer["files"].list)
            if ("panel.mjs" !in files) throw PhonePanelFailure.Unreadable
            return PhonePanelFiles(builtFor, files)
        }

        /** Where the phone keeps an app panel's files: one folder per panel and version. */
        fun folder(caches: File, app: String, version: String): File = File(File(caches, "panel-app"), PhonePinnedFiles.safe("$app-$version"))

        fun load(folder: File): PhonePanelFiles? {
            val files = PhonePinnedFiles.load(folder)?.takeIf { "panel.mjs" in it } ?: return null
            val builtFor = runCatching { File(folder, "built-for").readText() }.getOrNull()?.takeIf { it.isNotEmpty() } ?: return null
            return PhonePanelFiles(builtFor, files)
        }
    }
}
