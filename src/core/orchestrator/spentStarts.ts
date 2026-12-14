import { budgetSpentWords } from "@shared/budgetWords";
import { escapeHtml } from "@shared/cardBodyMarkup";
import type { CardAction } from "@shared/cards";
import { HERE } from "@shared/deviceNames";
import { formatDateTime, formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { levelName, levelWord } from "@shared/levelWords";
import { SLOTS, type Slot } from "@shared/modelSlots";
import { catalogEntry } from "@shared/providers";
import { formatResetText } from "@shared/quota";
import type { WorkShape } from "@shared/routingPolicy";
import {
  SPENT_START_CARD_PREFIX,
  SPENT_START_WAIT,
  type SpentStartView,
} from "@shared/spentStartAnswer";
import type { PreparedRouteOptions, RouteResult, Router } from "../routing/router";
import type { SpentAllowance } from "../routing/spentAllowance";
import { LOCAL_MACHINE_ID } from "../session/session";
import { closedIn } from "../tasks/taskCloses";
import type { CrewCore } from "./crewCore";
import type { WakeKeyedTask } from "./wakes";

/** The host operation of the card's buttons: `<device>|<level>|<model>`, an empty model for Wait. */
export const SPENT_START_OP = "spent-start-answer";

/** Where a start ran into a spent allowance, which level found nothing, and what was spent. */
export type SpentStartFacts = {
  /** The computer the task runs on; `LOCAL_MACHINE_ID` for this Mac. */
  deviceId: string;
  /** That computer as a sentence names it: "Mac mini", "This computer". */
  who: string;
  /** That computer as the card names it, in the language the app speaks. */
  where: string;
  bucket: Slot;
  spent: SpentAllowance;
};

/**
 * A start that found no model because the allowance at its level is spent
 * where it runs (docs/routing.md, "A start a spent allowance stops"): its
 * message names what is spent, when it resets and which models signed in
 * there have room, in place of the advice to sign in, which fits only a
 * computer holding no sign-in that can take the work.
 */
export class SpentStart extends Error {
  constructor(readonly facts: SpentStartFacts) {
    super(spentStartWords(facts));
  }
}

function providerNames(spent: SpentAllowance): string {
  return spent.providers
    .map((provider) => catalogEntry(provider)?.name ?? spent.names?.[provider] ?? provider)
    .join(" and ");
}

/** A start's failure, served to the first mate's model as every refusal `CrewStarts.startTask` throws is. */
function spentStartWords(facts: SpentStartFacts): string {
  const { spent } = facts;
  const resets =
    spent.resetsAt === undefined ? "" : `; it ${formatResetText(spent.resetsAt, Date.now())}`;
  // i18n-exempt: served to the first mate's model
  const room =
    spent.room.length > 0
      ? `Signed in there with room: ${spent.room.map((model) => model.label).join(", ")}.`
      : "No other model signed in there has room.";
  // i18n-exempt: served to the first mate's model
  const budgets = Object.entries(spent.budgets ?? {})
    .map(
      ([provider, budget]) =>
        ` ${catalogEntry(provider)?.name ?? spent.names?.[provider] ?? provider}'s allowance is its spending budget of ${budget.usd} US dollars a ${budget.period}, spent until the ${budget.period} ends.`,
    )
    .join("");
  // i18n-exempt: served to the first mate's model
  return `${facts.who}'s ${providerNames(spent)} allowance for ${levelName(facts.bucket)} tasks is spent${resets}.${budgets} ${room}`;
}

/** The typed failure for a start whose route a spent allowance left empty, or undefined for any other cause. */
export function spentStartError(
  routed: RouteResult,
  deviceId: string,
  who: string,
  where: string,
): SpentStart | undefined {
  if (routed.choice || !routed.spent) return undefined;
  return new SpentStart({ deviceId, who, where, bucket: routed.bucket, spent: routed.spent });
}

/**
 * Why a start on this Mac found no model: a spent allowance names itself
 * (`SpentStart`); otherwise the captain checks the accounts.
 */
export function noModelHere(routed: RouteResult): Error {
  return (
    spentStartError(routed, LOCAL_MACHINE_ID, HERE.This, m.cardSpentStartHere()) ??
    new Error(
      "No signed-in model can take this task now. Check your accounts and their allowance in Settings → Intelligence.",
    )
  );
}

/**
 * Why a start on a computer that runs work found no model among its own
 * sign-ins: a spent allowance names itself; otherwise that computer holds no
 * sign-in that can take it, and the captain signs one in there.
 */
// i18n-exempt: the fallback name for a computer that starts.ts gives its other start failures
export function noModelThere(routed: RouteResult, deviceId: string, who = "That computer"): Error {
  return (
    spentStartError(routed, deviceId, who, who) ??
    new Error(
      `${who} has no subscription of its own that can take this task now. Sign it in to one in Settings → Intelligence.`,
    )
  );
}

/** The spent allowance a failed start ran into, whether thrown as it is or carried as a `StartFailure`'s cause. */
export function spentStartOf(caught: unknown): SpentStartFacts | undefined {
  if (caught instanceof SpentStart) return caught.facts;
  const cause = caught instanceof Error ? caught.cause : undefined;
  return cause instanceof SpentStart ? cause.facts : undefined;
}

/**
 * The routing decision for a start, holding the captain's answer on the
 * spent-start card (docs/routing.md, "A start a spent allowance stops"):
 * when the level found nothing because an allowance there is spent and the
 * captain chose a model for that computer and level, the start takes that
 * model if it is served with room, so no start fails first. One decision
 * is recorded, the one the start runs on. A premium ask or an escalation
 * keeps its own route: it waits for its level's reset (`reasoning-wait`)
 * and never starts at a lower level the captain chose for other work. So
 * does work that names a model: it waits for that model, and a pin to the
 * captain's model would read as the named one served (`RouteResult.named`).
 */
export function decideHeld(
  router: Router,
  taskId: string,
  prompt: string,
  shape: WorkShape,
  options: PreparedRouteOptions,
  held: (bucket: Slot) => string | undefined,
): RouteResult {
  const waits =
    shape.premium_ask === true ||
    shape.escalation !== undefined ||
    shape.override_model_id !== undefined;
  // With no answer held there, the start routes exactly as it would without one.
  if (waits || !SLOTS.some((slot) => held(slot)))
    return router.decide(taskId, prompt, shape, options);
  const usual = router.preview(prompt, shape, { ...options, taskId });
  const model = usual.result.choice || !usual.result.spent ? undefined : held(usual.result.bucket);
  if (model) {
    const pinned = router.preview(
      prompt,
      { ...shape, override_model_id: model },
      { ...options, taskId },
    );
    if (pinned.result.choice) return router.commit(taskId, pinned);
  }
  return router.commit(taskId, usual);
}

export function spentStartCardId(deviceId: string, bucket: Slot): string {
  return `${SPENT_START_CARD_PREFIX}${deviceId}-${bucket}`;
}

/** One computer and level whose spent allowance stopped starts, until its reset. */
type Group = {
  /**
   * Names this group in its wakes' once keys, which the inbox keeps across
   * restarts per task: a later group that a retry of the same task opens,
   * such as after a note with no reset, is told again.
   */
  id: string;
  /**
   * When the group opened, a fact of its wakes: the inbox also drops a wake
   * whose facts repeat the task's last one (WI-3), and a retry's group
   * otherwise names the same computer, level, models and task.
   */
  at: number;
  facts: SpentStartFacts;
  tasks: string[];
  /**
   * The models each task's own stop found with room, by Pi key and uncut:
   * the card offers the latest stop's, and a project's Use on can leave one
   * of them out for another listed task (docs/subscriptions-tab.md, "Use on").
   */
  rooms: Map<string, Set<string>>;
  /** The captain's model for this group's work until the reset, by its Pi key; model selection reads it (`held`). */
  model?: string;
  /**
   * The captain chose Wait: each later start is told on its own, naming
   * that choice, and joins the tasks the reset wake lists.
   */
  left?: true;
  /**
   * A stopped start whose failure discarded its record, such as a Review
   * carefully press: the card cannot list it or start it, so it says to
   * start that work again.
   */
  unlisted?: true;
  /**
   * A note with no reset and no room whose one wake went: a later stop opens
   * a group of its own and is told again, while this one stays to take the
   * note down once its work starts or a reading shows the allowance back.
   */
  noted?: true;
  timer?: ReturnType<typeof setTimeout>;
  /** The first mate's one wake, sent once the starts that failed together have joined. */
  gather?: ReturnType<typeof setTimeout>;
};

/**
 * How long the first mate's wake waits after a group's first stopped start:
 * the queue starts its work one after another, so starts that fail together
 * arrive over a few seconds and the one wake lists them all.
 */
const GATHER_MS = 5_000;

/** The longest delay setTimeout keeps; a longer one fires at once, so a monthly reset re-arms in steps. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/**
 * Starts a spent allowance stopped, grouped by computer and level
 * (docs/routing.md, "A start a spent allowance stops"): the first mate hears
 * once per group, listing its tasks, one card of the app's own asks the
 * captain, and the captain's answer there holds for every later start that
 * joins the group until the allowance resets. Kept in memory: a restart
 * forgets the group and the answer, withdraws the card it left
 * (`withdrawLeftovers`), and the next stopped start asks again.
 */
export class SpentStarts {
  private readonly groups = new Map<string, Group>();
  /** Groups opened in this run, so two opened in the same millisecond keep apart. */
  private opened = 0;
  /** Groups a reading is being weighed for (`allowanceRead`). */
  private readonly weighing = new Set<Group>();

  constructor(private readonly core: CrewCore) {
    // A listed task that closed or was dropped waits no more. The redraw
    // writes a card, so it runs after the task change's notification.
    core.options.tasks.onChange((change) => {
      const closed = closedIn(change);
      if (closed.length > 0) queueMicrotask(() => this.recheck(closed));
    });
  }

  /**
   * A start that failed. True when a spent allowance stopped it and this
   * group owns what follows - the card, the one wake, or a start on the
   * captain's model - so the caller tells nothing more about it.
   */
  failed(taskId: string, caught: unknown): boolean {
    const facts = spentStartOf(caught);
    if (!facts) return false;
    const key = `${facts.deviceId}|${facts.bucket}`;
    let group = this.groups.get(key);
    if (group && this.ended(group)) {
      this.end(key, group);
      group = undefined;
    }
    if (group?.noted) {
      this.forget(key, group);
      group = undefined;
    }
    if (group?.left) {
      if (!group.tasks.includes(taskId)) group.tasks.push(taskId);
      this.tellLeft(group, taskId);
      return true;
    }
    // Routing already tried the captain's model (`decideHeld`): it found nothing either, so the start is told as before.
    if (group?.model) return false;
    if (!group) {
      const at = this.core.now();
      const fresh: Group = {
        id: `${at}.${++this.opened}`,
        at,
        facts,
        tasks: [],
        rooms: new Map(),
      };
      group = fresh;
      this.groups.set(key, fresh);
      this.atReset(key, fresh);
      fresh.gather = setTimeout(() => {
        fresh.gather = undefined;
        if (this.groups.get(key) !== fresh || this.core.disposed() || fresh.model || fresh.left)
          return;
        this.tell(fresh, false);
        // A note with no reset to wait for asks nothing more: the next stop starts a group of its own, and its wake.
        if (fresh.facts.spent.resetsAt === undefined && fresh.facts.spent.room.length === 0)
          fresh.noted = true;
      }, GATHER_MS);
      fresh.gather.unref?.();
    }
    group.facts = facts;
    if (!group.tasks.includes(taskId)) group.tasks.push(taskId);
    group.rooms.set(taskId, new Set(facts.spent.withRoom));
    if (!this.core.options.tasks.get(taskId)) group.unlisted = true;
    this.raise(group);
    return true;
  }

  /**
   * A listed task started, by any path: the start's success calls this
   * (`CrewStarts.startTask`), as a close or drop does through the task
   * change it writes.
   */
  started(taskId: string): void {
    this.recheck([taskId]);
  }

  /**
   * An allowance reading for a computer (docs/routing.md, "A start a spent
   * allowance stops"): where a start at a group's level would now route on
   * its usual ladder there, the allowance is back before its predicted
   * reset, so the group ends as it does at the reset and the first mate
   * hears which tasks still wait. A reading already being weighed for a
   * group is not weighed again beside it.
   */
  async allowanceRead(deviceId: string): Promise<void> {
    for (const [key, group] of [...this.groups]) {
      if (group.facts.deviceId !== deviceId || this.weighing.has(group)) continue;
      this.weighing.add(group);
      try {
        const probe = this.probe(group);
        const back = await this.core.placement.routesOnLadder(deviceId, probe.shape, probe.taskId);
        if (back && this.groups.get(key) === group && !this.core.disposed())
          this.end(key, group, m.cardSpentStartBack(), true);
      } catch (caught) {
        console.warn("[crew] reading a spent allowance again failed:", caught);
      } finally {
        this.weighing.delete(group);
      }
    }
  }

  /**
   * The spent-start cards that are up, for the first mate's answer from the
   * captain's words (`answerFromWords`).
   */
  cardsUp(): SpentStartView[] {
    return [...this.groups.values()].flatMap((group) => {
      const { facts } = group;
      if (!this.core.cards.get(spentStartCardId(facts.deviceId, facts.bucket))) return [];
      return [
        {
          computer: facts.deviceId,
          who: facts.who,
          level: facts.bucket,
          tasks: this.titles(group),
          models: facts.spent.room.map(({ model, label }) => ({ model, label })),
          ...(facts.spent.resetsAt !== undefined ? { resetsAt: facts.spent.resetsAt } : {}),
        },
      ];
    });
  }

  /**
   * The captain's answer in words, through the first mate (`app_change
   * spent-start`): the card's own answer, a model with room there or
   * `SPENT_START_WAIT`, then the card comes down as answered. Throws the
   * refusal when no card is up there or the model has no room there.
   */
  answerFromWords(deviceId: string, bucket: Slot, choice: string): void {
    const group = this.groups.get(`${deviceId}|${bucket}`);
    const cardId = spentStartCardId(deviceId, bucket);
    // i18n-exempt: a refusal served to the first mate's model
    if (!group || !this.core.cards.get(cardId))
      throw new Error(
        `No spent-start card is up for ${levelName(bucket)} tasks on that computer; app_state spent-start lists the cards that are up.`,
      );
    const model = choice.trim();
    if (model !== SPENT_START_WAIT && !group.facts.spent.withRoom.some((key) => key === model)) {
      const room = group.facts.spent.room.map((offered) => offered.model).join(", ");
      // i18n-exempt: a refusal served to the first mate's model
      throw new Error(
        `${model} has no room there. Choose one of ${room || "no model"}, or "${SPENT_START_WAIT}".`,
      );
    }
    this.answer(deviceId, bucket, model === SPENT_START_WAIT ? "" : model);
    this.core.cards.takeDown(cardId, m.cardSpentStartAnswered());
  }

  /**
   * The captain's answer on the card: run the group's work on `model` until
   * the reset, starting on it now each listed task whose own stop found room
   * there, or, with no model, leave them as they are. A listed task whose
   * stop did not stays on its usual route, and the first mate hears which.
   */
  answer(deviceId: string, bucket: Slot, model: string): void {
    const key = `${deviceId}|${bucket}`;
    const group = this.groups.get(key);
    if (!group) return;
    if (model) {
      group.model = model;
      const fits = (taskId: string) => group.rooms.get(taskId)?.has(model) === true;
      for (const taskId of group.tasks.filter(fits)) void this.startOn(taskId, model);
      group.tasks = group.tasks.filter((taskId) => !fits(taskId));
      this.tellNotOn(group, model);
    } else group.left = true;
    // With no reading of when it resets, Run on covers only the tasks the
    // card listed; Wait holds until a reading shows room (`allowanceRead`).
    if (group.model && group.facts.spent.resetsAt === undefined) this.forget(key, group);
  }

  /**
   * The captain's model for starts a spent allowance stops on this computer
   * and level, while their answer holds: after the click, before the reset,
   * and only where a reading names that reset.
   */
  held(deviceId: string, bucket: Slot): string | undefined {
    const group = this.groups.get(`${deviceId}|${bucket}`);
    if (!group?.model || group.facts.spent.resetsAt === undefined || this.ended(group))
      return undefined;
    return group.model;
  }

  /**
   * A card left from before a restart: its group and answer are gone, so its
   * buttons would do nothing and no reset would take it down. Run once the
   * cards are restored.
   */
  withdrawLeftovers(): void {
    for (const card of [...this.core.cards.values()]) {
      if (card.author === "host" && card.id.startsWith(SPENT_START_CARD_PREFIX))
        this.core.cards.hostCards.withdrawHostCard(card.id, m.cardSpentStartRestarted());
    }
  }

  private ended(group: Group): boolean {
    const resetsAt = group.facts.spent.resetsAt;
    return resetsAt !== undefined && this.core.now() >= resetsAt;
  }

  private atReset(key: string, group: Group): void {
    const resetsAt = group.facts.spent.resetsAt;
    if (resetsAt === undefined) return;
    group.timer = setTimeout(
      () => {
        if (this.groups.get(key) !== group || this.core.disposed()) return;
        if (this.ended(group)) this.end(key, group);
        else this.atReset(key, group);
      },
      Math.min(LONGEST_TIMER_MS, Math.max(0, resetsAt - this.core.now())),
    );
    group.timer.unref?.();
  }

  /** The group no longer holds anything; its card stays as it is. */
  private forget(key: string, group: Group): void {
    if (group.timer) clearTimeout(group.timer);
    if (group.gather) clearTimeout(group.gather);
    if (this.groups.get(key) === group) this.groups.delete(key);
  }

  /**
   * The allowance reset, or a reading shows it back (`back`): the card goes,
   * and the tasks still waiting are told once, after Wait too, whose words
   * promised the first mate starts them then.
   */
  private end(key: string, group: Group, reason = m.cardSpentStartReset(), back = false): void {
    this.forget(key, group);
    this.core.cards.hostCards.withdrawHostCard(
      spentStartCardId(group.facts.deviceId, group.facts.bucket),
      reason,
    );
    // After Run on, only the listed tasks the captain's model did not fit are still the group's.
    this.tell(group, true, back);
  }

  /**
   * Groups listing any of these tasks, looked at again: the card lists only
   * the tasks still waiting; once none waits and no unlisted press is held
   * on it, it goes, and the group ends unless a Run on choice holds, so a
   * card whose list emptied never stays up as the one for the next work.
   */
  private recheck(taskIds: readonly string[]): void {
    if (this.core.disposed()) return;
    for (const [key, group] of [...this.groups]) {
      if (!group.tasks.some((taskId) => taskIds.includes(taskId))) continue;
      const answered = group.model !== undefined || group.left === true;
      // A press the card cannot list still waits on the captain's choice there.
      if (this.waiting(group).length > 0 || (group.unlisted && !answered)) {
        if (!answered) this.raise(group);
        continue;
      }
      this.core.cards.hostCards.withdrawHostCard(
        spentStartCardId(group.facts.deviceId, group.facts.bucket),
        m.cardSpentStartStarted(),
      );
      if (group.model) {
        if (group.gather) clearTimeout(group.gather);
        group.gather = undefined;
      } else this.forget(key, group);
    }
  }

  /** The group's card as its tasks stand now. A card with no choice to make is a note, which sits below every decision. */
  private raise(group: Group): void {
    const card = spentStartCard(
      group.facts,
      this.titles(group),
      this.core.now(),
      group.unlisted === true,
    );
    this.core.cards.hostCards.raiseHostCard(card, { note: (card.actions ?? []).length === 0 });
  }

  /**
   * The work a reading is weighed for: the first task still waiting, by its
   * id and shape, so the check routes as its start would, its project's
   * accounts included, else the bare level.
   */
  private probe(group: Group): { shape: WorkShape; taskId?: string } {
    const first = this.waiting(group)[0];
    const shape = first ? this.core.options.tasks.get(first.id)?.shape : undefined;
    const { bucket } = group.facts;
    const level: WorkShape =
      bucket === "premium"
        ? { kind: "implement", intelligence: bucket, premium_ask: true }
        : { kind: "implement", intelligence: bucket };
    return { shape: shape ?? level, ...(first ? { taskId: first.id } : {}) };
  }

  /** The group's tasks still open with nothing running. */
  private waiting(group: Group): WakeKeyedTask[] {
    return group.tasks.flatMap((taskId) => {
      const record = this.core.options.tasks.get(taskId);
      return record?.status === "open" && !this.core.tasks.has(taskId)
        ? [{ id: record.id, key: record.key || record.id, title: record.title }]
        : [];
    });
  }

  private titles(group: Group): string[] {
    return this.waiting(group).map((task) => `${task.key} ${task.title}`);
  }

  private tell(group: Group, reset: boolean, back = false): void {
    const tasks = this.waiting(group);
    const first = tasks[0];
    if (!first) return;
    const { facts } = group;
    this.core.hooks().notifyOp(
      {
        facts: {
          ...wakeFacts(facts),
          at: group.at,
          tasks,
          ...(reset ? { reset: true as const } : {}),
          ...(reset && back ? { back: true as const } : {}),
          ...(reset && group.left ? { waited: true as const } : {}),
        },
        once: `spent-start:${facts.deviceId}:${facts.bucket}:${group.id}:${reset ? "reset" : "stopped"}`,
      },
      "agent",
      first.id,
    );
  }

  /**
   * A start stopped after the captain chose Wait, told on its own as every
   * failed start is, so none waits silently, and naming that choice so the
   * first mate neither asks the captain again nor retries it before the
   * reset wake, which lists it.
   */
  private tellLeft(group: Group, taskId: string): void {
    const record = this.core.options.tasks.get(taskId);
    if (!record) return;
    const { facts } = group;
    this.core.hooks().notifyOp(
      {
        facts: {
          ...wakeFacts(facts),
          // Each stop after Wait is its own telling, so a repeat of the same task is told too.
          at: this.core.now(),
          tasks: [{ id: record.id, key: record.key || record.id, title: record.title }],
          left: true,
        },
      },
      "agent",
      record.id,
    );
  }

  /** Listed tasks the captain's model did not fit, which stay on their usual route. */
  private tellNotOn(group: Group, model: string): void {
    const tasks = this.waiting(group);
    const first = tasks[0];
    if (!first) return;
    const label = group.facts.spent.room.find((room) => room.model === model)?.label ?? model;
    this.core
      .hooks()
      .notifyOp(
        { facts: { ...wakeFacts(group.facts), at: this.core.now(), tasks, notOn: label } },
        "agent",
        first.id,
      );
  }

  /** One task on the captain's model: named on its record as the captain's, then started as the captain's own Start. */
  private async startOn(taskId: string, model: string): Promise<void> {
    const record = this.core.options.tasks.get(taskId);
    if (record?.status !== "open" || this.core.tasks.has(taskId)) return;
    try {
      this.core.options.tasks.updateFields(taskId, { model }, "captain");
      await this.core.starts.startQueuedNow(taskId, { audience: "captain", direct: true });
    } catch (caught) {
      console.warn("[crew] a start on the captain's model for a spent allowance failed:", caught);
    }
  }
}

/**
 * The one card for a computer and level whose spent allowance stopped
 * starts: the tasks it stopped, when it resets, and a button for each model
 * signed in there with room, whose click holds until the reset. With no
 * model that has room it is a note. A start whose record its failure
 * discarded, such as a Review carefully press, leaves nothing to list: the
 * choice then covers only the next starts there, so the card says to start
 * the work again, and with no reset to hold it until it is a note. Beside
 * listed tasks (`unlisted`), it says the same of the work it cannot list.
 */
export function spentStartCard(
  facts: SpentStartFacts,
  tasks: readonly string[],
  now: number,
  unlisted = false,
): Parameters<CrewCore["cards"]["hostCards"]["raiseHostCard"]>[0] {
  const { spent } = facts;
  const provider = providerNames(spent);
  const { where } = facts;
  const resets = spent.resetsAt === undefined ? undefined : resetWhen(spent.resetsAt, now);
  const level = levelWord(facts.bucket).toLocaleLowerCase();
  const listed = tasks.length > 0;
  const models = spent.room.map((model) => model.label).join(", ");
  const choices = listed || resets !== undefined ? spent.room.slice(0, 2) : [];
  const actions: CardAction[] = choices.map((model, at) => ({
    id: `run-${at}`,
    label: m.cardSpentStartRun({ model: model.label }),
    variant: at === 0 ? "primary" : "secondary",
    ...(at === 0 ? { default: true } : {}),
    effect: {
      kind: "host",
      op: SPENT_START_OP,
      arg: `${facts.deviceId}|${facts.bucket}|${model.model}`,
    },
  }));
  if (actions.length > 0)
    actions.push({
      id: "wait",
      label: m.cardSpentStartWait({ provider }),
      variant: "secondary",
      declines: true,
      effect: { kind: "host", op: SPENT_START_OP, arg: `${facts.deviceId}|${facts.bucket}|` },
    });
  return {
    id: spentStartCardId(facts.deviceId, facts.bucket),
    title:
      actions.length === 0
        ? m.cardSpentStartTitleNoRoom({ provider, where })
        : listed
          ? m.cardSpentStartTitle({ where })
          : m.cardSpentStartTitleNext({ where }),
    meta: m.cardSpentStartMeta(),
    body: [
      ...(listed
        ? [
            `<p>${escapeHtml(m.cardSpentStartBody({ provider, level, where }))}</p>`,
            `<ul>${tasks.map((task) => `<li>${escapeHtml(task)}</li>`).join("")}</ul>`,
          ]
        : [`<p>${escapeHtml(m.cardSpentStartBodyNone({ provider, level, where }))}</p>`]),
      ...Object.entries(spent.budgets ?? {}).map(
        ([id, budget]) =>
          `<p>${escapeHtml(
            m.cardSpentStartBudget({
              provider: catalogEntry(id)?.name ?? spent.names?.[id] ?? id,
              spent: budgetSpentWords(budget),
            }),
          )}</p>`,
      ),
      ...(resets ? [`<p>${escapeHtml(m.cardSpentStartResets({ time: resets }))}</p>`] : []),
      `<p>${escapeHtml(
        spent.room.length > 0
          ? (!resets
              ? listed
                ? m.cardSpentStartRoomUnread
                : m.cardSpentStartRoomAsk
              : listed
                ? m.cardSpentStartRoom
                : m.cardSpentStartRoomNext)({ models })
          : resets
            ? m.cardSpentStartNoRoom()
            : m.cardSpentStartNoRoomUnread(),
      )}</p>`,
      ...(listed && actions.length > 0
        ? [
            `<p>${escapeHtml(
              resets
                ? m.cardSpentStartWaitLine({ provider, time: resets })
                : m.cardSpentStartWaitUnread({ provider }),
            )}</p>`,
          ]
        : []),
      ...(listed && unlisted && actions.length > 0 && resets
        ? [`<p>${escapeHtml(m.cardSpentStartAgain())}</p>`]
        : []),
    ].join(""),
    actions,
  };
}

/** The `spent-start` wake's facts every telling shares. */
function wakeFacts(facts: SpentStartFacts) {
  return {
    kind: "spent-start" as const,
    who: facts.who,
    providers: providerNames(facts.spent),
    level: levelName(facts.bucket),
    ...(facts.spent.resetsAt !== undefined ? { resetsAt: facts.spent.resetsAt } : {}),
    room: facts.spent.room.map((model) => model.label),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the allowance comes back, in the app's language: the time alone on
 * the same day, the weekday within a week, the date past it, so a weekly or
 * monthly reset never reads as today's.
 */
function resetWhen(at: number, now: number): string {
  const time = { hour: "numeric", minute: "2-digit" } as const;
  if (new Date(at).toDateString() === new Date(now).toDateString()) return formatTime(at, time);
  if (at - now < 6 * DAY_MS) return formatDateTime(at, { weekday: "short", ...time });
  return formatDateTime(at, { month: "short", day: "numeric", ...time });
}
