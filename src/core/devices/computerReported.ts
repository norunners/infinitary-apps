import type { QuotaSnapshotView } from "@shared/quota";
import type { ComputerSignIns } from "@shared/signIns";

/** What the home reacts with when a computer that runs work says its sign-ins (`computerReported`). */
export type ComputerReportedSteps = {
  lastSaid: (deviceId: string) => Pick<ComputerSignIns, "quota"> | null;
  /** Its reading charged against that computer's running work (`PlacedWorkScores.observe`). */
  observe: (deviceId: string, reading: QuotaSnapshotView) => void;
  credits: (deviceId: string) => void;
  presentWork: () => void;
  reconcileCutOffs: () => void;
  setupChanged: (deviceId: string) => void;
  placementChanged: (deviceId: string) => void;
  /** A start that computer's spent allowance stopped may route there again. */
  spentRead: (deviceId: string) => Promise<void>;
  syncCards: () => void;
  /** Every quota-reset gate checked now (`IdleLadder.sweepGates`). */
  sweepGates: (now: number) => Promise<void>;
  /** Model news over every computer's read lists (`reconcileModelNews`). */
  modelNews: () => Promise<void>;
  now: () => number;
};

/**
 * The home's reaction to a computer that runs work saying its sign-ins,
 * heard at once rather than at the next tick (docs/helper.md, "Its own
 * sign-ins"): its setup card and placement read them, a task waiting for a
 * sign-in there may start, and - as for the home's own reading
 * (docs/quota.md, "Which account serves") - every quota-reset gate is
 * checked again and its read lists may say a model left (INF-11366's plan,
 * part 2).
 */
export function computerReported(steps: ComputerReportedSteps): (deviceId: string) => void {
  return (deviceId) => {
    const reading = steps.lastSaid(deviceId)?.quota;
    if (reading) steps.observe(deviceId, reading);
    steps.credits(deviceId);
    steps.presentWork();
    steps.reconcileCutOffs();
    steps.setupChanged(deviceId);
    steps.placementChanged(deviceId);
    void steps.spentRead(deviceId);
    steps.syncCards();
    void steps.sweepGates(steps.now());
    void steps.modelNews();
  };
}
