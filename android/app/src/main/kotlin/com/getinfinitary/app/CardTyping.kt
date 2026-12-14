package com.getinfinitary.app

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.clearAndSetSemantics

/**
 * Which card on Home has a field holding the focus: its reply or a text box in its body. Only the shown card's page
 * writes it; Home reads it, with the keyboard up, to step the pager and the message box aside (docs/android.md, "Home
 * cards").
 */
@Stable
class CardTyping {
    var card: String? by mutableStateOf(null)
}

/**
 * Takes no room, draws nothing and says nothing to a screen reader while `aside`, yet stays composed, so what it holds,
 * such as the message box's draft and a send still in flight, is there again when it comes back. Its parts keep their
 * places in the semantics tree a test reads, so a part a test looks for answers to another name while aside.
 */
fun Modifier.stepAside(aside: Boolean): Modifier =
    if (!aside) this else clearAndSetSemantics {}.layout { _, _ -> layout(0, 0) {} }
