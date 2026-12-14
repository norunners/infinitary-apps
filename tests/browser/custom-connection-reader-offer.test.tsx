import type { AccountView } from "@shared/accounts";
import type { Card } from "@shared/cards";
import type { CustomApiConnectInput, CustomApiView } from "@shared/customApi";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { button } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * INF-8894's approved plan, part 3, extended to custom connections with a
 * token command (INF-9086; docs/quota.md, "Offering a reader"): a crewmate's
 * card opens that connection's Edit dialog with its Allowance reader field
 * filled in, and only the person's Save sets the reader.
 *
 * Bounded check: every sequence of up to two other presses (edit, cancel,
 * escape = 12 sequences), each started from the card's button again, leaves
 * the connection unsaved before Save sets it.
 */

const COMMAND = '/bin/sh "$HOME/Library/Application Support/infinitary/kept/hub-reader.sh"';

const CUSTOM_ACCOUNT: AccountView = {
  id: "acct_custom_hub",
  providerId: "fm-custom-0123456789abcdef",
  kind: "api_key",
  label: "Team hub",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: Date.now() - 86_400_000,
};

const CUSTOM_SAVED: CustomApiView = {
  accountId: CUSTOM_ACCOUNT.id,
  label: "Team hub",
  baseUrl: "https://hub.example.test/v1",
  mode: "public",
  protocol: "openai-completions",
  keyPresent: false,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  tokenCommand: { command: "~/bin/company-token", refreshSeconds: 300 },
  models: [{ id: "hub-model", context: 200_000, output: 4096, checked: true, state: "checked" }],
};

const CARD: Card = {
  id: "card-custom-hub-reader",
  status: "ready",
  author: "crewmate",
  priority: 10,
  title: "Team hub reports 62% of its weekly allowance left", // i18n-exempt: test data
  meta: "crewmate",
  body: "<p>The reader read one weekly window, 62% left.</p>", // i18n-exempt: test data
  actions: [{ id: "review", label: "Review the reader", default: true }], // i18n-exempt: test data
  createdAt: 0,
};

const customReaderField = () => document.querySelector<HTMLInputElement>("[data-custom-reader]");
const customApproval = () =>
  document.querySelector<HTMLElement>("[data-custom-reader-approval] pre");
const customDialog = () => document.querySelector<HTMLElement>(".fm-custom-dialog");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const CUSTOM_PRESSES = {
  edit: () => {
    const input = customReaderField();
    if (!input) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      `${input.value} --team platform`,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  },
  cancel: () => {
    const cancel = [...(customDialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
      (b) => b.innerText.trim() === "Cancel",
    );
    cancel?.click();
  },
  escape: () =>
    customDialog()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
} as const;
type CustomPress = keyof typeof CUSTOM_PRESSES;

function customSequences(length: number): CustomPress[][] {
  if (length === 0) return [[]];
  const names = Object.keys(CUSTOM_PRESSES) as CustomPress[];
  return customSequences(length - 1).flatMap((rest) => names.map((name) => [...rest, name]));
}

test("a crewmate's card opens a custom connection's Edit dialog filled in, and only Save sets the reader", async () => {
  let connectedReader: string | undefined;
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:accounts:list", [CUSTOM_ACCOUNT]);
  bridge.answer("inf:accounts:custom:list", [CUSTOM_SAVED]);
  bridge.answer("inf:accounts:custom:file", { path: null, connections: [] });
  bridge.answer("inf:accounts:custom:profiles", []);
  bridge.answer("inf:accounts:custom:address", {
    destination: CUSTOM_SAVED.baseUrl,
    network: "public",
  });
  bridge.answer("inf:accounts:custom:connect", (input: CustomApiConnectInput) => {
    connectedReader = input.allowanceReader;
    return {
      view: {
        ...CUSTOM_SAVED,
        accountId: undefined,
        draftId: "draft-hub-1",
        allowanceReader: input.allowanceReader,
      },
      listed: [{ id: "hub-model", context: 200_000, output: 4096 }],
    };
  });
  bridge.answer("inf:accounts:custom:save", () => ({
    ...CUSTOM_SAVED,
    allowanceReader: connectedReader,
  }));
  bridge.answer("inf:accounts:custom:cancel", { ok: true });
  bridge.answer("inf:quota:snapshot", {
    generatedAt: new Date().toISOString(),
    fetchedAt: Date.now(),
    providers: [],
  });
  bridge.answer("inf:quota:opened", null);
  bridge.answer("inf:cards:act", {
    effect: {
      kind: "open",
      target: "subscriptions",
      item: `reader:${CUSTOM_ACCOUNT.id}`,
      readerCommand: COMMAND,
    },
  });
  await openSize();
  await openWindow(bridge);

  // Each press draws a fresh form (its key counts the fill), and React runs
  // the dialog's focus effects in a later task than the commit that draws
  // the field filled in. The press has landed only once that fresh field
  // holds focus; a read or a press in between sees focus where it was before.
  const pressCard = async () => {
    const before = customReaderField();
    useShellStore.setState({ cards: [CARD], cardIndex: 0 });
    await useShellStore.getState().actOnCard(CARD.id, "review");
    await expect
      .poll(() => (customReaderField() === before ? undefined : customReaderField()?.value))
      .toBe(COMMAND);
    await expect.poll(() => document.activeElement).toBe(customReaderField());
  };

  // Section: the card's button opens Intelligence and the custom connection's Edit
  // dialog with the Allowance reader field filled in and focused; nothing is saved.
  await pressCard();
  await expect
    .element(page.getByRole("tab", { name: "Intelligence", exact: true, selected: true }))
    .toBeVisible();
  expect(document.activeElement).toBe(customReaderField());
  expect(customApproval()?.textContent).toBe(COMMAND);
  expect(bridge.requests("inf:accounts:custom:save")).toEqual([]);

  // Section: bounded check over every sequence of up to two other presses (12 runs)
  // leaves the custom connection unsaved.
  let tried = 0;
  for (const length of [1, 2])
    for (const run of customSequences(length)) {
      await pressCard();
      for (const press of run) {
        CUSTOM_PRESSES[press]();
        await settle();
      }
      tried += 1;
      expect(bridge.requests("inf:accounts:custom:save"), run.join(" ")).toEqual([]);
    }
  expect(tried).toBe(3 + 9);

  // Section: Save sends the crewmate's reader command and closes the dialog.
  await pressCard();
  const dialog = customDialog();
  expect(dialog).toBeTruthy();
  await userEvent.click(button(dialog as HTMLElement, "Save"));
  await expect.poll(customDialog).toBeNull();
  expect(connectedReader).toBe(COMMAND);
  expect(bridge.requests("inf:accounts:custom:save")).toHaveLength(1);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
}, 120_000);
