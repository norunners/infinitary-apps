import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cardFileId } from "@shared/cardFiles";
import type { Card } from "@shared/cards";
import { presentationCardFiles } from "@shared/changePresentation";
import { describe, expect, it } from "vitest";
import { encodePng } from "../../../tests/e2e/pictureFixtures";
import { movingBoxBytes } from "../../../tests/helpers/mp4Fixture";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type MediaProbe, verifyCardImages } from "../pi/cardImages";
import { readSoundClip } from "../soundFormat";
import { readDemoVideo } from "../videoFormat";
import { taskCardRowsWithHolds } from "./cardHolds";
import { CardStore } from "./cardStore";
import { openInMemoryDatabase } from "./db";

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

/**
 * The host's probe as each kept file's own bytes state it: the real one
 * plays it in a window, which this layer has none of.
 */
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

const card = (id: string, createdAt: number, extra: Partial<Card>): Card => ({
  id,
  taskId: "t1",
  author: "crewmate",
  priority: 30,
  title: `Card ${id}`,
  meta: "crewmate 1",
  body: "<p>Done.</p>",
  actions: [],
  status: "ready",
  createdAt,
  ...extra,
});

describe("taskCardRowsWithHolds: what each card holds for the Files tab", () => {
  // INF-9315's plan, part files-place-mac: every picture, demo recording and
  // sound clip a card holds, from what it already keeps.
  it("reads a card's verified pictures, demo and clip at the addresses its body names them by", async () => {
    const base = scratchDir("fm-card-holds-");
    const worktree = join(base, "worktree");
    await mkdir(join(worktree, "shots"), { recursive: true });
    const gauge = encodePng(64, 36, (x) => [x * 4, 80, 120]);
    const poster = encodePng(48, 27, () => [30, 30, 30]);
    const recording = movingBoxBytes();
    const tone = await readFile("tests/fixtures/sound/tone.m4a");
    await writeFile(join(worktree, "shots", "gauge.png"), gauge);
    await writeFile(join(worktree, "shots", "poster.png"), poster);
    await writeFile(join(worktree, "shots", "start.mp4"), recording);
    await writeFile(join(worktree, "shots", "knock.m4a"), tone);
    const verified = await verifyCardImages(
      [
        '<p>The boiler is fixed.</p><img src="shots/gauge.png" alt="The gauge back at 1.5 bar">',
        '<figure data-inf-demo="shots/start.mp4"><img src="shots/poster.png" alt="The boiler lighting">',
        "<figcaption>The boiler lights after the reset.</figcaption></figure>",
        '<figure data-inf-sound="shots/knock.m4a"><figcaption>The knock before the fix</figcaption></figure>',
      ].join(""),
      { worktree, dir: join(base, "crewmates", "t1", "cards"), taskId: "t1", probe },
    );
    const store = new CardStore(openInMemoryDatabase());
    store.upsert(card("c1", 1000, verified));

    const [row] = taskCardRowsWithHolds(store, "t1");
    const [picture, demoPoster] = verified.pictures;
    const src = (id: string | undefined, kind: string) => {
      const found = verified.body.match(new RegExp(`app-frame://${kind}/${id}\\.[a-z0-9]+`));
      return found?.[0];
    };
    expect(row?.pictures).toEqual([
      {
        src: src(picture?.id, "images"),
        alt: "The gauge back at 1.5 bar",
        width: 64,
        height: 36,
        sha256: sha256(gauge),
      },
      {
        src: src(demoPoster?.id, "images"),
        alt: "The boiler lighting",
        width: 48,
        height: 27,
        sha256: sha256(poster),
        demo: {
          src: src(demoPoster?.demo?.id, "media"),
          kind: "mp4",
          durationMs: 3000,
          sha256: sha256(recording),
          caption: "The boiler lights after the reset.",
        },
      },
    ]);
    const clip = readSoundClip(tone);
    if (!clip.ok) throw new Error(clip.reason);
    expect(row?.sounds).toEqual([
      {
        src: expect.stringMatching(/^app-frame:\/\/media\/t1-[0-9a-f]{32}\.m4a$/),
        caption: "The knock before the fix",
        durationMs: clip.clip.durationMs,
      },
    ]);
    expect(verified.body).toContain(row?.sounds?.[0]?.src);
    expect(row).not.toHaveProperty("files");
  });

  // INF-9315's plan: "each card's latest version". A revision that drops a
  // file and a picture lists only what the revision holds.
  it("reads only a revised card's latest version, never what an earlier version held", async () => {
    const base = scratchDir("fm-card-holds-revised-");
    const worktree = join(base, "worktree");
    await mkdir(join(worktree, "shots"), { recursive: true });
    const gauge = encodePng(64, 36, (x) => [x * 4, 80, 120]);
    const valve = encodePng(40, 30, (_x, y) => [200, y * 6, 40]);
    await writeFile(join(worktree, "shots", "gauge.png"), gauge);
    await writeFile(join(worktree, "shots", "valve.png"), valve);
    const letter = "Dear Ms. Alvarez,\n\nThe heating in flat 4 has been off since Monday.\n";
    const receipt = "Boiler service, 12 March: 140.00 paid in full.\n";
    const fileOf = (text: string, name: string) => ({
      id: cardFileId("t1", sha256(text)),
      name,
      bytes: Buffer.byteLength(text),
      sha256: sha256(text),
      path: `shots/${name}`,
    });
    const keep = (body: string) =>
      verifyCardImages(body, {
        worktree,
        dir: join(base, "crewmates", "t1", "cards"),
        taskId: "t1",
        probe,
      });
    const first = await keep(
      '<img src="shots/gauge.png" alt="The gauge at zero"><img src="shots/valve.png" alt="The radiator valve">',
    );
    const store = new CardStore(openInMemoryDatabase());
    store.upsert(
      card("c1", 1000, {
        ...first,
        files: [fileOf(letter, "landlord-letter.txt"), fileOf(receipt, "boiler-receipt.txt")],
      }),
    );
    const revised = await keep('<img src="shots/gauge.png" alt="The gauge back at 1.5 bar">');
    store.upsert(card("c1", 1000, { ...revised, files: [fileOf(letter, "landlord-letter.txt")] }));

    const [row] = taskCardRowsWithHolds(store, "t1");
    expect(row?.files?.map((file) => file.name)).toEqual(["landlord-letter.txt"]);
    expect(row?.pictures?.map((picture) => [picture.alt, picture.sha256])).toEqual([
      ["The gauge back at 1.5 bar", sha256(gauge)],
    ]);
  });

  // INF-9315's plan: a merge card's files come from its saved story, open or past.
  it("reads a merge card's files from its saved story, and a past card's as an open one's", () => {
    const letter = "Dear Ms. Alvarez,\n\nThe heating in flat 4 has been off since Monday.\n";
    const digest = sha256(letter);
    const head = "a".repeat(40);
    const files = presentationCardFiles({
      head,
      files: [
        {
          id: cardFileId("t1", digest),
          name: "landlord-letter.txt",
          bytes: Buffer.byteLength(letter),
          sha256: digest,
          path: "docs/landlord-letter.txt",
          project: "docs/landlord-letter.txt",
          from: head,
        },
      ],
    });
    const store = new CardStore(openInMemoryDatabase());
    store.upsert(card("merge", 2000, { title: "Merge the letter", files }));
    store.upsert(card("older", 1000, { title: "The first draft", files }));
    store.resolve("older", "done");

    const rows = taskCardRowsWithHolds(store, "t1");
    expect(rows.map((row) => [row.id, row.state, row.files?.map((file) => file.name)])).toEqual([
      ["merge", "open", ["landlord-letter.txt"]],
      ["older", "closed", ["landlord-letter.txt"]],
    ]);
    expect(rows[0]?.files?.[0]).toMatchObject({ sha256: digest, origin: "change" });
    expect(rows.every((row) => !("pictures" in row) && !("sounds" in row))).toBe(true);
  });
});
