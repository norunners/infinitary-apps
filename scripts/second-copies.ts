/**
 * The second-copies ledger (INF-8661's plan, part 1; docs/helper.md, "A new
 * feature"). A rule about what every computer keeps is written once, for every
 * computer (docs/principles.md), so this check holds what the code still has
 * twice and lets it only shrink:
 *
 *   branches  per file outside the adapter folders, the lines that branch on
 *             where a task or account lives, split into slices: a slice a plan
 *             part merges never grows against the branch's base, and every
 *             new branch needs a slice that stands with a listed reason;
 *   pairs     the second copies the plan's survey named, each merged by its
 *             part or standing with a reason; an entry leaves only once a
 *             side's file or declaration is gone;
 *   nameOnly  exported names that look like a place-named copy of another
 *             export and are not one;
 *   flags     per file, the later uses of a flag derived from a place branch
 *             (`const placed = machine !== LOCAL_MACHINE_ID;`, then every line
 *             that reads `placed`);
 *   names     per file, the other lines that name a place: `placed`,
 *             `elsewhere` and `computerId` compared with null;
 *   twins     per file, the Here and There exports of one stem that are not
 *             a place-named copy of an export (`noModelHere`, `noModelThere`).
 *             The last three hold today's counts as a baseline and refuse only
 *             a rise, so a change that removes one still passes.
 *   shapes    per area that has one shape every computer reports (accounts, a
 *             task's working copy, the administrator's policy), the lines
 *             outside the adapter folders that read one of its stores directly
 *             instead of its shape through the computer port. The ledger names
 *             each area's stores and holds each read that stands for a listed
 *             reason; a read it does not hold fails, and a count only falls.
 *
 * The data is `scripts/second-copies-ledger.ts`; this file only keeps it and
 * the code in step. Whether a difference rests on a listed reason is a
 * judgment its author and reviewer make. Plain Node type stripping, no
 * install; `pnpm check` runs it.
 *
 *   node scripts/second-copies.ts                  exits 1 naming each problem
 *   node scripts/second-copies.ts --base <commit>  compares with that commit's ledger
 *   node scripts/second-copies.ts --list           every counted branch line
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseRef } from "./check-changed.ts";

/** The seven reasons a difference between the home and another computer may stand (docs/principles.md). */
export const REASONS = ["owns", "one record", "link", "older", "nobody there", "platform", "captain"] as const;
export type Reason = (typeof REASONS)[number];

/** The parts of INF-8661's plan that merge what is written twice, by the ids its card gave them. */
export const PARTS = [
  // INF-11366's plan, the parts that still remove what they name.
  "accounts-shape",
  "accounts-readers",
  "session-proxy",
  "policy-shape",
  "copy-shape",
  "older-waits",
  "secrets-there",
  "guard-shapes",
  // INF-8661's plan, the parts a pair still names.
  "computer-port",
  "account-choice",
  "account-cards",
  "sign-in-views",
  "sign-in-channels",
  "working-copies",
  "tool-table",
  "restart-rules",
  "shared-build",
  "start-and-update",
] as const;
export type Part = (typeof PARTS)[number];

export type Owner = { merges: Part } | { stands: Reason; why: string };
export type Slice = Owner & { count: number };
/** A side of a pair: a file, and the declaration there that carries the copy, or its exact text where none does. */
export type Side = { path: string; name: string };
export type Pair = Owner & { sides: Side[] };
export type Ledger = {
  branches: Record<string, Slice[]>;
  pairs: Record<string, Pair>;
  /** `<path> <name>` of an export that only shares a word with another, and why it is no copy. */
  nameOnly: Record<string, string>;
  /** Per file, the baseline of each reading that refuses only a rise. A file without an entry holds none. */
  flags?: Record<string, Slice[]>;
  names?: Record<string, Slice[]>;
  twins?: Record<string, Slice[]>;
  /** `<path>`: a file whose `placed` or `elsewhere` is an ordinary word (a placed picture, code in another project), and what it means there. */
  wordsOnly?: Record<string, string>;
  /** Per area that has one shape every computer reports, its stores and the direct reads of them that stand. */
  shapes?: Record<string, AreaShape>;
};

/** An area's one shape (docs/helper.md, "A new feature") and the stores a rule outside the adapters must not read. */
export type AreaShape = {
  /** Where the shape is read: the port side and its builder, for the message that refuses a read. */
  shape: string;
  /** Per store, its name and the regular expression (source text) a line of code reads it by. */
  stores: Record<string, string>;
  /** Per file, the reads of the area's stores that stand or are merged by a part; a count only falls. */
  reads: Record<string, Slice[]>;
};

/** The three readings that hold a baseline and refuse only a rise. */
export const BASELINES = ["flags", "names", "twins"] as const;
export type Baseline = (typeof BASELINES)[number];

/** Where a place is an adapter's own business: a branch here is how a side is told apart. */
export const ADAPTER_FOLDERS = ["src/core/placed/", "src/core/helper/", "src/core/devices/", "src/core/computers/"];

const POINTER = '(docs/helper.md, "A new feature")';

/** Non-test TypeScript under src, the code the ledger reads. */
export function readsFile(path: string): boolean {
  return /^src\/.*\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path) && !/\.d\.ts$/.test(path);
}

export function outsideAdapters(path: string): boolean {
  return !ADAPTER_FOLDERS.some((folder) => path.startsWith(folder));
}

/** Comments become spaces so a line keeps its number; a `//` inside a string such as a URL stays. */
function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

const PLACE = "deviceId|machineId|outOfReach|machine";
const CHAIN = String.raw`(?:[\w$]+(?:\?\.|!?\.))*`;
const NOTHING = String.raw`(?:LOCAL_MACHINE_ID|null|undefined)`;
const EQ = "(?:===|!==|==|!=)";
// A place compared with the home or with nothing, either way round.
const COMPARED = new RegExp(
  String.raw`(?<![\w$.])${CHAIN}\b(${PLACE})\s*${EQ}\s*${NOTHING}\b|\b${NOTHING}\s*${EQ}\s*${CHAIN}\b(${PLACE})\b(?![\w$])`,
  "g",
);
// A place tested for being set: after `!`, `&&`, `||` or `if (`, or before `&&`, `||` or a ternary's `?`.
// A comparison with another id is a lookup, not a place: neither what follows nor what comes before may compare it.
const TESTED = new RegExp(
  String.raw`(?:!|&&|\|\||\bif\s*\()\s*${CHAIN}\b(${PLACE})\b(?![\w$])(?!\s*(?:${EQ}|\?\?|\?\.|[.:(\[]|=(?!=)))|(?<![\w$.])(?<!${EQ}\s*)${CHAIN}\b(${PLACE})\s*(?:&&|\|\||\?(?![.?:]))`,
  "g",
);

// Any comparison with the home's id, whatever it compares: `machineOf(task.id) === LOCAL_MACHINE_ID`.
const HOME = new RegExp(String.raw`${EQ}\s*(?:LOCAL_MACHINE_ID|RUNS_ON_THIS_MAC)\b|\b(?:LOCAL_MACHINE_ID|RUNS_ON_THIS_MAC)\s*${EQ}`);
// A place made a boolean, or a list kept or searched by whether its place is set.
const KEPT = new RegExp(
  String.raw`\bBoolean\(\s*${CHAIN}\b(${PLACE})\s*\)|\.(?:filter|some|every|find|findIndex|findLast)\(\s*(?:\(\s*[\w$]+\s*\)|[\w$]+)\s*=>\s*!?\s*${CHAIN}\b(${PLACE})\s*\)`,
  "g",
);

/**
 * The lines of a file that branch on where a task or account lives, 1-based.
 * `machine` is a common word (a state machine), so it counts only in a file
 * that names `LOCAL_MACHINE_ID`, where it is a computer's id.
 */
export function placeBranchesIn(text: string): number[] {
  const machines = text.includes("LOCAL_MACHINE_ID");
  const counts = (match: RegExpMatchArray): boolean => {
    const name = match[1] ?? match[2];
    return name !== "machine" || machines;
  };
  const lines: number[] = [];
  withoutComments(text)
    .split("\n")
    .forEach((line, index) => {
      if (HOME.test(line) || [...line.matchAll(COMPARED), ...line.matchAll(TESTED), ...line.matchAll(KEPT)].some(counts))
        lines.push(index + 1);
    });
  return lines;
}

/** The part of a line that is code: string contents become spaces, so a word in a sentence counts for nothing. */
function withoutStrings(line: string): string {
  return line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (quoted) => `"${" ".repeat(quoted.length - 2)}"`);
}

const DECLARED_FLAG = /^\s*(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/;

/**
 * The later lines of a file that read a flag derived from a place branch:
 * `const placed = machine !== LOCAL_MACHINE_ID;` makes `placed` one, and every
 * line after it that names `placed` is a use, 1-based. The declaring line is
 * already a branch, and a property or a key of the same name is another thing.
 */
export function derivedFlagUsesIn(text: string): number[] {
  const branches = new Set(placeBranchesIn(text));
  const lines = withoutComments(text).split("\n").map(withoutStrings);
  const uses = new Set<number>();
  lines.forEach((line, index) => {
    const name = DECLARED_FLAG.exec(line)?.[1];
    if (!name || !branches.has(index + 1)) return;
    const use = new RegExp(String.raw`(?<![\w$.])${name.replace(/\$/g, "\\$")}(?![\w$])(?!\s*:(?!:))`);
    for (let at = index + 1; at < lines.length; at++) if (use.test(lines[at] as string)) uses.add(at + 1);
  });
  return [...uses].sort((a, b) => a - b);
}

// `placed` and `elsewhere` are ordinary words, so they name a place only in a file that handles a computer's id.
const SPEAKS_OF_PLACES = /\b(?:deviceId|machineId|computerId|LOCAL_MACHINE_ID|RUNS_ON_THIS_MAC|outOfReach)\b/;
const PLACE_WORD = /(?<![\w$.])(?:placed|elsewhere)(?![\w$])(?!\s*:(?!:))/;
// A computer's id compared with nothing.
const NOTHING_COMPARED = /\bcomputerId\s*(?:===|!==|==|!=)\s*(?:null|undefined)\b|\b(?:null|undefined)\s*(?:===|!==|==|!=)\s*(?:[\w$]+\??\.)*computerId\b/;

/**
 * The lines that name a place and are no place branch or derived-flag use
 * already, 1-based: `placed` and `elsewhere` in a file that handles a
 * computer's id, and `computerId === null` anywhere.
 */
export function placeNamesIn(text: string): number[] {
  const counted = new Set([...placeBranchesIn(text), ...derivedFlagUsesIn(text)]);
  const code = withoutComments(text);
  const speaks = SPEAKS_OF_PLACES.test(code);
  const lines: number[] = [];
  code.split("\n").forEach((line, index) => {
    const bare = withoutStrings(line);
    if (!counted.has(index + 1) && ((speaks && PLACE_WORD.test(bare)) || NOTHING_COMPARED.test(bare))) lines.push(index + 1);
  });
  return lines;
}

/** The stems that are exported both as `<stem>Here` and as `<stem>There`, with the file of the There side. */
export function twinsOf(exported: Record<string, string[]>): { stem: string; path: string }[] {
  const twins: { stem: string; path: string }[] = [];
  for (const [name, paths] of Object.entries(exported)) {
    if (!name.endsWith("There") || name.length === "There".length) continue;
    const stem = name.slice(0, -"There".length);
    if (!exported[`${stem}Here`]) continue;
    for (const path of paths) if (outsideAdapters(path)) twins.push({ stem, path });
  }
  return twins;
}

/** The names a file exports at the start of a line. */
export function exportsIn(text: string): string[] {
  return [
    ...text.matchAll(
      /^export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:const|let|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm,
    ),
  ].map((match) => match[1] as string);
}

const PREFIXES = ["device", "placed", "remote"];
const SUFFIXES = ["There", "Here", "Elsewhere", "Anywhere", "Remote"];

/** The names `name` would copy for another place: `deviceForgeRowView` copies `forgeRowView`, `ClaudeAccountCardsThere` copies `ClaudeAccountCards`. */
export function placeBases(name: string): string[] {
  const bases: string[] = [];
  for (const prefix of PREFIXES)
    for (const spelled of [prefix, prefix[0]?.toUpperCase() + prefix.slice(1)]) {
      const rest = name.slice(spelled.length);
      if (!name.startsWith(spelled) || !/^[A-Z]/.test(rest)) continue;
      bases.push(spelled === prefix ? rest[0]?.toLowerCase() + rest.slice(1) : rest);
    }
  for (const suffix of SUFFIXES)
    if (name.endsWith(suffix) && name.length > suffix.length) bases.push(name.slice(0, -suffix.length));
  return bases;
}

export type Tree = {
  /** Per file outside the adapter folders, the lines that branch on a place. */
  branches: Record<string, number[]>;
  /** Per file outside the adapter folders, the later uses of a flag derived from a place branch. */
  flags: Record<string, number[]>;
  /** Per file outside the adapter folders, the other lines that name a place. */
  names: Record<string, number[]>;
  /** Per file, the stems it exports a Here and a There of. */
  twins: Record<string, string[]>;
  /** Per exported name, the files that export it. */
  exports: Record<string, string[]>;
  /** Every file the tree was made from, the ones the code reads. */
  paths: string[];
  /** A file's text, or undefined when it is gone. */
  read(path: string): string | undefined;
};

/** The tree of these files, `read` giving each one's text, or undefined when it is gone. */
export function treeOf(paths: readonly string[], read: (path: string) => string | undefined): Tree {
  const branches: Record<string, number[]> = {};
  const flags: Record<string, number[]> = {};
  const names: Record<string, number[]> = {};
  const exports: Record<string, string[]> = {};
  for (const path of paths.filter(readsFile)) {
    const text = read(path);
    if (text === undefined) continue;
    if (outsideAdapters(path)) {
      const lines = placeBranchesIn(text);
      if (lines.length) branches[path] = lines;
      const uses = derivedFlagUsesIn(text);
      if (uses.length) flags[path] = uses;
      const named = placeNamesIn(text);
      if (named.length) names[path] = named;
    }
    for (const name of exportsIn(text)) (exports[name] ??= []).push(path);
  }
  const twins: Record<string, string[]> = {};
  for (const { stem, path } of twinsOf(exports)) (twins[path] ??= []).push(stem);
  return { branches, flags, names, twins, exports, paths: paths.filter(readsFile), read };
}

/** The tree at `root`, in its tracked files and in new ones git does not ignore. */
export function readTree(root: string): Tree {
  const paths = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "src"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).split("\0");
  return treeOf(paths, (path) => {
    try {
      return readFileSync(resolve(root, path), "utf8");
    } catch {
      // A tracked file deleted in the working copy.
      return undefined;
    }
  });
}

const ownerProblem = (where: string, owner: Owner): string | undefined => {
  if ("merges" in owner)
    return PARTS.includes(owner.merges) ? undefined : `${where} merges with "${owner.merges}", which is not a part: ${PARTS.join(", ")}`;
  if (!REASONS.includes(owner.stands)) return `${where} stands for "${owner.stands}", which is not a listed reason: ${REASONS.join(", ")}`;
  if (!owner.why?.trim()) return `${where} stands for ${owner.stands} without saying why`;
  return undefined;
};

/** What `part` merges across the whole ledger, so a split carrying a part's branches to a new file keeps its total. */
const merged = (ledger: Ledger, part: Part, shapes: boolean): number =>
  [
    ledger.branches,
    ...BASELINES.map((kind) => ledger[kind] ?? {}),
    ...(shapes ? Object.values(ledger.shapes ?? {}).map((area) => area.reads) : []),
  ]
    .flatMap((slices) => Object.values(slices))
    .flat()
    .reduce((sum, slice) => sum + ("merges" in slice && slice.merges === part ? slice.count : 0), 0);

/** Where the parenthesis opened just before `from` closes, one past it; undefined when it never does. */
function closingParen(code: string, from: number): number | undefined {
  let depth = 1;
  for (let at = from; at < code.length; at++) {
    if (code[at] === "(") depth++;
    else if (code[at] === ")" && --depth === 0) return at + 1;
  }
  return undefined;
}

/**
 * Whether `text` declares `name`: a function, class, variable, type or enum,
 * or a class or object member with a body, a value or a modifier. A side's
 * copy is its declaration, so the side is gone once the one shared version is
 * only imported or called there. Where no declaration of its own carries a
 * copy, such as a guard inside a larger function or a sentence thrown from
 * three places, the side names the exact text, which goes when the copy does.
 */
export function declares(text: string, name: string): boolean {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return text.includes(name);
  const id = name.replace(/\$/g, "\\$");
  const code = withoutComments(text);
  const MODIFIER = "(?:export|default|declare|public|private|protected|static|readonly|async|abstract|override|get|set)";
  // A method: what follows its closing parenthesis, on any line, is a return type or its body.
  // A call at a line's start, wrapped or not, is followed by `;`, `,`, `)` or more of an expression.
  const method = new RegExp(String.raw`^[ \t]*(?:${MODIFIER}\s+)*\*?${id}\??\s*(?:<[^>\n]*>\s*)?\(`, "gm");
  for (const match of code.matchAll(method)) {
    const after = closingParen(code, (match.index ?? 0) + match[0].length);
    if (after !== undefined && /^\s*[:{]/.test(code.slice(after))) return true;
  }
  return [
    String.raw`\b(?:function\*?|class|const|let|var|type|interface|enum)\s+${id}(?![\w$])`,
    String.raw`^[ \t]*(?:${MODIFIER}\s+)+${id}[?!]?\s*[:=]`,
    String.raw`^[ \t]*${id}\s*=(?!=)`,
    // An object member whose value is a function: `noteCutOff: (accountId, cutOff) => {`.
    String.raw`^[ \t]*${id}\??\s*:\s*(?:async\s+)?(?:function\b|\([^)\n]*\)\s*(?::[^=\n]*)?=>|[\w$]+\s*=>)`,
  ].some((pattern) => new RegExp(pattern, "m").test(code));
}

function sideProblem(tree: Tree, id: string, side: Side): string | undefined {
  const text = tree.read(side.path);
  if (text === undefined) return `pair ${id}: ${side.path} is gone; delete the entry, or name the file that now holds this side`;
  if (!declares(text, side.name))
    return `pair ${id}: ${side.path} no longer declares ${side.name}; delete the entry, or name what now holds this side`;
  return undefined;
}

const BASELINE_WORDS: Record<Baseline, { what: string; fix: string }> = {
  flags: {
    what: "later uses of a flag derived from where a task or account lives",
    fix: "read the fact through the computer port instead of keeping it in a flag",
  },
  names: {
    what: "lines that name a place (placed, elsewhere, computerId compared with null)",
    fix: "take the computer as a parameter instead of naming a place",
  },
  twins: {
    what: "Here and There twins of one stem",
    fix: "write the rule once and take the computer as a parameter",
  },
};

/**
 * The lines of a file that read one of an area's stores directly, 1-based,
 * with the store each reads. Comments and the contents of strings count for
 * nothing, so a sentence that names a store is no read.
 */
export function storeReadsIn(text: string, stores: Record<string, string>): { line: number; store: string }[] {
  const patterns = Object.entries(stores).map(([store, source]) => ({ store, pattern: new RegExp(source) }));
  const reads: { line: number; store: string }[] = [];
  withoutComments(text)
    .split("\n")
    .map(withoutStrings)
    .forEach((line, index) => {
      const hit = patterns.find(({ pattern }) => pattern.test(line));
      if (hit) reads.push({ line: index + 1, store: hit.store });
    });
  return reads;
}

/**
 * The reads of an area's stores outside the adapter folders that the ledger
 * does not hold: a rule reads the area's shape through the computer port, and
 * a read of the store itself stands only with a listed reason. Like the
 * baseline readings, a file may keep its count or lose some.
 */
function shapeProblems(tree: Tree, ledger: Ledger): string[] {
  const problems: string[] = [];
  for (const [area, { shape, stores, reads }] of Object.entries(ledger.shapes ?? {})) {
    for (const path of tree.paths.filter(outsideAdapters)) {
      const found = storeReadsIn(tree.read(path) ?? "", stores);
      const total = (reads[path] ?? []).reduce((sum, slice) => sum + slice.count, 0);
      if (found.length <= total) continue;
      problems.push(
        `${path}:${found.map((read) => read.line).join(",")}: ${found.length} direct reads of the ${area} stores (${[...new Set(found.map((read) => read.store))].join(", ")}), ${total} in the ledger's shapes.${area}; read the fact from its shape instead (${shape}) so it reaches every computer, or add to shapes.${area}.reads[${JSON.stringify(path)}] in scripts/second-copies-ledger.ts a slice that stands with a listed reason (the file then holds ${found.length}): { stands: "<reason>", why: "<why>", count: ${found.length - total} } ${POINTER}`,
      );
    }
    for (const [path, slices] of Object.entries(reads))
      slices.forEach((slice, index) => {
        const where = `scripts/second-copies-ledger.ts: shapes.${area}.reads ${path} slice ${index + 1}`;
        const wrong = ownerProblem(where, slice);
        if (wrong) problems.push(wrong);
        if (!Number.isInteger(slice.count) || slice.count < 1) problems.push(`${where} counts ${slice.count}; a slice counts one or more`);
      });
    for (const [store, source] of Object.entries(stores)) {
      try {
        new RegExp(source);
      } catch {
        problems.push(`scripts/second-copies-ledger.ts: shapes.${area} store ${store} is not a regular expression`);
      }
    }
  }
  return problems;
}

const namesAComputerCompared = (tree: Tree, path: string): boolean => {
  const lines = withoutComments(tree.read(path) ?? "").split("\n");
  return (tree.names[path] ?? []).some((line) => NOTHING_COMPARED.test(withoutStrings(lines[line - 1] ?? "")));
};

/** The count a reading holds for a file: lines for the first two, twin stems for the third. */
const found = (tree: Tree, kind: Baseline, path: string): number => tree[kind][path]?.length ?? 0;

/**
 * The readings that hold today's counts and refuse only a rise: a file may keep
 * its count or lose some, so a change that removes one passes, and a file past
 * its slices is told the slice that would pass.
 */
function baselineProblems(tree: Tree, ledger: Ledger): string[] {
  const problems: string[] = [];
  for (const kind of BASELINES) {
    const held = ledger[kind] ?? {};
    for (const path of Object.keys(tree[kind])) {
      const slices = held[path] ?? [];
      const total = slices.reduce((sum, slice) => sum + slice.count, 0);
      const count = found(tree, kind, path);
      if (count <= total) continue;
      if (kind === "names" && ledger.wordsOnly?.[path]?.trim() && !namesAComputerCompared(tree, path)) continue;
      const lines = kind === "twins" ? (tree.twins[path] ?? []).join(", ") : (tree[kind][path] ?? []).join(",");
      problems.push(
        `${path}${kind === "twins" ? "" : `:${lines}`}: ${count} ${BASELINE_WORDS[kind].what}${kind === "twins" ? ` (${lines})` : ""}, ${total} in the ledger's ${kind}; ${BASELINE_WORDS[kind].fix}, or add to ${kind}[${JSON.stringify(path)}] in scripts/second-copies-ledger.ts a slice that stands with a listed reason (the file then holds ${count}): { stands: "<reason>", why: "<why>", count: ${count - total} } ${POINTER}`,
      );
    }
    for (const [path, slices] of Object.entries(held))
      slices.forEach((slice, index) => {
        const where = `scripts/second-copies-ledger.ts: ${kind} ${path} slice ${index + 1}`;
        const wrong = ownerProblem(where, slice);
        if (wrong) problems.push(wrong);
        if (!Number.isInteger(slice.count) || slice.count < 1) problems.push(`${where} counts ${slice.count}; a slice counts one or more`);
      });
  }
  return problems;
}

/**
 * Every way the tree and the ledger are out of step. With `base`, the ledger
 * the branch grew from, a part's slices may not grow and a new entry must
 * stand with a listed reason.
 */
export function ledgerProblems(tree: Tree, ledger: Ledger, base: Ledger | null): string[] {
  const problems: string[] = [];
  for (const [path, lines] of Object.entries(tree.branches)) {
    const slices = ledger.branches[path];
    const held = (slices ?? []).reduce((sum, slice) => sum + slice.count, 0);
    if (!slices)
      problems.push(
        `${path}:${lines[0]}: ${lines.length} branch${lines.length === 1 ? "" : "es"} on where a task or account lives, in a file the ledger does not hold; read the facts through the computer port, or add a slice that stands with a listed reason to scripts/second-copies-ledger.ts ${POINTER}`,
      );
    else if (lines.length > held)
      problems.push(
        `${path}:${lines.join(",")}: ${lines.length} branches on where a task or account lives, ${held} in the ledger; write the new rule once for every computer, or add a slice that stands with a listed reason ${POINTER}`,
      );
    else if (lines.length < held)
      problems.push(`${path}: ${lines.length} branch${lines.length === 1 ? "" : "es"} on where a task or account lives, ${held} in the ledger; lower its slices to match, as the ledger only falls`);
  }
  for (const [path, slices] of Object.entries(ledger.branches)) {
    if (!tree.branches[path])
      problems.push(`scripts/second-copies-ledger.ts: ${path} branches on no place now; delete its entry`);
    slices.forEach((slice, index) => {
      const where = `scripts/second-copies-ledger.ts: ${path} slice ${index + 1}`;
      const wrong = ownerProblem(where, slice);
      if (wrong) problems.push(wrong);
      if (!Number.isInteger(slice.count) || slice.count < 1) problems.push(`${where} counts ${slice.count}; a slice counts one branch or more`);
    });
  }
  problems.push(...baselineProblems(tree, ledger));
  problems.push(...shapeProblems(tree, ledger));
  // A base without the shapes' reads sets them the same way. A base without the baseline readings is the one this change grows from: it sets the baseline, so
  // the parts it names for the first time start from today's counts rather than from none.
  if (base?.flags)
    for (const part of PARTS)
      if (merged(ledger, part, Boolean(base.shapes)) > merged(base, part, Boolean(base.shapes)))
        problems.push(
          `scripts/second-copies-ledger.ts: slices ${part} merges hold ${merged(ledger, part, Boolean(base.shapes))} branches, ${merged(base, part, Boolean(base.shapes))} on the base; they only fall, so a new branch stands with a listed reason ${POINTER}`,
        );

  const sides = new Set<string>();
  for (const [id, pair] of Object.entries(ledger.pairs)) {
    const wrong = ownerProblem(`scripts/second-copies-ledger.ts: pair ${id}`, pair);
    if (wrong) problems.push(wrong);
    if (pair.sides.length < 2) problems.push(`scripts/second-copies-ledger.ts: pair ${id} names ${pair.sides.length} side; a pair has two or more`);
    for (const side of pair.sides) {
      const gone = sideProblem(tree, id, side);
      if (gone) problems.push(gone);
      sides.add(`${side.path} ${side.name}`);
    }
    if (base && !base.pairs[id] && "merges" in pair)
      problems.push(`scripts/second-copies-ledger.ts: pair ${id} is new and merges with ${pair.merges}; a new pair stands with a listed reason ${POINTER}`);
  }
  if (base)
    for (const [id, pair] of Object.entries(base.pairs))
      if (!ledger.pairs[id] && pair.sides.every((side) => sideProblem(tree, id, side) === undefined))
        problems.push(
          `scripts/second-copies-ledger.ts: pair ${id} left the ledger while ${pair.sides.map((side) => side.name).join(" and ")} remain; merge them into one, or keep the entry ${POINTER}`,
        );

  const copies = new Set<string>();
  for (const [name, paths] of Object.entries(tree.exports))
    for (const original of placeBases(name))
      if (original !== name && tree.exports[original])
        for (const path of paths) {
          const key = `${path} ${name}`;
          copies.add(key);
          if (sides.has(key) || ledger.nameOnly[key] !== undefined) continue;
          problems.push(
            `${path}: ${name} is a place-named copy of ${original} (${tree.exports[original]?.join(", ")}); take the computer as a parameter instead, or add a pair that stands with a listed reason, or a nameOnly entry when it only shares a word ${POINTER}`,
          );
        }
  for (const [key, why] of Object.entries(ledger.nameOnly)) {
    if (!copies.has(key)) problems.push(`scripts/second-copies-ledger.ts: nameOnly ${key} matches no place-named export now; delete it`);
    if (!why.trim()) problems.push(`scripts/second-copies-ledger.ts: nameOnly ${key} says nothing; say what the two names each are`);
  }
  return problems;
}

/** The ledger as `commit` had it, or null where that commit has none. */
export async function ledgerAt(root: string, commit: string): Promise<Ledger | null> {
  let text: string;
  try {
    text = execFileSync("git", ["show", `${commit}:scripts/second-copies-ledger.ts`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch {
    return null;
  }
  // The ledger is data with type-only imports, so the base's copy loads on its own.
  const folder = mkdtempSync(join(tmpdir(), "second-copies-base-"));
  try {
    const file = join(folder, "second-copies-ledger.ts");
    writeFileSync(file, text);
    return ((await import(pathToFileURL(file).href)) as { LEDGER: Ledger }).LEDGER;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function main(argv: string[]): Promise<number> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const tree = readTree(root);
  if (argv.includes("--list")) {
    const LEDGER_AT_LIST = ((await import("./second-copies-ledger.ts")) as { LEDGER: Ledger }).LEDGER;
    for (const [path, lines] of Object.entries(tree.branches))
      for (const line of lines) console.log(`${path}:${line}: ${tree.read(path)?.split("\n")[line - 1]?.trim()}`);
    for (const kind of ["flags", "names"] as const)
      for (const [path, lines] of Object.entries(tree[kind]))
        for (const line of lines) console.log(`${kind} ${path}:${line}: ${tree.read(path)?.split("\n")[line - 1]?.trim()}`);
    for (const [area, { stores }] of Object.entries(LEDGER_AT_LIST.shapes ?? {}))
      for (const path of tree.paths.filter(outsideAdapters))
        for (const { line, store } of storeReadsIn(tree.read(path) ?? "", stores))
          console.log(`shape ${area} ${store} ${path}:${line}: ${tree.read(path)?.split("\n")[line - 1]?.trim()}`);
    for (const [path, stems] of Object.entries(tree.twins)) console.log(`twins ${path}: ${stems.join(", ")}`);
    return 0;
  }
  const { LEDGER } = (await import("./second-copies-ledger.ts")) as { LEDGER: Ledger };
  const at = argv.indexOf("--base");
  const commit = at >= 0 ? argv[at + 1] : baseRef(root);
  if (!commit) throw new Error("--base needs a commit");
  const problems = ledgerProblems(tree, LEDGER, await ledgerAt(root, commit));
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`second-copies: ${problems.length} out of step with the ledger`);
    return 1;
  }
  const count = (merges: boolean) =>
    Object.values(LEDGER.branches)
      .flat()
      .reduce((sum, slice) => sum + ("merges" in slice === merges ? slice.count : 0), 0);
  const pairs = Object.values(LEDGER.pairs);
  console.log(
    `second-copies: ${count(true)} place branches and ${pairs.filter((pair) => "merges" in pair).length} pairs a part merges; ${count(false)} branches and ${pairs.filter((pair) => "stands" in pair).length} pairs stand for a listed reason`,
  );
  const held = (kind: Baseline) =>
    Object.values(LEDGER[kind] ?? {})
      .flat()
      .reduce((sum, slice) => sum + slice.count, 0);
  const reads = Object.values(LEDGER.shapes ?? {}).reduce(
    (sum, area) => sum + Object.values(area.reads).flat().reduce((total, slice) => total + slice.count, 0),
    0,
  );
  console.log(`second-copies: ${reads} direct reads of a shape's stores stand; a new one reads the shape through the computer port`);
  console.log(`second-copies: baselines hold ${held("flags")} derived-flag uses, ${held("names")} place names and ${held("twins")} Here and There twins; they refuse only a rise`);
  return 0;
}

// An exit code, not process.exit, so a piped list is written whole.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
