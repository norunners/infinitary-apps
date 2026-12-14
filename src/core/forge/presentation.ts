import { createHash } from "node:crypto";
import type {
  ChangePresentation,
  RetainedPresentationMedia,
  StoryAround,
} from "@shared/changePresentation";
import { type ChangeRequestKind, changeRequestHost, changeRequestHostAt } from "@shared/forgeKinds";
import { hostedPresentation, presentationFormat } from "@shared/presentationDestination";
import { RISK_DIMENSIONS, RISK_WORDS } from "@shared/risk";
import type { AttachmentMediaType } from "./attachments";
import {
  presentationMarkdownText as markdown,
  presentationCommandMarkdown,
  presentationHtmlText,
  presentationRegionMarkers,
} from "./presentationText";
import { tieredPresentationCardBody, tieredPresentationMarkdown } from "./presentationTiers";
import { githubAttachmentUrl } from "./providers/github/attachments";
import { gitlabAttachmentName, gitlabAttachmentUrl } from "./providers/gitlab/attachments";
import type { RecordSectionLookup } from "./recordSections";
import { storyLineBounds } from "./storyLines";

export {
  BATCH_STORIES_MARKER,
  presentationHtmlText,
  presentationMarkdownText,
  presentationRegionMarkers,
} from "./presentationText";

const versionWords = (story: ChangePresentation) =>
  `Story ${story.revision} · demonstrated version ${story.head}`;

/**
 * Each host's own native forms (INF-132); a receipt never crosses hosts.
 * GitHub plays a bare attachment URL in its own player and signs private
 * media; GitLab plays an image link to an MP4 in its own player, and its
 * project-relative reference resolves inside the merge request's project.
 */
const NATIVE = {
  github: {
    url: githubAttachmentUrl,
    /** The bare URL carries no words, so its alt text follows as its own paragraph. */
    recording: (url: string) => url,
    altParagraph: true,
    /** GitHub's description limit, prose, links, project text and human words included. */
    bodyLimit: 65_536,
    /** GitHub's limit on one comment on a pull request, the same as a description's. */
    commentLimit: 65_536,
    // Only for sizing: every accepted receipt has this fixed-length UUID shape.
    sizingUrl: (_mediaType: AttachmentMediaType) =>
      "https://github.com/user-attachments/assets/00000000-0000-0000-0000-000000000000",
  },
  gitlab: {
    url: gitlabAttachmentUrl,
    recording: (url: string, alt: string) => `![${markdown(alt)}](${url})`,
    altParagraph: false,
    /** GitLab's merge request description limit. */
    bodyLimit: 1_048_576,
    /** GitLab's limit on one comment (a note) on a merge request. */
    commentLimit: 1_000_000,
    sizingUrl: (mediaType: AttachmentMediaType) =>
      `/uploads/${"0".repeat(32)}/${gitlabAttachmentName(mediaType)}`,
  },
  /**
   * Bitbucket Cloud takes no pictures in a description: its stories keep
   * their media on the card, so it has no attachment address of its own.
   */
  bitbucket: {
    url: (_value: unknown): string | undefined => undefined,
    recording: (url: string, alt: string) => `![${markdown(alt)}](${url})`,
    altParagraph: false,
    /**
     * Atlassian publishes no description limit for Bitbucket Cloud; the app
     * keeps a story's text within half of GitHub's.
     */
    bodyLimit: 32_768,
    /** The same bound for one comment on a pull request. */
    commentLimit: 32_768,
    sizingUrl: (_mediaType: AttachmentMediaType): string => {
      throw new Error("Bitbucket keeps no pictures in a description.");
    },
  },
} as const satisfies Record<ChangeRequestKind, object>;

function nativeOf(hostOrKind: string) {
  return NATIVE[
    (changeRequestHost(hostOrKind) ?? changeRequestHostAt(hostOrKind))?.kind ?? "github"
  ];
}

/** The most characters the host keeps in a whole description. */
export function presentationBodyLimit(host: string): number {
  return nativeOf(host).bodyLimit;
}

/** The most characters the host keeps in one comment on a pull request. */
export function presentationCommentLimit(host: string): number {
  return nativeOf(host).commentLimit;
}

/** An address of a real receipt's length, for sizing a description before any upload. */
export function presentationSizingUrl(host: string, mediaType: AttachmentMediaType): string {
  const facts = changeRequestHostAt(host);
  if (!facts) throw new Error("This destination has no native attachment route.");
  return NATIVE[facts.kind].sizingUrl(mediaType);
}

/** Native players ignore requested widths; only picture-only pairs can safely sit side by side. */
function adjacentPictures(
  story: ChangePresentation,
  view: ChangePresentation["views"][number],
  role: "before" | "after",
): boolean {
  return (
    view.layout === "adjacent" &&
    view[role].every((entry) =>
      story.assets.find((asset) => asset.id === entry.asset)?.mediaType.startsWith("image/"),
    )
  );
}

function legacyPresentationMarkdown(
  story: ChangePresentation,
  urls: ReadonlyMap<string, string>,
  checks: "pending" | "passed",
): string {
  if (!hostedPresentation(story.destination))
    throw new Error("This story has no remote description.");
  const native = NATIVE[presentationFormat(story.destination)];
  const media = (
    entry: RetainedPresentationMedia,
    caption: string,
    isNew: boolean,
    adjacent = false,
  ) => {
    const asset = story.assets.find((candidate) => candidate.id === entry.asset);
    const url = native.url(urls.get(entry.asset));
    if (!asset || !url) throw new Error("The story has an unconfirmed attachment.");
    const shown =
      asset.mediaType === "video/mp4"
        ? native.recording(url, entry.alt)
        : adjacent
          ? `<a href="${url}"><img src="${url}" alt="${presentationHtmlText(entry.alt)}" width="320"></a>`
          : `![${markdown(entry.alt)}](${url})`;
    return [
      isNew ? "**New**" : "",
      shown,
      markdown(caption),
      asset.mediaType === "video/mp4" && native.altParagraph ? markdown(entry.alt) : "",
      entry.applicability ? `Evidence applicability: ${markdown(entry.applicability)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  };
  const paragraphs = (lines: string[]) => lines.map(markdown).join("\n\n");
  const views = (role: "before" | "after") =>
    story.views
      .map((view) => {
        if (!view[role].length) return "";
        const adjacent = adjacentPictures(story, view, role);
        const cells = view[role].map((entry) =>
          media(entry, view.caption, view.kind === "new", adjacent),
        );
        return adjacent
          ? `<table><tr>\n${cells.map((cell) => `<td width="50%">\n\n${cell}\n\n</td>`).join("\n")}\n</tr></table>`
          : cells.join("\n\n");
      })
      .join("\n\n");
  const actions = story.requiredActions
    .map((action) =>
      [
        `### ${markdown(action.title)}`,
        `For: ${markdown(action.target)}`,
        markdown(action.consequence),
        action.instructions.map((line, index) => `${index + 1}. ${markdown(line)}`).join("\n"),
        `Complete when: ${markdown(action.criterion)}`,
        action.prerequisites.length
          ? `Prerequisites: ${action.prerequisites.map(markdown).join(", ")}`
          : "",
        // i18n-exempt: a story line, published where the project lives as its other lines are
        action.terminal ? `Command: ${presentationCommandMarkdown(action.terminal.command)}` : "",
        action.completion.kind === "manual"
          ? `Confirmation: ${markdown(action.completion.label)}`
          : action.completion.kind === "terminal"
            ? // i18n-exempt: a story line, published where the project lives as its other lines are
              "Completes when its command exits with status 0"
            : `Required device version: ${markdown(action.completion.deviceId)} ${markdown(action.completion.minVersion)}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    )
    .join("\n\n");
  return [
    "## Why",
    paragraphs(story.why),
    "## What changed",
    paragraphs(story.whatChanged),
    "## Before",
    paragraphs(story.before),
    views("before"),
    "## After",
    paragraphs(story.after),
    views("after"),
    story.noPicture ? `No pictures: ${markdown(story.noPicture)}` : "",
    "### Verified",
    paragraphs(story.verification),
    checks === "pending"
      ? "Checks are pending at this publication."
      : "The checks passed for this version at publication.",
    versionWords(story),
    "### Risk",
    [
      "| Dimension | Level | Why |",
      "| --- | --- | --- |",
      ...RISK_DIMENSIONS.map(
        (dimension) =>
          `| ${RISK_WORDS[dimension].label} | ${story.risk[dimension].level} | ${markdown(story.risk[dimension].why)} |`,
      ),
    ].join("\n"),
    "### Required actions",
    actions || "None.",
    "### Not done",
    story.unfinished.length ? paragraphs(story.unfinished) : "Nothing remains.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Saved version-one stories keep their drawing; new stories share the
 * two-tier reading. `records` names a runbook's replacement for a section
 * the host draws from its records (`RecordSectionLookup`).
 */
export function presentationMarkdown(
  story: ChangePresentation,
  urls: ReadonlyMap<string, string>,
  checks: "pending" | "passed",
  records?: RecordSectionLookup,
): string {
  return story.version === 1
    ? legacyPresentationMarkdown(story, urls, checks)
    : tieredPresentationMarkdown(story, urls, records);
}
/** `mapPart` is the map part a story's map view draws in (`tieredPresentationCardBody`). */
export function presentationCardBody(
  story: ChangePresentation,
  mapPart?: string,
  records?: RecordSectionLookup,
): string {
  return story.version === 1
    ? legacyPresentationCardBody(story)
    : tieredPresentationCardBody(story, mapPart, records);
}

/** The author supplies any project-specific squash text; the displayed story never becomes a commit body. */
export function presentationCommitMessage(
  story: Pick<ChangePresentation, "whatChanged" | "squash">,
): string {
  return story.squash?.body ?? story.whatChanged.join("\n\n");
}

/** The exact same story; CardService keeps the risk chart, requirements and merge controls. */
function legacyPresentationCardBody(story: ChangePresentation): string {
  const text = presentationHtmlText;
  const paragraphs = (lines: string[]) => lines.map((line) => `<p>${text(line)}</p>`).join("\n");
  const assetUrl = (id: string) => {
    const asset = story.assets.find((candidate) => candidate.id === id);
    if (!asset) throw new Error("The story has missing retained media.");
    return `app-frame://${asset.mediaType === "video/mp4" ? "media" : "images"}/${asset.file}`;
  };
  const views = (role: "before" | "after") =>
    story.views
      .map((view) => {
        const figures = view[role]
          .map((entry) => {
            const asset = story.assets.find((candidate) => candidate.id === entry.asset);
            const poster = story.assets.find(
              (candidate) => candidate.id === (entry.poster ?? entry.asset),
            );
            if (!asset || !poster) throw new Error("The story has missing retained media.");
            if (entry.poster && !asset.durationMs)
              throw new Error("The recording's measured duration is missing.");
            const demo = entry.poster
              ? ` data-inf-demo="${assetUrl(entry.asset)}" data-inf-demo-duration="${asset.durationMs}"`
              : "";
            return `<figure${view.kind === "new" ? " data-inf-new" : ""}${demo}><img src="${assetUrl(entry.poster ?? entry.asset)}" alt="${text(entry.alt)}" width="${poster.width}" height="${poster.height}"><figcaption>${text(view.caption)}</figcaption></figure>${entry.applicability ? `<p>Evidence applicability: ${text(entry.applicability)}</p>` : ""}`;
          })
          .join("\n");
        return figures && adjacentPictures(story, view, role)
          ? `<div class="inf-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">${figures}</div>`
          : figures;
      })
      .join("\n");
  return [
    "<h3>Why</h3>",
    paragraphs(story.why),
    "<h3>What changed</h3>",
    paragraphs(story.whatChanged),
    "<h3>Before</h3>",
    paragraphs(story.before),
    views("before"),
    "<h3>After</h3>",
    paragraphs(story.after),
    views("after"),
    story.noPicture ? `<p data-inf-no-picture>${text(story.noPicture)}</p>` : "",
    "<h4>Verified</h4>",
    paragraphs(story.verification),
    `<p class="inf-mono">${text(versionWords(story))}</p>`,
    story.unfinished.length ? `<h4>Not done</h4>${paragraphs(story.unfinished)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** A host's web editor changes line endings, not the person's words. */
export const presentationLines = (text: string): string => text.replaceAll("\r\n", "\n");

/**
 * The texts the app itself wrote as a change's story, from its saved
 * publications (`PresentationPublication.region`): how the app finds its
 * story among a person's words with no lines of its own in the description.
 */
export type WrittenStories = readonly (string | undefined)[];

/**
 * Where the app's story sits in a description: the exact text it wrote,
 * found once, then that text's lines found in order (`storyLineBounds`), or
 * else, for a description published while stories carried hidden lines,
 * between this task's two lines. A story none of them finds, such as one
 * that appears twice, makes the whole body the text a person must review.
 */
function presentationBounds(
  body: string,
  taskId: string,
  written: WrittenStories,
): { first: number; end: number } | undefined {
  const once = (text: string, from = 0) => {
    const at = body.indexOf(text, from);
    return at >= 0 && body.indexOf(text, at + 1) < 0 ? at : -1;
  };
  const regions = written.flatMap((text) => (text ? [presentationLines(text)] : []));
  for (const region of regions) {
    const first = once(region);
    if (first >= 0) return { first, end: first + region.length };
  }
  // A person's edit anywhere inside the story leaves most of its lines in
  // order, so the refusal quotes the story alone and a deliberate republish
  // replaces it in place.
  for (const region of regions) {
    const found = storyLineBounds(body, region);
    if (found) return found;
  }
  const { start, end } = presentationRegionMarkers(taskId);
  const first = body.indexOf(start);
  const last = body.indexOf(end);
  if (
    first < 0 ||
    last < first ||
    body.indexOf(start, first + start.length) >= 0 ||
    body.indexOf(end, last + end.length) >= 0
  )
    return undefined;
  return { first, end: last + end.length };
}

/** Read the exact review text, including the whole body when the story cannot be found. */
export function readPresentationRegion(
  body: string,
  taskId: string,
  written: WrittenStories,
): string {
  body = presentationLines(body);
  const bounds = presentationBounds(body, taskId, written);
  return bounds ? body.slice(bounds.first, bounds.end) : body;
}

/**
 * Preserve surrounding words and normalize web-editor line endings.
 * `written` finds the story: text the app wrote, or a story region the
 * captain reviewed after a person's edit, never a reviewed whole
 * description: with the story not found, `previous` is the whole
 * description, and every word of it is kept.
 */
export function replacePresentationRegion(
  body: string,
  previous: string,
  next: string,
  taskId: string,
  written: WrittenStories,
): string {
  body = presentationLines(body);
  previous = presentationLines(previous);
  next = presentationLines(next);
  const bounds = presentationBounds(body, taskId, written);
  const old = bounds ? body.slice(bounds.first, bounds.end) : body;
  if (old !== previous)
    throw new Error(`Someone edited the generated story. Show the captain the saved story and this current ${bounds ? "region" : "whole description"} on a card; only after a deliberate republish choice pass this exact text as recovery.replaceRegion.${bounds ? "" : " The story can no longer be told from the words around it: republishing keeps all existing text, removes only the hidden story lines an older story carried and appends the story again."}
${old}`);
  if (bounds) return body.slice(0, bounds.first) + next + body.slice(bounds.end);
  // With no story found, no prose is ours to delete: keep every word, even
  // the old story's, and append the story again.
  const { start, end } = presentationRegionMarkers(taskId);
  const preserved = body.replaceAll(start, "").replaceAll(end, "");
  return [preserved, next].filter(Boolean).join("\n\n");
}

/**
 * INF-497 and INF-717: a person's words beside the story - a passage around it, or the change's
 * title - were not changed or read back as sent; the words are the crewmate's whole answer.
 */
export class PresentationAroundError extends Error {}

/** The words a project template or a person keeps above and below the story; none when the story cannot be found. */
export function presentationAround(
  body: string,
  taskId: string,
  written: WrittenStories,
): { above: string; below: string } | undefined {
  body = presentationLines(body);
  const bounds = presentationBounds(body, taskId, written);
  return bounds && { above: body.slice(0, bounds.first), below: body.slice(bounds.end) };
}

/** Whether `text` is the story alone, found with nothing of a person's around it. */
export function storyAlone(text: string, taskId: string, written: WrittenStories): boolean {
  const around = presentationAround(text, taskId, written);
  return around !== undefined && !around.above.trim() && !around.below.trim();
}

/**
 * INF-1365: the squash summary when the captain's words pass the saved story - the description's
 * own words around this task's story, never the story itself, whose evidence may be older than
 * the version merging. A description whose story cannot be found is kept as it is.
 */
export function messageWithoutPresentation(
  body: string,
  taskId: string,
  written: WrittenStories,
): string {
  const around = presentationAround(body, taskId, written);
  if (!around) return presentationLines(body).trim();
  return [around.above.trim(), around.below.trim()].filter(Boolean).join("\n\n");
}

/** Whether a description read back keeps the words around the story it was sent with. */
export function sameAroundPresentation(
  read: string,
  sent: string,
  taskId: string,
  written: WrittenStories,
): boolean {
  const held = presentationAround(read, taskId, written);
  const wanted = presentationAround(sent, taskId, written);
  return (
    held !== undefined &&
    wanted !== undefined &&
    held.above.trim() === wanted.above.trim() &&
    held.below.trim() === wanted.below.trim()
  );
}

const aroundWords = ({ above, below }: { above: string; below: string }) =>
  `Above the story:\n${above.trim() || "(nothing)"}\nBelow the story:\n${below.trim() || "(nothing)"}`;

/**
 * INF-497: change one exact passage of the words around the story, in place.
 * The story's own region never moves or changes. A passage someone changed
 * since the crewmate read it is no longer there, so nothing is sent and the
 * answer quotes the words as they are now. On GitLab no line of the new words
 * starts a quick action (`/merge`, `/close`): only the captain's click merges.
 */
export function replaceAroundPresentation(
  body: string,
  around: StoryAround,
  taskId: string,
  quickActions: boolean,
  written: WrittenStories,
): string {
  body = presentationLines(body);
  const bounds = presentationBounds(body, taskId, written);
  if (!bounds)
    throw new PresentationAroundError(
      "Nothing was sent: the story was edited or is missing, so the words around it cannot be told from the story. Republish the story first.",
    );
  const parts = { above: body.slice(0, bounds.first), below: body.slice(bounds.end) };
  const story = body.slice(bounds.first, bounds.end);
  const from = presentationLines(around.from);
  const to = quickActions
    ? presentationLines(around.to).replace(/^([ \t]*)\//gm, "$1\\/")
    : presentationLines(around.to);
  if (from === "") {
    if (`${parts.above}${parts.below}`.trim())
      throw new PresentationAroundError(
        `Nothing was sent: an empty around.from adds words only when nothing surrounds the story. Name the passage you change; the words around the story read now:\n${aroundWords(parts)}`,
      );
    return [to, story].filter(Boolean).join("\n\n");
  }
  const count = (text: string) => text.split(from).length - 1;
  const found = count(parts.above) + count(parts.below);
  if (found === 0)
    throw new PresentationAroundError(
      `Nothing was sent: the words around the story no longer hold around.from exactly; someone may have changed them since you read them. They read now:\n${aroundWords(parts)}`,
    );
  if (found > 1)
    throw new PresentationAroundError(
      `Nothing was sent: around.from appears ${found} times around the story. Quote more of it so it names one place.`,
    );
  // A replacer function: the new words are text, never `$&` patterns.
  return count(parts.above) > 0
    ? `${parts.above.replace(from, () => to)}${story}${parts.below}`
    : `${parts.above}${story}${parts.below.replace(from, () => to)}`;
}

/** Bind a kept approval to its content, independently of the demonstrated version. */
export function presentationContentHash(story: ChangePresentation): string {
  const { head: _head, revision: _revision, ...content } = story;
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
