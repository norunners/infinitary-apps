import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";

/**
 * One change the hand-over of a computer's work made (docs/devices.md,
 * "The work already there"), noted before it is made, so an undo, even after
 * a restart, takes back exactly what was done and nothing more:
 *
 * - `rename`: a file or folder moved from `from` to `to`, put back by moving
 *   it from `to` to `from` while `from` is free;
 * - `write`: a file written over, put back to `before` (base64), or removed
 *   when there was none;
 * - `made`: a folder or file made new, removed whole;
 * - `folder`: a folder made on the way to another step's path, removed
 *   only while it holds nothing, so nothing in it is ever lost.
 */
export const handOverStepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rename"), from: z.string().min(1), to: z.string().min(1) }),
  z.object({
    kind: z.literal("write"),
    path: z.string().min(1),
    before: z.string().nullable(),
    mode: z.number().int().optional(),
  }),
  z.object({ kind: z.literal("made"), path: z.string().min(1) }),
  z.object({ kind: z.literal("folder"), path: z.string().min(1) }),
]);
export type HandOverStep = z.infer<typeof handOverStepSchema>;

/**
 * The hand-over's write-ahead list of what it changed on disk. Each step is
 * kept (`save`) before the change it names, so a step cut short is one the
 * undo finds either done or not yet done, and takes back only what is there.
 * `beforeStep` lets a test stop the hand-over at any step.
 */
export class HandOverJournal {
  constructor(
    readonly steps: HandOverStep[],
    private readonly save: (steps: readonly HandOverStep[]) => void,
    /** Where an undo keeps what was made again at a path it puts back (`undoHandOver`). */
    private readonly aside: string,
    private readonly beforeStep?: (index: number, step: HandOverStep) => void,
  ) {}

  private note(step: HandOverStep): void {
    this.beforeStep?.(this.steps.length, step);
    this.steps.push(step);
    this.save(this.steps);
  }

  /** Where the next step will be noted, for `undoSince`. */
  mark(): number {
    return this.steps.length;
  }

  /** Takes back every step since `mark`, as one piece of the hand-over falling back, and forgets those it took back. */
  undoSince(mark: number, log: (line: string) => void): void {
    const left = undoHandOver(this.steps.slice(mark), this.aside, log, mark);
    this.steps.splice(mark, this.steps.length - mark, ...left);
    this.save(this.steps);
  }

  /** Moves `from` to `to`, making `to`'s folder; refuses a `to` already there, so nothing is written over. */
  rename(from: string, to: string): void {
    if (existsSync(to)) throw new Error(`${to} is already there.`);
    this.folder(dirname(to));
    this.note({ kind: "rename", from, to });
    renameSync(from, to);
  }

  /** Writes `text` at `path`, keeping what was there, and its mode, for the undo; a new file is 0600. */
  write(path: string, text: string | Uint8Array): void {
    const step = this.before(path);
    this.folder(dirname(path));
    this.note(step);
    writeFileSync(path, text, { mode: step.mode ?? 0o600 });
  }

  /** Keeps what `path` holds now for the undo, before another program, such as git, writes it. */
  touch(path: string): void {
    this.note(this.before(path));
  }

  private before(path: string): Extract<HandOverStep, { kind: "write" }> {
    if (!existsSync(path)) return { kind: "write", path, before: null };
    return {
      kind: "write",
      path,
      before: readFileSync(path).toString("base64"),
      mode: statSync(path).mode & 0o777,
    };
  }

  /** Makes `path` and each folder above it that is not there yet, each noted first. */
  folder(path: string): void {
    const missing: string[] = [];
    for (let at = path; !existsSync(at); at = dirname(at)) {
      missing.unshift(at);
      if (dirname(at) === at) break;
    }
    for (const each of missing) {
      this.note({ kind: "folder", path: each });
      mkdirSync(each, { mode: 0o700 });
    }
  }

  /** Notes a folder or file about to be made at `path`, which the undo removes whole. */
  made(path: string): void {
    if (existsSync(path)) throw new Error(`${path} is already there.`);
    this.note({ kind: "made", path });
  }
}

/**
 * Takes back every step, newest first. A rename whose `to` is gone never
 * happened. One whose `from` was made again since goes back all the same:
 * what was made there moves into `aside` first, under the step's number, so
 * nothing is written over or left where the undo removes the placed record.
 * `first` is the number of the first of `steps` in its journal. Answers the
 * steps it could not take back, in journal order, for the next undo to try:
 * while any is left, what the record holds may be all that is left of it.
 */
export function undoHandOver(
  steps: readonly HandOverStep[],
  aside: string,
  log: (line: string) => void,
  first = 0,
): HandOverStep[] {
  const left: HandOverStep[] = [];
  for (const [index, step] of [...steps.entries()].reverse()) {
    try {
      if (step.kind === "rename") {
        if (!existsSync(step.to)) continue;
        if (existsSync(step.from)) {
          const made = join(aside, `${first + index}-${basename(step.from)}`);
          mkdirSync(aside, { recursive: true, mode: 0o700 });
          renameSync(step.from, made);
        }
        mkdirSync(dirname(step.from), { recursive: true, mode: 0o700 });
        renameSync(step.to, step.from);
      } else if (step.kind === "write") {
        if (step.before === null) rmSync(step.path, { force: true });
        else {
          mkdirSync(dirname(step.path), { recursive: true, mode: 0o700 });
          writeFileSync(step.path, Buffer.from(step.before, "base64"), {
            mode: step.mode ?? 0o600,
          });
        }
      } else if (step.kind === "made") rmSync(step.path, { recursive: true, force: true });
      else if (existsSync(step.path) && readdirSync(step.path).length === 0) rmdirSync(step.path);
    } catch (caught) {
      // i18n-exempt: a line of the work log, not shown
      log(`could not take back a step of the hand-over: ${String(caught)}`);
      left.unshift(step);
    }
  }
  return left;
}
