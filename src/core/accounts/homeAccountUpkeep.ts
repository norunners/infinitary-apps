import type { FmEvent } from "@shared/events";
import type { computerPortOf } from "../computers/computers";
import { computerReported } from "../devices/computerReported";
import type { DeviceSetup } from "../devices/deviceSetup";
import type { HomeDevices } from "../devices/homeDevices";
import type { StepRunner } from "../freeze/passSteps";
import { CATALOG_REFRESH_EVERY_MS } from "../models/accountStore";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import type { Flagship } from "../orchestrator/flagship";
import type { Ticker } from "../orchestrator/ticker";
import { accountKey } from "../placed/placedAccounts";
import type { startHomeCredits } from "../quota/homeCredits";
import type { QuotaService } from "../quota/quotaService";
import type { HomeRouting } from "../routing/homeRouting";
import { reconcileModelNews, reportsOf } from "../routing/modelNews";
import type { PlacedWorkScores } from "../routing/placedWork";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { OwnAccounts } from "./ownAccounts";

/**
 * The home's account upkeep: model news reconciliation across every computer,
 * sign-in report handling, quota-refresh reactions, and the daily liveness and
 * catalog refresh timers (docs/model-lists.md, docs/quota.md).
 */
export function startHomeAccountUpkeep({
  own,
  deviceSignIns,
  computerPort,
  slots,
  flagship,
  broadcastEvent,
  homeDevices,
  placedWork,
  onDeviceCredits,
  scheduleWorkPresentation,
  supervisor,
  deviceSetup,
  syncClaudeCards,
  syncSignInAgain,
  claudeCards,
  ticker,
  quota,
  firstmate,
  reconcileFirstRun,
  step,
}: {
  own: Pick<OwnAccounts, "vault" | "served" | "refreshCatalogs" | "antigravity">;
  deviceSignIns: HomeDevices["signIns"];
  computerPort: ReturnType<typeof computerPortOf>;
  slots: HomeRouting["slots"];
  flagship: Pick<Flagship, "providerNameOf">;
  broadcastEvent: (event: FmEvent) => void;
  homeDevices: Pick<HomeDevices, "attachSignIns">;
  placedWork: Pick<PlacedWorkScores, "observe">;
  onDeviceCredits: (deviceId: string) => void;
  scheduleWorkPresentation: (trigger?: string) => void;
  supervisor: Pick<CrewSupervisor, "reconcileCutOffs" | "placement" | "starts" | "watch">;
  deviceSetup: Pick<DeviceSetup, "signInsChanged">;
  syncClaudeCards: () => void;
  syncSignInAgain: () => void;
  claudeCards: { signInEnded: (accountId: string) => void };
  ticker: Pick<Ticker, "now">;
  quota: Pick<QuotaService, "latest" | "recatalog">;
  firstmate: Pick<FirstmateAgent, "onQuotaRefreshed">;
  reconcileFirstRun: () => void;
  step: StepRunner;
}) {
  const { vault, served, refreshCatalogs, antigravity } = own;
  // Models a read brought in or took away, seeded and said once each
  // (modelNews.ts), over every computer's read lists.
  const reconcileActivation = async () =>
    reconcileModelNews({
      vault,
      served,
      computers: await reportsOf(
        deviceSignIns.deviceIds().map((deviceId) => computerPort.at(deviceId)),
      ),
      slots,
      providerName: (providerId) => flagship.providerNameOf(providerId),
      note: (text) => broadcastEvent({ type: "firstmate_note", text }),
    });
  homeDevices.attachSignIns(
    computerReported({
      lastSaid: (deviceId) => deviceSignIns.lastSaid(deviceId),
      observe: (deviceId, reading) => placedWork.observe(deviceId, reading),
      credits: (deviceId) => onDeviceCredits(deviceId),
      presentWork: () => scheduleWorkPresentation("device-sign-ins"),
      reconcileCutOffs: () => supervisor.reconcileCutOffs(),
      setupChanged: (deviceId) => deviceSetup.signInsChanged(deviceId),
      placementChanged: (deviceId) => supervisor.placement.deviceSignInsChanged(deviceId),
      spentRead: (deviceId) => supervisor.starts.spent.allowanceRead(deviceId),
      syncCards: () => {
        syncClaudeCards();
        syncSignInAgain();
      },
      sweepGates: (now) => supervisor.watch.sweepGates(now),
      modelNews: reconcileActivation,
      now: ticker.now,
    }),
    (deviceId, accountId) => claudeCards.signInEnded(accountKey(deviceId, accountId)),
  );
  // The low-frequency liveness sweep (broker refresh posture): a
  // harness-owned auth status read per enabled account on app start and
  // daily - keeps idle Pi tokens warm. Cards for a dead credential come
  // from the quota snapshot's proof, not from !connected.
  const sweepAccountLiveness = async () => {
    await vault.sweepLiveness().catch(() => []);
  };
  return {
    startSweeps: (
      credits: Pick<ReturnType<typeof startHomeCredits>, "creditsCards" | "autoSavedResets">,
    ) => {
      const { creditsCards, autoSavedResets } = credits;
      const onQuotaRefreshed = () => {
        const snapshot = quota.latest();
        syncSignInAgain();
        creditsCards.readHere(snapshot);
        autoSavedResets.read();
        syncClaudeCards();
        firstmate.onQuotaRefreshed();
        // A start this Mac's spent allowance stopped may route again.
        void supervisor.starts.spent.allowanceRead(LOCAL_MACHINE_ID);
        // A refresh may clear a quota-reset gate (R1).
        void supervisor.watch.sweepGates(ticker.now());
        void reconcileActivation();
      };
      void reconcileActivation();
      // A settled read moved what an account serves: the catalog routing walks
      // is rebuilt over the last snapshot (no fetch), then the lists and news.
      const onCatalogSettled = () => {
        quota.recatalog();
        void reconcileActivation();
        reconcileFirstRun();
      };
      // The runtime catalog reads (docs/model-lists.md): started, never awaited,
      // and only once the sweep has refreshed which accounts are connected.
      // Claude's catalog read takes the store slot; a rejected allowance read
      // during it defers until the next reading rather than queueing a refresh.
      void sweepAccountLiveness().then(() => {
        void reconcileActivation();
        reconcileFirstRun();
        void served.refreshAll();
        // Antigravity's offers are the program's answer, asked with no conversation.
        void antigravity.checkOffers();
      });
      const startIntervals = () => {
        const livenessInterval = setInterval(
          () => {
            void step("account-liveness", () =>
              sweepAccountLiveness().then(() => {
                reconcileFirstRun();
                return served.refreshAll();
              }),
            );
          },
          24 * 60 * 60 * 1000,
        );
        // A model a connected account's provider publishes reaches its lists while
        // the app stays open (docs/model-lists.md, "Where "served" comes from").
        const catalogInterval = setInterval(() => {
          void step("catalog-refresh", () => {
            const refreshed = refreshCatalogs({ clientLists: true });
            void antigravity.checkOffers();
            return refreshed;
          });
        }, CATALOG_REFRESH_EVERY_MS);
        return () => {
          clearInterval(livenessInterval);
          clearInterval(catalogInterval);
        };
      };
      return { onQuotaRefreshed, onCatalogSettled, startIntervals };
    },
  };
}
