import type { AccountBudget } from "@shared/budget";
import type { CustomApiConnectInput, CustomApiView } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CustomApiForm } from "../../src/renderer/src/accounts/CustomApiForm";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";

/**
 * A custom connection's spending budget in its Edit form (docs/custom-api.md,
 * "A spending budget"; INF-9941's plan, part 2): a budget needs a price or
 * Free on every model, so Edit names a model with neither before anything
 * saves, and otherwise saves the connection, then its budget. The budget's
 * fields are typed into and Save is pressed from the keyboard.
 */

/** A team gateway saved here with an API key, its one model checked and with no price. */
const GATEWAY: CustomApiView = {
  accountId: "acct_team_gateway",
  label: "Team gateway",
  baseUrl: "https://gateway.example.test/v1",
  mode: "public",
  protocol: "openai-completions",
  keyPresent: true,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [
    {
      id: "gateway-model",
      context: 200_000,
      output: 4096,
      checked: true,
      state: "checked",
      unpriced: true,
    },
  ],
};

/** Edit on `original`, typing a budget of $10 a day and pressing Save; what was sent. */
async function editWithBudget(original: CustomApiView) {
  const bridge = fakeBridge({
    "inf:accounts:custom:profiles": [],
    "inf:accounts:custom:address": { destination: original.baseUrl, network: "public" },
    "inf:accounts:custom:connect": (_input: CustomApiConnectInput) => ({
      view: { ...original, accountId: undefined, draftId: "draft-gateway-1" },
    }),
    "inf:accounts:custom:save": () => original,
    "inf:accounts:custom:cancel": { ok: true },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const budgets: (AccountBudget | null)[] = [];
  let closed = false;
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <CustomApiForm
      original={original}
      budget={{
        current: undefined,
        save: async (budget) => {
          budgets.push(budget);
        },
      }}
      onClose={() => {
        closed = true;
        root.render(null);
      }}
    />,
  );
  const field = await shown("[data-custom-budget] input");
  (field as HTMLInputElement).focus();
  await userEvent.keyboard("10");
  await userEvent.keyboard("{Tab}");
  await userEvent.selectOptions(document.activeElement as HTMLSelectElement, "day");
  const save = page.getByRole("button", { name: m.accountsCustomApiSave(), exact: true });
  (save.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  return {
    bridge,
    budgets,
    closed: () => closed,
    done: () => {
      if (!closed) root.unmount();
      mount.remove();
    },
  };
}

test("a custom connection's Edit names a model with no price and saves neither the connection nor a budget", async () => {
  const edit = await editWithBudget(GATEWAY);
  try {
    await expect
      .poll(() => document.querySelector('[data-custom-error="budget"]')?.textContent)
      .toBe(m.settingsBudgetNeedsPrices({ models: "gateway-model" }));
    expect(edit.bridge.requests("inf:accounts:custom:save")).toEqual([]);
    expect(edit.budgets).toEqual([]);
  } finally {
    edit.done();
  }
});

test("a custom connection's Edit saves the connection, then its budget, once every model has a price", async () => {
  const pricedGateway: CustomApiView = {
    ...GATEWAY,
    models: GATEWAY.models.map(({ unpriced: _unpriced, ...model }) => ({
      ...model,
      cost: { input: 3, output: 15 },
    })),
  };
  const edit = await editWithBudget(pricedGateway);
  try {
    await expect.poll(edit.closed).toBe(true);
    expect(edit.bridge.requests("inf:accounts:custom:save")).toHaveLength(1);
    expect(edit.budgets).toEqual([{ usd: 10, period: "day" }]);
  } finally {
    edit.done();
  }
});
