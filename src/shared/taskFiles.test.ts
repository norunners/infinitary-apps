import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type CardFile, cardFileId } from "./cardFiles";
import { cardMediaUrl, cardPictureUrl } from "./cardPictures";
import { type TaskCardPicture, type TaskCardSound, taskFilesOf } from "./taskFiles";

const TASK = "7a425553";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
/** A kept copy's minted id, random per card as the host mints them (`src/core/pi/cardImages.ts`). */
const minted = () => `${TASK}-${randomBytes(16).toString("hex")}`;

/** A letter and a receipt, as a crewmate hands the captain documents to send. */
const LETTER = "Dear Ms. Alvarez,\n\nThe heating in flat 4 has been off since Monday morning.\n";
const RECEIPT = "Boiler service, 12 March: 140.00 paid in full.\n";

/**
 * What a card of the task can hold, each as a card keeps it: the same
 * content on two cards keeps its sha256 (and a file its id, which the
 * sha256 names) but each card keeps its own copy of a picture, recording or
 * clip at its own minted address. A picture kept before pictures carried a
 * digest, and a sound clip, which keeps none, are known only by their copy.
 */
const ITEMS = ["letter", "receipt", "picture", "older picture", "recording", "clip"] as const;
type Item = (typeof ITEMS)[number];

function fileOf(text: string, name: string): CardFile {
  const digest = sha256(text);
  return {
    id: cardFileId(TASK, digest),
    name,
    bytes: Buffer.byteLength(text),
    sha256: digest,
    path: `shots/${name}`,
  };
}

/** One card holding `mask`'s items (bit i holds `ITEMS[i]`), with fresh copies of its own. */
function cardOf(index: number, mask: number) {
  const holds = (item: Item) => (mask & (1 << ITEMS.indexOf(item))) !== 0;
  const files: CardFile[] = [];
  if (holds("letter")) files.push(fileOf(LETTER, "landlord-letter.txt"));
  if (holds("receipt")) files.push(fileOf(RECEIPT, "boiler-receipt.txt"));
  const pictures: TaskCardPicture[] = [];
  if (holds("picture"))
    pictures.push({
      src: cardPictureUrl(minted(), "png"),
      alt: "The boiler's pressure gauge reading zero",
      width: 1280,
      height: 720,
      sha256: sha256("gauge.png"),
    });
  if (holds("older picture"))
    pictures.push({
      src: cardPictureUrl(minted(), "webp"),
      alt: "The radiator valve",
      width: 800,
      height: 600,
    });
  if (holds("recording"))
    pictures.push({
      src: cardPictureUrl(minted(), "png"),
      alt: "The boiler starting",
      width: 1280,
      height: 720,
      sha256: sha256(`poster ${index}`),
      demo: {
        src: cardMediaUrl(minted(), "mp4"),
        kind: "mp4",
        durationMs: 9000,
        sha256: sha256("boiler-start.mp4"),
        caption: "The boiler lights after the reset",
      },
    });
  const sounds: TaskCardSound[] = holds("clip")
    ? [
        {
          src: cardMediaUrl(minted(), "m4a"),
          caption: "The knocking the boiler makes",
          durationMs: 4000,
        },
      ]
    : [];
  return {
    id: `card-${index}`,
    title: `Card ${index}`,
    state: index % 2 === 0 ? ("open" as const) : ("closed" as const),
    ...(files.length ? { files } : {}),
    ...(pictures.length ? { pictures } : {}),
    ...(sounds.length ? { sounds } : {}),
  };
}

/**
 * The rule, worked out from the cards' masks alone and never from
 * `taskFilesOf`: each distinct item once, in kind order then newest card
 * first then the card's own order, named by the newest card holding it.
 * Shared contents are one item; an older picture and a clip are one per card.
 */
function expected(masks: readonly number[]) {
  const named = (item: Item, shared: boolean) =>
    masks
      .flatMap((mask, card) =>
        mask & (1 << ITEMS.indexOf(item)) ? [`${item} from card-${card}`] : [],
      )
      .slice(0, shared ? 1 : undefined);
  const files = [
    ...masks.flatMap((mask, card) =>
      (["letter", "receipt"] as const).flatMap((item) =>
        mask & (1 << ITEMS.indexOf(item)) &&
        masks.findIndex((other) => other & (1 << ITEMS.indexOf(item))) === card
          ? [`${item} from card-${card}`]
          : [],
      ),
    ),
  ];
  const pictures = masks.flatMap((mask, card) => [
    ...(mask & (1 << ITEMS.indexOf("picture")) &&
    masks.findIndex((other) => other & (1 << ITEMS.indexOf("picture"))) === card
      ? [`picture from card-${card}`]
      : []),
    ...(mask & (1 << ITEMS.indexOf("older picture")) ? [`older picture from card-${card}`] : []),
  ]);
  const recordings = named("recording", true);
  const sounds = named("clip", false);
  return {
    files,
    pictures,
    recordings,
    sounds,
    count: files.length + pictures.length + recordings.length + sounds.length,
  };
}

const ITEM_OF_ALT: Record<string, Item> = {
  "The boiler's pressure gauge reading zero": "picture",
  "The radiator valve": "older picture",
};
const FILE_OF_NAME: Record<string, Item> = {
  "landlord-letter.txt": "letter",
  "boiler-receipt.txt": "receipt",
};

/** What the real `taskFilesOf` listed, in the same words as `expected`. */
function listed(cards: ReturnType<typeof cardOf>[]) {
  const list = taskFilesOf(cards);
  return {
    files: list.files.map(({ file, card }) => `${FILE_OF_NAME[file.name]} from ${card.id}`),
    pictures: list.pictures.map(
      ({ picture, card }) => `${ITEM_OF_ALT[picture.alt]} from ${card.id}`,
    ),
    recordings: list.recordings.map(({ card }) => `recording from ${card.id}`),
    sounds: list.sounds.map(({ card }) => `clip from ${card.id}`),
    count: list.count,
  };
}

describe("taskFilesOf", () => {
  // Formal verification, bounded check (INF-9315's plan, part files-place-mac):
  // "The Files list holds each distinct file, recording and digested picture of
  // the task's cards exactly once, and a sound clip or a picture kept without a
  // digest once per card copy, named by the newest card holding it, newest card
  // first." Every combination of what up to three cards hold,
  // each card any subset of the six items: 1 + 64 + 64^2 + 64^3 cases.
  it("lists each distinct item of up to three cards once, named by the newest card holding it", () => {
    let cases = 0;
    const all = 1 << ITEMS.length;
    // Each card place keeps its own copies whatever the other places hold, so it is made once.
    const made = [0, 1, 2].map((index) =>
      Array.from({ length: all }, (_, mask) => cardOf(index, mask)),
    );
    const check = (masks: number[]) => {
      cases += 1;
      const cards = masks.map((mask, index) => made[index]?.[mask] ?? cardOf(index, mask));
      const got = listed(cards);
      const want = expected(masks);
      if (JSON.stringify(got) !== JSON.stringify(want))
        expect({ masks, got }).toEqual({ masks, got: want });
    };
    check([]);
    for (let a = 0; a < all; a++) {
      check([a]);
      for (let b = 0; b < all; b++) {
        check([a, b]);
        for (let c = 0; c < all; c++) check([a, b, c]);
      }
    }
    expect(cases).toBe(1 + all + all ** 2 + all ** 3);
  });

  it("names the card an item is from with its title and state, for its link", () => {
    const newer = cardOf(0, 1 << ITEMS.indexOf("letter"));
    const older = cardOf(1, 1 << ITEMS.indexOf("letter"));
    const list = taskFilesOf([newer, older]);
    expect(list.files).toHaveLength(1);
    expect(list.files[0]?.card).toEqual({ id: "card-0", title: "Card 0", state: "open" });
    expect(list.files[0]?.file.name).toBe("landlord-letter.txt");
  });
});
