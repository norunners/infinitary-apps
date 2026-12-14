/**
 * Keeps a composer field's caret inside its visible area after an edit the
 * field makes itself (docs/composer.md, "Growth and reflow").
 *
 * Chromium scrolls a textarea to its caret after a typed key or the
 * platform's own Enter, but never after `document.execCommand` run by
 * script, which is how the field types its own new lines, rewritten pastes,
 * Ctrl+Y and undo steps. Without this, Shift+Enter at the end of a draft
 * past the height cap left the new line and its caret below the field.
 */

/** The fields waiting for the next frame's reveal, so a burst of edits measures once. */
const waiting = new WeakSet<HTMLTextAreaElement>();

/**
 * Reveals `field`'s caret on the next frame, before it paints: by then the
 * host has rendered the new value and the field's layout effect has set its
 * height, so the reveal measures the field at the size it is drawn.
 */
export function revealCaretSoon(field: HTMLTextAreaElement): void {
  if (waiting.has(field)) return;
  waiting.add(field);
  const view = field.ownerDocument.defaultView ?? window;
  view.requestAnimationFrame(() => {
    waiting.delete(field);
    revealCaret(field);
  });
}

/** Mirror properties that decide where a textarea's text wraps and how tall its lines are. */
const TEXT_LAYOUT = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontStretch",
  "fontVariant",
  "fontFeatureSettings",
  "letterSpacing",
  "wordSpacing",
  "lineHeight",
  "textTransform",
  "textIndent",
  "tabSize",
  "direction",
  "wordBreak",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
] as const;

/**
 * Scrolls `field` the least distance that puts the caret's whole line inside
 * its visible area; leaves it alone when the line already shows or the
 * field does not scroll.
 */
export function revealCaret(field: HTMLTextAreaElement): void {
  if (!field.isConnected || field.scrollHeight <= field.clientHeight) return;
  const doc = field.ownerDocument;
  const style = getComputedStyle(field);
  const caret = field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd;
  const mirror = doc.createElement("div");
  for (const name of TEXT_LAYOUT) mirror.style[name] = style[name];
  // clientWidth is the field's padding box less any scrollbar: where its text wraps.
  mirror.style.boxSizing = "border-box";
  mirror.style.width = `${field.clientWidth}px`;
  mirror.style.border = "0";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.top = "0";
  mirror.style.left = "-9999px";
  mirror.textContent = field.value.slice(0, caret);
  const marker = doc.createElement("span");
  // A zero-width space stands on the caret's line even after a trailing new
  // line. An inline span's box is its glyphs', inset from the line's; one
  // line tall and aligned to the line's top, its box is the whole line.
  marker.textContent = "\u200b";
  marker.style.display = "inline-block";
  marker.style.verticalAlign = "top";
  marker.style.height = style.lineHeight;
  mirror.appendChild(marker);
  doc.body.appendChild(mirror);
  // Rects, not offsetTop: the line height is fractional (24.8 px) and offsets round.
  const box = marker.getBoundingClientRect();
  const top = box.top - mirror.getBoundingClientRect().top;
  const bottom = top + box.height;
  mirror.remove();
  const padTop = Number.parseFloat(style.paddingTop) || 0;
  const padBottom = Number.parseFloat(style.paddingBottom) || 0;
  // `top` counts the mirror's top padding, as the field's scroll area does.
  if (top - padTop < field.scrollTop) field.scrollTop = Math.max(0, top - padTop);
  else if (bottom + padBottom > field.scrollTop + field.clientHeight)
    field.scrollTop = bottom + padBottom - field.clientHeight;
}
