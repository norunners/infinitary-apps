import {
  type AppCostLimitView,
  type CostLimit,
  effectiveCostLimit,
  limitUsd,
  RECENT_COST_DAYS,
  type TaskCostView,
} from "@shared/costLimit";
import { isCustomApiProvider } from "@shared/customApi";
import type { FmEvent } from "@shared/events";
import * as m from "@shared/i18n/messages.generated";
import { modelNames } from "@shared/modelDisplayName";
import { offeringKey, providerLabel, type SlotModelView } from "@shared/modelSlots";
import type { CoreServices } from "../coreServices";
import type { RecordReader } from "../recordReads/recordReader";
import type { TurnWords } from "../usageReport/sessionWords";
import { type UsageReportDestination, UsageReporter } from "../usageReport/usageReporter";
import type { OtlpSignal } from "../usageReport/usageReportFormats";
import { CostLimitStore } from "./costLimitStore";
import type { AppDatabase } from "./db";
import type { TaskRecord } from "./taskRecords";
import {
  FIRSTMATE_USAGE_TASK_ID,
  nameUsageSummary,
  type UsageInput,
  type UsageNames,
  UsageStore,
} from "./usageStore";
import { nameUsageWrapped, usageWrapped } from "./usageWrapped";

export type HomeUsageFacts = {
  /** The app's own limit, from Settings → Intelligence. */
  appLimit(): CostLimit;
  /** A project's own limit, or null when it follows the app's. */
  projectLimit(repoId: string): CostLimit | null | undefined;
  isTask(taskId: string): boolean;
  /** Hands the usage report every broadcast event (`EventSeam.attachUsageReport`). */
  hearEvents(hear: (event: FmEvent) => void): void;
  /**
   * Where Infinitary's own usage report goes (docs/usage-report.md), from
   * their sources: a company's Claude Code setup, a connection the person
   * adds. With none, nothing is sent or kept. Asked on every heard event,
   * so it answers from what its sources already hold.
   */
  reportDestinations?(): readonly UsageReportDestination[];
  /**
   * A task's turn's words from its session records (`SessionWords`), read
   * only for a destination whose prompts and replies are on.
   */
  turnWords?(taskId: string, since: number, until: number): TurnWords | null;
  /** Takes a batch for the administrator's managed setup, kept until its collector accepts it. */
  keepReport?(signal: OtlpSignal, body: unknown): void;
  /**
   * The read-only record process the cost limit row counts its recent
   * task families in (docs/usage.md, "Off the main thread"); a host
   * without one counts them on this thread.
   */
  records?: Pick<RecordReader, "available" | "costLimitRecent">;
};

/**
 * The home's usage ledger and cost limits (docs/usage.md): the per-account
 * ledger (broker phase 2), whose cost comes from session turn_end and
 * model-powered tool_end usage (Pi's listed prices, Claude's own estimate) -
 * never a proxy - keyed by the serving account and model; and each task's
 * cost limit below the app's own, with the holds a limit placed
 * ("The cost limit").
 */
export type HomeUsage = {
  usageStore: UsageStore;
  costLimitStore: CostLimitStore;
  /** A task record's live family spend and the effective limit it follows. */
  taskCostOf(record: TaskRecord): TaskCostView;
  /** The app's own limit as Settings → Intelligence shows it, with its recent tasks. */
  appCostLimitView(): Promise<AppCostLimitView>;
  /** Record one response's usage now. */
  recordUsage(input: Omit<UsageInput, "at">): void;
  /** Infinitary's own usage report; stopped once, with the app. */
  usageReporter: UsageReporter;
};

export function homeUsage(db: AppDatabase, facts: HomeUsageFacts): HomeUsage {
  const usageStore = new UsageStore(db);
  const costLimitStore = new CostLimitStore(db);
  const usageReporter = new UsageReporter({
    destinations: facts.reportDestinations ?? (() => []),
    workKind: (taskId) => usageStore.workKind(taskId),
    isTask: facts.isTask,
    firstmateTaskId: FIRSTMATE_USAGE_TASK_ID,
    ...(facts.turnWords ? { words: facts.turnWords } : {}),
    ...(facts.keepReport ? { keep: facts.keepReport } : {}),
  });
  // The report never costs a turn its cost limit or a window its event.
  const reporting = (run: () => void): void => {
    try {
      run();
    } catch (caught) {
      console.warn(
        `[usage report] skipped one update (${caught instanceof Error ? caught.name : "error"})`,
      );
    }
  };
  facts.hearEvents((event) => reporting(() => usageReporter.heard(event)));
  return {
    usageReporter,
    usageStore,
    costLimitStore,
    taskCostOf: (record) => ({
      ...costLimitStore.familySpend(record.id),
      ...effectiveCostLimit({
        task: costLimitStore.taskLimit(record.id)?.limit,
        project: record.repoId ? facts.projectLimit(record.repoId) : null,
        app: facts.appLimit(),
      }),
    }),
    appCostLimitView: async () => {
      const limit = facts.appLimit();
      const input = {
        limitUsd: limitUsd(limit),
        since: Date.now() - RECENT_COST_DAYS * 24 * 60 * 60 * 1000,
      };
      // The count reads every record of the last 30 days: on this thread it
      // held the window for 14 to 50 ms a read over 80,000 to 200,000
      // records, and several times that on a cold cache or a slow core
      // (issue #1144).
      const away = facts.records?.available ? facts.records : undefined;
      const counted = await away?.costLimitRecent(input).catch((caught: unknown) => {
        // A save has already happened by the time its answer is read, so a
        // failed process read counts here rather than failing the save.
        console.warn(
          `[cost limit] counted recent tasks on the main thread (${caught instanceof Error ? caught.message : String(caught)})`,
        );
        return undefined;
      });
      return {
        limit,
        recent: {
          ...(counted ?? costLimitStore.recent(input.limitUsd, input.since)),
          days: RECENT_COST_DAYS,
        },
      };
    },
    recordUsage: (input) => {
      const rows = usageStore.record({ ...input, at: Date.now() });
      reporting(() => usageReporter.recorded(rows));
    },
  };
}

/**
 * Settings → Usage's reads (docs/usage.md), with models and providers by the
 * names Settings gives them, read once per summary; a connected custom API
 * by its own connection name, else General's name for one. With a record
 * process they run in it, never on the core's thread: while the tab is open
 * they run again after every board update and model reply, and on a long
 * record each held the window for 15 to 200 ms (INF-6716). The core folds
 * the daily totals first, as their one writer.
 */
export function usageReads(
  usageStore: UsageStore,
  slots: { view(): { models: SlotModelView[]; byName: SlotModelView[] } },
  reader?: Pick<
    RecordReader,
    "available" | "usageSummary" | "usageTasks" | "usageTaskCosts" | "usageWrapped"
  >,
): Omit<CoreServices["usage"], "reporting" | "connection"> {
  const names = (): UsageNames => {
    const view = slots.view();
    const rows = [...view.models, ...view.byName];
    const modelName = modelNames(rows);
    const providers = new Map(rows.map((row) => [row.provider, row.providerLabel]));
    return {
      model: (ref) => modelName(offeringKey(ref)),
      // Never the raw provider id.
      provider: (provider) =>
        providers.get(provider) ??
        (isCustomApiProvider(provider)
          ? // The words General's model picker uses for a custom API.
            m.settingsGeneralCustomApi()
          : providerLabel(provider)),
    };
  };
  // Without the process (a host that has none), the reads stay on this thread.
  const background = () => (reader?.available ? reader : undefined);
  return {
    summary: async (query) => {
      const away = background();
      if (!away) return usageStore.summary(query, { now: Date.now(), names: names() });
      usageStore.fold();
      return nameUsageSummary(await away.usageSummary({ query, now: Date.now() }), names());
    },
    tasks: async (query) => {
      const away = background();
      if (!away) return usageStore.tasks(query, { now: Date.now() });
      usageStore.fold();
      return away.usageTasks({ query, now: Date.now() });
    },
    taskCosts: async (query) => {
      const away = background();
      if (!away) return usageStore.taskCosts(query, { now: Date.now() });
      usageStore.fold();
      return away.usageTaskCosts({ query, now: Date.now() });
    },
    wrapped: async (query) => {
      const away = background();
      if (!away) return usageWrapped(usageStore, query, { now: Date.now(), names: names() });
      usageStore.fold();
      return nameUsageWrapped(await away.usageWrapped({ query, now: Date.now() }), names());
    },
  };
}
