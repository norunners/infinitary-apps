import { secretName as nameOf } from "@shared/secretNames";
import type { SecretApprovals, SecretDecision, SecretDecisionInput } from "@shared/secrets";
import { askingView, askingViewLists } from "../askedFromAView";
import { type SecretAsk, secretApprovers } from "./approvalCard";
import {
  type ChallengeNonce,
  type RemoteDecision,
  ROWS_DECISION_FORMAT,
  ROWS_DECISION_TASK,
} from "./approvals";
import type { SecretEnrollments } from "./enrollments";
import { SECRET_APPROVER_FROM_CONTROLLER } from "./fromAWindow";
import type { ProtectedSecrets } from "./protected";
import { receiptView } from "./receiptView";
import type { SecretRequests, UseReceipt } from "./requests";
import { savedIdentities, withUse } from "./settingsUseView";
import { cardGroupOf, type UseCards } from "./useCards";

/** What a device's approvals read of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };

/** What `SecretsSettings` lends its remote decisions. */
export type RemoteDecisionsHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: {
    open?: (initialize: boolean) => Promise<ProtectedSecrets>;
    keyBrings?: (nonce: ChallengeNonce) => SecretApprovals["brings"];
  };
  /** The protected owner, opened when it is not open yet. */
  ready: () => Promise<Owner | undefined>;
  /** Whether a card of this group is up with its passes. */
  offering: (group: string) => boolean;
  /**
   * Whether `pass` is the card of `group`'s Only this time now, or with
   * `task` its Allow for this task (Allow for each task on a shared card).
   */
  offers: (group: string, pass: string, task: boolean) => boolean;
  /** The switch on each paired device's row and the code cards it leads to. */
  enrollments: Pick<SecretEnrollments, "isAsked" | "confirmHere">;
  /** Uses whose approval card is up. */
  useCards: UseCards;
  /** Who asks and what runs, from the use's checked facts. */
  ask: (owner: Owner, request: string) => SecretAsk;
  /** Takes down a use's card once it no longer waits. */
  withdrawUseCard: (receipt: UseReceipt) => void;
  /**
   * Answers a use card with `run` while no press on it is taken, then draws
   * it again with any row still waiting or takes it down; false, running
   * nothing, while a press on it is already being answered.
   */
  answerCard: (card: string, run: () => Promise<void>) => Promise<boolean>;
};

/**
 * A phone's or a Mac's approvals (docs/secrets.md, "Remote decisions"), for
 * Settings' controller (`SecretsSettings`): what one device reads of the uses
 * waiting now and its signed Allow or its Deny; the key it offers through the
 * code card is `SecretEnrollments`'.
 */
export class SecretRemoteDecisions {
  constructor(private readonly host: RemoteDecisionsHost) {}

  /**
   * What a phone reads (docs/secrets.md, "Remote decisions"): its enrollment, and the uses
   * and kept-key brings (`SecretBrings.keyBrings`) waiting now as their cards describe them.
   * Only an enrolled device gets the challenge it signs; no value or rule crosses, and of
   * the other devices only their labels, while this computer cannot confirm the person.
   */
  async approvals(device: string): Promise<SecretApprovals> {
    const view = askingView();
    const owner = await this.host.ready().catch(() => undefined);
    const authority = owner?.protected.authority();
    const enrolled = authority?.devices.find((one) => one.device === device);
    const saved = owner ? await savedIdentities(owner) : [];
    const nonceFor: ChallengeNonce = (request, digest, expires) =>
      (enrolled && owner?.protected.challenge(request, digest, expires)?.nonce) || null;
    const waiting = owner
      ? owner.requests.receipts().flatMap((receipt) => {
          const pending = owner.requests.pending(receipt.request);
          if (!pending) return [];
          const use = receiptView(owner, receipt);
          const identities = withUse(saved, use.secrets);
          const challenge = enrolled
            ? owner.protected.challenge(receipt.request, pending.digest, pending.expires)
            : undefined;
          return [
            {
              request: receipt.request,
              card: this.host.useCards.has(receipt.request)
                ? this.host.useCards.card(receipt.request)
                : null,
              digest: pending.digest,
              // The expiry the device signs is its challenge's own.
              expires: challenge?.expires ?? pending.expires,
              nonce: challenge?.nonce ?? null,
              reason: use.reason,
              recipient: use.recipient,
              task: this.host.ask(owner, receipt.request).task,
              secrets: use.secrets.map(({ ref, label, version, environment }) => ({
                ref,
                label,
                version,
                environment,
                name: nameOf(identities, ref),
              })),
              facts: use.facts,
            },
          ];
        })
      : [];
    return {
      availability: owner
        ? await owner.protected.status()
        : this.host.options.open
          ? "unavailable"
          : "not-enabled",
      home: authority?.home ?? null,
      device: enrolled
        ? { label: enrolled.label, generation: enrolled.generation, key: enrolled.publicKey }
        : null,
      offered: this.host.offering(`enroll-${device}`),
      asked: !!view && this.host.enrollments.isAsked(view),
      waiting,
      ...(owner && !(await owner.protected.canConfirm())
        ? { approvers: secretApprovers(owner.protected) }
        : {}),
      brings: owner ? (this.host.options.keyBrings?.(nonceFor) ?? []) : [],
      ...(owner ? { formats: [ROWS_DECISION_FORMAT, ROWS_DECISION_TASK] } : {}),
      ...(askingViewLists(SECRET_APPROVER_FROM_CONTROLLER)
        ? { confirmHere: this.host.enrollments.confirmHere() }
        : {}),
    };
  }

  /** A phone's decision on one use: Allow passes only with its enrolled signature; a refusal needs none. */
  async decideRemotely(input: SecretDecisionInput): Promise<SecretDecision> {
    const owner = await this.host.ready().catch(() => undefined);
    if (!owner) return { state: "unavailable" };
    if (input.kind === "deny") {
      return { state: (await owner.requests.deny(input.request))?.state ?? "unavailable" };
    }
    if (input.kind === "allow-rows") return this.decideRows(owner, input);
    const decision: RemoteDecision = {
      kind: "remote",
      device: input.device,
      generation: input.generation,
      nonce: input.nonce,
      signature: input.signature,
    };
    // The remote approval does not go through the window's card action.
    const receipt = await owner.requests.approve(input.request, decision, "started", (started) =>
      this.host.withdrawUseCard(started),
    );
    return { state: receipt?.state ?? "unavailable" };
  }

  /**
   * One device's signed Allow for a shared card's ticked rows
   * (`infinitary-secrets-decision/2`; docs/secrets.md, "Uses that wait
   * together"). The press must be on the card's current drawing: its pass is
   * still one the card offers, so no row joined after the person saw it.
   * Signed as Allow for this task, the pass must be that answer's, so the
   * card offered it for every row, and each row's task then holds the
   * allowance this computer's own Allow for this task grants.
   * The rows it signs and the rows it read unticked must name every row the
   * card shows now, each once, or nothing is allowed or refused. Every signed
   * row is checked again first; one whose facts changed ends `invalidated`
   * and the rest keep waiting, since one signature allows its whole list or
   * none of it. Then the signature spends every row's
   * challenge at once, the rows start in the signed order, each awaited only
   * until its program begins, and the rows read unticked are refused.
   */
  private async decideRows(
    owner: Owner,
    input: Extract<SecretDecisionInput, { kind: "allow-rows" }>,
  ): Promise<SecretDecision> {
    // No await lies between this check and `answerCard` taking the card's
    // offers down, so no row can join in between.
    const task = input.allows === "task";
    if (!this.host.offers(cardGroupOf(input.card), input.pass, task)) return { state: "waiting" };
    const listed = this.host.useCards.on(input.card).filter((one) => owner.requests.pending(one));
    const signed = input.uses.map((use) => use.request);
    const named = [...signed, ...input.refused];
    if (
      listed.length === 0 ||
      named.length !== listed.length ||
      new Set(named).size !== named.length ||
      !listed.every((one) => named.includes(one))
    )
      return { state: "waiting" };
    let allowed = false;
    const answered = await this.host.answerCard(input.card, async () => {
      for (const request of signed) if (!(await owner.requests.recheck(request))) return;
      const uses: { request: string; digest: string }[] = [];
      for (const request of signed) {
        const pending = owner.requests.pending(request);
        if (!pending) return;
        uses.push({ request, digest: pending.digest });
      }
      const proofs = owner.protected.confirmRemoteUses(
        {
          device: input.device,
          generation: input.generation,
          signature: input.signature,
          uses: input.uses,
          ...(task ? { kind: "task" as const } : {}),
        },
        uses,
      );
      if (!proofs) return;
      allowed = true;
      for (const [i, request] of signed.entries())
        await owner.requests.approve(request, proofs[i], "launched");
      for (const request of input.refused)
        if (owner.requests.status(request)?.state === "waiting") await owner.requests.deny(request);
    });
    if (!answered) return { state: "waiting" };
    const states = signed.map((one) => owner.requests.status(one)?.state ?? "unavailable");
    if (!allowed) return { state: states.find((one) => one !== "waiting") ?? "waiting" };
    return {
      state:
        states.find((one) => one !== "executing" && one !== "completed") ??
        states[0] ??
        "unavailable",
    };
  }
}
