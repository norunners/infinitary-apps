import { join } from "node:path";
import { browserRulesOf } from "@shared/browserRules";
import type { FmEvent } from "@shared/events";
import { browserRuleValues, type ManagedPolicy } from "@shared/managedPolicy";
import { canOpenAgain } from "@shared/taskBrowser";
import { AxiChannel } from "../axi/channel";
import type { DevicePairing } from "../devices/pairing";
import type { HostCapabilities } from "../host";
import type { JobManager } from "../jobs/jobManager";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import { type AppPaths, crewmateEvidenceDir } from "../paths";
import {
  type AuditCrossed,
  HomeBrowsers,
  PlacedBrowsers,
  type PlacedBrowsersOptions,
} from "../placed/placedBrowsers";
import type { ShellGroups } from "../placed/shellGroups";
import type { TaskService } from "../tasks/taskService";
import type { OrgTelemetry } from "../usageReport/orgTelemetry";
import { computerSizeStandIn, taskBrowserLimit, thisComputerSize } from "./browserLimit";
import { browserLookup } from "./connectionGuard";
import { keptPagesIn } from "./keptPages";
import { PageStarts } from "./pageStarts";
import { PrivateSites } from "./privateSites";
import { TaskBrowsers } from "./taskBrowsers";
import { WebSignIns } from "./webSignIns";

export type HomeBrowserAudit = Pick<OrgTelemetry, "audit" | "auditFrom" | "auditAddress">;
/**
 * Each task's own browser (docs/task-browser.md), on a host that has one.
 * A task's browser goes when the task closes; the app's quit stops them
 * all. A task on another computer has its browser there, beside its shell;
 * the captain reads and drives it from here (docs/task-browser.md, "On
 * another computer"), wherever this Mac keeps task browsers of its own.
 */
type HomeBrowserOptions = {
  host: Pick<HostCapabilities, "app" | "browser">;
  paths: AppPaths;
  tasks: Pick<TaskService, "get" | "note" | "listActive" | "onChange">;
  /** The computers that run work, which hold the browsers of their tasks. */
  workDevices: PlacedBrowsersOptions["devices"];
  devices: Pick<DevicePairing, "list">;
  /** The card stack, which hears the captain's Return control; absent until the supervisor holds it. */
  cardStack: () => Pick<CrewSupervisor, "cardActions"> | undefined;
  broadcastEvent: (event: FmEvent) => void;
  /** This computer's own managed policy, with what an organization set (docs/managed-policy.md). */
  policy: () => ManagedPolicy["effective"];
  taskDisabled?: (task: string) => boolean;
  computerDisabled?: (device: string) => boolean | undefined;
  browserPolicyReported?: PlacedBrowsersOptions["browserPolicyReported"];
  legacyGrant?: PlacedBrowsersOptions["legacyGrant"];
  browserCapability?: (device: string) => boolean | undefined;
  /**
   * The home's sender of the organization's audit events (`OrgTelemetry`,
   * docs/audit-stream.md): its own browsers' events, and those a computer
   * that runs work crosses here.
   */
  audit?: HomeBrowserAudit;
  stores?: HomeBrowsers;
};

export function startTaskBrowsers(options: HomeBrowserOptions): HomeBrowsers | undefined {
  if (options.policy().disableBrowser) return undefined;
  return options.stores ?? createHomeBrowserStores(options);
}

/** Keeps management of saved data available without granting browser access. */
export function createHomeBrowserStores(options: HomeBrowserOptions): HomeBrowsers | undefined {
  const { host, paths, tasks, broadcastEvent, cardStack } = options;
  if (!host.browser) return undefined;
  const webSignIns = new WebSignIns(paths.webSignInsDir);
  // The captain's private sites list (docs/task-browser.md, "Private sites"):
  // read here as a browser opens a page, and lent to every computer that runs work.
  const privateSites = new PrivateSites(paths.privateSitesFile);
  const localBrowsers = new TaskBrowsers({
    host: host.browser,
    max: taskBrowserLimit(
      computerSizeStandIn(process.env, host.app.packaged) ?? thisComputerSize(),
    ),
    disabled: () => options.policy().disableBrowser === true,
    installedOnly: () => options.policy().disableBuiltInBrowserEngine === true,
    rules: () => browserRulesOf(options.policy()),
    ...browserLookup(host.app.packaged),
    evidenceDir: (taskId) => crewmateEvidenceDir(paths, taskId),
    // A page's request for a file takes one from the task's working copy alone.
    workingCopy: (taskId) => tasks.get(taskId)?.worktreeDir ?? undefined,
    // What happens to a task's browser is news on its record.
    note: (taskId, text) => tasks.note(taskId, text, { news: true }),
    ...(options.audit
      ? {
          audit: (taskId, body) => options.audit?.audit(taskId, body),
          auditing: () => options.audit?.auditAddress() !== undefined,
        }
      : {}),
    // The record's Browser line and the view re-read the task's detail.
    onChange: (taskId) => broadcastEvent({ type: "task_browser", taskId }),
    // The captain's Return control is its crewmate's one wake, through
    // the task's durable lane (docs/task-browser.md, "Taking control").
    onReturned: (taskId, returned) => cardStack()?.cardActions.browserReturned(taskId, returned),
    // Nothing answers at the page the captain waits at: its crewmate's one
    // wake for that outage (docs/task-browser.md, "When nothing answers").
    onUnanswered: (taskId, unanswered) =>
      cardStack()?.cardActions.pageUnanswered(taskId, unanswered),
    // Room came free here: each crewmate the limit refused is woken once
    // (docs/task-browser.md, "What a crewmate has"), unless its task has
    // since moved to a computer that runs work, where this room is no use.
    onSlotFree: (taskId, free) => {
      if (tasks.get(taskId)?.deviceId) return;
      cardStack()?.cardActions.browserSlotFree(taskId, free);
    },
    // A stopped page is kept in its task's folder, so a restart can open it again.
    kept: keptPagesIn((taskId) => join(paths.crewmatesDir, taskId)),
    // A page's saved start, beside it, run when nothing answers there.
    starts: new PageStarts({ folderOf: (taskId) => join(paths.crewmatesDir, taskId) }),
    // The signed-in sites this Mac keeps (docs/task-browser.md, "Signed-in sites").
    signIns: webSignIns,
    privateSites: () => privateSites.list(),
  });
  const placedBrowsers = new PlacedBrowsers({
    devices: options.workDevices,
    homeDisabled: () => options.policy().disableBrowser === true,
    taskDisabled: (task) => options.taskDisabled?.(task) === true,
    computerDisabled: (device) => options.computerDisabled?.(device),
    browserPolicyReported: options.browserPolicyReported,
    legacyGrant: options.legacyGrant,
    cancelSavedHandoffs: (task, stillHeld) =>
      cardStack()?.cardActions.cancelBrowserHandoffs(task, stillHeld),
    browserCapability: (device) => options.browserCapability?.(device),
    deviceOf: (taskId) => tasks.get(taskId)?.deviceId,
    onTaskPlacementChange: (check) =>
      tasks.onChange(({ taskIds, removed, reset }) => {
        if (reset) check();
        else for (const task of [...taskIds, ...removed]) check(task);
      }),
    activeTasks: () => tasks.listActive().map((task) => task.id),
    nameOf: (deviceId) =>
      options.devices.list().find((device) => device.id === deviceId)?.name ?? "That computer",
    // Each computer that runs work keeps its own signed-in sites, which Settings lists.
    computers: () =>
      options.devices
        .list()
        .filter((device) => device.kind === "work")
        .map((device) => device.id),
    privateSites,
    installedOnly: () => options.policy().disableBuiltInBrowserEngine === true,
    browserRules: () => browserRuleValues(options.policy()),
    note: (taskId, text) => tasks.note(taskId, text, { news: true }),
    onChange: (taskId) => broadcastEvent({ type: "task_browser", taskId }),
    onReturned: (taskId, returned) => cardStack()?.cardActions.browserReturned(taskId, returned),
    onUnanswered: (taskId, unanswered) =>
      cardStack()?.cardActions.pageUnanswered(taskId, unanswered),
    onSlotFree: (taskId, free) => cardStack()?.cardActions.browserSlotFree(taskId, free),
    ...(options.audit
      ? {
          onAudit: (crossed: AuditCrossed) =>
            options.audit?.auditFrom(crossed.event, crossed.computer, crossed.sentTo),
        }
      : {}),
  });
  // A change takes effect at once in every open browser, here and on each computer that runs work.
  privateSites.onChange((sites) => {
    localBrowsers.privateSitesChanged(sites);
    placedBrowsers.privateSitesChanged(sites);
  });
  return new HomeBrowsers(localBrowsers, placedBrowsers, privateSites);
}

/**
 * The task channel (docs/axi-commands.md): a crewmate reaches its task's
 * browser through `infinitary-browser-axi` in its shell, each command in a
 * process of its own. With no such process, or no browser, no crewmate has
 * one. A closed task's key answers nothing more, whatever its browser did.
 */
export async function openTaskChannel(options: {
  host: Pick<HostCapabilities, "app" | "axiProcess">;
  paths: Pick<AppPaths, "taskChannelDir">;
  /** The folder of the app's own task commands. */
  axiBinDir: string;
  tasks: Pick<TaskService, "get" | "onChange">;
  jobs: Pick<JobManager, "answering">;
  /** Where a Claude crewmate's shell that names itself is kept (docs/axi-commands.md, "Never the crew's"). */
  shellGroups?: Pick<ShellGroups, "add">;
  /** The task browsers, which go with their tasks. */
  browsers:
    | (Pick<HomeBrowsers, "fact" | "waits" | "forgetWait" | "closeTask"> &
        Partial<Pick<HomeBrowsers, "lifecycleFact">>)
    | undefined;
  browserDisabled?: (taskId: string) => boolean;
}): Promise<AxiChannel | undefined> {
  const { host, tasks, browsers } = options;
  const taskCommands = host.axiProcess
    ? await AxiChannel.open({
        spawner: host.axiProcess,
        ...(options.browserDisabled ? { browserDisabled: options.browserDisabled } : {}),
        binDir: options.axiBinDir,
        version: host.app.version,
        keysDir: options.paths.taskChannelDir,
        // A command that reached the app keeps Pi's shell waiting for its answer.
        answering: (shell) => options.jobs.answering(shell),
        ...(options.shellGroups ? { shellGroups: options.shellGroups } : {}),
      }).catch((error: unknown) => {
        console.warn(
          `[task-commands] no task channel, so no crewmate has a browser or integrations: ${error instanceof Error ? error.message : String(error)}`,
        );
        return undefined;
      })
    : undefined;
  if (browsers || taskCommands) {
    tasks.onChange((change) => {
      for (const taskId of change.removed) {
        browsers?.closeTask(taskId, { gone: true });
        taskCommands?.revoke(taskId);
      }
      for (const taskId of change.taskIds) {
        // A refusal belongs to the computer it was refused on, so a task
        // that moved away forgets it here, and coming back brings none.
        if (tasks.get(taskId)?.deviceId) browsers?.forgetWait(taskId);
        // A browser stopped before the close still has a page Open again would
        // start, so its close is heard too; only one the close already ended is not.
        const fact = browsers?.lifecycleFact?.(taskId) ?? browsers?.fact(taskId);
        const browserLive = fact !== undefined && (fact.state === "open" || canOpenAgain(fact));
        // A crewmate the limit refused has no browser yet, but its wait goes with the close.
        const waits = browsers?.waits(taskId) ?? false;
        if (!browserLive && !waits && !taskCommands?.granted(taskId)) continue;
        const status = tasks.get(taskId)?.status;
        if (status !== "done" && status !== "dropped") continue;
        // A closed task's key answers nothing more, whatever its browser did.
        taskCommands?.revoke(taskId);
        if (browserLive || waits) browsers?.closeTask(taskId);
      }
    });
  }
  return taskCommands;
}
