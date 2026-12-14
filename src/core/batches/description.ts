import { BATCH_STORIES_MARKER, presentationMarkdownText } from "../forge";

/**
 * The most characters a host keeps in a pull request's description and in
 * one comment on it (`presentationBodyLimit`, `presentationCommentLimit`).
 * A comment limit of 0 is a host the app writes no comments on.
 */
export type BatchLimits = { description: number; comment: number };

/** A change of the batch, in its order, with its story when it could be written. */
export type BatchEntry = { title: string; region?: string };

export type BatchDescription = {
  body: string;
  /** The app's own comments that carry the stories the description cannot hold, in order. */
  comments: string[];
  /** The changes, by their place in the batch, whose story neither the description nor a comment can hold. */
  unplaced: number[];
};

/** The words a batch of several writes around its stories where the project lives, from one owner. */
export const BATCH_DESCRIPTION_WORDS = {
  opening: (changes: number) =>
    `This pull request carries ${changes} approved changes as one batch. Each merges as its own commit, in this order:`,
  continued: (stories: number) =>
    stories === 1
      ? "The story of one of these changes did not fit in this description, so it follows in a comment below."
      : `The stories of ${stories} of these changes did not fit in this description, so they follow in order in comments below.`,
  // i18n-exempt: written where the project lives, in the project's own language like the stories beside it
  trial: (title: string) =>
    `The last of them, "${title}", is a fix for checks that failed on the others, and it is not approved yet: these checks run with it first. Approved at this version once they pass, the batch merges as it is.`,
  // i18n-exempt: written where the project lives, in the project's own language like the stories beside it
  outside: (changes: readonly string[]) =>
    `${changes.length === 1 ? `${changes[0]} comes` : `${changes.join(", ")} come`} from outside this project and ${changes.length === 1 ? "goes" : "go"} in with ${changes.length === 1 ? "its author's" : "their authors'"} own commits unchanged, under a merge commit, so ${changes.length === 1 ? "it reads" : "they read"} merged once this pull request merges.`,
  // i18n-exempt: written where the project lives, in the project's own language like the stories beside it
  generatedKept: (changes: readonly { title: string; files: readonly string[] }[]) =>
    `${changes
      .map(
        (change) => `"${change.title}" (${change.files.map((file) => `\`${file}\``).join(", ")})`,
      )
      .join(
        ", ",
      )} clashed with the batch only in files this project marks generated, so ${changes.length === 1 ? "its files keep" : "their files keep"} the batch's copy here and the project's generated commit writes them again.`,
  part: (part: number, parts: number) =>
    parts === 1
      ? "Stories of this batch's changes that did not fit in its description."
      : `Stories of this batch's changes that did not fit in its description, part ${part} of ${parts}.`,
} as const;

/** A batch's changes as a list, in order: in its description and in its squash commit's message. */
export const batchList = (entries: readonly Pick<BatchEntry, "title">[]) =>
  entries.map((entry) => `- ${entry.title}`).join("\n");

/** Characters as the hosts count them: by code point. */
const length = (text: string) => Array.from(text).length;
const SEPARATOR = "\n\n";

/**
 * A batch of several's description as the host can hold it (docs/forge.md,
 * "Batches of your own"): the changes listed in order, then each one's story
 * under its title. When the stories pass the host's description limit, the
 * description keeps the list and the stories that fit, in order, and says
 * how many follow; the rest follow in order in comments, each within the
 * host's comment limit. A story too long for a comment of its own is
 * unplaced, never cut.
 */
export function batchDescription(
  entries: readonly BatchEntry[],
  limits: BatchLimits,
  /** The title of a held batch's fix its early run carries last, not approved yet (`repairSet.fixes[].trial`). */
  fix?: string,
  /**
   * The sentences after the list: the outside pull requests the batch carries
   * (`BATCH_DESCRIPTION_WORDS.outside`) and the generated files it kept (`generatedKept`).
   */
  notes: readonly string[] = [],
): BatchDescription {
  const head = [
    BATCH_DESCRIPTION_WORDS.opening(entries.length),
    batchList(entries),
    ...notes,
    ...(fix === undefined ? [] : [BATCH_DESCRIPTION_WORDS.trial(fix)]),
  ];
  const stories = entries.flatMap((entry, index) =>
    entry.region === undefined
      ? []
      : [{ index, text: `# ${presentationMarkdownText(entry.title)}${SEPARATOR}${entry.region}` }],
  );
  const whole = [...head, ...stories.map((story) => story.text)].join(SEPARATOR);
  if (length(whole) <= limits.description) return { body: whole, comments: [], unplaced: [] };

  // The description keeps the stories that fit in order, at least one story fewer than all,
  // with room for the sentence saying how many follow, sized as if every remaining one does.
  const before = length(head.join(SEPARATOR)) + length(SEPARATOR);
  let shown = 0;
  let kept = 0;
  while (shown < stories.length - 1) {
    const adding = length(SEPARATOR) + length((stories[shown] as (typeof stories)[number]).text);
    const following = BATCH_DESCRIPTION_WORDS.continued(stories.length - shown - 1);
    if (before + length(following) + kept + adding > limits.description) break;
    kept += adding;
    shown += 1;
  }
  const rest = stories.slice(shown);

  // Each comment opens with the marker and the part it is; sized at the most parts there can be.
  const opening = length(
    [BATCH_STORIES_MARKER, BATCH_DESCRIPTION_WORDS.part(rest.length, rest.length)].join(SEPARATOR),
  );
  const parts: { texts: string[]; size: number }[] = [];
  const unplaced: number[] = [];
  for (const story of rest) {
    const own = length(SEPARATOR) + length(story.text);
    if (opening + own > limits.comment) {
      unplaced.push(story.index);
      continue;
    }
    const last = parts.at(-1);
    if (last && last.size + own <= limits.comment) {
      last.texts.push(story.text);
      last.size += own;
    } else parts.push({ texts: [story.text], size: opening + own });
  }
  const following = rest.length - unplaced.length;
  return {
    body: [
      ...head,
      ...(following ? [BATCH_DESCRIPTION_WORDS.continued(following)] : []),
      ...stories.slice(0, shown).map((story) => story.text),
    ].join(SEPARATOR),
    comments: parts.map((part, index) =>
      [
        BATCH_STORIES_MARKER,
        BATCH_DESCRIPTION_WORDS.part(index + 1, parts.length),
        ...part.texts,
      ].join(SEPARATOR),
    ),
    unplaced,
  };
}
