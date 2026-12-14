import {
  CARD_PICTURE_HOST,
  cardMediaUrl,
  parseCardPictureFileName,
  playableDemoKind,
  playableSoundKind,
} from "@shared/cardPictures";
import type { Card } from "@shared/cards";
import { hookValue } from "@shared/codeNames";
import { APP_FRAME_SCHEME } from "@shared/csp";
import type { TaskCardPicture, TaskCardSound } from "@shared/taskFiles";
import type { TaskCardRow } from "@shared/tasks";
import { Parser } from "htmlparser2";
import type { CardStore } from "./cardStore";

export type CardHolds = {
  files?: NonNullable<Card["files"]>;
  pictures?: TaskCardPicture[];
  sounds?: TaskCardSound[];
};

type BodyMedia = {
  /** Each verified picture's served address, by its minted id. */
  pictureSrc: Map<string, string>;
  /** Each demo figure's caption and sound mark, by its recording's served address. */
  demos: Map<string, { caption: string; sound: boolean }>;
  sounds: TaskCardSound[];
};

const PICTURE_PREFIX = `${APP_FRAME_SCHEME}://${CARD_PICTURE_HOST}/`;

/**
 * What a card body names by the host's served addresses: the pictures,
 * each demo figure's caption, and each sound clip with its caption and
 * length, as the host wrote them when it kept the copies
 * (`src/core/pi/cardImages.ts`). Only minted addresses count, so a body
 * cannot name anything its card was not verified with.
 */
function bodyMedia(body: string): BodyMedia {
  const found: BodyMedia = { pictureSrc: new Map(), demos: new Map(), sounds: [] };
  /** Open figures, innermost last, with the caption text gathered so far. */
  const figures: {
    demo?: string;
    demoSound?: boolean;
    sound?: { src: string; durationMs: number };
    caption: string;
  }[] = [];
  let inCaption = 0;
  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name === "figure") {
          const demo = hookValue(attribs, "demo")?.trim();
          const sound = hookValue(attribs, "sound")?.trim();
          const durationMs = Number(hookValue(attribs, "sound-duration"));
          figures.push({
            ...(demo && playableDemoKind(demo)
              ? { demo, demoSound: hookValue(attribs, "demo-sound") === "true" }
              : {}),
            ...(sound && playableSoundKind(sound) && Number.isInteger(durationMs) && durationMs > 0
              ? { sound: { src: sound, durationMs } }
              : {}),
            caption: "",
          });
        } else if (name === "figcaption") inCaption += 1;
        else if (name === "img") {
          const src = attribs.src?.trim() ?? "";
          const named = src.startsWith(PICTURE_PREFIX)
            ? parseCardPictureFileName(src.slice(PICTURE_PREFIX.length))
            : undefined;
          if (named) found.pictureSrc.set(named.fileName.replace(/\.[a-z]+$/, ""), src);
        }
      },
      ontext(text) {
        const figure = figures.at(-1);
        if (inCaption > 0 && figure) figure.caption += text;
      },
      onclosetag(name) {
        if (name === "figcaption") inCaption = Math.max(0, inCaption - 1);
        if (name !== "figure") return;
        const figure = figures.pop();
        if (!figure) return;
        const caption = figure.caption.replace(/\s+/g, " ").trim();
        if (figure.demo)
          found.demos.set(figure.demo, { caption, sound: figure.demoSound === true });
        if (figure.sound) found.sounds.push({ ...figure.sound, caption });
      },
    },
    { decodeEntities: true },
  );
  parser.write(body);
  parser.end();
  return found;
}

/**
 * What a card's latest version holds for its task's Files tab
 * (`@shared/taskFiles`): its files for the captain as kept on the row, a
 * merge card's from its saved story among them; its verified pictures at
 * the addresses its body names them by, a demo poster with its recording;
 * and its sound clips. A picture its body no longer names is left out, as
 * the card no longer shows it. Pure read: the body is parsed only when the
 * card keeps a picture or names a clip.
 */
export function cardHolds(card: Card): CardHolds {
  const kept = card.pictures ?? [];
  const media = kept.length > 0 || card.body.includes("-sound=") ? bodyMedia(card.body) : undefined;
  const pictures: TaskCardPicture[] = [];
  for (const picture of kept) {
    const src = media?.pictureSrc.get(picture.id);
    if (!src) continue;
    const demoSrc = picture.demo ? cardMediaUrl(picture.demo.id, picture.demo.kind) : undefined;
    const figure = demoSrc ? media?.demos.get(demoSrc) : undefined;
    pictures.push({
      src,
      alt: picture.alt,
      width: picture.width,
      height: picture.height,
      ...(picture.sha256 ? { sha256: picture.sha256 } : {}),
      ...(picture.demo && demoSrc
        ? {
            demo: {
              src: demoSrc,
              kind: picture.demo.kind,
              durationMs: picture.demo.durationMs,
              sha256: picture.demo.sha256,
              caption: figure?.caption ?? "",
              ...(figure?.sound ? { sound: true as const } : {}),
            },
          }
        : {}),
    });
  }
  const sounds = media?.sounds ?? [];
  return {
    ...(card.files?.length ? { files: card.files } : {}),
    ...(pictures.length ? { pictures } : {}),
    ...(sounds.length ? { sounds } : {}),
  };
}

/**
 * The task's card rows (`CardStore.forTask`), each with what its card's
 * latest version holds, open or closed, for the record's Files tab.
 */
export function taskCardRowsWithHolds(
  store: Pick<CardStore, "forTask" | "get">,
  taskId: string,
  extraIds?: readonly string[],
): TaskCardRow[] {
  return store.forTask(taskId, extraIds).map((row) => {
    const card = store.get(row.id);
    return card ? { ...row, ...cardHolds(card) } : row;
  });
}
