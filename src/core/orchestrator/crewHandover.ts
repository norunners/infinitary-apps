import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileSizeWords } from "@shared/attachments";
import { COMPUTER } from "@shared/deviceNames";
import { crewmateHandoverDir, crewmateTempDir } from "../paths";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import {
  deliverHandoverFile,
  HANDOVER_IN_DIR_NAME,
  handoverFileName,
  keptHandoverFiles,
} from "../tasks/handoverFiles";
import type { CrewCore } from "./crewCore";

type HandoverCalls = Pick<CrewHandover, "deliverHandover" | "outsideFileRefusal" | "handSource">;

export class CrewHandover {
  constructor(
    private readonly core: CrewCore,
    private readonly calls: HandoverCalls,
  ) {}

  /**
   * Delivers one file into a task's hand-over folder on the computer it
   * runs on, verified against `sha256` and 0600, named by it and its own name
   * (`handoverFileName`): a copy here, or the source-file order there.
   * Answers its kept name and its path there.
   */
  async deliverHandover(
    taskId: string,
    path: string,
    name: string,
    sha256: string,
  ): Promise<{ file: string; path: string }> {
    const file = handoverFileName(name, sha256);
    const machine = this.core.facts.machineOf(taskId);
    if (machine === LOCAL_MACHINE_ID)
      return {
        file,
        path: await deliverHandoverFile(
          path,
          join(crewmateTempDir(this.core.options.paths, taskId), HANDOVER_IN_DIR_NAME),
          file,
          sha256,
        ),
      };
    const machines = this.core.options.machines;
    if (!machines?.sourceFile)
      throw new Error("The work computer cannot receive this message’s attachments.");
    return {
      file,
      path: await machines.sourceFile(machine, taskId, file, path, "handover", sha256),
    };
  }

  /**
   * Why a task cannot take a file from outside into its hand-over folder
   * now (docs/integrations.md, "Google"): it is not running, or its
   * computer could not remove the file when it is due.
   */
  outsideFileRefusal(taskId: string): string | undefined {
    const record = this.core.options.tasks.get(taskId);
    if (!record || record.status !== "active")
      return "this task is not running, so it has no hand-over folder to save into.";
    const machine = this.core.facts.machineOf(taskId);
    if (machine === LOCAL_MACHINE_ID) return undefined;
    const machines = this.core.options.machines;
    if (machines?.sourceFile && machines.takesOutsideFiles?.(machine)) return undefined;
    return `update Infinitary on ${machines?.nameOf(machine) ?? `the other ${COMPUTER.one}`} before a file from outside can be saved into this task's folder there.`;
  }

  /**
   * Saves a file from outside, such as a Gmail attachment, into a task's
   * hand-over folder (`IntegrationsServiceOptions.files`): written 0600 in a
   * private folder of its own, delivered verified, and removed here.
   */
  async saveOutsideFile(
    taskId: string,
    name: string,
    bytes: Buffer,
  ): Promise<{ file: string; path: string }> {
    const refusal = this.calls.outsideFileRefusal(taskId);
    if (refusal) throw new Error(refusal);
    const staging = await mkdtemp(join(tmpdir(), "infinitary-outside-"));
    try {
      const path = join(staging, "file");
      await writeFile(path, bytes, { mode: 0o600 });
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return await this.calls.deliverHandover(taskId, path, name, sha256);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  /**
   * The checks of a hand-over, answered at once, and the copy itself, which
   * can take a minute to another computer, as a function to run after: the
   * first mate's steer answers between the two (INF-3060). `copy` tells
   * `arrived` how many files have reached the task so far, so a failure part
   * way can say so.
   */
  async prepareHandFiles(
    fromTask: string,
    toTask: string,
  ): Promise<{ files: number; copy: (arrived?: (count: number) => void) => Promise<string> }> {
    const { from, kept } = await this.calls.handSource(fromTask);
    const to = this.core.options.tasks.resolve(toTask);
    if (!to) throw new Error(`There is no task ${toTask} to hand files to.`);
    const handle = (record: TaskRecord) => record.key || record.id;
    if (to.status !== "active")
      throw new Error(
        `${handle(to)} has not started, so there is no folder to hand files into yet.`,
      );
    const machine = to.deviceId;
    const machines = this.core.options.machines;
    if (machine && !machines?.takesHandover?.(machine))
      throw new Error(
        `${handle(to)} runs on ${machines?.nameOf(machine) ?? `another ${COMPUTER.one}`}, which needs an update to Infinitary before it can take handed files.`,
      );
    return {
      files: kept.length,
      copy: (arrived) => this.copyHandFiles(from, to, kept, arrived),
    };
  }

  /**
   * The task files are handed from, and the files its reports kept; a
   * hand-over to a task that has not started checks these at once (INF-3060).
   */
  async handSource(
    fromTask: string,
  ): Promise<{ from: TaskRecord; kept: Awaited<ReturnType<typeof keptHandoverFiles>> }> {
    const from = this.core.options.tasks.resolve(fromTask);
    if (!from) throw new Error(`There is no task ${fromTask} to hand files from.`);
    const kept = await keptHandoverFiles(crewmateHandoverDir(this.core.options.paths, from.id));
    if (kept.length === 0)
      throw new Error(
        `${from.key || from.id} has no reported files to hand on: its crewmate passes them in report files.`,
      );
    return { from, kept };
  }

  private async copyHandFiles(
    from: TaskRecord,
    to: TaskRecord,
    kept: Awaited<ReturnType<typeof keptHandoverFiles>>,
    arrived?: (count: number) => void,
  ): Promise<string> {
    const handle = (record: TaskRecord) => record.key || record.id;
    const machine = to.deviceId;
    const machines = this.core.options.machines;
    const lines: string[] = [];
    for (const file of kept) {
      const path =
        machine && machines?.sourceFile
          ? await machines.sourceFile(machine, to.id, file.file, file.path, "handover")
          : await deliverHandoverFile(
              file.path,
              join(crewmateTempDir(this.core.options.paths, to.id), HANDOVER_IN_DIR_NAME),
              file.file,
            );
      lines.push(`${path} (${fileSizeWords(file.size)})`);
      arrived?.(lines.length);
    }
    // Only a complete, verified delivery is a receipt; failed copies leave none.
    this.core.options.tasks.capture.recordResultHandoff(from.id, { taskId: to.id });
    // Paths and sizes only: a handed file may hold secrets (the captain's words on INF-992).
    return `Files handed to you from ${handle(from)}, verified byte for byte, in your hand-over folder: ${lines.join(", ")}. They may hold secrets: never print, quote or paste their content anywhere, and read only what your work needs. They are removed when this task closes.`;
  }
}
