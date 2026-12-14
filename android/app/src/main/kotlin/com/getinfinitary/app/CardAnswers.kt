package com.getinfinitary.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonElement

/**
 * The count of a card's answers at the leading end of its choices, the iPhone's `answersCount` (`PhoneCardFoot.swift`)
 * and the Mac's footer count, read from the body's `answers` reading (`frameFormScript.ts`).
 */
internal object CardAnswers {
    /** A live card whose body asks at least one question counts its answers. */
    fun counts(card: PhoneCard, reading: JsonElement?): Boolean = !card.isPast && (reading["of"].numeric ?: 0.0) > 0

    /**
     * As the Mac counts: the picks a person made (a skipped question's default is no pick), the required questions still
     * waiting, and those left to their Default (INF-4425), in a decision's words on every card.
     */
    fun words(reading: JsonElement?): String {
        val of = reading["of"].numeric?.toInt() ?: 0
        val answered = reading["answered"].numeric?.toInt() ?: 0
        val picked = reading["answers"].list.count { !it["skipped"].flag && (it["values"].list.isNotEmpty() || it["written"].text != null) }
        return PhoneCardWords.answersLine(
            answered = picked, of = of, changed = reading["changed"].numeric?.toInt() ?: 0,
            toAnswer = maxOf(0, of - answered), defaults = reading["defaults"].numeric?.toInt() ?: 0,
        )
    }

    /** The questions a person can reach in the body; a preview's staged settings have none, so it has no stepper. */
    fun steps(reading: JsonElement?): Int = reading["steps"].numeric?.toInt() ?: 0
}

/**
 * The count, and from one reachable question on a stepper through the body's questions (`docs/keyboard.md`, "Moving
 * between a card's questions"): a tap on the count goes to the next question with no answer, and from two questions on
 * an arrow before it goes to the previous question and one after it to the next. With no question to step to it is only
 * words and carries no tag, since the journeys read `card-answers` as the stepper's control, as the iPhone's read a
 * button by that name.
 */
@Composable
internal fun CardAnswersCount(reading: JsonElement?, onStep: ((step: Int, unpicked: Boolean) -> Unit)?, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val words = CardAnswers.words(reading)
    val steps = CardAnswers.steps(reading)
    // The choices' FlowRow breaks a line at a weighted item's least width, which for words is their longest word; the
    // whole count as its least width sends the choices on to the next line instead, as the iPhone's choice row does,
    // rather than cutting the count short beside them.
    val whole = modifier.width(IntrinsicSize.Max)
    if (steps == 0 || onStep == null) {
        Box(whole.heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
            Text(words, style = PhoneFonts.mono, color = palette.secondary)
        }
        return
    }
    // The arrows point back and on in the reading direction, as the iPhone's chevron.backward and chevron.forward do.
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Row(whole, verticalAlignment = Alignment.CenterVertically) {
        if (steps > 1) {
            QuestionArrow(PhoneMessages.`uiCardPreviousQuestion`(), if (rtl) PhoneIcons.chevronRight else PhoneIcons.chevronLeft,
                "card-question-previous") { onStep(-1, false) }
        }
        // The arrows keep their place on a line too narrow for the count, which wraps between them.
        Box(
            Modifier.weight(1f, fill = false).heightIn(min = 48.dp).testTag("card-answers")
                .clickable(role = Role.Button, onClickLabel = PhoneMessages.`commandCardsUnansweredQuestion`()) { onStep(1, true) }
                .padding(horizontal = 4.dp),
            contentAlignment = Alignment.Center,
        ) { Text(words, style = PhoneFonts.mono, color = palette.secondary) }
        if (steps > 1) {
            QuestionArrow(PhoneMessages.`uiCardNextQuestion`(), if (rtl) PhoneIcons.chevronLeft else PhoneIcons.chevronRight,
                "card-question-next") { onStep(1, false) }
        }
    }
}

@Composable
private fun QuestionArrow(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, tag: String, onClick: () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.size(width = 40.dp, height = 48.dp).testTag(tag).semantics { contentDescription = label }) {
        Icon(icon, contentDescription = null, tint = LocalPalette.current.secondary, modifier = Modifier.size(16.dp))
    }
}

/**
 * Ctrl+J and Ctrl+Shift+J, the iPhone's ⌘J and ⇧⌘J: a step through the shown card's questions that also gives the
 * question focus, so the body's own keys answer it. The shown card holds the step while its body has a question to step
 * to; with none held the keys do nothing here, and focus stays where it was. The window's own keys hear them
 * (`PhoneWorkspace`), even while the body's web view holds focus: Compose offers a key to its preview handlers before the
 * view inside it.
 */
internal object CardQuestionKeys {
    private var held: Pair<Any, (Int) -> Unit>? = null

    fun hold(owner: Any, step: (Int) -> Unit) { held = owner to step }

    fun release(owner: Any) { if (held?.first === owner) held = null }

    /** Steps the shown card on, or back for Ctrl+Shift+J; false when no card holds a step, so the key goes on. */
    fun step(back: Boolean): Boolean {
        val step = held?.second ?: return false
        step(if (back) -1 else 1)
        return true
    }
}
