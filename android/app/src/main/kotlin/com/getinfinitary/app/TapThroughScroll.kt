package com.getinfinitary.app

import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.PointerInputModifierNode
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.unit.IntSize

/**
 * Hears a tap on a control even when a scroller around it took the press. While a Compose scroller's scroll is in
 * progress it consumes the next press before its children see it, so the press stops the scroll and never reaches the
 * control. A vertical swipe on a card that moves nothing leaves such a scroll behind: the card's own fling at its edge,
 * then the card row's pager, which flings the swipe's leftover velocity across its own axis, each for a frame or two with
 * nothing on screen moving, and a tap in those frames was lost (INF-11922).
 *
 * Only a press a scroller already took counts here, so the control's own press is never heard twice; it counts when the
 * finger lifts within touch slop of where it pressed, measured in the control's own space.
 */
internal fun Modifier.tapThroughScroll(enabled: Boolean, onTap: () -> Unit): Modifier =
    this then TapThroughScrollElement(enabled, onTap)

private data class TapThroughScrollElement(val enabled: Boolean, val onTap: () -> Unit) :
    ModifierNodeElement<TapThroughScrollNode>() {
    override fun create() = TapThroughScrollNode(enabled, onTap)

    override fun update(node: TapThroughScrollNode) {
        node.enabled = enabled
        node.onTap = onTap
    }
}

private class TapThroughScrollNode(var enabled: Boolean, var onTap: () -> Unit) :
    Modifier.Node(), PointerInputModifierNode, CompositionLocalConsumerModifierNode {
    private var taken: PointerId? = null
    private var pressedAt = Offset.Zero

    override fun onPointerEvent(pointerEvent: PointerEvent, pass: PointerEventPass, bounds: IntSize) {
        // The Initial pass reaches this node after every ancestor's and before the control's own handler, so a press
        // already consumed here is one an ancestor took.
        if (pass != PointerEventPass.Initial) return
        val change = pointerEvent.changes.singleOrNull()
        if (change == null) {
            taken = null
            return
        }
        if (change.changedToDownIgnoreConsumed()) {
            taken = if (change.isConsumed) change.id else null
            pressedAt = change.position
            return
        }
        if (change.id != taken) return
        if ((change.position - pressedAt).getDistance() > currentValueOf(LocalViewConfiguration).touchSlop) {
            taken = null
            return
        }
        if (change.changedToUpIgnoreConsumed()) {
            taken = null
            if (enabled) onTap()
        }
    }

    override fun onCancelPointerInput() {
        taken = null
    }
}
