import type { AccountView } from "@shared/accounts";
import { readerSheetAccount } from "@shared/allowanceReader";
import * as m from "@shared/i18n/messages.generated";
import type { AuthNotice, AuthPromptView, ProviderView } from "@shared/providers";
import { catalogEntry, isOneActiveProvider } from "@shared/providers";
import type {
  PiModelRefView,
  QuotaProviderView,
  QuotaSnapshotView,
  RoutingSettings,
} from "@shared/quota";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CustomApiAccountsSection } from "../accounts/CustomApiConnections";
import {
  addWithAccountUseQuestion,
  answeredSignInPrompt,
  forgetSignInNotice,
  lastSignInNotice,
  pendingAccountUseQuestions,
  runAccountAdd,
  runningAdd,
  subscribeSignInFlight,
} from "../accounts/signInFlight";
import { codeRanOut, orderedAccounts, type SignInView } from "../accounts/signInFlow";
import { choicesForUseOn, savingUseOn, useUseOnProjects } from "../accounts/UseOnPanel";
import { useCommandKeys } from "../app/keyHints";
import { useShellStore } from "../app/store";
import { Button, Switch } from "../design";
import { type AccountActions, AccountGroup, LABEL_STYLE } from "./AccountGroup";
import { openReaderSheet, useReaderSheet } from "./AllowanceReaderSheet";
import { HOME_GROUP } from "./accountArrival";
import { clockOf, rowView } from "./accountRows";
import { CostLimitRow } from "./CostLimitRow";
import { ComputerAccountGroups } from "./DeviceSignIns";
import { FIRSTMATE_SELECT_STYLE, FirstmateModelRow, SettingRow } from "./GeneralTab";
import { ImageGenerationSection } from "./ImageGenerationSection";
import { ModelsSection } from "./ModelsSection";
import { checkModels, offersModelCheck, useModelChecks } from "./modelChecks";
import { PolicyLockedLine, PolicyLockedValue, useManagedPolicy } from "./policyLock";
import { SummaryPointRow } from "./SummaryPointRow";
import { ROW_GAP, SECTION_GAP, SettingError } from "./settingRows";
import { PERSONAL_RESOURCES_WORDS } from "./subscriptionsWords";
import { UsageConnectionRow } from "./UsageConnectionRow";
import { useSettingSave } from "./useSettingSave";
import { WebSearchSection } from "./WebSearchSection";
import "./subscriptions.css";
import { AccountSpendContext } from "../accounts/AccountSpend";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";

/** The row rules live in `accountRows.ts`, which the phone runs too; this tab draws what they answer. */
export { rowView };

/**
 * The Subscriptions tab, Instruments direction (captain's pick from the
 * prototype review, 2026-09-05): ONE flat list of accounts, in catalog order
 * then age, where each row is a status dot, the provider, the account's
 * label and plan, every quota window as a micro-meter with the row's one
 * verdict at the end, and a kebab holding the actions. Providers not yet
 * connected are chips in the "Add account" foot, not empty cards. Sign-in is
 * the provider's own flow (a browser bounce or a short code); the user sees
 * providers and their subscriptions, labeled by them, and nothing of the
 * machinery underneath.
 *
 * The honesty rules the meters carry: a combined
 * bound is the effective minimum labeled by its LIMITING window and the
 * runway verdict comes from that scope; a stale row dims and says "as of 3h ago" where the verdict
 * would go and derives nothing; only `auth_required` says "sign in again",
 * and it keeps the one inline action; `not_measured` renders the sensor's
 * own detail verbatim; an unread window is "–", never 0. A Claude Keychain
 * VALUE refusal is `unavailable` with a `keychain_*` reason, the sensor's
 * detail, and a Retry - never a blank meter and never "sign in again". A
 * Claude row that is not signed in is first-run copy ("Sign in with Claude
 * on this Mac"), not an error and not a blank meter (CD-1=B).
 */

export { LABEL_STYLE };

/**
 * Intelligence tab board below the account list: Firstmate's own model (and
 * its account, beside it in the same row), then the
 * models disclosure, then the Web search list, then the Image generation
 * list when a Codex plan here or on a computer that runs work may make pictures.
 */
export function IntelligenceBoard({
  firstmateModel,
  models,
  webSearch,
  imageGeneration,
  additionalSettings,
}: {
  firstmateModel: React.ReactNode;
  models: React.ReactNode;
  webSearch?: React.ReactNode;
  imageGeneration?: React.ReactNode;
  additionalSettings?: React.ReactNode;
}) {
  return (
    <div
      data-intelligence-board
      style={{
        display: "flex",
        flexDirection: "column",
        gap: ROW_GAP,
        marginTop: SECTION_GAP,
      }}
    >
      <div data-intelligence-block="firstmate-model">{firstmateModel}</div>
      {models ? <div data-intelligence-block="models">{models}</div> : null}
      {webSearch ? <div data-intelligence-block="web-search">{webSearch}</div> : null}
      {/* The list draws its own block, hidden while no Codex plan may make pictures. */}
      {imageGeneration}
      {additionalSettings ? (
        <div
          data-intelligence-block="additional-settings"
          style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}
        >
          {additionalSettings}
        </div>
      ) : null}
    </div>
  );
}

export type FirstmateAccountChoice = { id: string; label: string; unavailable?: string };

/**
 * The accounts of the provider Firstmate answers with, in the list's order,
 * for the Firstmate account picker. One that cannot run Firstmate stays
 * listed with its row's own word for why - paused, sign in again, not
 * ready - and cannot be picked; anything else the app knows it refuses in
 * words. A choice needs two accounts that can answer (the captain, FI3-215),
 * so with fewer the picker offers nothing.
 */
export function firstmateAccountChoices(
  accounts: readonly AccountView[],
  providerId: string | undefined,
  quotaRowFor: (account: AccountView) => QuotaProviderView | undefined,
  now: number,
): FirstmateAccountChoice[] {
  if (!providerId) return [];
  const oneActive = isOneActiveProvider(providerId);
  const choices = accounts
    .filter((account) => account.providerId === providerId && (!oneActive || account.pinned))
    .map((account): FirstmateAccountChoice => {
      const view = rowView(account, quotaRowFor(account), now);
      const blocked =
        view.kind === "paused" ||
        view.kind === "auth" ||
        view.kind === "disconnected" ||
        account.detail !== undefined;
      return {
        id: account.id,
        label: account.label,
        ...(blocked ? { unavailable: view.dotLabel } : {}),
      };
    });
  return choices.filter((choice) => choice.unavailable === undefined).length < 2 ? [] : choices;
}

/**
 * Which account Firstmate itself answers on, the dropdown beside its model:
 * the seat's own pin, apart from the account crew work prefers (the row
 * menu's ✱). A pick moves Firstmate at its next idle moment, never
 * mid-answer.
 */
export function FirstmateAccountSelect({
  choices,
  chosen,
  saving,
  onChoose,
}: {
  choices: readonly FirstmateAccountChoice[];
  chosen: string | null;
  saving: boolean;
  onChoose: (accountId: string) => void;
}) {
  const current = choices.some((choice) => choice.id === chosen) ? (chosen as string) : "";
  return (
    <select
      aria-label={m.settingsSubscriptionsFirstmateAccountLabel()}
      value={current}
      disabled={saving}
      onChange={(event) => {
        if (event.target.value) onChoose(event.target.value);
      }}
      style={{ ...FIRSTMATE_SELECT_STYLE, maxWidth: "calc(var(--space-9) * 2)" }}
    >
      {current === "" ? (
        <option value="" disabled>
          {m.settingsSubscriptionsNotChosenYet()}
        </option>
      ) : null}
      {choices.map((choice) => (
        <option key={choice.id} value={choice.id} disabled={choice.unavailable !== undefined}>
          {choice.unavailable ? `${choice.label} · ${choice.unavailable}` : choice.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Asks the allowance sensor to read now, after a sign-in or an add ended,
 * rather than at its next tick. A refused reading changes nothing: the row
 * keeps what it last read, the attempt already said how it ended, and the
 * sensor's own tick reads again.
 */
function askSensorNow(apply: (snapshot: QuotaSnapshotView | null) => void): void {
  void window.infinitary.quota
    .refresh()
    .then(apply)
    .catch(() => {});
}

/** No accounts read yet, as one value so the list's readers keep their identity. */
const NO_ACCOUNTS: AccountView[] = [];

/** Which plan accounts are on: the Web search list reads its rows again when this changes. */
function webSearchAccountsKey(accounts: readonly AccountView[]): string {
  return accounts
    .map((account) => `${account.providerId}:${account.id}:${account.enabled ? 1 : 0}`)
    .join(",");
}

/** The Image generation list's reason to read again: an account, its switch or its plan changed. */
function imageAccountsKey(
  accounts: readonly AccountView[],
  snapshot: QuotaSnapshotView | null,
): string {
  const plans = (snapshot?.providers ?? []).map(
    (row) => `${row.accountId ?? ""}:${row.plan ?? ""}`,
  );
  return `${webSearchAccountsKey(accounts)};${plans.join(",")}`;
}

export function SubscriptionsTab() {
  const place = useFirstMatePlace();
  const [providers, setProviders] = useState<ProviderView[]>([]);
  // The list is the saved state an account's edit returns to when refused.
  const accountsSave = useSettingSave(() => window.infinitary.accounts.list());
  const accounts = accountsSave.value ?? NO_ACCOUNTS;
  const [snapshot, setSnapshot] = useState<QuotaSnapshotView | null>(null);
  // A snapshot read applies only when no snapshot was pushed while it was out: that push is newer.
  const snapshotPushes = useRef(0);
  const slotSave = useSettingSave(() => window.infinitary.models.slots());
  const decisionSave = useSettingSave(() => window.infinitary.models.decisions());
  const personalSave = useSettingSave(() => window.infinitary.settings.getPersonalResources());
  // The organization's policy turns the switch off, read-only (docs/managed-policy.md).
  const policy = useManagedPolicy();
  const personalOff = policy?.effective.disablePersonalResources === true;
  // The channel reads the switch off under the policy, so its saved value is
  // read again once the policy changes either way.
  const refreshPersonal = personalSave.refresh;
  useEffect(() => {
    void personalOff;
    void refreshPersonal();
  }, [personalOff, refreshPersonal]);
  const routingSave = useSettingSave(() => window.infinitary.settings.getRouting());
  const slots = slotSave.value;
  const decisions = decisionSave.value;
  const routing = routingSave.value;
  // Firstmate's own seat: its account (beside the row menu's crew ✱) and the
  // model whose provider that account must belong to.
  const accountSave = useSettingSave(() => window.infinitary.settings.getFirstmateAccount());
  const flagshipAccountId = accountSave.value;
  const [seatModel, setSeatModel] = useState<PiModelRefView | null>(null);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [busyAccount, setBusyAccount] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<AuthPromptView | null>(null);
  const [notices, setNotices] = useState<Record<string, AuthNotice>>({});
  // A new account to rename at once, unless its sign-in named it.
  const [inviteRename, setInviteRename] = useState<string | null>(null);
  const [modelsOpen, setModelsOpen] = useState(true);
  const [modelsFocus, setModelsFocus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // How a sign-in ended when it did not end signed in: its words, or a code
  // that expired, beside the step it belongs to - the row signing in again,
  // or the "Add account" foot (INF-838). The person's own Cancel says nothing.
  const [signInEnded, setSignInEnded] = useState<{
    providerId: string;
    accountId?: string;
    expired: boolean;
    text: string;
  } | null>(null);
  const cancelled = useRef(false);
  const restart = useRef<{ provider: ProviderView; host: string | undefined } | null>(null);
  const [enterpriseHost, setEnterpriseHost] = useState<string | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  // A computer that runs work signs in on its own; once one is listed,
  // this Mac's accounts sit under their own label.
  const [grouped, setGrouped] = useState(false);

  const refresh = useCallback(() => {
    void window.infinitary.auth
      .providers()
      .then(setProviders)
      .catch(() => {});
    void accountsSave.refresh();
    void accountSave.refresh();
    void window.infinitary.settings
      .getFirstmateModel()
      .then(setSeatModel)
      .catch(() => {});
    // The shortlist follows the routing pool, which moves when an account
    // attaches or the live catalog refreshes.
    void slotSave.refresh();
    // The Decisions group polls with the rest: a native model's row can
    // turn to `key rejected` from a background classification, and the row
    // is the only place that state is shown.
    void decisionSave.refresh();
  }, [accountsSave.refresh, accountSave.refresh, slotSave.refresh, decisionSave.refresh]);

  useEffect(() => {
    refresh();
    const pushes = snapshotPushes.current;
    void window.infinitary.quota.snapshot().then((read) => {
      if (snapshotPushes.current === pushes) setSnapshot(read);
    });
    // Opening the tab is the press that reads an allowance read only on a
    // press (Antigravity's usage report, docs/antigravity-client.md); an
    // older home has no such request, and the tab keeps its snapshot.
    void Promise.resolve()
      .then(() => window.infinitary.quota.opened())
      .then((next) => {
        if (next) setSnapshot(next);
      })
      .catch(() => {});
    void routingSave.refresh();
    void personalSave.refresh();
    // Status dots poll while the tab is open.
    const interval = setInterval(refresh, 10_000);
    const offSnapshot = window.infinitary.quota.onSnapshot((incoming) => {
      snapshotPushes.current += 1;
      setSnapshot(incoming);
      // The same reading can discover a changed Claude login and row label.
      void accountsSave.refresh();
      void slotSave.refresh();
    });
    const offPrompt = window.infinitary.auth.onPrompt(setPrompt);
    const offNotice = window.infinitary.auth.onNotice((notice) => {
      setNotices((current) => ({ ...current, [notice.providerId]: notice }));
    });
    // A Firstmate model change takes an account of its provider with it.
    const offModels = window.infinitary.models.onChanged(refresh);
    return () => {
      clearInterval(interval);
      offSnapshot();
      offPrompt();
      offNotice();
      offModels();
    };
  }, [refresh, routingSave.refresh, slotSave.refresh, personalSave.refresh, accountsSave.refresh]);

  const saveRouting = (next: RoutingSettings) => {
    void routingSave.save(() => window.infinitary.settings.setRouting(next));
  };

  const clearAuthFlow = useCallback((providerId: string) => {
    setPrompt(null);
    setNotices((current) => {
      const next = { ...current };
      delete next[providerId];
      return next;
    });
  }, []);

  // Reads only a ref and setters, so it never changes.
  const ended = useCallback(
    (providerId: string, accountId: string | undefined, caught: unknown) => {
      if (cancelled.current) return;
      setSignInEnded({
        providerId,
        ...(accountId ? { accountId } : {}),
        expired: codeRanOut(lastSignInNotice(providerId), Date.now()),
        text: caught instanceof Error ? caught.message : String(caught),
      });
    },
    [],
  );
  const startAdd = (provider: ProviderView, type: "oauth" | "api_key", host?: string) => {
    setBusyProvider(provider.id);
    setSignInEnded(null);
    setEnterpriseHost(host);
    cancelled.current = false;
    void runAccountAdd(provider.id, () =>
      addWithAccountUseQuestion(() =>
        window.infinitary.accounts.add(
          provider.id,
          type,
          host ? { enterpriseHost: host } : undefined,
        ),
      ),
    )
      .then((added) => {
        // The sign-in finished in the browser: the window comes forward.
        void window.infinitary.app.controlWindow("front").catch(() => {});
        // Invite a rename right away ("Personal", "Work #2" are editable),
        // unless the sign-in named the account itself.
        if (!added.identity && !pendingAccountUseQuestions().has(added.id))
          setInviteRename(added.id);
      })
      .catch((caught) => ended(provider.id, undefined, caught))
      .finally(() => {
        setBusyProvider(null);
        clearAuthFlow(provider.id);
        refresh();
        // Same as signIn: ask the sensor now rather than wait for the tick,
        // so a sensed row leaves "reading…" once the first pass lands.
        askSensorNow(setSnapshot);
        const next = restart.current;
        restart.current = null;
        if (next) startAdd(next.provider, "oauth", next.host);
      });
  };
  const cancelSignIn = () => {
    cancelled.current = true;
    void window.infinitary.auth.cancel().catch(() => {});
  };

  // Leaving this tab used to drop the busy flag while the sign-in kept
  // running. Coming back joins that sign-in instead of starting another.
  useEffect(() => {
    let sawFlight = false;
    const apply = () => {
      const running = runningAdd();
      if (running) {
        sawFlight = true;
        setBusyProvider(running.providerId);
        const notice = running.notice;
        if (notice) {
          setNotices((current) => ({ ...current, [notice.providerId]: notice }));
        }
        if (running.prompt) setPrompt(running.prompt);
        return;
      }
      if (!sawFlight) return;
      sawFlight = false;
      setBusyProvider(null);
      setPrompt(null);
      setNotices({});
    };
    apply();
    return subscribeSignInFlight(apply);
  }, []);

  const signIn = useCallback(
    (account: AccountView, options?: { another: true }) => {
      setBusyAccount(account.id);
      setSignInEnded(null);
      cancelled.current = false;
      forgetSignInNotice(account.providerId);
      void window.infinitary.accounts
        .signIn(account.id, options)
        .then(() => {
          void window.infinitary.app.controlWindow("front").catch(() => {});
        })
        .catch((caught) => ended(account.providerId, account.id, caught))
        .finally(() => {
          setBusyAccount(null);
          clearAuthFlow(account.providerId);
          refresh();
          // The sensor's verdict on the old credential stands until it reads
          // the new one; ask now rather than at the next tick.
          askSensorNow(setSnapshot);
        });
    },
    [refresh, clearAuthFlow, ended],
  );

  /**
   * Uses one saved reset of this Mac's own account (docs/codex-client.md):
   * Codex signs in on the row first when it must, through the same link
   * and paste-back a sign-in shows; a refusal stays under the row, and the
   * feed says what it came to.
   */
  const applySavedReset = useCallback(
    (account: AccountView) => {
      setBusyAccount(account.id);
      setSignInEnded(null);
      cancelled.current = false;
      forgetSignInNotice(account.providerId);
      void window.infinitary.accounts
        .redeemSavedReset(account.id, { signIn: true })
        .catch((caught) => ended(account.providerId, account.id, caught))
        .finally(() => {
          setBusyAccount(null);
          clearAuthFlow(account.providerId);
          askSensorNow(setSnapshot);
        });
    },
    [clearAuthFlow, ended],
  );

  /**
   * Turns this Mac's own account's Use saved resets on their own on or off
   * (docs/quota.md). Turning it on lets Codex sign in on the row first when
   * it must, as a saved reset's use does; a refusal stays under the row.
   */
  const toggleAutoResets = useCallback(
    (account: AccountView) => {
      if (account.useSavedResets) {
        void window.infinitary.accounts
          .setUseSavedResets(account.id, false)
          .catch((caught) => ended(account.providerId, account.id, caught))
          .finally(() => void refresh());
        return;
      }
      setBusyAccount(account.id);
      setSignInEnded(null);
      cancelled.current = false;
      forgetSignInNotice(account.providerId);
      void window.infinitary.accounts
        .setUseSavedResets(account.id, true, { signIn: true })
        .catch((caught) => ended(account.providerId, account.id, caught))
        .finally(() => {
          setBusyAccount(null);
          clearAuthFlow(account.providerId);
          void refresh();
        });
    },
    [clearAuthFlow, ended, refresh],
  );

  // A run-out card's Use saved resets on their own lands here with this Mac's account.
  const pendingUseSavedResets = useShellStore((s) => s.pendingUseSavedResets);
  useEffect(() => {
    if (!pendingUseSavedResets || pendingUseSavedResets.includes("@")) return;
    const account = accounts.find((row) => row.id === pendingUseSavedResets);
    if (!account) return;
    useShellStore.getState().clearPendingUseSavedResets();
    if (!account.useSavedResets) toggleAutoResets(account);
  }, [pendingUseSavedResets, accounts, toggleAutoResets]);

  // A card's Use a saved reset lands here with this Mac's account to use.
  const pendingUseSavedReset = useShellStore((s) => s.pendingUseSavedReset);
  useEffect(() => {
    if (!pendingUseSavedReset || pendingUseSavedReset.includes("@")) return;
    const account = accounts.find((row) => row.id === pendingUseSavedReset);
    if (!account) return;
    useShellStore.getState().clearPendingUseSavedReset();
    applySavedReset(account);
  }, [pendingUseSavedReset, accounts, applySavedReset]);

  // An account's reader sheet a card or the first mate named (`reader:<id>`):
  // it opens under that account's row, here or on a computer that runs work,
  // keeping a draft a card's button already put in it.
  const readerArrival = useShellStore((s) =>
    s.settingsItem?.section === "subscriptions"
      ? readerSheetAccount(s.settingsItem.item)
      : undefined,
  );
  useEffect(() => {
    if (readerArrival === undefined) return;
    useShellStore.getState().clearSettingsItem();
    if (useReaderSheet.getState().open !== readerArrival) openReaderSheet(readerArrival);
  }, [readerArrival]);

  /**
   * One edit of an account, then the list as saved: the row shows what is
   * saved, and a refused edit rejects with its words, which the group says
   * under the account's row.
   */
  const editAccount = async (edit: () => Promise<unknown>) => {
    let refusal: unknown;
    const saved = await accountsSave.save(async () => {
      try {
        await edit();
      } catch (caught) {
        refusal = caught;
        throw caught;
      }
      return window.infinitary.accounts.list();
    });
    refresh();
    if (!saved) throw refusal ?? new Error(m.settingsSaveFailed());
  };

  const chooseFirstmateAccount = (accountId: string) => {
    void accountSave.save(() => window.infinitary.settings.setFirstmateAccount(accountId));
  };

  const useOnProjects = useUseOnProjects();

  const answerPrompt = (value: string | null) => {
    if (!prompt) return;
    if (value === null) cancelled.current = true;
    void window.infinitary.auth.replyPrompt(prompt.promptId, value);
    answeredSignInPrompt(prompt.promptId);
    setPrompt(null);
  };

  const providerOf = (id: string) => providers.find((provider) => provider.id === id);
  const accountOf = (id: string | undefined) => accounts.find((account) => account.id === id);
  // This computer's own sign-in, under whatever started it: the row signing
  // in again, or the Add account foot while the account is not listed yet
  // (its id is minted before the row exists).
  const flows: SignInView[] = [
    ...new Set([...Object.keys(notices), ...(prompt ? [prompt.providerId] : [])]),
  ].map((providerId) => {
    const notice = notices[providerId];
    const asked = prompt?.providerId === providerId ? prompt : undefined;
    const accountId = asked?.accountId ?? notice?.accountId;
    return {
      key: `${providerId}:${asked?.promptId ?? ""}`,
      providerId,
      ...(accountId ? { accountId } : {}),
      ...(notice ? { notice } : {}),
      ...(asked ? { prompt: asked } : {}),
    };
  });
  if (signInEnded)
    flows.push({
      key: `${signInEnded.providerId}:ended`,
      providerId: signInEnded.providerId,
      ...(signInEnded.accountId ? { accountId: signInEnded.accountId } : {}),
      ended: {
        outcome: "failed",
        error: signInEnded.text,
        ...(signInEnded.expired ? { expired: true } : {}),
      },
    });
  const actions: AccountActions = {
    signIn: async (account, options) => signIn(account, options),
    add: async (provider, type) => {
      setSignInEnded(null);
      startAdd(provider, type);
    },
    answer: (_flow, value) => answerPrompt(value),
    cancel: (flow) => (flow.prompt ? answerPrompt(null) : cancelSignIn()),
    close: () => setSignInEnded(null),
    newCode: async (flow) => {
      const account = accountOf(flow.accountId);
      const provider = providerOf(flow.providerId);
      if (account) signIn(account);
      else if (provider) startAdd(provider, "oauth", enterpriseHost);
    },
    rename: (account, label) =>
      editAccount(() => window.infinitary.accounts.rename(account.id, label)),
    setEnabled: (account, enabled) =>
      editAccount(() => window.infinitary.accounts.setEnabled(account.id, enabled)),
    pin: (account) =>
      editAccount(() =>
        window.infinitary.accounts.pin(account.providerId, account.pinned ? null : account.id),
      ),
    keepGoing: (account) =>
      editAccount(() =>
        window.infinitary.accounts.keepGoing(account.id, !account.keepGoingOnCredits),
      ),
    remove: (account) => editAccount(() => window.infinitary.accounts.remove(account.id)),
    savedReset: applySavedReset,
    savedResets: toggleAutoResets,
    offerUseOn: (account) => ({
      projects: choicesForUseOn(useOnProjects, account.useOn),
      onSave: savingUseOn(
        (projects) => window.infinitary.accounts.setUseOn(account.id, projects),
        () => editAccount(async () => {}),
      ),
    }),
    checkReader: (command) => window.infinitary.accounts.checkAllowanceReader(command),
    saveReader: (account, command) =>
      window.infinitary.accounts
        .setAllowanceReader(account.id, command)
        .then(() => accountsSave.refresh()),
    saveBudget: (account, budget) =>
      window.infinitary.accounts.setBudget(account.id, budget).then(() => accountsSave.refresh()),
    enterprise: (flow) => {
      const provider = providerOf(flow.providerId);
      if (!provider || flow.ended || accountOf(flow.accountId)) return undefined;
      if (!catalogEntry(provider.id)?.codeSignIn?.enterprise) return undefined;
      return {
        ...(enterpriseHost ? { host: enterpriseHost } : {}),
        onUse: (host: string | null) => {
          restart.current = { provider, host: host ?? undefined };
          cancelSignIn();
        },
      };
    },
  };

  const recheckKeys = useCommandKeys("allowance.recheck");
  const modelChecks = useModelChecks((state) => state.lines);
  const refreshQuota = () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    setError(null);
    void window.infinitary.quota
      .refresh()
      .then((next) => {
        setSnapshot(next);
        return slotSave.refresh(true);
      })
      .catch((caught) => {
        setError(caught instanceof Error ? caught.message : String(caught));
      })
      .finally(() => {
        refreshInFlight.current = false;
        setRefreshing(false);
      });
  };

  const providerName = (id: string) =>
    providers.find((provider) => provider.id === id)?.name ?? catalogEntry(id)?.name ?? id;
  const quotaRowFor = (account: AccountView): QuotaProviderView | undefined =>
    snapshot?.providers.find((row) => row.accountId === account.id);
  const seatProvider =
    seatModel?.provider ?? accounts.find((account) => account.id === flagshipAccountId)?.providerId;
  const firstmateChoices = firstmateAccountChoices(
    orderedAccounts(accounts, providers),
    seatProvider,
    quotaRowFor,
    Date.now(),
  );
  const hasModels = (providerId: string) =>
    slots?.models.some((model) => model.provider === providerId) ?? false;

  return (
    <AccountSpendContext.Provider value={snapshot?.spend}>
      <div data-subscriptions>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-4)",
            marginBottom: ROW_GAP,
          }}
        >
          <div style={LABEL_STYLE}>{m.settingsSubscriptionsHeading()}</div>
          {snapshot && snapshot.providers.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexShrink: 0,
                fontFamily: "var(--font-mono)",
                fontSize: "var(--text-xs)",
                color: "var(--fg-3)",
                whiteSpace: "nowrap",
              }}
            >
              <span>{m.settingsSubscriptionsAsOfTime({ time: clockOf(snapshot.fetchedAt) })}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={refreshQuota}
                {...recheckKeys}
                pending={refreshing}
                pendingLabel={m.settingsSubscriptionsRefreshing()}
              >
                {m.settingsSubscriptionsRefresh()}
              </Button>
            </div>
          )}
        </div>
        {grouped && (
          <div style={{ ...LABEL_STYLE, marginBottom: ROW_GAP }} data-sign-ins-group="this-mac">
            {place.This}
          </div>
        )}
        <AccountGroup
          group={HOME_GROUP}
          accounts={accounts}
          providers={providers}
          quotaRow={quotaRowFor}
          flows={flows}
          busyProviderId={busyProvider}
          busyAccountId={busyAccount}
          actions={actions}
          extras={(account) => ({
            isFlagship: flagshipAccountId === account.id,
            hasModels: hasModels(account.providerId),
            refreshing,
            onRetry: refreshQuota,
            onShowModels: () => {
              setModelsOpen(true);
              setModelsFocus(account.id);
            },
            onResetSlots: () => {
              void slotSave.save(() => window.infinitary.models.resetSlots(account.providerId));
            },
            ...(offersModelCheck(account)
              ? { onCheckModels: () => void checkModels(account) }
              : {}),
            ...(modelChecks[account.id] ? { modelCheck: modelChecks[account.id] } : {}),
          })}
          foot={{ providers }}
          inviteRename={inviteRename}
        />
        <ComputerAccountGroups onGroups={setGrouped} />
        <CustomApiAccountsSection />
        <IntelligenceBoard
          firstmateModel={
            <FirstmateModelRow
              {...(seatProvider && firstmateChoices.length > 0
                ? {
                    account: {
                      providerName: providerName(seatProvider),
                      error: accountSave.error,
                      select: (
                        <FirstmateAccountSelect
                          choices={firstmateChoices}
                          chosen={flagshipAccountId}
                          saving={accountSave.saving}
                          onChoose={chooseFirstmateAccount}
                        />
                      ),
                    },
                  }
                : {})}
            />
          }
          models={
            // Whenever any model can be placed, a custom API's alone included.
            routing?.dormantPins?.length ||
            (snapshot && snapshot.providers.length > 0) ||
            (slots && slots.models.length + slots.byName.length > 0) ? (
              <ModelsSection
                saving={slotSave.saving || decisionSave.saving || routingSave.saving}
                slots={slots}
                routing={routing}
                decisions={decisions}
                open={modelsOpen}
                onToggle={() => setModelsOpen((open) => !open)}
                focusAccountId={modelsFocus}
                onFocused={() => setModelsFocus(null)}
                onSaveRouting={saveRouting}
                routingError={routingSave.error}
                onSetSlotMembership={(key, slot, on) =>
                  slotSave.save(() => window.infinitary.models.setSlotMembership(key, slot, on))
                }
                onSetSpeed={(key, speed) =>
                  slotSave.save(() => window.infinitary.models.setSpeed(key, speed))
                }
                onSetReasoning={(key, slot, level) =>
                  slotSave.save(() => window.infinitary.models.setReasoning(key, slot, level))
                }
                onResetSlots={() => {
                  void slotSave.save(() => window.infinitary.models.resetSlots());
                }}
                onSetDecisions={(next) =>
                  decisionSave.save(() => window.infinitary.models.setDecisions(next))
                }
                onSetDecisionKey={(id, key) =>
                  decisionSave.save(() => window.infinitary.models.setDecisionKey(id, key))
                }
                onRemoveDecisionKey={(id) => {
                  void decisionSave.save(() => window.infinitary.models.removeDecisionKey(id));
                }}
                onSetDecisionUse={(request) => {
                  void decisionSave.save(() => window.infinitary.models.setDecisionUse(request));
                }}
              />
            ) : null
          }
          webSearch={<WebSearchSection accountsKey={webSearchAccountsKey(accounts)} />}
          imageGeneration={
            <ImageGenerationSection accountsKey={imageAccountsKey(accounts, snapshot)} />
          }
          additionalSettings={
            <>
              <CostLimitRow />
              <UsageConnectionRow />
              <SummaryPointRow />
              <SettingRow
                id="personal-resources"
                error={personalSave.error}
                title={PERSONAL_RESOURCES_WORDS.title}
                description={PERSONAL_RESOURCES_WORDS.description}
                detail={<PolicyLockedLine policy={policy} policyKey="disablePersonalResources" />}
                control={
                  personalOff ? (
                    <PolicyLockedValue>{m.settingsPolicyOff()}</PolicyLockedValue>
                  ) : (
                    <Switch
                      aria-label={PERSONAL_RESOURCES_WORDS.title}
                      checked={personalSave.value ?? false}
                      disabled={personalSave.value === null || personalSave.saving}
                      onChange={(enabled) =>
                        void personalSave.save(() =>
                          window.infinitary.settings.setPersonalResources(enabled),
                        )
                      }
                    />
                  )
                }
              />
            </>
          }
        />
        <SettingError error={slotSave.error} surface="model-slots" />
        <SettingError error={decisionSave.error} surface="decisions" />
        {error && (
          <div
            role="alert"
            data-settings-error="subscriptions"
            style={{ marginTop: 12, fontSize: "var(--text-sm)", color: "var(--danger)" }}
          >
            {error}
          </div>
        )}
      </div>
    </AccountSpendContext.Provider>
  );
}
