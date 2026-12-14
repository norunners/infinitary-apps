import { deviceRunsWork } from "@shared/devices";
import { runsForAnotherFirstmate } from "@shared/sshConnection";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { ANTIGRAVITY_CONTROL_PROFILE } from "../antigravity/antigravitySession";
import type { HomeDevices } from "../devices/homeDevices";
import { reachedByCaptainKey } from "../orchestrator/computerFacts";
import type { HomePersonalSet } from "../session/homePersonalSet";
import type { SessionFactories } from "../session/session";
import type { RepoRegistry } from "../workspace/repoRegistry";
import type { WorkspaceService } from "../workspace/workspaceService";
import { PlacedSessions, type PlacedSessionsOptions } from "./placedSessions";

type PlacementDevices = Pick<
  HomeDevices,
  "work" | "pairing" | "signIns" | "sshConnections" | "reachOf" | "updatingOf"
>;

export function startHomePlacedSessions({
  tasks,
  paths,
  beforeAct,
  homeDevices,
  browsers,
  sessionFactories,
  repos,
  workspace,
  folderMissing,
  quotaCatalogModels,
  scheduleWorkPresentation,
  broadcastEvent,
  now,
  homePersonalSet,
  selectors,
  policyOf,
}: Pick<
  PlacedSessionsOptions,
  "tasks" | "paths" | "browsers" | "now" | "selectors" | "policyOf"
> & {
  beforeAct: NonNullable<PlacedSessionsOptions["beforeKept"]>;
  homeDevices: PlacementDevices;
  sessionFactories: SessionFactories;
  repos: Pick<RepoRegistry, "get" | "list">;
  workspace: Pick<WorkspaceService, "ensureDefaultRepo" | "dispatchBase">;
  folderMissing: NonNullable<PlacedSessionsOptions["folderMissing"]>;
  quotaCatalogModels: NonNullable<PlacedSessionsOptions["catalogModels"]>;
  scheduleWorkPresentation: () => void;
  broadcastEvent: PlacedSessionsOptions["broadcastEvent"];
  homePersonalSet: HomePersonalSet;
}): PlacedSessions {
  const {
    work: workDevices,
    pairing: devices,
    signIns: deviceSignIns,
    sshConnections,
    reachOf,
  } = homeDevices;
  const deviceById = (id: string) => devices.list().find((device) => device.id === id);
  return new PlacedSessions({
    tasks,
    paths,
    beforeKept: beforeAct,
    devices: workDevices,
    onThisMac: (deviceId) => devices.onThisMac(deviceId),
    reachedByCaptainKey: (deviceId) => {
      const device = deviceById(deviceId);
      return !!device && reachedByCaptainKey(device, (address) => devices.ownKeyPlacedIn(address));
    },
    browsers,
    profiles: {
      pi: sessionFactories.pi.controlProfile,
      ...(sessionFactories.antigravity ? { antigravity: ANTIGRAVITY_CONTROL_PROFILE } : {}),
      ...(sessionFactories.claude ? { claude: sessionFactories.claude.controlProfile } : {}),
    },
    deviceName: (deviceId) => deviceById(deviceId)?.name,
    deviceView: deviceById,
    computers: () =>
      devices
        .list()
        .filter((device) => deviceRunsWork(device.kind))
        .map((device) => device.id),
    devicePlace: (deviceId) => devices.placeOf(deviceId),
    projectName: (repoId) => repos.get(repoId)?.name,
    // A placed task's branch and kept work come into its project's own
    // repository here, or this Mac's local workspace for a task with none.
    homeRepo: async (repoId) =>
      repoId ? repos.get(repoId)?.path : await workspace.ensureDefaultRepo(),
    refreshDefaultBranch: (repoDir) => workspace.dispatchBase(repoDir),
    folderMissing,
    projectOrigin: (repoId) => repos.get(repoId)?.origin,
    workingBranch: (repoId, taskId) =>
      branchWorkGoesInto(taskId ? tasks.get(taskId) : undefined, repos.get(repoId)),
    projects: () => repos.list().map((repo) => repo.id),
    // A task there is routed among that computer's own sign-ins, with the
    // models they say they serve, as this Mac's catalog describes them.
    signIns: (deviceId) => deviceSignIns.signInsOf(deviceId),
    // A cut-off that computer names on a task's account there holds the
    // task, as one on this Mac's own holds a task here.
    saidSignIns: (deviceId) => deviceSignIns.lastSaid(deviceId),
    refreshSignIns: (deviceId) => deviceSignIns.refresh(deviceId),
    catalogModels: quotaCatalogModels,
    selectors,
    runsForAnotherFirstmate: (deviceId) => runsForAnotherFirstmate(sshConnections.state(deviceId)),
    reachOf,
    updatingOf: homeDevices.updatingOf,
    reachMoved: scheduleWorkPresentation,
    broadcastEvent: (event) => broadcastEvent(event),
    now,
    personal: homePersonalSet,
    ...(policyOf ? { policyOf } : {}),
  });
}
