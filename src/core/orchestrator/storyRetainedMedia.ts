import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import type { ChangePresentation, PresentationAsset } from "@shared/changePresentation";
import { restoreKeptCopy } from "../pi/cardImages";

type MediaDir = (taskId: string) => string;

export const hash = (text: string | Uint8Array) => createHash("sha256").update(text).digest("hex");

/**
 * What to do when the app's stored copy of a story picture is gone and no
 * identical copy is left to keep again: the view and side it showed, and
 * preparing again from the picture's original file, whose bytes still pass
 * the kept Before comparison (INF-3672).
 */
function missingMediaWords(story: ChangePresentation, asset: PresentationAsset): string {
  for (const view of story.views)
    for (const side of ["before", "after"] as const)
      if (view[side].some((media) => media.asset === asset.id || media.poster === asset.id))
        return `The app's stored copy of the ${side === "before" ? "Before" : "After"} picture for ${view.caption} is gone, and no identical copy is left. Prepare the story again naming that picture's original file.`;
  return "The app's stored copy of a story picture is gone, and no identical copy is left. Prepare the story again naming each picture's original file.";
}

export async function checkRetained(mediaDir: MediaDir, story: ChangePresentation): Promise<void> {
  for (const asset of story.assets) await readAsset(mediaDir, story, asset);
  const ids = new Set(story.assets.map((asset) => asset.id));
  if (ids.size !== story.assets.length)
    throw new Error("Duplicate retained attachment identities.");
  for (const view of story.views)
    for (const media of [...view.before, ...view.after]) {
      if (!ids.has(media.asset) || (media.poster && !ids.has(media.poster)))
        throw new Error("Missing retained attachment identity.");
    }
}
export async function readAsset(
  mediaDir: MediaDir,
  story: ChangePresentation,
  asset: PresentationAsset,
): Promise<Uint8Array> {
  const dir = mediaDir(story.taskId);
  if (!asset.id.startsWith(`${story.taskId}-`))
    throw new Error("The retained media belongs to another task.");
  // A lost copy comes back from an identical one, or the refusal says what to do (INF-3672).
  if (
    !restoreKeptCopy(dir, asset.file, {
      taskId: story.taskId,
      sha256: asset.uploadSha256,
      bytes: asset.bytes,
    })
  )
    throw new Error(missingMediaWords(story, asset));
  const root = await realpath(dir);
  const file = await realpath(join(root, asset.file));
  if (relative(root, file) !== asset.file)
    throw new Error("The retained media escaped its task folder.");
  const bytes = await readFile(file);
  if (bytes.length !== asset.bytes || hash(bytes) !== asset.uploadSha256)
    throw new Error("The retained media changed after inspection.");
  return bytes;
}
