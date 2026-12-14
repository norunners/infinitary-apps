import { z } from "zod";
import { type CardFile, cardFileSchema } from "./cardFiles";

/**
 * A task's Files tab (docs/task-card-tabs.md, "The Files tab"; INF-9315's
 * plan, part files-place-mac): every file, picture, demo recording and sound
 * clip the task's cards hold now, read from what each card already keeps -
 * its files for the captain (`cards.files_json`), its verified pictures
 * (`cards.pictures_json`) and the clips its body names - so nothing is
 * stored or copied for it. Each card row of the detail read carries its own
 * (`taskCardRowSchema`); `taskFilesOf` folds them into the one list.
 */

/** Where a kept copy is served: the frame scheme's address the card's body names it by. */
const served = z.string().min(1).max(1024);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** A demo recording a picture is the poster of, as the card's body names it. */
export const taskCardDemoSchema = z.strictObject({
  src: served,
  kind: z.enum(["mp4", "gif"]),
  durationMs: z.number().int().positive(),
  sha256,
  /** The demo's figcaption; empty for none. */
  caption: z.string().max(2000),
  /** The host marked the recording as keeping a sound track. */
  sound: z.literal(true).optional(),
});

/** One verified picture of a card's latest version, at its served address. */
export const taskCardPictureSchema = z.strictObject({
  src: served,
  alt: z.string().max(2000),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Verified content identity; absent on a picture kept before pictures carried one. */
  sha256: sha256.optional(),
  /** The recording this picture is the poster of. */
  demo: taskCardDemoSchema.optional(),
});
export type TaskCardPicture = z.infer<typeof taskCardPictureSchema>;

/** One sound clip of a card's latest version, at its served address. */
export const taskCardSoundSchema = z.strictObject({
  src: served,
  caption: z.string().max(2000),
  durationMs: z.number().int().positive(),
});
export type TaskCardSound = z.infer<typeof taskCardSoundSchema>;

/** What one card of a task holds for its Files tab: each absent when it holds none. */
export const taskCardHoldsShape = {
  /** Its latest version's files for the captain, a merge card's from its saved story included. */
  files: z.array(cardFileSchema).min(1).optional(),
  /** Its latest version's pictures in body order, demo posters with their recording. */
  pictures: z.array(taskCardPictureSchema).min(1).optional(),
  /** Its latest version's sound clips in body order. */
  sounds: z.array(taskCardSoundSchema).min(1).optional(),
};

/** The card an item of the list is from, which its link opens. */
export type TaskFilesCard = { id: string; title: string; state: "open" | "closed" };

type HoldingCard = TaskFilesCard & {
  files?: readonly CardFile[] | undefined;
  pictures?: readonly TaskCardPicture[] | undefined;
  sounds?: readonly TaskCardSound[] | undefined;
};

export type TaskFilesList = {
  files: { file: CardFile; card: TaskFilesCard }[];
  /** Pictures that are no demo's poster: the picture viewer steps through these. */
  pictures: { picture: TaskCardPicture; card: TaskFilesCard }[];
  /** Demo recordings, each by its poster. */
  recordings: {
    picture: TaskCardPicture & { demo: NonNullable<TaskCardPicture["demo"]> };
    card: TaskFilesCard;
  }[];
  sounds: { sound: TaskCardSound; card: TaskFilesCard }[];
  /** How many items the list holds, which the tab shows beside its name. */
  count: number;
};

export const NO_TASK_FILES: TaskFilesList = {
  files: [],
  pictures: [],
  recordings: [],
  sounds: [],
  count: 0,
};

/**
 * The Files tab's list from a task's cards, given newest first as the detail
 * read orders them: each kind in that order, then in each card's own order,
 * and the same content once - a file or picture by its sha256, a recording
 * by its recording's, a picture kept before pictures carried a digest by its
 * kept copy, and a sound clip by its kept copy, since clips keep no digest -
 * named by the newest card that holds it.
 */
export function taskFilesOf(cards: readonly HoldingCard[]): TaskFilesList {
  // One set per kind, so a file and a picture of the same bytes stay two items.
  const seen = {
    file: new Set<string>(),
    recording: new Set<string>(),
    picture: new Set<string>(),
    sound: new Set<string>(),
  };
  const first = (kind: keyof typeof seen, key: string) => {
    if (seen[kind].has(key)) return false;
    seen[kind].add(key);
    return true;
  };
  const list: TaskFilesList = { files: [], pictures: [], recordings: [], sounds: [], count: 0 };
  for (const holding of cards) {
    const card: TaskFilesCard = { id: holding.id, title: holding.title, state: holding.state };
    for (const file of holding.files ?? [])
      if (first("file", file.sha256)) list.files.push({ file, card });
    for (const picture of holding.pictures ?? []) {
      const { demo } = picture;
      if (demo) {
        if (first("recording", demo.sha256))
          list.recordings.push({ picture: { ...picture, demo }, card });
      } else if (first("picture", picture.sha256 ?? picture.src))
        list.pictures.push({ picture, card });
    }
    for (const sound of holding.sounds ?? [])
      if (first("sound", sound.src)) list.sounds.push({ sound, card });
  }
  list.count =
    list.files.length + list.pictures.length + list.recordings.length + list.sounds.length;
  return list;
}
