import type { OwnAccounts } from "../accounts/ownAccounts";
import { providerViewsOf } from "../accounts/providerViews";
import type { ClaudeAuthBackend } from "../claude/claudeAuth";
import type { HomeDevices } from "../devices/homeDevices";
import type { CoreEventSink } from "../events";
import type { FirstRunService } from "../firstRun";
import type { ForgeSignIns } from "../forge/signIns";
import type { KiroAccountBackend } from "../kiro/kiroAccountBackend";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import type { PiAuthService } from "../pi/piAuth";
import type { PlacedSessions } from "../placed/placedSessions";
import type { SaidPolicies } from "../policy/computerPolicies";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { HomeQuota } from "../quota/homeQuota";
import type { HomeRouting } from "../routing/homeRouting";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskService } from "../tasks/taskService";
import type { WorkspaceService } from "../workspace/workspaceService";
import { computerPortOf, homeCopiesOf } from "./computers";

/**
 * The home's computer port over this computer and paired computers that run
 * work (docs/helper.md), reading providers, allowances, working copies and
 * policies through one shape.
 */
export function startHomeComputerPort({
  own,
  auth,
  claudeBackend,
  kiroBackend,
  forgeSignIns,
  homeQuota,
  settings,
  slots,
  firstmate,
  supervisor,
  emit,
  firstRun,
  now,
  tasks,
  workspace,
  policy,
  homeDevices,
  placedCopies,
  saidPolicies,
}: {
  own: Pick<OwnAccounts, "vault" | "served" | "antigravity" | "allowance">;
  auth: PiAuthService;
  claudeBackend: ClaudeAuthBackend;
  kiroBackend: KiroAccountBackend;
  forgeSignIns: ForgeSignIns;
  homeQuota: HomeQuota;
  settings: SettingsStore;
  slots: HomeRouting["slots"];
  firstmate: FirstmateAgent;
  supervisor: Pick<CrewSupervisor, "sessions">;
  emit: CoreEventSink;
  firstRun: () => FirstRunService;
  now: () => number;
  tasks: TaskService;
  workspace: WorkspaceService;
  policy: ManagedPolicyOwner;
  homeDevices: Pick<HomeDevices, "signIns" | "reachOf" | "work">;
  placedCopies: PlacedSessions["copies"];
  saidPolicies: SaidPolicies;
}) {
  const { vault, served, antigravity } = own;
  const { quota } = homeQuota;
  const providerViews = () =>
    providerViewsOf(vault, auth, [claudeBackend, kiroBackend, antigravity.backend]);
  const computerPort = computerPortOf(
    {
      providers: providerViews,
      forges: forgeSignIns,
      vault,
      homeQuota: {
        ...homeQuota,
        setKeepGoingOnCredits: (accountId, on) => {
          own.allowance.setKeepGoingOnCredits(accountId, on, quota.latest());
          quota.restamp();
        },
      },
      upkeep: { served, settings, slots, firstmate, sessions: supervisor.sessions, emit },
      firstRun,
      now,
      copies: homeCopiesOf(tasks, workspace),
      policy,
      antigravityMoved: () => antigravity.moved(),
    },
    {
      signIns: homeDevices.signIns,
      reachOf: homeDevices.reachOf,
      versions: homeDevices.work,
      copies: placedCopies,
      policies: saidPolicies,
    },
  );
  return { providerViews, computerPort };
}
