/** One stretch of a line: its text, and whether this side changed it. */
export type Run = { text: string; changed: boolean };
/** One reworded passage: a hunk of git's word diff, each side a list of lines. */
export type Passage = { path: string; oldStart: number; newStart: number; before: Run[][]; after: Run[][] };
export const TITLE: string;
/** The story's own bound on a section's pull request lines. */
export const TEXT_LINES_MAX: number;
/** The reworded passages in `git diff --word-diff=porcelain` output. */
export function parsePorcelain(diff: string): Passage[];
/** The passages between two versions of the named paths; with no base, HEAD against the working copy. */
export function wordingChange(options: { cwd: string; base?: string; head?: string; paths: readonly string[] }): Passage[];
/** The card's section body: Before and After columns, one row per passage. */
export function drawCard(passages: readonly Passage[]): string;
/** The pull request's lines: one diff block within TEXT_LINES_MAX. */
export function pullRequestLines(passages: readonly Passage[]): string[];
