import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
  type CardMediaExtension,
  parseCardMediaFileName,
  parseCardPictureFileName,
} from "@shared/cardPictures";
import { turnFailedSchema } from "@shared/events";
import type { KeptFilesKeep } from "@shared/keptFiles";
import {
  PLACED_COPY_CHUNK_BYTES,
  type PlacedEventRecord,
  placedEventRecordSchema,
  placedTaskFolders,
  placedTaskIdSchema,
  type WorkOrderRequest,
  type WorkOrderResponse,
  workOrders,
} from "@shared/work";
import { placedSecretReceiptSchema } from "@shared/workSecrets";
import { z } from "zod";
import { writePiece } from "../files/pieces";
import { KeyedTurns } from "../keyedTurns";
import { rm } from "../plainFs";
import type { JobRowStore } from "../session/conversationRules";
import { AppendLog } from "../storage/appendLog";
import { receiveEvidenceFile } from "../tasks/evidenceFile";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { KeptFilesStore } from "../tasks/keptFilesStore";
import { APP_KEPT_PARTS, leftoverNames, removeTaskLeftovers } from "../tasks/taskLeftovers";
import { provisionTaskTemp, removeOwnedTempFolder } from "../tasks/taskTemp";
import { sha256Of } from "../workspace/bundles";
import { migrateConversations } from "./migrateConversations";
import { type OutboxTransportFactory, OutboxWriter, outboxThread } from "./outboxWriter";

/**
 * The one writer over `userData/work/tasks/` on a computer that runs work
 * (docs/helper.md, "Holding a conversation"): one folder per task a home
 * opened a conversation for, with the conversation's record, the folders
 * its tools read and write, the orders it already applied, the outbox of
 * what it did that the home has not kept yet, and the background jobs its
 * shell runs. 0700 folders, 0600 files, like the rest of the work folder.
 * Nothing here reads a sign-in.
 */

/** What a task's folder keeps between runs, beside its outbox and orders. */
const taskStateSchema = z.object({
  /** The newest turn number it gave a prompt. */
  turn: z.number().int().nonnegative(),
  /** The newest event number it wrote. */
  seq: z.number().int().nonnegative(),
  /** The newest event number the home keeps for good. */
  kept: z.number().int().nonnegative(),
  /** The home closed the conversation; it opens no more. */
  closed: z.boolean(),
  /** The turn running when it was written, and the order that started it. */
  running: z
    .object({
      turn: z.number().int().positive(),
      orderId: z.string(),
      failure: turnFailedSchema.optional(),
    })
    .optional(),
  /**
   * The home was told a client-owned continuation started and not yet that
   * it ended: a boundary owed to the home, never whether the conversation
   * works, which only its live session says (INF-2332).
   */
  continuing: z.literal(true).optional(),
  /**
   * Its home's update is stopping a turn of this task here, stopped one or
   * withdrew the stop, and no turn has started here since, nor a later
   * save once the home had that turn's end: what letting that save go
   * names, through a restart here and after this computer let the save go
   * by itself. An older run drops it.
   */
  updateStop: z.enum(["stopping", "stopped", "withdrawn"]).optional(),
  /**
   * The computer's own account its conversation was last bound to here, kept
   * while none is open so a home that restarted, or found this computer
   * restarted, still reopens it there (`PlacedRosterTask.accountId`).
   */
  account: z.string().min(1).max(256).optional(),
});
export type PlacedTaskState = z.infer<typeof taskStateSchema>;

/** What a task's outbox writer says (`PlacedTasks.listenToOutboxes`). */
export type OutboxListener = {
  /** Every event of the task up to `through` is on disk. */
  synced(task: string, through: number): void;
  /** A write failed, or the writer stopped on its own (no task); either is tried again. */
  failed(task: string | undefined, message: string): void;
};

const EMPTY_STATE: PlacedTaskState = { turn: 0, seq: 0, kept: 0, closed: false };

const orderLineSchema = z.object({ orderId: z.string(), answer: z.unknown() });

/**
 * A background job its crewmate's shell started here, or a background task
 * its Claude client runs (`SessionHost`), kept in `jobs.json` while it runs.
 */
const placedJobSchema = z.object({
  id: z.string(),
  command: z.string(),
  startedAt: z.number(),
  /** When this computer's stop killed it (`JobManager.disposeAll`); absent, nothing stopped it. */
  stoppedAt: z.number().optional(),
  /**
   * It exited, or ended with the Claude client it ran in (`client`), and its
   * home has not answered its end yet (`SessionHost`).
   */
  exit: z
    .object({
      exitCode: z.number().int().nullable(),
      durationMs: z.number().nonnegative(),
      tail: z.string(),
      interrupted: z.literal("client").optional(),
      /** Its owner stopped it by its id (`JobExit.stopped`). */
      stopped: z.literal("owner").optional(),
    })
    .optional(),
});
export type PlacedJob = z.infer<typeof placedJobSchema>;

/**
 * What a task's folder here keeps for the home whatever happens to its
 * leftovers: the app's own parts and the conversation's protocol state.
 */
const PLACED_KEPT_PARTS: ReadonlySet<string> = new Set([
  ...APP_KEPT_PARTS,
  "state.json",
  "orders.jsonl",
  "outbox.jsonl",
  "work",
]);

/** One Secrets receipt as a task here keeps it: the route's closed receipt shape, so no value fits. */
export type KeptSecretReceipt = z.infer<typeof placedSecretReceiptSchema>;

export class PlacedTasks {
  readonly tasksDir: string;
  private readonly trashDir: string;
  /** Kept working files here, outside every task's folder (`KeptFilesStore`). */
  readonly kept: KeptFilesStore;
  private readonly sourceTransfers = new KeyedTurns();
  /**
   * The tasks here whose conversation is not closed, and those that are,
   * from one scan of every folder at the first read and kept current by
   * each write below that makes a folder, saves a state or removes a folder.
   * A closed task opens no more, so its state is never read again: the
   * resource sample asks for the open tasks several times every two
   * seconds, and this computer keeps every task's folder for good.
   */
  private known: { open: Set<string>; closed: Set<string> } | undefined;
  /** Every outbox's appends, syncs and trims, on a thread of their own (`OutboxWriter`). */
  private readonly outboxes: OutboxWriter;
  /** Which task each outbox file is, for what its writer says of it. */
  private readonly outboxTasks = new Map<string, string>();
  /**
   * Each task's outbox file, once its folder is made this run: a crew's
   * stream asks for it many times a second, and only `remove` takes the
   * folder away.
   */
  private readonly outboxFiles = new Map<string, string>();
  private outboxListeners: OutboxListener[] = [];
  /** Each state asked of the outbox's thread and not yet written there, which `state` reads first. */
  private readonly unsaved = new Map<string, PlacedTaskState>();

  /**
   * `worktreesDir` is where this computer's working copies are
   * (`WorkingCopies`), which their own writer makes; absent, a task's
   * working folder is an empty one of its own. `outboxWriter` is where the
   * outbox's writes run, a thread of their own unless a test steps them.
   */
  constructor(
    dataDir: string,
    private readonly worktreesDir?: string,
    outboxWriter: OutboxTransportFactory = outboxThread,
  ) {
    this.outboxes = new OutboxWriter(
      {
        synced: (file, through) => {
          const task = this.outboxTasks.get(file);
          if (task) for (const listener of this.outboxListeners) listener.synced(task, through);
        },
        failed: (file, message) => {
          const task = file === undefined ? undefined : this.outboxTasks.get(file);
          for (const listener of this.outboxListeners) listener.failed(task, message);
        },
        written: (file) => {
          const task = this.outboxTasks.get(file);
          if (task) this.unsaved.delete(task);
        },
      },
      outboxWriter,
    );
    this.tasksDir = join(dataDir, "tasks");
    this.trashDir = join(dataDir, "worktree-trash");
    this.kept = new KeptFilesStore(join(dataDir, "kept-files"), this.trashDir, (dir) => {
      void rm(dir, { recursive: true, force: true }).catch(() => undefined);
    });
    migrateConversations(dataDir);
  }

  /** The task's folders, by the layout the home writes instructions with. */
  folders(task: string) {
    return placedTaskFolders(this.tasksDir, this.checked(task), this.worktreesDir);
  }

  /**
   * The task's folders the resource sample reads (docs/helper.md, "Running
   * tasks' resource use"): its working copy only while one is there, as the
   * home's sample names a task's working copy only while it holds one.
   */
  sampledFolders(task: string) {
    const { work, ...folders } = this.folders(task);
    return { taskId: task, ...folders, ...(existsSync(work) ? { work } : {}) };
  }

  /** Discard staging copies after their consumer has received them, never source evidence. */
  async discardCardCopies(task: string, files: string[]): Promise<void> {
    const dir = this.folders(task).cards;
    for (const file of new Set(files)) {
      const parsed = parseCardPictureFileName(file) ?? parseCardMediaFileName(file);
      if (!parsed || parsed.taskId !== task)
        throw new Error("The media copy belongs to another task.");
      await rm(join(dir, file), { force: true });
    }
  }

  /** Makes the task's folders, each 0700; a working copy is its own writer's to make. */
  ensure(task: string): ReturnType<PlacedTasks["folders"]> {
    const folders = this.folders(task);
    mkdirSync(this.tasksDir, { recursive: true, mode: 0o700 });
    for (const [name, dir] of Object.entries(folders)) {
      if (name === "work" && this.worktreesDir) continue;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    this.made(task);
    // An empty temp directory from the loop above is provisioned; one that
    // already holds files and has no marker stays on the week-long policy.
    provisionTaskTemp(folders.root);
    return folders;
  }

  /** A source file's pieces arrive in order; retries never append duplicate bytes. */
  sourceFile(
    input: WorkOrderRequest<"inf:session:source-file">[0],
  ): Promise<WorkOrderResponse<"inf:session:source-file">> {
    const key = `${input.task}/${input.evidence ? "evidence" : (input.into ?? "")}/${input.name}`;
    return this.sourceTransfers.run(key, () => this.writeSourceFile(input));
  }

  private async writeSourceFile(
    input: WorkOrderRequest<"inf:session:source-file">[0],
  ): Promise<WorkOrderResponse<"inf:session:source-file">> {
    const [piece] = workOrders["inf:session:source-file"].request.parse([input]);
    const folders = this.ensure(piece.task);
    if (piece.evidence) return receiveEvidenceFile(folders.evidence, folders.temp, piece);
    // A handed file goes in the temporary folder, so it goes when the task closes.
    const dir =
      piece.into === "handover" ? join(folders.temp, HANDOVER_IN_DIR_NAME) : folders.sourceCards;
    if (piece.into === "handover") mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, piece.name);
    if (existsSync(file)) {
      if (statSync(file).size === piece.size && (await sha256Of(file)) === piece.sha256)
        return { file, complete: true };
      // A retried dispatch may carry a revised card; replace it only after verification.
    }
    const part = `${file}.${piece.sha256}.part`;
    // i18n-exempt: the file's name in writePiece's error, which no person is shown as catalog words
    if (!(await writePiece(part, piece, "source file")).complete) return { file, complete: false };
    if ((await sha256Of(part)) !== piece.sha256) {
      rmSync(part, { force: true });
      throw new Error("The source file did not arrive unchanged.");
    }
    renameSync(part, file);
    return { file, complete: true };
  }

  list(): string[] {
    try {
      return readdirSync(this.tasksDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && placedTaskIdSchema.safeParse(entry.name).success)
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
  }

  /** The tasks here whose conversation is not closed, sorted like `list`. */
  open(): string[] {
    return [...this.knownTasks().open].sort();
  }

  has(task: string): boolean {
    return existsSync(this.folders(task).root);
  }

  /**
   * Removes the task's folder whole: its conversation's record, its orders
   * and its outbox. Only for a task its home no longer records here, whose
   * conversation is closed for good and whose working copy is gone
   * (`SessionHost`, `inf:session:remove`).
   */
  remove(task: string): void {
    rmSync(this.folders(task).root, { recursive: true, force: true });
    this.unsaved.delete(task);
    this.outboxFiles.delete(task);
    this.known?.open.delete(task);
    this.known?.closed.delete(task);
  }

  /**
   * The home closed the task; only a provisioned temporary folder goes now,
   * or with `keep` moves into this computer's kept-files folder instead.
   */
  async removeOwnedTemp(
    task: string,
    keep?: KeptFilesKeep,
  ): Promise<WorkOrderResponse<"inf:session:clean-temp">> {
    const deletes: Promise<void>[] = [];
    const result = await removeOwnedTempFolder(
      this.folders(task).root,
      this.trashDir,
      task,
      (dir) => deletes.push(rm(dir, { recursive: true, force: true })),
      keep ? (temp) => this.kept.keepTemp(task, temp, keep) : undefined,
    );
    await Promise.all(deletes);
    if (result.status === "kept") return { status: "removed", bytes: result.bytes, kept: true };
    return result;
  }

  /**
   * The home checked the close age and live dependencies; protocol state
   * stays here. With `keep` the leftovers move into this computer's
   * kept-files folder instead of going.
   */
  async removeLeftovers(
    task: string,
    keep?: KeptFilesKeep,
  ): Promise<WorkOrderResponse<"inf:session:clean-files">> {
    await this.outboxWritten(task);
    if (!this.state(task).closed)
      throw new Error("This task's conversation is not closed here yet.");
    const root = this.folders(task).root;
    if (keep) {
      const names = await leftoverNames(root, PLACED_KEPT_PARTS);
      if (names.length === 0) return { removedFiles: [], bytes: 0, keptFiles: [], keptBytes: 0 };
      return this.kept.keepLeftovers(task, root, names, keep);
    }
    const deletes: Promise<void>[] = [];
    const result = await removeTaskLeftovers(root, this.trashDir, task, PLACED_KEPT_PARTS, (dir) =>
      deletes.push(rm(dir, { recursive: true, force: true })),
    );
    await Promise.all(deletes);
    return result;
  }

  state(task: string): PlacedTaskState {
    const unsaved = this.unsaved.get(task);
    if (unsaved) return { ...unsaved };
    try {
      return taskStateSchema.parse(
        JSON.parse(readFileSync(join(this.folders(task).root, "state.json"), "utf8")),
      );
    } catch {
      return { ...EMPTY_STATE };
    }
  }

  /**
   * Saved on the outbox's thread after every event asked of it before, so
   * `state.json` never names an event its outbox does not hold yet; read
   * back at once by `state`. Only a task whose state nothing else writes
   * now, as `SessionHost`'s, is saved so.
   */
  saveState(task: string, state: PlacedTaskState): void {
    this.unsaved.set(task, state);
    const file = this.outboxFile(task);
    this.outboxes.state(file, join(dirname(file), "state.json"), `${JSON.stringify(state)}\n`);
    if (!state.closed) return;
    this.known?.open.delete(task);
    this.known?.closed.add(task);
  }

  /** Written whole, then moved into place, so a quit never leaves half a state. */
  writeState(task: string, state: PlacedTaskState): void {
    const root = this.root(task);
    const temporary = join(root, "state.json.next");
    writeFileSync(temporary, `${JSON.stringify(state)}\n`, { mode: 0o600 });
    renameSync(temporary, join(root, "state.json"));
    if (!state.closed) return;
    this.known?.open.delete(task);
    this.known?.closed.add(task);
  }

  /**
   * The events after `kept` in the task's outbox, oldest first, each once:
   * a line a write left twice, before it was taken back, is read once.
   */
  outbox(task: string, kept: number): PlacedEventRecord[] {
    let newest = 0;
    return this.log(task, "outbox.jsonl").read((value) => {
      const record = placedEventRecordSchema.safeParse(value);
      if (!record.success || record.data.seq <= newest) return undefined;
      newest = record.data.seq;
      return record.data.seq > kept ? record.data : undefined;
    });
  }

  /**
   * Keeps the events in the task's outbox, in order, synced on the outbox's
   * own thread; each listener hears `synced` once they are on disk, and
   * only then may they be sent (`SessionHost`).
   */
  keepEvents(task: string, records: readonly PlacedEventRecord[]): void {
    const last = records.at(-1);
    if (!last) return;
    this.outboxes.append(
      this.outboxFile(task),
      records.map((record) => `${JSON.stringify(record)}\n`).join(""),
      last.seq,
    );
  }

  /**
   * Forgets the events up to `kept`, after every event asked before it is
   * written. `keepNewest` leaves the newest line even when the home keeps
   * it, so the newest event number outlives the trim whatever `state.json`
   * says; only a conversation that sends nothing more goes without it.
   */
  trim(task: string, kept: number, keepNewest = true): void {
    this.outboxes.trim(this.outboxFile(task), kept, keepNewest);
  }

  /**
   * Resolves once everything asked of the task's outbox, or of every outbox,
   * so far is written, or a write of it failed and waits to be tried again.
   */
  outboxWritten(task?: string): Promise<void> {
    // Never makes the folder: a removal asks after a folder that may be gone.
    return this.outboxes.idle(
      task === undefined ? undefined : join(this.folders(task).root, "outbox.jsonl"),
    );
  }

  /**
   * Drops what waits to be written to the task's outbox, after any write of
   * it already running, for a removal: resolves once nothing more of it is
   * written, so its folder can go and none makes it again.
   */
  forgetOutbox(task: string): Promise<void> {
    return this.outboxes.forget(join(this.folders(task).root, "outbox.jsonl"));
  }

  /** Tries every outbox write still asked once more, then lets the outbox's thread go. */
  closeOutboxes(): Promise<void> {
    return this.outboxes.close();
  }

  /** Hears what the outbox's thread says of each task's outbox; answers how to stop hearing. */
  listenToOutboxes(listener: OutboxListener): () => void {
    this.outboxListeners.push(listener);
    return () => {
      this.outboxListeners = this.outboxListeners.filter((each) => each !== listener);
    };
  }

  /** The task's outbox file, its folder made first. */
  private outboxFile(task: string): string {
    const made = this.outboxFiles.get(task);
    if (made) return made;
    const file = join(this.root(task), "outbox.jsonl");
    this.outboxTasks.set(file, task);
    this.outboxFiles.set(task, file);
    return file;
  }

  orders(task: string): Map<string, unknown> {
    const applied = new Map<string, unknown>();
    for (const order of this.log(task, "orders.jsonl").read((value) => {
      const line = orderLineSchema.safeParse(value);
      return line.success ? line.data : undefined;
    }))
      applied.set(order.orderId, order.answer);
    return applied;
  }

  applied(task: string, orderId: string, answer: unknown): void {
    this.root(task);
    this.log(task, "orders.jsonl").append([{ orderId, answer }]);
  }

  private log(task: string, name: "outbox.jsonl" | "orders.jsonl"): AppendLog {
    return new AppendLog(join(this.folders(task).root, name));
  }

  /** A verified card picture's copy, by the id the card names it by. */
  picture(task: string, id: string): { extension: "png" | "jpg" | "webp"; data: Buffer } {
    const dir = this.folders(task).cards;
    for (const extension of ["png", "jpg", "webp"] as const) {
      const file = join(dir, `${id}.${extension}`);
      if (existsSync(file)) return { extension, data: readFileSync(file) };
    }
    throw new Error(`The card picture ${id} is not in this task's folder.`);
  }

  /** A verified project font's copy, by the file name a preview names it by. */
  typeface(task: string, fileName: string): Buffer {
    const file = join(this.folders(task).cards, fileName);
    if (!existsSync(file))
      throw new Error(`The card font ${fileName} is not in this task's folder.`);
    return readFileSync(file);
  }

  /** A checked card data file's copy, by the file name its card names it by. */
  data(task: string, fileName: string): Buffer {
    const file = join(this.folders(task).cards, fileName);
    if (!existsSync(file))
      throw new Error(`The card data file ${fileName} is not in this task's folder.`);
    return readFileSync(file);
  }

  /** A verified demo recording's or sound clip's copy, by the id and kind its card names it by. */
  recording(task: string, id: string, kind: CardMediaExtension): Buffer {
    const file = join(this.folders(task).cards, `${id}.${kind}`);
    if (!existsSync(file))
      throw new Error(`The card recording ${id} is not in this task's folder.`);
    return readFileSync(file);
  }

  /**
   * The conversation's record, from where the home's copy of each file
   * ends: every file under the task's `sessions` folder by its path there,
   * at most `PLACED_COPY_CHUNK_BYTES` in all.
   */
  copy(
    task: string,
    from: readonly { name: string; offset: number }[],
  ): WorkOrderResponse<"inf:session:copy"> {
    const dir = this.folders(task).sessions;
    const offsets = new Map(from.map((entry) => [entry.name, entry.offset]));
    let names: string[];
    try {
      names = (readdirSync(dir, { recursive: true, encoding: "utf8" }) as string[])
        .filter((name) => {
          try {
            return statSync(join(dir, name)).isFile();
          } catch {
            return false;
          }
        })
        .map((name) => relative(dir, join(dir, name)).split(sep).join("/"))
        .sort();
    } catch {
      names = [];
    }
    let budget = PLACED_COPY_CHUNK_BYTES;
    let more = false;
    const files: WorkOrderResponse<"inf:session:copy">["files"] = [];
    for (const name of names) {
      const fd = openSync(join(dir, name), "r");
      try {
        const size = fstatSync(fd).size;
        const offset = Math.min(offsets.get(name) ?? 0, size);
        if (offset === size && offsets.has(name)) continue;
        const length = Math.min(size - offset, budget);
        if (length < size - offset) more = true;
        const bytes = Buffer.alloc(length);
        let read = 0;
        while (read < length) {
          const got = readSync(fd, bytes, read, length - read, offset + read);
          if (got === 0) break;
          read += got;
        }
        files.push({ name, size, offset, data: bytes.subarray(0, read).toString("base64") });
        budget -= read;
      } finally {
        closeSync(fd);
      }
      if (budget <= 0) {
        more = more || names.indexOf(name) < names.length - 1;
        break;
      }
    }
    return { files, more };
  }

  private root(task: string): string {
    const { root } = this.folders(task);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.made(task);
    return root;
  }

  /** A folder with no state yet reads as open, as `state` reads it. */
  private made(task: string): void {
    if (this.known && !this.known.closed.has(task)) this.known.open.add(task);
  }

  private knownTasks(): { open: Set<string>; closed: Set<string> } {
    if (!this.known) {
      const known = { open: new Set<string>(), closed: new Set<string>() };
      for (const task of this.list())
        (this.state(task).closed ? known.closed : known.open).add(task);
      this.known = known;
    }
    return this.known;
  }

  /**
   * The background jobs this computer's tasks run (`JobRowStore`), each in
   * its task's own `jobs.json`: a shell job's row from its start, and a
   * Claude client's background task's from when the client named it, until
   * its home answered its end (`JobEnds`). A row that cannot be kept only
   * leaves the next start less to say; the job runs on.
   */
  readonly jobRowStore: JobRowStore = {
    rows: () =>
      this.list().flatMap((task) =>
        this.jobs(task).map(({ id, command, startedAt, stoppedAt, exit }) => ({
          id,
          ownerId: task,
          command,
          startedAt,
          ...(stoppedAt !== undefined ? { stoppedAt } : {}),
          ...(exit ? { exit } : {}),
        })),
      ),
    keep: ({ ownerId, ...row }) =>
      this.keepJobs(ownerId, (jobs) => [...jobs.filter((job) => job.id !== row.id), row]),
    forget: (id, ownerId) => this.keepJobs(ownerId, (jobs) => jobs.filter((job) => job.id !== id)),
    markStopped: (id, ownerId, at) =>
      this.keepJobs(ownerId, (jobs) =>
        jobs.map((job) => (job.id === id ? { ...job, stoppedAt: at } : job)),
      ),
  };

  /** The task's job rows (`jobRowStore`). */
  jobs(task: string): PlacedJob[] {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(this.folders(task).root, "jobs.json"), "utf8"));
    } catch {
      return [];
    }
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((row) => {
      const job = placedJobSchema.safeParse(row);
      return job.success ? [job.data] : [];
    });
  }

  /** Written whole, then moved into place, and never into a folder that is gone. */
  private keepJobs(task: string, change: (jobs: PlacedJob[]) => PlacedJob[]): void {
    try {
      const { root } = this.folders(task);
      if (!existsSync(root)) return;
      const jobs = change(this.jobs(task));
      const file = join(root, "jobs.json");
      if (jobs.length === 0) {
        rmSync(file, { force: true });
        return;
      }
      const temporary = `${file}.next`;
      writeFileSync(temporary, `${JSON.stringify(jobs)}\n`, { mode: 0o600 });
      renameSync(temporary, file);
    } catch {
      // As the rows say: the next start says less.
    }
  }

  /**
   * The task's Secrets receipts here (docs/secrets.md, "On a computer that
   * runs work"): each use's request, state, exit code and why it was
   * unavailable, never a value, so its command lists and answers them after
   * this computer starts again. Rows that do not parse are left out.
   */
  secretReceipts(task: string): KeptSecretReceipt[] {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(this.folders(task).root, "secret-receipts.json"), "utf8"));
    } catch {
      return [];
    }
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((row) => {
      const receipt = placedSecretReceiptSchema.safeParse(row);
      return receipt.success ? [receipt.data] : [];
    });
  }

  /** Written whole, then moved into place, and never into a folder that is gone. */
  keepSecretReceipts(task: string, receipts: readonly KeptSecretReceipt[]): void {
    const { root } = this.folders(task);
    if (!existsSync(root)) return;
    const file = join(root, "secret-receipts.json");
    const rows = receipts.map((receipt) => placedSecretReceiptSchema.parse(receipt));
    const temporary = `${file}.next`;
    writeFileSync(temporary, `${JSON.stringify(rows)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  }

  /** A task id names a folder: anything but a minted one is refused before a path is built. */
  private checked(task: string): string {
    if (!placedTaskIdSchema.safeParse(task).success) throw new Error(`No task is named ${task}.`);
    return task;
  }
}
