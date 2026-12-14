import { createHash, randomUUID } from "node:crypto";
import { type AttachmentRef, sentFilesOf } from "@shared/attachments";
import type { CardNote } from "@shared/cardNotes";
import { TURN_IMAGES_MAX, type TurnImage } from "@shared/cards";
import type { AskedResponsePolicy, ResponsePolicy } from "@shared/crewResponses";
import type { CrewSendResult } from "@shared/crewTranscript";
import { said, saidLine } from "@shared/i18n/said";
import { isTurnReferencedFile, ridingAndMore, type TurnFile } from "@shared/pictureSets";
import { CREWMATE_TAB_VIA, type TASK_CARD_VIA } from "@shared/provenance";
import type { CrewStop } from "@shared/tasks";
import { keepFiles, keepImages } from "../attachments";
import { OrderTooLongError } from "../connection/orderFrame";
import { capWithOverflow, type MessageFile, withPastedFiles } from "../overflow";
import { NotOpenThere } from "../placed/crewMachines";
import type { SecretAskEnded } from "../secrets/asks";
import type { SecretBringEnded } from "../secrets/bring";
import type { EndedUseReceipt } from "../secrets/requests";
import { LOCAL_MACHINE_ID, type ModelSession, type SessionEvent } from "../session/session";
import { withoutOutsideWords } from "../storage/outsideDataScrub";
import type { TaskRecord } from "../storage/taskRecords";
import { entryNote, inputNote } from "../tasks/crewTranscript";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import { handedFold } from "./crewFolds";
import type {
  HandedInput,
  SteerDelivery,
  SteerSource,
  TaskRuntime,
  UnreadSteer,
} from "./crewRuntime";
import { type InterruptSource, inTaskWords } from "./crewRuntime";
import { retiredResumeText } from "./crewSessions";
import { laneOrder } from "./crewTurns";
import {
  briefedFilesLine,
  briefedPicturesLine,
  handedFilesLines,
  pendingFilesLine,
  pendingPicturesLine,
  type ReferencedFile,
  referencedFilesLines,
} from "./handedPictures";
import { isCaptainGuidance } from "./mergeAuthorization";
import {
  HANDOVER_UPDATE_REFUSED,
  handOverFiles,
  handOverMore,
  handoverHost,
  type PictureHandoverHost,
} from "./pictureHandover";
import { noteSend } from "./repairConversations";
import { reviewHandoffOf } from "./reportWakes";
import { describeStatus } from "./settleService";
import { toldInCrewmateTabLine } from "./threadWords";
import {
  CAPTAIN_FILES_MISSING,
  guidanceOf,
  mapGuidance,
  markRefused,
  remarkGuidance,
  renderWake,
  replyWordsSpan,
  type TypedWake,
  type WakeBody,
  withAttachmentsDropped,
  withAttachmentsKept,
  withGuidanceMark,
  withHandedNamed,
} from "./wakes";

/**
 * Steering a crewmate (docs/inbox.md): words from the first mate, the
 * captain's Crewmate tab and the host itself, kept in the task's durable
 * lane and delivered into a running turn or as the next one, and the
 * reach line a task's own computer coming back announces. Shares the
 * crew's state through `CrewCore`.
 */
/** A steer's source once checked: its card reference names a lifecycle. */
type CheckedSteerSource = Omit<
  NonNullable<Parameters<CrewSteer["steerCrewmate"]>[3]>,
  "response"
> & { response?: ResponsePolicy | undefined };

export class CrewSteer {
  /**
   * The lane rows that carry the captain's guidance (`isCaptainGuidance`):
   * a turn that holds one carries his words (`carriesCaptainWords`). Kept in
   * memory, so after a restart a row read again no longer counts and the
   * crewmate asks again.
   */
  private readonly captainRows = new Set<number>();

  /**
   * A task's hand-overs of files still crossing (INF-3060), the last of
   * them: its lane is held until it ends (`handingOver`), so every message
   * recorded on it meanwhile is read after the files, in the order sent.
   */
  private readonly handing = new Map<string, Promise<void>>();

  /** Lane rows a native steer carries that the session has not accepted yet. */
  private readonly steeringRows = new Set<number>();

  constructor(private readonly core: CrewCore) {}

  /** Whether the turn running now holds a steer with the captain's words (his own, or the first mate's on his turn). */
  carriesCaptainWords(task: TaskRuntime): boolean {
    return task.turn.rows.some((id) => this.captainRows.has(id));
  }

  /**
   * The captain's approval started a use its crewmate was told waits on the captain
   * (docs/secrets.md, "Trusted controller"): it hears once, through the same durable
   * lane as the use's end, which it is always recorded before.
   */
  secretsUseStarted(taskId: string, request: string): void {
    const once = `secrets-use-started:${request}`;
    if (this.core.options.inbox.woken(taskId, once)) return;
    this.core.options.tasks.turns.endIdle(taskId);
    void this.steerInternal(
      taskId,
      { facts: { kind: "secrets-use-started", request }, once },
      { actor: "supervisor", via: "supervision", decision: null, cardId: null },
    ).catch(() => {
      console.warn("[crew] Secrets start's steer not delivered.");
    });
  }

  /** Metadata-only completion, delivered once through the task's existing durable lane. */
  secretsUseEnded(taskId: string, receipt: EndedUseReceipt, restarted = false): void {
    const once = `secrets-use-ended:${receipt.request}`;
    if (this.core.options.inbox.woken(taskId, once)) return;
    this.core.options.tasks.turns.endIdle(taskId);
    void this.steerInternal(
      taskId,
      { facts: { kind: "secrets-use-ended", receipt, ...(restarted ? { restarted } : {}) }, once },
      { actor: "supervisor", via: "supervision", decision: null, cardId: null },
    ).catch(() => {
      // The durable receipt remains readable; the existing ladder handles an absent conversation.
      console.warn("[crew] Secrets result's steer not delivered.");
    });
  }

  /**
   * An ask to keep a secret ended (docs/secrets.md, "Asking to keep a
   * secret"): its asker hears once, metadata only. A task's crewmate through
   * its lane, the first mate (no task) as a wake on its next turn.
   */
  secretsAskEnded(taskId: string | null, ended: SecretAskEnded): void {
    const once = `secrets-ask-ended:${taskId ?? "firstmate"}:${ended.ask}:${this.core.now()}`;
    const wake = { facts: { kind: "secrets-ask-ended" as const, ended }, once };
    if (!taskId) {
      this.core.hooks().notifyOp(wake, "agent");
      return;
    }
    if (this.core.options.inbox.woken(taskId, once)) return;
    this.core.options.tasks.turns.endIdle(taskId);
    void this.steerInternal(taskId, wake, {
      actor: "supervisor",
      via: "supervision",
      decision: null,
      cardId: null,
    }).catch(() => {
      console.warn("[crew] Secrets ask's steer not delivered.");
    });
  }

  /**
   * A task's running heavy run stayed quiet while others waited in its line
   * (docs/heavy-runs.md, "A quiet run"): its crewmate hears once per run,
   * through the task's durable lane.
   */
  heavyRunQuiet(taskId: string, wake: TypedWake): void {
    if (wake.once && this.core.options.inbox.woken(taskId, wake.once)) return;
    this.core.options.tasks.turns.endIdle(taskId);
    void this.steerInternal(taskId, wake, {
      actor: "supervisor",
      via: "supervision",
      decision: null,
      cardId: null,
    }).catch(() => {
      console.warn("[crew] A quiet heavy run's steer not delivered.");
    });
  }

  /**
   * A bring from another tool ended (docs/secrets.md, "Bringing secrets from
   * another tool"): its task's crewmate hears once, names, references and
   * outcomes, never a value.
   */
  secretsBringEnded(taskId: string, ended: SecretBringEnded): void {
    const once = `secrets-bring-ended:${taskId}:${ended.bring}:${this.core.now()}`;
    if (this.core.options.inbox.woken(taskId, once)) return;
    this.core.options.tasks.turns.endIdle(taskId);
    void this.steerInternal(
      taskId,
      { facts: { kind: "secrets-bring-ended", ended }, once },
      { actor: "supervisor", via: "supervision", decision: null, cardId: null },
    ).catch(() => {
      console.warn("[crew] Secrets bring's steer not delivered.");
    });
  }

  /**
   * Something sent reached a crewmate (INF-759): words entered its turn,
   * its turn was stopped, its task closed under it or was edited. One push
   * says so, and the center draws its spark out to the crewmate then. Only
   * a crewmate on the ring has a place for it.
   */
  announceReach(taskId: string): void {
    const record = this.core.options.tasks.get(taskId);
    if (record?.kind !== "work" || record.status !== "active") return;
    this.core.options.broadcastEvent({
      type: "task_event",
      taskId,
      key: record.key,
      kind: "reached",
      text: "",
      at: this.core.now(),
      feed: false,
      reached: true,
    });
  }

  async steerCrewmate(
    taskId: string,
    message: WakeBody,
    actor: "firstmate" | "captain" = "firstmate",
    source: {
      via?: "tool" | "card" | "thread" | typeof TASK_CARD_VIA | typeof CREWMATE_TAB_VIA;
      decision?: string | null;
      cardId?: string | null;
      /** The panel the captain moved it from, by its title. */
      panel?: string;
      /** The Firstmate steers in a turn that carries the captain's own words. */
      captainWords?: boolean;
      images?: TurnImage[];
      /** The message's own copies of `images`, kept when it was accepted. */
      attachments?: AttachmentRef[];
      /** The text files the captain sent with it, pasted or dropped. */
      files?: readonly MessageFile[];
      /** Non-text or >5 MB kept files and file references attached to the message. */
      attachedFiles?: readonly MessageFile[];
      /** The captain's messages a first mate steer names, which its record accepts on the task. */
      asks?: readonly string[];
      /** How many of those messages' pictures were left out because their saved copy could not be read. */
      gone?: number;
      /** First mate tool messages expect answers; host/captain steers do not. */
      response?: AskedResponsePolicy;
      /**
       * The first mate's tool answers once the message is recorded and
       * delivers it behind that answer (INF-3060): `recorded-sending`.
       */
      behind?: boolean;
    } = {},
  ): Promise<SteerDelivery> {
    const checked = this.checkSteer(taskId, actor, source);
    // A message after one still waiting on its files is recorded now and read after it, in the
    // order sent: a captain's later line steered into the turn first would carry a newer guidance
    // mark the crewmate could declare before reading the earlier reply's.
    if (this.handingOver(taskId)) {
      await this.sendSteer(taskId, message, actor, checked, true);
      return "after-files";
    }
    return this.sendSteer(taskId, message, actor, checked);
  }

  /** Whether lane row `id` rides a native steer the session has not accepted yet. */
  steering(id: number): boolean {
    return this.steeringRows.has(id);
  }

  /** Whether a hand-over of files to the task is still crossing, which holds its lane. */
  handingOver(taskId: string): boolean {
    return this.handing.has(taskId);
  }

  private sendSteer(
    taskId: string,
    message: WakeBody,
    actor: "firstmate" | "captain",
    source: CheckedSteerSource,
    held = false,
    /** Hears the lane row a held message was recorded on. */
    onHeld?: (inboxId: number) => void,
  ): Promise<SteerDelivery> {
    // A steer answers a lane stuck at its provider: what it kept goes again
    // with the new words (docs/inbox.md, "Stuck at its provider").
    this.core.options.inbox.unstick(taskId);
    const steer: SteerSource = {
      actor,
      via: source.via ?? "tool",
      decision: source.decision ?? null,
      cardId: source.cardId ?? null,
      ...(source.panel ? { panel: source.panel } : {}),
      ...(source.captainWords ? { captainWords: true } : {}),
      ...(source.files?.length ? { files: sentFilesOf(source.files) } : {}),
      ...(source.asks?.length
        ? { named: { asks: source.asks, ...(source.gone ? { gone: source.gone } : {}) } }
        : {}),
    };
    return this.steerInternal(
      taskId,
      message,
      steer,
      source.images,
      source.attachments,
      source.response,
      source.behind,
      held,
      onHeld,
      source.attachedFiles,
    );
  }

  /**
   * The refusals a steer answers before anything is recorded or copied;
   * answers the source with its card reference in the card's lifecycle.
   */
  private checkSteer(
    taskId: string,
    actor: "firstmate" | "captain",
    source: NonNullable<Parameters<CrewSteer["steerCrewmate"]>[3]>,
  ): CheckedSteerSource {
    const record = this.core.options.tasks.get(taskId);
    if (source.response && actor !== "firstmate")
      throw new Error("Only a first mate message creates or cancels its response expectations.");
    if (
      source.response?.mode === "expected" &&
      record?.deviceId &&
      !this.core.options.machines?.takesResponses?.(record.deviceId)
    )
      throw new Error(
        "Update Infinitary on the work computer before requesting a tracked response. Nothing was sent.",
      );
    for (const id of source.response?.cancel ?? []) {
      const request = this.core.options.inbox.responseRequest(id);
      if (request?.state === "answered")
        throw new Error("An answered request cannot be cancelled. Nothing was sent.");
      if (request?.targetTask !== taskId)
        throw new Error(`Response request ${id} does not belong to this task. Nothing was sent.`);
    }
    // Checked before the lane changes, so a refused steer leaves waiting messages as they were.
    const pictures = this.destinationRefusal(taskId, source);
    if (pictures) throw new Error(pictures);
    if (!source.response) return { ...source, response: undefined };
    const { card, ...response } = source.response;
    return {
      ...source,
      response: card
        ? { ...response, card: this.core.reportIntake.checkResponseCard(card, "response_context") }
        : response,
    };
  }

  /**
   * A hand-over ended: its lane goes on, and what waited on it is read now
   * as any message on the lane is - by the idle crewmate, steered into the
   * turn running, or by the crewmate resumed for it (`sweepTaskLane`). A
   * started task in the backlog is resumed for it as for any first mate
   * message, reading only what a send let through (`CrewFacts.admit`). A
   * task that has not started reads it after its brief.
   */
  private handOverEnded(taskId: string, crossing: Promise<void>): void {
    if (this.handing.get(taskId) !== crossing) return;
    this.handing.delete(taskId);
    if (this.core.disposed()) return;
    const task = this.core.tasks.get(taskId);
    if (task?.session && !task.turn.closing && !task.turn.busy) {
      this.core.turns.deliverPendingToTask(task);
      return;
    }
    const record = this.core.options.tasks.get(taskId);
    if (
      !task?.session &&
      record &&
      this.core.facts.inBacklog(taskId) &&
      TaskService.isResumable(record) &&
      record.sessionFile &&
      !this.core.facts.laneHeld(taskId)
    ) {
      void this.core.sessions
        .resumeTask(taskId)
        .then((resumed) => this.core.turns.deliverPendingToTask(resumed))
        .catch(() => {
          // The rows are durable; the next first mate message or Start delivers them.
        });
      return;
    }
    void this.core.watch.sweepTaskLane(taskId, this.core.now());
  }

  /**
   * A task that has not started but will - its start runs behind the first
   * mate's answer, it starts by itself once its wait ends, or its start
   * failed and it waits open for update_task start_now - takes a message on
   * its lane, which its crewmate reads right after its brief (INF-3060).
   */
  private waitsToStart(record: TaskRecord): boolean {
    if (record.kind !== "work" || TaskService.isClosed(record)) return false;
    if (this.core.starts.startingBehind(record.id)) return true;
    return (
      record.status === "open" &&
      (record.startPolicy === "when-ready" || record.startNotice != null)
    );
  }

  /**
   * A task whose start has claimed it while its crewmate's conversation is
   * still opening (INF-7858): it has no crewmate to steer and no
   * conversation to resume, but its brief is moments away, so a message
   * waits on its lane like one to a task that waits to start. A start that
   * fails leaves it open for its retry, the lane kept; one cut short by a
   * quit is returned at the next launch (`releaseUnstartedDispatches`).
   * Kept apart from `waitsToStart`, whose hand-over waits on `nextStart`,
   * which a start not run by `dispatchQueuedTask` or `runBehind` never
   * ends.
   */
  private opensNow(record: TaskRecord): boolean {
    return (
      record.kind === "work" &&
      record.status === "active" &&
      record.activity === "starting" &&
      !record.sessionFile
    );
  }

  /**
   * Why a task with no crewmate running cannot be told anything now, or
   * undefined when a message to it is kept: on its lane while it waits to
   * start (`waitsToStart`) or its conversation opens (`opensNow`), or by
   * resuming its idle crewmate.
   */
  private steerRefusal(taskId: string, actor: SteerSource["actor"]): string | undefined {
    const task = this.core.tasks.get(taskId);
    if (task?.session && !task.turn.closing) return undefined;
    const record = this.core.options.tasks.get(taskId);
    if (!record) return `Unknown task "${taskId}". Check crew_status for live task ids.`;
    if (actor !== "supervisor" && (this.waitsToStart(record) || this.opensNow(record)))
      return undefined;
    if (!TaskService.isResumable(record))
      return `Task ${taskId} is ${describeStatus(record)} and no longer steerable. ${record.status === "dropped" ? "On the captain’s request, use update_task start_again to create a replacement." : "Spawn a follow-up crewmate instead."}`;
    if (!record.sessionFile)
      return `Task ${taskId} has no session to resume. Spawn a follow-up instead.`;
    const retired = this.core.sessions.retiredProviderOf(taskId);
    if (retired) return retiredResumeText(taskId, retired);
    return undefined;
  }

  /**
   * The first mate's steer with files_from (INF-3060): the steer's and the
   * hand-over's checks answer now, and the message is recorded on the
   * task's lane now, after a line about the files, so a quit loses
   * neither. The lane is held while the copy, which can take a minute to
   * another computer, goes on behind the tool's answer; the line then says
   * where the files are, and the crewmate reads it and every message
   * behind it. A task that has not started - its start runs behind an
   * earlier answer, it waits for its turn, or its start failed and it waits
   * open for its retry - takes the files once it has started. A hand-over that fails leaves the line
   * saying the files did not arrive, and the first mate hears so in one
   * [fm-op].
   */
  async steerAfterFiles(
    fromTask: string,
    taskId: string,
    message: string,
    source: Parameters<CrewSteer["steerCrewmate"]>[3] = {},
  ): Promise<void> {
    const checked = this.checkSteer(taskId, "firstmate", source);
    const refused = this.steerRefusal(taskId, "firstmate");
    if (refused) throw new Error(refused);
    // What only the source task decides answers now, even while the target
    // waits to start; its folder is there only once it has started.
    const { from } = await this.core.sessions.handSource(fromTask);
    const fromHandle = from.key || from.id;
    const target = this.core.options.tasks.get(taskId);
    const ready =
      target && this.waitsToStart(target)
        ? undefined
        : await this.core.sessions.prepareHandFiles(from.id, taskId);
    // The task may have been placed while the files were prepared: checked again before the lane changes.
    const placedMeanwhile = this.destinationRefusal(taskId, checked);
    if (placedMeanwhile) throw new Error(placedMeanwhile);
    let files: number | undefined = ready?.files;
    let arrived = 0;
    let resolveLine: (inboxId: number) => void = () => {};
    const line = new Promise<number>((resolve) => {
      resolveLine = resolve;
    });
    const before = this.handing.get(taskId) ?? Promise.resolve();
    const crossing = before.then(async () => {
      const lineId = await line;
      // The message was refused as it was recorded: nothing to hand on.
      if (lineId < 0) return;
      try {
        // A start that fails leaves the task open for its retry, which the
        // files wait for too.
        for (
          let record = this.core.options.tasks.get(taskId);
          !ready && record && this.waitsToStart(record) && !this.core.disposed();
          record = this.core.options.tasks.get(taskId)
        )
          await this.core.starts.nextStart(taskId);
        const handover = ready ?? (await this.core.sessions.prepareHandFiles(from.id, taskId));
        files = handover.files;
        const handed = await handover.copy((count) => {
          arrived = count;
        });
        // The line was held with the lane, so no turn has it yet.
        if (!this.core.options.inbox.revise(lineId, handed))
          this.core.options.inbox.enqueue(taskId, handed);
      } catch (caught) {
        const record = this.core.options.tasks.resolve(taskId);
        this.core.hooks().notifyOp(
          {
            facts: {
              kind: "handover-failed",
              task: { id: record?.id ?? taskId, title: record?.title ?? taskId },
              from: fromHandle,
              error: caught instanceof Error ? caught.message : String(caught),
              arrived,
              ...(files !== undefined ? { files } : {}),
            },
          },
          "agent",
          record?.id ?? taskId,
        );
      }
    });
    // Held from here: nothing recorded on the lane is read before the files.
    this.handing.set(taskId, crossing);
    void crossing.then(() => this.handOverEnded(taskId, crossing));
    // Until the files arrive, the line says what is true if they never do.
    const lineId = this.core.options.inbox.enqueue(taskId, handoverMissingLine(fromHandle));
    try {
      await this.sendSteer(taskId, message, "firstmate", checked, true);
    } catch (caught) {
      this.core.options.inbox.withdraw([lineId]);
      resolveLine(-1);
      throw caught;
    }
    resolveLine(lineId);
  }

  /**
   * `body` is the guidance as its lane stores it: the words given, or a
   * typed wake (the ladder's nudge) that renders to the words the crewmate
   * is steered with and the timeline records.
   */
  steerInternal(
    taskId: string,
    body: WakeBody,
    given: SteerSource,
    images?: TurnImage[],
    attachments?: readonly AttachmentRef[],
    response?: ResponsePolicy,
    behind = false,
    /**
     * Recorded on the lane and kept there while a hand-over of files before
     * it crosses (`handingOver`), which delivers it when it ends.
     */
    held = false,
    onHeld?: (inboxId: number) => void,
    attachedFiles?: readonly MessageFile[],
  ): Promise<SteerDelivery> {
    // Rendered in the words the task's conversation names the app's tools in.
    return inTaskWords(this.core.tasks.get(taskId), () =>
      this.steerInWords(
        taskId,
        body,
        given,
        images,
        attachments,
        response,
        behind,
        held,
        onHeld,
        attachedFiles,
      ),
    );
  }

  private async steerInWords(
    taskId: string,
    body: WakeBody,
    given: SteerSource,
    images: TurnImage[] | undefined,
    attachments: readonly AttachmentRef[] | undefined,
    response: ResponsePolicy | undefined,
    behind: boolean,
    held: boolean,
    onHeld: ((inboxId: number) => void) | undefined,
    attachedFiles: readonly MessageFile[] | undefined,
  ): Promise<SteerDelivery> {
    // Behind a hand-over still crossing, every steer is recorded now and read after it.
    const holds = held || this.handingOver(taskId);
    const { riding, more } = ridingAndMore(attachments ?? []);
    const keptFiles = attachedFiles?.filter((file) => file.kind === "file") ?? [];
    const referencedFiles =
      attachedFiles?.filter(
        (file): file is Extract<MessageFile, { kind: "reference" }> => file.kind === "reference",
      ) ?? [];
    // Pictures whose saved copy could not be read go unsent, said on the row as not arrived.
    const gone = given.named?.gone ?? 0;
    const taskMachine = this.core.facts.machineOf(taskId);
    if (more.length === 0 && keptFiles.length === 0) {
      const split =
        riding.length || gone || referencedFiles.length
          ? {
              riding,
              ...(gone ? { pending: gone } : {}),
              ...(referencedFiles.length ? { referencedFiles, taskMachine } : {}),
            }
          : undefined;
      return this.steerRecorded(
        taskId,
        body,
        given,
        images,
        response,
        behind,
        holds,
        split,
        attachments,
        onHeld && ((id) => onHeld(id)),
      );
    }
    // A first mate steer's messages are the task's once it is recorded, so a task that has not
    // been placed for its start, whose computer is not known, gets the rest from its brief there.
    // Deciding and recording run in one step, with no wait a start could take its turn in.
    if (given.named && this.unplaced(taskId))
      return this.steerRecorded(
        taskId,
        body,
        given,
        images,
        response,
        behind,
        holds,
        {
          riding,
          ...(more.length ? { briefed: more.length } : {}),
          ...(gone ? { pending: gone } : {}),
          ...(keptFiles.length ? { briefedFiles: keptFiles.length } : {}),
        },
        attachments,
        onHeld && ((id) => onHeld(id)),
      );
    const refused =
      this.pictureSetRefusal(taskId, attachments?.length ?? 0) ??
      (keptFiles.length > 0 && !this.pictureHost(taskId).receives
        ? HANDOVER_UPDATE_REFUSED
        : undefined);
    if (refused) throw new Error(refused);
    // Past the first few, a steer's pictures and attached files cross into the task's folder
    // through one hand-over path for home and work computers alike: the steer is recorded now,
    // with its place on the lane and any guidance mark, and the lane is held until they arrive.
    let row: { id: number; body: WakeBody } | undefined;
    const recorded = this.steerRecorded(
      taskId,
      body,
      given,
      images,
      response,
      behind,
      true,
      {
        riding,
        ...(more.length + gone ? { pending: more.length + gone } : {}),
        ...(keptFiles.length ? { pendingFiles: keptFiles.length } : {}),
        ...(referencedFiles.length ? { referencedFiles, taskMachine } : {}),
      },
      attachments,
      (id, durable) => {
        row = { id, body: durable };
        onHeld?.(id);
      },
    );
    // Recording runs to its end before its first wait, so `row` is set unless it was refused.
    const kept = row;
    if (!kept) return recorded;
    const before = this.handing.get(taskId) ?? Promise.resolve();
    const host = this.pictureHost(taskId);
    // An accepted steer stays accepted: a copy that does not arrive is counted/named on its row
    // and the words and every copy that did arrive still go.
    const copied = Promise.all([
      more.length > 0
        ? handOverMore(host, more).catch(() => ({ handed: [], missing: more.length }))
        : Promise.resolve({ handed: [], missing: 0 }),
      keptFiles.length > 0
        ? handOverFiles(host, keptFiles).catch(() => ({
            handed: [],
            missing: keptFiles.map((file) => ({ name: file.name, bytes: file.bytes })),
          }))
        : Promise.resolve({ handed: [], missing: [] }),
    ]).then(([pics, files]) => {
      this.core.options.inbox.revise(
        kept.id,
        withHandedNamed(kept.body, pics.handed, pics.missing + gone, {
          handedFiles: files.handed,
          missingFiles: files.missing,
        }),
      );
      if (pics.missing + gone) this.tellPicturesMissing(taskId, pics.missing + gone);
    });
    const crossing = Promise.all([before, copied.catch(() => undefined)]).then(() => undefined);
    this.handing.set(taskId, crossing);
    void crossing.then(() => this.handOverEnded(taskId, crossing));
    if (!behind) await copied.catch(() => undefined);
    return recorded;
  }

  /**
   * The feed's one line when some of an accepted steer's pictures did not reach its task's folder.
   * It says the message is kept, not read: the lane may still hold it.
   */
  private tellPicturesMissing(taskId: string, missing: number): void {
    const crewmate =
      this.core.tasks.get(taskId)?.crewmate || this.core.options.tasks.get(taskId)?.key || taskId;
    this.core.options.broadcastEvent({
      type: "firstmate_note",
      ...saidLine(said("crewmatePicturesMissing", { crewmate, count: missing })),
      taskId,
    });
  }

  /** A steer recorded on the task's lane, its pictures past those that ride counted on its row as still crossing. */
  private async steerRecorded(
    taskId: string,
    body: WakeBody,
    given: SteerSource,
    images: TurnImage[] | undefined,
    response: ResponsePolicy | undefined,
    behind: boolean,
    held: boolean,
    split:
      | {
          riding: AttachmentRef[];
          pending?: number;
          briefed?: number;
          pendingFiles?: number;
          briefedFiles?: number;
          referencedFiles?: readonly ReferencedFile[];
          taskMachine?: string;
        }
      | undefined,
    attachments: readonly AttachmentRef[] | undefined,
    onRecorded?: (inboxId: number, durable: WakeBody) => void,
  ): Promise<SteerDelivery> {
    let message = renderWake(body);
    // A reply the captain typed under a card: the record reads the captain's words in the message.
    const words = replyWordsSpan(body);
    const captainText =
      given.actor === "captain" &&
      typeof body !== "string" &&
      body.facts.kind === "crewmate-tab-line"
        ? body.facts.captainText
        : undefined;
    const filesBlock =
      typeof body !== "string" &&
      (body.facts.kind === "crewmate-tab-line" || body.facts.kind === "thread-reply")
        ? body.facts.files
        : undefined;
    const handoff = typeof body !== "string" ? reviewHandoffOf(body.facts) : undefined;
    const source: SteerSource = {
      ...given,
      ...(words ? { words } : {}),
      ...(handoff ? { handoff } : {}),
      ...(captainText !== undefined ? { captainText } : {}),
      ...(attachments?.length ? { pictures: attachments } : {}),
      ...(filesBlock ? { filesBlock } : {}),
    };
    const reviewBuilder = this.core.reviewBuilderOf(this.core.options.tasks.get(taskId));
    const hasImages = Boolean(images?.length);
    const withPictures = (guidance: WakeBody): WakeBody =>
      split &&
      (split.riding.length ||
        split.pending ||
        split.briefed ||
        split.pendingFiles ||
        split.briefedFiles ||
        split.referencedFiles?.length)
        ? withAttachmentsKept(guidance, split.riding, split.pending, split.briefed, {
            ...(split.pendingFiles ? { pendingFiles: split.pendingFiles } : {}),
            ...(split.briefedFiles ? { briefedFiles: split.briefedFiles } : {}),
            ...(split.referencedFiles?.length
              ? {
                  referencedFiles: split.referencedFiles,
                  ...(split.taskMachine ? { taskMachine: split.taskMachine } : {}),
                }
              : {}),
          })
        : hasImages
          ? withAttachmentsDropped(guidance)
          : guidance;
    let durable = withPictures(body);
    // What its row says about pictures and files that did not ride, for a steer sent straight into
    // a turn; words rendered from the row itself, as a response's wrapper is, already carry it.
    let notice = `${split?.pending ? `\n\n${pendingPicturesLine(split.pending)}` : ""}${
      split?.briefed ? `\n\n${briefedPicturesLine(split.briefed)}` : ""
    }${split?.pendingFiles ? `\n\n${pendingFilesLine(split.pendingFiles)}` : ""}${
      split?.briefedFiles ? `\n\n${briefedFilesLine(split.briefedFiles)}` : ""
    }${
      split?.referencedFiles?.length
        ? `\n\n${referencedFilesLines(split.referencedFiles, split.taskMachine)}`
        : ""
    }`;
    const liveImages = hasImages ? images?.slice(0, TURN_IMAGES_MAX) : undefined;
    // The captain's guidance while his kept merge approval stands takes its
    // mark as its row is recorded, and the mark rides the message, so the
    // crewmate can declare only guidance it read (FI3-662).
    const guidance = isCaptainGuidance(given, body);
    // The host's own steer - a timed wait's end, a closed dependency, a
    // check's result - waits on a started task's lane in the backlog.
    const sentByHost = given.actor === "supervisor";
    // A change its crew stopped hears no review handoff until a recorded start, the captain's
    // choice on its reviewer's card among them (#357): such a send waits as the host's does.
    const waits =
      sentByHost ||
      this.core.facts.stopHolds(taskId, typeof body === "string" ? undefined : body.facts);
    let recovered = false;
    const enqueue = (): number => {
      if (this.core.restarts.observing(taskId)) {
        this.core.restarts.recordRestartOutcome(
          taskId,
          "stopped",
          "new guidance arrived before automatic recovery was confirmed",
        );
        this.core.restarts.forget(taskId);
      }
      // The mark, the rows put back and the row recorded commit together, so a stop between them
      // leaves no mark without its row and no row without its hold.
      const id = this.core.options.inbox.transaction(() => {
        // The first mate's message to a task whose lane set aside the captain's marked guidance
        // puts those rows back ahead of it (`KeptApproval.resendStranded`). Each row put back
        // then names this message's row among those it leads, which wait until the crewmate
        // reads it (`CrewFacts.deliverableRows`).
        const putBack: number[] = [];
        // The messages' pictures join the task in the transaction that writes
        // the steer's row, so a write that fails leaves them off it.
        if (given.named) this.core.options.tasks.capture.acceptAsks(taskId, given.named.asks);
        // The requests this message cancels are gone before the rows it puts back are weighed:
        // their block no longer rides a prompt beside those rows (`CrewFacts.guidanceUnfit`).
        for (const id of response?.cancel ?? []) this.core.options.inbox.cancelResponse(id);
        if (given.actor === "firstmate") {
          this.core.settling.approvals.resendStranded(taskId, (row, mark, scope) => {
            const kept = this.core.options.inbox.get(row);
            if (!kept?.facts) return "gone";
            // A row its task's link refused stays set aside, and holding, until it would fit:
            // sent there unchanged it is only refused again (`CrewFacts.guidanceUnfit`).
            if (this.core.facts.guidanceUnfit(taskId, row, { mark, scope }) !== undefined)
              return kept.escalatedAt !== null ? "kept" : "gone";
            // Its link's count can still grow past that weight before it goes, so the row keeps
            // its refusal, marked tried: refused again, it is set aside at once
            // (`CrewWatch.releaseTooLong`).
            const refused = guidanceOf(kept.facts)?.refused;
            const back = this.core.options.inbox.putBack(row, {
              facts: markRefused(
                remarkGuidance(kept.facts, mark, scope),
                refused && { bytes: refused.bytes, tried: true },
              ),
              ...(kept.ways ? { ways: kept.ways } : {}),
            });
            if (back) {
              this.captainRows.add(row);
              putBack.push(row);
            }
            recovered ||= back;
            return back ? "back" : "gone";
          });
          // A message these rows led when they went back before, still waiting, takes a mark
          // after theirs, so a declaration through their marks never passes it unread.
          const led = new Set(
            putBack.flatMap(
              (row) => guidanceOf(this.core.options.inbox.get(row)?.facts)?.leads ?? [],
            ),
          );
          for (const row of [...led].sort((a, b) => a - b)) {
            const waiting = this.core.options.inbox.get(row);
            const marked = guidanceOf(waiting?.facts);
            if (!waiting?.facts || !marked || waiting.deliveredAt !== null) continue;
            if (waiting.escalatedAt !== null) continue;
            const mark = this.core.settling.approvals.holdForGuidance(taskId, marked);
            if (mark === undefined) continue;
            this.core.options.inbox.revise(row, {
              facts: remarkGuidance(waiting.facts, mark, marked.scope, marked.leads),
              ...(waiting.ways ? { ways: waiting.ways } : {}),
            });
          }
        }
        const recorded = recordMessage();
        for (const row of putBack) {
          const kept = this.core.options.inbox.get(row);
          const marked = guidanceOf(kept?.facts);
          if (!kept?.facts || !marked) continue;
          this.core.options.inbox.revise(row, {
            facts: remarkGuidance(kept.facts, marked.mark, marked.scope, [
              ...(marked.leads ?? []),
              recorded,
            ]),
            ...(kept.ways ? { ways: kept.ways } : {}),
          });
        }
        return recorded;
      });
      if (guidance) this.captainRows.add(id);
      // A host steer to a task in the backlog waits there; any other send takes its turn.
      if (!(waits && this.core.facts.inBacklog(taskId))) this.core.facts.admit(taskId, id);
      onRecorded?.(id, durable);
      return id;
    };
    const recordMessage = (): number => {
      const mark = guidance ? this.core.settling.approvals.holdForGuidance(taskId) : undefined;
      if (mark !== undefined) {
        const approval = this.core.options.tasks.get(taskId)?.delivery?.mergeAuthorization;
        const marked = withGuidanceMark(body, mark, approval?.guidance?.scope, approval?.issuer);
        message = renderWake(marked);
        durable = withPictures(marked);
      }
      if (response?.cancel?.length) {
        durable = {
          facts: {
            kind: "responses-cancelled",
            requests: response.cancel,
            guidance: typeof durable === "string" ? durable : durable.facts,
          },
          ...(typeof durable !== "string" && durable.ways ? { ways: durable.ways } : {}),
        };
        message = renderWake(durable);
        notice = "";
      }
      if (response?.mode !== "expected") return this.enqueueSteer(taskId, durable);
      const requested = this.core.options.inbox.requestResponse(
        taskId,
        renderWake(body),
        {
          session: response.sourceSession,
          message: given.decision,
          card: response.card,
          targetSession:
            this.core.tasks.get(taskId)?.session?.recordPath() ??
            this.core.options.tasks.get(taskId)?.sessionFile,
        },
        durable,
      );
      // A request asked for a captain's message ties that message to it.
      for (const ask of response.ask ? [response.ask, ...(response.alsoAsks ?? [])] : [])
        this.core.options.tasks.capture.tieRequest(ask, taskId, requested.request.id);
      durable = requested.body;
      message = renderWake(durable);
      notice = "";
      return requested.inboxId;
    };
    const task = this.core.tasks.get(taskId);
    // With no conversation open on a task whose approved builder rested, the captain's words ask
    // for the builder and the first mate's for the one that worked last (`repairLane.ts`), on
    // every path that keeps them for its next open.
    const sender = given.actor === "supervisor" ? "host" : given.actor;
    if (held) {
      if (!task?.session || task.turn.closing) {
        const refused = this.steerRefusal(taskId, given.actor);
        if (refused) throw new Error(refused);
      }
      noteSend(this.core, taskId, sender);
      const id = enqueue();
      this.recordSteer(taskId, message, source, "recorded-held", id);
      return "recorded-held";
    }
    if (task?.session && !task.turn.closing) {
      // A crew's own stop leaves its turn running in the backlog (#357): the
      // host's news and every review handoff wait for the recorded start.
      if (task.turn.busy && waits && this.core.facts.inBacklog(taskId)) {
        const kept = enqueue();
        this.recordSteer(taskId, message, source, "recorded-held", kept);
        if (sentByHost) this.tellBacklogNews(taskId, message);
        return "recorded-held";
      }
      if (task.turn.busy && !task.turn.running) {
        const id = enqueue();
        task.queuedSteers.push({ inboxId: id, since: this.core.now() });
        this.recordSteer(taskId, message, source, "queued-next-turn", id);
        return "queued-next-turn";
      }
      if (task.turn.busy) {
        // Its computer is out of reach, or this one is being updated: kept
        // on the lane, and steered into the turn once it is back and caught
        // up, or served by the turn that carries it on.
        if (this.core.facts.outOfReach(taskId) || this.core.updates.heldForUpdate(taskId)) {
          const held = enqueue();
          this.recordSteer(taskId, message, source, "recorded-held", held);
          return "recorded-held";
        }
        if (reviewBuilder || task.session.controlProfile.steer === "followup-queue") {
          const queued = enqueue();
          task.queuedSteers.push({ inboxId: queued, since: this.core.now() });
          this.recordSteer(taskId, message, source, "queued-next-turn", queued);
          return "queued-next-turn";
        }
        // Older rows still due on the lane, such as those one model request's pictures left for
        // the next, go first: this one waits behind them, and the lane's sweep steers them in order.
        if (this.core.facts.deliverableRows(taskId, this.core.now()).length > 0) {
          const behindRows = enqueue();
          task.queuedSteers.push({ inboxId: behindRows, since: this.core.now() });
          this.recordSteer(taskId, message, source, "queued-next-turn", behindRows);
          void this.core.watch.sweepTaskLane(taskId, this.core.now());
          return "queued-next-turn";
        }
        const id = enqueue();
        if (recovered || this.core.facts.markedBehind(taskId, id)) {
          // An older guidance mark the conversation has not taken - one waiting out a retry, still
          // crossing, or just put back on the lane by this message - is read first: the sweep
          // steers this after it, in order.
          this.recordSteer(taskId, message, source, "recorded-retrying", id);
          void this.core.watch.sweepTaskLane(taskId, this.core.now());
          return "recorded-retrying";
        }
        this.core.options.inbox.markDelivered([id]);
        this.announceReach(taskId);
        // Handled when the turn it landed in ends: ack rides turnComplete.
        const steered = this.steerIntoTurn(task, task.session, message + notice, [id], liveImages)
          .then((): SteerDelivery => {
            this.recordSteer(taskId, message, source, "mid-turn", id);
            this.noteRead(task, [id]);
            return "mid-turn";
          })
          .catch((caught: unknown): SteerDelivery => {
            // A conversation that did not open there again: it goes back unspent.
            if (caught instanceof NotOpenThere) this.core.options.inbox.reparkUndelivered([id]);
            else if (caught instanceof OrderTooLongError)
              this.core.watch.releaseTooLong([id], caught);
            else this.core.options.inbox.release([id]);
            this.recordSteer(taskId, message, source, "recorded-retrying", id);
            return "recorded-retrying";
          });
        if (!behind) return steered;
        void steered;
        return "recorded-sending";
      }
      const pending = enqueue();
      if (this.core.facts.laneHeld(taskId) || (waits && this.core.facts.inBacklog(taskId))) {
        // Kept on the lane until the account serves again, or the task leaves the backlog.
        this.recordSteer(taskId, message, source, "recorded-held", pending);
        if (sentByHost) this.tellBacklogNews(taskId, message);
        return "recorded-held";
      }
      this.recordSteer(taskId, message, source, "mid-turn", pending);
      this.core.turns.deliverPendingToTask(task);
      return "mid-turn";
    }
    const refused = this.steerRefusal(taskId, given.actor);
    const record = this.core.options.tasks.get(taskId);
    if (refused || !record) throw new Error(refused);
    noteSend(this.core, taskId, sender);
    if (given.actor !== "supervisor" && (this.waitsToStart(record) || this.opensNow(record))) {
      const queued = enqueue();
      this.recordSteer(taskId, message, source, "recorded-queued", queued);
      return "recorded-queued";
    }
    const resumeId = enqueue();
    if (this.core.facts.laneHeld(taskId) || (waits && this.core.facts.inBacklog(taskId))) {
      this.recordSteer(taskId, message, source, "recorded-held", resumeId);
      if (sentByHost) this.tellBacklogNews(taskId, message);
      return "recorded-held";
    }
    // A host notice that asks nothing of a resting builder is one timeline line, and opens nothing
    // (`CrewFacts.keepRestingQuiet`); the captain's and the first mate's words always open it.
    if (sentByHost && this.core.facts.keptToTimeline(taskId, resumeId)) return "recorded-held";
    const resumed = this.core.sessions
      .resumeTask(record.id)
      .then((runtime): SteerDelivery => {
        this.recordSteer(taskId, message, source, "mid-turn", resumeId);
        this.core.turns.deliverPendingToTask(runtime);
        return "mid-turn";
      })
      .catch((): SteerDelivery => {
        // The row is durable; the tick sweep retries the resume.
        this.recordSteer(taskId, message, source, "recorded-retrying", resumeId);
        return "recorded-retrying";
      });
    if (!behind) return resumed;
    void resumed;
    return "recorded-sending";
  }

  /**
   * The refusal a message of `count` pictures meets when the task's computer cannot take
   * those past the ones that ride, for a send to check before it records anything.
   */
  pictureSetRefusal(taskId: string, count: number): string | undefined {
    return count > TURN_IMAGES_MAX && !this.pictureHost(taskId).receives
      ? HANDOVER_UPDATE_REFUSED
      : undefined;
  }

  /**
   * The refusal a steer's pictures meet at the task's computer. A first mate steer naming messages
   * to a task not yet placed sends nothing past the riding count to a computer (`steerInternal`).
   */
  private destinationRefusal(
    taskId: string,
    source: {
      asks?: readonly string[];
      attachments?: readonly AttachmentRef[];
      attachedFiles?: readonly MessageFile[];
    },
  ): string | undefined {
    if (source.asks?.length && this.unplaced(taskId)) return undefined;
    if (
      source.attachedFiles?.some((file) => file.kind === "file") &&
      !this.pictureHost(taskId).receives
    ) {
      return HANDOVER_UPDATE_REFUSED;
    }
    return this.pictureSetRefusal(taskId, source.attachments?.length ?? 0);
  }

  /**
   * A task waiting for its start whose start has not yet read the computer it runs on: that start
   * makes its live entry just before the read; its published attempt comes earlier, before routing
   * and placement, so it cannot say where the pictures belong.
   */
  private unplaced(taskId: string): boolean {
    const record = this.core.options.tasks.get(taskId);
    return (
      record !== undefined &&
      (this.waitsToStart(record) || this.opensNow(record)) &&
      !this.core.tasks.has(taskId)
    );
  }

  /** Where a steer's pictures past those that ride are delivered: the task's hand-over folder. */
  private pictureHost(taskId: string): PictureHandoverHost {
    return handoverHost(
      this.core.facts.machineOf(taskId),
      this.core.options.machines,
      async (path, name, sha256) =>
        (await this.core.sessions.deliverHandover(taskId, path, name, sha256)).path,
    );
  }

  /**
   * The host's news - a closed dependency, a check's result, a job's exit -
   * reached a started task in the backlog, where it waits on the lane until
   * a Start. The first mate hears it once per stay there (INF-3143,
   * direction A): a parked blocker that changes is not missed, and news
   * that changes nothing wakes nobody again. A task outside the backlog,
   * or one already told about this stay, sends nothing.
   */
  tellBacklogNews(taskId: string, news: string): void {
    const record = this.core.options.tasks.get(taskId);
    if (record?.status !== "active" || record.backlogSince == null) return;
    const once = `backlog-news:${record.backlogSince}`;
    if (this.core.options.inbox.woken(taskId, once)) return;
    this.core.routeCrewEvent(
      taskId,
      {
        once,
        facts: {
          kind: "backlog-news",
          task: { id: taskId, title: record.title },
          waitedMs: Math.max(0, this.core.now() - record.backlogSince),
          // Words from outside stay in the crewmate's steer, never in this
          // copy or the overflow file a long one spills into.
          news: capWithOverflow(withoutOutsideWords(news, this.core.now()), "backlog-news"),
          ...stopOf(this.core.options.tasks.starts.crewStopOf(record)),
        },
      },
      "agent",
    );
  }

  /**
   * A steer's durable row. A host steer that goes out once per fact (the
   * check watch's) records its name with the row (`enqueueSteerOnce`).
   */
  private enqueueSteer(taskId: string, body: WakeBody): number {
    return typeof body !== "string" && body.once !== undefined
      ? this.core.options.inbox.enqueueSteerOnce(taskId, { ...body, once: body.once })
      : this.core.options.inbox.enqueue(taskId, body);
  }

  /**
   * A turn's prompt is handed to its session. The inputs of the turn before stay handed, since a
   * session can say it read one after the next turn starts; older ones its session never read
   * are gone. Its brief's receipt keeps where the prompt's context starts
   * (`TaskTurns.notePromptContext`).
   */
  handPrompt(
    task: TaskRuntime,
    rows: readonly number[],
    prompt: string,
    context: number,
    order?: string,
    taken?: () => void,
  ): void {
    const turn = (task.handedTurns ?? 0) + 1;
    task.handedTurns = turn;
    task.handedInputs = [
      ...(task.handedInputs ?? []).filter((given) => given.turn === turn - 1),
      { ...handedInput(prompt, rows, turn, order), ...(taken ? { taken } : {}) },
    ];
    this.core.options.tasks.turns.notePromptContext(task.id, rows, prompt, context);
  }

  /**
   * A prompt an earlier run of this app handed with order `order`, carrying lane rows `rows`, runs
   * there now that this one follows it: its kept guidance is noted delivered once the session's
   * read names that order, as a prompt handed here is (`CrewTurns.runTurn`). Its words are not
   * known here, so the read notes its rows by the saved entry it names (`entryNote`).
   */
  adoptPrompt(task: TaskRuntime, rows: readonly number[], order: string | undefined): void {
    if (!order || rows.length === 0 || task.handedInputs?.some((given) => given.order === order))
      return;
    const input: HandedInput = {
      ...handedInput("", rows, task.handedTurns ?? 0, order),
      adopted: true,
      taken: () => this.core.turns.noteKeptGuidance(task.id, rows),
    };
    task.handedInputs = [...(task.handedInputs ?? []), input];
  }

  /**
   * The session read an input: the one handed with the order its read names, or, from a session
   * that names none, the one input handed with those words; with two such, the read claims
   * neither, since words alone cannot say which send it took. Only then does the record note its rows
   * as carried, by the entry of the session's record that holds it, so an attempt the session
   * refused or left undelivered, or a row still waiting, claims no input. A model request
   * beginning confirms no input: it can start before one is taken, or for one later refused.
   */
  readInput(task: TaskRuntime, event: SessionEvent): void {
    if (event.type !== "input_read") return;
    const candidates = (task.handedInputs ?? []).filter(
      (given) =>
        !given.read &&
        (event.order !== undefined ? given.order === event.order : given.sha === event.textSha256),
    );
    const input = candidates.length === 1 ? candidates[0] : undefined;
    if (!input) return;
    task.turn.noteHeard(input);
    task.heardRows ??= new Set();
    for (const row of input.rows) task.heardRows.add(row);
    input.taken?.();
    // A prompt an earlier run handed has no words here: its read places it by its entry alone, and
    // one that names none is left unplaced.
    const note = input.adopted
      ? event.entry !== undefined
        ? entryNote(event.entry)
        : undefined
      : inputNote(input.text, event.entry);
    if (note === undefined) {
      task.handedInputs = task.handedInputs?.filter((given) => given !== input);
      return;
    }
    // A steer recorded only once its session took it holds no event yet: noted then (`noteRead`).
    if (this.core.options.tasks.turns.notePromptRows(task.id, input.rows, note) > 0)
      task.handedInputs = task.handedInputs?.filter((given) => given !== input);
    else input.read = note;
  }

  /** The rows `rows` now have their steered events: a read input that carried them is noted. */
  private noteRead(task: TaskRuntime, rows: readonly number[]): void {
    for (const input of task.handedInputs ?? []) {
      if (!input.read || !input.rows.some((row) => rows.includes(row))) continue;
      this.core.options.tasks.turns.notePromptRows(task.id, input.rows, input.read);
      task.handedInputs = task.handedInputs?.filter((given) => given !== input);
    }
  }

  /**
   * Steer the running turn with lane rows already marked in flight. The
   * rows are the turn's before the session is asked, so a steer that lands
   * in the turn's own tail is known to the turn's end, which takes it back
   * (`undeliveredSteerRows`); a steer the session refuses takes its rows
   * back out and throws.
   */
  async steerIntoTurn(
    task: TaskRuntime,
    session: ModelSession,
    text: string,
    ids: number[],
    images?: TurnImage[],
  ): Promise<void> {
    const order = laneOrder(ids);
    const input = handedInput(text, ids, task.handedTurns ?? 0, order);
    const undo = task.turn.carrySteer(ids, text, input);
    const handed: UnreadSteer = {
      sha: createHash("sha256").update(text).digest("hex"),
      since: this.core.now(),
    };
    task.unreadSteers.push(handed);
    task.handedInputs = [...(task.handedInputs ?? []), input];
    for (const id of ids) this.steeringRows.add(id);
    try {
      if (images) await session.steer(text, images, order);
      else if (order) await session.steer(text, undefined, order);
      else await session.steer(text);
    } catch (caught) {
      undo();
      task.unreadSteers = task.unreadSteers.filter((steer) => steer !== handed);
      task.handedInputs = task.handedInputs?.filter((given) => given !== input);
      throw caught;
    } finally {
      for (const id of ids) this.steeringRows.delete(id);
    }
  }

  /**
   * The fold line steered into the running turn the fold landed in, as the
   * first mate's recovery is (`FirstmateSessionEvents.afterFold`), so the rest of
   * that turn reads it before going on. It is no lane row: a turn that ends
   * before the line is read leaves the fold untold for the next turn
   * (`CrewTurns`' undelivered steers). A backend that takes guidance only
   * between turns, a review, and a turn held for its computer leave it to
   * the next turn's input.
   */
  steerFold(task: TaskRuntime): void {
    const session = task.session;
    const fold = task.fold;
    if (!session || !fold || task.turn.closing || !task.turn.running) return;
    if (session.controlProfile.steer === "followup-queue") return;
    if (this.core.reviewBuilderOf(this.core.options.tasks.get(task.id)) !== undefined) return;
    if (this.core.facts.outOfReach(task.id) || this.core.updates.heldForUpdate(task.id)) return;
    const text = this.core.sessions.foldToTell(task);
    if (!text) return;
    task.fold = handedFold(fold, text, true);
    task.foldSteer = text;
    // Ahead of the steers still queued, so the turn's next request reads it
    // before going on; Pi's plain steer awaits before queueing, so its retry
    // after a fold could start without it.
    const steer = session.steerFirst ? session.steerFirst(text) : session.steer(text);
    steer.catch(() => {
      // Not taken: no read can witness it, so the next input tells it.
      if (task.foldSteer !== text) return;
      task.foldSteer = undefined;
      if (task.fold) task.fold = { conversation: task.fold.conversation };
    });
  }

  /**
   * The steer's timeline event (R2 forward capture), written once the
   * control plane has decided what happened to it. Bookkeeping never takes
   * a steer down with it.
   */
  private recordSteer(
    taskId: string,
    message: string,
    source: SteerSource,
    outcome: SteerDelivery,
    inboxId: number,
  ): void {
    // A quiet look leaves the task as it was (docs/report-sort.md, "The quiet
    // look"): a steered event would show on its timeline, touch its record's
    // time and count as the first mate acting for the idle ladder.
    if (this.core.options.inbox.get(inboxId)?.facts?.kind === "quiet-look") return;
    // The files block sits after the captain's words, so their span stands without it.
    const filesAt = source.filesBlock ? message.indexOf(`\n${source.filesBlock}`) : -1;
    const text =
      filesAt < 0
        ? message
        : message.slice(0, filesAt) + message.slice(filesAt + 1 + (source.filesBlock?.length ?? 0));
    try {
      this.core.options.tasks.turns.recordSteer(taskId, {
        text,
        ...(filesAt < 0 ? {} : { filesAt }),
        actor: source.actor,
        outcome,
        via: source.via,
        decision: source.decision,
        cardId: source.cardId,
        inboxId,
        ...(source.panel ? { panel: source.panel } : {}),
        ...(source.words ? { words: source.words } : {}),
        ...(source.captainText !== undefined ? { captainText: source.captainText } : {}),
        ...(source.pictures?.length ? { pictures: [...source.pictures] } : {}),
        ...(source.files?.length ? { files: [...source.files] } : {}),
        ...(source.handoff ? { handoff: source.handoff } : {}),
      });
    } catch (caught) {
      console.warn("[crew] steer capture failed:", caught);
    }
  }

  /**
   * Why a captain's message with text files cannot reach this task's computer, answered before
   * the message is accepted: a work computer whose Infinitary takes no hand-over files.
   */
  filesRefusal(taskId: string): Error | undefined {
    const machine = this.core.facts.machineOf(taskId);
    if (machine === LOCAL_MACHINE_ID) return undefined;
    const machines = this.core.options.machines;
    return machines?.sourceFile && machines.takesHandover?.(machine)
      ? undefined
      : new Error(
          "Update Infinitary on the work computer before it can receive this message’s attachments.",
        );
  }

  /**
   * The text files a captain's message hands a task's crewmate, as it reads them (`withPastedFiles`
   * wrote each full copy here). A task on another computer gets each copy in its hand-over folder
   * first and reads that path, so its crewmate can open every file whole; a copy that cannot cross
   * throws.
   */
  async crewmateFiles(
    taskId: string,
    block: string,
    kept: readonly MessageFile[],
  ): Promise<string> {
    if (kept.length === 0) return block;
    const textFiles = kept.filter((file) => file.kind === "text");
    const binaryFiles = kept.filter((file) => file.kind === "file");
    const referencedFiles = kept.filter(
      (file): file is Extract<MessageFile, { kind: "reference" }> => file.kind === "reference",
    );
    let there = block;
    if (textFiles.length > 0 && this.core.facts.machineOf(taskId) !== LOCAL_MACHINE_ID) {
      const refused = this.filesRefusal(taskId);
      if (refused) throw refused;
      for (const file of textFiles) {
        const copy = await this.core.sessions.deliverHandover(
          taskId,
          file.path,
          file.name,
          file.sha256,
        );
        there = there.split(file.path).join(copy.path);
      }
    }
    if (binaryFiles.length > 0) {
      const refused = this.filesRefusal(taskId);
      if (refused) throw refused;
      const { handed, missing } = await handOverFiles(this.pictureHost(taskId), binaryFiles);
      const lines = handedFilesLines(handed, missing);
      there = [there, lines].filter(Boolean).join("\n\n");
    }
    if (referencedFiles.length > 0) {
      const lines = referencedFilesLines(referencedFiles, this.core.facts.machineOf(taskId));
      there = [there, lines].filter(Boolean).join("\n\n");
    }
    return there;
  }

  /**
   * A captain's reply under a card with text, kept, or referenced files, already accepted on its
   * thread: text files on this computer and reference-only replies ride immediately; kept non-text
   * files (on home and work computers alike) and text files to another computer hold the lane
   * while they cross into the task's hand-over folder, then revise the row with their paths.
   */
  async steerReplyWithFiles(
    taskId: string,
    reply: (files?: string) => WakeBody,
    block: string,
    kept: readonly MessageFile[],
    source: NonNullable<Parameters<CrewSteer["steerCrewmate"]>[3]>,
    failed: (why: string) => void,
  ): Promise<void> {
    const hasBinary = kept.some((file) => file.kind === "file");
    const hasText = kept.some((file) => file.kind === "text");
    if (
      kept.length === 0 ||
      (!hasBinary && (!hasText || this.core.facts.machineOf(taskId) === LOCAL_MACHINE_ID))
    ) {
      const withRefs = kept.some((file) => file.kind === "reference")
        ? await this.crewmateFiles(taskId, block, kept)
        : block;
      await this.steerCrewmate(taskId, reply(withRefs || undefined), "captain", source);
      return;
    }
    const checked = this.checkSteer(taskId, "captain", source);
    let resolveRow: (inboxId: number) => void = () => {};
    const row = new Promise<number>((resolve) => {
      resolveRow = resolve;
    });
    const before = this.handing.get(taskId) ?? Promise.resolve();
    const crossing = before.then(async () => {
      const rowId = await row;
      if (rowId < 0) return;
      try {
        this.reviseFiles(rowId, await this.crewmateFiles(taskId, block, kept));
      } catch (caught) {
        failed(caught instanceof Error ? caught.message : String(caught));
      }
    });
    this.handing.set(taskId, crossing);
    void crossing.then(() => this.handOverEnded(taskId, crossing));
    let rowId = -1;
    try {
      await this.sendSteer(taskId, reply(CAPTAIN_FILES_MISSING), "captain", checked, true, (id) => {
        rowId = id;
      });
    } finally {
      resolveRow(rowId);
    }
  }

  /**
   * A held reply's row, its files arrived: its `files` fact now carries them, beneath whatever
   * wraps the reply (kept pictures, a guidance mark); its words and every other fact stay as typed.
   */
  private reviseFiles(rowId: number, there: string): void {
    const kept = this.core.options.inbox.get(rowId);
    if (!kept?.facts || kept.deliveredAt !== null) return;
    this.core.options.inbox.revise(rowId, {
      facts: mapGuidance(kept.facts, (facts) =>
        facts.kind === "thread-reply" ? { ...facts, files: there } : facts,
      ),
      ...(kept.ways ? { ways: kept.ways } : {}),
    });
  }

  /**
   * A line the captain typed in the task card's Crewmate tab
   * (docs/task-card-tabs.md, "Typing"): his steer on the crewmate's own
   * lane, as a reply under its card is, with his words verbatim, and one
   * feed line. Firstmate is not in the loop; it reads the steer on the
   * task's timeline. A task no crewmate can be told anything about refuses
   * in words and writes nothing.
   */
  async steerFromCrewmateTab(
    taskId: string,
    words: string,
    more: {
      notes?: CardNote[] | undefined;
      images?: TurnImage[] | undefined;
      files?: readonly { text: string; name?: string | undefined }[] | undefined;
      attachedFiles?: readonly TurnFile[] | undefined;
    } = {},
  ): Promise<CrewSendResult> {
    const text = words.trim();
    // Notes on the task's running page ride the line, with the pictures their marks are drawn
    // on (docs/task-browser.md, "Pointing at a page"), and the pictures and files given to
    // the box, as a reply under a card carries them; none of them needs words beside it.
    const notes = more.notes?.length ? more.notes : undefined;
    const images = more.images?.length ? more.images : undefined;
    const files = more.files?.length ? more.files : undefined;
    const attachedFiles = more.attachedFiles?.length ? more.attachedFiles : undefined;
    if (!text && !notes && !images && !files && !attachedFiles)
      return { ok: false, text: "There is nothing to send." };
    const record = this.core.options.tasks.get(taskId);
    if (!record) return { ok: false, text: "This task is not on the record." };
    if (TaskService.isClosed(record)) {
      return { ok: false, text: "This task is closed, so its crewmate cannot be told anything." };
    }
    if (!this.core.tasks.has(taskId) && !record.sessionFile) {
      return { ok: false, text: "This task's crewmate has not started yet." };
    }
    try {
      const kept: MessageFile[] = [];
      const textBlock = files ? withPastedFiles("", files, kept) : "";
      if (attachedFiles) {
        if (attachedFiles.some((file) => !isTurnReferencedFile(file))) {
          const refused = this.filesRefusal(taskId);
          if (refused) throw refused;
        }
        kept.push(
          ...keepFiles(
            randomUUID(),
            attachedFiles,
            this.core.options.captainPlaces?.sourceComputer?.(),
          ),
        );
      }
      const given = kept.length ? await this.crewmateFiles(taskId, textBlock, kept) : undefined;
      await this.steerCrewmate(
        taskId,
        {
          facts: {
            kind: "crewmate-tab-line",
            words: text,
            captainText: words,
            ...(notes ? { notes } : {}),
            ...(given ? { files: given } : {}),
          },
        },
        "captain",
        {
          via: CREWMATE_TAB_VIA,
          // The accepted line owns copies of its pictures before its lane records it.
          ...(images ? { images, attachments: keepImages(randomUUID(), images) } : {}),
          // The Crewmate tab draws each file as a row beside the words, never its contents.
          ...(kept.length ? { files: kept } : {}),
        },
      );
    } catch (caught) {
      return { ok: false, text: caught instanceof Error ? caught.message : String(caught) };
    }
    const crewmate = this.core.tasks.get(taskId)?.crewmate ?? record.assignee ?? "the crewmate";
    this.core.options.broadcastEvent({
      type: "firstmate_note",
      text: toldInCrewmateTabLine(crewmate, record.title),
    });
    return { ok: true };
  }

  /**
   * ⌃C or Stop in the task card's Crewmate tab: the captain's interrupt of
   * the crewmate's running turn, on the path Firstmate's interrupt takes;
   * the task stays steerable. With no turn running it refuses in words.
   */
  async interruptFromCrewmateTab(
    taskId: string,
    also: Pick<InterruptSource, "switching"> = {},
  ): Promise<CrewSendResult> {
    const task = this.core.tasks.get(taskId);
    if (!task || !task.turn.busy) {
      return { ok: false, text: "Its turn is not running." };
    }
    try {
      await this.core.sessions.interruptCrewmate(taskId, "interrupt", {
        actor: "captain",
        via: CREWMATE_TAB_VIA,
        decision: null,
        ...also,
      });
      return { ok: true };
    } catch (caught) {
      return { ok: false, text: caught instanceof Error ? caught.message : String(caught) };
    }
  }
}

/**
 * The line a hand-over's message is read after while its files cross, as it
 * stands if they never arrive: a quit or a failure leaves it so.
 */
function handoverMissingLine(from: string): string {
  return `Files from ${from} were to come with the message below, but they did not arrive. If you need them, say so in your report.`;
}

function handedInput(
  text: string,
  rows: readonly number[],
  turn: number,
  order: string | undefined,
): HandedInput {
  return {
    sha: createHash("sha256").update(text).digest("hex"),
    text,
    rows: [...rows],
    turn,
    ...(order ? { order } : {}),
  };
}

function stopOf(stop: CrewStop | undefined): { stop?: CrewStop } {
  return stop ? { stop } : {};
}
