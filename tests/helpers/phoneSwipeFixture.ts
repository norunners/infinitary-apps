import type { Core } from "@core/index";
import { keepPlanShown, planCritiqueOf, withPlanCritique } from "@core/orchestrator/planCritiques";
import { seedTask } from "@core/tasks/seedTask";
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

/**
 * INF-11143: five real cards in stack order for the deck-order steps of the `cards-swipe` journey part. The second
 * carries a diagram, which a tap opens full screen. Each throws right to its one main choice.
 */
export async function seedSwipeDeckOrderFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const titles = {
    first: "Log the tide reading",
    diagram: "Check the mooring plan",
    third: "Book the crane slot",
    fourth: "Restock the safety kit",
    last: "Sign the visitor log",
  };
  const diagram = `<figure><svg viewBox="0 0 750 120" width="100%" role="img" aria-label="Mooring plan in three berths"><rect x="20" y="30" width="200" height="60" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/><text x="120" y="66" text-anchor="middle" fill="var(--fg-1)">Berth A</text><rect x="275" y="30" width="200" height="60" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/><text x="375" y="66" text-anchor="middle" fill="var(--fg-1)">Berth B</text><rect x="530" y="30" width="200" height="60" rx="8" fill="var(--accent-dim)" stroke="var(--accent)"/><text x="630" y="66" text-anchor="middle" fill="var(--fg-1)">Berth C</text></svg><figcaption>The three berths</figcaption></figure>`;
  const cards = core.services.supervisor;
  const ids = new Map<string, string>();
  const add = (id: string, title: string, body: string, action: { id: string; label: string }) =>
    ids.set(
      id,
      cards.addFirstmateCard({
        id,
        title,
        body,
        actions: [
          { id: "not-now", label: "Not now", declines: true },
          { ...action, default: true },
        ],
      }),
    );
  add("order-first", titles.first, "<p>The noon tide reading is ready to log.</p>", {
    id: "log",
    label: "Log reading",
  });
  add("order-diagram", titles.diagram, `<p>The visiting yacht moves to berth C.</p>${diagram}`, {
    id: "confirm-plan",
    label: "Confirm plan",
  });
  add("order-third", titles.third, "<p>The crane is free on Thursday morning.</p>", {
    id: "book",
    label: "Book slot",
  });
  add("order-fourth", titles.fourth, "<p>Two flares and the first aid kit are low.</p>", {
    id: "restock",
    label: "Restock",
  });
  add("order-last", titles.last, "<p>The visiting yacht's crew signed in at the gate.</p>", {
    id: "sign",
    label: "Sign log",
  });
  seededCardIds.set(core, ids);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return { ...titles, diagramLabel: "Mooring plan in three berths" };
}

/** The held-deck steps' cards, in stack order: the card changed on the computer first, the menu card last. */
const heldDeck = {
  first: {
    id: "held-first",
    title: "Lock the fuel dock",
    body: "<p>The fuel dock closes at dusk tonight.</p>",
  },
  middle: {
    id: "held-middle",
    title: "Post the tide board",
    body: "<p>Tomorrow's tides are ready for the board.</p>",
  },
  menu: {
    id: "held-menu",
    title: "Plan the harbour clean-up",
    body: "<p>The clean-up crew can start on Saturday.</p>",
  },
  arrival: {
    id: "held-arrival",
    title: "Answer the pilot's call",
    body: "<p>The pilot asks for a berth.</p>",
  },
};

const lock = (core: Core, body: string) =>
  core.services.supervisor.addFirstmateCard({
    id: heldDeck.first.id,
    title: heldDeck.first.title,
    body,
    actions: [
      { id: "not-now", label: "Not now", declines: true },
      { id: "lock", label: "Lock dock", default: true },
    ],
  });

/**
 * INF-11143's held-deck steps of the `cards-swipe` journey part: three cards in stack order, the last with a menu of
 * two other choices, so a left throw parks it while a card arrives.
 */
export async function seedSwipeHeldDeckFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const cards = core.services.supervisor;
  const ids = new Map<string, string>();
  ids.set(heldDeck.first.id, lock(core, heldDeck.first.body));
  ids.set(
    heldDeck.middle.id,
    cards.addFirstmateCard({
      id: heldDeck.middle.id,
      title: heldDeck.middle.title,
      body: heldDeck.middle.body,
      actions: [
        { id: "not-now", label: "Not now", declines: true },
        { id: "post", label: "Post board", default: true },
      ],
    }),
  );
  ids.set(
    heldDeck.menu.id,
    cards.addFirstmateCard({
      id: heldDeck.menu.id,
      title: heldDeck.menu.title,
      body: heldDeck.menu.body,
      actions: [
        { id: "abandon", label: "Abandon", declines: true },
        { id: "defer", label: "Save and defer" },
        { id: "approve", label: "Approve and build", default: true },
      ],
    }),
  );
  seededCardIds.set(core, ids);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return {
    first: heldDeck.first.title,
    middle: heldDeck.middle.title,
    menu: heldDeck.menu.title,
    arrival: heldDeck.arrival.title,
  };
}

/** A new card, with no mark to come forward, arrives at the end of the stack while the phone's deck is held. */
function raiseHeldDeckArrival(core: Core): Record<string, string> {
  const cards = core.services.supervisor;
  const id = cards.addFirstmateCard({
    id: heldDeck.arrival.id,
    title: heldDeck.arrival.title,
    body: heldDeck.arrival.body,
    actions: [
      { id: "not-now", label: "Not now", declines: true },
      { id: "answer", label: "Answer", default: true },
    ],
  });
  seededCardIds.get(core)?.set(heldDeck.arrival.id, id);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return { arrival: heldDeck.arrival.title };
}

/** The first card's body changes on the computer, in place under its id, while the phone holds its thrown choice. */
function changeHeldDeckFirst(core: Core): Record<string, string> {
  lock(core, "<p>The fuel dock closes at noon tomorrow instead.</p>");
  core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  core.services.supervisor.cards.flushBroadcast();
  return { changed: heldDeck.first.title };
}

const planner = {
  id: "phone-planner",
  cardId: "swipe-plan",
  title: "Plan: post the tide board each morning",
  body: "<p>The plan posts the next day's tides on the harbour board every morning at six.</p>",
  behind: {
    id: "swipe-plan-behind",
    title: "Moor the visiting ketch",
    body: "<p>A visiting ketch asks for a mooring tonight.</p>",
  },
};

/**
 * A planning task's ready plan card, which the computer gives Critique just before Approve and build (#426, "Critique
 * on plan cards"), raised through the same steps a planner's emit takes, with a card behind it: a tap that took the
 * plan off the deck would bring that card up, while the Mac's redraw of the Critique line alone cannot.
 */
export async function seedSwipePlanFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const tasks = core.services.tasks;
  seedTask(tasks, {
    id: planner.id,
    title: "Plan the tide board",
    status: "idle",
    shape: { kind: "plan", kind_source: "classifier:test", deliverable: "answer" },
  });
  const declared = {
    id: planner.cardId,
    title: planner.title,
    body: planner.body,
    actions: [
      { id: "abandon", label: "Abandon", declines: true as const },
      { id: "approve", label: "Approve and build", default: true },
    ],
  };
  const cards = core.services.supervisor.cards;
  const id = cards.emitCrewmateCard(
    planner.id,
    withPlanCritique(tasks, planner.id, declared, declared),
    "Plan the tide board",
    "Opus 5.5",
    "on Mac mini",
  );
  keepPlanShown(tasks, planner.id, id, declared);
  const behind = core.services.supervisor.addFirstmateCard({
    ...planner.behind,
    actions: [
      { id: "not-now", label: "Not now", declines: true },
      { id: "moor", label: "Moor her", default: true },
    ],
  });
  seededCardIds.set(
    core,
    new Map([
      [planner.cardId, id],
      [planner.behind.id, behind],
    ]),
  );
  cards.closeOut({ kind: "crewmate", taskId: planner.id }, "idle");
  cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.flushBroadcast();
  return { plan: planner.title, behind: planner.behind.title };
}

/** The planner's critique as the computer recorded it: its state once a Critique press arrived, else none. */
function swipePlanCritique(core: Core): { critique: string | null } {
  return { critique: planCritiqueOf(core.services.tasks.get(planner.id))?.run?.state ?? null };
}

/**
 * Handles `POST swipe-decide-fixture`, `POST swipe-deck-order-fixture`, `POST swipe-held-deck-fixture`,
 * `POST swipe-held-arrival`, `POST swipe-held-change`, `POST swipe-plan-fixture`, `GET swipe-plan-critique` and
 * `GET swipe-decide-state` for the `cards-swipe` journey part.
 */
export async function phoneSwipeCommand(core: Core, route: string): Promise<unknown> {
  if (route === "POST swipe-decide-fixture") {
    return await seedSwipeDecideFixture(core);
  }
  if (route === "POST swipe-deck-order-fixture") {
    return await seedSwipeDeckOrderFixture(core);
  }
  if (route === "POST swipe-held-deck-fixture") {
    return await seedSwipeHeldDeckFixture(core);
  }
  if (route === "POST swipe-held-arrival") return raiseHeldDeckArrival(core);
  if (route === "POST swipe-held-change") return changeHeldDeckFirst(core);
  if (route === "POST swipe-plan-fixture") return await seedSwipePlanFixture(core);
  if (route === "GET swipe-plan-critique") return swipePlanCritique(core);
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
