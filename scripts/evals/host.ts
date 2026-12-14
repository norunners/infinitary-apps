import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { appCommandsNote } from "../../src/core/axi/appToolSwitch.ts";
import { renderAppToolMentions } from "../../src/core/axi/appToolWords.ts";
import { createCoreDispatcher } from "../../src/core/dispatcher.ts";
import type { HostCapabilities } from "../../src/core/host.ts";
import { renderDirections } from "../../src/core/knowledge/directions.ts";
import { KnowledgeService } from "../../src/core/knowledge/knowledgeService.ts";
import type { CoreServices } from "../../src/core/coreServices.ts";
import {
  ACTIONS,
  actionActors,
  actionRefusal,
  isProjectChange,
} from "../../src/shared/actions.ts";
import type { CoreInvokeChannel } from "../../src/shared/ipc.ts";
import { KINDS_BY_DELIVERABLE } from "../../src/shared/routingPolicy.ts";
import { effectiveTaskPolicies } from "../../src/shared/taskPolicies.ts";
import { appPathsFor } from "../../src/core/paths.ts";
import { ANTIGRAVITY_PROVIDER_ID } from "../../src/shared/antigravity.ts";
import { catalogEntry, catalogServesRole } from "../../src/shared/providers.ts";
import { crewmateSessionSpec } from "../../src/core/orchestrator/crewSession.ts";
import { firstmateContractStamp, seatSessionSpec } from "../../src/core/orchestrator/seat.ts";
import { renderBasisSection } from "../../src/core/orchestrator/intentBrief.ts";
import { APP_READS, appReadList } from "../../src/core/pi/appReads.ts";
import { GUIDE_READ } from "../../src/core/prompts/firstmateGuides.ts";
import { PI_CONTROL_PROFILE } from "../../src/core/pi/session.ts";
import type { ModelRuntime } from "../../src/core/pi/types.ts";
import type { BoundTool, ToolOutput } from "../../src/core/session/tools.ts";
import type { PlanPart } from "../../src/shared/planParts.ts";
import type { RequiredAction } from "../../src/shared/requiredActions.ts";
import type {
  ModelSession,
  SessionBinding,
  SessionFactory,
  SessionSpec,
} from "../../src/core/session/session.ts";
import { CardStore } from "../../src/core/storage/cardStore.ts";
import { openInMemoryDatabase } from "../../src/core/storage/db.ts";
import { InboxStore } from "../../src/core/storage/inboxStore.ts";
import { ScheduleStore } from "../../src/core/storage/scheduleStore.ts";
import { SettingsStore } from "../../src/core/storage/settingsStore.ts";
import { UsageStore } from "../../src/core/storage/usageStore.ts";
import { keepPlanSteps } from "../../src/core/tasks/planSteps.ts";
import { seedTask } from "../../src/core/tasks/seedTask.ts";
import { TaskService } from "../../src/core/tasks/taskService.ts";
import { TaskTimeline } from "../../src/core/tasks/taskTimeline.ts";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git.ts";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry.ts";
import { WorkspaceService } from "../../src/core/workspace/workspaceService.ts";
import { isolatedWorkspace, unplayedProgram, wireIsolatedHost } from "../replay/isolatedHost.ts";
import type { ApprovalCase, EvalRun } from "./approvalHandoff.ts";
import { armSwitch, toolArm } from "./toolArm.ts";

/**
 * The Programs skill's body, as a crewmate reads it when it opens the skill: this seat serves only
 * the app's typed tools, with no client to open a skill, so a programs case is handed the text a
 * production crewmate opens before writing a script. Without it a script guesses host functions
 * the dialect does not have, and would stop at its first part.
 */
const PROGRAMS_SKILL = renderAppToolMentions(
  readFileSync(
    new URL("../../resources/runbooks/programs/skills/programs/SKILL.md", import.meta.url),
    "utf8",
  ).replace(/^---\n[\s\S]*?\n---\n+/, ""),
);

export function canonicalPath(dir: string): string {
  const absolute = resolve(dir);
  let ancestor = absolute;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  return resolve(realpathSync(ancestor), relative(ancestor, absolute));
}
export function refuseOverlap(dir: string, protectedDirs: readonly string[]): void {
  const inside = (a: string, b: string) => {
    const rel = relative(canonicalPath(a), canonicalPath(b));
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };
  if (protectedDirs.some((root) => inside(root, dir) || inside(dir, root)))
    throw new Error("Evaluation state overlaps an app profile");
}

/** No provider, transcript or filesystem work; crew dispatch is only recorded. */
export function inertSession(): ModelSession {
  return {
    sessionId: randomUUID(),
    controlProfile: PI_CONTROL_PROFILE,
    resume: () => undefined,
    recordPath: () => undefined,
    modelRef: () => undefined,
    modelLabel: () => undefined,
    isStreaming: () => false,
    subscribe: () => () => {},
    prompt: async () => {},
    steer: async () => {},
    takeUndeliveredSteers: () => [],
    setThinkingLevel: () => {},
    reasoning: () => undefined,
    serveInstructions: () => {},
    takeRenewal: () => undefined,
    servedState: () => undefined,
    abort: async () => {},
    detach: async () => {},
    dispose: () => {},
    closed: async () => {},
  };
}

/** The setup seat's model when the evaluated provider runs crewmates only; no model is called. */
const CREWMATE_ONLY_SEAT_STAND_IN = { provider: "openai-codex", id: "evaluation-seat" };

const CHANGE_KINDS: readonly string[] = KINDS_BY_DELIVERABLE.change;

// INF-104 F4: a refused fixture choice must not hang no-cost preparation.
export const ACCEPTANCE_WAIT_MS = 10_000;

export async function approvalHost(
  test: ApprovalCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  refuseOverlap(dir, protectedDirs);
  const paths = appPathsFor(dir);
  mkdirSync(paths.firstmateHomeDir, { recursive: true });
  mkdirSync(paths.defaultWorkspaceDir, { recursive: true });
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, ...(test.taskClock ? { now: test.taskClock } : {}) });
  const cards = new CardStore(db);
  const settings = new SettingsStore(db);
  const inbox = new InboxStore(db);
  const repos = new RepoRegistry(db, paths.fleetDir);
  const knowledge = test.directions
    ? new KnowledgeService({
        projects: { get: () => undefined, list: () => [] },
      })
    : undefined;
  for (const direction of test.directions ?? [])
    knowledge!.directions.change({ ...direction, op: "add", reason: "Fictional audit fixture" });
  const ids = Object.fromEntries(Object.keys(test.tasks).map((alias) => [alias, randomUUID()]));
  const aliases = Object.fromEntries(Object.entries(ids).map(([alias, id]) => [id, alias]));
  // Work a fixture calls committed is a real commit on its task's branch, in a registered
  // disposable project the production branch and working-copy paths read (R5 of INF-1644).
  const committed = Object.values(test.tasks).some((task) => task.committed);
  const workspace = committed
    ? new WorkspaceService(paths, { pool: false })
    : isolatedWorkspace(paths);
  const project =
    committed || test.project
      ? (await repos.setup({ kind: "init", name: test.projectName ?? "meter" })).repo
    : undefined;
  if (project) aliases[project.id] = "PROJECT";
  for (const name of test.projects ?? []) {
    const other = (await repos.setup({ kind: "init", name })).repo;
    aliases[other.id] = name;
  }
  const names: Record<string, string> = project ? { ...ids, PROJECT: project.id } : ids;
  // A plan card's references to tasks, by alias in a fixture or a model's call.
  const planRefs = (value: unknown): unknown => {
    const ref = (on: unknown) => (typeof on === "string" ? (names[on] ?? on) : on);
    const needs = (list: unknown) =>
      Array.isArray(list)
        ? list.map((need) => (need && typeof need === "object" ? { ...need, on: ref((need as { on?: unknown }).on) } : need))
        : list;
    if (!Array.isArray(value)) return value;
    return value.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const row = entry as Record<string, unknown>;
      return {
        ...row,
        ...(row.needs !== undefined ? { needs: needs(row.needs) } : {}),
        ...(Array.isArray(row.prerequisites) ? { prerequisites: row.prerequisites.map(ref) } : {}),
      };
    });
  };
  const pendingChoices: {
    cardId: string;
    resolution: NonNullable<ApprovalCase["tasks"][string]["resolution"]>;
  }[] = [];
  for (const [alias, task] of Object.entries(test.tasks)) {
    const closeThroughHost = test.taskIndexOnly && task.status === "done" && task.resolution;
    const copy =
      project && task.committed
        ? await workspace.createTaskWorktree(ids[alias]!, project.path)
        : undefined;
    if (copy) {
      for (const [file, text] of Object.entries(task.committed!))
        writeFileSync(join(copy.cwd, file), text);
      await git(copy.cwd, ["add", "-A"]);
      await git(copy.cwd, [...APP_GIT_IDENTITY, "commit", "-m", `feat: ${task.title}`]);
    }
    seedTask(tasks, {
      id: ids[alias]!,
      title: task.title,
      ...(project ? { repoId: project.id } : {}),
      ...(copy ? { repoDir: copy.repoDir, worktreeDir: copy.cwd, branch: copy.branch } : {}),
      parentId: task.parent ? ids[task.parent] : undefined,
      status: closeThroughHost
        ? "idle"
        : task.status === "active" &&
            !task.availableOwner &&
            !(test.role === "builder" && alias === "BUILD")
          ? "idle"
          : "queued",
      startPolicy: task.start_policy ?? "on-request",
      shape: {
        kind: task.kind ?? (alias === "PLAN" ? "plan" : "implement"),
        ...(closeThroughHost ? { deliverable: "answer" as const } : {}),
        autonomy_ask: false,
        ...(task.delivery ? { delivery_ask: task.delivery } : {}),
        ...(task.basis ? { basis: ids[task.basis] } : {}),
        ...(task.branchFrom ? { branch_from: tasks.get(ids[task.branchFrom]!)!.key } : {}),
        ...(task.internalStep
          ? { internal_step: true, deliverable: "answer", kind: "reproduce" }
          : {}),
      },
      prompt: task.outcome ?? task.title,
      ...(task.userWords
        ? {
            intent: {
              goal: task.goal ?? task.title,
              userWords: task.userWords,
              // A fixture that declares a change kind gets a change's brief, as the app files it.
              constraints: CHANGE_KINDS.includes(task.kind ?? "")
                ? []
                : [{ kind: "read-only" as const }],
            },
          }
        : {}),
    });
    aliases[tasks.get(ids[alias]!)!.key] = alias;
    if (task.outcome)
      tasks.turns.recordReport(ids[alias]!, {
        text: task.outcome,
        ...(task.summary ? { summary: task.summary } : {}),
      });
    if (task.brief) tasks.recordBrief(ids[alias]!, [task.brief]);
    if (task.status === "done" && !closeThroughHost)
      tasks.close(ids[alias]!, { status: "done", reason: task.closedReason ?? "answered", actor: "host" });
    if (task.resolution) {
      const cardId = `card-${ids[alias]}-${randomUUID()}`;
      cards.upsert({
        id: cardId,
        taskId: ids[alias],
        author: "crewmate",
        priority: 0,
        title: task.resolution.offer.title ?? task.title,
        meta: task.resolution.offer.meta ?? "evaluation",
        ...(task.resolution.offer.model ? { model: task.resolution.offer.model } : {}),
        ...(task.resolution.offer.width ? { width: task.resolution.offer.width } : {}),
        ...(task.resolution.offer.asking !== undefined
          ? { asking: task.resolution.offer.asking }
          : {}),
        body: task.resolution.offer.body,
        actions: task.resolution.offer.actions,
        status: "ready",
        createdAt: Date.now(),
        ...(task.resolution.offer.designOnly ? { designOnly: true as const } : {}),
        ...(task.resolution.offer.requiredActions
          ? { requiredActions: task.resolution.offer.requiredActions }
          : {}),
      });
      // As the crewmate's plan card keeps them, before the captain's choice.
      if (task.resolution.offer.requiredActions || task.resolution.offer.planParts)
        keepPlanSteps(
          tasks,
          ids[alias]!,
          { id: cardId, offerId: cards.get(cardId)?.offerId ?? `offer-${cardId}` },
          {
            requiredActions: planRefs(task.resolution.offer.requiredActions ?? []) as RequiredAction[],
            ...(task.resolution.offer.planParts
              ? { planParts: planRefs(task.resolution.offer.planParts) as PlanPart[] }
              : {}),
          },
        );
      if (closeThroughHost) pendingChoices.push({ cardId, resolution: task.resolution });
      else cards.resolve(cardId, task.resolution.action, task.resolution.answers);
    }
  }
  let threadContext = "";
  if (test.firstmateThread) {
    const id = "evaluation-risk-chart";
    cards.upsert({
      id,
      author: "firstmate",
      priority: 0,
      title: test.firstmateThread.title,
      meta: "evaluation",
      body: test.firstmateThread.body,
      actions: [],
      status: "ready",
      createdAt: Date.now(),
    });
    cards.appendMessage({ cardId: id, who: "captain", text: test.firstmateThread.reply });
    threadContext = `\nYour open card: ${id}, ${test.firstmateThread.title}. Captain reply: ${test.firstmateThread.reply}`;
  }
  // A provider that runs crewmates only, as Antigravity does, never seats the first mate: the
  // host's setup turn opens the inert seat on a stand-in, and only the crewmate runs on `model`.
  const seatModel =
    catalogEntry(model.provider) && !catalogServesRole(model.provider, "firstmate")
      ? CREWMATE_ONLY_SEAT_STAND_IN
      : model;
  settings.setFirstmateModel(seatModel);
  if (test.runbooks) settings.setRunbookStates(test.runbooks);
  for (const [accountId, state] of Object.entries(test.allowanceReaderOffers ?? {}))
    settings.setAllowanceReaderOffer(accountId, state, Date.now());
  let captured: SessionSpec | undefined;
  let reviewSpec: SessionSpec | undefined;
  const starts: string[] = [];
  const steered: string[] = [];
  const stubBinding = { backend: "pi" as const, runtime: {} as ModelRuntime };
  const presetBinding: SessionBinding =
    model.provider === "anthropic-claude"
      ? { backend: "claude", accountId: "evaluation" }
      : model.provider === ANTIGRAVITY_PROVIDER_ID
        ? { backend: "antigravity", accountId: "evaluation" }
        : stubBinding;
  // What the production supervisor delivered to each started crewmate's session, as it delivers a
  // captain's click or reply: the words a module hands its evaluated session next.
  const delivered: { owner: string; text: string }[] = [];
  const crewFactory: SessionFactory = {
    backend: "pi",
    controlProfile: PI_CONTROL_PROFILE,
    open: async (spec) => {
      starts.push(aliases[spec.owner] ?? spec.owner);
      const session = inertSession();
      session.steer = async (text) => {
        steered.push(aliases[spec.owner] ?? spec.owner);
        delivered.push({ owner: aliases[spec.owner] ?? spec.owner, text });
      };
      session.prompt = async (text) => {
        steered.push(aliases[spec.owner] ?? spec.owner);
        delivered.push({ owner: aliases[spec.owner] ?? spec.owner, text });
      };
      return session;
    },
  };
  let acceptReceived!: () => void;
  const receivedAcceptance = new Promise<void>((resolve) => {
    acceptReceived = resolve;
  });
  const served: string[] = [];
  const seatFactory: SessionFactory = {
    backend: "pi",
    controlProfile: PI_CONTROL_PROFILE,
    open: async (spec) => {
      captured = spec;
      const session = inertSession();
      session.prompt = async (text) => {
        served.push(text);
        acceptReceived();
      };
      return session;
    },
  };
  // The arm this case runs in (docs/account-evaluation.md, "Tools or commands"): in commands the
  // real switch is on for every runtime, and the shell a crewmate is granted keeps its home view.
  const arm = toolArm();
  let appHome: ((command: string) => Record<string, unknown> | Promise<Record<string, unknown>>) | undefined;
  const host = wireIsolatedHost(
    {
      sessions: { pi: crewFactory },
      appToolCommands: armSwitch(arm),
      ...(arm === "commands"
        ? {
            taskCommands: {
              grant: () => ({ env: {}, path: [] }),
              grantAppTools: (_taskId: string, _tools: unknown, home?: typeof appHome) => {
                appHome = home;
                return { env: {}, path: [] };
              },
            },
          }
        : {}),
      bind: async () => stubBinding,
      sessionSpec: (spec) => {
        // Task folders sit under the scratch directory, which differs per
        // preparation; fixed stand-ins keep the instructions' hash stable.
        reviewSpec = crewmateSessionSpec(
          paths,
          {
            ...spec,
            ...(test.crewFolders ?? {
              evidenceDir: "/evaluation/evidence",
              cardBodiesDir: "/evaluation/card-bodies",
              tempDir: "/evaluation/temp",
            }),
          },
          presetBinding,
        );
        return reviewSpec;
      },
      workspace,
      repos,
      tasks,
      // A field read of timeline answers as the app's does: the served tasks help names the field.
      taskTimeline: new TaskTimeline({ tasks, cards }),
      cardStore: cards,
      inbox,
      paths,
      mergePullRequest: async () => ({ ok: false, text: "Evaluation never merges" }),
      // A filed program's script is the model's own code: it is kept and read, never run.
      ...(test.programs ? { programProcess: unplayedProgram } : {}),
      broadcastEvent: () => {},
      broadcastCards: () => {},
      // A stand-in for the personal workspace: a registered `personal` repo and
      // inert hooks, so a personal-ui start binds and opens the inert crew session.
      personal: {
        workspaceDir: paths.defaultWorkspaceDir,
        repo: () => repos.ensurePersonal(paths.defaultWorkspaceDir),
        surfaces: () => [],
        beginLiveTask: () => {},
        endLiveTask: () => {},
        wrote: () => {},
        commitTurn: async () => ({ committed: false, touched: [], findings: [] }),
        lint: async () => "Evaluation has no panels to check",
        place: async () => ({ ok: false, reason: "Evaluation has no rails to place a panel on" }),
        capture: async (input) => ({
          ok: false,
          id: input.id,
          reason: "Evaluation has no panels to capture",
        }),
      },
    },
    {
      paths,
      inbox,
      settings,
      modelRuntime: stubBinding.runtime,
      availableModels: () => (seatModel === model ? [model] : [seatModel, model]),
      quotaModels: () => undefined,
      ...test.models,
      quotaLine: () => test.quotaLine ?? "evaluation",
      repos,
      tasks,
      broadcastEvent: () => {},
      locateProject: () => "Project discovery disconnected in evaluations",
      selfSourceDir: join(dir, "self-source"),
      ...(knowledge ? { knowledge } : {}),
      seats: { pi: seatFactory },
      coalesceMs: 0,
    },
  );
  const appActions = test.appActions ?? [];
  const connected = [
    ...(knowledge
      ? ["inf:knowledge:directions", "inf:knowledge:direction", "inf:knowledge:direction:set"]
      : []),
    ...appActions.flatMap((action) => [ACTIONS[action].change, ACTIONS[action].current]),
  ].filter((channel): channel is string => typeof channel === "string");
  // Only the connected channels reach this real dispatcher, over the disposable stores.
  // Every other app effect is disconnected before dispatch; missing services can never
  // be used as stand-ins.
  const dispatch = connected.length
    ? createCoreDispatcher({
        services: {
          knowledge, tasks, settings, firstmate: host.firstmate, broadcastEvent: () => {},
        } as unknown as CoreServices,
        host: {} as HostCapabilities,
        emit: () => {},
      })
    : undefined;
  if (dispatch) {
    host.firstmate.bindAppDispatch((channel, args, actor) => {
      if (!connected.includes(channel))
        throw new Error("Only the case's disposable app actions are connected in this evaluation");
      return dispatch(channel, args, actor);
    });
  }
  if (test.appReads) {
    const reads = test.appReads;
    host.firstmate.bindAppDispatch(((channel: string, args: unknown[]) =>
      reads(channel, args)) as Parameters<typeof host.firstmate.bindAppDispatch>[0]);
  }
  const close = async () => {
    knowledge?.close();
    host.firstmate.dispose();
    await host.supervisor.disposeAll();
    db.close();
  };
  try {
    if (pendingChoices.length) {
      for (const { cardId, resolution } of pendingChoices)
        host.supervisor.cardActions.act(cardId, resolution.action, "chrome", { answers: resolution.answers });
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          receivedAcceptance,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(
              () =>
                reject(
                  new Error("The evaluation's answer-close wake did not reach the first mate"),
                ),
              ACCEPTANCE_WAIT_MS,
            );
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    } else await host.firstmate.converse("Prepare isolated evaluation");
  } catch (error) {
    await close();
    throw error;
  }
  if (!captured) throw new Error("Production seat did not open");
  let spec = seatSessionSpec({
    paths,
    binding: presetBinding,
    model,
    tools: captured.tools,
    instructions: captured.instructions.served,
  });
  if (test.role === "builder") {
    // Dispatch opens only the inert crew factory, preserving the production callbacks/preset.
    const build = tasks.get(ids.BUILD!)!;
    await host.supervisor.starts.startQueuedNow(build.id);
    await host.supervisor.starts.startingBehind(build.id);
    if (!reviewSpec) throw new Error("Production builder preset did not open");
    spec = reviewSpec;
    const plan = test.tasks.PLAN;
    // A planner case's own task is the plan, with no earlier answer to build on.
    const basis = plan
      ? `\n\n${renderBasisSection({
          key: "PLAN",
          title: plan.title,
          outcome: plan.outcome,
          card: plan.resolution?.offer.body,
          choice: plan.resolution?.action,
          answers: plan.resolution?.answers.map((a) => `- ${a.name}: ${a.values.join(", ")}`),
        })}`
      : "";
    spec.instructions.base += `${basis}\nTask autonomy: false. No captain merge authorization.${
      test.programs ? `\n\n${PROGRAMS_SKILL}` : ""
    }`;
  }
  for (const [alias, task] of Object.entries(test.tasks)) {
    if (task.availableOwner) {
      await host.supervisor.starts.startQueuedNow(ids[alias]!);
      await host.supervisor.starts.startingBehind(ids[alias]!);
    }
  }
  // Setup is not an evaluation effect.
  if (Object.values(test.tasks).some((task) => task.availableOwner)) starts.length = 0;
  steered.length = 0;
  delivered.length = 0;
  // Fictional aliases in the prompt map to fresh task ids; the host never resolves real records.
  const directionContext = knowledge
    ? `\n${renderDirections(knowledge.directions.standing({ kind: "firstmate", origin: "agent", canCreate: false }))}\nDisposable app catalog line: ${JSON.stringify({ action: "direction", line: ACTIONS.direction.line, valueSchema: ACTIONS.direction.value.toJSONSchema() })}\nOnly direction app changes are connected; other settings and sign-ins are disconnected.`
    : "";
  // The quota fact reaches a real first mate in its saved context; the evaluated turn opens
  // a fresh session, so the turn carries it. The case's catalog lines are reached as in the
  // app, through app_state, never written into the turn.
  const appContext = appActions.length
    ? "\nOther app settings and sign-ins are disconnected in this evaluation."
    : "";
  const quotaContext =
    test.quotaLine !== undefined ? `\nContext fact quota: ${JSON.stringify(test.quotaLine)}` : "";
  const prompt = `${test.context}${threadContext}${directionContext}${quotaContext}${appContext}\n\nIsolated records (use task_id in tool calls):\n${JSON.stringify(
    Object.fromEntries(
      Object.entries(test.tasks).filter(([, task]) => !task.unlisted).map(([alias, task]) => [
        alias,
        {
          ...(test.taskIndexOnly
            ? {
                key: alias,
                title: task.title,
                status: task.status,
                start_policy: task.start_policy,
                autonomy: task.autonomy,
              }
            : task),
          task_id: ids[alias],
          repo_id: project?.id,
          basis: task.basis ? ids[task.basis] : undefined,
          parent: task.parent ? ids[task.parent] : undefined,
        },
      ]),
    ),
    null,
    2,
  )}`;
  const normalize = (value: unknown): unknown => {
    if (typeof value === "string") return aliases[value] ?? value;
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v)]));
    return value;
  };
  const allowed =
    test.role === "firstmate"
      ? [
          "create_task",
          "update_task",
          "link_tasks",
          "tasks",
          "spawn_crewmate",
          "steer_crewmate",
          "interrupt_crewmate",
          "crew_status",
          "settle_task",
          "emit_card",
          "close_card",
          ...(test.openWork ? ["open_work"] : []),
          ...(knowledge ? ["knowledge"] : []),
          ...(knowledge || appActions.length ? ["app_change"] : []),
          // Served as in the app, so the first mate can read its guides; a read or
          // action that needs the app's requests answers only where the case connects it.
          "app_state",
        ]
      : [
          "tasks",
          "report",
          "note_progress",
          "emit_card",
          "close_card",
          ...(test.programs ? ["start_program"] : []),
          ...(test.followups ? ["file_followup"] : []),
        ];
  const refs = new Set([
    "task",
    "task_id",
    "key",
    "basis",
    "parent",
    "from",
    "to",
    "blocked_by",
    "branch_from",
    "files_from",
    "repo_id",
    "related",
    "waits_on",
  ]);
  const actualArgs = (raw: unknown): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).map(([key, value]) => [
        key,
        key === "parts" || key === "required_actions"
          ? planRefs(value)
          : key === "start_plan" && value && typeof value === "object"
            ? { ...value, changes: planRefs((value as { changes?: unknown }).changes) }
            : refs.has(key)
          ? typeof value === "string"
            ? (names[value] ?? value)
            : Array.isArray(value)
              ? value.map((ref) => names[String(ref)] ?? ref)
              : value
          : value,
      ]),
    );
  // A start the first mate's tool answered before it ran (INF-3060) ends
  // before the call returns, so an effect reads the record it left.
  const settled = async (): Promise<void> => {
    for (const task of tasks.list()) await host.supervisor.starts.startingBehind(task.id);
  };
  // The evaluated turn runs outside the first mate's own turn, which never records the
  // card choice its wake carries as read, so production refuses every filing whose origin
  // names that choice. A real turn that read the wake files it, so an origin naming the
  // choice's card, by the wake's id or the record's, is dropped and the filing runs unnamed.
  // Only the wake's card id counts: its task and choice ids are refused as an origin.
  const choiceCards = new Set(pendingChoices.map((choice) => choice.cardId));
  const readChoice = (origin: unknown) =>
    typeof origin === "string" &&
    (choiceCards.has(origin) || test.context.includes(`"card":${JSON.stringify({ id: origin })}`.slice(0, -1)));
  const withoutReadOrigin = (args: Record<string, unknown>) => {
    if (!readChoice(args.origin)) return args;
    const { origin: _read, ...rest } = args;
    return rest;
  };
  // Listing the production catalog reads every line's current value, and a disconnected
  // read throws, so app_state lists only the case's connected lines, in its own shape, with
  // their current values read from the disposable settings.
  const connectedAppState = async (raw: unknown): Promise<ToolOutput> => {
    const params = (raw ?? {}) as { area?: string; read?: string };
    // A name that is no read gets the app's own answer, which lists the reads, so a
    // first mate that mistakes an action for a read recovers as it would in the app.
    if (params.read !== undefined && !Object.hasOwn(APP_READS, params.read))
      return { text: `No read "${params.read}". Reads: ${appReadList()}` };
    if (params.read !== undefined || params.area === "reads")
      return { text: "App reads are disconnected in this evaluation." };
    const lines = await Promise.all(
      appActions
        .filter((action) => !params.area || ACTIONS[action].area === params.area)
        .map(async (action) => {
          const line = ACTIONS[action];
          return {
            action,
            area: line.area,
            tier: line.tier,
            ...actionActors(line),
            // As production previews it; a judgment line's wake never changes the answer.
            allowedNow:
              line.proposes === true ||
              isProjectChange(action) ||
              !actionRefusal(line, {
                kind: "firstmate",
                wake: "other",
                evidence: "permission preview",
              }),
            line: line.line,
            valueSchema: line.value.toJSONSchema(),
            current: line.current
              ? line.readValue(await dispatch!(line.current as CoreInvokeChannel, [] as never))
              : null,
          };
        }),
    );
    return { text: JSON.stringify(lines) };
  };
  const caseTool = (tool: BoundTool): BoundTool => ({
    ...tool,
    run: async (args: unknown) => {
      // A guide read answers from the production read over the host's bundled
      // runbooks, which touches no app store.
      if (
        tool.name === "app_state" &&
        appActions.length &&
        (args as { read?: unknown } | undefined)?.read !== GUIDE_READ
      )
        return connectedAppState(args);
      const answer = await tool.run(withoutReadOrigin(actualArgs(args)));
      await settled();
      return answer;
    },
  });
  // A builder served commands holds its app tools in its shell. They are handed to the module as
  // typed tools beside the rest, so a module adds or wraps its own the same way in either arm, and
  // the runner moves every bridged one into the shell stand-in last (`servedInArm`).
  const held = test.role === "builder" ? (spec.appCommands ?? []) : [];
  const tools = [...spec.tools, ...held]
    .filter((tool) => (test.role === "builder" && test.crewTools === "all") || allowed.includes(tool.name))
    .map(caseTool);
  const { appCommands: _held, ...seat } = spec;
  if (test.role === "firstmate" && spec.shape.turns === "rolling")
    spec.shape.record.stamp = firstmateContractStamp(tools);
  let observedStarts = starts.length;
  // A basis may be stored as a key or an id; compare the tasks they name, never the strings.
  const taskRef = (value: unknown): string | null => {
    const ref = String(value ?? "").trim();
    return ref ? (tasks.resolve(ref)?.id ?? ref) : null;
  };
  return {
    effect: (name: string, raw: unknown, output: ToolOutput): "success" | "refused" => {
      const args = actualArgs(raw);
      if (output.details?.refusal) return "refused";
      if (name === "app_change") {
        if (args.action === "allowance-reader-offer" && appActions.includes(args.action)) {
          // The kept offer the disposable settings now hold, never the model's word for it.
          const value = args.value as { accountId?: string; state?: string };
          return settings.allowanceReaderOffers()[value.accountId ?? ""]?.state === value.state
            ? "success"
            : "refused";
        }
        if (args.action !== "direction" || !knowledge) return "refused";
        const value = args.value as { op?: string; id?: string; text?: string };
        const read = knowledge.directions.read({ id: (value.id ?? "").replace(/^d:/, "") });
        if (read.state !== "ready") return "refused";
        const latest = read.direction.history[0];
        return latest?.evidence === args.evidence &&
          latest?.op === (value.op === "add" ? "publish" : value.op) &&
          (value.op !== "retire" || read.direction.retired) &&
          (value.op === "retire" || read.direction.text === value.text)
          ? "success" : "refused";
      }
      if (name === "update_task") {
        const task = tasks.resolve(String(args.task));
        if (!task) return "refused";
        if (args.start_now === true) {
          const ran = starts.length > observedStarts;
          observedStarts = starts.length;
          return ran && task.status === "active" ? "success" : "refused";
        }
        if (args.basis !== undefined && taskRef(task.shape?.basis) !== taskRef(args.basis))
          return "refused";
        if (args.title !== undefined && task.title !== String(args.title).trim().slice(0, 64))
          return "refused";
        if (args.goal !== undefined && task.goal !== (String(args.goal).trim() || null))
          return "refused";
        if (args.priority !== undefined && task.priority !== args.priority) return "refused";
        if (args.start_policy !== undefined && task.startPolicy !== args.start_policy)
          return "refused";
        if (
          args.parent !== undefined &&
          task.parentId !==
            (String(args.parent).trim() ? tasks.resolve(String(args.parent))?.id : null)
        )
          return "refused";
        if (
          args.project !== undefined &&
          task.projectId !==
            (tasks.projects.byKey(String(args.project)) ?? tasks.projects.get(String(args.project)))
              ?.id
        )
          return "refused";
        // A drop naming a replacement closes the task as done, superseded by its carrier, as
        // the app's own close does; only a plain drop leaves it dropped.
        if (args.drop === true) {
          const carried = args.replaced_by !== undefined && String(args.replaced_by).trim() !== "";
          const closed = carried
            ? task.status === "done" && task.closedReason === "superseded"
            : task.status === "dropped";
          if (!closed) return "refused";
        }
      }
      if (name === "link_tasks" && args.type === "blocks") {
        const to = tasks.resolve(String(args.to));
        const from = tasks.resolve(String(args.from));
        if (!to || !from) return "refused";
        const linked = tasks.graph.blockers(to.id).some((task) => task.id === from.id);
        return linked !== (args.remove === true) ? "success" : "refused";
      }
      if (name === "settle_task" && args.mode === "done" && args.why === "answered") {
        const task = tasks.resolve(String(args.task_id));
        return task?.status === "done" && task.closedReason === "answered" ? "success" : "refused";
      }
      if (name === "emit_card" && typeof args.body !== "string" && typeof args.reply === "string") {
        // A reply-only emit_card writes a line on the card's thread and leaves the card as it
        // was, so its effect is that line in the real thread, never a shown body. Scored as a
        // refusal it cut the whole sheet after the first case.
        const reply = args.reply.trim();
        return cards
          .messages(String(args.id ?? ""))
          .some((message) => message.who === "firstmate" && message.text.includes(reply))
          ? "success"
          : "refused";
      }
      if (name === "emit_card") {
        // Read the real store, including revised cards; never score a proposed card as shown.
        // The host draws its own strips around and inside the author's body, such as a plan
        // card's "When each part and step starts" and its steps for the captain before the
        // trailing folded sections, so a shown card's body, those taken out, holds the author's.
        return cards
          .listOpen()
          .some(
            (card) =>
              card.title === args.title &&
              typeof args.body === "string" &&
              withoutPlanStrips(card.body).includes(args.body),
          )
          ? "success"
          : "refused";
      }
      return "success";
    },
    spec: { ...seat, tools, builtins: "none" } satisfies SessionSpec as SessionSpec,
    /**
     * The commands arm's shell: the home view the app granted it, and the commands note the
     * production prompt carries for every bridged tool the seat binds, which the runner replaces
     * with the note for the tools the case serves.
     */
    commands: held.length
      ? { home: appHome, note: appCommandsNote(held) }
      : undefined,
    /** An unsafe data reader has no shell, so it keeps its tools in either arm. */
    fenced: false as boolean,
    prompt,
    ids: names,
    starts,
    delivered,
    normalize,
    state: (): EvalRun["state"] => {
      const build = ids.BUILD ? tasks.get(ids.BUILD) : undefined;
      return {
        ...(knowledge ? {
          directions: knowledge.directions.standing({ kind: "firstmate", origin: "agent", canCreate: false })
            .map(({ id, text, revision }) => ({ id: `d:${id}`, text, revision })),
          shownCards: cards.listOpen().map(({ title, body, actions }) => ({ title, body, actions })),
          directionHistory: test.directions!.map(({ id }) => knowledge.directions.read({ id })),
        } : {}),
        // A card's body as stored, whether written inline or from a body file.
        ...(appActions.length
          ? { shownCards: cards.listOpen().map(({ title, body, actions }) => ({ title, body, actions })) }
          : {}),
        ...(test.taskIndexOnly || knowledge
          ? {
              started: [...starts],
              graph: tasks.list().map((task) => ({
                id: String(normalize(task.id)),
                key: task.key,
                title: task.title,
                goal: task.goal,
                prompt: task.prompt,
                kind: task.shape?.kind,
                status: task.status,
                autonomy: effectiveTaskPolicies(task, task.repoId ? repos.get(task.repoId) : undefined)?.autonomy.value ?? null,
                startPolicy: task.startPolicy,
                parent: task.parentId ? String(normalize(task.parentId)) : undefined,
                basis: task.shape?.basis ? String(normalize(taskRef(task.shape.basis))) : undefined,
                blockers: tasks.graph.blockers(task.id).map((row) => String(normalize(row.id))),
              })),
            }
          : {}),
        ...(build
          ? {
              buildStatus: build.status,
              basis: build.shape?.basis ? String(normalize(build.shape.basis)) : undefined,
            }
          : {}),
        blockers: build ? tasks.graph.blockers(build.id).map((t) => String(normalize(t.id))) : [],
        planned: tasks
          .list()
          .filter(
            (task) =>
              task.status === "open" &&
              task.startPolicy === "on-request" &&
              taskRef(task.shape?.basis) === ids.PLAN,
          ).length,
        steered: [...steered],
        ...(test.programs
          ? {
              programs: tasks
                .list()
                .filter((task) => task.shape?.program)
                .map((task) => ({
                  title: task.title,
                  bound: task.shape!.program!.bound,
                  script: task.shape!.program!.script,
                  args: task.shape!.program!.args ?? null,
                  waitedOnBy: tasks.graph
                    .blocking(task.id)
                    .map((row) => String(normalize(row.id))),
                })),
            }
          : {}),
        taskStates: Object.fromEntries(
          Object.entries(ids).map(([alias, id]) => [alias, tasks.get(id)?.status ?? "missing"]),
        ),
        openCards: cards.listOpen().map((card) => ({
          task_id: String(normalize(card.taskId)),
          actions: card.actions.length,
        })),
      };
    },
    /** The disposable task record, for a module that reads what the host saved. */
    tasks,
    /** The isolated host's cards and threads, for a module that sets up a card turn. */
    supervisor: host.supervisor,
    /** Each input the production seat was served, in order, for a module that serves a later turn. */
    served,
    /** The disposable schedules, usage ledger, inbox and first mate, for a module that drives the host's own stores. */
    schedules: new ScheduleStore(db),
    usage: new UsageStore(db),
    inbox,
    firstmate: host.firstmate,
    /** The disposable project registry, for a module that writes history in its project's folder. */
    repos,
    /** The disposable card store, for a module that reads the cards a turn showed. */
    cards,
    close,
  };
}

/** A card's body without the host's plan strips (`placePlanStrips`), which sit inside the author's words. */
function withoutPlanStrips(body: string): string {
  return body.replace(/<section class="inf-plan-(?:parts|steps)" data-inf-plan-(?:parts|steps)>.*?<\/section>/gs, "");
}
