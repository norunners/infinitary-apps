package com.getinfinitary.app.journeys

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Instrumentation
import android.app.UiAutomation
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Point
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Configurator
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.fail
import java.util.regex.Pattern

/** One node of the screen's accessibility tree, read once: what a card body's page and the app's own views publish. */
data class CardNode(
    val className: String,
    val text: String,
    val description: String,
    val id: String,
    val checkable: Boolean,
    val checked: Boolean,
    val visible: Boolean,
    val bounds: Rect,
    /** The window's kind (`AccessibilityWindowInfo.TYPE_*`) and its place in the stack, the highest drawn on top. */
    val window: Int,
    val layer: Int,
) {
    /** The words a person hears for it: a web node names itself in either field. */
    val label: String get() = text.ifEmpty { description }
}

/**
 * The iPhone part's facts checked one at a time, so a fact the phone app cannot meet yet still lets the ones after it
 * be read; the journey fails once at its end, naming each fact that did not hold with the screen it failed on.
 */
class Facts(private val screen: () -> String) {
    private val missed = mutableListOf<String>()

    /** Whether the fact held, for a journey whose later facts can only be read on what this one shows. */
    fun check(name: String, test: () -> Unit): Boolean {
        try {
            test()
            return true
        } catch (failure: AssertionError) {
            missed += "$name\n${failure.message}"
        } catch (failure: Exception) {
            missed += "$name\n$failure\n${screen()}"
        }
        return false
    }

    fun requireAll() {
        if (missed.isNotEmpty()) fail("${missed.size} of the iPhone part's facts did not hold:\n\n" + missed.joinToString("\n\n---\n\n"))
    }
}

/**
 * Reads the whole accessibility tree of every window, the nodes scrolled out of sight included. UiAutomator's selectors
 * match only nodes visible to the user, so a card body's rows that sit below the card's fold, or a checked state, read
 * here instead; a step that presses a node still finds it on the screen first.
 */
object CardNodes {
    private const val MOST_DEPTH = 120
    private const val MOST_SCROLLS = 16
    private val CARD_PAGE: Pattern = Pattern.compile("card-card-.+")
    /** How far past the card's edge a revealed target comes to rest, so its whole frame shows. */
    private const val REVEAL_PAD = 24
    /** The finger's place inside the card's left edge, in the card's padding beside the body. */
    private const val MARGIN_DP = 6f
    /** The distance a finger moves before the card scrolls, which a drag adds to its travel. */
    private const val SLOP_DP = 8f
    /** How far inside the card's top or foot a drag starts, clear of the row's own edges. */
    private const val EDGE = 12
    /** About five milliseconds a step for the move, then as long again resting before the lift. */
    private const val DRAG_STEPS = 40
    /** The accent's least saturation, max less min channel: the default accent reads 194 in light and 128 in dark. */
    private const val ACCENT_CHROMA = 80

    private fun automation(instrumentation: Instrumentation): UiAutomation {
        val automation = instrumentation.getUiAutomation(Configurator.getInstance().uiAutomationFlags)
        val info = automation.serviceInfo
        if (info.flags and AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS == 0) {
            info.flags = info.flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
            automation.serviceInfo = info
        }
        return automation
    }

    /**
     * Every node of every window. The read starts from a clean cache, so it answers what the app's windows hold now and
     * never a node as an earlier read kept it.
     */
    fun read(instrumentation: Instrumentation): List<CardNode> {
        val automation = automation(instrumentation)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) automation.clearCache()
        val windows = runCatching { automation.windows }.getOrDefault(emptyList())
        val roots = windows.mapNotNull { window -> window.root?.let { Triple(it, window.type, window.layer) } }
            .ifEmpty { listOfNotNull(automation.rootInActiveWindow?.let { Triple(it, AccessibilityWindowInfo.TYPE_APPLICATION, 0) }) }
        val nodes = mutableListOf<CardNode>()
        fun walk(node: AccessibilityNodeInfo?, window: Int, layer: Int, depth: Int) {
            if (node == null || depth > MOST_DEPTH) return
            nodes += node(node, window, layer)
            for (index in 0 until node.childCount) walk(node.getChild(index), window, layer, depth + 1)
        }
        roots.forEach { (root, type, layer) -> walk(root, type, layer, 0) }
        return nodes
    }

    private fun node(node: AccessibilityNodeInfo, window: Int, layer: Int): CardNode = CardNode(
        node.className?.toString().orEmpty().substringAfterLast('.'), node.text?.toString().orEmpty(),
        node.contentDescription?.toString().orEmpty(), node.viewIdResourceName.orEmpty(), node.isCheckable,
        node.isChecked, node.isVisibleToUser, Rect().also(node::getBoundsInScreen), window, layer,
    )

    /** The editable field holding input focus, which a keyboard types into, or null while no field holds it. */
    fun focusedField(instrumentation: Instrumentation): CardNode? {
        val automation = automation(instrumentation)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) automation.clearCache()
        val focused = automation.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable } ?: return null
        val window = focused.window
        return node(focused, window?.type ?: AccessibilityWindowInfo.TYPE_APPLICATION, window?.layer ?: 0)
    }

    /** The nodes of the app's window drawn on top: a cover or sheet while one shows, Home otherwise. */
    fun topmost(instrumentation: Instrumentation): List<CardNode> {
        val nodes = read(instrumentation).filter { it.window == AccessibilityWindowInfo.TYPE_APPLICATION }
        val top = nodes.maxOfOrNull { it.layer } ?: return emptyList()
        return nodes.filter { it.layer == top }
    }

    /**
     * The bounds of the input method's window while a keyboard shows, or null. A failed read of the windows throws rather
     * than reading as no keyboard, so a check that no keyboard shows cannot pass on a read that saw nothing.
     */
    fun keyboard(instrumentation: Instrumentation): Rect? =
        automation(instrumentation).windows
            .firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
            ?.let { window -> Rect().also(window::getBoundsInScreen) }

    /** One line a node that names something, for a failure's message and the run's log. */
    fun describe(nodes: List<CardNode>): String = nodes
        .filter { it.label.isNotEmpty() || it.id.isNotEmpty() || it.checkable }
        .joinToString("\n") { node ->
            val state = if (node.checkable) (if (node.checked) "checked" else "unchecked") else ""
            "${node.layer} | ${node.id} | ${node.text} | ${node.description} | ${node.className} | $state | ${if (node.visible) "" else "hidden"} | ${node.bounds.toShortString()}"
        }

    /** The bounds of the node with this tag, read wherever it sits, or null while it has none on the screen. */
    fun bounds(instrumentation: Instrumentation, id: String): Rect? =
        read(instrumentation).firstOrNull { it.id == id }?.bounds?.takeUnless { it.isEmpty }

    /**
     * Scrolls the shown card, the row's card page most of the screen shows, until `where` names bounds inside it, as the
     * iPhone's `reveal` does, and answers them, or null when the card never shows them. Unknown bounds scroll on down,
     * then back up.
     */
    fun reveal(device: UiDevice, where: () -> Rect?): Rect? {
        var downward = true
        repeat(MOST_SCROLLS) {
            val page = page(device) ?: return where()?.takeUnless { it.isEmpty }
            val frame = page.visibleBounds
            val target = where()?.takeUnless { it.isEmpty }
            if (target != null && target.top >= frame.top && target.bottom <= frame.bottom) return target
            val step = when {
                target == null -> if (downward) frame.height() / 2 else -frame.height() / 2
                target.top < frame.top -> -(frame.top - target.top + REVEAL_PAD)
                else -> target.bottom - frame.bottom + REVEAL_PAD
            }
            val most = frame.height() * 3 / 5
            if (!drag(device, frame, step.coerceIn(-most, most)) && target == null) downward = !downward
        }
        return where()?.takeUnless { it.isEmpty }
    }

    /** The shown card's page: the card page most of the screen shows. */
    private fun page(device: UiDevice): UiObject2? =
        device.findObjects(By.res(CARD_PAGE)).maxByOrNull { runCatching { it.visibleBounds.width() }.getOrDefault(0) }

    /**
     * Drags the shown card `by` pixels of its content, down for a positive step, and answers whether anything on it moved.
     * The finger runs down the card's own margin beside the body, so no touch of a scroll reaches what the body draws: the
     * map takes a finger's press as its own, and Chromium sets a range input to wherever a touch lands. It rests before the
     * lift, so the card stops where the finger left it instead of flinging on.
     */
    private fun drag(device: UiDevice, frame: Rect, by: Int): Boolean {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val density = instrumentation.targetContext.resources.displayMetrics.density
        val x = frame.left + (MARGIN_DP * density).toInt()
        val travel = kotlin.math.abs(by) + (SLOP_DP * density).toInt()
        val (from, to) = if (by > 0) frame.bottom - EDGE to frame.bottom - EDGE - travel else frame.top + EDGE to frame.top + EDGE + travel
        val before = layout(instrumentation)
        device.swipe(arrayOf(Point(x, from), Point(x, to), Point(x, to)), DRAG_STEPS)
        device.waitForIdle()
        return layout(instrumentation) != before
    }

    /** Where every named node stands, which any scroll of the card changes. */
    private fun layout(instrumentation: Instrumentation): List<Int> =
        read(instrumentation).filter { it.label.isNotEmpty() }.map { it.bounds.top }

    /** Reads `test` until it holds or `timeout` passes; a read that throws, as a node redrawn under it does, reads false. */
    fun waitUntil(timeout: Long, test: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (runCatching(test).getOrDefault(false)) return true
            SystemClock.sleep(200)
        }
        return runCatching(test).getOrDefault(false)
    }

    /** The screen as it is drawn now, in memory a test can read, or null when the system gives no picture. */
    fun screen(instrumentation: Instrumentation): Bitmap? {
        val shot = automation(instrumentation).takeScreenshot() ?: return null
        // The system answers a hardware bitmap, whose pixels only the GPU reads.
        return if (shot.config == Bitmap.Config.HARDWARE) shot.copy(Bitmap.Config.ARGB_8888, false) else shot
    }

    /**
     * Whether a radio button shows as picked. The page's checked state reaches the tree only while a screen reader runs,
     * since Chromium serializes it in that mode alone and a UiAutomation run is none, so then the button's own drawing says
     * it: a picked one shows the accent's dot at its centre, an unpicked one plain white or grey.
     */
    fun picked(node: CardNode, shot: Bitmap?): Boolean {
        if (node.checkable) return node.checked
        if (shot == null || node.bounds.isEmpty) return false
        var coloured = 0
        var read = 0
        for (dx in -2..2) for (dy in -2..2) {
            val x = node.bounds.centerX() + dx
            val y = node.bounds.centerY() + dy
            if (x !in 0 until shot.width || y !in 0 until shot.height) continue
            val pixel = shot.getPixel(x, y)
            val channels = listOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel))
            read++
            if (channels.max() - channels.min() > ACCENT_CHROMA) coloured++
        }
        return read > 0 && coloured * 2 > read
    }

    /**
     * The whole tree, nodes below the card's fold included, for a failure's message. The app's windows lead, since the
     * message is cut at its length and a keyboard's or the status bar's nodes would otherwise fill it first.
     */
    fun tree(instrumentation: Instrumentation): String =
        describe(read(instrumentation).sortedBy { it.window != AccessibilityWindowInfo.TYPE_APPLICATION }).take(12_000)
}
