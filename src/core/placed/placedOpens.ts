import { randomUUID } from "node:crypto";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { awayWord } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { catalogEntry } from "@shared/providers";
import type { PlacedSpec, WorkOrderChannel, WorkOrderResponse } from "@shared/work";
import { DeviceOutOfReachError } from "../connection/connection";
import {
  ComputerBehindError,
  type ContractChangeName,
  contractChange,
} from "../connection/contractChanges";
import { crewmateResumeToken } from "../orchestrator/crewSession";
import { errorText } from "../personal/errorText";
import { compactionNow } from "../session/compaction";
import type { ControlProfile, SessionBackend, SessionSpec } from "../session/session";
import {
  FRESH_OPEN,
  NeedsNewConversation,
  NothingOpenedThere,
  NotOpenThere,
  OPEN_NOT_OPENED,
  type PlacedHost,
  REATTACH_ONLY_OPEN,
} from "./crewMachines";
import type { PersonalSync } from "./personalSync";
import { replayReport } from "./placedCallbacks";
import type { PlacedCopies } from "./placedCopies";
import { PlacedSession } from "./placedSession";
import type { PlacedSessionsOptions } from "./placedSessions";
import {
  approvalNow,
  approvalRefusal,
  askedSpec,
  askReopen,
  CREW_APPROVAL,
  confirmedSpec,
  FENCED_READER,
  type HeldSpec,
  hooksNow,
  hooksRefusal,
  type OpenTakes,
  openWithBrowserPolicy,
  PERSONAL_HOOKS,
  POLICY_SKILL_SWITCHES,
  type ReopenProgress,
  readyPlacedPrompt,
  reopenedSpec,
  requireGrantRefresh,
  sameModel,
  takesSpeed,
  withReplacementBrowser,
  withToolsNow,
} from "./placedSpecs";
import { type Device, heldSession, type Placed, trackPlacedReopen } from "./placedState";

/**
 * The opens the home asks of a computer that runs work, for `PlacedSessions`
 * (docs/helper.md, "The home's side"): a crewmate's conversation opened
 * there through that computer's factories ("Factories"), and opened there
 * again from its record for the session this Mac still holds ("That
 * computer restarts").
 */

const BROWSER_POLICY = contractChange("task-browser-policy");
const JOINED_CREW_PROMPT = contractChange("joined-crew-prompt");
/** The idle form of the detach order (`idle-let-go.md`). */
const IDLE_LET_GO = contractChange("idle-let-go");
/** The steer order's `first` (`steer-first.md`). */
const STEER_FIRST = contractChange("steer-first");

/** What asking opens reads of the home's side (`PlacedSessions`). */
export type OpensReach = {
  /** The supervisor, once it exists. */
  host(): PlacedHost | undefined;
  log(line: string): void;
  /** The task's state, kept from the first ask on (`loadPlaced`). */
  load(task: string, deviceId: string): Placed;
  device(deviceId: string): Device;
  nameOf(deviceId: string): string;
  listsChange(deviceId: string, change: ContractChangeName): boolean;
  /** Keeps whether a conversation held here is refused there until accepted again (`PlacedLedger.refused`). */
  refuseHeld(taskId: string, refused: boolean): void;
  /** What the computer takes, as the spec an open asks there reads it. */
  readonly takes: OpenTakes;
  /** The home's personal set on each computer, sent before a conversation that reads it opens. */
  readonly personal: PersonalSync | undefined;
  /** The tasks' working copies there, whose project a prompt follows first. */
  readonly copies: PlacedCopies;
};

export class PlacedOpens {
  constructor(
    private readonly options: Pick<
      PlacedSessionsOptions,
      "tasks" | "devices" | "profiles" | "reachOf" | "now" | "browsers"
    >,
    private readonly reach: OpensReach,
  ) {}

  async open(
    deviceId: string,
    backend: SessionBackend,
    controlProfile: ControlProfile,
    spec: SessionSpec,
  ): Promise<PlacedSession> {
    refuseUnheld(deviceId, backend, spec);
    const device = this.reach.device(deviceId);
    if (!this.options.devices.inReach(deviceId) || !device.roster)
      throw new DeviceOutOfReachError(
        `${this.reach.nameOf(deviceId)} is ${awayWord(this.options.reachOf?.(deviceId) === "connecting")}, so the conversation waits`,
        { deviceId },
      );
    // An older computer's host rebuilds the spec with the whole coding set,
    // so a fenced session would lose its fence there; placement keeps an
    // unsafe data reader at the home for such a computer (`TaskPlacement`).
    // Its change list is read once it is in reach, as the reopen's gates do.
    if (spec.fenced && !this.reach.listsChange(deviceId, FENCED_READER))
      throw new ComputerBehindError(
        `${this.reach.nameOf(deviceId)} must be updated before it can hold an unsafe data reader's fenced conversation.`,
        deviceId,
        FENCED_READER,
      );
    if (spec.runbookSkills?.length && !this.options.devices.takesCurrentWork(deviceId))
      throw new Error(
        `Update Infinitary on ${this.reach.nameOf(deviceId)} before it can receive this task's runbook skills.`,
      );
    const resume = crewmateResumeToken(spec.shape.record.resume);
    const supportsSpeed = takesSpeed(this.options.devices.version(deviceId)?.contract);
    if (spec.speed && !supportsSpeed) {
      const model = spec.model ?? { provider: "openai-codex", id: "This model" };
      const requested = await spec.speed.requested(model);
      if (requested !== "standard")
        spec.speed.record(model, {
          requested,
          sent: "standard",
          reason:
            "the computer running this task has not confirmed support for crew speed settings",
        });
    }
    const placedSpec = askedSpec(backend, spec, {
      deviceId,
      resume,
      speed: supportsSpeed,
      roster: device.roster,
      takes: this.reach.takes,
      project: this.options.tasks.get(spec.owner)?.projectId ?? null,
      taskKey: this.options.tasks.get(spec.owner)?.key,
    });
    // The home's set reaches it before a conversation that reads it opens (a failed send keeps it).
    if (spec.personalResources) await this.reach.personal?.bring(deviceId);
    const task = spec.owner;
    const placed = this.reach.load(task, deviceId);
    const refresh = this.options.browsers?.()?.legacyRefreshRequired?.(deviceId, task);
    if (refresh && placedSpec.reattach) throw new NeedsNewConversation(task);
    if (refresh)
      requireGrantRefresh(
        deviceId,
        this.reach.nameOf(deviceId),
        this.reach.listsChange(deviceId, FRESH_OPEN),
      );
    const outcome = await this.askOpen(
      deviceId,
      task,
      refresh ? { ...placedSpec, fresh: true } : placedSpec,
    );
    if ("notOpened" in outcome) throw new NothingOpenedThere(outcome.notOpened, outcome.leftOut);
    if (!("state" in outcome)) throw new NeedsNewConversation(task);
    const { state } = outcome;
    placed.reopening = undefined;
    const recordDir = spec.shape.record.dir;
    placed.record.dir = recordDir;
    // The spec open there; one adopted on another model than asked has none until a reopen confirms one.
    const { reattach: _reattach, notOpened: _notOpened, fresh: _fresh, ...opened } = placedSpec;
    if (sameModel(state.model, opened.model)) placed.spec = confirmedSpec(opened, state);
    // The first prompt can retire this marker because routing accepted the conversation before giving it words.
    let acceptedReplacement = outcome.browserlessReplacement ?? refresh;
    placed.reopenOwed = state.streaming;
    // The conversation as it lives there: a live one kept on another backend
    // than this asked for resumes and is followed as that backend's.
    const live =
      state.backend === backend
        ? controlProfile
        : {
            ...(this.options.profiles[state.backend as "pi" | "claude" | "antigravity"] ??
              state.controlProfile),
            backgroundWork: "client" as const,
          };
    let turnOrigin: string | undefined;
    const session: PlacedSession = new PlacedSession(
      {
        task,
        backend: state.backend,
        recordDir,
        callbacks: spec.callbacks,
        order: async <C extends WorkOrderChannel>(channel: C, args: unknown) => {
          // A reopen asks first and routes before it opens: words wait for
          // that open, and go back to their lane unspent if it did not open.
          const words = channel === "inf:session:prompt" || channel === "inf:session:steer";
          if (words && (await placed.reopening) === false) throw new NotOpenThere(task);
          if (channel === "inf:session:prompt") {
            // A computer that would serve the working copy's skills anyway
            // takes no words: the task waits, open, for its update and carries
            // on by itself once it lists the change (docs/managed-policy.md).
            if (spec.noRepositorySkills && !this.reach.listsChange(deviceId, POLICY_SKILL_SWITCHES))
              throw new ComputerBehindError(
                m.settingsPolicyRepositorySkillsBehind({ computer: this.reach.nameOf(deviceId) }),
                deviceId,
                POLICY_SKILL_SWITCHES,
              );
            if (state.backend === "claude") {
              if (!this.options.devices.version(deviceId)) throw new DeviceOutOfReachError();
              if (!this.reach.listsChange(deviceId, JOINED_CREW_PROMPT))
                throw new ComputerBehindError(
                  `${this.reach.nameOf(deviceId)} must be updated before it can safely deliver a message to this Claude conversation.`,
                  deviceId,
                  JOINED_CREW_PROMPT,
                );
            }
            const behind = approvalRefusal(spec, deviceId, (change) =>
              this.reach.listsChange(deviceId, change),
            );
            if (behind) throw behind;
            const hooksBehind = hooksRefusal(spec, deviceId, (change) =>
              this.reach.listsChange(deviceId, change),
            );
            if (hooksBehind) throw hooksBehind;
            turnOrigin = await this.reach.copies.followProject(deviceId, task, turnOrigin);
            // A reopen that began while the project was followed is waited for too.
            if ((await placed.reopening) === false) throw new NotOpenThere(task);
          }
          if (channel === "inf:session:prompt") {
            await readyPlacedPrompt({
              browser: this.options.browsers?.(),
              device: deviceId,
              task,
              placed: () => placed.spec,
              eligible:
                this.reach.device(deviceId).roster?.browsers === true &&
                (spec.browserEligible === true || !!spec.callbacks?.browser),
              ...(acceptedReplacement ? { accepted: acceptedReplacement } : {}),
              replace: async (refresh) => {
                await this.reopen(placed, session, deviceId, false, refresh);
                return placed.reopening;
              },
            });
            acceptedReplacement = undefined;
          } else if (words) {
            const browser = this.options.browsers?.();
            await browser?.beforeWork?.(deviceId, task);
            if (browser?.legacyRefreshRequired?.(deviceId, task)) throw new NotOpenThere(task);
          }
          return this.options.devices.ask(deviceId, channel, args) as Promise<WorkOrderResponse<C>>;
        },
        // The home's summary rule as it is now, so a changed Settings
        // choice reaches the conversation at its next message (`summary-point.md`).
        compaction: () => compactionNow(spec.compaction),
        // Never sent to a computer without the change, which `order` refuses first.
        approval: () =>
          this.reach.listsChange(deviceId, CREW_APPROVAL) ? approvalNow(spec) : undefined,
        // Never sent to a computer without the change, which `order` refuses first.
        hooks: () =>
          this.reach.listsChange(deviceId, PERSONAL_HOOKS) ? hooksNow(spec) : undefined,
        inReach: () => this.options.devices.inReach(deviceId),
        takesIdleLetGo: () => this.reach.listsChange(deviceId, IDLE_LET_GO),
        takesFirstSteer: () => this.reach.listsChange(deviceId, STEER_FIRST),
        copy: () => placed.record.copy(),
        interrupted: () =>
          `${this.reach.nameOf(deviceId)} quit before this turn finished, so its messages go again.`,
        unheard: () =>
          `${this.reach.nameOf(deviceId)} no longer runs this turn, and its end never arrived here, so its messages go again.`,
        released: (released) => {
          if (placed.session === released) {
            placed.session = undefined;
            placed.reopening = undefined;
            placed.openCalls.clear();
            placed.endedCalls.clear();
            placed.record.cancelLive();
          }
        },
      },
      live,
      state,
    );
    placed.session = session;
    // Follow a turn from the roster only if it belongs to the conversation the computer just
    // opened, with the open's state: a replacement resuming the same record keeps its id.
    const there = device.roster?.tasks.get(task);
    if (there?.state?.sessionId === state.sessionId)
      session.adopt({ ...there, state }, there.seq >= placed.through);
    // A report its turn already gave before this Mac restarted, once its owner listens.
    const replays = placed.replays.filter((replay) => replay.after <= placed.through);
    placed.replays = placed.replays.filter((replay) => replay.after > placed.through);
    if (replays.length > 0)
      session.onceHeard(() => {
        placed.replaying = (async () => {
          for (const line of replays) await replayReport(session, line);
        })();
      });
    return session;
  }

  /**
   * Opens the conversation there again, from where its record ends, for the
   * session this Mac still holds; the lane waits until it is open, and until
   * the supervisor took a conversation that started over there. Tool names
   * are what that computer allows now, so a version-gated tool arrives
   * without this Mac restarting.
   */
  reopen(
    placed: Placed,
    session: PlacedSession,
    deviceId: string,
    owed = false,
    refresh?: { browser: boolean; revocation?: string },
  ): Promise<void> {
    // Still this computer's, in the session this Mac holds, after each wait.
    const ours = () => heldSession(placed) === session && placed.deviceId === deviceId;
    const letGo = () => {
      if (ours()) this.reach.host()?.letGo?.(placed.task);
      return false;
    };
    const previous =
      placed.spec && withToolsNow(placed.spec, this.reach.host()?.toolsNow?.(placed.task));
    if (refresh)
      requireGrantRefresh(
        deviceId,
        this.reach.nameOf(deviceId),
        this.reach.listsChange(deviceId, FRESH_OPEN),
      );
    const opened = withReplacementBrowser(previous, refresh);
    if (previous) placed.spec = previous;
    // Adopted on another model than it asked, it takes no words: the next turn resumes anew.
    if (!opened) {
      placed.reopening = Promise.resolve(false);
      letGo();
      return Promise.resolve();
    }
    const resume = session.resumeToken();
    // One that failed leaving nothing new there says so, when it can (`open-not-opened.md`).
    const notOpened = this.reach.listsChange(deviceId, OPEN_NOT_OPENED) ? { notOpened: true } : {};
    const ask = (spec: PlacedSpec) =>
      this.askOpen(deviceId, placed.task, {
        ...spec,
        ...(resume ? { resume } : {}),
        ...notOpened,
        ...(refresh ? { fresh: true } : {}),
      });
    // One that keeps only what it holds opens nothing before the home routed it (`reattach-only-open.md`).
    const reattachOnly = this.reach.listsChange(deviceId, REATTACH_ONLY_OPEN);
    const progress: ReopenProgress = { asked: opened, anew: false };
    const asking = askReopen(progress, {
      reattachOnly,
      held: owed,
      refused: placed.ledger.refused(),
      replace: refresh !== undefined,
      ours,
      ask,
      route: (attach) => this.reach.host()?.reopenModel?.(placed.task, deviceId, attach),
      letGo,
      creating: () => this.reach.refuseHeld(placed.task, true),
    });
    // True once the conversation is open there for this session's words.
    const reopening: Promise<boolean> = asking
      .then(async (answer) => {
        if (!answer) return false;
        // Nothing opened on the routed pick there: the next open routes among the rest.
        if ("notOpened" in answer && ours()) progress.routed?.passOver();
        if (!("state" in answer)) return letGo();
        const { state } = answer;
        placed.reopenOwed = state.streaming;
        const spec = await reopenedSpec(progress, state, {
          ours,
          letGo,
          refuse: () => this.reach.refuseHeld(placed.task, true),
          kept: () => this.reach.host()?.modelKept?.(placed.task, deviceId),
        });
        if (spec === false || !ours()) return false;
        if (spec) placed.spec = spec;
        const replacement = answer.browserlessReplacement ?? refresh?.revocation;
        if (replacement)
          this.options.browsers?.()?.legacyRefreshed?.(deviceId, placed.task, replacement);
        session.reopened(state);
        if (!session.letGo) this.reach.host()?.reopened(placed.task);
        return true;
      })
      .catch((caught: unknown) => {
        this.reach.log(`could not open ${placed.task} there again: ${errorText(caught)}`);
        if (
          refresh &&
          (caught instanceof ComputerBehindError || caught instanceof DeviceOutOfReachError)
        )
          throw caught;
        return letGo();
      });
    return trackPlacedReopen(placed, reopening, this.options.now(), () => {
      if (owed) this.reach.host()?.settled(placed.task);
    });
  }

  private async askOpen(deviceId: string, task: string, spec: PlacedSpec) {
    const placed = this.reach.load(task, deviceId);
    placed.asking += 1;
    try {
      while (placed.cleaning) await placed.cleaning;
      const browser = this.options.browsers?.();
      // A roster can guide the request, but only a fresh open cannot return an earlier shell.
      const roster = this.reach.device(deviceId).roster;
      const held = roster?.tasks.get(task);
      const freshBrowserless =
        browser &&
        !spec.reattach &&
        !spec.browser &&
        !placed.spec &&
        roster?.browsers === true &&
        !this.reach.listsChange(deviceId, BROWSER_POLICY) &&
        (!held || (held.workingCopy && !held.open && !held.closed && !held.running)) &&
        this.reach.listsChange(deviceId, FRESH_OPEN);
      const asked = freshBrowserless ? { ...spec, fresh: true as const } : spec;
      return await openWithBrowserPolicy(deviceId, task, asked, browser, () =>
        this.options.devices.ask(deviceId, "inf:session:open", [
          { orderId: `open:${task}:${randomUUID()}`, task, spec: asked },
        ]),
      );
    } finally {
      placed.asking -= 1;
    }
  }
}

/**
 * Refuses a session a conversation held on another computer cannot serve:
 * one for another computer or backend, one that is not rolling, and one
 * that is not a crewmate's conversation.
 */
function refuseUnheld(
  deviceId: string,
  backend: SessionBackend,
  spec: SessionSpec,
): asserts spec is HeldSpec {
  const name =
    backend === "pi"
      ? "A Pi session"
      : backend === "claude"
        ? "A Claude session"
        : (catalogEntry(ANTIGRAVITY_PROVIDER_ID)?.name ?? backend);
  if (spec.machine !== deviceId)
    throw new Error(`${name} held on another computer cannot run on machine ${spec.machine}.`);
  if (spec.binding.backend !== backend)
    throw new Error(
      `${name} held on another computer cannot serve a ${spec.binding.backend} binding.`,
    );
  if (spec.shape.turns !== "rolling")
    throw new Error(
      `${name} held on another computer serves the coding built-ins on a rolling session only.`,
    );
  if (spec.builtins !== "coding")
    throw new Error(`${name} held on another computer holds a crewmate's conversation only.`);
}
