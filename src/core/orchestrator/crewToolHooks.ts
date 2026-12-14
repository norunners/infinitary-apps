import { homedir } from "node:os";
import { join } from "node:path";
import type { CheckChangeInput } from "@shared/checkRepair";
import { type SpeedSelection, speedNote } from "@shared/crewSpeed";
import { COMPUTER, HOME } from "@shared/deviceNames";
import type { FmEvent } from "@shared/events";
import { formatDurationShort } from "@shared/quotaSignals";
import { isPullRepair } from "@shared/routingPolicy";
import { planOf } from "@shared/taskPlan";
import { branchWorkGoesInto, goesIntoOwnBranch } from "@shared/workingBranch";
import {
  CARD_AXI_COMMAND,
  CHANGE_AXI_COMMAND,
  isBridgedAppTool,
  TASK_AXI_COMMAND,
} from "../axi/appToolRegistry";
import { type ContractChangeName, contractChange } from "../connection/contractChanges";
import { protectedPlaces } from "../files/fileReach";
import type {
  DownloadArtifactInput,
  GithubReadInput,
  GithubWriteInput,
  ReadWorkflowInput,
} from "../forge";
import { hostEnv } from "../hostEnv";
import { knowledgeBinding } from "../knowledge/knowledgeTools";
import {
  crewmateCardBodiesDir,
  crewmateCardPicturesDir,
  crewmateEvidenceDir,
  crewmateHandoverDir,
  crewmateSessionsDir,
  crewmateTempDir,
} from "../paths";
import type { PanelPlaceResult } from "../personal/personalExtensions";
import { renderPlaceText } from "../pi/panelTools";
import { forOlderComputer } from "../secrets/elsewhere";
import { followCompletions } from "../session/followCompletions";
import {
  type LimitedRequest,
  RequestLimit,
  throwIfGivenUp,
  untilLimit,
} from "../session/requestLimit";
import { LOCAL_MACHINE_ID, type ModelSession, type SessionEvent } from "../session/session";
import { wrapToolSlots } from "../session/toolCrossing";
import type { SecretUsesElsewhere } from "../session/tools";
import {
  queryTasksAsync,
  type TaskQueryInput,
  type TaskQueryReach,
  type TaskQueryRow,
} from "../tasks/taskQuery";
import type { WebReadInput } from "../web/publicPage";
import { withCommitName } from "../workspace/commitName";
import { cardMutationText } from "./cardMutationText";
import { declareRunCheck } from "./checkRepair";
import type { CrewCore } from "./crewCore";
import { heardDirections } from "./crewDirections";
import { CrewmatePrograms } from "./crewmatePrograms";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import type { PersonalLiveDelegate } from "./crewSupervisorOptions";
import { readerReport, readerReportRefusal } from "./readerData";
import { servedNewestBody, servedNewestWords, servedResolutionForTask } from "./readerResolution";
import { deliverableOf } from "./workShape";

const SECRET_USE_CONFIRMATION = contractChange("secret-use-confirmation");
/** Allow for this task on a computer that runs work (`secret-task-yes-elsewhere.md`). */
const SECRET_TASK_YES_ELSEWHERE = contractChange("secret-task-yes-elsewhere");

/**
 * A task's uses as `machine` reads them: the typed confirmation refusal only
 * where that computer listed `secret-use-confirmation`, `forOlderComputer`'s
 * answer otherwise; and the computer marked `inPlace`, so its runs can be
 * allowed for their task, only where it listed `secret-task-yes-elsewhere`.
 */
export function usesForComputer<T extends Pick<SecretUsesElsewhere, "use">>(
  uses: T,
  machine: string,
  machines?: { listsChange?(machine: string, change: ContractChangeName): boolean },
): T {
  const inPlace = machines?.listsChange?.(machine, SECRET_TASK_YES_ELSEWHERE) === true;
  const confirmation = machines?.listsChange?.(machine, SECRET_USE_CONFIRMATION) === true;
  if (!inPlace && confirmation) return uses;
  return {
    ...uses,
    use: async (computer, input) => {
      const answer = await uses.use(inPlace ? { ...computer, inPlace: true } : computer, input);
      return confirmation ? answer : forOlderComputer(answer);
    },
  };
}

/** The events that are the model writing: a turn at work, never one ending. */
const MODEL_OUTPUT: ReadonlySet<FmEvent["type"]> = new Set([
  "assistant_delta",
  "thinking_delta",
  "tool_start",
]);

/**
 * What a crewmate's session calls back into the host
 * (docs/architecture.md section 2): its tools' hooks - cards, reports,
 * knowledge, the panel, where the project lives and the task's commands -
 * and its session events, which are its task's activity and reach the
 * feed. Shares the crew's state through `CrewCore`.
 */
export class CrewToolHooks {
  private readonly programs: CrewmatePrograms;
  /** The home's limit on each request a crewmate's own tool asks (INF-7527 part B). */
  readonly requests: RequestLimit;

  constructor(private readonly core: CrewCore) {
    this.programs = new CrewmatePrograms(core);
    this.requests = new RequestLimit({
      now: () => core.now(),
      onLimit: (limited) => this.requestLimited(limited),
      ...(core.options.scheduleRequestLimit ? { schedule: core.options.scheduleRequestLimit } : {}),
    });
  }

  crewmateHooks(
    task: TaskRuntime,
    personal: PersonalLiveDelegate | undefined,
  ): Omit<CrewmateSpec, "taskId" | "machineId" | "cwd"> {
    return this.limited(task.id, this.unlimitedHooks(task, personal));
  }

  /**
   * Every hook behind one of the app's own tools answers within the home's
   * limit, on this Mac and for a computer that runs work alike, since both
   * reach the home through these hooks. A late answer of the work behind a
   * limited request changes nothing the crewmate heard.
   */
  private limited<H extends Omit<CrewmateSpec, "taskId" | "machineId" | "cwd">>(
    taskId: string,
    hooks: H,
  ): H {
    return wrapToolSlots(
      hooks,
      (tool, channel, call) =>
        (...args) =>
          this.requests.run(taskId, tool, channel, () => call(...args)),
    );
  }

  /**
   * A request the home answered at its limit: the task's timeline names it
   * and the step it stopped at, and a second in a row of the same tool wakes
   * the first mate, since the crewmate's repeat met the same stuck step.
   */
  private requestLimited(limited: LimitedRequest): void {
    if (!this.core.options.tasks.get(limited.taskId)) return;
    this.core.options.tasks.note(
      limited.taskId,
      `answered ${limited.tool} for the crewmate after ${formatDurationShort(limited.waitedMs)} with no progress; its last step: ${limited.step}`,
      { news: true },
    );
    const task = this.core.tasks.get(limited.taskId);
    if (!limited.again || !task) return;
    this.core.routeCrewEvent(
      limited.taskId,
      {
        once: `request-limit:${limited.taskId}:${limited.since}`,
        facts: {
          kind: "request-limit",
          task: { id: task.id, title: task.title },
          crewmate: task.crewmate,
          tool: limited.tool,
          step: limited.step,
        },
      },
      "agent",
    );
  }

  private unlimitedHooks(
    task: TaskRuntime,
    personal: PersonalLiveDelegate | undefined,
  ): Omit<CrewmateSpec, "taskId" | "machineId" | "cwd"> {
    // On a computer that runs work, its tools write where they run: the
    // crewmate is told that computer's folders.
    const machine = this.core.facts.machineOf(task.id);
    const there =
      machine === LOCAL_MACHINE_ID
        ? undefined
        : this.core.options.machines?.folders(machine, task.id);
    // An unsafe data reader holds strangers' words, so it gets no shell and none
    // of the commands that ride it, no program, and no read of the captain's
    // record or saved knowledge (docs/agents-reach.md, "An unsafe data reader").
    const record = this.core.options.tasks.get(task.id);
    const reader = record?.shape?.unsafe_data_reader === true;
    const project = record?.repoId ? this.core.options.repos.get(record.repoId) : undefined;
    const workBranch = record?.repoId ? branchWorkGoesInto(record, project) : undefined;
    return {
      ...(workBranch ? { workBranch } : {}),
      ...(workBranch && goesIntoOwnBranch(record, project) ? { ownBranch: true } : {}),
      ...(reader ? { fenced: true as const } : {}),
      onSpeed: (model, selection) => this.noteSpeed(task.id, model, selection),
      ...(this.core.options.actionGate
        ? {
            actionGate: (action, signal, approval) =>
              this.core.options.actionGate?.(task.id, machine, action, signal, approval) ??
              Promise.reject(new Error("No action gate.")),
          }
        : {}),
      ...(this.core.options.hooks
        ? {
            hooks: {
              runs: () =>
                this.core.options.hooks?.runsFor(
                  this.core.options.tasks.get(task.id)?.repoId ?? null,
                  this.core.options.policyOf?.(task.id),
                ) ?? [],
              context: { copies: this.core.options.hooks.copies(), owner: task.id },
            },
          }
        : {}),
      requestedSpeed: (model) =>
        this.core.options.tasks.get(task.id)?.shape?.override_speed ??
        this.core.options.crewSpeed?.(model) ??
        "standard",
      picturesDir: there?.cards ?? crewmateCardPicturesDir(this.core.options.paths, task.id),
      cardBodiesDir: there?.cardBodies ?? crewmateCardBodiesDir(this.core.options.paths, task.id),
      evidenceDir: there?.evidence ?? crewmateEvidenceDir(this.core.options.paths, task.id),
      tempDir: there?.temp ?? crewmateTempDir(this.core.options.paths, task.id),
      // A task on another computer keeps its reported files there and sends them home.
      ...(machine === LOCAL_MACHINE_ID
        ? {
            handoverDir: crewmateHandoverDir(this.core.options.paths, task.id),
            protectedPlaces: protectedPlaces({
              userData: this.core.options.paths.userData,
              home: hostEnv().HOME ?? homedir(),
            }),
          }
        : {}),
      // A task held on another computer checks its recordings and fonts where it runs.
      ...(machine === LOCAL_MACHINE_ID && this.core.options.mediaProbe
        ? { mediaProbe: this.core.options.mediaProbe }
        : {}),
      ...(machine === LOCAL_MACHINE_ID && this.core.options.typefaceProbe
        ? { typefaceProbe: this.core.options.typefaceProbe }
        : {}),
      contributionNotes: true,
      onCard: (card) =>
        card.presentationRevision === undefined
          ? this.core.crewmateCards.crewmateCardWrite(task, card)
          : this.core.crewmateCards.afterRedraw(task.id, () =>
              this.core.crewmateCards.crewmateCardWrite(task, card),
            ),
      onCardRefused: (refusal) => this.core.crewmateCards.recordCardRefusal(task, refusal),
      onCloseCard: (input) =>
        this.core.closeCard(input.cardId, { kind: "crewmate", taskId: task.id }, input.reason),
      // A reader's follow-up naming an issue is an offer row the captain files
      // (docs/agents-reach.md, "A reader's offer rows"); any other is filed now.
      onFollowup: (input) =>
        input.issue !== undefined || input.offer !== undefined || input.startAs !== undefined
          ? this.core.buildRows.keep(task.id, input)
          : this.core.reportIntake.fileFollowup(task, input),
      // Served only where a program can run (docs/programs.md, "Starting a program").
      ...(!reader && this.programs.servedTo(task.id)
        ? { onStartProgram: (input) => this.programs.start(task, input) }
        : {}),
      onProgress: (text, plan) => this.core.reportIntake.noteProgress(task, text, plan),
      onReport: (text, summary, declared) => {
        if (!reader) return this.core.turns.recordReportFromSession(task, text, summary, declared);
        const refused = readerReportRefusal(declared);
        if (refused) throw new Error(refused);
        return this.core.turns.recordReportFromSession(
          task,
          ...readerReport(text, declared, Date.now()),
        );
      },
      onReply: (input) => this.core.cards.replyFromCrewmate(task.id, input),
      onReviseRequiredAction: (input) =>
        cardMutationText(
          this.core.cards.reviseRequiredAction({ actor: "crewmate", taskId: task.id }, input),
        ),
      ...(reader
        ? {}
        : {
            onReadCard: (cardId: string) => this.core.crewmateCards.readCard(cardId),
            onQueryTasks: (input: TaskQueryInput) => this.queryTasks(input),
            ...this.knowledgeHooks(task, machine),
            ...this.panelToolHooks(task, personal),
          }),
      ...this.forgeToolHooks(task),
      ...(reader ? this.readerIntegrationHooks(task) : this.taskCommandHooks(task, machine)),
    };
  }

  /**
   * An unsafe data reader's integrations, as typed tools since it has no
   * shell for the command: its task's rules, every answer fenced whole, and
   * every call that waits kept on its one approval card
   * (`IntegrationsService.forReader`).
   */
  private readerIntegrationHooks(
    task: TaskRuntime,
  ): Pick<CrewmateSpec, "onIntegrations" | "onUseIntegration"> {
    const reach = this.core.options.integrations?.forReader?.(task.id);
    if (!reach) return {};
    return {
      onIntegrations: async ({ name }) => {
        if (name === undefined) return JSON.stringify({ integrations: await reach.list() });
        const shown = await reach.show(name);
        return "refused" in shown ? String(shown.text) : JSON.stringify(shown);
      },
      onUseIntegration: async (input) =>
        (await reach.call(input.name, input.action, input.input ?? {}, undefined, input.reason))
          .text,
    };
  }

  /**
   * The task's commands in its crewmate's shell: its integrations, through
   * `infinitary-integrations-axi` (docs/integrations.md), and the task's own
   * browser, through `infinitary-browser-axi` (docs/axi-commands.md). They
   * run on the computer the task runs on, beside that shell: on this Mac
   * through this Mac's task channel, and on a computer that runs work
   * through its roster's `taskCommands` capability (`browsers` only for a
   * legacy roster that omits it). The browser also needs the worker's own
   * browser capability and the task's policy to allow it. Integrations stay
   * this Mac's; a worker on the current work major asks this Mac for each
   * call (docs/integrations.md, "On a computer that runs work").
   */
  private taskCommandHooks(
    task: TaskRuntime,
    machine: string,
  ): Pick<
    CrewmateSpec,
    | "browser"
    | "browserEligible"
    | "shell"
    | "integrations"
    | "load"
    | "files"
    | "secrets"
    | "secretsCatalog"
    | "secretUses"
    | "stops"
  > {
    const {
      browsers: availableBrowsers,
      taskCommands,
      integrations,
      machines,
      load,
      files,
      secrets,
      stops,
      feedback,
    } = this.core.options;
    const browsers = this.core.options.browserDisabled?.(task.id) ? undefined : availableBrowsers;
    const hasLoad = load?.available(machine) === true;
    if (machine !== LOCAL_MACHINE_ID) {
      const browserEligible = availableBrowsers && machines?.keepsBrowsers?.(machine);
      const command =
        secrets && machines?.takesSecrets?.(machine) ? secrets.forTask(task.id) : undefined;
      // Its shell there is granted the commands; this Mac reads its browser
      // for the captain and answers its integrations' calls and its files'.
      return {
        ...(hasLoad ? { load: true } : {}),
        // Its stops are kept and run there, beside its shell (docs/leftover-programs.md).
        ...(machines?.takesStops?.(machine) ? { stops: true } : {}),
        ...(browserEligible ? { browserEligible: true as const } : {}),
        ...(browserEligible && browsers ? { browser: browsers.forTask(task.id) } : {}),
        ...(integrations && machines?.takesIntegrations?.(machine)
          ? { integrations: integrations.forTask(task.id) }
          : {}),
        ...(files && machines?.takesFiles?.(machine) ? { files: files.forTask(task.id) } : {}),
        ...(command ? { secretsCatalog: { list: () => command.list() } } : {}),
        // Its uses are decided here and run there (docs/secrets.md, "On a computer that runs work").
        ...(command && secrets?.elsewhere && machines?.takesSecretUses?.(machine)
          ? { secretUses: this.secretUsesThere(secrets.elsewhere(task.id), machine) }
          : {}),
      };
    }
    if (!taskCommands) return {};
    const browserRoute = availableBrowsers?.forTask(task.id);
    const browser = browsers ? browserRoute : undefined;
    // Every crewmate here reaches the integrations (docs/integrations.md)
    // and the files on the captain's other computers (docs/files.md).
    const reach = integrations?.forTask(task.id);
    const otherFiles = files?.forTask(task.id);
    const secretRequests = secrets?.forTask(task.id);
    // Every crewmate here registers how to stop what it leaves running.
    const taskStops = stops?.forTask(task.id);
    // Every crewmate here can draft a /feedback report (docs/feedback.md).
    const taskFeedback = feedback?.forTask(task.id);
    if (
      !browserRoute &&
      !reach &&
      !hasLoad &&
      !otherFiles &&
      !secretRequests &&
      !taskStops &&
      !taskFeedback
    )
      return {};
    return {
      ...(hasLoad ? { load: true } : {}),
      ...(taskStops ? { stops: true } : {}),
      ...(browser ? { browser } : {}),
      ...(reach ? { integrations: reach } : {}),
      ...(otherFiles ? { files: otherFiles } : {}),
      ...(secretRequests ? { secrets: true as const } : {}),
      shell: taskCommands.grant(task.id, {
        ...(hasLoad && load ? { load: load.forTask(task.id) } : {}),
        ...(browserRoute ? { browser: browserRoute } : {}),
        ...(reach ? { integrations: reach } : {}),
        ...(otherFiles ? { files: otherFiles } : {}),
        ...(secretRequests ? { secrets: secretRequests } : {}),
        ...(taskStops ? { stops: taskStops } : {}),
        ...(taskFeedback ? { feedback: taskFeedback } : {}),
      }),
    };
  }

  /** Grants bound app tools (after openReads.serve and serveAnswerFiles) and commit name on this Mac. */
  async homeShell(
    taskId: string,
    spec: Pick<import("../session/session").SessionSpec, "tools" | "appCommands" | "shell" | "cwd">,
    commitName?: (
      cwd: string,
      taskId: string,
    ) => Promise<import("../workspace/commitName").CommitName>,
  ): Promise<import("../session/session").TaskShell | undefined> {
    let shell = spec.shell;
    const taskCommands = this.core.options.taskCommands;
    if (taskCommands?.grantAppTools) {
      // Served commands, it holds them only in its shell; otherwise its
      // shell is granted the bridged tools it is also served.
      const bridged = spec.appCommands ?? spec.tools.filter((tool) => isBridgedAppTool(tool.name));
      if (bridged.length > 0)
        shell = taskCommands.grantAppTools(taskId, bridged, (command) =>
          this.appCommandHome(taskId, command),
        );
    }
    return commitName ? withCommitName(shell, await commitName(spec.cwd, taskId)) : shell;
  }

  /** Read-only task state shown by a bare bridged app-tool command (INF-9584 part 1). */
  appCommandHome(taskId: string, command: string): Record<string, unknown> {
    const record = this.core.options.tasks.get(taskId);
    if (!record) return {};
    const openCards = this.core.cards
      .openCardsFor(taskId)
      .map((card) => ({ id: card.id, title: card.title }));
    if (command === TASK_AXI_COMMAND) {
      const plan = planOf(this.core.options.tasks.timeline(taskId));
      return {
        task: record.key,
        status: record.status,
        openCards: openCards.length,
        ...(plan
          ? {
              // i18n-exempt: served to the crew in English
              plan: `${plan.items.filter((i) => i.state === "done").length} of ${plan.items.length} done`,
            }
          : {}),
      };
    }
    if (command === CARD_AXI_COMMAND) {
      return { task: record.key, openCards };
    }
    if (command === CHANGE_AXI_COMMAND) {
      return {
        task: record.key,
        delivery: record.delivery?.mode ?? "unknown",
        ...(record.delivery?.prUrl ? { change: record.delivery.prUrl } : {}),
      };
    }
    return { task: record.key };
  }

  /**
   * A task's Secrets on a computer that runs work: its uses always, and its
   * asks to keep a secret only where that computer's command offers them
   * (docs/secrets.md, "Asking to keep a secret"), so its crewmate is never
   * told to ask what its command there cannot ask.
   */
  private secretUsesThere(uses: SecretUsesElsewhere, machine: string): SecretUsesElsewhere {
    const machines = this.core.options.machines;
    const { ask, bring, ...rest } = uses;
    return {
      ...usesForComputer(rest, machine, machines),
      ...(ask && machines?.takesSecretAsks?.(machine) ? { ask } : {}),
      // A bring there, likewise, only where that computer's command offers it.
      ...(bring && machines?.takesSecretBrings?.(machine) ? { bring } : {}),
    };
  }

  /**
   * The knowledge pair for every crewmate (docs/knowledge.md, "Who has it"), read and written
   * here, in this Mac's knowledge, whatever computer the task runs on. A
   * computer that runs work forwards each call here once it speaks
   * `KNOWLEDGE_THERE_SINCE`. Its working copy there is no folder of this
   * Mac's, so a kept source naming a file is checked in the task's copy
   * there through the computer port.
   */
  private knowledgeHooks(task: TaskRuntime, machine: string): Pick<CrewmateSpec, "knowledge"> {
    const knowledge = this.knowledgeFor(task.id, machine);
    const record = this.core.options.tasks.get(task.id);
    const repoId = record?.repoId;
    if (!knowledge) return {};
    const cwd = machine === LOCAL_MACHINE_ID ? task.workspace?.cwd : undefined;
    const copiesOf = this.core.options.copiesOf;
    return {
      knowledge: knowledgeBinding(
        knowledge,
        () => ({
          kind: "crewmate",
          taskId: task.id,
          repoId: repoId ?? "",
          ...(cwd ? { cwd } : {}),
        }),
        undefined,
        // A task on another computer has its copy there (`ComputerCopiesSide.checkFiles`);
        // one here, a task working in place included, is read in its own folder (`cwd`).
        copiesOf && machine !== LOCAL_MACHINE_ID
          ? (files) => copiesOf(record?.deviceId ?? machine).checkFiles(task.id, files)
          : undefined,
      ),
    };
  }

  /**
   * This Mac's knowledge, for a crewmate whose task runs on `machine`: on
   * this Mac, or a computer that forwards the knowledge pair here. Absent
   * when no service was provided, or for a computer on an older contract.
   */
  knowledgeFor(taskId: string, machine = this.core.facts.machineOf(taskId)) {
    if (machine === LOCAL_MACHINE_ID || this.core.options.machines?.takesKnowledge?.(machine))
      return this.core.options.knowledge;
    return undefined;
  }

  /**
   * A crewmate's session events: a continuation the backend began on its
   * own gets the same host-owned turn boundary a prompt has, the owner-only
   * events stop here, and every other event is the task's activity and
   * reaches the feed.
   */
  async follow(task: TaskRuntime, session: ModelSession): Promise<() => Promise<void>> {
    task.clientJobs = undefined;
    task.clientJobsSince = undefined;
    task.clientJob = undefined;
    this.core.jobEnds.clientClosed(task.id);
    const unsubscribe = await followCompletions(
      session,
      (event) => {
        if (event.type === "tool_observation") {
          this.core.options.tasks.observeTool(task.id, event, (notice) => {
            const queued = this.core.routeCrewEvent(
              task.id,
              {
                once: notice.identity,
                facts: {
                  kind: "possible-repetition",
                  task: { id: task.id, title: task.title },
                  notice,
                  usage: this.core.options.latestUsage?.(task.id) ?? null,
                },
              },
              "agent",
            );
            if (queued === undefined) throw new Error("The first mate inbox is not attached yet");
          });
          return;
        }
        if (
          !task.turn.pause &&
          (event.type === "input_read" ||
            event.type === "request_started" ||
            event.type === "continuation_started")
        )
          this.core.restarts.recordRestartOutcome(task.id, "resumed");
        if (event.type === "turn_failed" && !task.turn.pause)
          this.core.restarts.recordRestartOutcome(task.id, "stopped", event.error);
        // A steer is read once its session says so, or once a model request
        // begins after it was handed over (INF-2603).
        if (event.type === "input_read") {
          const at = task.unreadSteers.findIndex((steer) => steer.sha === event.textSha256);
          if (at >= 0) task.unreadSteers.splice(at, 1);
        } else if (event.type === "request_started") {
          task.unreadSteers = [];
          task.requestSince = this.core.now();
          task.lastRequestStartedAt = task.requestSince;
        }
        this.core.steer.readInput(task, event);
        // The directions it read stay held until a fold (INF-2599).
        task.directions = heardDirections(task.directions, event);
        task.heldAssignment = heardDirections(task.heldAssignment, event);
        task.heldReview = heardDirections(task.heldReview, event);
        task.heldPending = heardDirections(task.heldPending, event);
        // A fold is told on the next input, until its session reads it.
        this.core.sessions.hearFold(task, event);
        if (event.type === "background_work_changed") {
          task.clientJobs = event.count;
          task.clientJobsSince =
            (event.count ?? 0) > 0 ? (task.clientJobsSince ?? this.core.now()) : undefined;
          task.clientJob = (event.count ?? 0) > 0 ? event.job : undefined;
          if (event.count === undefined) this.clientEnded(task);
          else this.core.jobEnds.clientNamed(task.id, event.tasks);
          this.core.facts.broadcastCrewCounts();
          return;
        }
        if (event.type === "continuation_started") {
          this.core.turns.startAutonomousTurn(task, laneRowsOf(event.order));
          this.core.steer.adoptPrompt(task, laneRowsOf(event.order), event.order);
          return;
        }
        if (event.type === "continuation_ended") {
          this.core.turns.endAutonomousTurn(
            task,
            event.error,
            event.cutOff,
            event.unheard,
            event.promptUnread,
            event.leftOut,
            event.cut ? { unexpected: event.unexpected === true } : undefined,
          );
          return;
        }
        if (event.type === "model_served") {
          this.core.turns.recordServedModel(task, event);
          return;
        }
        if (event.type === "turn_closed") {
          // A turn's closing words, as its session read them, are its report
          // candidate (WI-1), and a turn that closed on none leaves none. Pi
          // ends a turn per model message, so they match what it streamed;
          // Claude ends one per prompt and closes on the client's final
          // assistant text, so the text its earlier messages streamed ahead
          // of their tool calls - a self-brief, a note to itself - never
          // stands in for a report.
          task.turnReport = event.text?.trim() ? event.text : undefined;
          return;
        }
        // A turn its computer's update cut is paused, never failed: its end
        // carries it on (`turnComplete`), and the feed says no failure.
        if (event.type === "turn_failed" && task.turn.pause) {
          task.lastTurnError ??= event.error;
          return;
        }
        if (!isBroadcastEvent(event)) return;
        this.core.watch.noteTaskActivity(task);
        // Model output ends a run of quiet turns. An interrupted turn's own
        // tool_end or turn_end can arrive after its stop is counted (Claude
        // ends the call after the abort resolves), and is no new work.
        if (MODEL_OUTPUT.has(event.type)) task.quietStops = undefined;
        this.applyEvent(task, event);
        this.core.options.broadcastEvent(enrichEvent(task, event));
      },
      this.core.now,
      this.core.facts.machineOf(task.id) === LOCAL_MACHINE_ID,
      join(this.core.options.paths.crewmatesDir, task.id, "completions.sqlite"),
    );
    // Only a crewmate let go meanwhile stops its start here. One a cancel
    // reached while it started is still the task's: the cancel ends it as a
    // cancel once the start has run (`CrewTurns.prepareFirstTurn`), never as
    // a start that failed, which would put the task back to wait.
    if (this.core.tasks.get(task.id) !== task) {
      await unsubscribe();
      throw new Error("The task closed while its transcript was being located.");
    }
    return unsubscribe;
  }

  /**
   * The crewmate's Claude client ended while this Mac ran on, and the
   * background tasks it still ran ended with it: each becomes the
   * crewmate's `[job]` turn, once, so it never waits on them (`JobEnds`). A
   * task being stopped has nobody waiting.
   */
  private clientEnded(task: TaskRuntime): void {
    if (task.turn.closing) this.core.jobEnds.clientClosed(task.id);
    else this.core.jobEnds.clientEnded(task.id);
  }

  /**
   * The crewmate's pair where the project lives (git integration PR 1.2):
   * every crewmate whose task ships a change, whatever the posture today -
   * a posture can change mid-task, and the tools answer for the posture at
   * the call. Read-only workflow evidence and the API pair also belong on
   * answer tasks, whose every write asks the captain; the delivery pair
   * does not. None belong on the personal workspace.
   */
  private forgeToolHooks(
    task: TaskRuntime,
  ): Pick<
    CrewmateSpec,
    | "onPrepareChange"
    | "onOpenChange"
    | "onShowMergeCard"
    | "onCheckChange"
    | "onReadWorkflow"
    | "onDownloadArtifact"
    | "onGithubRead"
    | "onGithubWrite"
    | "onWebRead"
  > {
    if (this.core.facts.isPersonalTask(task.id)) return {};
    // An unsafe data reader reaches where its project lives only through the
    // API pair, whose answers the gateway fences and whose writes all wait
    // for the captain: a workflow log or artifact would bring outside words
    // in unfenced (docs/agents-reach.md, "An unsafe data reader").
    // Its one way onto the web is web_read, whose pages come fenced and whose
    // new addresses wait for the captain once it holds something of theirs.
    if (this.core.options.tasks.get(task.id)?.shape?.unsafe_data_reader === true) {
      const { githubRead, githubWrite, webRead } = this.core.options;
      return {
        ...(githubRead
          ? { onGithubRead: (input: GithubReadInput) => githubRead(task.id, input) }
          : {}),
        ...(githubWrite
          ? { onGithubWrite: (input: GithubWriteInput) => githubWrite(task.id, input) }
          : {}),
        ...(webRead
          ? {
              onWebRead: (input: WebReadInput, signal?: AbortSignal) =>
                webRead(task.id, input, signal),
            }
          : {}),
      };
    }
    // A task that works in place ships nothing; the one that closes a pull
    // request an abandoned task left open reads and writes where the project
    // lives, and nothing else (INF-549's sibling).
    if (
      this.core.facts.worksInPlace(task.id) &&
      deliverableOf(this.core.options.tasks.get(task.id)) !== "operation"
    ) {
      const inPlace = this.core.options.tasks.get(task.id)?.shape?.in_place;
      if (!isPullRepair(inPlace)) return {};
      const { githubRead, githubWrite } = this.core.options;
      return {
        ...(githubRead
          ? { onGithubRead: (input: GithubReadInput) => githubRead(task.id, input) }
          : {}),
        ...(githubWrite
          ? { onGithubWrite: (input: GithubWriteInput) => githubWrite(task.id, input) }
          : {}),
      };
    }
    const {
      prepareChange,
      openChange,
      mergeCardSteps,
      checkChange,
      readWorkflow,
      downloadArtifact,
      githubRead,
      githubWrite,
    } = this.core.options;
    const machine = this.core.facts.machineOf(task.id);
    const canPrepare =
      machine === LOCAL_MACHINE_ID ||
      this.core.options.machines?.takesChangePresentations?.(machine);
    // A computer that takes no current work keeps the three calls (`major-16.md`).
    const canShowMergeCard =
      machine === LOCAL_MACHINE_ID || this.core.options.machines?.takesMergeCardCall?.(machine);
    return {
      ...(openChange &&
      checkChange &&
      deliverableOf(this.core.options.tasks.get(task.id)) === "change"
        ? {
            ...(prepareChange && canPrepare
              ? {
                  onPrepareChange: (
                    input: import("@shared/changePresentation").StagedChangePresentation,
                  ) =>
                    this.core.crewmateCards.afterRedraw(task.id, () =>
                      prepareChange(task.id, input),
                    ),
                }
              : {}),
            onOpenChange: (input: import("@shared/changePresentation").OpenChangeInput) =>
              this.core.crewmateCards.afterRedraw(task.id, () => openChange(task.id, input)),
            ...(prepareChange && mergeCardSteps && canPrepare && canShowMergeCard
              ? {
                  onShowMergeCard: async (
                    input: import("@shared/changePresentation").ShowMergeCardInput,
                  ) =>
                    this.core.crewmateCards.whileShowing(task.id, () =>
                      // The showing mark is let go at the request's limit,
                      // so a stuck gate never stops the app's redraws.
                      untilLimit(async () => {
                        const steps = await mergeCardSteps(task.id, input.story);
                        // A card written after the home gave up would race the redraw the mark kept apart.
                        throwIfGivenUp();
                        return this.core.crewmateCards.showMergeCard(task, steps, input.card);
                      }),
                    ),
                }
              : {}),
            onCheckChange: async (input?: CheckChangeInput) => {
              const read = await checkChange(task.id, input);
              // A declaration that ended the approval in front with a hold
              // ends the task's other approvals now, not at the next run
              // (INF-2746); one that ended it without a hold lets the next go.
              if (input?.captainGuidance || input?.conflictRepair)
                this.core.settling.approvals.promoteQueued(task.id);
              return read;
            },
          }
        : {}),
      // An operation reads and reruns workflow runs with no pull request: its
      // check_change records the diagnosis and reserves the rerun (INF-2146).
      ...(deliverableOf(this.core.options.tasks.get(task.id)) === "operation"
        ? {
            onCheckChange: async (input?: CheckChangeInput) =>
              declareRunCheck(this.core.options.tasks, task.id, input ?? {}, this.core.now()),
          }
        : {}),
      ...(readWorkflow
        ? { onReadWorkflow: (input: ReadWorkflowInput) => readWorkflow(task.id, input) }
        : {}),
      ...(downloadArtifact
        ? { onDownloadArtifact: (input: DownloadArtifactInput) => downloadArtifact(task.id, input) }
        : {}),
      ...(githubRead
        ? { onGithubRead: (input: GithubReadInput) => githubRead(task.id, input) }
        : {}),
      // A task that only answers writes too: all but a run start or rerun on its own project asks the captain (FI3-1571, INF-729).
      ...(githubWrite
        ? { onGithubWrite: (input: GithubWriteInput) => githubWrite(task.id, input) }
        : {}),
    };
  }

  /**
   * The live-build checks a crewmate on the personal workspace gets (Step 4):
   * absent on every other posture, so the tools never appear where there is
   * no panel to check. Its own writes and edits are told to the workspace,
   * so a turn's commit carries the folders this task wrote and leaves out
   * those another live task wrote.
   */
  private panelToolHooks(
    task: TaskRuntime,
    personal: PersonalLiveDelegate | undefined,
  ): Pick<CrewmateSpec, "onLintPanel" | "onPlacePanel" | "onCapturePanel" | "edits"> {
    if (!personal) return {};
    return {
      onLintPanel: (input) => personal.lint(input),
      onPlacePanel: (input) => this.placePanel(task, personal, input.id),
      onCapturePanel: (input) => personal.capture({ id: input.id, taskId: task.id }),
      edits: (path) => personal.wrote(task.id, path),
    };
  }

  /**
   * `place_panel` for a crewmate on the personal workspace: its version goes
   * on the captain's rail, and the window's answer lands on the task's
   * timeline (never the feed) beside going back to the crewmate, so the
   * record shows what the captain's rail held before the report.
   */
  private async placePanel(
    task: TaskRuntime,
    personal: PersonalLiveDelegate,
    id: string | undefined,
  ): Promise<PanelPlaceResult> {
    const result = await personal.place({ taskId: task.id, ...(id ? { id } : {}) });
    if (result.ok && this.core.options.tasks.get(task.id)) {
      this.core.options.tasks.note(task.id, `placed on the rail: ${renderPlaceText(result)}`, {
        news: false,
        data: { placed: result.panels },
      });
    }
    return result;
  }

  noteSpeed(
    taskId: string,
    model: { provider: string; id: string },
    selection: SpeedSelection,
  ): void {
    const task = this.core.options.tasks.get(taskId);
    if (!task) return;
    const text = speedNote(model, selection);
    this.core.options.tasks.note(taskId, text, {
      news: true,
      data: { speed: { ...selection, model } },
    });
    if (selection.reason && !selection.confirmed)
      this.core.options.broadcastEvent({
        type: "firstmate_note",
        taskId,
        text: `${task.title}: ${text}`,
      });
  }

  private applyEvent(task: TaskRuntime, event: FmEvent): void {
    switch (event.type) {
      case "assistant_delta": {
        task.currentTurnText += event.text;
        task.answeredAt = this.core.now();
        break;
      }
      case "turn_failed": {
        // Held on the runtime until the prompt resolves; turnComplete turns
        // it into the failure report instead of "(no report)".
        task.failedAt = this.core.now();
        task.lastTurnError = event.error;
        task.lastTurnCutOff = event.cutOff;
        task.lastTurnContextOverflow = event.contextOverflow;
        task.lastTurnRefused = event.refused;
        task.lastTurnBypassWithheld = event.bypassWithheld;
        task.lastTurnCut = event.cut;
        task.lastTurnUnexpected = event.unexpected;
        // A crewmate's turn on any computer says the policy stopped it, so
        // the notice goes up for a computer that runs work too, whose
        // client's own report never reaches the home, naming that computer.
        if (event.bypassWithheld) {
          const machine = this.core.facts.machineOf(task.id);
          this.core.cards.hostCards.addClaudeBypassCard(
            machine === LOCAL_MACHINE_ID
              ? undefined
              : { id: machine, name: this.core.options.machines?.nameOf(machine) },
          );
        }
        break;
      }
      case "tool_start": {
        task.answeredAt = this.core.now();
        task.requestSince = undefined;
        task.openCalls.set(event.callId, { tool: event.toolName, since: this.core.now() });
        break;
      }
      case "tool_end": {
        task.openCalls.delete(event.callId);
        if (event.usage) this.core.turns.recordUsage(task, event.usage);
        if (event.observed) this.core.turns.recordUsage(task, event.observed, true);
        break;
      }
      case "turn_end": {
        // Only a turn's FINAL message can be its report (WI-1): each turn
        // end overwrites the candidate with the text it streamed, and the
        // session's own closing words for it (turn_closed, `follow`) then
        // stand in its place.
        task.turnReport = task.currentTurnText.trim() ? task.currentTurnText : undefined;
        task.currentTurnText = "";
        if (event.usage) this.core.turns.recordUsage(task, event.usage);
        if (event.observed) this.core.turns.recordUsage(task, event.observed, true);
        break;
      }
      default:
        break;
    }
  }

  /**
   * The crewmate's read-only `tasks` query (cards/tasks/agents P0, WI-4):
   * the same query the Firstmate and supervision read, so a crewmate can
   * search the backlog before filing a follow-up.
   */
  private queryTasks(input: TaskQueryInput): Promise<{ rows: TaskQueryRow[]; total: number }> {
    return queryTasksAsync(
      this.core.options.tasks,
      input,
      (repoId) => this.core.options.repos.get(repoId)?.name,
      (taskId) => servedNewestBody(this.core.cards, taskId),
      (taskId) => servedResolutionForTask(this.core.cards, taskId),
      this.taskQueryReach(),
    );
  }

  /**
   * What the `tasks` query names beyond the record (INF-1217): a project's
   * folder, which is always on the computer where the first mate lives, and
   * the computer a task's crewmate ran on with its evidence folder there,
   * so a crewmate names a folder instead of searching the disk for it.
   */
  taskQueryReach(): TaskQueryReach {
    return {
      select: this.core.options.taskSelection,
      timeline: this.core.options.taskTimeline,
      time: this.core.options.taskTime,
      pendingResponses: (taskId) => this.core.options.inbox.pendingResponses(taskId),
      cardWords: (taskId) => servedNewestWords(this.core.cards, taskId),
      projectFolder: (repoId) => this.core.options.repos.get(repoId)?.path,
      tags: this.core.inPlaceWork.tagWaits.reader,
      sessionFolderOf: (record) => ({
        dir: crewmateSessionsDir(this.core.options.paths, record.id),
        computer: HOME.the,
      }),
      placeOf: (record) => {
        if (record.status === "open") return undefined;
        const machine = record.deviceId ?? LOCAL_MACHINE_ID;
        if (machine === LOCAL_MACHINE_ID) {
          return {
            computer: HOME.the,
            evidence_folder: crewmateEvidenceDir(this.core.options.paths, record.id),
          };
        }
        const machines = this.core.options.machines;
        const evidence = machines?.folders(machine, record.id)?.evidence;
        const place = machines?.placeOf(machine);
        const computer = place?.where.startsWith("as ")
          ? `${place.who}, another user on ${HOME.the}`
          : (machines?.nameOf(machine) ?? `another ${COMPUTER.one}`);
        return { computer, ...(evidence ? { evidence_folder: evidence } : {}) };
      },
    };
  }
}

/** The lane rows an order names; none for one this Mac did not mint from rows. */
function laneRowsOf(order: string | undefined): number[] {
  if (!order?.startsWith("rows:")) return [];
  return (order.slice("rows:".length).split(":")[0] ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}

/** The session events that are also feed events: everything but owner-only session facts. */
function isBroadcastEvent(event: SessionEvent): event is FmEvent {
  return (
    event.type !== "context_compacted" &&
    event.type !== "background_work_changed" &&
    event.type !== "turn_closed" &&
    event.type !== "request_started" &&
    event.type !== "continuation_started" &&
    event.type !== "continuation_ended" &&
    event.type !== "input_read" &&
    event.type !== "model_served" &&
    event.type !== "tool_observation"
  );
}

/** Name the crewmate and task on its turn_failed before it reaches the feed. */
function enrichEvent(task: TaskRuntime, event: FmEvent): FmEvent {
  if (event.type !== "turn_failed") return event;
  return { ...event, crewmate: task.crewmate, title: task.title };
}
