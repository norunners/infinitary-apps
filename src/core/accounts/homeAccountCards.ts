import type { FmEvent } from "@shared/events";
import type { computerPortOf } from "../computers/computers";
import type { HomeDevices } from "../devices/homeDevices";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import type { OfferAnswers } from "../orchestrator/offerAnswers";
import { TICK_PERIOD_MS, type Ticker } from "../orchestrator/ticker";
import type { AccountVault } from "../pi/accountVault";
import type { PlacedSessions } from "../placed/placedSessions";
import type { HomeQuota } from "../quota/homeQuota";
import { syncSignInAgainCards } from "../quota/needsReauth";
import type { HomeRouting } from "../routing/homeRouting";
import type { TaskService } from "../tasks/taskService";
import { syncComingSoonCards } from "./comingSoon";
import { startHomeClaudeCards } from "./homeClaudeCards";

/**
 * The home's account cards on every computer - the Claude account cards,
 * the sign-in-again card and the card asking to move off a provider turned
 * off for now (docs/claude-client.md, docs/quota.md,
 * docs/antigravity-client.md) - and what a cut-off or a changed login sets
 * off as it changes.
 */
export function startHomeAccountCards({
  deviceSignIns,
  computerPort,
  homeRouting,
  tasks,
  placed,
  supervisor,
  ticker,
  router,
  broadcastEvent,
  offerAnswers,
  vault,
  homeQuota,
  firstmate,
  scheduleWorkPresentation,
}: {
  deviceSignIns: Pick<HomeDevices["signIns"], "view">;
  computerPort: ReturnType<typeof computerPortOf>;
  homeRouting: Pick<HomeRouting, "selectors">;
  tasks: TaskService;
  placed: Pick<PlacedSessions, "accountOf">;
  supervisor: Pick<CrewSupervisor, "moves" | "cards" | "facts" | "reconcileCutOffs">;
  ticker: Ticker;
  router: HomeRouting["router"];
  broadcastEvent: (event: FmEvent) => void;
  offerAnswers: OfferAnswers;
  vault: Pick<
    AccountVault,
    | "onCutOffChange"
    | "onLoginChange"
    | "onAllowanceReaderChange"
    | "onCustomLimitRefused"
    | "comingSoonHeld"
  >;
  homeQuota: Pick<HomeQuota, "forgetLogin" | "readerChanged" | "limitRefused">;
  firstmate: Pick<FirstmateAgent, "onCutOffChanged">;
  scheduleWorkPresentation: (trigger?: string) => void;
}) {
  const claudeCardIds = () => deviceSignIns.view().map((computer) => computer.deviceId);
  const claudeCards = startHomeClaudeCards({
    computerIds: () => claudeCardIds(),
    computers: () => computerPort,
    selectors: () => homeRouting.selectors,
    tasks,
    boundAccount: (record) =>
      record.deviceId
        ? placed.accountOf(record.deviceId, record.id)
        : (record.accountId ?? undefined),
    waitsToRun: (taskId) => supervisor.facts.servesTurn(taskId, ticker.now()),
    router,
    supervisor,
    ticker,
    broadcastEvent,
    offerAnswers,
  });
  const syncClaudeCards = claudeCards.sync;
  // The sign-in-again card, only from proof, on every computer (needsReauth.ts).
  const syncSignInAgain = () =>
    syncSignInAgainCards(claudeCardIds(), computerPort, supervisor.cards);
  ticker.register("coming-soon-cards", TICK_PERIOD_MS, () =>
    syncComingSoonCards({
      heldHere: () => vault.comingSoonHeld(),
      computers: () => deviceSignIns.view().map((computer) => computer.signIns),
      cards: supervisor.cards,
    }),
  );
  // A cut-off recorded or cleared is heard now, not at the next tick: a
  // held lane goes on the moment its account serves again, and so does a
  // paused seat.
  vault.onCutOffChange(() => {
    scheduleWorkPresentation("cutoff");
    supervisor.reconcileCutOffs();
    firstmate.onCutOffChanged();
    syncClaudeCards();
  });
  // A changed login (the machine's Claude login switched, say): what the old
  // login was refused or read is not this account's any more, so its saved
  // refusals and last reading go and a new reading is taken now
  // (docs/quota.md "A changed login"). Health and allowance share the
  // same store reader; there is no separate focus-time identity check.
  vault.onLoginChange((accountId) => homeQuota.forgetLogin(accountId));
  vault.onAllowanceReaderChange((accountId) => homeQuota.readerChanged(accountId));
  vault.onCustomLimitRefused((accountId) => homeQuota.limitRefused(accountId));
  return { claudeCards, syncClaudeCards, syncSignInAgain };
}
