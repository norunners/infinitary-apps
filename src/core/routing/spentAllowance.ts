import type { QuotaBudget } from "@shared/budget";
import { compareVersions, modelLine } from "@shared/modelListing";
import { SLOTS, type Slot } from "@shared/modelSlots";
import { type QuotaProviderView, servedModelKey, servedProviderOf } from "@shared/quota";
import { allowanceSpent } from "@shared/quotaSignals";
import { compareSpendOrder } from "../quota/catalog";
import type { RankedModel } from "./placedWork";
import type { PiModelRef, SlottedRef } from "./routingEngine";

/** The most models a failed start names as having room. */
const ROOM_NAMED = 3;

/**
 * What decides which models with room a failed start names, and in what
 * order (docs/routing.md, "A start a spent allowance stops").
 */
export type RoomOffer = {
  /** The level the start asked for and found nothing at. */
  level: Slot;
  /** Where each model sits: the levels routing walked, one row per membership. */
  levels: readonly SlottedRef[];
  /**
   * Served keys on the person's model list where the task runs
   * (docs/model-lists.md). An older generation kept by name only is never
   * offered, so a key outside it is never named.
   */
  listed?: ReadonlySet<string>;
};

/**
 * Why a level found nothing to serve it where the task runs: the providers
 * whose allowance at that level is spent, when the first of them resets,
 * and the models signed in there whose allowance is not spent, which the
 * level's ladder never reached (docs/routing.md, "A start a spent allowance
 * stops"). The captain can name one of those for the work.
 */
export type SpentAllowance = {
  /** Pi provider ids whose spent allowance at the asked level left nothing to serve it. */
  providers: string[];
  /**
   * A spent provider's name from its reading, for one the Pi catalog cannot
   * name: a custom connection's id is an internal one, and its reading
   * carries the label the person gave the connection.
   */
  names?: Record<string, string>;
  /**
   * A spent provider's spending budget, by Pi provider id, when a budget is
   * what its reading is (docs/quota.md, "A spending budget").
   */
  budgets?: Record<string, QuotaBudget>;
  /** When the first of those allowances resets, epoch ms, when a reading says. */
  resetsAt?: number;
  /** Models served where the task runs whose allowance is not spent, by their Pi key and label. */
  room: { model: `${string}/${string}`; label: string }[];
  /**
   * Every model served there with room, by its Pi key, uncut: `room` names
   * only the first few, and the captain's Run on fits a task whose own stop
   * had the model anywhere in this list.
   */
  withRoom: `${string}/${string}`[];
};

/**
 * The spent allowance a level that found nothing ran into, read from the
 * same catalog and served models the routing decision weighed. Undefined
 * when no provider was skipped as spent at the level, so another cause -
 * no sign-in at all, a withheld account, unread pictures - keeps its words.
 */
export function spentAllowanceOf(
  spentAt: readonly string[] | undefined,
  catalog: readonly RankedModel[],
  available: readonly PiModelRef[],
  readings: readonly QuotaProviderView[] = [],
  offer?: RoomOffer,
): SpentAllowance | undefined {
  if (!spentAt || spentAt.length === 0) return undefined;
  const spent = new Set(spentAt);
  const served = new Set(available.map((ref) => servedModelKey(ref)));
  let resetsAt: number | undefined;
  const room = new Map<`${string}/${string}`, RankedModel>();
  for (const row of catalog) {
    const provider = servedProviderOf(row.provider);
    const key = servedModelKey(row);
    if (allowanceSpent(row)) {
      if (spent.has(provider) && row.resetsAtMs !== undefined)
        resetsAt = resetsAt === undefined ? row.resetsAtMs : Math.min(resetsAt, row.resetsAtMs);
      continue;
    }
    // A spent provider's model with an allowance of its own, such as a smaller
    // model a level's ladder never reaches, has room as any other model does.
    if (!served.has(key) || room.has(key)) continue;
    room.set(key, row);
  }
  const names: Record<string, string> = {};
  const budgets: Record<string, QuotaBudget> = {};
  for (const reading of readings) {
    const provider = servedProviderOf(reading.provider);
    if (!spent.has(provider)) continue;
    if (!names[provider]) names[provider] = reading.label;
    // The budget that is spent, when one of the provider's accounts has one.
    if (reading.budget && reading.budget.spent >= reading.budget.usd && !budgets[provider])
      budgets[provider] = reading.budget;
  }
  return {
    providers: [...spent],
    ...(Object.keys(names).length > 0 ? { names } : {}),
    ...(Object.keys(budgets).length > 0 ? { budgets } : {}),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    room: named(room, offer)
      .slice(0, ROOM_NAMED)
      .map(([model, row]) => ({ model, label: row.label })),
    withRoom: [...room.keys()],
  };
}

/**
 * The models with room a failed start names, first to last: listed ones
 * only, the person's level nearest the asked one first and the stronger on
 * a tie, then models in no level. Within that, the catalog's spend order,
 * and on a tie there the newer generation: models sharing one allowance
 * tie on spend, and their ids' A to Z order would name the oldest first.
 */
function named(
  room: Map<`${string}/${string}`, RankedModel>,
  offer: RoomOffer | undefined,
): [`${string}/${string}`, RankedModel][] {
  const rows = [...room];
  if (!offer) return rows;
  const asked = SLOTS.indexOf(offer.level);
  // Each model's [distance from the asked level, strength], 0 the strongest.
  const nearest = new Map<string, [number, number]>();
  for (const ref of offer.levels) {
    const key = servedModelKey(ref);
    const at = SLOTS.indexOf(ref.slot);
    const rank: [number, number] = [Math.abs(at - asked), at];
    const best = nearest.get(key);
    if (!best || rank[0] < best[0] || (rank[0] === best[0] && rank[1] < best[1]))
      nearest.set(key, rank);
  }
  // A model in no level ranks after every level.
  const unplaced: [number, number] = [SLOTS.length, SLOTS.length];
  return rows
    .filter(([key]) => !offer.listed || offer.listed.has(key))
    .sort(([aKey, a], [bKey, b]) => {
      const [aDistance, aAt] = nearest.get(aKey) ?? unplaced;
      const [bDistance, bAt] = nearest.get(bKey) ?? unplaced;
      return (
        aDistance - bDistance ||
        aAt - bAt ||
        compareSpendOrder(a, b) ||
        compareVersions(modelLine(b.id).version, modelLine(a.id).version)
      );
    });
}
