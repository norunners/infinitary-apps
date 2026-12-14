import { type AccountView, standingCutOff } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { CLAUDE_CLIENT_MISSING_TEXT, CLIENT_MISSING, CLIENT_OUTDATED } from "@shared/claudeClient";
import { backendForProvider } from "@shared/providers";
import type { ComputerSignIns } from "@shared/signIns";
import { CUT_OFF_REFUSED, CUT_OFF_SIGNED_OUT } from "../accounts/credentialHealth";
import type { AccountAttachment, SignInHold } from "../orchestrator/crewSupervisorOptions";
import { accountKey, accountKeyOn } from "../placed/placedAccounts";
import {
  type AccountPool,
  AccountSelector,
  type AccountSelectorOptions,
} from "../routing/accountRouter";
import type { PoolChoice } from "../routing/computerPool";
import { type AccountFacts, readingNow } from "./accountFacts";

/**
 * Account choice for every computer by one rule (docs/quota.md, "Which
 * account serves"; docs/helper.md, "A task's model"): the home's own
 * accounts and each computer that runs work's are chosen by the same
 * `AccountSelector` over the same shape of facts (`AccountFacts`), read
 * through one pool (`reportedAccountPool`): the home's built in process
 * (`ownAccountFacts`), a computer's from what it last said of its
 * sign-ins. Only the home picks, so its record keeps what a pick leaves
 * behind for every computer's accounts alike: the work already running on
 * each account (`PlacedWorkScores`) and when each was last picked
 * (`SelectionMarks`).
 */

/**
 * When the home last picked each account, the home's own by its id and a
 * computer that runs work's by its key (`accountKeyOn`): the round-robin
 * cursor `selectAccount` reads among accounts whose allowance is unknown
 * or tied. An account's first read takes the newest pick the home's record
 * keeps of it (`DecisionStore.lastAccountPick`), so equal accounts keep
 * taking turns across a restart on every computer.
 */
export class SelectionMarks {
  private readonly at = new Map<string, number | undefined>();

  constructor(
    private readonly now: () => number,
    private readonly saved?: (key: string) => number | undefined,
  ) {}

  lastSelectedAt(key: string): number | undefined {
    if (!this.at.has(key)) this.at.set(key, this.saved?.(key));
    return this.at.get(key);
  }

  mark(key: string): void {
    this.at.set(key, this.now());
  }
}

/** What a computer's selector reads of its facts, besides the accounts. */
export type ReportedAccounts = AccountPool &
  Pick<AccountSelectorOptions, "quota" | "accountModels">;

/**
 * One computer's accounts as the selector reads them, from its account
 * facts (`AccountFacts`), the home's own (null) as a computer that runs
 * work's: each row's on switch, sign-in, pin and Use on; a missing or
 * outdated client (the row's `detail`) and a standing refusal or lost
 * sign-in withhold it; a standing spent allowance reads as no room
 * (`heldSpent`), whatever the reading says; its allowance reading is read
 * by the one staleness rule (`readingNow`) and each account's model list
 * is the facts' own. An account the facts do not list is none of its own.
 */
export function reportedAccountPool(
  deviceId: string | null,
  facts: () => AccountFacts | null | undefined,
  marks: SelectionMarks,
  now: () => number,
): ReportedAccounts {
  const rows = () => facts()?.accounts ?? [];
  const row = (accountId: string) => rows().find((account) => account.id === accountId);
  return {
    list: (providerId) =>
      rows()
        .filter((account) => providerId === undefined || account.providerId === providerId)
        .map((account) => {
          const last = marks.lastSelectedAt(accountKeyOn(deviceId, account.id));
          return {
            id: account.id,
            providerId: account.providerId,
            label: account.label,
            enabled: account.enabled,
            ...(last !== undefined ? { lastSelectedAt: last } : {}),
          };
        }),
    pinnedAccount: (providerId) =>
      rows().find((account) => account.pinned && account.providerId === providerId)?.id,
    connectedSync: (accountId) => {
      const account = row(accountId);
      if (!account) return false;
      return account.needsReauth === true ? false : account.connected;
    },
    withheldReason: (accountId) => {
      const account = row(accountId);
      return account ? withheldReasonOf(account, now()) : undefined;
    },
    heldSpent: (accountId) => {
      const account = row(accountId);
      return account !== undefined && standingCutOff(account, now())?.class === "no_headroom";
    },
    markSelected: (accountId) => marks.mark(accountKeyOn(deviceId, accountId)),
    limitedToSync: (accountId) => row(accountId)?.useOn,
    quota: { latest: () => readingNow(facts()?.quota, now()) },
    accountModels: () => {
      // A computer too old to list what it serves lists nothing: every
      // account of the provider stands in, as before it listed.
      const served = facts()?.served;
      return served?.map((entry) => ({
        accountId: entry.accountId,
        models: entry.models.map((model) => ({ provider: model.provider, id: model.id })),
      }));
    },
  };
}

/**
 * Why an account row serves nothing right now, as its health reason, if it
 * does not: a missing or outdated client (the row's `detail` carries its
 * words), or a standing refusal or lost sign-in. The one reading of it the
 * pool, the withheld models and the cut-off rule share, as the home's vault
 * read its own (`AccountVault.withheldReason`).
 */
export function withheldReasonOf(account: AccountView, nowMs: number): string | undefined {
  if (account.detail !== undefined)
    return account.detail === CLAUDE_CLIENT_MISSING_TEXT ||
      account.providerId === ANTIGRAVITY_PROVIDER_ID
      ? CLIENT_MISSING
      : CLIENT_OUTDATED;
  const cutOff = standingCutOff(account, nowMs)?.class;
  if (cutOff === "refused") return CUT_OFF_REFUSED;
  if (cutOff === "signed_out") return CUT_OFF_SIGNED_OUT;
  return undefined;
}

/**
 * The models a withheld account on one computer would serve, with why it is
 * withheld, from its account facts: what `listed` names for the account
 * (`AccountVault.listedModels` at the home), a client-served
 * account's own list, since a withheld account lists nothing it serves.
 * A Pi account is left out, as a withheld one there has no models to name.
 * Routing reads them only to say why a task was served from a lower level
 * than it asked for (`Router.withheldCause`), on every computer alike.
 */
export function withheldModelsOf(
  facts: AccountFacts | null | undefined,
  nowMs: number,
  listed: (account: AccountView) => readonly { provider: string; id: string }[],
): { provider: string; id: string; reason: string }[] {
  if (!facts) return [];
  return facts.accounts.flatMap((account) => {
    if (!account.enabled || backendForProvider(account.providerId) === "pi") return [];
    const reason = withheldReasonOf(account, nowMs);
    if (!reason) return [];
    return listed(account).map((model) => ({ provider: model.provider, id: model.id, reason }));
  });
}

export type AccountSelectorsOptions = {
  /** The home's own account facts, built in process (`ownAccountFacts`). */
  home: () => AccountFacts | null;
  /** What each computer that runs work last said of its sign-ins (`DeviceSignIns.lastSaid`). */
  said: (deviceId: string) => AccountFacts | null;
  /** The project a task is in (`AccountSelectorOptions.projectOf`), the same on every computer. */
  projectOf: (taskId: string) => string | null;
  decisions: AccountSelectorOptions["decisions"];
  marks: SelectionMarks;
  /** The work running on each account, from the home's record, for every computer's picks. */
  placedWork?: AccountSelectorOptions["placedWork"];
  /** The first mate's account to protect, which lives only on the home. */
  flagshipAccountId?: () => string | null;
  now: () => number;
  /**
   * The read projection each computer's selector runs a resume's or a
   * pick's reads in (`AccountSelectorOptions.readFacts`): its last report
   * is narrowed once per run of reads, not once per account lookup.
   */
  readFacts?: AccountSelectorOptions["readFacts"];
};

/**
 * Every computer's selector, as the computer port names a computer
 * (`ComputerPort.at`): null is the home's, an id a computer that runs
 * work's, each choosing by the same rule over its own account facts.
 */
export class AccountSelectors {
  private readonly there = new Map<string | null, AccountSelector>();

  constructor(private readonly options: AccountSelectorsOptions) {}

  /** The account facts of the home (null) or the computer with that id, as the rules read them now. */
  facts(deviceId: string | null): AccountFacts | null {
    return deviceId === null ? this.options.home() : this.options.said(deviceId);
  }

  /** The sign-in a cut-off alone holds there, when nothing else serves (`heldBySignIn`). */
  signInHold(deviceId: string | null): SignInHold | undefined {
    const now = this.options.now();
    const held = heldBySignIn(this.facts(deviceId), now);
    const cutOff = held ? standingCutOff(held, now) : undefined;
    return held && cutOff
      ? {
          account: accountKeyOn(deviceId, held.id),
          providerId: held.providerId,
          class: cutOff.class,
          ...(cutOff.resetsAt !== undefined ? { resetsAt: cutOff.resetsAt } : {}),
        }
      : undefined;
  }

  /** The selector for the home (null) or the computer with that id, over its facts now. */
  at(deviceId: string | null): AccountSelector {
    let selector = this.there.get(deviceId);
    if (!selector) {
      selector = this.over(deviceId, () => this.facts(deviceId));
      this.there.set(deviceId, selector);
    }
    return selector;
  }

  /**
   * A selector for a computer over facts other than its last ones, such
   * as what an Automatic placement just asked of it.
   */
  over(deviceId: string | null, facts: () => AccountFacts | null | undefined): AccountSelector {
    const { quota, accountModels, ...pool } = reportedAccountPool(
      deviceId,
      facts,
      this.options.marks,
      this.options.now,
    );
    const placedWork = this.options.placedWork;
    return new AccountSelector({
      pool,
      quota,
      ...(accountModels ? { accountModels } : {}),
      ...(placedWork ? { placedWork } : {}),
      // The work running there charges this computer's own reading, which the
      // home observes as each computer says its sign-ins.
      ...(placedWork && deviceId !== null ? { placedSource: deviceId } : {}),
      // The first mate never runs on a computer that runs work.
      flagshipAccountId:
        deviceId === null ? (this.options.flagshipAccountId ?? (() => null)) : () => null,
      decisions: this.options.decisions,
      projectOf: this.options.projectOf,
      now: this.options.now,
      ...(deviceId !== null
        ? {
            recordAs: {
              computer: deviceId,
              key: (accountId: string) => accountKey(deviceId, accountId),
            },
          }
        : {}),
      ...(this.options.readFacts ? { readFacts: this.options.readFacts } : {}),
    });
  }
}

/**
 * The crew's account attachment as every computer's selectors answer it
 * (`AccountAttachment`): each pick, resume, label and serving state on the
 * computer the task runs on, null for the home; whether one of this Mac's
 * accounts serves a model now stays the home's selector's.
 */
export function selectorsAttachment(
  selectors: AccountSelectors,
): Pick<
  AccountAttachment,
  | "selectForSpawn"
  | "pickForSpawn"
  | "reselectForResume"
  | "labelOf"
  | "providerOf"
  | "servingState"
  | "serves"
  | "offersModel"
  | "activeAccount"
  | "signInHold"
> {
  const home = selectors.at(null);
  return {
    selectForSpawn: (taskId, provider, crew, deviceId) =>
      selectors.at(deviceId ?? null).selectForSpawn(taskId, provider, crew),
    pickForSpawn: (taskId, provider, crew, deviceId) =>
      selectors.at(deviceId ?? null).pickForSpawn(taskId, provider, crew),
    reselectForResume: (taskId, accountId, model, deviceId) =>
      selectors.at(deviceId ?? null).reselectForResume(taskId, accountId, model),
    labelOf: (accountId, deviceId) => selectors.at(deviceId ?? null).labelOf(accountId),
    providerOf: (accountId, deviceId) => selectors.at(deviceId ?? null).providerOf(accountId),
    servingState: (deviceId) => selectors.at(deviceId ?? null).servingState(),
    serves: (accountId, model, taskId) => home.servesNow(accountId, model, home.projectOf(taskId)),
    offersModel: (accountId, model, deviceId) =>
      selectors.at(deviceId ?? null).offersModel(accountId, model),
    activeAccount: (providerId, deviceId) =>
      selectors.at(deviceId ?? null).activeAccount(providerId),
    signInHold: (deviceId) => selectors.signInHold(deviceId ?? null),
  };
}

/**
 * How a computer's routing pool binds its accounts (`PoolChoice`), from its
 * selector: an account serves while the selector offers it to the task
 * (`AccountSelector.offers`), a standing spent allowance alone holds one
 * (`AccountSelector.heldOnlySpent`), and each provider and model takes the
 * account a crewmate's pick there would bind now (`crewAccount`), passing
 * over the accounts `passing` names for that model.
 */
export function choiceThere(
  selector: AccountSelector,
  signIns: ComputerSignIns | null | undefined,
  taskId?: string,
  passing?: (key: string, account: string) => boolean,
): PoolChoice {
  const passed = (provider: string, model: string | undefined) => {
    if (!passing || model === undefined) return undefined;
    const key = `${provider}/${model}`;
    return (signIns?.accounts ?? [])
      .filter((account) => account.providerId === provider && passing(key, account.id))
      .map((account) => account.id);
  };
  return {
    serves: (account) => selector.offers(account.id, taskId),
    heldSpent: (account) => selector.heldOnlySpent(account.id, taskId),
    account: (provider, model) =>
      selector.crewAccount(provider, model, undefined, taskId, passed(provider, model)),
  };
}

/**
 * Wait or fail when only a cut-off holds a start, by one rule on every
 * computer, the home included (docs/quota.md, "Which account serves"):
 * the account a lost sign-in or a refusal alone keeps from serving, when
 * nothing else on that computer serves. A task for that computer waits for
 * that sign-in and starts once it serves again, as a computer with no
 * sign-in at all waits for one. A spent allowance never waits here: the
 * start is routed, reads the allowance as spent and stops on the card that
 * lists every task a spent allowance stopped, naming its reset. Undefined
 * when something there serves, a spent allowance holds one of its
 * accounts, or nothing would serve even without a cut-off.
 */
export function heldBySignIn(
  facts: AccountFacts | null | undefined,
  nowMs: number,
): AccountView | undefined {
  const open = (facts?.accounts ?? []).filter(
    (account) =>
      account.enabled &&
      account.connected &&
      account.needsReauth !== true &&
      account.detail === undefined,
  );
  const cutOffs = open.map((account) => standingCutOff(account, nowMs)?.class);
  if (cutOffs.some((cutOff) => cutOff === undefined || cutOff === "no_headroom")) return undefined;
  return open[0];
}
