import type { AccountView } from "@shared/accounts";
import { type AccountBudget, type BudgetPeriod, SPEND_PERIODS } from "@shared/budget";
import { takesBudget } from "@shared/budgetProviders";
import { budgetSpentWords, budgetWords } from "@shared/budgetWords";
import * as m from "@shared/i18n/messages.generated";
import type { QuotaProviderView } from "@shared/quota";
import { useId, useState } from "react";
import { create } from "zustand";
import type { RowMenuItem } from "../design";
import { Button, Input } from "../design";
import { SettingError } from "./settingRows";
import "./budgetSheet.css";

/**
 * The spending budget sheet (docs/quota.md, "A spending budget"): under a
 * pay-per-use account of the first mate's computer - a custom connection
 * without an allowance reader, OpenRouter or Amazon Bedrock - the dollars
 * per day, week or month routing paces the account to.
 *
 * Which account's sheet is open lives in a store, so a row's menu item, a
 * custom connection's Budget button and the command search entry, which
 * runs from anywhere, open the same sheet.
 */
export const useBudgetSheet = create<{ open: string | null }>(() => ({ open: null }));

export function openBudgetSheet(accountId: string): void {
  useBudgetSheet.setState({ open: accountId });
}

export function closeBudgetSheet(): void {
  useBudgetSheet.setState({ open: null });
}

/**
 * An account of the first mate's computer that takes a budget: pay-per-use
 * with no allowance reader, on its own computer. A custom connection with a
 * reader takes none, since the reader wins.
 */
export function offersBudget(account: AccountView): boolean {
  return takesBudget(account.providerId) && !account.allowanceReader && account.enabled !== false;
}

/** The selector a command search entry puts focus on once the sheet draws. */
export const budgetSheetField = (accountId: string) =>
  `[data-budget-amount="${CSS.escape(accountId)}"]`;

/** The row's menu item, naming the budget once one is set. */
export function budgetItem(accountId: string, budget: AccountBudget | undefined): RowMenuItem {
  return {
    id: "budget",
    label: m.settingsBudgetMenu(),
    detail: budget ? budgetWords(budget) : m.settingsBudgetMenuDetail(),
    onSelect: () => openBudgetSheet(accountId),
  };
}

export const BUDGET_PERIOD_WORDS: Record<BudgetPeriod, () => string> = {
  day: m.settingsBudgetDay,
  week: m.settingsBudgetWeek,
  month: m.settingsBudgetMonth,
};

/** A typed amount in dollars: a plain positive number with at most two decimals, else undefined. */
export function typedBudgetUsd(text: string): number | undefined {
  const typed = text.trim().replace(/^\$/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(typed)) return undefined;
  const usd = Number(typed);
  return usd > 0 && Number.isFinite(usd) ? usd : undefined;
}

/**
 * What the budget spent this period, beside the meter its reading draws,
 * or why there is no reading yet: nothing priced was recorded, so it is
 * never read as nothing spent.
 */
export function BudgetLine({
  budget,
  row,
  className,
}: {
  budget: AccountBudget;
  row: QuotaProviderView | undefined;
  className?: string;
}) {
  const reading = row?.budget;
  return (
    <span className={className} data-budget-line="">
      {reading
        ? [
            m.settingsBudgetLine({ spent: budgetSpentWords(reading) }),
            ...(reading.partial ? [m.settingsBudgetPartial()] : []),
          ].join(" · ")
        : m.settingsBudgetNoReading({ budget: budgetWords(budget) })}
    </span>
  );
}

export function BudgetSheet({
  account,
  save,
  refusal,
}: {
  account: { id: string; label: string; budget?: AccountBudget };
  save: (budget: AccountBudget | null) => Promise<unknown>;
  /** Why a budget cannot be saved yet, such as a model with no price; Save stays off. */
  refusal?: string;
}) {
  const [amount, setAmount] = useState(account.budget ? String(account.budget.usd) : "");
  const [period, setPeriod] = useState<BudgetPeriod>(account.budget?.period ?? "month");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const amountId = useId();
  const periodId = useId();

  const send = (budget: AccountBudget | null) => {
    setSaving(true);
    setError(null);
    save(budget).then(
      () => {
        setSaving(false);
        closeBudgetSheet();
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : m.settingsSaveFailed());
        setSaving(false);
      },
    );
  };

  return (
    <section
      className="fm-budget-sheet"
      data-budget-sheet={account.id}
      aria-label={m.settingsBudgetTitle({ account: account.label })}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        closeBudgetSheet();
      }}
    >
      <div className="fm-budget-title">{m.settingsBudgetTitle({ account: account.label })}</div>
      <p className="fm-budget-intro">{m.settingsBudgetIntro()}</p>
      {refusal && (
        <p className="fm-budget-refusal" role="status" data-budget-refusal="">
          {refusal}
        </p>
      )}
      <form
        className="fm-budget-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (refusal) return;
          const usd = typedBudgetUsd(amount);
          if (usd === undefined) {
            setWrong(true);
            setError(m.settingsBudgetAmountWrong());
            return;
          }
          send({ usd, period });
        }}
      >
        <div className="fm-budget-fields">
          <div className="fm-budget-field">
            <label htmlFor={amountId}>{m.settingsBudgetAmount()}</label>
            <Input
              id={amountId}
              data-budget-amount={account.id}
              inputMode="decimal"
              autoComplete="off"
              placeholder="$"
              value={amount}
              aria-invalid={wrong || undefined}
              onChange={(event) => {
                setAmount(event.target.value);
                setWrong(false);
                setError(null);
              }}
              disabled={Boolean(refusal)}
              autoFocus
            />
          </div>
          <div className="fm-budget-field">
            <label htmlFor={periodId}>{m.settingsBudgetPeriod()}</label>
            <select
              id={periodId}
              data-budget-period=""
              value={period}
              disabled={Boolean(refusal)}
              onChange={(event) => setPeriod(event.target.value as BudgetPeriod)}
            >
              {SPEND_PERIODS.map((each) => (
                <option key={each} value={each}>
                  {BUDGET_PERIOD_WORDS[each]()}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="fm-budget-hint">{m.settingsBudgetHint()}</p>
        <div className="fm-budget-acts">
          <Button
            variant="primary"
            size="sm"
            type="submit"
            off={Boolean(refusal)}
            pending={saving}
            data-budget-action="save"
          >
            {m.settingsBudgetSave()}
          </Button>
          {account.budget && (
            <Button
              variant="danger"
              size="sm"
              pending={saving}
              data-budget-action="remove"
              onClick={() => send(null)}
            >
              {m.settingsBudgetRemove()}
            </Button>
          )}
          <Button variant="ghost" size="sm" data-budget-action="cancel" onClick={closeBudgetSheet}>
            {m.settingsBudgetCancel()}
          </Button>
        </div>
      </form>
      <SettingError error={error} surface="budget" />
    </section>
  );
}
