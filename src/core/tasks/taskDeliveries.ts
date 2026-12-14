import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  AfterMergeShown,
  AfterMergeStep,
  FiledAfterMergeStep,
  FirstmateAfterMergeStep,
} from "@shared/afterMerge";
import {
  type AllowanceOffer,
  allowanceRowWords,
  type CaptainAllowance,
} from "@shared/captainAllowances";
import type { ChangePresentationRecord } from "@shared/changePresentation";
import { englishOf, type Said } from "@shared/i18n/said";
import {
  checkYesCovers,
  type KeptValidationInput,
  type LiveValidation,
  validationConsentWords,
} from "@shared/liveValidation";
import { isForkReview } from "@shared/mergeReview";
import {
  type CaptainAction,
  captainActionResult,
  REQUIRED_ACTION_TEXT_FIELDS,
  type RequiredAction,
  type RequiredActionCorrection,
  type RequiredActionOffer,
  type RequiredActionText,
  requiredActionSchema,
} from "@shared/requiredActions";
import { shortTaskTitle } from "@shared/taskTitle";
import { cutText } from "@shared/textCut";
import {
  type IntegrationAllowance,
  NEVER_SENT_AGAIN,
  refuseWaiting,
  replacesRefusal,
  type WriteAsk,
  type WriteAskOutcome,
  withWriteAsk,
  withWriteAskOutcome,
} from "@shared/writeAsk";
import { zodRefusal } from "@shared/zodRefusal";
import {
  currentChange,
  placeStories,
  storyLedgerOf,
  storyLedgers,
  storyNeverSent,
} from "../storage/changeProjection";
import {
  HISTORY_FIELDS,
  PERMISSION_COLUMNS,
  type PermissionField,
} from "../storage/taskDeliveryFields";
import { TURN_DECLARATION_FIELDS } from "../storage/taskExecutionStore";
import type { CardRefusal, PendingSettleIntent, TaskDelivery } from "../storage/taskRecords";
import { completionAllowed, TerminalComputerList } from "../terminalStep/terminalComputers";
import { AfterMergeSteps } from "./afterMergeSteps";
import { decideValidation, recordValidation } from "./liveValidation";
import { captainMergeCard, clickedShownRevision } from "./mergeClick";
import { moveOwnBranch, type OwnBranchMove } from "./ownBranchMove";
import { keptStepTag, stepWaits } from "./stepWaits";
import { deliveryRetiredAtOrigin } from "./taskDeliveryRetire";
import { TaskGraphRefusal } from "./taskGraph";
import { TaskService } from "./taskService";
import { type DeliveryObservation, keyOrId, type TaskWriter } from "./taskWriter";

export { captainMergeCard, clickedShownRevision };

/** What a required-action correction did (`TaskService.delivery.reviseRequiredAction`). */
export type RequiredActionRevision =
  | {
      effect: "refused";
      refusal: string;
      taskId?: string;
      cardId?: string;
      generation?: number;
      state?: CaptainAction["state"];
    }
  | {
      effect: "revised" | "unchanged" | "repeated";
      taskId: string;
      cardId: string;
      generation: number;
      state: CaptainAction["state"];
      source: string;
      actionId: string;
      changed?: string[];
      correction?: RequiredActionCorrection;
    };
export type ChangeEvidenceUpdate = Partial<
  Omit<
    TaskDelivery,
    | PermissionField
    | (typeof TURN_DECLARATION_FIELDS)[number]
    | (typeof HISTORY_FIELDS)[number]
    | "liveValidation"
  >
>;

/**
 * The delivery records of a task's change: its evidence and presentation,
 * live validation, write asks, a pending settle, and the required
 * actions the captain completes. Reached as `tasks.delivery`.
 */
export class TaskDeliveries {
  readonly terminalComputers = new TerminalComputerList();
  private readonly afterMerge: AfterMergeSteps;

  constructor(
    private readonly writer: TaskWriter,
    private readonly tasks: TaskService,
  ) {
    this.afterMerge = new AfterMergeSteps(writer, tasks, (id, entry) =>
      this.recordAllowance(id, entry),
    );
  }

  recordLiveValidation(
    id: string,
    input: KeptValidationInput,
    context: Omit<Parameters<typeof recordValidation>[2], "at" | "deviceId">,
  ): void {
    this.writer.write(() => {
      const task = this.writer.mustGet(id);
      const liveValidation = recordValidation(task.delivery?.liveValidation, input, {
        ...(task.repoId && task.branch
          ? { publication: { repoId: task.repoId, branch: task.branch } }
          : {}),
        ...context,
        at: this.writer.now(),
        deviceId: task.deviceId ?? null,
      });
      const approvals =
        input.kind === "run"
          ? liveValidation.runs.find(({ id }) => id === input.id)?.checkApprovals
          : undefined;
      const requestId =
        input.kind === "request"
          ? input.request.id
          : input.kind === "effect-state" && input.state === "started"
            ? input.request
            : undefined;
      const permissions = liveValidation.permissions.filter(
        ({ request }) => request.id === requestId || approvals?.includes(request.id),
      );
      const sources = [
        ...new Set(permissions.flatMap((permission) => (permission.yes ? [permission.yes] : []))),
      ];
      const words = [...new Set(permissions.map(validationConsentWords).filter(Boolean))];
      this.writer.writeDeliveryRecords(
        id,
        { liveValidation },
        {
          kind: "note",
          text: `Live validation: ${input.kind}${words.length ? ` · ${words.join("; ")}` : ""}`,
          feed: false,
          data: {
            validation: {
              kind: input.kind,
              scenarioRevision: liveValidation.scenarioRevision,
              stateRevision: liveValidation.stateRevision ?? 0,
              ...("head" in input
                ? { head: input.head }
                : input.kind === "effect-state"
                  ? { head: context.head }
                  : {}),
              ...(input.kind === "run"
                ? {
                    run: input.id,
                    revision: liveValidation.runs.at(-1)?.revision,
                    evidence: input.evidence.map(({ id, digest, file, bytes }) => ({
                      id,
                      digest,
                      file,
                      bytes,
                    })),
                  }
                : {}),
              ...(requestId ? { request: requestId } : {}),
              ...(sources.length ? { consent: sources } : {}),
            },
          },
        },
      );
    })();
  }

  expireValidationDecision(id: string, card: string, offer: string, reason: string): void {
    this.writer.write(() => {
      const task = this.writer.mustGet(id);
      if (!task.delivery?.liveValidation) return;
      const liveValidation = structuredClone(task.delivery.liveValidation);
      for (const item of liveValidation.permissions) {
        if (
          item.state !== "requested" ||
          item.decision?.card !== card ||
          item.decision.offer !== offer
        )
          continue;
        item.state = "expired";
        liveValidation.stateRevision = (liveValidation.stateRevision ?? 0) + 1;
      }
      this.writer.writeDeliveryRecords(
        id,
        { liveValidation },
        { kind: "note", text: reason, data: { validationDecisionExpired: { card, offer } } },
      );
    })();
  }

  /**
   * The captain's answer on a validation card. INF-4446: a yes to a check is
   * kept in the one record of their yeses, as the check's card showed what
   * it covers, so it is served on the Already allowed list and taken back
   * like any other yes; the check's approval rests on it. True when it kept one.
   */
  decideLiveValidation(
    id: string,
    input: Omit<Parameters<typeof decideValidation>[1], "at"> & {
      /** The captain's click as words (`choiceWords`), which a kept yes quotes; the label otherwise. */
      words?: string;
    },
  ): boolean {
    return this.writer.write(() => {
      const task = this.writer.mustGet(id);
      if (!task.delivery?.liveValidation) return false;
      const at = this.writer.now();
      const { words, ...decision } = input;
      const liveValidation = decideValidation(task.delivery.liveValidation, { ...decision, at });
      const approved = liveValidation.permissions.find(
        (permission) =>
          permission.request.kind === "check" &&
          permission.state === "approved" &&
          permission.yes === input.card &&
          permission.answer?.at === at,
      );
      const kept = task.delivery.captainAllowances ?? [];
      const captainAllowances = approved
        ? [
            ...kept.filter((entry) => entry.card !== input.card),
            {
              words: words ?? decision.label,
              covers: checkYesCovers(approved.scenario),
              card: input.card,
              at,
            },
          ]
        : kept;
      this.writer.writeDeliveryRecords(
        id,
        { liveValidation, ...(approved ? { captainAllowances } : {}) },
        {
          kind: "note",
          text: "The captain answered a live-validation request",
          feed: false,
          data: { validationDecision: decision },
        },
      );
      return approved !== undefined;
    })();
  }

  /**
   * Delivery facts as they become known: a CI read, an opened PR. The mode
   * comes from the repo posture when the row has none yet.
   */
  recordChangeEvidence(id: string, facts: ChangeEvidenceUpdate, event?: DeliveryObservation): void {
    const elsewhere = [
      ...Object.keys(PERMISSION_COLUMNS),
      ...TURN_DECLARATION_FIELDS,
      ...HISTORY_FIELDS,
      "liveValidation",
    ];
    if (elsewhere.some((field) => Object.hasOwn(facts, field)))
      throw new Error("Change evidence cannot write permissions, turn declarations or history.");
    this.writer.writeDeliveryRecords(id, facts, event);
  }

  /**
   * A takeover's carry of an earlier task's pass, and of the proof accepted
   * with it, at the very commit that review read (INF-6536 finding 3;
   * `carryTakenOverReview` decides it). Written only while the task still
   * has no verdict of its own, and the proof only while it has recorded no
   * scenarios of its own, so a carry never replaces work this task did.
   * A note, never a `review` event: no review round ran here.
   */
  carryReview(
    id: string,
    carry: {
      facts: Pick<
        TaskDelivery,
        | "reviewVerdict"
        | "reviewSha"
        | "reviewChange"
        | "reviewRisk"
        | "reviewRiskNote"
        | "reviewedAt"
      > & { reviewFrom: NonNullable<TaskDelivery["reviewFrom"]> };
      liveValidation?: LiveValidation;
    },
    note: (proof: boolean) => Said,
    data?: Record<string, unknown>,
  ): boolean {
    return this.writer.write(() => {
      const delivery = this.writer.mustGet(id).delivery;
      if (delivery?.reviewVerdict) return false;
      const proof = carry.liveValidation && !delivery?.liveValidation?.scenarioRevision;
      this.writer.writeDeliveryRecords(
        id,
        {
          ...carry.facts,
          reviewFrom: { ...carry.facts.reviewFrom, proof: Boolean(proof) },
          ...(proof ? { liveValidation: carry.liveValidation } : {}),
        },
        {
          kind: "note",
          text: englishOf(note(Boolean(proof))),
          feed: false,
          data: { said: note(Boolean(proof)), ...data },
        },
      );
      return true;
    })();
  }

  /**
   * The task's own change is its current one again (INF-2490): the
   * selection of another pull request goes with every fact the slot read
   * of it - its number, page, label, base, head and readings - and the slot
   * names the own pull request given, at its head and base, with the page
   * and label its change record keeps. Given none, it names none until the
   * next reading or opening notes the own one.
   */
  selectOwnChange(
    id: string,
    own?: { number?: number; headSha?: string; base?: string; url?: string | null },
  ): void {
    const record = this.tasks.get(id);
    if (!record || (!record.delivery?.checkTarget && own?.url === undefined)) return;
    const kept =
      own?.number === undefined
        ? undefined
        : this.tasks
            .changesFor(id)
            .find(
              (change) =>
                change.head.branch === record.branch && change.handle?.number === own.number,
            )?.handle;
    this.recordPermissionRecords(id, { checkTarget: undefined });
    this.recordChangeEvidence(id, {
      prNumber: own?.number,
      prUrl: own?.url === null ? undefined : (own?.url ?? kept?.url),
      changeLabel: own?.url === undefined ? kept?.label : undefined,
      prBase: own?.base,
      headSha: own?.headSha,
      checks: undefined,
      ci: undefined,
      ciAt: undefined,
      ciStartedAt: undefined,
      ciFinishedAt: undefined,
      mainChecks: undefined,
    });
  }

  /** The builder rebuilt the task's work on another branch, which becomes its own (`moveOwnBranch`). */
  moveOwnBranch(id: string, move: OwnBranchMove): void {
    moveOwnBranch(this.writer, id, move);
  }

  /** The permission owner's typed records; no evidence or execution patch can travel with them. */
  recordPermissionRecords(
    id: string,
    records: Partial<Pick<TaskDelivery, PermissionField>>,
    event?: DeliveryObservation,
  ): void {
    if (Object.keys(records).some((field) => !Object.hasOwn(PERMISSION_COLUMNS, field)))
      throw new Error("A permission write can only replace permission records.");
    this.writer.writeDeliveryRecords(id, records, event);
  }

  /** Bind the reading to the exact approval and version in the same transaction. */
  recordApprovedChangeReading(
    id: string,
    reading: Pick<TaskDelivery, "mergeAuthorization" | "versionReadings" | "carefulApprovals">,
  ): void {
    this.writer.writeDeliveryRecords(id, reading);
  }

  /** A resolved wait ends in execution, never in a historical report. */
  clearCaptainWait(id: string): void {
    this.writer.writeDeliveryRecords(id, { captainWait: undefined });
  }

  /**
   * The publication ledger's one writer; a claim is committed before any
   * external write. Each change keeps its own ledger (INF-2490): `branch`
   * names the change's branch, and none means the current change.
   * A request number binds an explicit read independently of that selection.
   */
  changePresentation(
    id: string,
    branch?: string,
    number?: number,
  ): ChangePresentationRecord | undefined {
    const record = this.writer.mustGet(id);
    // An explicit request keeps its fork ledger even after another card or
    // check selected a different change. The selection is only the default.
    if (number !== undefined) {
      const target = branch ?? currentChange(record.delivery, record.branch).branch;
      const numbered = storyLedgers(record.delivery).find(
        (ledger) =>
          (!branch || (ledger.branch ?? record.branch) === branch) &&
          (ledger.forkNumber ??
            ledger.published?.number ??
            ledger.publication?.number ??
            ledger.reconciled?.number) === number,
      );
      if (numbered) return numbered;
      const unbound = storyLedgerOf(record.delivery, record.branch, target);
      return unbound &&
        !unbound.published?.number &&
        !unbound.publication?.number &&
        !unbound.reconciled?.number
        ? unbound
        : undefined;
    }
    return storyLedgerOf(
      record.delivery,
      record.branch,
      branch ?? currentChange(record.delivery, record.branch).branch,
      record.delivery?.checkTarget &&
        isForkReview(record.delivery.checkTarget) &&
        (!branch || branch === record.delivery.checkTarget.branch)
        ? record.delivery.checkTarget.number
        : undefined,
    );
  }

  /** Retire active ledgers only; the change record keeps its historical versions. */
  retirePresentationsAtOrigin(repoId: string, former: string, next: string | null): void {
    for (const task of this.tasks.listLive()) {
      const retired = deliveryRetiredAtOrigin(task, repoId, former, next);
      if (retired) this.writer.writeDeliveryRecords(task.id, retired);
    }
  }

  updateChangePresentation(
    id: string,
    update: (current: ChangePresentationRecord | undefined) => ChangePresentationRecord,
    branch?: string,
  ): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.status === "done" || record.status === "dropped")
        throw new Error("A closed task cannot publish another story.");
      const target = branch ?? currentChange(record.delivery, record.branch).branch;
      const ledgers = storyLedgers(record.delivery);
      const forkNumber =
        record.delivery?.checkTarget &&
        isForkReview(record.delivery.checkTarget) &&
        target === record.delivery.checkTarget.branch
          ? record.delivery.checkTarget.number
          : undefined;
      const previous = storyLedgerOf(record.delivery, record.branch, target, forkNumber);
      const next = {
        ...update(previous),
        branch: target,
        ...(forkNumber !== undefined ? { forkNumber } : {}),
      };
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(
          record,
          placeStories(
            [...ledgers.filter((ledger) => ledger !== previous), next],
            record.branch,
            currentChange(record.delivery, record.branch).branch,
            forkNumber,
          ),
        ),
        updatedAt: this.writer.now(),
      });
    })();
  }

  /**
   * Move the story of the change on `from`, never sent anywhere, to the
   * existing branch `to` (INF-3995): open_change names that branch at the
   * very version the story was prepared for while the working copy has
   * another branch checked out. Refused when `to` keeps a story of its own
   * or anything of the story left this computer.
   */
  carryChangePresentation(id: string, from: string, to: string): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.status === "done" || record.status === "dropped")
        throw new Error("A closed task cannot publish another story.");
      const source = storyLedgerOf(record.delivery, record.branch, from);
      if (!source) throw new Error(`${from} has no prepared story.`);
      if (storyLedgerOf(record.delivery, record.branch, to))
        throw new Error(`${to} keeps a story of its own.`);
      if (!storyNeverSent(source))
        throw new Error(`The story of ${from} was sent where the project lives and stays with it.`);
      const target = record.delivery?.checkTarget;
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(
          record,
          placeStories(
            [
              ...storyLedgers(record.delivery).filter((ledger) => ledger !== source),
              { ...source, branch: to },
            ],
            record.branch,
            currentChange(record.delivery, record.branch).branch,
            target && isForkReview(target) ? target.number : undefined,
          ),
        ),
        updatedAt: this.writer.now(),
      });
    })();
  }

  /**
   * Keep a write the crewmate asked to send (FI3-1571 piece 4), or a reword
   * in the place of the waiting write it `replaces` (`withWriteAsk`). A
   * closed task keeps none.
   */
  keepWriteAsk(id: string, ask: WriteAsk, replaces?: string): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (TaskService.isClosed(record)) {
        throw new TaskGraphRefusal(`Refused: ${keyOrId(record)} is closed.`);
      }
      const writeAsks = withWriteAsk(record.delivery?.writeAsks ?? [], ask, replaces);
      // i18n-exempt: served to the crewmate as a tool answer
      if (!writeAsks) throw new TaskGraphRefusal(`Refused: ${replacesRefusal(replaces ?? "")}`);
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(record, { writeAsks }),
        updatedAt: at,
      });
    });
    run();
  }

  /**
   * Name the approval card that lists a crewmate's waiting integration ask
   * (INF-2993 piece 2), or an unsafe data reader's waiting write. An ask already
   * taken, or no longer kept, changes nothing.
   */
  listWriteAsk(id: string, askId: string, card: string): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      const asks = record?.delivery?.writeAsks;
      const ask = asks?.find((kept) => kept.id === askId);
      if (!record || !asks || !ask || ask.sentAt !== undefined) return;
      if (ask.card === card) return;
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(record, {
          writeAsks: asks.map((kept) => (kept.id === askId ? { ...ask, card } : kept)),
        }),
        updatedAt: this.writer.now(),
      });
    });
    run();
  }

  /**
   * The captain's click takes one kept write, once (FI3-1571 piece 4): in one
   * transaction it checks the task is open and the ask was never taken, and
   * marks it taken before anything is sent, so a second click, a restart or
   * a revised card never sends it again. The refusal says why, in the
   * host's words.
   */
  takeWriteAsk(id: string, askId: string): { ask: WriteAsk } | { refused: string } {
    const at = this.writer.now();
    let result: { ask: WriteAsk } | { refused: string } = { refused: "" };
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record || TaskService.isClosed(record)) {
        result = { refused: "its task has closed, so it was not sent." };
        return;
      }
      const asks = record.delivery?.writeAsks ?? [];
      const ask = asks.find((kept) => kept.id === askId);
      if (!ask) {
        result = { refused: `ask ${askId} is not on this task, so nothing was sent.` };
        return;
      }
      if (ask.sentAt !== undefined) {
        result = { refused: `ask ${askId} was already sent once and is ${NEVER_SENT_AGAIN}.` };
        return;
      }
      const taken = { ...ask, sentAt: at };
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(record, {
          writeAsks: asks.map((kept) => (kept.id === askId ? taken : kept)),
        }),
        updatedAt: at,
      });
      result = { ask: taken };
    });
    run();
    return result;
  }

  /**
   * The first time an unsafe data reader held something of the captain's
   * (docs/agents-reach.md, "An unsafe data reader"), named by where it came
   * from. The first mark stays: a later one changes nothing.
   */
  markReaderHolds(id: string, what: string): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.delivery?.readerHolds) return;
      this.writer.writeDeliveryRecords(id, { readerHolds: { at: this.writer.now(), what } });
    })();
  }

  /**
   * Keep the captain's Allow for the rest of this task (INF-2993) on an open
   * task; one for the same connection, action and scope replaces the older.
   * A closed task keeps none.
   */
  allowIntegration(id: string, allowance: IntegrationAllowance): void {
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (TaskService.isClosed(record)) {
        throw new TaskGraphRefusal(`Refused: ${keyOrId(record)} is closed.`);
      }
      const integrationAllowances = [
        ...(record.delivery?.integrationAllowances ?? []).filter(
          (kept) =>
            kept.connection !== allowance.connection ||
            kept.action !== allowance.action ||
            kept.scope !== allowance.scope,
        ),
        allowance,
      ];
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(record, { integrationAllowances }),
        updatedAt: allowance.at,
      });
    });
    run();
  }

  /**
   * The card this task's crewmate just showed (INF-3170 piece 2): with a
   * marked yes it becomes the card's one allowance offer, replacing what an
   * earlier offer of the same card declared; without one, the card offers
   * no yes any more.
   */
  offerAllowance(id: string, card: string, offer?: Omit<AllowanceOffer, "card">): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const kept = record.delivery?.allowanceOffers ?? [];
      const others = kept.filter((entry) => entry.card !== card);
      if (!offer && others.length === kept.length) return;
      const allowanceOffers = offer ? [...others, { card, ...offer }] : others;
      this.writer.writeDeliveryRecords(id, {
        allowanceOffers: allowanceOffers.length > 0 ? allowanceOffers : undefined,
      });
    })();
  }

  /**
   * The captain's own click on a merge card of the task's own change
   * (`MergeClick`), kept so a merge with no kept approval knows which card's
   * after-merge steps they saw. Each click replaces the last.
   */
  recordMergeClick(id: string, cardId: string, offerId: string): void {
    this.writer.writeDeliveryRecords(id, {
      mergeClick: { cardId, offerId, at: this.writer.now() },
    });
  }

  /** The yes this card's offer declares on this action, if it declares one. */
  allowanceOffer(id: string, card: string, offer: string | undefined, action: string) {
    return this.writer.store
      .get(id)
      ?.delivery?.allowanceOffers?.find(
        (entry) => entry.card === card && entry.offer === offer && entry.action === action,
      );
  }

  /**
   * Keep the captain's yes (INF-3170 piece 2): their own click on a marked
   * action, with a timeline row quoting it. A second yes from the same card
   * replaces the first, so a revised ask keeps one entry.
   */
  recordAllowance(id: string, entry: CaptainAllowance): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const captainAllowances = [
        ...(record.delivery?.captainAllowances ?? []).filter((kept) => kept.card !== entry.card),
        entry,
      ];
      this.writer.writeDeliveryRecords(
        id,
        { captainAllowances },
        {
          kind: "note",
          actor: "captain",
          feed: true,
          text: allowanceRowWords(entry),
          data: { news: true },
        },
      );
    })();
  }

  /** Take back the yes given on this card, on the captain's words through the first mate; a row says so. */
  withdrawAllowance(id: string, card: string): CaptainAllowance | undefined {
    let taken: CaptainAllowance | undefined;
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const kept = record.delivery?.captainAllowances ?? [];
      taken = kept.find((entry) => entry.card === card);
      if (!taken) return;
      const rest = kept.filter((entry) => entry.card !== card);
      this.writer.writeDeliveryRecords(
        id,
        { captainAllowances: rest.length > 0 ? rest : undefined },
        {
          kind: "note",
          actor: "firstmate",
          feed: true,
          text: `You took back your yes: "${taken.words}"`,
          data: { news: true, allowanceWithdrawn: taken },
        },
      );
    })();
    return taken;
  }

  /** The task's allowances while it is open; a closed or unknown task has none. */
  integrationAllowances(id: string): readonly IntegrationAllowance[] {
    const record = this.writer.store.get(id);
    if (!record || TaskService.isClosed(record)) return [];
    return record.delivery?.integrationAllowances ?? [];
  }

  /** Take and refuse several waiting writes in one write (`refuseWaiting`), nothing sent. */
  refuseWriteAsks(id: string, refusals: readonly { askId: string; why: string }[]) {
    let refused: { ask: WriteAsk; why: string }[] = [];
    this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record || TaskService.isClosed(record)) return;
      const at = this.writer.now();
      const done = refuseWaiting(record.delivery?.writeAsks ?? [], refusals, at);
      refused = done.refused;
      if (refused.length === 0) return;
      const delivery = this.writer.mergeDelivery(record, { writeAsks: done.asks });
      this.writer.patch(id, { delivery, updatedAt: at });
    })();
    return refused;
  }

  /** What came of a taken write: the host's answer, unknown or nothing sent, and a turn-down (`withWriteAskOutcome`). */
  recordWriteAskOutcome(id: string, askId: string, outcome: WriteAskOutcome): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      const asks = record?.delivery?.writeAsks;
      if (!record || !asks?.some((kept) => kept.id === askId)) return;
      const kept = withWriteAskOutcome(record.delivery, asks, askId, outcome, at);
      this.writer.patch(id, { delivery: this.writer.mergeDelivery(record, kept), updatedAt: at });
    });
    run();
  }

  /**
   * The host refused this task's completion card (FI3-401): the refusal
   * stands on the delivery facts until a completion card goes up, and the
   * timeline keeps it as a host note.
   */
  recordCardRefusal(id: string, refusal: Omit<CardRefusal, "at">): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const cardRefusal: CardRefusal = { at, ...refusal };
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(record, { cardRefusal }),
        updatedAt: at,
      });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "note",
        text: `merge card "${refusal.title}" refused: ${refusal.why}`,
        data: { cardRefusal, news: false },
        feed: false,
      });
    });
    run();
  }

  /** A completion card went up: the refusal before it no longer stands. */
  clearCardRefusal(id: string): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record?.delivery?.cardRefusal) return;
      const { cardRefusal: _cleared, ...delivery } = record.delivery;
      this.writer.patch(id, { delivery, updatedAt: at });
    });
    run();
  }

  /** Persist or clear a settle intent captured while a crewmate turn is active. */
  setPendingSettle(id: string, intent: PendingSettleIntent | null): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      this.writer.mustGet(id);
      this.writer.patch(id, { pendingSettle: intent, updatedAt: at });
    });
    run();
  }

  validateRequiredActions(sourceId: string, actions: readonly RequiredAction[]): RequiredAction[] {
    const ids = new Set<string>();
    return actions.map((action) => {
      if (ids.has(action.id))
        throw new TaskGraphRefusal(`Required action ${action.id} is declared twice.`);
      ids.add(action.id);
      const prerequisites = action.prerequisites.map((ref) => {
        const row = this.tasks.resolve(ref);
        if (!row || row.id === sourceId)
          throw new TaskGraphRefusal(
            `Required action prerequisite ${ref} must name another existing task.`,
          );
        return row.id;
      });
      const shared = this.tasks
        .listOpen()
        .find((row) =>
          row.delivery?.captainAction?.requirements.some(
            (entry) =>
              (entry.source === sourceId && entry.action.id === action.id) ||
              (action.sharedId && entry.action.sharedId === action.sharedId),
          ),
        );
      if (
        shared &&
        prerequisites.some(
          (prerequisite) =>
            prerequisite === shared.id || this.tasks.graph.blocksReaches(shared.id, prerequisite),
        )
      )
        throw new TaskGraphRefusal("The required action's prerequisites would form a cycle.");
      const terminal = this.terminalComputers.refusal(action);
      if (terminal) throw new TaskGraphRefusal(terminal);
      const incompatible = (other: RequiredAction) =>
        other.target !== action.target ||
        other.completion.kind !== action.completion.kind ||
        !isDeepStrictEqual(other.terminal, action.terminal) ||
        (other.completion.kind === "device-version" &&
          action.completion.kind === "device-version" &&
          other.completion.deviceId !== action.completion.deviceId);
      if (
        (action.sharedId &&
          actions.some(
            (other) =>
              other.id !== action.id && other.sharedId === action.sharedId && incompatible(other),
          )) ||
        shared?.delivery?.captainAction?.requirements.some(
          (entry) =>
            (entry.source !== sourceId || entry.action.id !== action.id) &&
            incompatible(entry.action),
        )
      )
        throw new TaskGraphRefusal(
          "A shared action must keep the same target and completion mode. Declare separate actions instead.",
        );
      return { ...action, prerequisites };
    });
  }

  /** The declaration and source version are kept before the merge, never inferred from prose. */
  declareRequiredActions(id: string, offer: RequiredActionOffer, immediate = false): void {
    this.writer.write(() => {
      const actions = this.validateRequiredActions(id, offer.actions);
      this.writer.writeDeliveryRecords(id, { requiredActionOffer: { ...offer, actions } });
      if (immediate) this.activateRequiredActions(id);
    })();
  }

  /** Called inside successful close's transaction; receipts make restart/retry recovery idempotent. */
  activateRequiredActions(sourceId: string): void {
    const source = this.writer.mustGet(sourceId);
    const offer = source.delivery?.requiredActionOffer;
    if (!offer) return; // Historical offers are unknown, not an empty declaration.
    for (const action of offer.actions) {
      const receipt = `${sourceId}:${offer.offerId}:${action.id}`;
      // Only the rows that hold a requirement from this source or for this
      // shared action, never every task (INF-4224); read again per action,
      // since an earlier action of the same offer may have filed one.
      const holding = this.tasks.listWithRequirementFrom(
        sourceId,
        action.sharedId ? [action.sharedId] : [],
      );
      const existing = holding.find((row) =>
        row.delivery?.captainAction?.requirements.some(
          (requirement) =>
            `${requirement.source}:${requirement.offer}:${requirement.action.id}` === receipt,
        ),
      );
      if (existing) continue;
      const outstanding = holding.find(
        (row) =>
          row.status === "open" &&
          row.delivery?.captainAction?.requirements.some(
            (requirement) => requirement.source === sourceId && requirement.action.id === action.id,
          ),
      );
      const shared =
        outstanding ??
        (action.sharedId
          ? holding.find(
              (row) =>
                row.status === "open" &&
                row.delivery?.captainAction?.requirements.some(
                  (requirement) => requirement.action.sharedId === action.sharedId,
                ),
            )
          : undefined);
      const id = shared?.id ?? randomUUID().slice(0, 8);
      if (!shared)
        this.tasks.create({
          id,
          kind: "operation",
          title: shortTaskTitle(action.title),
          goal: action.criterion,
          prompt: "",
          repoId: null,
          projectId: source.projectId,
          actor: "host",
          startPolicy: "on-request",
          gate: { kind: "captain", ref: `card-fm-required-action-${id}` },
        });
      const prior = shared?.delivery?.captainAction;
      const previous = prior?.requirements.find(
        (requirement) => requirement.source === sourceId && requirement.action.id === action.id,
      );
      const changed =
        !previous ||
        previous.head !== offer.head ||
        JSON.stringify(previous.action) !== JSON.stringify(action);
      const state: CaptainAction = {
        requirements: [
          ...(prior?.requirements ?? []).filter(
            (requirement) =>
              !(requirement.source === sourceId && requirement.action.id === action.id),
          ),
          {
            source: sourceId,
            offer: offer.offerId,
            ...(offer.head ? { head: offer.head } : {}),
            action,
          },
        ],
        generation: (prior?.generation ?? 0) + (changed ? 1 : 0),
        state: changed ? "blocked" : (prior?.state ?? "blocked"),
        cardId: `card-fm-required-action-${id}`,
        presentedGeneration: prior?.presentedGeneration ?? 0,
        activatedAt: prior?.activatedAt ?? this.writer.now(),
        // A re-filing leaves a Run in Terminal still out on the step (`dropTerminalRun`).
        ...(prior?.opened ? { opened: prior.opened } : {}),
      };
      this.writer.writeDeliveryRecords(id, { captainAction: state });
      const first = state.requirements[0]?.action;
      if (first)
        this.writer.patch(id, {
          title: shortTaskTitle(first.title),
          goal: first.criterion,
          updatedAt: this.writer.now(),
        });
      // Only a dropped prerequisite unlinks; a link the first mate made stays.
      const needed = new Set(state.requirements.flatMap((entry) => entry.action.prerequisites));
      for (const dropped of previous?.action.prerequisites ?? [])
        if (!needed.has(dropped)) this.tasks.graph.unlink(dropped, id, "blocks", "host");
      this.tasks.graph.insertLink(sourceId, id, "related", "host", this.writer.now());
      for (const prerequisite of action.prerequisites) {
        if (!this.tasks.get(prerequisite))
          throw new Error(`Required action prerequisite ${prerequisite} does not exist.`);
        this.tasks.graph.insertLink(prerequisite, id, "blocks", "host", this.writer.now(), true);
      }
      this.writer.addEvent({
        taskId: id,
        at: this.writer.now(),
        actor: "host",
        kind: "note",
        text: `Required action from ${source.key}: ${action.title}`,
        data: { source: sourceId, offer: offer.offerId },
        feed: false,
      });
    }
  }

  // The story's after-merge steps (afterMergeSteps.ts).

  afterMergeRefusal(sourceId: string, steps: readonly AfterMergeStep[]): string | undefined {
    return this.afterMerge.afterMergeRefusal(sourceId, steps);
  }

  afterMergeShown(steps: readonly AfterMergeStep[]): AfterMergeShown[] {
    return this.afterMerge.afterMergeShown(steps);
  }

  activateAfterMergeSteps(sourceId: string, closedBy?: string): FiledAfterMergeStep[] {
    return this.afterMerge.activateAfterMergeSteps(sourceId, closedBy);
  }

  filedAfterMergeSteps(sourceId: string): FiledAfterMergeStep[] {
    return this.afterMerge.filedAfterMergeSteps(sourceId);
  }

  firstmateAfterMergeSteps(sourceId: string): FirstmateAfterMergeStep[] {
    return this.afterMerge.firstmateAfterMergeSteps(sourceId);
  }

  activateFirstmateSteps(sourceId: string): void {
    this.afterMerge.activateFirstmateSteps(sourceId);
  }

  /**
   * Correct the words of one requirement of an outstanding required action
   * (docs/required-actions.md, "Correcting the words"). The caller names the
   * requirement by its source task and action id, the generation it read,
   * the words to replace, why, and an operation identity; it declares that
   * this is still the same intended action, and a different one is a
   * cancellation and a new declaration instead. Only title, consequence,
   * instructions and criterion change; the original filing, target, ids,
   * prerequisites and completion mode stay. A real change moves the
   * generation, so an older confirmation offer no longer completes it, and
   * keeps its blocked, ready or deferred state. A completed or closed action
   * refuses, and nothing is written on any refusal. The same operation
   * identity answers its earlier result again.
   */
  reviseRequiredAction(
    ref: string,
    input: {
      source: string;
      actionId: string;
      expectedGeneration: number;
      patch: RequiredActionText;
      reason: string;
      operationId: string;
      sameAction: boolean;
      by: Pick<RequiredActionCorrection, "actor" | "taskId" | "label">;
      /** The action's card is on the captain's stack, so the new words are what it offers. */
      presented: boolean;
    },
  ): RequiredActionRevision {
    return this.writer.write((): RequiredActionRevision => {
      const cardRef = ref.startsWith("card-fm-required-action-")
        ? ref.slice("card-fm-required-action-".length)
        : ref;
      const row = this.tasks.resolve(cardRef);
      const action = row?.delivery?.captainAction;
      if (!row || !action) {
        return { effect: "refused", refusal: `No required action is filed as ${ref}.` };
      }
      const current = { taskId: row.id, cardId: action.cardId, generation: action.generation };
      const earlier = action.requirements.find((entry) =>
        entry.corrections?.some((correction) => correction.operationId === input.operationId),
      );
      if (earlier) {
        const kept = earlier.corrections?.find(
          (correction) => correction.operationId === input.operationId,
        );
        return {
          effect: "repeated",
          ...current,
          state: action.state,
          source: earlier.source,
          actionId: earlier.action.id,
          ...(kept ? { correction: kept } : {}),
        };
      }
      const refuse = (refusal: string): RequiredActionRevision => ({
        effect: "refused",
        refusal,
        ...current,
        state: action.state,
      });
      if (row.status !== "open" || ["confirmed", "checked", "cancelled"].includes(action.state)) {
        return refuse(
          action.state === "cancelled" || row.status === "dropped"
            ? "This required action was cancelled, so its words stay as they were."
            : "This required action is already completed, so its words stay as the captain confirmed them. Clarify the history in its card's thread instead.",
        );
      }
      if (input.expectedGeneration !== action.generation) {
        return refuse(
          `You read generation ${input.expectedGeneration}, and the action is now at generation ${action.generation}. Read it again before correcting it.`,
        );
      }
      if (!input.sameAction) {
        return refuse(
          "A correction keeps the same intended action. For a different action, cancel this one and declare the new one from its source task.",
        );
      }
      const reason = input.reason.replace(/\s+/g, " ").trim();
      if (!reason) return refuse("A correction needs its reason.");
      const sourceId = this.tasks.resolve(input.source)?.id ?? input.source;
      const index = action.requirements.findIndex(
        (entry) => entry.source === sourceId && entry.action.id === input.actionId,
      );
      const requirement = action.requirements[index];
      if (!requirement) {
        const named = action.requirements
          .map(
            (entry) => `${this.tasks.get(entry.source)?.key ?? entry.source} / ${entry.action.id}`,
          )
          .join(", ");
        return refuse(
          `No requirement of this action was filed by ${input.source} as ${input.actionId}. Its requirements: ${named}.`,
        );
      }
      const patch = Object.fromEntries(
        REQUIRED_ACTION_TEXT_FIELDS.flatMap((field) =>
          input.patch[field] !== undefined ? [[field, input.patch[field]]] : [],
        ),
      ) as RequiredActionText;
      const candidate = { ...requirement.action, ...patch };
      const parsed = requiredActionSchema.safeParse(candidate);
      if (!parsed.success) {
        return refuse(
          `The corrected words do not fit a required action: ${zodRefusal(parsed.error, { input: candidate, prefix: "patch" })}`,
        );
      }
      const next: RequiredAction = parsed.data;
      const changed = REQUIRED_ACTION_TEXT_FIELDS.filter(
        (field) => JSON.stringify(next[field]) !== JSON.stringify(requirement.action[field]),
      );
      if (changed.length === 0) {
        return {
          effect: "unchanged",
          ...current,
          state: action.state,
          source: sourceId,
          actionId: input.actionId,
        };
      }
      const generation = action.generation + 1;
      const correction: RequiredActionCorrection = {
        operationId: input.operationId,
        actor: input.by.actor,
        ...(input.by.taskId ? { taskId: input.by.taskId } : {}),
        label: input.by.label,
        at: this.writer.now(),
        reason: cutText(reason, 500),
        generation,
        previous: Object.fromEntries(
          changed.map((field) => [field, requirement.action[field]]),
        ) as RequiredActionText,
      };
      const requirements = action.requirements.map((entry, at) =>
        at === index
          ? { ...entry, action: next, corrections: [...(entry.corrections ?? []), correction] }
          : entry,
      );
      const state: CaptainAction = {
        ...action,
        requirements,
        generation,
        ...(input.presented ? { presentedGeneration: generation } : {}),
      };
      this.writer.writeDeliveryRecords(row.id, { captainAction: state });
      const first = requirements[0]?.action;
      if (
        first &&
        index === 0 &&
        changed.some((field) => field === "title" || field === "criterion")
      )
        this.writer.patch(row.id, {
          title: shortTaskTitle(first.title),
          goal: first.criterion,
          updatedAt: this.writer.now(),
        });
      this.writer.addEvent({
        taskId: row.id,
        at: correction.at,
        actor: input.by.actor === "firstmate" ? "firstmate" : "crewmate",
        kind: "note",
        text: `${correction.label} corrected the required action's ${changed.join(", ")}: ${correction.reason}`,
        data: {
          source: sourceId,
          action: input.actionId,
          generation,
          operationId: input.operationId,
          previous: correction.previous,
          ...(input.by.taskId ? { contributor: input.by.taskId } : {}),
        },
        feed: false,
      });
      return {
        effect: "revised",
        ...current,
        generation,
        state: state.state,
        source: sourceId,
        actionId: input.actionId,
        changed,
        correction,
      };
    })();
  }

  captainActionReady(id: string): boolean {
    return stepWaits(this.tasks.graph, this.tasks.get(id)).ready;
  }

  presentCaptainAction(id: string): CaptainAction | undefined {
    const row = this.tasks.get(id);
    const action = row?.delivery?.captainAction;
    if (!row || !action || !this.captainActionReady(id)) return undefined;
    const next: CaptainAction = {
      ...action,
      state: "ready",
      presentedGeneration: action.generation,
      ...keptStepTag(this.tasks.graph, row),
    };
    this.writer.writeDeliveryRecords(id, { captainAction: next });
    return next;
  }

  /**
   * "blocked" waits for work it needs; `opened` marks a Run in Terminal still out, and a
   * deferral keeps it, since only the run's own result or loss ends it (`dropTerminalRun`).
   */
  deferCaptainAction(id: string, to?: Pick<CaptainAction, "state" | "opened">): void {
    const action = this.tasks.get(id)?.delivery?.captainAction;
    if (!action || this.tasks.get(id)?.status !== "open") return;
    this.writer.writeDeliveryRecords(id, {
      captainAction: { ...action, state: "deferred", ...to },
    });
  }

  /**
   * A Run in Terminal was heard or lost: `opened` goes. Its start put the card away as
   * deferred; an open step a wait holds now waits as blocked instead, so the sweep shows it
   * once its waits clear, whichever wait came during the run: work linked meanwhile marks
   * nothing blocked while the card is away (`holdRequiredAction`), unlike a tag or event wait.
   */
  dropTerminalRun(id: string): void {
    const record = this.tasks.get(id);
    const action = record?.delivery?.captainAction;
    if (!action?.opened) return;
    const { opened: _heard, ...kept } = action;
    if (record?.status === "open" && !this.captainActionReady(id)) kept.state = "blocked";
    this.writer.writeDeliveryRecords(id, { captainAction: kept });
  }

  /** Only the captain's button, a fresh typed observation or their terminal's exit 0 finish this. */
  completeCaptainAction(
    id: string,
    generation: number,
    mode: "confirmed" | "checked" | "ran",
    ran?: { runId: string; computer: string },
  ): boolean {
    return this.writer.write(() => {
      const action = this.tasks.get(id)?.delivery?.captainAction;
      if (!action || !this.captainActionReady(id) || action.generation !== generation) return false;
      if (!completionAllowed(action, generation, mode, ran)) return false;
      const kept = mode === "ran" && ran ? { ran } : {};
      const state = mode === "checked" ? "checked" : "confirmed";
      const next: CaptainAction = { ...action, state, completedAt: this.writer.now(), ...kept };
      this.writer.writeDeliveryRecords(id, { captainAction: next });
      this.tasks.close(id, {
        status: "done",
        reason: "answered",
        actor: mode === "checked" ? "host" : "captain",
        text: captainActionResult(next),
        data: { generation, requirements: action.requirements, ...kept },
      });
      return true;
    })();
  }
}
