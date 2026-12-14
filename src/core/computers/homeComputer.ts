import type { AllowanceReaderCheck } from "@shared/allowanceReader";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { isCustomApiProvider } from "@shared/customApi";
import type {
  CommitIdentity,
  ForgeBrowserSignIn,
  ForgeCliSignInResult,
  ForgeKeySignIn,
  ForgeKeySignInResult,
  ForgeSignInFlow,
  ForgesView,
} from "@shared/forges";
import type { ProviderView } from "@shared/providers";
import { CLAUDE_PROVIDER_ID, isOneActiveProvider, keepsOneAccount } from "@shared/providers";
import type { QuotaSnapshotView, RoutingSettings } from "@shared/quota";
import type { AntigravityMoved, LimitRefusal } from "@shared/signIns";
import type { AccountVault } from "../pi/accountVault";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import { customTokenConnectionsWithoutReader } from "../quota/readerless";
import type { AccountChange, Computer, SignInBridge, SignInsNow } from "./computers";
import type { ComputerCopiesSide } from "./copies";
import { computerForgesOf, type ServedLists, servedLists, signInsReport } from "./signInsReport";

/**
 * What the home keeps in step with its own accounts, beside the store: the
 * conversations bound to one, its served models, the model slots, routing's
 * pins, the first mate's account and the window's model pickers. A computer
 * that runs work keeps none of these for its own accounts; the home reads
 * its rows back instead.
 */
export type HomeUpkeep = {
  served: ServedLists & {
    forget: (accountId: string) => void;
    refresh: (accountId: string) => unknown;
  };
  settings: {
    getRoutingSettings: () => RoutingSettings;
    setRoutingSettings: (settings: RoutingSettings) => void;
    getFirstmateAccount: () => string | null;
    setFirstmateAccount: (accountId: string | null) => void;
  };
  slots: { forgetProvider: (providerId: string) => void; reconcile: () => void };
  /** These two end the conversations bound to a custom connection before its account goes. */
  firstmate: {
    disconnectAccount: (accountId: string) => Promise<unknown>;
    boundAccount: () => string | null | undefined;
    isBusy: () => boolean;
  };
  sessions: {
    disconnectAccount: (accountId: string) => Promise<unknown>;
    accountHasActiveTurns: (accountId: string) => boolean;
  };
  emit: (channel: "inf:models:changed", payload: { ok: true }) => void;
};

export type HomeForges = {
  view: () => ForgesView;
  signIn: (host: string) => Promise<ForgeSignInFlow> | ForgeSignInFlow;
  signInWithBrowser: (input: ForgeBrowserSignIn) => Promise<ForgeSignInFlow> | ForgeSignInFlow;
  signInWithKey: (input: ForgeKeySignIn) => Promise<ForgeKeySignInResult>;
  signInWithCli: (address: string) => Promise<ForgeCliSignInResult>;
  cancel: () => void;
  setCommitIdentity: (host: string, identity: CommitIdentity | null, revision: string) => void;
  signOut: (host: string) => void;
};

export type HomeComputerOptions = {
  /** What it can sign in to, with why it cannot (`buildProviderViews`). */
  providers: () => ProviderView[];
  forges: HomeForges;
  vault: AccountVault;
  homeQuota: {
    quota: { latest: () => QuotaSnapshotView | undefined };
    setKeepGoingOnCredits: (accountId: string, on: boolean) => void;
    /** Saves or removes an allowance reader here and reads the allowance with it now. */
    setAllowanceReader: (accountId: string, command: string | null) => Promise<void>;
    checkReader: (command: string) => Promise<AllowanceReaderCheck>;
    /** Each of its accounts refused for its limit while this run lasts (`OwnAllowance.refusedForLimit`). */
    refusedForLimit: () => readonly LimitRefusal[];
  };
  upkeep: HomeUpkeep;
  /** Read at each change: the first-run gate starts after the port does. */
  firstRun: () => { reconcile: () => unknown };
  now: () => number;
  /** Its own working copies (`homeCopies`). */
  copies: ComputerCopiesSide;
  /** Its own administrator's policy, read where it lives. */
  policy: Pick<ManagedPolicyOwner, "current">;
  /** What this start's move onto one Antigravity account did (`AntigravityHome.moved`). */
  antigravityMoved?: () => AntigravityMoved | undefined;
};

/** The home through the computer port (`./computers.ts`): its own store, called directly. */
export function homeComputer(options: HomeComputerOptions): Computer {
  const said = async () => ({
    signIns: await signInsReport({
      vault: options.vault,
      providers: options.providers,
      allowance: () => options.homeQuota.quota.latest() ?? null,
      refusedForLimit: options.homeQuota.refusedForLimit,
      ...(options.antigravityMoved ? { antigravityMoved: options.antigravityMoved } : {}),
      forges: () => computerForgesOf(options.forges.view()),
      ...servedLists(options.upkeep.served),
    }),
    asOf: options.now(),
  });
  return {
    id: null,
    place: null,
    reach: () => "here",
    supports: () => true,
    signIns: {
      now: () => nowHere(options),
      said,
      // Its own sign-ins are read in place, so asking now is reading them.
      fresh: said,
      set: (change) => setHere(options, change),
      checkReader: (command) => options.homeQuota.checkReader(command),
      add: (providerId, type, addOptions, bridge) =>
        addHere(options, providerId, type, addOptions, bridge),
      signIn: (accountId, signInOptions, bridge) =>
        signInHere(options, accountId, signInOptions, bridge),
      answer: (promptId, value, bridge) => bridge.answer(promptId, value),
      cancel: (bridge) => bridge.cancel(),
      custom: {
        profiles: () => options.vault.customProfiles(),
        review: (baseUrl, mode, pem) => options.vault.customReview(baseUrl, mode, pem),
        address: (baseUrl) => options.vault.customAddress(baseUrl),
        connect: (input) => options.vault.customConnect(input),
        check: (draftId, modelId) => options.vault.customCheck(draftId, modelId),
        discover: (draftId) => options.vault.customDiscover(draftId),
        cancel: (draftId) => {
          options.vault.customCancel(draftId);
          return { ok: true as const };
        },
        save: (draftId, paused, after) => saveCustomHere(options, draftId, paused, after),
        recheck: (accountId) => recheckCustomHere(options, accountId),
      },
      forges: {
        signIn: (host) => options.forges.signIn(host),
        signInBrowser: (input) => options.forges.signInWithBrowser(input),
        signInKey: (input) => options.forges.signInWithKey(input),
        signInCli: (address) => options.forges.signInWithCli(address),
        cancel: () => options.forges.cancel(),
        setCommitIdentity: (host, identity, revision) =>
          options.forges.setCommitIdentity(host, identity, revision),
        signOut: (host) => options.forges.signOut(host),
      },
    },
    policy: () => options.policy.current(),
    copies: options.copies,
  };
}

/** The home's own accounts as they stand now, from its store's last reads. */
function nowHere(options: HomeComputerOptions): SignInsNow {
  const { vault } = options;
  const moved = options.antigravityMoved?.();
  return {
    accounts: vault.list().map((account) => {
      const claude = account.providerId === CLAUDE_PROVIDER_ID;
      const antigravity = account.providerId === ANTIGRAVITY_PROVIDER_ID;
      const organization = claude ? vault.organizationSync(account.id) : undefined;
      return {
        id: account.id,
        providerId: account.providerId,
        label: account.label,
        enabled: account.enabled,
        kind: account.kind,
        onTerminalLogin:
          (claude && vault.binding(account.id).via === "default-login") ||
          // With one account there is no folder of its own to move into.
          (antigravity &&
            !keepsOneAccount(ANTIGRAVITY_PROVIDER_ID) &&
            vault.binding(account.id).via === "antigravity-login"),
        onAccess: claude && vault.accessSync(account.id) !== undefined,
        spent: vault.heldSpent(account.id),
        ...(organization ? { organization } : {}),
      };
    }),
    allowance: options.homeQuota.quota.latest() ?? null,
    limitRefused: options.homeQuota.refusedForLimit(),
    readerless: customTokenConnectionsWithoutReader(vault),
    ...(moved ? { antigravityMoved: moved } : {}),
  };
}

async function addHere(
  options: HomeComputerOptions,
  providerId: string,
  type: "oauth" | "api_key",
  addOptions: { enterpriseHost?: string },
  bridge: SignInBridge,
) {
  const record = await bridge.stoppable((authBridge) =>
    options.vault.add(
      providerId,
      type,
      authBridge,
      addOptions.enterpriseHost ? { enterpriseHost: addOptions.enterpriseHost } : {},
    ),
  );
  const views = await options.vault.views();
  const added = views.find((view) => view.id === record.id);
  if (!added) throw new Error("The account was not registered.");
  options.upkeep.slots.reconcile();
  // Its own catalog, in the background: nothing waits on it.
  void options.upkeep.served.refresh(record.id);
  // The gate may just have closed: the first time, that is the welcome.
  void options.firstRun().reconcile();
  // An account whose models are known without a catalog read changes the pickers now.
  modelsChanged(options.upkeep);
  return added;
}

async function signInHere(
  options: HomeComputerOptions,
  accountId: string,
  signInOptions: { another?: true },
  bridge: SignInBridge,
) {
  await bridge
    .stoppable((authBridge) =>
      options.vault.signIn(accountId, authBridge, signInOptions.another === true),
    )
    .finally(() => bridge.claudeSignInEnded?.(accountId));
  void options.upkeep.served.refresh(accountId);
  const view = (await options.vault.views()).find((entry) => entry.id === accountId);
  if (!view) throw new Error("The account is no longer registered.");
  void options.firstRun().reconcile();
  return view;
}

async function saveCustomHere(
  options: HomeComputerOptions,
  draftId: string,
  paused: boolean,
  after?: { reapplyCustomFile?: () => void },
) {
  const { vault, upkeep } = options;
  const replacement = vault.customReplacement(draftId);
  if (
    replacement &&
    (upkeep.sessions.accountHasActiveTurns(replacement) ||
      ((upkeep.firstmate.boundAccount() ?? upkeep.settings.getFirstmateAccount()) === replacement &&
        upkeep.firstmate.isBusy()))
  )
    throw new Error(
      "Matching work is still running. Apply this checked replacement once it is idle.",
    );
  const record = await vault.customSave(draftId, paused);
  // A connection approved from the file starts following it at once.
  after?.reapplyCustomFile?.();
  upkeep.slots.reconcile();
  void options.firstRun().reconcile();
  const view = vault.customViews().find((entry) => entry.accountId === record.id);
  if (!view) throw new Error("This connection could not be saved.");
  modelsChanged(upkeep);
  return view;
}

async function recheckCustomHere(options: HomeComputerOptions, accountId: string) {
  const view = await options.vault.customRecheck(accountId);
  options.upkeep.slots.reconcile();
  void options.firstRun().reconcile();
  modelsChanged(options.upkeep);
  return view;
}

async function setHere(options: HomeComputerOptions, change: AccountChange): Promise<void> {
  const { vault, upkeep } = options;
  switch (change.kind) {
    case "rename":
      vault.rename(change.accountId, change.label);
      modelsChanged(upkeep);
      return;
    case "set-enabled": {
      const { accountId, enabled } = change;
      vault.setEnabled(accountId, enabled);
      if (enabled && isCustomApiProvider(vault.get(accountId)?.providerId ?? ""))
        await vault.runtimeFor(accountId);
      if (enabled) void upkeep.served.refresh(accountId);
      void options.firstRun().reconcile();
      modelsChanged(upkeep);
      return;
    }
    case "pin":
      vault.setPin(change.providerId, change.accountId);
      if (isOneActiveProvider(change.providerId)) modelsChanged(upkeep);
      return;
    case "keep-going":
      options.homeQuota.setKeepGoingOnCredits(change.accountId, change.on);
      return;
    case "allowance-reader":
      return options.homeQuota.setAllowanceReader(change.accountId, change.command);
    // Waiting work reads the new Use on at its next ready pass.
    case "use-on":
      vault.setUseOn(change.accountId, change.projects);
      modelsChanged(upkeep);
      return;
    case "allow-new-project":
      vault.allowNewProject(change.accountId, change.projectId);
      modelsChanged(upkeep);
      return;
    case "refusal":
      if (change.refused) vault.noteCutOff(change.accountId, { class: "refused" });
      else vault.tryAgain(change.accountId);
      return;
    case "remove":
      return removeHere(options, change.accountId);
  }
}

async function removeHere(options: HomeComputerOptions, accountId: string): Promise<void> {
  const { vault, upkeep } = options;
  const removed = vault.get(accountId);
  const custom = isCustomApiProvider(removed?.providerId ?? "");
  if (custom) {
    vault.customClose(accountId);
    await upkeep.firstmate.disconnectAccount(accountId);
    await upkeep.sessions.disconnectAccount(accountId);
  }
  await vault.remove(accountId);
  upkeep.served.forget(accountId);
  if (custom && removed) {
    upkeep.slots.forgetProvider(removed.providerId);
    const routing = upkeep.settings.getRoutingSettings();
    upkeep.settings.setRoutingSettings({
      ...routing,
      pins: routing.pins.filter((pin) => pin.provider !== removed.providerId),
    });
  }
  modelsChanged(upkeep);
  // A removed flagship un-pins; the agent re-derives at the next idle
  // boundary and announces the move.
  if (!custom && upkeep.settings.getFirstmateAccount() === accountId)
    upkeep.settings.setFirstmateAccount(null);
  void options.firstRun().reconcile();
}

/** Tells the window and the pickers that the models on offer changed. */
function modelsChanged(upkeep: HomeUpkeep): void {
  upkeep.emit("inf:models:changed", { ok: true });
}
