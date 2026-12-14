import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { shown } from "./devicesTab";
import { account, openIntelligence, question } from "./oneActiveHome";

// Intent: the same plan's keys (docs/keyboard.md): a question asked again about another account
// moves focus to its Make; a question whose account stops qualifying is answered and does not
// come back when it qualifies again; a refused switch leaves the question closed and lights nothing,
// so a later switch made elsewhere leaves focus where the person is.
// Fixture: three Antigravity accounts, Personal in use.
test("the question lives only as long as its moment", async () => {
  const { bridge, pinElsewhere } = await openIntelligence(
    [
      account("acct_agy_personal", "Personal", true, 1_700_000_000_000),
      account("acct_agy_work", "Work", false, 1_700_000_000_100),
      account("acct_agy_spare", "Spare", false, 1_700_000_000_200),
    ],
    true,
  );
  await shown('[data-account-row="acct_agy_spare"]');
  const workStop = page.getByRole("button", { name: "Work, not active", exact: true });
  const spareStop = page.getByRole("button", { name: "Spare, not active", exact: true });

  await userEvent.click(workStop);
  await expect.element(page.getByRole("button", { name: "Make Work active" })).toHaveFocus();
  (spareStop.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: "Make Spare active" })).toHaveFocus();

  // Pausing Spare from its menu answers the question; unpausing it does not ask again.
  await userEvent.click(page.getByRole("button", { name: "Spare actions", exact: true }));
  const paused = page.getByRole("menuitemcheckbox", { name: /Paused/ });
  await userEvent.click(paused);
  await expect.poll(question).toBeNull();
  await userEvent.click(paused);
  await expect
    .poll(() => bridge.requests("inf:accounts:set-enabled"))
    .toEqual([
      ["acct_agy_spare", false],
      ["acct_agy_spare", true],
    ]);
  await expect.element(spareStop).toBeVisible();
  expect(question()).toBeNull();
  await userEvent.keyboard("{Escape}");

  // A refused switch closes the question and leaves Personal lit.
  await userEvent.click(workStop);
  await userEvent.click(page.getByRole("button", { name: "Make Work active" }));
  await expect.poll(() => bridge.requests("inf:accounts:pin")).toHaveLength(1);
  await shown('[data-account-error="acct_agy_work"]');
  expect(question()).toBeNull();
  expect(
    document
      .querySelector("[data-one-active-stop][data-lit]")
      ?.getAttribute("data-one-active-stop"),
  ).toBe("acct_agy_personal");

  pinElsewhere("acct_agy_work");
  await userEvent.click(page.getByRole("button", { name: "Spare actions", exact: true }));
  await userEvent.click(paused);
  await expect
    .poll(() =>
      document
        .querySelector("[data-one-active-stop][data-lit]")
        ?.getAttribute("data-one-active-stop"),
    )
    .toBe("acct_agy_work");
  expect(document.activeElement?.getAttribute("data-one-active-stop")).toBeNull();
});
