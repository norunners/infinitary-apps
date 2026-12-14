import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Core } from "@core/index";
import { crewmateCardPicturesDir } from "@core/paths";
import { type MediaProbe, verifyCardImages } from "@core/pi/cardImages";
import { readSoundClip } from "@core/soundFormat";
import { seedTask } from "@core/tasks/seedTask";
import { readDemoVideo } from "@core/videoFormat";
import { fileSizeWords } from "@shared/attachments";
import { type CardFile, cardFileId, cardFileStoredName } from "@shared/cardFiles";
import { encodePng } from "../e2e/pictureFixtures";
import { MOVING_BOX, movingBoxBytes } from "./mp4Fixture";

const TASK_ID = "phone-task-files";
export const TASK_FILES_OLDER_TITLE = "The first draft of the letter";
export const TASK_FILES_NEWER_TITLE = "The letter and the repair form are ready";

/** A tenant's papers for a broken boiler, as a crewmate hands them to send to the landlord. */
const LETTER = [
  "landlord-letter.txt",
  "Dear Ms. Alvarez,\n\nThe heating in flat 4 has been off since Monday morning.\nCould someone look at the boiler this week?\n\nKind regards,\nSam Okafor\n",
] as const;
const FORM = [
  "repair-request-form.txt",
  "Repair request\nFlat: 4\nWhat: boiler, no heating or hot water\nSince: Monday\n",
] as const;
const GAUGE = [
  "boiler-pressure-gauge.txt",
  "Photo note: the boiler's pressure gauge reads 0 bar, below the green band.\n",
] as const;

/** Each picture's pixels: the gauge on both cards, the valve on the older one, the label on the newer one. */
const PICTURE_SIZE = { width: 640, height: 360 };
const PICTURES = {
  gauge: { path: "shots/gauge.png", alt: "The pressure gauge reading zero", fill: [200, 60, 50] },
  valve: { path: "shots/valve.png", alt: "The radiator valve, closed", fill: [40, 110, 190] },
  label: { path: "shots/label.png", alt: "The boiler's model label", fill: [60, 160, 90] },
} as const;
const DEMO_CAPTION = "The boiler lights after the reset.";
const SOUND_CAPTION = "The knock the boiler makes before it stops";

/** The host's probe as each kept recording's or clip's own bytes state it, which a test home has no window to play. */
const probe: MediaProbe = async ({ bytes, contentType }) => {
  if (contentType.startsWith("audio/")) {
    const read = readSoundClip(bytes);
    return read.ok
      ? { ok: true, width: 0, height: 0, durationMs: read.clip.durationMs }
      : { ok: false, reason: read.reason };
  }
  const read = readDemoVideo(bytes);
  return read.ok
    ? { ok: true, ...read.video }
    : { ok: false, reason: "the decoder could not open it" };
};

const figure = (picture: { path: string; alt: string }) =>
  `<figure><img src="${picture.path}" alt="${picture.alt}"><figcaption>${picture.alt}</figcaption></figure>`;

/**
 * INF-9315's plan, part files-place-phone (ios/Infinitary/InfinitaryUITests/PhoneJourney+TaskFiles.swift): one task
 * whose two cards hold what a task's Files tab gathers, kept and verified as the host keeps a crewmate's card. The
 * older card, a past card, holds the letter, the gauge note and two pictures; the newer, open one holds the same
 * letter, the repair form, the gauge picture again, a picture of its own, a demo recording and a sound clip. Answers
 * the titles, the task's key and what the list holds in its order. `clear` puts every card away
 * (`clearPhoneCards`), first so these are the only cards, then to make the older one a past card.
 */
export async function raiseTaskFiles(core: Core, clear: (core: Core) => Promise<void>) {
  await clear(core);
  const task = seedTask(core.services.tasks, {
    id: TASK_ID,
    title: "Gather the boiler papers for the landlord",
    status: "idle",
    shape: { kind: "research", deliverable: "answer" },
  });
  const worktree = join(core.paths.userData, "task-files-worktree");
  mkdirSync(join(worktree, "shots"), { recursive: true });
  const dir = crewmateCardPicturesDir(core.paths, task.id);
  mkdirSync(dir, { recursive: true });
  const keep = ([name, text]: readonly [string, string]): CardFile => {
    const bytes = Buffer.from(text);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const id = cardFileId(task.id, sha256);
    const path = join(dir, cardFileStoredName(id));
    writeFileSync(path, bytes, { mode: 0o600 });
    return { id, name, bytes: bytes.length, sha256, path };
  };
  for (const { path, fill } of Object.values(PICTURES))
    writeFileSync(
      join(worktree, path),
      encodePng(PICTURE_SIZE.width, PICTURE_SIZE.height, (x, y) =>
        x > 220 && x < 420 && y > 80 && y < 280 ? [240, 240, 240] : [...fill],
      ),
    );
  writeFileSync(join(worktree, "shots", "start.mp4"), movingBoxBytes());
  writeFileSync(
    join(worktree, "shots", "start.png"),
    encodePng(MOVING_BOX.width, MOVING_BOX.height, (x) => (x < 80 ? [230, 140, 30] : [30, 30, 30])),
  );
  writeFileSync(
    join(worktree, "shots", "knock.m4a"),
    readFileSync(join(import.meta.dirname, "../fixtures/sound/tone.m4a")),
  );
  const root = { worktree, dir, taskId: task.id, probe };
  const cards = core.services.supervisor.cards;

  const older = await verifyCardImages(
    `<p>A first draft of the letter, the gauge note, and the two pictures I took.</p>${figure(PICTURES.gauge)}${figure(PICTURES.valve)}`,
    root,
  );
  const olderFiles = [keep(LETTER), keep(GAUGE)];
  const olderId = cards.emitCrewmateCard(
    task.id,
    {
      id: "task-files-first",
      title: TASK_FILES_OLDER_TITLE,
      actions: [],
      files: olderFiles,
      ...older,
    },
    "crew",
  );
  await clear(core);

  const newer = await verifyCardImages(
    [
      "<p>The letter and the repair form, with the pictures, the boiler starting and the knock it made.</p>",
      figure(PICTURES.gauge),
      figure(PICTURES.label),
      `<figure data-inf-demo="shots/start.mp4"><img src="shots/start.png" alt="The boiler starting"><figcaption>${DEMO_CAPTION}</figcaption></figure>`,
      `<figure data-inf-sound="shots/knock.m4a"><figcaption>${SOUND_CAPTION}</figcaption></figure>`,
    ].join(""),
    root,
  );
  const newerFiles = [keep(LETTER), keep(FORM)];
  const newerId = cards.emitCrewmateCard(
    task.id,
    {
      id: "task-files-second",
      title: TASK_FILES_NEWER_TITLE,
      actions: [],
      files: newerFiles,
      ...newer,
    },
    "crew",
  );
  cards.closeOut({ kind: "crewmate", taskId: task.id }, "idle");
  const line = (file: CardFile) => `${file.name} · ${fileSizeWords(file.bytes)}`;
  return {
    taskId: task.id,
    key: core.services.tasks.get(task.id)?.key,
    older: { id: olderId, title: TASK_FILES_OLDER_TITLE, files: [line(olderFiles[1] as CardFile)] },
    newer: { id: newerId, title: TASK_FILES_NEWER_TITLE, files: newerFiles.map(line) },
    // The viewer's pictures in the list's order: the newer card's, then the older card's own.
    pictures: [PICTURES.gauge.alt, PICTURES.label.alt, PICTURES.valve.alt],
    pictureSize: PICTURE_SIZE,
    demoCaption: DEMO_CAPTION,
    soundCaption: SOUND_CAPTION,
    // Three files, three pictures, one recording and one clip.
    count: 8,
  };
}
