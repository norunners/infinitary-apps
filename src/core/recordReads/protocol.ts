import type {
  UsageQuery,
  UsageSummary,
  UsageTaskCosts,
  UsageTaskCostsQuery,
  UsageTasks,
  UsageTasksQuery,
} from "@shared/usage";
import type { UsageWrapped, UsageWrappedQuery } from "@shared/usageWrapped";
import type { PlacedWorkAnswer, PlacedWorkRead } from "../routing/placedWork";
import type { RecentFamilies } from "../storage/costLimitStore";
import type { WarmableTable } from "../storage/queryIndexes";
import type {
  ClosedTaskSearch,
  ClosedTaskSearchInput,
  TaskSelection,
  TaskSelectionInput,
} from "../storage/taskSelection";

export type WarmTableInput = {
  table: WarmableTable;
  afterRowid: number;
  limit: number;
};

export type WarmTableAnswer = {
  nextRowid: number | null;
};

/** The cost limit row's count (`CostLimitStore.recent`): the limit in dollars, or null for none. */
export type CostLimitRecentInput = { limitUsd: number | null; since: number };

export type RecordRead =
  | { kind: "tasks"; input: TaskSelectionInput }
  | { kind: "closed"; input: ClosedTaskSearchInput }
  | { kind: "placed"; input: PlacedWorkRead }
  | { kind: "usageSummary"; input: { query: UsageQuery; now: number } }
  | { kind: "usageTasks"; input: { query: UsageTasksQuery; now: number } }
  | { kind: "usageTaskCosts"; input: { query: UsageTaskCostsQuery; now: number } }
  | { kind: "usageWrapped"; input: { query: UsageWrappedQuery; now: number } }
  | { kind: "costLimitRecent"; input: CostLimitRecentInput }
  | { kind: "warmTable"; input: WarmTableInput };
export type RecordAnswer =
  | TaskSelection
  | ClosedTaskSearch
  | PlacedWorkAnswer
  | UsageSummary
  | UsageTasks
  | UsageTaskCosts
  | UsageWrapped
  | RecentFamilies
  | WarmTableAnswer;
export type RecordParent =
  | { type: "open"; path: string }
  | { type: "batch"; reads: { id: number; request: RecordRead }[] };
export type RecordChild =
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "answer"; id: number; answer: RecordAnswer }
  | { type: "error"; id: number; message: string };
