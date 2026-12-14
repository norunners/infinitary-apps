import { ACCOUNT_LABEL_MAX, type AccountView, standingCutOff } from "@shared/accounts";
import type { AccountBudget } from "@shared/budget";
import { hereAs } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID, isOneActiveProvider } from "@shared/providers";
import { allowanceProviderOf, type QuotaProviderView, savedResetsNow } from "@shared/quota";
import type React from "react";
import { useEffect, useState } from "react";
import { SpendLine } from "../accounts/AccountSpend";
import { rowSaysMonth } from "../accounts/accountSpendWords";
import { menuItemForUseOn, type UseOnOffer, UseOnPanel, UseOnTag } from "../accounts/UseOnPanel";
import type { RowMenuItem } from "../design";
import { Button, Input, QuotaMicroMeter, RowMenu, StatusDot } from "../design";
import { useOverflowTitle } from "../design/core/overflowTitle";
import { useRestLabel } from "../design/core/restLabel";
import { useHereAs } from "../devices/useFirstMatePlace";
import {
  AllowanceReaderSheet,
  type ReaderSheetActions,
  readerItem,
  useReaderSheet,
} from "./AllowanceReaderSheet";
import { ownFolderSignIn, rowView } from "./accountRows";
import { BudgetLine, BudgetSheet, budgetItem, useBudgetSheet } from "./BudgetSheet";
import type { ModelCheckLine } from "./modelChecks";
import { OneActiveStop } from "./OneActiveStop";
import { type OneActiveSeat, oneActiveCaption, railUnder, saysNotActive } from "./oneActiveGroup";
import { CREDITS_SITE, CREW_PREFERRED_MARK, SUBSCRIPTIONS_WORDS } from "./subscriptionsWords";

/**
 * A mark beside an account's name (✱, firstmate) whose meaning is not
 * written out: a Tab stop of its own that shows its words on rest, the
 * pointer's or the keyboard's focus, and names itself with them
 * (docs/keyboard.md, "Facts shown on rest").
 */
function AccountMark({
  words,
  style,
  children,
  ...data
}: {
  words: string;
  style: React.CSSProperties;
  children: React.ReactNode;
} & Record<`data-${string}`, string>) {
  const rest = useRestLabel(words, { fact: true });
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a fact shown on rest is a stop of its own, so the keyboard reads it as the pointer does
    <span role="img" aria-label={words} tabIndex={0} {...rest} {...data} style={style}>
      {children}
    </span>
  );
}

/**
 * The row's Keep going on credits item (docs/quota.md "Keep going on
 * credits"): offered for a provider that sells credits past its allowance,
 * dim with the reason while the provider says they are off, or while the
 * computer the account is on cannot take it yet (`updateOff`).
 */
export function keepGoingItem(
  account: AccountView,
  quotaRow: QuotaProviderView | undefined,
  onSelect: () => void,
  updateOff?: string,
): RowMenuItem {
  const provider = allowanceProviderOf(account.providerId);
  const off = !account.keepGoingOnCredits && quotaRow?.credits?.state === "off";
  return {
    id: "keep-going",
    label: m.settingsSubscriptionsMenuKeepGoing(),
    checked: account.keepGoingOnCredits === true,
    detail:
      updateOff ??
      (off
        ? provider === "codex"
          ? m.settingsSubscriptionsMenuKeepGoingOffCodex({ site: CREDITS_SITE.codex ?? "" })
          : m.settingsSubscriptionsMenuKeepGoingOffClaude({ site: CREDITS_SITE.claude ?? "" })
        : m.settingsSubscriptionsMenuKeepGoingDetail()),
    ...(off || updateOff ? { disabled: true } : {}),
    onSelect,
  };
}

/**
 * The row's Use saved resets on their own item (docs/quota.md "Saved resets
 * on their own"): a switch for each Codex account, off until turned on;
 * `off` dims it, saying why, while that computer cannot take it yet.
 */
export function autoResetsItem(
  account: AccountView,
  onSelect: () => void,
  off?: string,
): RowMenuItem {
  return {
    id: "use-saved-resets",
    label: m.settingsSubscriptionsMenuUseResets(),
    checked: account.useSavedResets === true,
    detail: off ?? m.settingsSubscriptionsMenuUseResetsDetail(),
    ...(off ? { disabled: true } : {}),
    onSelect,
  };
}

/**
 * The row's Use a saved reset item (docs/quota.md "Saved resets"): offered
 * while the account's reading says a saved reset would take effect now;
 * `off` dims it, saying why, while that computer cannot take it yet.
 */
export function savedResetItem(
  quotaRow: QuotaProviderView | undefined,
  onSelect: () => void,
  off?: string,
): RowMenuItem | null {
  if (savedResetsNow(quotaRow) === undefined) return null;
  return {
    id: "use-saved-reset",
    label: m.settingsSubscriptionsMenuUseReset(),
    detail: off ?? m.settingsSubscriptionsMenuUseResetDetail(),
    ...(off ? { disabled: true } : {}),
    onSelect,
  };
}

/**
 * One account's own settings and its Rename (never for Claude, which follows
 * its own identity), the same on this Mac and on a computer that runs work:
 * Prefer for crew work and Paused are on/off settings, drawn as switches at
 * the menu's top (design skill RowMenu, "Settings"); Rename is an action.
 * A provider that runs one account at a time offers Make active instead,
 * an action whose detail names the account it replaces (`replaces`: the
 * provider and its account in use, absent while none is).
 * `off` dims each, saying why, while that computer cannot take them yet.
 */
export function accountSettingItems(
  account: AccountView,
  on: {
    onTogglePin: () => void;
    onStartRename: () => void;
    onSetEnabled: (enabled: boolean) => void;
  },
  off?: string,
  replaces?: { provider: string; active?: string },
): { prefer: RowMenuItem | null; paused: RowMenuItem; rename: RowMenuItem | null } {
  const dim = off ? { detail: off, disabled: true } : {};
  const oneActive = isOneActiveProvider(account.providerId);
  return {
    prefer: oneActive
      ? account.pinned
        ? null
        : {
            id: "make-active",
            label: m.settingsSubscriptionsMenuMakeActive(),
            ...(replaces
              ? {
                  detail:
                    replaces.active === undefined
                      ? m.settingsSubscriptionsMenuMakeActiveNoneDetail({
                          provider: replaces.provider,
                        })
                      : m.settingsSubscriptionsMenuMakeActiveDetail({
                          active: replaces.active,
                          provider: replaces.provider,
                        }),
                }
              : {}),
            onSelect: on.onTogglePin,
            ...(account.enabled ? {} : { disabled: true }),
            ...dim,
          }
      : {
          id: "prefer",
          label: m.settingsSubscriptionsMenuPrefer(),
          checked: account.pinned,
          trailing: (
            <span style={{ color: "var(--accent)", fontFamily: "var(--font-mono)" }}>
              {CREW_PREFERRED_MARK}
            </span>
          ),
          onSelect: on.onTogglePin,
          ...dim,
        },
    paused: {
      id: "pause",
      label: m.settingsMenuPaused(),
      checked: !account.enabled,
      onSelect: () => on.onSetEnabled(!account.enabled),
      ...dim,
    },
    rename:
      account.providerId === CLAUDE_PROVIDER_ID
        ? null
        : {
            id: "rename",
            label: m.settingsSubscriptionsMenuRename(),
            onSelect: on.onStartRename,
            ...dim,
          },
  };
}

/**
 * The account menu's order (design skill RowMenu, "Settings"): its on/off
 * settings first, a line, its actions, a line, and Disconnect last.
 */
export function accountMenu(
  settings: (RowMenuItem | null)[],
  actions: (RowMenuItem | null)[],
  last: RowMenuItem[],
): RowMenuItem[] {
  const present = (items: (RowMenuItem | null)[]) =>
    items.filter((item): item is RowMenuItem => item !== null);
  const groups = [present(settings), present(actions), last].filter((group) => group.length > 0);
  return groups.flatMap((group, index) =>
    index === 0 ? group : [{ separator: true } as const, ...group],
  );
}

/** What an account row dims while its computer cannot take it yet (`AccountRow`'s `off`). */
export type AccountOff = {
  signIn?: string;
  settings?: string;
  keepGoing?: string;
  savedReset?: string;
  autoResets?: string;
  reader?: string;
};

/** A row's mono tag beside its name: the first mate's account, or its allowance reader. */
const TAG_STYLE: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 10,
  letterSpacing: "var(--tracking-label)",
  textTransform: "uppercase",
  color: "var(--fg-2)",
  border: "1px solid var(--line-2)",
  borderRadius: "var(--radius-s)",
  padding: "1px 6px",
  whiteSpace: "nowrap",
  lineHeight: 1.4,
};

export function AccountRow({
  account,
  providerName,
  quotaRow,
  isFlagship,
  hasModels,
  renaming,
  signingIn,
  refreshing,
  onStartRename,
  onRename,
  onCancelRename,
  onTogglePin,
  onKeepGoing,
  onUseSavedReset,
  onUseSavedResets,
  onSetEnabled,
  onDisconnect,
  onSignIn,
  onSignInAnother,
  onRetry,
  onShowModels,
  onResetSlots,
  onCheckModels,
  modelCheck,
  useOn,
  onAnswerUseOn,
  reader,
  budget,
  off = {},
  arrived = false,
  place,
  seat,
  onArmSwitch,
  oneAccount = false,
}: {
  account: AccountView;
  providerName: string;
  quotaRow?: QuotaProviderView;
  isFlagship: boolean;
  hasModels: boolean;
  renaming: boolean;
  signingIn: boolean;
  refreshing: boolean;
  onStartRename: () => void;
  onRename: (label: string) => void;
  onCancelRename: () => void;
  onTogglePin: () => void;
  /** Turns its Keep going on credits switch (docs/quota.md); absent where the row offers none. */
  onKeepGoing?: () => void;
  /** Uses one of its saved resets through Codex (docs/codex-client.md); absent where the row offers none. */
  onUseSavedReset?: () => void;
  /** Turns its Use saved resets on their own switch (docs/quota.md); absent where the row offers none. */
  onUseSavedResets?: () => void;
  onSetEnabled: (enabled: boolean) => void;
  onDisconnect: () => void;
  onSignIn: () => void;
  /**
   * Signs in with another account of the provider's, skipping the sign-in
   * its program already holds (Antigravity's "Sign in with another Google
   * account"); absent where the row offers none.
   */
  onSignInAnother?: () => void;
  /**
   * Its provider keeps one account on its program's own sign-in
   * (`ProviderView.oneAccount`): the row offers no Make active.
   */
  oneAccount?: boolean;
  /**
   * Reads this account's allowance again, asking macOS when it must. Absent
   * for an account on a computer that runs work, which never asks there:
   * the row says why and offers no Retry.
   */
  onRetry?: () => void;
  onShowModels: () => void;
  onResetSlots: () => void;
  /**
   * Check for new models: this account's model list read now, with no model
   * turn (docs/model-lists.md, "Checking one account now"); absent where the
   * row offers none.
   */
  onCheckModels?: () => void;
  /** How this account's last Check for new models stands, told under the row. */
  modelCheck?: ModelCheckLine;
  /** Its Use on item and projects picker (docs/subscriptions-tab.md, "Use on"); absent where the row offers none. */
  useOn?: UseOnOffer;
  onAnswerUseOn?: () => void;
  /**
   * Its allowance reader (docs/quota.md, "An allowance reader"), saved on
   * the computer the account is on: absent where the row offers none.
   */
  reader?: ReaderSheetActions;
  /**
   * Saves its spending budget (docs/quota.md, "A spending budget"), or
   * removes it with null: absent where the row offers none.
   */
  budget?: (budget: AccountBudget | null) => Promise<unknown>;
  /**
   * Why an item is dim while the computer the account is on cannot take it
   * yet, saying so in its place: its sign-in, its own settings (Prefer,
   * Paused, Rename), Keep going on credits, a saved reset's use, Use
   * saved resets on their own and its allowance reader.
   */
  off?: AccountOff;
  /** A card asking for its sign-in landed on it (`AccountGroup`): it is marked. */
  arrived?: boolean;
  /**
   * The computer that runs work this account is on, by the name its words
   * give "this computer". Absent, the account is the first mate's computer's:
   * this computer where it lives, its name on a computer that controls it.
   */
  place?: string;
  /** Its seat in its provider's one-at-a-time group; absent outside one (`oneActiveSeats`). */
  seat?: OneActiveSeat;
  /**
   * Arms the group's switch confirm for this account (its hollow stop's
   * press); absent where it cannot switch now, as when it is paused.
   */
  onArmSwitch?: () => void;
}) {
  const [renameValue, setRenameValue] = useState(account.label);
  const [resetArmed, setResetArmed] = useState(false);
  const [useOnOpen, setUseOnOpen] = useState(false);
  useEffect(() => {
    if (renaming) setRenameValue(account.label);
  }, [renaming, account.label]);
  const here = useHereAs();
  const readerOpen = useReaderSheet((state) => state.open === account.id);
  const readerDraft = useReaderSheet((state) =>
    state.open === account.id ? state.draft : undefined,
  );
  const readerFill = useReaderSheet((state) => state.fill);
  const budgetOpen = useBudgetSheet((state) => state.open === account.id);
  // On a computer that runs work, its terminal is not the person's: a row
  // there names that computer's sign-in instead (below).
  const terminalThere =
    place !== undefined &&
    (account.claudeLogin === "terminal" || account.antigravityLogin === "terminal");
  const { claudeLogin: _terminal, antigravityLogin: _agyTerminal, ...withoutLogin } = account;
  // The once-more sign-in into a folder of its own still shows its button there.
  const view = ownFolderSignIn(
    rowView(terminalThere ? withoutLogin : account, quotaRow, Date.now()),
    account,
  );
  // Its words say "this computer" of the computer the account is on.
  if (view.stateText)
    view.stateText = place === undefined ? here(view.stateText) : hereAs(view.stateText, place);
  // On a computer that runs work, a Claude row on that computer's terminal
  // sign-in says so: switching that sign-in switches the row. One in a folder
  // of its own there, and every row here, says which login it uses
  // (`claudeLogin`).
  if (
    account.providerId === CLAUDE_PROVIDER_ID &&
    !account.access &&
    place !== undefined &&
    account.claudeLogin !== "own-folder"
  ) {
    view.sub = [view.sub, m.settingsSubscriptionsClaudeSignIn({ here: place })]
      .filter(Boolean)
      .join(" · ");
  }
  const repeated =
    view.dotLabel === m.settingsSubscriptionsPaused() &&
    view.verdict?.text === m.settingsSubscriptionsPaused()
      ? view.verdict.text
      : view.dotLabel === m.settingsSubscriptionsDotSignInAgain() && view.stateText
        ? view.stateText
        : undefined;
  const repeatedFit = useOverflowTitle(repeated);

  const notActive = saysNotActive(seat, view);
  if (notActive) view.verdict = { text: m.settingsSubscriptionsNotActive(), tone: "neutral" };

  const own = accountSettingItems(
    account,
    { onTogglePin, onStartRename, onSetEnabled },
    off.settings,
    isOneActiveProvider(account.providerId)
      ? { provider: providerName, ...(seat?.active ? { active: seat.active } : {}) }
      : undefined,
  );
  const items: RowMenuItem[] = accountMenu(
    [
      oneAccount ? null : own.prefer,
      useOn ? menuItemForUseOn(account.useOn, () => setUseOnOpen(true), useOn.off) : null,
      onKeepGoing ? keepGoingItem(account, quotaRow, onKeepGoing, off.keepGoing) : null,
      onUseSavedResets ? autoResetsItem(account, onUseSavedResets, off.autoResets) : null,
      own.paused,
    ],
    [
      reader ? readerItem(account.id, off.reader) : null,
      budget ? budgetItem(account.id, account.budget) : null,
      onUseSavedReset ? savedResetItem(quotaRow, onUseSavedReset, off.savedReset) : null,
      onSignInAnother
        ? {
            id: "sign-in-another",
            label: m.settingsSubscriptionsMenuSignInAnother(),
            // A row on another computer names the computer whose folder it signs into.
            detail:
              place === undefined
                ? m.settingsSubscriptionsMenuSignInAnotherDetail()
                : m.settingsSubscriptionsMenuSignInAnotherDetailThere({ here: place }),
            onSelect: onSignInAnother,
          }
        : null,
      own.rename,
      onCheckModels
        ? {
            id: "check-models",
            label: m.settingsSubscriptionsMenuCheckModels(),
            detail: m.settingsSubscriptionsMenuCheckModelsDetail(),
            onSelect: onCheckModels,
          }
        : null,
      ...(hasModels
        ? [
            {
              id: "models",
              label: m.settingsSubscriptionsMenuModelSlots(),
              onSelect: onShowModels,
            },
            {
              id: "reset-slots",
              label: m.settingsSubscriptionsMenuResetSlots(),
              onSelect: () => setResetArmed(true),
            },
          ]
        : []),
    ],
    [
      {
        id: "disconnect",
        label: m.settingsSubscriptionsMenuDisconnect(),
        tone: "danger",
        onSelect: onDisconnect,
      },
    ],
  );

  return (
    <>
      <div
        className="fm-subs-row"
        data-account-row={account.id}
        data-row-kind={view.kind}
        data-hold={standingCutOff(account, Date.now())?.class}
        data-paused={account.enabled ? undefined : "true"}
        data-arrived={arrived ? "" : undefined}
        data-one-active={seat?.place}
        data-not-active={notActive ? "" : undefined}
      >
        <span className="fm-subs-dot">
          <StatusDot
            tone={view.dot}
            label={view.dotLabel}
            nativeTitle={repeated ? repeatedFit.hidden : true}
            focusable
          />
        </span>
        <span
          className="fm-subs-prov"
          data-repeat={seat && seat.place !== "first" ? "" : undefined}
        >
          {providerName}
          {seat?.place === "first" && (
            <span className="fm-subs-cap" data-one-active-caption="">
              {oneActiveCaption(seat)}
            </span>
          )}
        </span>
        <div className="fm-subs-who" data-one-active-rail={seat?.place}>
          {seat && (
            <OneActiveStop
              accountId={account.id}
              account={account.label}
              provider={providerName}
              lit={seat.inUse}
              {...(onArmSwitch ? { onArm: onArmSwitch } : {})}
            />
          )}
          <div className="fm-subs-who-text">
            {renaming ? (
              // Wraps inside its own column, so a cramped row stacks the
              // buttons under the input instead of overlapping the meters.
              <form
                style={{ display: "flex", gap: 6, flexWrap: "wrap", minWidth: 0 }}
                onSubmit={(event: React.FormEvent) => {
                  event.preventDefault();
                  onRename(renameValue);
                }}
              >
                <Input
                  value={renameValue}
                  onChange={(event) => setRenameValue(event.target.value)}
                  placeholder={m.settingsSubscriptionsRenamePlaceholder()}
                  maxLength={ACCOUNT_LABEL_MAX}
                  autoFocus
                  style={{ width: 140 }}
                />
                <Button variant="primary" size="sm" type="submit">
                  {m.settingsSubscriptionsRenameSave()}
                </Button>
                <Button variant="ghost" size="sm" onClick={onCancelRename}>
                  {m.settingsSubscriptionsRenameCancel()}
                </Button>
              </form>
            ) : (
              <>
                <span className="fm-subs-label">
                  <span className="fm-subs-name" data-account-name="">
                    <span className="fm-subs-prov-inline">{providerName} · </span>
                    {account.label}
                  </span>
                  {/* A one-at-a-time provider's account in use shows by its lit stop, in a group. */}
                  {account.pinned && !isOneActiveProvider(account.providerId) && (
                    <AccountMark
                      words={SUBSCRIPTIONS_WORDS.crewPreferredMarkTitle}
                      data-crew-preferred=""
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: "var(--text-sm)",
                        color: "var(--accent)",
                      }}
                    >
                      {CREW_PREFERRED_MARK}
                    </AccountMark>
                  )}
                  {isFlagship && (
                    <AccountMark
                      words={SUBSCRIPTIONS_WORDS.firstmateAccountTagTitle}
                      data-firstmate-account=""
                      style={{ ...TAG_STYLE, color: "var(--accent)" }}
                    >
                      {SUBSCRIPTIONS_WORDS.firstmateAccountTag}
                    </AccountMark>
                  )}
                  {view.reader && (
                    <AccountMark
                      words={m.settingsSubscriptionsReaderTagTitle()}
                      data-reader-tag=""
                      style={TAG_STYLE}
                    >
                      {m.settingsSubscriptionsReaderTag()}
                    </AccountMark>
                  )}
                  {useOn && <UseOnTag useOn={account.useOn} projects={useOn.projects} />}
                </span>
                <span className="fm-subs-sub">{view.sub}</span>
                {seat?.place === "first" && (
                  <span className="fm-subs-cap-inline">{oneActiveCaption(seat)}</span>
                )}
              </>
            )}
          </div>
        </div>
        <div className="fm-subs-flow">
          {view.meters.map((meter) => (
            <QuotaMicroMeter
              key={meter.id}
              label={meter.label}
              {...(meter.percent !== undefined ? { percentRemaining: meter.percent } : {})}
              pace={meter.pace}
              {...(meter.resetText ? { resetText: meter.resetText } : {})}
              {...(meter.clock !== undefined ? { clockPercent: meter.clock } : {})}
              stale={view.kind === "stale"}
            />
          ))}
          {view.verdict && (
            <span
              className="fm-subs-verdict"
              data-tone={view.verdict.tone}
              ref={repeated === view.verdict.text ? repeatedFit.ref : undefined}
            >
              {view.verdict.text}
            </span>
          )}
          {view.credits && (
            <span className="fm-subs-credits" data-credits="">
              {view.credits}
            </span>
          )}
          {view.savedResets && (
            <span className="fm-subs-credits" data-saved-resets="">
              {view.savedResets}
            </span>
          )}
          {view.stateText ? (
            <span
              className="fm-subs-state"
              data-tone={view.stateTone}
              ref={repeated === view.stateText ? repeatedFit.ref : undefined}
            >
              {view.stateText}
            </span>
          ) : null}
          {budget && account.budget && (
            <BudgetLine className="fm-subs-credits" budget={account.budget} row={quotaRow} />
          )}
          {rowSaysMonth(account) && (
            <SpendLine className="fm-subs-credits" accountId={account.id} />
          )}
          {view.signIn && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onSignIn}
              off={Boolean(off.signIn)}
              note={off.signIn}
              pending={signingIn}
              pendingLabel={m.settingsSubscriptionsConnecting()}
            >
              {view.signInLabel ?? m.settingsSubscriptionsSignIn()}
            </Button>
          )}
          {view.retry && onRetry && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onRetry}
              pending={refreshing}
              pendingLabel={m.settingsSubscriptionsRetrying()}
            >
              {m.settingsSubscriptionsRetry()}
            </Button>
          )}
        </div>
        <span className="fm-subs-menu">
          <RowMenu
            label={m.settingsSubscriptionsRowActions({ account: account.label })}
            items={items}
          />
        </span>
      </div>
      {modelCheck && (
        <div
          className="fm-subs-model-check"
          data-model-check={account.id}
          data-one-active-line={railUnder(seat)}
          data-outcome={modelCheck.state === "running" ? "running" : modelCheck.outcome}
          role="status"
        >
          {modelCheck.state === "running"
            ? m.settingsSubscriptionsModelCheckRunning()
            : modelCheck.text}
        </div>
      )}
      {(useOnOpen || onAnswerUseOn) && useOn && (
        <div className="fm-subs-panel" data-one-active-line={railUnder(seat)}>
          <UseOnPanel
            account={account.label}
            useOn={account.useOn}
            offer={useOn}
            framed
            onClose={() => {
              setUseOnOpen(false);
              onAnswerUseOn?.();
            }}
          />
        </div>
      )}
      {resetArmed && (
        <div
          className="fm-subs-panel fm-subs-reset-confirm"
          data-one-active-line={railUnder(seat)}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)", flex: 1, minWidth: 0 }}>
            {m.settingsSubscriptionsResetSlotsNote()}
          </span>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              onResetSlots();
              setResetArmed(false);
            }}
          >
            {m.settingsSubscriptionsResetSlotsConfirm()}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setResetArmed(false)}>
            {m.settingsSubscriptionsResetSlotsCancel()}
          </Button>
        </div>
      )}
      {readerOpen && reader && !off.reader && (
        <div className="fm-subs-panel" data-one-active-line={railUnder(seat)}>
          {/* Each fill redraws the sheet, so a card's command replaces whatever the sheet showed. */}
          <AllowanceReaderSheet
            key={readerFill}
            account={account}
            actions={reader}
            {...(readerDraft !== undefined ? { draft: readerDraft } : {})}
          />
        </div>
      )}
      {budgetOpen && budget && (
        <div className="fm-subs-panel" data-one-active-line={railUnder(seat)}>
          <BudgetSheet account={account} save={budget} />
        </div>
      )}
    </>
  );
}
