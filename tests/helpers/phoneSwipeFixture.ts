import type { Core } from "@core/index";
import { clearPhoneCards } from "./phoneCrewCards";

const seededCardIds = new WeakMap<Core, Map<string, string>>();

/** INF-9611: seeds six real cards for the `cards-swipe` phone journey part. */
export async function seedSwipeDecideFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const directTitle = "Confirm the harbour notice";
  const menuTitle = "Approve the morning schedule";
  const redTitle = "Clean up the test buoy";
  const onMacTitle = "Renew the harbour sign-in";
  const questionTitle = "Pick the beacon interval";
  const noteTitle = "The harbour forecast arrived";

  const cards = core.services.supervisor;
  const ids = new Map<string, string>();
  ids.set(
    "swipe-direct",
    cards.addFirstmateCard({
      id: "swipe-direct",
      title: directTitle,
      body: "<p>The morning notice is ready to post for the harbour crew.</p>",
      actions: [
        { id: "not-now", label: "Not now", declines: true },
        { id: "send-notice", label: "Send notice", default: true },
      ],
    }),
  );
  ids.set(
    "swipe-menu",
    cards.addFirstmateCard({
      id: "swipe-menu",
      title: menuTitle,
      body: "<p>The morning schedule drops the weather line and folds finished tasks.</p>",
      actions: [
        { id: "abandon", label: "Abandon", declines: true },
        { id: "defer", label: "Save and defer" },
        { id: "approve", label: "Approve and build", default: true },
      ],
    }),
  );
  ids.set(
    "swipe-red",
    cards.addFirstmateCard({
      id: "swipe-red",
      title: redTitle,
      body: "<p>The test buoy finished its run and can be removed from the channel.</p>",
      actions: [
        { id: "discard", label: "Discard", declines: true, danger: true },
        { id: "keep-buoy", label: "Keep buoy", default: true },
      ],
    }),
  );
  ids.set(
    "swipe-onmac",
    cards.addFirstmateCard({
      id: "swipe-onmac",
      title: onMacTitle,
      body: "<p>Sign in again on your computer so checks can continue.</p>",
      actions: [
        { id: "later", label: "Not now", declines: true },
        {
          id: "open-settings",
          label: "Open Settings",
          default: true,
          effect: { kind: "open", target: "settings" },
        },
      ],
    }),
  );
  ids.set(
    "swipe-question",
    cards.addFirstmateCard({
      id: "swipe-question",
      title: questionTitle,
      body: `<p>Choose how often the harbour beacon reports.</p>
      <fieldset data-inf-options-only><legend>Interval</legend>
      <label><input type="radio" required name="interval" value="short"> Every 15 minutes</label>
      <label><input type="radio" required name="interval" value="long"> Every hour</label></fieldset>`,
      actions: [{ id: "apply-interval", label: "Apply interval", default: true }],
    }),
  );
  ids.set(
    "swipe-note",
    cards.addFirstmateCard({
      id: "swipe-note",
      title: noteTitle,
      body: "<p>Light winds and clear visibility through noon.</p>",
      actions: [],
    }),
  );
  seededCardIds.set(core, ids);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();

  return {
    direct: directTitle,
    menu: menuTitle,
    red: redTitle,
    onMac: onMacTitle,
    question: questionTitle,
    note: noteTitle,
  };
}

/** Handles `POST swipe-decide-fixture` and `GET swipe-decide-state` for the `cards-swipe` journey part. */
export async function phoneSwipeCommand(core: Core, route: string): Promise<unknown> {
  if (route === "POST swipe-decide-fixture") {
    return await seedSwipeDecideFixture(core);
  }
  if (route === "GET swipe-decide-state") {
    const cards = core.services.supervisor.cards;
    const ids = seededCardIds.get(core) ?? new Map<string, string>();
    const toLogical = new Map<string, string>();
    for (const [logical, actual] of ids) toLogical.set(actual, logical);
    const open = cards.snapshot();
    const openIds = open.filter((c) => !c.minimized).map((c) => toLogical.get(c.id) ?? c.id);
    const minimizedIds = open.filter((c) => c.minimized).map((c) => toLogical.get(c.id) ?? c.id);
    const pastActions: Record<string, { how: string; actionId: string | null }> = {};
    for (const [logical, actual] of ids) {
      const past = cards.past(actual);
      if (past?.ending) {
        pastActions[logical] = {
          how: past.ending.how,
          actionId: "actionId" in past.ending ? (past.ending.actionId ?? null) : null,
        };
      }
    }
    return { openIds, minimizedIds, pastActions };
  }
  return undefined;
}
