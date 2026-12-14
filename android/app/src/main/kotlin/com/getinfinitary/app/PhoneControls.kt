package com.getinfinitary.app

import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.getinfinitary.app.scene.sceneFrost
import com.getinfinitary.kit.PhoneMessages
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

/**
 * The phone's button, the Mac's row: a rounded rectangle at the control radius drawn 37 dp tall inside a 48 dp touch
 * area, its own width; the default filled with the accent, a danger choice in a red outline, the rest in a hairline.
 * A muted button, the default while a required question waits, keeps only a faint hairline and muted words, as the
 * iPhone's muted choice does; it still takes its press. On a past card the choice that was made is `chosen`: an accent
 * edge at full contrast, though it takes no press, as on the Mac.
 */
@Composable
fun PhoneButton(
    label: String,
    primary: Boolean = false,
    danger: Boolean = false,
    muted: Boolean = false,
    enabled: Boolean = true,
    tag: String? = null,
    chosen: Boolean = false,
    onClick: () -> Unit,
) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    val chosenWords = if (chosen) PhoneMessages.`phoneCardsChosen`() else null
    Box(
        Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
            .then(if (tag != null) Modifier.testTag(tag) else Modifier)
            .then(if (chosenWords != null) Modifier.semantics { stateDescription = chosenWords } else Modifier)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        val face = when {
            muted -> Modifier.border(1.dp, palette.line, shape)
            primary -> Modifier.background(palette.accent, shape)
            danger -> Modifier.border(1.dp, palette.danger, shape)
            else -> Modifier.border(1.dp, palette.lineStrong, shape)
        }.then(if (chosen) Modifier.border(1.5.dp, palette.accent, shape) else Modifier)
        // A label wider than the row wraps inside a taller button, as the iPhone's choice does, instead of being cut.
        Box(
            face.heightIn(min = 37.dp).alpha(if (enabled || chosen) 1f else 0.45f).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2),
            contentAlignment = Alignment.Center,
        ) {
            Text(label, style = PhoneFonts.callout, color = when {
                muted -> palette.muted
                primary -> palette.onAccent
                danger -> palette.danger
                else -> palette.text
            }, textAlign = TextAlign.Center)
        }
    }
}

/** The app's plain field: the panel fill, a hairline and the control radius. */
@Composable
fun PhoneField(
    value: String,
    onValue: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    tag: String? = null,
    singleLine: Boolean = false,
    enabled: Boolean = true,
    shape: Shape = RoundedCornerShape(PhoneTheme.controlRadius),
    keyboard: KeyboardOptions = KeyboardOptions.Default,
    /** A password: drawn as dots, and the keyboard learns nothing from it. */
    secret: Boolean = false,
    onDone: (() -> Unit)? = null,
    actions: KeyboardActions = KeyboardActions.Default,
    /** What a screen reader names the field by, where its placeholder alone does not say it. */
    label: String? = null,
    /** The room at the field's start that a control drawn over it takes, such as a card field's Add photos. */
    leading: Dp = 0.dp,
    /** The room at the field's end that controls drawn over it take, such as a reply's send, so the words stop before them. */
    trailing: Dp = 0.dp,
) {
    val palette = LocalPalette.current
    BasicTextField(
        value = value, onValueChange = onValue, enabled = enabled, singleLine = singleLine,
        keyboardOptions = if (secret) keyboard.copy(keyboardType = KeyboardType.Password, autoCorrectEnabled = false) else keyboard,
        keyboardActions = if (onDone != null) KeyboardActions(onAny = { onDone() }) else actions,
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        textStyle = PhoneFonts.callout.copy(color = palette.text), cursorBrush = SolidColor(palette.accent),
        modifier = modifier.fillMaxWidth().heightIn(min = 48.dp).then(if (tag != null) Modifier.testTag(tag) else Modifier)
            .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier),
        decorationBox = { inner ->
            Box(
                Modifier.fillMaxWidth().background(palette.panel, shape).border(1.dp, palette.line, shape)
                    .padding(start = maxOf(PhoneTheme.space3, leading), end = maxOf(PhoneTheme.space3, trailing), top = 13.dp, bottom = 13.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (value.isEmpty()) Text(placeholder, style = PhoneFonts.callout, color = palette.muted)
                inner()
            }
        },
    )
}

/** A floating surface over the crew scene, which the scene frosts itself: its key among the scene's and its corner radius. */
class OverScene(val host: com.getinfinitary.app.scene.CrewSceneHost, val key: String, val radius: androidx.compose.ui.unit.Dp)

/**
 * A floating surface: frosted on Android 12 and later, where the content under it is blurred behind the panel's tint;
 * the solid panel elsewhere, as the iPhone draws before iOS 26. Both keep the same size, radius and words. Over the crew
 * scene the scene draws the same blur and tint under it, since a view cannot blur a SurfaceView's pixels.
 */
fun Modifier.floating(haze: HazeState, shape: Shape, palette: PhonePalette, frosted: Boolean, over: OverScene? = null): Modifier {
    val base = if (frosted && Build.VERSION.SDK_INT >= 31 && over != null) {
        this.clip(shape).sceneFrost(over.host, over.key, over.radius, palette.panel.copy(alpha = 0.72f), palette.background, FROST_BLUR)
    } else if (frosted && Build.VERSION.SDK_INT >= 31) {
        this.clip(shape).hazeBlur(
            input = HazeInput.Backdrop(haze),
            style = HazeBlurStyle {
                blurRadius(FROST_BLUR)
                backgroundColor(palette.background)
                colorEffects(listOf(HazeColorEffect.tint(palette.panel.copy(alpha = 0.72f))))
                fallbackColorEffect(HazeColorEffect.tint(palette.panel))
            },
        )
    } else {
        this.background(palette.panel, shape)
    }
    return base.border(1.dp, palette.line, shape)
}

private val FROST_BLUR = 24.dp
