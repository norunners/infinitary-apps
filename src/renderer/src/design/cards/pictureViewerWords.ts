import * as m from "@shared/i18n/messages.generated";
/**
 * What the picture viewer's player reads in place of its time when a
 * recording cannot play (`PictureViewer.tsx`), in English for the tests; the
 * viewer calls the message when it draws.
 */
export const RECORDING_UNPLAYABLE = m.uiPictureViewerUnplayable();

/**
 * Why a picture that fits at its own size has no Actual size to go to
 * (`PictureViewer.tsx`), in English for the tests; the viewer calls the
 * message when it draws.
 */
export const SHOWN_AT_OWN_SIZE = m.uiPictureViewerShownAtOwnSize();

/**
 * A picture's width, then its height. Where it is drawn it sits in an element
 * marked `dir="ltr"`, since a right-to-left line lays "480 × 270" out as
 * "270 × 480" (docs/i18n.md, "Right to left").
 */
export function pictureSize(size: { width: number; height: number }): string {
  return `${size.width} × ${size.height}`;
}

type HintShown = "one" | "own" | "fitted";

function hintWords(shown: HintShown, size: string): string {
  if (shown === "one") return m.uiPictureViewerHintOne({ size });
  if (shown === "own") return m.uiPictureViewerHintOwn({ size });
  return m.uiPictureViewerHintFitted({ size });
}

/** The hint under a picture: its size, then how it is shown at 1:1, at its own size or fitted. */
export function pictureHint(size: { width: number; height: number }, shown: HintShown): string {
  return hintWords(shown, pictureSize(size));
}

/** Holds the size's place in the hint's message; no translation writes it. */
const SIZE_MARK = "\u0000";

/**
 * The hint's words on either side of its size, which the viewer draws apart
 * between them, isolated left to right, so the rest of the sentence keeps the
 * language's direction.
 */
export function pictureHintAround(shown: HintShown): { before: string; after: string } {
  const [before = "", after = ""] = hintWords(shown, SIZE_MARK).split(SIZE_MARK);
  return { before, after };
}
