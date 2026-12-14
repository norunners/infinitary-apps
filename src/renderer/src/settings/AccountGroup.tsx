import type { AccountView } from "@shared/accounts";
import type { AllowanceReaderCheck } from "@shared/allowanceReader";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { AccountBudget } from "@shared/budget";
import { takesBudget } from "@shared/budgetProviders";
import { isCustomApiProvider } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import { catalogEntry, isOneActiveProvider, type ProviderView } from "@shared/providers";
import { allowanceProviderOf, type QuotaProviderView } from "@shared/quota";
import type { SignInPlace } from "@shared/signIns";
import { REMOTE_SIGN_IN_UPDATE_NOTE } from "@shared/signIns";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  AuthMethodChoice,
  asksFirst,
  connectMethods,
  ProviderChips,
  type ProviderChipsProps,
} from "../accounts/ConnectChips";
import { type EnterpriseChoice, SignInStep } from "../accounts/SignInStep";
import {
  dismissAccountUseQuestion,
  pendingAccountUseQuestions,
  subscribeSignInFlight,
} from "../accounts/signInFlight";
import { orderedAccounts, type SignInView } from "../accounts/signInFlow";
import type { UseOnOffer } from "../accounts/UseOnPanel";
import { useShellStore } from "../app/store";
import { Button } from "../design";
import { type AccountOff, AccountRow } from "./AccountRow";
import { offersReader } from "./AllowanceReaderSheet";
import {
  type AccountArrival,
  type ArrivalPhase,
  type ArrivalReach,
  arrivalNext,
} from "./accountArrival";
import { offersKeepGoing } from "./accountRows";
import type { ModelCheckLine } from "./modelChecks";
import { OneActiveConfirm } from "./OneActiveStop";
import { oneActiveSeats, railUnder } from "./oneActiveGroup";
import { SettingError } from "./settingRows";

/**
 * What one computer does with its own accounts, for its group: this
 * computer's through its own requests, a computer's that runs work through
 * the home, which carries each to it (docs/helper.md, "Its own sign-ins").
 * An edit or a start resolves once that computer saved or began it, and
 * rejects with its words when it refused, which its group says under the
 * row.
 */
export type AccountActions = {
  signIn: (account: AccountView, options?: { another: true }) => Promise<unknown>;
  add: (provider: ProviderView, type: "oauth" | "api_key") => Promise<unknown>;
  answer: (flow: SignInView, value: string) => void;
  cancel: (flow: SignInView) => void;
  /** Leaves an ended step. */
  close: (flow: SignInView) => void;
  /** Starts a sign-in whose code ran out again, for a new code. */
  newCode: (flow: SignInView) => Promise<unknown>;
  rename: (account: AccountView, label: string) => Promise<unknown>;
  setEnabled: (account: AccountView, enabled: boolean) => Promise<unknown>;
  pin: (account: AccountView) => Promise<unknown>;
  keepGoing: (account: AccountView) => Promise<unknown>;
  remove: (account: AccountView) => Promise<unknown>;
  savedReset: (account: AccountView) => void;
  savedResets: (account: AccountView) => void;
  /** Its Use on, saved on the computer the account is on (docs/subscriptions-tab.md, "Use on"). */
  offerUseOn: (account: AccountView) => UseOnOffer;
  /** Tries an allowance reader's command on its computer (docs/quota.md, "An allowance reader"). */
  checkReader: (command: string) => Promise<AllowanceReaderCheck>;
  /** Saves or, with null, removes the account's allowance reader on its computer. */
  saveReader: (account: AccountView, command: string | null) => Promise<unknown>;
  /**
   * Saves or, with null, removes a pay-per-use account's spending budget
   * (docs/quota.md, "A spending budget"): the first mate's computer's own
   * accounts only, so absent on a computer that runs work.
   */
  saveBudget?: (account: AccountView, budget: AccountBudget | null) => Promise<unknown>;
  /** The Use GitHub Enterprise row of a new Copilot account's code step, where it offers one. */
  enterprise?: (flow: SignInView) => EnterpriseChoice | undefined;
};

export const LABEL_STYLE = {
  fontSize: "var(--text-xs)",
  fontWeight: 500,
  letterSpacing: "var(--tracking-label)",
  textTransform: "uppercase",
  color: "var(--fg-3)",
} as const;

/** What only the first mate's own computer's rows offer: its models, its own account and Retry. */
export type RowExtras = {
  isFlagship?: boolean;
  hasModels?: boolean;
  refreshing?: boolean;
  onRetry?: () => void;
  onShowModels?: () => void;
  onResetSlots?: () => void;
  onCheckModels?: () => void;
  modelCheck?: ModelCheckLine;
};

/**
 * One computer's accounts in Settings -> Intelligence (INF-8661's plan,
 * part 5): this computer's own and each computer's that runs work drawn by
 * the same rows, in the same order (`orderedAccounts`), each sign-in's step
 * under the row or the Add account foot that started it, an edit's refusal
 * under its row, and the foot's chips. A card asking for a sign-in lands
 * here (`AccountArrival`): the row or chip scrolls into view, is marked and
 * takes focus, and its sign-in starts - at once while its computer is in
 * reach, or once it is back while Settings stays open, saying so under it.
 */
export function AccountGroup({
  group,
  accounts,
  providers,
  quotaRow,
  flows,
  busyProviderId,
  busyAccountId = null,
  actions,
  place,
  reach = "in-reach",
  off = {},
  extras,
  foot,
  inviteRename,
  children,
}: {
  /** `HOME_GROUP` or the computer's id, as an arrival names it. */
  group: string;
  accounts: readonly AccountView[];
  /** The providers its computer offers, in catalog order. */
  providers: readonly ProviderView[];
  quotaRow: (account: AccountView) => QuotaProviderView | undefined;
  flows: readonly SignInView[];
  busyProviderId: string | null;
  /** The account whose sign-in is starting, before its step has anything to show. */
  busyAccountId?: string | null;
  actions: AccountActions;
  /** A computer that runs work, by its words; absent for the first mate's own computer. */
  place?: Pick<SignInPlace, "where" | "who"> & { onThisMac?: boolean };
  /** Where its computer stands now; a landed sign-in waits for in reach. */
  reach?: ArrivalReach;
  off?: AccountOff;
  extras?: (account: AccountView) => RowExtras;
  /** The Add account foot's chips; absent while the computer has said nothing yet. */
  foot?: Pick<ProviderChipsProps, "providers" | "signInOff" | "place" | "custom">;
  /** A new account to rename at once, unless its sign-in named it. */
  inviteRename?: string | null;
  /** Rows of its own below the accounts, such as its custom connections and its empty line. */
  children?: React.ReactNode;
}) {
  const [useQuestions, setUseQuestions] = useState(pendingAccountUseQuestions);
  useEffect(() => {
    const read = () => setUseQuestions(pendingAccountUseQuestions());
    read();
    return subscribeSignInFlight(read);
  }, []);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ accountId: string; error: string } | null>(null);
  const [choice, setChoice] = useState<ProviderView | null>(null);
  // The account a one-at-a-time provider's switch confirm asks about, by id.
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (inviteRename) setRenaming(inviteRename);
  }, [inviteRename]);

  const listed = orderedAccounts(
    accounts.filter((account) => !isCustomApiProvider(account.providerId)),
    providers,
  );
  const seats = oneActiveSeats(listed);
  // The confirm goes once its account is in use, paused or gone, by any hand.
  const switching = listed.find(
    (account) => account.id === switchTo && account.enabled && !account.pinned,
  );
  // Gone means answered: unpausing the account later must not bring the question back.
  useEffect(() => {
    if (switchTo !== null && !switching) setSwitchTo(null);
  }, [switchTo, switching]);
  const inUse = (providerId: string) =>
    listed.find(
      (account) => account.providerId === providerId && account.pinned && account.enabled,
    );
  const lastOf = (account: AccountView) =>
    listed.findLast((other) => other.providerId === account.providerId)?.id === account.id;
  // The account just made active, whose lit stop takes focus once the list shows it in use.
  const litNext = useRef<string | null>(null);
  useEffect(() => {
    const id = litNext.current;
    if (!id || !accounts.some((account) => account.id === id && account.pinned)) return;
    litNext.current = null;
    groupRef.current
      ?.querySelector<HTMLElement>(`[data-one-active-stop="${CSS.escape(id)}"][data-lit]`)
      ?.focus();
  }, [accounts]);
  const focusIn = (accountId: string, selector: string): boolean => {
    const target = groupRef.current?.querySelector<HTMLElement>(
      `[data-account-row="${CSS.escape(accountId)}"] ${selector}`,
    );
    target?.focus();
    return Boolean(target);
  };
  const isListed = (accountId: string | undefined) =>
    listed.some((account) => account.id === accountId);
  const refused = (accountId: string, caught: unknown) =>
    setRefusal({
      accountId,
      error: caught instanceof Error ? caught.message : String(caught),
    });
  const edit = (account: AccountView, change: () => Promise<unknown>) => {
    setRefusal(null);
    return change().then(
      () => {},
      (caught: unknown) => refused(account.id, caught),
    );
  };
  const signIn = (account: AccountView, options?: { another: true }) => {
    setRefusal(null);
    void actions.signIn(account, options).catch((caught: unknown) => refused(account.id, caught));
  };
  const add = (provider: ProviderView, type: "oauth" | "api_key") => {
    setChoice(null);
    setRefusal(null);
    void actions.add(provider, type).catch((caught: unknown) => refused(provider.id, caught));
  };
  // A provider that signs in either way asks which first (the same choice
  // the first-launch gate offers); one way goes at once.
  const connect = (provider: ProviderView) => {
    if (asksFirst(provider)) {
      setChoice(provider);
      return;
    }
    add(provider, connectMethods(provider)[0] ?? "api_key");
  };
  const rename = (account: AccountView, label: string) => {
    const trimmed = label.trim();
    if (!trimmed) {
      setRenaming(null);
      return;
    }
    void edit(account, () => actions.rename(account, trimmed)).then(() => setRenaming(null));
  };

  const landing = useLanding({
    group,
    reach,
    who: place?.who ?? "",
    accounts: listed,
    providers,
    start: (target) => {
      if (target.account) signIn(target.account);
      else if (target.provider) connect(target.provider);
    },
  });

  const providerName = (id: string) =>
    providers.find((provider) => provider.id === id)?.name ?? catalogEntry(id)?.name ?? id;
  const step = (flow: SignInView) => (
    <SignInStep
      key={flow.key}
      flow={flow}
      providerName={providerName(flow.providerId)}
      {...(place ? { place } : {})}
      onAnswer={(value) => {
        if (value !== null) actions.answer(flow, value);
      }}
      onCancel={() => actions.cancel(flow)}
      onNewCode={() => {
        setRefusal(null);
        void actions
          .newCode(flow)
          .catch((caught: unknown) => refused(flow.accountId ?? flow.providerId, caught));
      }}
      onClose={() => actions.close(flow)}
      {...(actions.enterprise?.(flow) ? { enterprise: actions.enterprise(flow) } : {})}
    />
  );
  const refusalUnder = (id: string) =>
    refusal?.accountId === id ? (
      <div className="fm-connect-aside" data-account-error={id}>
        <SettingError error={refusal.error} />
      </div>
    ) : null;

  return (
    <div
      ref={groupRef}
      data-subscriptions-list=""
      data-account-group={group}
      style={{
        background: "var(--bg-1)",
        border: "1px solid var(--line-1)",
        borderRadius: "var(--radius-m)",
        overflow: "hidden",
      }}
    >
      {listed.map((account) => {
        const more = extras?.(account) ?? {};
        const oneAccount = providers.some(
          (provider) => provider.id === account.providerId && provider.oneAccount === true,
        );
        const arrived = landing.at === account.id;
        const useOn = actions.offerUseOn(account);
        const question = place ? `${account.id}@${group}` : account.id;
        return (
          <div
            key={account.id}
            ref={arrived ? landing.ref : undefined}
            className="fm-subs-account"
            data-account-block={account.id}
          >
            <AccountRow
              account={account}
              providerName={providerName(account.providerId)}
              {...(quotaRow(account) ? { quotaRow: quotaRow(account) } : {})}
              isFlagship={more.isFlagship ?? false}
              hasModels={more.hasModels ?? false}
              renaming={renaming === account.id}
              signingIn={
                busyAccountId === account.id ||
                flows.some((flow) => flow.accountId === account.id && !flow.ended)
              }
              refreshing={more.refreshing ?? false}
              arrived={arrived && landing.marked}
              onStartRename={() => setRenaming(account.id)}
              onRename={(label) => rename(account, label)}
              onCancelRename={() => setRenaming(null)}
              onTogglePin={
                isOneActiveProvider(account.providerId)
                  ? () => setSwitchTo(account.id)
                  : () => void edit(account, () => actions.pin(account))
              }
              {...(seats.get(account.id) ? { seat: seats.get(account.id) } : {})}
              {...(seats.get(account.id) &&
              account.enabled &&
              !account.pinned &&
              !off.settings &&
              !oneAccount
                ? { onArmSwitch: () => setSwitchTo(account.id) }
                : {})}
              {...(offersKeepGoing(account)
                ? { onKeepGoing: () => void edit(account, () => actions.keepGoing(account)) }
                : {})}
              {...(allowanceProviderOf(account.providerId) === "codex"
                ? {
                    onUseSavedReset: () => actions.savedReset(account),
                    onUseSavedResets: () => actions.savedResets(account),
                  }
                : {})}
              onSetEnabled={(enabled) =>
                void edit(account, () => actions.setEnabled(account, enabled))
              }
              onDisconnect={() => void edit(account, () => actions.remove(account))}
              onSignIn={() => signIn(account)}
              {...(account.providerId === ANTIGRAVITY_PROVIDER_ID && !oneAccount
                ? { onSignInAnother: () => signIn(account, { another: true }) }
                : {})}
              {...(oneAccount ? { oneAccount: true } : {})}
              {...(more.onRetry ? { onRetry: more.onRetry } : {})}
              onShowModels={more.onShowModels ?? (() => {})}
              onResetSlots={more.onResetSlots ?? (() => {})}
              {...(more.onCheckModels ? { onCheckModels: more.onCheckModels } : {})}
              {...(more.modelCheck ? { modelCheck: more.modelCheck } : {})}
              useOn={useOn}
              {...(!useOn.off && useQuestions.has(question)
                ? {
                    onAnswerUseOn: () => {
                      dismissAccountUseQuestion(question);
                      if (!place && !account.identity) setRenaming(account.id);
                    },
                  }
                : {})}
              {...(offersReader(account)
                ? {
                    reader: {
                      check: actions.checkReader,
                      save: (command: string | null) => actions.saveReader(account, command),
                    },
                  }
                : {})}
              {...(actions.saveBudget &&
              !place &&
              takesBudget(account.providerId) &&
              !isCustomApiProvider(account.providerId)
                ? {
                    budget: (budget: AccountBudget | null) =>
                      actions.saveBudget?.(account, budget) ?? Promise.resolve(),
                  }
                : {})}
              off={off}
              {...(place ? { place: place.who } : {})}
            />
            {refusal?.accountId === account.id ||
            flows.some((flow) => flow.accountId === account.id) ? (
              <div
                className="fm-subs-panel"
                data-one-active-line={railUnder(seats.get(account.id))}
              >
                {refusalUnder(account.id)}
                {flows.filter((flow) => flow.accountId === account.id).map(step)}
              </div>
            ) : null}
            {arrived ? landing.line : null}
            {switching && switching.providerId === account.providerId && lastOf(account) ? (
              <OneActiveConfirm
                // A question about another account is a new one, so focus moves to its Make.
                key={switching.id}
                provider={providerName(account.providerId)}
                to={switching.label}
                {...(inUse(account.providerId) ? { from: inUse(account.providerId)?.label } : {})}
                onMake={() => {
                  const to = switching;
                  setSwitchTo(null);
                  litNext.current = to.id;
                  void edit(to, () =>
                    actions.pin(to).catch((caught: unknown) => {
                      // A refused switch lights nothing, now or on a later pin by any hand.
                      if (litNext.current === to.id) litNext.current = null;
                      throw caught;
                    }),
                  );
                }}
                onCancel={() => {
                  const to = switching.id;
                  setSwitchTo(null);
                  // Focus goes to the row's stop, else its menu where it has no stop.
                  requestAnimationFrame(() => {
                    if (!focusIn(to, "button[data-one-active-stop]"))
                      focusIn(to, ".fm-subs-menu button");
                  });
                }}
              />
            ) : null}
          </div>
        );
      })}
      {children}
      {/* The foot's landing holds what a new account's sign-in shows under it. */}
      <div ref={landing.at === FOOT ? landing.ref : undefined}>
        {foot && (
          <div
            className="fm-subs-add"
            data-arrived={landing.at === FOOT && landing.marked ? "" : undefined}
          >
            <span style={LABEL_STYLE}>{m.settingsSubscriptionsAddAccount()}</span>
            <ProviderChips
              {...foot}
              {...(place ? { placeName: place.who } : {})}
              accounts={listed}
              busyProviderId={busyProviderId}
              onConnect={connect}
              variant="foot"
            />
          </div>
        )}
        {landing.at === FOOT ? landing.line : null}
        {choice && (
          <AuthMethodChoice
            provider={choice}
            {...(place ? { placeName: place.who } : {})}
            onPick={(type) => add(choice, type)}
            onCancel={() => setChoice(null)}
          />
        )}
        {refusal && !isListed(refusal.accountId) ? refusalUnder(refusal.accountId) : null}
        {flows.filter((flow) => !isListed(flow.accountId)).map(step)}
      </div>
    </div>
  );
}

/** The Add account foot, as the landing's place. */
const FOOT = "\u0000foot";

/**
 * A card's landing in one group: takes the store's arrival once its target
 * is listed, marks the row or foot and puts focus on its action, then starts
 * the sign-in as `arrivalNext` says while its computer's reach changes. The
 * mark goes once focus or a press leaves it; a request still kept for a
 * computer that is away stays, with its line, until it starts or the person
 * cancels it.
 */
function useLanding({
  group,
  reach,
  who,
  accounts,
  providers,
  start,
}: {
  group: string;
  reach: ArrivalReach;
  /** Its computer, by its words. */
  who: string;
  accounts: readonly AccountView[];
  providers: readonly ProviderView[];
  start: (target: { account?: AccountView; provider?: ProviderView }) => void;
}): {
  at: string | null;
  marked: boolean;
  ref: React.RefObject<HTMLDivElement | null>;
  line: React.ReactNode;
} {
  const arrival = useShellStore((s) => s.accountArrival);
  const [landed, setLanded] = useState<{
    at: string;
    account?: AccountView;
    provider?: ProviderView;
  } | null>(null);
  const [marked, setMarked] = useState(false);
  const [phase, setPhase] = useState<ArrivalPhase>("dropped");
  // The phase the last start read, so a second run of an effect never starts twice.
  const phaseNow = useRef<ArrivalPhase>("dropped");
  const ref = useRef<HTMLDivElement | null>(null);
  const startRef = useRef(start);
  startRef.current = start;

  useEffect(() => {
    if (!arrival || arrival.group !== group) return;
    const target = targetOf(arrival, accounts, providers);
    if (!target) return;
    useShellStore.getState().clearAccountArrival();
    phaseNow.current = "kept";
    setPhase("kept");
    setLanded(target);
    setMarked(true);
  }, [arrival, group, accounts, providers]);

  useEffect(() => {
    if (!landed) return;
    const next = arrivalNext(phaseNow.current, reach);
    phaseNow.current = next.phase;
    setPhase(next.phase);
    if (next.start) startRef.current(landed);
  }, [landed, reach]);

  // The landing ends once the mark is gone and nothing is kept to start.
  useEffect(() => {
    if (landed && !marked && phase !== "kept") setLanded(null);
  }, [landed, marked, phase]);

  // Into view and focus once it lands, and again on the step's first control
  // whenever focus falls to nowhere or still rests where the landing put it
  // while it is marked: the started sign-in turns the pressed button pending,
  // focus falls back inside the row, and its step shows a round trip later.
  // A control the person moved to is theirs. The mark leaves with the person.
  useEffect(() => {
    const element = ref.current;
    if (!landed || !marked || !element) return;
    const provider = landed.provider?.id;
    let placed: Element | null = null;
    const place = (force = false) => {
      const now = document.activeElement;
      const ours =
        now === placed ||
        (now instanceof HTMLElement &&
          (now.matches(":disabled") || now.getAttribute("aria-busy") === "true"));
      if (now && element.contains(now) && !ours) return;
      if (!force && now && now !== document.body && !element.contains(now)) return;
      const action = [
        ".fm-sign-in-step :is(button, input, textarea, select):not([disabled])",
        "[data-arrival-wait] button",
        ...(provider ? [`[data-connect-provider="${CSS.escape(provider)}"]`] : []),
        ".fm-subs-flow button:not([disabled])",
        ".fm-subs-add button:not([disabled])",
        ".fm-subs-menu button",
      ]
        .map((selector) => element.querySelector<HTMLElement>(selector))
        .find(Boolean);
      if (!action || action === now) return;
      placed = action;
      action.focus();
    };
    element.scrollIntoView({ block: "center" });
    place(true);
    const watch = new MutationObserver(() => place());
    watch.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "aria-busy"],
    });
    const leave = (event: Event) => {
      const next = event instanceof FocusEvent ? event.relatedTarget : event.target;
      // Focus dropped to nowhere, as when the started sign-in turns its button pending, is not the person leaving.
      if (event instanceof FocusEvent && next === null) {
        requestAnimationFrame(() => place());
        return;
      }
      if (next instanceof Node && element.contains(next)) return;
      setMarked(false);
    };
    element.addEventListener("focusout", leave);
    document.addEventListener("pointerdown", leave, true);
    return () => {
      watch.disconnect();
      element.removeEventListener("focusout", leave);
      document.removeEventListener("pointerdown", leave, true);
    };
  }, [landed, marked]);

  return {
    at: landed?.at ?? null,
    marked,
    ref,
    line:
      landed && phase === "kept" && reach !== "in-reach" ? (
        <ArrivalWait
          reach={reach}
          who={who}
          onCancel={() => {
            phaseNow.current = arrivalNext(phaseNow.current, "cancel").phase;
            setPhase(phaseNow.current);
          }}
        />
      ) : null,
  };
}

/** Under a landed row whose computer is not in reach: why the sign-in waits, with Cancel. */
export function ArrivalWait({
  reach,
  who,
  onCancel,
  land = false,
}: {
  reach: ArrivalReach;
  who: string;
  onCancel: () => void;
  /** It stands in for a row the computer has not reported yet, so it takes the landing itself. */
  land?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!land || !ref.current) return;
    ref.current.scrollIntoView({ block: "center" });
    ref.current.querySelector<HTMLElement>("button")?.focus();
  }, [land]);
  const words =
    reach === "older"
      ? REMOTE_SIGN_IN_UPDATE_NOTE
      : reach === "away"
        ? m.accountsArrivalAway({ computer: who })
        : m.accountsArrivalReconnecting({ computer: who });
  return (
    <div ref={ref} className="fm-connect-aside fm-arrival-wait" data-arrival-wait={reach}>
      <span className="fm-sign-in-step-line">{words}</span>
      <Button variant="ghost" size="sm" onClick={onCancel}>
        {m.settingsDevicesCancel()}
      </Button>
    </div>
  );
}

function targetOf(
  arrival: AccountArrival,
  accounts: readonly AccountView[],
  providers: readonly ProviderView[],
): { at: string; account?: AccountView; provider?: ProviderView } | null {
  if (arrival.accountId) {
    const account = accounts.find((row) => row.id === arrival.accountId);
    return account ? { at: account.id, account } : null;
  }
  const provider = providers.find((entry) => entry.id === arrival.providerId);
  return provider ? { at: FOOT, provider } : null;
}
