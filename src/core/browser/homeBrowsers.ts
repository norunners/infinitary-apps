import type { FmEvent } from "@shared/events";
import { browserRuleValues, strictestPolicy } from "@shared/managedPolicy";
import type { HomeDevices } from "../devices/homeDevices";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import type { AppPaths } from "../paths";
import type { PlacedSessions } from "../placed/placedSessions";
import type { SaidPolicies } from "../policy/computerPolicies";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { LateTaskFacts } from "../tasks/homeTaskProtocol";
import type { TaskService } from "../tasks/taskService";
import {
  createHomeBrowserStores,
  type HomeBrowserAudit,
  startTaskBrowsers,
} from "./homeTaskBrowsers";

/**
 * The home's task browsers (docs/task-browser.md) and the administrator's
 * switch that turns them off, here and on each computer that runs work
 * (docs/managed-policy.md).
 */
export function startHomeBrowsers({
  host,
  paths,
  tasks,
  workDevices,
  devices,
  taskFacts,
  broadcastEvent,
  policy,
  saidPolicies,
  placed,
  emit,
  audit,
}: {
  host: Pick<HostCapabilities, "app" | "browser">;
  paths: AppPaths;
  tasks: Pick<TaskService, "get" | "note" | "listActive" | "onChange">;
  workDevices: HomeDevices["work"];
  devices: HomeDevices["pairing"];
  taskFacts: LateTaskFacts;
  broadcastEvent: (event: FmEvent) => void;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  saidPolicies: SaidPolicies;
  placed: Pick<PlacedSessions, "browserCapability" | "legacyBrowserGrant">;
  emit: CoreEventSink;
  /** The audit stream's sender (docs/audit-stream.md). */
  audit?: HomeBrowserAudit;
}) {
  const browserDisabled = (taskId: string) => {
    const device = tasks.get(taskId)?.deviceId;
    return strictestPolicy([
      policy.current().effective,
      saidPolicies.of(device ?? "")?.effective ?? null,
    ]).disableBrowser;
  };
  const browserOptions = {
    host,
    paths,
    tasks,
    workDevices,
    devices,
    cardStack: () => taskFacts.cardStack,
    broadcastEvent,
    policy: () => policy.current().effective,
    taskDisabled: browserDisabled,
    browserCapability: (device: string) => placed.browserCapability(device),
    computerDisabled: (device: string) => saidPolicies.of(device)?.effective.disableBrowser,
    browserPolicyReported: (device: string) => saidPolicies.reportedInContact(device),
    legacyGrant: (task: string) => placed.legacyBrowserGrant(task),
    audit,
  };
  const browserData = createHomeBrowserStores(browserOptions);
  const readBrowsers = () =>
    browserData && startTaskBrowsers({ ...browserOptions, stores: browserData });
  const refreshBrowserPolicy = (deviceId?: string) => {
    browserData?.policyChanged(deviceId);
    emit("inf:policy:worker", null);
    taskFacts.cardStack?.cards.scheduleBroadcast();
  };
  watchHomeBrowserPolicy(policy, () => refreshBrowserPolicy());
  saidPolicies.subscribe(refreshBrowserPolicy);
  workDevices.onWorkDevice(({ deviceId, contact }) => {
    if (contact === "gone") saidPolicies.disconnected(deviceId);
  });
  return { browserData, readBrowsers, browserDisabled };
}

/**
 * Calls `refresh` each time the home's own browser policy changes: its
 * `disableBrowser`, or any of the five keys a computer that runs work joins
 * with its own (`browserRuleValues`). The refresh sends each computer the
 * policy order, on which it asks the home's keys again, and redraws the
 * home's own open browsers; a change to any other key sends nothing.
 */
export function watchHomeBrowserPolicy(
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">,
  refresh: () => void,
): void {
  const said = () => {
    const effective = policy.current().effective;
    return JSON.stringify([effective.disableBrowser, browserRuleValues(effective)]);
  };
  let last = said();
  policy.subscribe(() => {
    const next = said();
    if (next === last) return;
    last = next;
    refresh();
  });
}
