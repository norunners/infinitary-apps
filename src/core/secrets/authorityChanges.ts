import * as m from "@shared/i18n/messages.generated";
import { secretName as nameOf } from "@shared/secretNames";
import { SAVED_DECISION_WORDS, type SecretsView } from "@shared/secrets";
import { askingView } from "../askedFromAView";
import { withoutKept } from "./answersForUse";
import type { RemoteDecision } from "./approvals";
import type { ApprovalDevice, Authority, Rule } from "./authority";
import type { ProtectedSecrets } from "./protected";
import { type RemovalQuestion, removeRule, withoutRemoval } from "./removalQuestion";
import { SECRET_REQUEST_LIFETIME_MS, type SecretRequests } from "./requests";
import { identitiesOf } from "./settingsUseView";

/** What a change to the saved authority reads of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };
type Question = NonNullable<SecretsView["question"]>;

/** What `SecretsSettings` lends the changes to its saved decisions and approving devices. */
export type AuthorityChangesHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: { approvingMac?: (paired: string) => boolean };
  now: () => number;
  /**
   * Asks one question on its row in Settings (docs/secrets.md, "Asking in
   * place"), in the window that asked or the one `window` names.
   */
  askInPlace: (
    group: string,
    about: Question["about"],
    title: string,
    lines: readonly string[],
    answers: {
      confirm: { label: string; run: (proof?: RemoteDecision) => Promise<void> };
      keep: string;
      removal?: Question["removal"];
      handedOff?: true;
      onKeep?: (proof?: RemoteDecision) => Promise<void>;
    },
    window?: string,
  ) => void;
  /** The question waiting in that window, once one whose time ran out is dropped. */
  liveQuestion: (window: string) => Question | undefined;
  /** Says a line in the status line of the window that asked. */
  say: (line: string) => void;
  /** Each window's status line, by `askingWindow`; `""` is this computer's own window. */
  said: Map<string, string>;
};

/**
 * Changes to the saved decisions and approving devices (docs/secrets.md,
 * "Saved decisions", "Signed removals"), for Settings' controller
 * (`SecretsSettings`): a removal asked on its row and saved under this
 * computer's fresh confirmation, or signed by an approving Mac where this
 * computer cannot confirm the person, and the devices an enrollment saves.
 */
export class SecretAuthorityChanges {
  constructor(private readonly host: AuthorityChangesHost) {}

  /** Rules stay as saved; only the approval devices change, under fresh local confirmation. */
  async saveDevices(
    owner: Owner,
    change: (devices: ApprovalDevice[]) => ApprovalDevice[],
    reason: string,
  ): Promise<boolean> {
    const authority = owner.protected.authority();
    if (!authority) return false;
    return this.saveAuthority(
      owner,
      authority.rules,
      change(structuredClone(authority.devices)),
      reason,
    );
  }

  /**
   * The next saved decisions and approval devices, under fresh local
   * confirmation. A card shown against an older revision saves nothing.
   */
  private async saveAuthority(
    owner: Owner,
    rules: Rule[],
    devices: ApprovalDevice[],
    reason: string,
    revision?: number,
  ): Promise<boolean> {
    const current = owner.protected.authority();
    if (!current || (revision !== undefined && current.revision !== revision)) return false;
    const proposal = owner.protected.proposeAuthority({
      rules: withoutKept(rules, await owner.protected.metadata()),
      devices,
    });
    if (!proposal) return false;
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      this.host.now() + SECRET_REQUEST_LIFETIME_MS,
      reason,
    );
    return !!proof && (await owner.protected.saveAuthority(proposal.authority, proof)) === "stored";
  }

  async offerDecisions(
    owner: Owner,
    current: readonly Rule[],
    next: Rule[],
    entries: readonly { ref: string; label: string; environment?: string }[],
  ): Promise<void> {
    const words = SAVED_DECISION_WORDS;
    const named = identitiesOf(entries);
    const same = (a: Rule, b: Rule) =>
      a.id === b.id &&
      a.effect === b.effect &&
      a.secret === b.secret &&
      a.operation === b.operation &&
      a.note === b.note;
    const removed = current.filter((rule) => !next.some((one) => same(one, rule)));
    const kept = next.every((rule) => current.some((one) => same(one, rule)));
    const authority = owner.protected.authority();
    const [rule] = removed;
    if (!kept || removed.length !== 1 || !rule || !authority) {
      this.host.say(words.onlyRemove);
      return;
    }
    await this.offerRemoval(owner, authority, removeRule(rule, nameOf(named, rule.secret)), () =>
      this.saveAuthority(
        owner,
        next,
        authority.devices,
        "Confirm the exact change to your saved Secrets decisions shown in Infinitary.",
        authority.revision,
      ),
    );
  }

  async offerRemoval(
    owner: Owner,
    authority: Authority,
    spec: RemovalQuestion,
    local: () => Promise<boolean>,
  ) {
    const { group, about, title, lines, confirm, keep, saved, unchanged } = spec;
    const remote = askingView();
    const target = remote
      ? undefined
      : (await owner.protected.canConfirm())
        ? undefined
        : this.removalMac(authority.devices);
    const next = withoutRemoval(authority, about);
    const signed = remote ? this.signedRemoval(owner, next.rules, next.devices, remote) : undefined;
    if (remote && !signed) return;
    this.host.askInPlace(
      group,
      about,
      title,
      target
        ? [...lines.slice(0, -1), m.settingsSecretsRemovalOnMac({ mac: target.label })]
        : lines,
      {
        confirm: {
          label: confirm,
          run: async (proof) => {
            if (target) return this.handOffRemoval(owner, target, authority, spec);
            this.host.say((signed ? await signed.save(proof) : await local()) ? saved : unchanged);
          },
        },
        keep,
        removal: signed?.challenge,
      },
    );
  }

  removalMac(devices: ApprovalDevice[] = []) {
    return devices.find(
      (device): device is ApprovalDevice & { paired: string } =>
        !!device.paired && this.host.options.approvingMac?.(device.paired) === true,
    );
  }

  private handOffRemoval(
    owner: Owner,
    target: ApprovalDevice & { paired: string },
    authority: Authority,
    spec: RemovalQuestion,
  ): void {
    const { about, title, lines, confirm, keep, saved, unchanged } = spec;
    const reachable = this.host.options.approvingMac?.(target.paired);
    if (reachable && this.host.liveQuestion(target.paired)) {
      this.host.say(m.settingsSecretsRemovalMacBusy({ mac: target.label }));
      return;
    }
    const next = withoutRemoval(authority, about);
    const signed =
      reachable &&
      owner.protected.authority()?.revision === authority.revision &&
      this.signedRemoval(owner, next.rules, next.devices, target.paired);
    if (!signed) {
      this.host.say(unchanged);
      return;
    }
    const status = (message: string) => {
      this.host.said.set("", message);
      this.host.say(message);
    };
    this.host.say(m.settingsSecretsRemovalOnMac({ mac: target.label }));
    this.host.askInPlace(
      "handed-off-removal",
      about,
      title,
      lines,
      {
        confirm: {
          label: confirm,
          run: async (proof) => status((await signed.save(proof)) ? saved : unchanged),
        },
        keep,
        onKeep: async () => status(unchanged),
        removal: signed.challenge,
        handedOff: true,
      },
      target.paired,
    );
  }

  private signedRemoval(owner: Owner, rules: Rule[], devices: ApprovalDevice[], paired: string) {
    return owner.protected.proposeAuthorityRemoval(
      { rules, devices },
      paired,
      this.host.now() + SECRET_REQUEST_LIFETIME_MS,
    );
  }
}
