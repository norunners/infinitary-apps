import { standingCutOff } from "@shared/accounts";
import type { CutOffClass } from "@shared/authFailure";
import type { ClaudeAccessSource } from "@shared/claudeAccess";
import { catalogEntry } from "@shared/providers";
import type { ComputerSignIns, signInPlace } from "@shared/signIns";
import type { AccountSelectors } from "../computers/accountChoice";
import { choiceThere, heldBySignIn } from "../computers/accountChoice";
import type { QuotaCatalogModel } from "../quota/auth";
import {
  actualComputerPool,
  type ComputerPool,
  catalogWhereUnlisted,
  computerPool,
  type PoolChoice,
  type ServedPool,
} from "../routing/computerPool";
import type { ModelSession } from "../session/session";
import { accountKey, parseAccountKey } from "./accountKeys";
import type { CrewMachines } from "./crewMachines";
import { PlacedSession } from "./placedSession";

export { accountKey, accountKeyOn, accountOnKey, parseAccountKey } from "./accountKeys";

/**
 * What the crew reads of a computer's own sign-ins and accounts (docs/helper.md,
 * "Its own sign-ins"), from what that computer last said of them: the models
 * a task there is routed among, the account a conversation there is bound to,
 * and a cut-off standing on it. Never one of this Mac's own accounts.
 */

export type PlacedAccountsOptions = {
  /**
   * What a computer last said of its own sign-ins (`DeviceSignIns`), asked
   * when it has said nothing yet; absent, it is known to serve nothing.
   */
  signIns?: (deviceId: string) => Promise<ComputerSignIns | null>;
  /**
   * Asks a computer its sign-ins again (`DeviceSignIns.refresh`), so what it
   * says next was written after everything heard from it before: true only
   * when it answered.
   */
  refreshSignIns?: (deviceId: string) => Promise<boolean>;
  /**
   * The same, read now without asking (`DeviceSignIns.lastSaid`): a cut-off
   * it names on the account a task there is bound to holds that task.
   * Absent, nothing there ever holds one.
   */
  saidSignIns?: (deviceId: string) => ComputerSignIns | null;
  /** Every model this Mac's catalog lists, provider-wide, which needs no sign-in here. */
  catalogModels?: () => readonly QuotaCatalogModel[];
  /** How the home's words place a computer (`PlacedSessions.placeOf`). */
  placeOf: (deviceId: string) => ReturnType<typeof signInPlace>;
  /**
   * Every computer's account selector (`AccountSelectors`), which binds a
   * model there to the account the one account rule picks.
   */
  selectors: () => Pick<AccountSelectors, "over">;
  now: () => number;
};

export class PlacedAccounts
  implements
    Pick<
      CrewMachines,
      | "signInsOf"
      | "served"
      | "servingAccount"
      | "cutOffOf"
      | "modelHeldOf"
      | "knows"
      | "accountPlace"
      | "signInWait"
    >
{
  constructor(private readonly options: PlacedAccountsOptions) {}

  async signInsOf(machine: string): Promise<ComputerSignIns | null> {
    return (await this.options.signIns?.(machine)) ?? null;
  }

  async served(machine: string, fresh = false, taskId?: string): Promise<ServedPool> {
    // A fresh read is what that computer answers now, never what it said
    // before: one that did not answer confirms nothing.
    if (
      fresh &&
      this.options.refreshSignIns &&
      (await this.options.refreshSignIns(machine).catch(() => false)) !== true
    )
      throw new Error(
        `${this.options.placeOf(machine).who} did not say what it serves now, so nothing opened there is taken yet.`,
      );
    const said = (await this.options.signIns?.(machine)) ?? null;
    const selector = this.options.selectors().over(machine, () => said);
    const pool = this.poolOf(machine, said, taskId);
    // What Use on alone keeps from the task there, for its wait's words
    // (`RouteResult.useOnOnly`): the models of accounts that serve but whose
    // Use on leaves the task's project out. Work tied to no task reads only
    // the accounts on All projects.
    const kept = new Set(pool.available.map((model) => `${model.provider}/${model.id}`));
    const leftOut = this.poolOf(machine, said, taskId, undefined, {
      serves: (account) => selector.serving(account.id),
      account: () => undefined,
    }).available.filter((model) => !kept.has(`${model.provider}/${model.id}`));
    const project = selector.projectOf(taskId);
    return {
      ...pool,
      ...(leftOut.length > 0 ? { leftOut } : {}),
      passingOver: (passing) => this.poolOf(machine, said, taskId, passing),
      servesNow: (account, model) =>
        account !== undefined && selector.servesNow(account, model, project),
    };
  }

  /**
   * The pool a task there routes among, each model bound to the account
   * the one account rule picks there (`choiceThere`): only the models its
   * sign-ins say they serve, as an Automatic start routes among; an account
   * that lists none, and every account of a computer too old to say, takes
   * this Mac's catalog for its provider, and stands in for a model only
   * while no account's list names it.
   */
  private poolOf(
    machine: string,
    said: ComputerSignIns | null,
    taskId: string | undefined,
    passing?: (key: string, account: string) => boolean,
    choice: PoolChoice = choiceThere(
      this.options.selectors().over(machine, () => said),
      said,
      taskId,
      passing,
    ),
  ): ComputerPool {
    // A sign-in without a remote session factory must not enter even the catalog fallback.
    if (said?.accounts.some((account) => account.providerId === "kiro"))
      said = {
        ...said,
        accounts: said.accounts.filter((account) => account.providerId !== "kiro"),
      };
    const who = this.options.placeOf(machine).who;
    const models = this.options.catalogModels?.() ?? [];
    const now = this.options.now();
    const pool =
      actualComputerPool(who, catalogWhereUnlisted(said, models), models, now, choice) ??
      computerPool(who, said, models, now, choice);
    // An account that lists nothing serves a model only while none lists it.
    const actual = actualComputerPool(who, said, models, now, choice);
    const servedBy: ReadonlyMap<string, ReadonlySet<string>> | undefined =
      pool.servedBy && actual ? new Map([...pool.servedBy, ...actual.servedBy]) : pool.servedBy;
    return {
      ...pool,
      ...(servedBy ? { servedBy } : {}),
      deviceId: machine,
    };
  }

  servingAccount(session: ModelSession): string | undefined {
    return session instanceof PlacedSession ? session.servingAccount() : undefined;
  }

  cutOffOf(account: string): { class: CutOffClass; since: number; resetsAt?: number } | undefined {
    const row = this.accountRow(account);
    return row ? standingCutOff(row, this.options.now()) : undefined;
  }

  /**
   * Where a Claude account there takes its access when it is not a
   * subscription sign-in, as that computer last said; undefined for a
   * subscription, and for a key of this Mac's own.
   */
  accessOf(account: string): ClaudeAccessSource | undefined {
    return this.accountRow(account)?.access;
  }

  modelHeldOf(account: string, model: string): { since: number; resetsAt: number } | undefined {
    const now = this.options.now();
    const hold = this.accountRow(account)?.modelHolds?.find(
      (held) => held.model === model && held.resetsAt > now,
    );
    return hold ? { since: hold.since, resetsAt: hold.resetsAt } : undefined;
  }

  knows(account: string): boolean {
    const key = parseAccountKey(account);
    if (!key || !this.options.saidSignIns) return true;
    return this.options.saidSignIns(key.deviceId) !== null;
  }

  accountPlace(account: string): { provider: string; where: string } | undefined {
    const key = parseAccountKey(account);
    if (!key) return undefined;
    const providerId = this.accountRow(account)?.providerId;
    return {
      provider: providerWord(providerId),
      where: this.options.placeOf(key.deviceId).where,
    };
  }

  signInWait(
    machine: string,
  ): { account: string; provider: string; class: CutOffClass; resetsAt?: number } | undefined {
    const now = this.options.now();
    const held = heldBySignIn(this.options.saidSignIns?.(machine), now);
    const cutOff = held ? standingCutOff(held, now) : undefined;
    return held && cutOff
      ? {
          account: accountKey(machine, held.id),
          provider: providerWord(held.providerId),
          class: cutOff.class,
          ...(cutOff.resetsAt !== undefined ? { resetsAt: cutOff.resetsAt } : {}),
        }
      : undefined;
  }

  private accountRow(account: string) {
    const key = parseAccountKey(account);
    if (!key) return undefined;
    return this.options
      .saidSignIns?.(key.deviceId)
      ?.accounts.find((row) => row.id === key.accountId);
  }
}

/** A provider's name as wait words say it, its id when the catalog has none. */
export function providerWord(providerId: string | undefined): string {
  return (providerId && catalogEntry(providerId)?.name) || providerId || "its subscription";
}
