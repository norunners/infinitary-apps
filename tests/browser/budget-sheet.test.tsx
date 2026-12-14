import type { AccountView } from "@shared/accounts";
import type { AccountBudget } from "@shared/budget";
import * as m from "@shared/i18n/messages.generated";
import type { QuotaSnapshotView } from "@shared/quota";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A spending budget (docs/quota.md, "A spending budget"; INF-9941's plan,
 * part 2, from an outside request to have a pay-per-use connection share
 * routed work with its spending visible): command search and the row's menu
 * open the sheet on a pay-per-use account, which saves US dollars per day,
 * week or month, and the row then says what it spent of the budget. Each
 * step is taken from the keyboard.
 */

const OPENROUTER: AccountView = {
  id: "acct_openrouter",
  providerId: "openrouter",
  kind: "api_key",
  label: "OpenRouter",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: Date.now() - 86_400_000,
};

const amount = () =>
  document.querySelector<HTMLInputElement>(`[data-budget-amount="${OPENROUTER.id}"]`);
const sheet = () => document.querySelector<HTMLElement>(`[data-budget-sheet="${OPENROUTER.id}"]`);
const focusedAction = () => document.activeElement?.getAttribute("data-budget-action");

/** The snapshot once the budget reads: $4.20 of $25 spent this week. */
function readSnapshot(budget: AccountBudget | undefined): QuotaSnapshotView {
  const now = Date.now();
  return {
    generatedAt: new Date(now).toISOString(),
    fetchedAt: now,
    providers: budget
      ? [
          {
            provider: "openrouter",
            label: "OpenRouter",
            accountId: OPENROUTER.id,
            accountLabel: OPENROUTER.label,
            status: "ok",
            stale: false,
            measuredAt: now,
            windows: [
              {
                id: "budget",
                label: m.settingsBudgetWindow(),
                percentRemaining: 83.2,
                resetsAtMs: now + 3 * 86_400_000,
              },
            ],
            budget: { ...budget, spent: 4.2, partial: false },
          },
        ]
      : [],
  };
}

test("an OpenRouter row's spending budget is set from command search, shown on the row and opened again from its menu", async () => {
  let saved: AccountBudget | undefined;
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:accounts:list", () => [
    { ...OPENROUTER, ...(saved ? { budget: saved } : {}) },
  ]);
  bridge.answer("inf:accounts:custom:list", []);
  bridge.answer("inf:quota:snapshot", () => readSnapshot(saved));
  bridge.answer("inf:quota:opened", null);
  bridge.answer("inf:accounts:budget", (_accountId: string, budget: AccountBudget | null) => {
    saved = budget ?? undefined;
    bridge.push("inf:quota", readSnapshot(saved));
    return { ok: true };
  });
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));
  await shown(`[data-account-row="${OPENROUTER.id}"]`);

  // Section: command search finds the sheet by a word a person would type,
  // and opens it with focus on the amount.
  bridge.push("inf:keyboard:command", { command: "commands.search" });
  await userEvent.keyboard("budget");
  const entry = () => document.querySelector<HTMLElement>('[data-command="allowance.budget"]');
  await expect.poll(entry).not.toBeNull();
  expect(entry()?.textContent).toContain(m.commandAllowanceBudget());
  for (let step = 0; step < 20 && entry()?.getAttribute("aria-selected") !== "true"; step++)
    await userEvent.keyboard("{ArrowDown}");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.activeElement === amount() && amount() !== null).toBe(true);

  // Section: an amount that is not dollars is refused with words, and nothing is sent.
  await userEvent.keyboard("ten");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => sheet()?.textContent?.includes(m.settingsBudgetAmountWrong())).toBe(true);
  expect(bridge.requests("inf:accounts:budget")).toEqual([]);

  // Section: 25 a week is saved, and the row says what it spent of it.
  await userEvent.clear(amount() as HTMLInputElement);
  await userEvent.keyboard("25");
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement?.hasAttribute("data-budget-period")).toBe(true);
  await userEvent.selectOptions(document.activeElement as HTMLSelectElement, "week");
  await userEvent.keyboard("{Tab}");
  expect(focusedAction()).toBe("save");
  await userEvent.keyboard("{Enter}");
  await expect.poll(sheet).toBeNull();
  expect(bridge.requests("inf:accounts:budget")).toEqual([
    [OPENROUTER.id, { usd: 25, period: "week" }],
  ]);
  const line = () =>
    document.querySelector(`[data-account-row="${OPENROUTER.id}"] [data-budget-line]`)?.textContent;
  await expect.poll(line).toBe(
    m.settingsBudgetLine({
      spent: m.settingsBudgetSpentWeek({ spent: "$4.20", amount: "$25" }),
    }),
  );

  // Section: the row's menu, walked with keys, opens the sheet on the saved
  // budget, and Escape closes it with nothing sent.
  const actions = page.getByRole("button", {
    name: m.settingsSubscriptionsRowActions({ account: OPENROUTER.label }),
    exact: true,
  });
  (actions.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  const item = () => document.querySelector<HTMLElement>('[data-menu-item="budget"]');
  await expect.poll(item).not.toBeNull();
  expect(item()?.textContent).toContain(m.settingsBudgetPerWeek({ amount: "$25" }));
  for (let step = 0; step < 20 && document.activeElement !== item(); step++)
    await userEvent.keyboard("{ArrowDown}");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.activeElement === amount() && amount() !== null).toBe(true);
  expect(amount()?.value).toBe("25");
  await userEvent.keyboard("{Escape}");
  await expect.poll(sheet).toBeNull();
  expect(bridge.requests("inf:accounts:budget")).toHaveLength(1);
});
