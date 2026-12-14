import type { AccountView } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import * as m from "@shared/i18n/messages.generated";
import type { AuthPromptView } from "@shared/providers";
import {
  type ComputerSignIns,
  isSignInOrderChannel,
  type SignInOrderChannel,
  type SignInOrderRequest,
  type SignInStep,
  signInOrders,
} from "@shared/signIns";
import { ANTIGRAVITY_ON_COMPUTERS } from "../antigravity/placedContract";
import type { SavedResetReach } from "../codex/savedReset";
import {
  redeemOwnSavedReset,
  savedResetReach,
  setOwnUseSavedResets,
  signOutCodexHome,
} from "../codex/savedResets";
import { signInsReport } from "../computers/signInsReport";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { HostKeychain } from "../host";
import type { AuthInteractionBridge } from "../pi/piAuth";
import {
  type ComputerAccounts,
  type ComputerAccountsOptions,
  startComputerAccounts,
} from "./accounts";
import { type ComputerForgesOptions, type HeldForges, startComputerForges } from "./forges";

/**
 * A computer that runs work signing in to its own subscriptions for its
 * home (docs/helper.md, "Its own sign-ins"): it answers the home's sign-in
 * orders (src/shared/signIns.ts) and runs each sign-in here, into its own
 * store. Each step goes to the home once while it is in reach, and the
 * captain's answer comes back once inside an order: this computer keeps it
 * only as long as the provider's own flow holds it.
 *
 * Nothing opens a browser here: a link the flow names is the home's to open,
 * on the captain's screen. A sign-in whose home goes out of reach stops,
 * since nobody could answer it.
 *
 * Its sign-in where projects live (`./forges.ts`) answers the same way: the
 * host's code to read goes to the home as a step, and this computer finishes
 * the sign-in itself.
 */

type Tell = (channel: "inf:work:sign-in" | "inf:work:sign-ins", args: unknown) => Promise<unknown>;

type Running = {
  readonly abort: AbortController;
  /** Prompts waiting for the captain, by prompt id. */
  readonly prompts: Map<
    string,
    { resolve: (value: string) => void; reject: (error: Error) => void }
  >;
};

/** The home reads which login a Claude account uses (`claude-login-on-account-rows.md`). */
const CLAUDE_LOGIN_ROWS = contractChange("claude-login-on-account-rows");
/** The home reads which projects each account may serve (`account-use-on.md`). */
const ACCOUNT_USE_ON = contractChange("account-use-on");
/** The home reads a move onto one Antigravity account (`antigravity-moved-on-sign-ins.md`). */
const ANTIGRAVITY_MOVED = contractChange("antigravity-moved-on-sign-ins");
const KIRO_ACCOUNTS = contractChange("kiro-accounts");
/** The home reads the models held on an account's credits (`model-holds-on-rows.md`). */
const MODEL_HOLD_ROWS = contractChange("model-holds-on-rows");

/**
 * This computer's account rows as its home reads them: which login a Claude
 * account uses, which projects each account may serve and which of its
 * models are held go only to a home that lists each change. That
 * `claudeLogin` is there at all tells the home this computer keeps each
 * Claude account in a folder of its own. A plan's kind is never sent
 * (`account-use-on`).
 */
export function rowsForHome(
  views: readonly AccountView[],
  homeChanges: readonly string[] | null | undefined,
): AccountView[] {
  const login = listsChange(homeChanges, CLAUDE_LOGIN_ROWS);
  const useOnRows = listsChange(homeChanges, ACCOUNT_USE_ON);
  const holds = listsChange(homeChanges, MODEL_HOLD_ROWS);
  const antigravity = listsChange(homeChanges, ANTIGRAVITY_ON_COMPUTERS);
  return views
    .filter((view) => view.providerId !== "kiro" || listsChange(homeChanges, KIRO_ACCOUNTS))
    .filter((view) => antigravity || view.providerId !== ANTIGRAVITY_PROVIDER_ID)
    .map(({ claudeLogin, planSide: _never, useOn, modelHolds, ...view }) => ({
      ...view,
      ...(login && claudeLogin ? { claudeLogin } : {}),
      ...(useOnRows && useOn ? { useOn } : {}),
      ...(holds && modelHolds ? { modelHolds } : {}),
    }));
}

export type SignInHostOptions = {
  accounts: ComputerAccounts;
  forges: HeldForges;
  /** Asks the home once, while it is in reach (`HomeLink.invoke`). */
  tell: Tell;
  log: (line: string) => void;
  /** This computer's reach for using an account's saved Codex reset (`savedResetReach`). */
  savedResets?: SavedResetReach;
  /** The contract changes its home listed (`HomeLinkState.homeChanges`); absent, none. */
  homeChanges?: () => readonly string[] | null | undefined;
};

export class SignInHost {
  private readonly running = new Map<string, Running>();
  /** The one sign-in where projects live running here, by the home's id for it. */
  private forging: string | undefined;
  /** Each running sign-in's whole run, its store's cleanup included. */
  private readonly ending = new Set<Promise<void>>();
  private stopped = false;

  constructor(private readonly options: SignInHostOptions) {}

  /** Answers one sign-in order the home asked, or throws why not. */
  async answer(channel: string, args: unknown): Promise<unknown> {
    if (this.stopped) throw new Error("This computer is stopping.");
    if (!isSignInOrderChannel(channel))
      throw new Error(`${channel} is not a request this computer answers.`);
    const parsed = signInOrders[channel].request.safeParse(args);
    if (!parsed.success) throw new Error(`Rejected ${channel}: malformed request`);
    return this.order(channel, parsed.data);
  }

  /** What this computer can sign in to and is signed in to, with its allowance. */
  list(): Promise<ComputerSignIns> {
    const { accounts, forges } = this.options;
    const changes = this.options.homeChanges?.();
    const showsAntigravity = listsChange(changes, ANTIGRAVITY_ON_COMPUTERS);
    const showsKiro = listsChange(changes, KIRO_ACCOUNTS);
    const canRead = (providerId: string) =>
      (showsKiro || providerId !== "kiro") &&
      (showsAntigravity || providerId !== ANTIGRAVITY_PROVIDER_ID);
    return signInsReport({
      ...accounts,
      forges: forges.view,
      rows: (views) => rowsForHome(views, changes),
      providers: () => accounts.providers().filter((provider) => canRead(provider.id)),
      allowance: () => {
        const quota = accounts.allowance();
        return quota && (!showsAntigravity || !showsKiro)
          ? {
              ...quota,
              providers: quota.providers.filter(
                (row) =>
                  (showsAntigravity || row.provider !== "antigravity") &&
                  (showsKiro || row.provider !== "kiro"),
              ),
            }
          : quota;
      },
      // The helper keeps Kiro sign-ins but cannot run a Kiro session.
      servedProvider: (id) => id !== "kiro" && canRead(id),
      // An older home is sent none: it has no card to raise.
      antigravityMoved: listsChange(changes, ANTIGRAVITY_MOVED)
        ? accounts.antigravityMoved
        : () => undefined,
    });
  }

  /** Tells the home its sign-ins again once the model checks a home edit started end. */
  private settled(checks: Promise<void>[]): void {
    if (checks.length) void Promise.allSettled(checks).then(() => this.report());
  }

  /** A welcome can follow a quick redial without dropped ever running. */
  reached(): void {
    this.dropped();
    void this.report();
  }

  /** The home went out of reach: nobody can answer a sign-in running here, so each stops. */
  dropped(): void {
    for (const running of this.running.values()) running.abort.abort();
    if (this.forging) this.options.forges.cancel();
  }

  /** Tells the home this computer's sign-ins whole, once, when it is in reach. */
  async report(): Promise<void> {
    if (this.stopped) return;
    try {
      await this.options.tell("inf:work:sign-ins", [await this.list()]);
    } catch (error) {
      this.options.log(`the home did not hear this computer's sign-ins: ${messageOf(error)}`);
    }
  }

  /** Stops every sign-in running here and resolves once each has let go of its store. */
  async close(): Promise<void> {
    this.stopped = true;
    const ending = [...this.ending];
    this.dropped();
    await Promise.all(ending);
    await this.options.accounts.vault.swept();
  }

  private async order<C extends SignInOrderChannel>(
    channel: C,
    request: SignInOrderRequest<C>,
  ): Promise<unknown> {
    switch (channel) {
      case "inf:sign-ins:list":
        return this.list();
      case "inf:sign-ins:start": {
        const [start] = request as SignInOrderRequest<"inf:sign-ins:start">;
        // Asked again: it is already running.
        if (!this.running.has(start.signInId)) this.start(start);
        return { ok: true };
      }
      case "inf:sign-ins:answer": {
        const [answer] = request as SignInOrderRequest<"inf:sign-ins:answer">;
        const waiting = this.running.get(answer.signInId)?.prompts.get(answer.promptId);
        if (!waiting) throw new Error("That sign-in is no longer waiting for an answer.");
        this.running.get(answer.signInId)?.prompts.delete(answer.promptId);
        if (answer.value === null) waiting.reject(new Error("Sign in cancelled"));
        else waiting.resolve(answer.value);
        return { ok: true };
      }
      case "inf:sign-ins:cancel": {
        const [cancel] = request as SignInOrderRequest<"inf:sign-ins:cancel">;
        this.running.get(cancel.signInId)?.abort.abort();
        if (this.forging === cancel.signInId) this.options.forges.cancel();
        return { ok: true };
      }
      case "inf:sign-ins:remove": {
        const [remove] = request as SignInOrderRequest<"inf:sign-ins:remove">;
        if (!this.options.accounts.vault.get(remove.accountId))
          throw new Error("This computer has no account with that id.");
        // Claude's own login goes too when Firstmate made it here; the home says which.
        const signedOut = await this.options.accounts.vault.remove(remove.accountId);
        void this.report();
        return { ok: true, ...(signedOut ? { login: signedOut.login } : {}) };
      }
      case "inf:sign-ins:forge": {
        const [forge] = request as SignInOrderRequest<"inf:sign-ins:forge">;
        // Asked again: it is already running.
        if (this.forging !== forge.signInId)
          this.forge(forge.signInId, (step) => this.options.forges.start(forge.host, step));
        return { ok: true };
      }
      case "inf:sign-ins:forge-cli": {
        const [cli] = request as SignInOrderRequest<"inf:sign-ins:forge-cli">;
        // The rows it changed reach the home as its sign-ins, whole; the answer carries no token.
        return this.options.forges.signInWithCli(cli.host);
      }
      case "inf:sign-ins:forge-key": {
        const [input] = request as SignInOrderRequest<"inf:sign-ins:forge-key">;
        // The key is kept only in this computer's store; the answer names the host, never the key.
        return this.options.forges.signInWithKey(input);
      }
      case "inf:sign-ins:forge-browser": {
        const [{ signInId, ...input }] =
          request as SignInOrderRequest<"inf:sign-ins:forge-browser">;
        if (this.forging !== signInId)
          this.forge(signInId, (step) => this.options.forges.startBrowser(input, step));
        return { ok: true };
      }
      case "inf:sign-ins:commit-identity": {
        const [host, identity, revision] =
          request as SignInOrderRequest<"inf:sign-ins:commit-identity">;
        this.options.forges.setCommitIdentity(host, identity, revision);
        return { ok: true };
      }
      case "inf:sign-ins:forge-out": {
        const [out] = request as SignInOrderRequest<"inf:sign-ins:forge-out">;
        // The rows it changed reach the home as its sign-ins, whole.
        this.options.forges.signOut(out.host);
        return { ok: true };
      }
      case "inf:sign-ins:custom-address": {
        const [baseUrl] = request as SignInOrderRequest<"inf:sign-ins:custom-address">;
        return this.options.accounts.vault.customAddress(baseUrl);
      }
      case "inf:sign-ins:custom-profiles":
        return this.options.accounts.vault.customProfiles();
      case "inf:sign-ins:custom-review": {
        const [baseUrl, mode, pem] = request as SignInOrderRequest<"inf:sign-ins:custom-review">;
        return this.options.accounts.vault.customReview(baseUrl, mode, pem);
      }
      case "inf:sign-ins:custom-connect": {
        const [input] = request as SignInOrderRequest<"inf:sign-ins:custom-connect">;
        // The key stays in the draft on this computer. The answer is a view, never the key.
        return this.options.accounts.vault.customConnect(input);
      }
      case "inf:sign-ins:custom-check": {
        const [draftId, modelId] = request as SignInOrderRequest<"inf:sign-ins:custom-check">;
        return this.options.accounts.vault.customCheck(draftId, modelId);
      }
      case "inf:sign-ins:custom-discover": {
        const [draftId] = request as SignInOrderRequest<"inf:sign-ins:custom-discover">;
        return this.options.accounts.vault.customDiscover(draftId);
      }
      case "inf:sign-ins:custom-cancel": {
        const [draftId] = request as SignInOrderRequest<"inf:sign-ins:custom-cancel">;
        this.options.accounts.vault.customCancel(draftId);
        return { ok: true };
      }
      case "inf:sign-ins:custom-save": {
        const [draftId, paused] = request as SignInOrderRequest<"inf:sign-ins:custom-save">;
        const record = await this.options.accounts.vault.customSave(draftId, paused);
        // A connection approved from the home's starts following what the home last sent at once.
        this.settled(this.options.accounts.vault.reapplyCustomHome());
        const view = this.options.accounts.vault
          .customViews()
          .find((entry) => entry.accountId === record.id);
        if (!view) throw new Error("This connection could not be saved.");
        void this.report();
        return view;
      }
      case "inf:sign-ins:custom-recheck": {
        const [accountId] = request as SignInOrderRequest<"inf:sign-ins:custom-recheck">;
        const view = await this.options.accounts.vault.customRecheck(accountId);
        void this.report();
        return view;
      }
      case "inf:sign-ins:custom-definitions": {
        const [definitions] = request as SignInOrderRequest<"inf:sign-ins:custom-definitions">;
        this.settled(this.options.accounts.vault.applyCustomHome(definitions));
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:keep-going": {
        const [keep] = request as SignInOrderRequest<"inf:sign-ins:keep-going">;
        if (!this.options.accounts.vault.get(keep.accountId))
          throw new Error("This computer has no account with that id.");
        // Saved only here; the vault refuses a provider that sells no credits.
        this.options.accounts.setKeepGoingOnCredits(keep.accountId, keep.on);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:allowance-reader": {
        const [set] = request as SignInOrderRequest<"inf:sign-ins:allowance-reader">;
        this.ownAccount(set.accountId);
        // Saved only here; the vault refuses an account that is not Claude.
        const save = this.options.accounts.setAllowanceReader;
        if (!save) throw new Error("This computer reads no allowance with a reader.");
        save(set.accountId, set.command ?? undefined);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:allowance-reader-check": {
        const [check] = request as SignInOrderRequest<"inf:sign-ins:allowance-reader-check">;
        const run = this.options.accounts.checkReader;
        if (!run) throw new Error("This computer reads no allowance with a reader.");
        return run(check.command);
      }
      case "inf:sign-ins:use-on": {
        const [use] = request as SignInOrderRequest<"inf:sign-ins:use-on">;
        this.ownAccount(use.accountId);
        // Saved only here; the home reads it from this computer's rows.
        this.options.accounts.vault.setUseOn(use.accountId, use.projects);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:allow-new-project": {
        const [choice] = request as SignInOrderRequest<"inf:sign-ins:allow-new-project">;
        this.ownAccount(choice.accountId);
        this.options.accounts.vault.allowNewProject(choice.accountId, choice.projectId);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:rename": {
        const [rename] = request as SignInOrderRequest<"inf:sign-ins:rename">;
        this.ownAccount(rename.accountId);
        this.options.accounts.vault.rename(rename.accountId, rename.label);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:set-enabled": {
        const [set] = request as SignInOrderRequest<"inf:sign-ins:set-enabled">;
        this.ownAccount(set.accountId);
        // A paused account keeps its sign-in; the home's routing skips it.
        this.options.accounts.vault.setEnabled(set.accountId, set.enabled);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:hold-refused": {
        const [hold] = request as SignInOrderRequest<"inf:sign-ins:hold-refused">;
        this.ownAccount(hold.accountId);
        // The home's routing reads the refusal from this computer's rows.
        this.options.accounts.vault.noteCutOff(hold.accountId, { class: "refused" });
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:try-again": {
        const [attempt] = request as SignInOrderRequest<"inf:sign-ins:try-again">;
        this.ownAccount(attempt.accountId);
        this.options.accounts.vault.tryAgain(attempt.accountId);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:pin": {
        const [pin] = request as SignInOrderRequest<"inf:sign-ins:pin">;
        if (pin.accountId !== null) this.ownAccount(pin.accountId);
        // The vault refuses an account of another provider.
        this.options.accounts.vault.setPin(pin.providerId, pin.accountId);
        void this.report();
        return { ok: true };
      }
      case "inf:sign-ins:use-saved-reset": {
        const [use] = request as SignInOrderRequest<"inf:sign-ins:use-saved-reset">;
        this.ownAccount(use.accountId);
        const reach = this.options.savedResets;
        if (!reach) throw new Error("This computer cannot use a saved reset.");
        const { vault } = this.options.accounts;
        // Asked again: it is already running.
        if (this.running.has(use.signInId)) return { ok: true };
        this.run(
          use.signInId,
          async (bridge) => ({
            kind: "ended",
            outcome: "signed-in",
            accountId: use.accountId,
            savedReset: await redeemOwnSavedReset(
              vault,
              reach,
              use.accountId,
              use.signIn ? bridge : undefined,
            ),
          }),
          // The allowance it refilled reaches the home as this computer's sign-ins.
          async () => {
            await this.options.accounts.readAllowance("demand");
          },
        );
        return { ok: true };
      }
      case "inf:sign-ins:use-saved-resets": {
        const [turn] = request as SignInOrderRequest<"inf:sign-ins:use-saved-resets">;
        this.ownAccount(turn.accountId);
        const reach = this.options.savedResets;
        if (!reach) throw new Error("This computer cannot use a saved reset.");
        const { vault } = this.options.accounts;
        // Turning it off signs nothing in: it is saved and answered here, with no flow.
        if (!turn.on) {
          await setOwnUseSavedResets(vault, reach, turn.accountId, false, undefined);
          await this.report();
          return { ok: true };
        }
        // Asked again: it is already running.
        if (this.running.has(turn.signInId)) return { ok: true };
        this.run(
          turn.signInId,
          async (bridge) => {
            await setOwnUseSavedResets(
              vault,
              reach,
              turn.accountId,
              turn.on,
              turn.signIn ? bridge : undefined,
            );
            return { kind: "ended", outcome: "signed-in", accountId: turn.accountId };
          },
          // The switch reaches the home on this computer's account rows.
          async () => {
            await this.report();
          },
        );
        return { ok: true };
      }
      case "inf:sign-ins:read-allowance":
        // The reading reaches the home as this computer's sign-ins, whole.
        await this.options.accounts.readAllowance("demand");
        return { ok: true };
      default:
        throw new Error(`${channel} is not a request this computer answers.`);
    }
  }

  private ownAccount(accountId: string): void {
    if (!this.options.accounts.vault.get(accountId))
      throw new Error("This computer has no account with that id.");
  }

  private start(start: SignInOrderRequest<"inf:sign-ins:start">[0]): void {
    const { vault } = this.options.accounts;
    this.run(
      start.signInId,
      async (bridge) => {
        let accountId = start.accountId;
        const provider = accountId ? vault.get(accountId)?.providerId : start.providerId;
        if (
          provider === ANTIGRAVITY_PROVIDER_ID &&
          !listsChange(this.options.homeChanges?.(), ANTIGRAVITY_ON_COMPUTERS)
        )
          throw new Error(m.commandHomeUpdate());
        if (accountId) {
          if (!vault.get(accountId)) throw new Error("This computer has no account with that id.");
          // With `another`, the provider's own sign-in runs at once (`computer-sign-in-another.md`).
          await vault.signIn(accountId, bridge, start.another === true);
        } else
          accountId = (
            await vault.add(
              start.providerId,
              start.type,
              bridge,
              start.enterpriseHost ? { enterpriseHost: start.enterpriseHost } : {},
            )
          ).id;
        return { kind: "ended", outcome: "signed-in", accountId };
      },
      async (ended) => {
        // The new row at once; its own model list and allowance once each lands.
        await this.report();
        if (ended.accountId) void this.options.accounts.readModels?.(ended.accountId);
        await this.options.accounts.readAllowance("sign-in");
      },
    );
  }

  /**
   * Runs one flow that may ask the captain here: its prompts and notices go
   * to the home as steps, and its end as the last step; `after` follows a
   * flow that ended as it meant to.
   */
  private run(
    signInId: string,
    work: (bridge: AuthInteractionBridge) => Promise<Extract<SignInStep, { kind: "ended" }>>,
    after: (ended: Extract<SignInStep, { kind: "ended" }>) => Promise<void>,
  ): void {
    const running: Running = { abort: new AbortController(), prompts: new Map() };
    this.running.set(signInId, running);
    const stop = () => {
      for (const waiting of running.prompts.values())
        waiting.reject(new Error("Sign in cancelled"));
      running.prompts.clear();
    };
    running.abort.signal.addEventListener("abort", stop, { once: true });
    const bridge: AuthInteractionBridge = {
      prompt: (prompt: AuthPromptView) =>
        new Promise<string>((resolve, reject) => {
          if (running.abort.signal.aborted) {
            reject(new Error("Sign in cancelled"));
            return;
          }
          running.prompts.set(prompt.promptId, { resolve, reject });
          void this.step(signInId, { kind: "prompt", prompt });
        }),
      notify: (notice) => void this.step(signInId, { kind: "notice", notice }),
      // The link is the captain's to open, at home; nothing opens here.
      openExternal: async () => {},
      signal: running.abort.signal,
    };
    const flow = (async () => {
      let ended: Extract<SignInStep, { kind: "ended" }>;
      try {
        ended = await work(bridge);
      } catch (error) {
        ended = running.abort.signal.aborted
          ? { kind: "ended", outcome: "cancelled" }
          : { kind: "ended", outcome: "failed", error: messageOf(error) };
      } finally {
        running.abort.signal.removeEventListener("abort", stop);
        // A prompt still open when the flow ended has nobody left to answer it.
        stop();
        this.running.delete(signInId);
      }
      await this.step(signInId, ended);
      if (ended.outcome === "failed" || ended.outcome === "cancelled") return;
      await after(ended);
    })();
    this.ending.add(flow);
    void flow.finally(() => this.ending.delete(flow));
  }

  /**
   * Starts the sign-in where projects live here; a newer one ends the last,
   * since only one code is ever on screen. Its code and its end go to the
   * home as steps, and the rows it changed as this computer's sign-ins.
   */
  private forge(
    signInId: string,
    start: (step: (step: SignInStep) => void) => Promise<void>,
  ): void {
    this.forging = signInId;
    const run = Promise.resolve()
      .then(() =>
        start((step) => {
          if (step.kind === "ended" && this.forging === signInId) this.forging = undefined;
          void this.step(signInId, step);
        }),
      )
      .catch((error: unknown) => {
        if (this.forging === signInId) this.forging = undefined;
        void this.step(signInId, { kind: "ended", outcome: "failed", error: messageOf(error) });
      });
    this.ending.add(run);
    void run.finally(() => this.ending.delete(run));
  }

  private async step(signInId: string, step: SignInStep): Promise<void> {
    try {
      await this.options.tell("inf:work:sign-in", [{ signInId, step }]);
    } catch (error) {
      // The home is out of reach: nobody can answer, so the sign-in stops.
      this.running.get(signInId)?.abort.abort();
      if (this.forging === signInId) this.options.forges.cancel();
      this.options.log(`a sign-in step did not reach the home: ${messageOf(error)}`);
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** This computer's own sign-ins, as the helper holds them once loaded. */
export type HeldSignIns = {
  accounts: ComputerAccounts;
  forges: HeldForges;
  host: SignInHost;
  close: () => Promise<void>;
};

/**
 * Loads this computer's own sign-ins: its store, its allowance and the host
 * that answers the home's sign-in orders. The helper loads it with the first
 * order about sign-ins, the first conversation, or at start when it already
 * holds a sign-in, so a computer that signs in to nothing never loads it.
 */
export async function startSignIns(options: {
  dataDir: string;
  packaged: boolean;
  tell: Tell;
  log: (line: string) => void;
  /** This Mac's saved passwords, read only without asking (`ComputerAccountsOptions.keychain`). */
  keychain?: HostKeychain;
  /** The version of Infinitary it runs, as it greets the Codex CLI. */
  appVersion?: string;
  /** The Codex CLI it finds and starts (`savedResetReach`); a test hands in a stand-in. */
  codex?: Parameters<typeof savedResetReach>[2];
  accounts?: (options: ComputerAccountsOptions) => Promise<ComputerAccounts>;
  forges?: (options: ComputerForgesOptions) => HeldForges;
  /** The contract changes its home listed (`SignInHostOptions.homeChanges`). */
  homeChanges?: () => readonly string[] | null | undefined;
}): Promise<HeldSignIns> {
  let host: SignInHost | undefined;
  const version = options.appVersion ?? "0.0.0";
  const accounts = await (options.accounts ?? startComputerAccounts)({
    dataDir: options.dataDir,
    packaged: options.packaged,
    clientVersion: version,
    // A new reading is news to the home.
    onAllowance: () => void host?.report(),
    // A settled model list is news too: OpenRouter's models arrive with it.
    onModels: () => void host?.report(),
    log: options.log,
    ...(options.keychain ? { keychain: options.keychain } : {}),
    signOutCodex: (home) => signOutCodexHome(home, version, options.codex),
  });
  const forges = (options.forges ?? startComputerForges)({
    dataDir: options.dataDir,
    packaged: options.packaged,
    // A sign-in made or gone, or its health, is news to the home.
    onChange: () => void host?.report(),
    log: options.log,
  });
  host = new SignInHost({
    accounts,
    forges,
    tell: options.tell,
    log: options.log,
    savedResets: savedResetReach(accounts.vault, version, options.codex),
    ...(options.homeChanges ? { homeChanges: options.homeChanges } : {}),
  });
  const held = host;
  // A cut-off a turn here met, or its end, is news to the home: a task it
  // runs here waits on it there (docs/helper.md, "Its own sign-ins").
  const unhear = accounts.vault.onCutOffChange(() => void held.report());
  return {
    accounts,
    forges,
    host: held,
    close: async () => {
      unhear();
      await held.close();
      forges.close();
      accounts.close();
    },
  };
}
