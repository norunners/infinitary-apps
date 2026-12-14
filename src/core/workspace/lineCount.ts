import { generatedPaths, git } from "./git";

/** Text lines a diff adds and deletes. */
export type LineTotals = { added: number; deleted: number };

/**
 * The text lines between two commits, the files the project marks generated
 * counted apart (`generated`, absent when they changed no line), so a
 * regenerated table never reads as written work and is still named.
 */
export async function countChangeLines(
  repoDir: string,
  base: string,
  head: string,
): Promise<LineTotals & { generated?: LineTotals }> {
  const out = await git(
    repoDir,
    [
      "diff",
      "--numstat",
      "-z",
      // Histogram keeps repetitive regenerated text aligned.
      "--diff-algorithm=histogram",
      "-M",
      "--ignore-submodules=none",
      "--no-ext-diff",
      "--no-textconv",
      base,
      head,
    ],
    { trim: false },
  );
  // With -z a file is `plus\tminus\tpath\0`, and a rename is
  // `plus\tminus\t\0old\0new\0`, so every path reads literally.
  const files: { plus: string; minus: string; path: string }[] = [];
  const parts = out.split("\0");
  for (let place = 0; place < parts.length; place += 1) {
    const [plus, minus, path] = (parts[place] as string).split("\t");
    if (plus === undefined || minus === undefined || path === undefined) continue;
    if (path) files.push({ plus, minus, path });
    else {
      files.push({ plus, minus, path: parts[place + 2] ?? "" });
      place += 2;
    }
  }
  // The offered version's own attributes, so a change that marks a file it
  // adds as generated counts it as generated.
  const generated = await generatedPaths(
    repoDir,
    head,
    files.map((file) => file.path).filter(Boolean),
  );
  const written: LineTotals = { added: 0, deleted: 0 };
  const made: LineTotals = { added: 0, deleted: 0 };
  for (const file of files) {
    const into = generated.has(file.path) ? made : written;
    // `-` in both columns is a binary file: no text lines.
    if (/^\d+$/.test(file.plus)) into.added += Number(file.plus);
    if (/^\d+$/.test(file.minus)) into.deleted += Number(file.minus);
  }
  return made.added || made.deleted ? { ...written, generated: made } : written;
}
