import type { ImageGenerationView } from "@shared/imageGeneration";
import { contractChange, listsChange } from "./contractChanges";

/**
 * Pictures on a Grok subscription (`grok-pictures.md`). A view from before
 * the change reads the Image generation list's row ids as a closed set, so
 * a Grok row would leave its whole list unreadable there.
 */
export const GROK_PICTURES = contractChange("grok-pictures");

const IMAGE_GENERATION_VIEWS = new Set([
  "inf:settings:image-generation:get",
  "inf:settings:image-generation:set",
]);

/** An answer as a view without the change reads it: the Image generation list without its Grok row. */
export function grokPicturesFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (
    !IMAGE_GENERATION_VIEWS.has(channel) ||
    listsChange(changes, GROK_PICTURES) ||
    !value ||
    typeof value !== "object"
  )
    return value;
  const view = value as ImageGenerationView;
  if (!Array.isArray(view.rows)) return value;
  return { ...view, rows: view.rows.filter((row) => row.id !== "grok") };
}
