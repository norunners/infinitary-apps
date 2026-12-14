import { DATABASES } from "../folderMove/rewrite";
import { packedSize } from "./outgoingProjectReads";
import { toRecordPath, walkRecordInTurns } from "./record";
import type { MoveSize } from "./space";

/**
 * How long one walk of the record answers every read of the move's size, in
 * milliseconds: the sheet's read and the read again inside `start` share one
 * walk of a record that may take half a minute.
 */
const SIZE_REUSE_MS = 60_000;

type SizesHost = {
  userData: string;
  claudeDir: string | null;
  projects: () => { id: string; path: string }[];
  now?: () => number;
  walkSliceMs?: number;
};

/** What a move writes, as `spaceShort` counts it, one walk of the record at a time. */
export class MoveSizes {
  /** In flight, or answered at `at`. */
  private size: { read: Promise<MoveSize>; at?: number } | null = null;
  /** The last walk's answer. */
  private last: MoveSize | null = null;

  constructor(private readonly host: SizesHost) {}

  /** A walk in flight or answered within `SIZE_REUSE_MS` answers again. */
  read(): Promise<MoveSize> {
    const clock = () => this.host.now?.() ?? Date.now();
    const last = this.size;
    if (last && (last.at === undefined || clock() - last.at < SIZE_REUSE_MS)) return last.read;
    const read = this.measure();
    const size: { read: Promise<MoveSize>; at?: number } = { read };
    this.size = size;
    read.then(
      (answer) => {
        size.at = clock();
        this.last = answer;
      },
      () => {
        if (this.size === size) this.size = null;
      },
    );
    return read;
  }

  /** The last walk's answer, waiting for none: the move's steps read the size its Ready list just measured. */
  known(): MoveSize | null {
    return this.last;
  }

  /** The record's files summed by size, opening none and keeping no list of them, and each project's objects. */
  private async measure(): Promise<MoveSize> {
    const databases = new Set(DATABASES.map(toRecordPath));
    let record = 0;
    let files = 0;
    let database = 0;
    await walkRecordInTurns(
      this.host.userData,
      this.host.claudeDir,
      (entry) => {
        record += entry.size;
        files += 1;
        if (databases.has(entry.path)) database += entry.size;
      },
      {
        kinds: false,
        ...(this.host.walkSliceMs !== undefined ? { sliceMs: this.host.walkSliceMs } : {}),
      },
    );
    let projects = 0;
    for (const project of this.host.projects()) projects += await packedSize(project.path);
    return { record, files, projects, database };
  }
}
