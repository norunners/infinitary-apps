import { createHash } from "node:crypto";
import { readFile, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { deflateRawSync } from "node:zlib";
import { AFTER_MERGE_TITLE_PREFIX } from "@shared/afterMerge";
import { CARD_PICTURE_TYPES, CARD_TYPEFACE_HOST } from "@shared/cardPictures";
import type { StagedCardSection } from "@shared/cardSections";
import type { CardPicture } from "@shared/cards";
import {
  type ChangePresentationDraft,
  changePresentationDraftSchema,
  type PresentationAsset,
  type PresentationMedia,
  type RetainedPresentationMedia,
  type StagedChangePresentation,
} from "@shared/changePresentation";
import { APP_FRAME_SCHEME } from "@shared/csp";
import { TASK_TITLE_MAX } from "@shared/taskTitle";
import { parseWithZodRefusal } from "@shared/zodRefusal";
import { presentationHtmlText } from "../forge";
import { git } from "../workspace/git";
import { readCardBodyFile } from "./cardBodyFile";
import { type CardFileRoot, keepStoryFiles } from "./cardFiles";
import { type CardPictureRoot, containedFile, verifyCardImages } from "./cardImages";
import { lintCardShape } from "./cardLint";

export type { StagedChangePresentation } from "@shared/changePresentation";

const MAP_REFUSED = "Story map refused";

/**
 * A map view's data block, read from the file the author named and packed
 * as the map part reads a packed block (`docs/forge.md`, "A map view").
 */
async function packedMap(src: string, root: CardPictureRoot): Promise<string> {
  const evidence = root.evidenceDir
    ? await realpath(root.evidenceDir).catch(() => undefined)
    : undefined;
  const file = await containedFile(
    src,
    { worktree: await realpath(root.worktree), ...(evidence ? { evidence } : {}) },
    MAP_REFUSED,
  );
  const info = await stat(file);
  // Map data deflates to about a tenth of its size, so a larger file would not fit the
  // story's 60,000-character limit; reading it whole would only spend memory.
  if (!info.isFile() || info.size > 1024 * 1024)
    throw new Error(`${MAP_REFUSED}: ${src} must be a file of at most 1 MB.`);
  let data: unknown;
  try {
    data = JSON.parse(await readFile(file, "utf8"));
  } catch {
    throw new Error(`${MAP_REFUSED}: ${src} is not JSON.`);
  }
  const record = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  // A single map file is the likely wrong file: the part reads the whole data block.
  if (!record(data) || !record(data.maps) || Object.keys(data.maps).length === 0)
    throw new Error(
      `${MAP_REFUSED}: ${src} must hold the map part's filled data block, { "maps": { "<folder>": <its map file> }, "compare": [...] }, not a single map file.`,
    );
  if (!Array.isArray(data.compare) || data.compare.length === 0)
    throw new Error(
      `${MAP_REFUSED}: ${src} needs a comparison in "compare" for the change view to draw.`,
    );
  return deflateRawSync(Buffer.from(JSON.stringify(data))).toString("base64");
}

const PART_REFUSED = "Story part refused";

/**
 * A free-form part's HTML (`docs/forge.md`, "A free-form part"): a card body
 * fragment in the task's card body folder, or named by an absolute path in
 * its evidence folder, read as emit_card reads a body_file.
 */
async function readPart(
  src: string,
  root: CardPictureRoot,
  cardBodiesDir: string | undefined,
  /** What the card calls the part, which the card shape lint names. */
  // i18n-exempt: the part's name in a refusal served to the crewmate
  title = "What changed",
): Promise<string> {
  const evidence = root.evidenceDir
    ? await realpath(root.evidenceDir).catch(() => undefined)
    : undefined;
  const inEvidence =
    evidence !== undefined &&
    isAbsolute(src) &&
    (await realpath(src).then(
      (file) => {
        const rel = relative(evidence, file);
        return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
      },
      () => false,
    ));
  const home = inEvidence ? evidence : cardBodiesDir;
  if (!home)
    throw new Error(
      `${PART_REFUSED}: name a file in your card body folder or your evidence folder.`,
    );
  let part: string;
  try {
    part = await readCardBodyFile(src, home);
  } catch (caught) {
    const said = caught instanceof Error ? caught.message : String(caught);
    throw new Error(
      `${PART_REFUSED}: ${said.replace(/^Card body file refused: /, "").replace("the task's card body folder", "your card body folder or your evidence folder")}`,
    );
  }
  const refusal = storyPartRefusal(part, title);
  if (refusal) throw new Error(`${PART_REFUSED}: ${refusal}`);
  return part;
}

/**
 * Why HTML the merge card draws inside its own body - a free-form part, or
 * a card section's filled or written body - cannot sit there, or undefined.
 */
export function storyPartRefusal(part: string, title: string): string | undefined {
  // The part sits inside the app's own merge card: it carries no question
  // or button, since only the app's merge action answers that card.
  if (/<\s*(?:input|select|textarea|button|form)\b/i.test(part) || /data-inf-action\b/i.test(part))
    return "the part is pictures and words only, with no question, field or button; the merge card's one answer is the app's merge action.";
  return lintCardShape({ title, body: part, actions: [] });
}

/**
 * An after-merge step's title becomes a task's title after the prefix the
 * host adds, so past its room it is refused naming the room and its length
 * (docs/task-record.md, "A task's title"), before the schema's own bound
 * answers in words without the length.
 */
function afterMergeTitlesFit(steps: unknown): void {
  if (!Array.isArray(steps)) return;
  const room = TASK_TITLE_MAX - AFTER_MERGE_TITLE_PREFIX.length;
  for (const [index, step] of steps.entries()) {
    const title: unknown = (step as { title?: unknown } | null)?.title;
    if (typeof title === "string" && title.length > room)
      throw new Error(
        `afterMerge step ${index + 1}'s title is ${title.length} characters, and it holds at most ${room}: its task is titled "${AFTER_MERGE_TITLE_PREFIX}" and the step's title, at most ${TASK_TITLE_MAX} in all. Say it in ${room} or fewer.`,
      );
  }
}

const SHORT_HEX_COMMIT = /^[0-9a-f]{4,39}$/i;
const FULL_HEX_COMMIT = /^[0-9a-f]{40,64}$/;

/**
 * When base or head is given as a short commit id the repository holds, refuse
 * before the schema's pattern check so the refusal prints its full commit id.
 */
async function fullCommitIdsFit(
  input: { base?: unknown; head?: unknown },
  worktree: string,
): Promise<void> {
  const problems: string[] = [];
  for (const field of ["base", "head"] as const) {
    const value = input[field];
    if (typeof value !== "string" || FULL_HEX_COMMIT.test(value) || !SHORT_HEX_COMMIT.test(value))
      continue;
    const resolved = await git(worktree, ["rev-parse", "--verify", `${value}^{commit}`]).catch(
      () => undefined,
    );
    if (resolved && FULL_HEX_COMMIT.test(resolved)) {
      // i18n-exempt: served only to crewmates as a prepare_change tool refusal
      problems.push(`${field} is short commit ${value}; give the full commit id ${resolved}.`);
    }
  }
  if (problems.length) throw new Error(`Story refused: ${problems.join(" ")}`);
}

/** Validate selected bytes using the existing card reader, without displaying a card. */
export async function stageChangePresentation(
  input: ChangePresentationDraft,
  root: CardPictureRoot,
  /** The task's card body folder, where a free-form part's file usually is. */
  cardBodiesDir?: string,
  /** Where the story's files for the captain are kept (`keepStoryFiles`). */
  fileRoot?: CardFileRoot,
): Promise<StagedChangePresentation> {
  afterMergeTitlesFit(input.afterMerge);
  await fullCommitIdsFit(input, root.worktree);
  const draft = parseWithZodRefusal(changePresentationDraftSchema, input, {
    prefix: "story",
    // i18n-exempt: refusal served only to the crewmate
    lead: "Story refused",
  });
  const selected = draft.views.flatMap((view) => [...view.before, ...view.after]);
  // These figures are generated solely from typed selected paths, never arbitrary author HTML.
  const body = selected
    .map((media) => {
      const text = presentationHtmlText;
      return `<figure${media.poster ? ` data-inf-demo="${text(media.path)}"` : ""}><img src="${text(media.poster ?? media.path)}" alt="${text(media.alt)}"></figure>`;
    })
    .join("\n");
  const copies = new Set<string>();
  try {
    const verified = await verifyCardImages(body, root, (file) => copies.add(file));
    if (verified.pictures.length !== selected.length)
      throw new Error("Evidence must name contained local files, never URLs or embedded data.");
    const assets: PresentationAsset[] = [];
    const add = (asset: PresentationAsset) => {
      if (!assets.some((kept) => kept.id === asset.id)) assets.push(asset);
    };
    const retain = async (picture: CardPicture): Promise<void> => {
      let image: PresentationAsset | undefined;
      for (const [extension, mediaType] of Object.entries(CARD_PICTURE_TYPES)) {
        const file = `${picture.id}.${extension}`;
        const bytes = await readFile(join(root.dir, file)).catch(() => undefined);
        if (!bytes) continue;
        const digest = createHash("sha256").update(bytes).digest("hex");
        if (digest !== picture.sha256)
          throw new Error("The retained image changed during preparation.");
        image = {
          id: picture.id,
          file,
          mediaType,
          sourceSha256: digest,
          uploadSha256: digest,
          bytes: bytes.length,
          width: picture.width,
          height: picture.height,
        };
        break;
      }
      if (!image) throw new Error("The retained image is unavailable.");
      add(image);
      if (picture.demo) {
        const demo = picture.demo;
        if (demo.kind !== "mp4")
          throw new Error(
            "Saved stories need an inspected MP4 recording; a GIF or still is not substituted.",
          );
        if (demo.bytes >= 10_000_000)
          throw new Error(
            "Story recordings must be below 10 MB. Make and inspect a smaller copy before preparing again.",
          );
        add({
          id: demo.id,
          file: `${demo.id}.mp4`,
          mediaType: "video/mp4",
          sourceSha256: demo.sha256,
          uploadSha256: demo.sha256,
          width: demo.width,
          height: demo.height,
          bytes: demo.bytes,
          durationMs: demo.durationMs,
        });
      }
    };
    const media: RetainedPresentationMedia[] = [];
    for (const [index, picture] of verified.pictures.entries()) {
      const source = selected[index] as PresentationMedia;
      await retain(picture);
      media.push({
        asset: picture.demo?.id ?? picture.id,
        ...(picture.demo ? { poster: picture.id } : {}),
        alt: source.alt,
        captureHead: source.captureHead,
        ...(source.applicability ? { applicability: source.applicability } : {}),
      });
    }
    let cursor = 0;
    const views: StagedChangePresentation["views"] = [];
    for (const view of draft.views) {
      const before = media.slice(cursor, cursor + view.before.length);
      cursor += view.before.length;
      const after = media.slice(cursor, cursor + view.after.length);
      cursor += view.after.length;
      views.push({
        id: view.id,
        caption: view.caption,
        kind: view.kind,
        ...(view.layout ? { layout: view.layout } : {}),
        ...(view.map === undefined ? {} : { map: await packedMap(view.map, root) }),
        before,
        after,
      });
    }
    // The free-form part's pictures are checked and kept as a card body's
    // are, and named in its HTML by the story's own copies.
    let part: { body: string; pictures: CardPicture[] } | undefined;
    const sectionPictures: CardPicture[] = [];
    if (draft.whatChangedPart !== undefined) {
      const verifiedPart = await verifyCardImages(
        await readPart(draft.whatChangedPart, root, cardBodiesDir),
        root,
        (file) => copies.add(file),
      );
      if (verifiedPart.body.includes(`${APP_FRAME_SCHEME}://${CARD_TYPEFACE_HOST}/`))
        throw new Error(
          `${PART_REFUSED}: the part draws in the card's own type and cannot load a font.`,
        );
      for (const picture of verifiedPart.pictures) await retain(picture);
      part = verifiedPart;
    }
    // A free section's body is read and its pictures kept as the free-form
    // part's are; a declared one travels as its data, which the home fills.
    const sections: StagedCardSection[] = [];
    for (const section of draft.sections ?? []) {
      if ("id" in section) {
        sections.push(section);
        continue;
      }
      const verifiedSection = await verifyCardImages(
        await readPart(section.body, root, cardBodiesDir, section.title),
        root,
        (file) => copies.add(file),
      );
      if (verifiedSection.body.includes(`${APP_FRAME_SCHEME}://${CARD_TYPEFACE_HOST}/`))
        throw new Error(
          `${PART_REFUSED}: the ${section.title} section draws in the card's own type and cannot load a font.`,
        );
      for (const picture of verifiedSection.pictures) await retain(picture);
      sectionPictures.push(...verifiedSection.pictures);
      const { body: _body, ...rest } = section;
      sections.push({ ...rest, card: verifiedSection.body });
    }
    // Last, so a refused picture or part keeps no file: a kept file is
    // content-addressed and reused by the next preparation.
    const files = await keepStoryFiles(draft.files ?? [], draft, fileRoot);
    const {
      publishable: _publishable,
      views: _sourceViews,
      whatChangedPart: _part,
      files: _files,
      sections: _sections,
      ...story
    } = draft;
    return {
      version: 2,
      ...story,
      ...(part ? { whatChangedPart: part.body } : {}),
      ...(files.length ? { files } : {}),
      ...(sections.length ? { sections } : {}),
      squash: story.squash ?? { subject: story.title, body: story.whatChanged.join("\n\n") },
      projectText: story.projectText ?? "",
      views,
      assets,
      pictures: [...verified.pictures, ...(part?.pictures ?? []), ...sectionPictures],
    };
  } catch (caught) {
    await Promise.all(
      [...copies].map(async (file) => {
        await rm(file, { force: true }).catch((error: unknown) => {
          console.warn("Could not remove refused story staging copy", error);
        });
      }),
    );
    throw caught;
  }
}
