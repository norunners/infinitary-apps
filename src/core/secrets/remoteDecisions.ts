import { secretName as nameOf } from "@shared/secretNames";
import {
  SECRET_DEVICE_WORDS,
  type SecretApprovals,
  type SecretDecision,
  type SecretDecisionInput,
  type SecretEnrollInput,
  type SecretsView,
} from "@shared/secrets";
import { askingView } from "../askedFromAView";
import { type SecretAsk, secretApprovers } from "./approvalCard";
import { approvalKey, type ChallengeNonce, type RemoteDecision } from "./approvals";
import type { ApprovalDevice } from "./authority";
import { ApproverNeeds, enrollCardBody } from "./enrollment";
import type { ProtectedSecrets } from "./protected";
import { receiptView } from "./receiptView";
import type { SecretRequests, UseReceipt } from "./requests";
import { savedIdentities, withUse } from "./settingsUseView";
import type { UseCards } from "./useCards";

/** What a device's approvals read of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };

/** What `SecretsSettings` lends its remote decisions. */
export type RemoteDecisionsHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: {
    open?: (initialize: boolean) => Promise<ProtectedSecrets>;
    keyBrings?: (nonce: ChallengeNonce) => SecretApprovals["brings"];
    withdraw: (id: string, reason: string) => void;
    changed: () => void;
  };
  /** The protected owner, opened when it is not open yet. */
  ready: () => Promise<Owner | undefined>;
  /** Every pass the controller holds, by its id; a card's passes share its group. */
  offers: Map<string, { group: string }>;
  /** Whether a card of this group is up with its passes. */
  offering: (group: string) => boolean;
  /** Raises a host card whose choices each run once (`SecretsSettings.offer`). */
  offer: (
    group: string,
    title: string,
    body: string,
    actions: { label: string; run: () => Promise<void> }[],
  ) => void;
  /** Uses whose approval card is up. */
  useCards: UseCards;
  /** Who asks and what runs, from the use's checked facts. */
  ask: (owner: Owner, request: string) => SecretAsk;
  /** Takes down a use's card once it no longer waits. */
  withdrawUseCard: (receipt: UseReceipt) => void;
  /** The approving devices' next list, under fresh local confirmation (`SecretAuthorityChanges`). */
  saveDevices: (
    owner: Owner,
    change: (devices: ApprovalDevice[]) => ApprovalDevice[],
    reason: string,
  ) => Promise<boolean>;
  /** Says a line in the status line of the window that asked. */
  say: (line: string) => void;
};

/**
 * A phone's or a Mac's approvals (docs/secrets.md, "Remote decisions"), for
 * Settings' controller (`SecretsSettings`): what one device reads of the uses
 * waiting now, the key it offers through the code card, and its signed Allow
 * or its Deny, with the phones Settings -> Devices asked for a key.
 */
export class SecretRemoteDecisions {
  /**
   * Paired phones whose switch the captain turned on in Settings -> Devices:
   * each offers its key when it next reads its approvals. Process-local, like
   * the cards it leads to; nothing is enrolled until the code card is confirmed.
   */
  readonly askedPhones = new Set<string>();
  /** The paired device each waiting enrollment offer came from, by its approval device. */
  private readonly offeredFrom = new Map<string, string>();
  private readonly needs = new ApproverNeeds();

  constructor(private readonly host: RemoteDecisionsHost) {}

  /** Paired phones on their way to approving: a key's card is up, or the home waits for the key. */
  phoneSetups(): NonNullable<SecretsView["phones"]> {
    const comparing = new Map(
      [...this.offeredFrom]
        .filter(([device]) => this.host.offering(`enroll-${device}`))
        .map(([device, paired]) => [paired, `card-secrets-enroll-${device}`]),
    );
    return [
      ...[...comparing].map(([paired, card]) => ({ paired, state: "comparing" as const, card })),
      ...[...this.askedPhones]
        .filter((paired) => !comparing.has(paired))
        .map((paired) => ({ paired, state: "waiting" as const, ...this.needs.of(paired) })),
    ];
  }

  /** The switch on a paired phone turned off before its key enrolled: stop asking, and take down its card. */
  cancelPhone(paired: string): void {
    this.askedPhones.delete(paired);
    this.needs.delete(paired);
    for (const [device, from] of this.offeredFrom) {
      if (from !== paired) continue;
      this.offeredFrom.delete(device);
      const group = `enroll-${device}`;
      for (const [id, offer] of this.host.offers)
        if (offer.group === group) this.host.offers.delete(id);
      this.host.options.withdraw(`card-secrets-${group}`, SECRET_DEVICE_WORDS.cancelled);
    }
  }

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
      asked: !!view && this.askedPhones.has(view),
      waiting,
      ...(owner && !(await owner.protected.canConfirm())
        ? { approvers: secretApprovers(owner.protected) }
        : {}),
      brings: owner ? (this.host.options.keyBrings?.(nonceFor) ?? []) : [],
    };
  }

  /**
   * A phone offers its approval key. Nothing changes until the captain compares
   * the code on both screens and confirms on this computer; a new key for the
   * same device enrolls it at the next generation.
   */
  async enroll(input: SecretEnrollInput): Promise<SecretApprovals> {
    // The paired device that asks, so its row in Settings -> Devices carries the switch.
    const paired = askingView();
    const key = input.key;
    if (paired && this.needs.heard(paired, input, this.askedPhones.has(paired)))
      this.host.options.changed();
    if (key === undefined) return this.approvals(input.device);
    const owner = await this.host.ready().catch(() => undefined);
    const current = owner?.protected
      .authority()
      ?.devices.find((one) => one.device === input.device);
    // Only Secrets that are set up and open can take an approval device. The same
    // key offered again from a paired device the home has not linked it to links
    // it, through the same comparison and confirmation as a new key.
    // Enrolling saves under this computer's own confirmation, so one that
    // cannot confirm the person raises no code card it could not carry out.
    if (
      owner &&
      (await owner.protected.status()) === "available" &&
      (await owner.protected.canConfirm()) &&
      approvalKey(key) &&
      (current?.publicKey !== key || (!!paired && current.paired !== paired))
    ) {
      if (paired) this.offeredFrom.set(input.device, paired);
      else this.offeredFrom.delete(input.device);
      const settled = () => {
        if (paired) this.askedPhones.delete(paired);
        this.offeredFrom.delete(input.device);
      };
      this.host.offer(
        `enroll-${input.device}`,
        SECRET_DEVICE_WORDS.enrollTitle(input.label),
        enrollCardBody(input, key, current),
        [
          {
            label: SECRET_DEVICE_WORDS.confirm,
            run: async () => {
              const saved = await this.host.saveDevices(
                owner,
                (devices) => {
                  const previous = devices.find((one) => one.device === input.device);
                  return [
                    ...devices.filter((one) => one.device !== input.device),
                    {
                      device: input.device,
                      label: input.label,
                      generation: (previous?.generation ?? 0) + 1,
                      publicKey: key,
                      ...(paired ? { paired } : {}),
                    },
                  ];
                },
                `Let ${input.label} approve Secrets uses.`,
              );
              settled();
              this.host.say(
                saved ? SECRET_DEVICE_WORDS.enrolled(input.label) : SECRET_DEVICE_WORDS.unchanged,
              );
            },
          },
          { label: SECRET_DEVICE_WORDS.notNow, run: async () => settled() },
        ],
      );
      this.host.options.changed();
    }
    return this.approvals(input.device);
  }

  /** A phone's decision on one use: Allow passes only with its enrolled signature; a refusal needs none. */
  async decideRemotely(input: SecretDecisionInput): Promise<SecretDecision> {
    const owner = await this.host.ready().catch(() => undefined);
    if (!owner) return { state: "unavailable" };
    if (input.kind === "deny") {
      return { state: (await owner.requests.deny(input.request))?.state ?? "unavailable" };
    }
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
}
