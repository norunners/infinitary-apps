import type {
  PanelKnowledgeCollections,
  PanelKnowledgeConcepts,
  PanelKnowledgeDirectionRead,
  PanelKnowledgeDirections,
  PanelKnowledgeEntryRead,
  PanelKnowledgeFindings,
  PanelKnowledgeGraph,
} from "./knowledgeContracts";

// --- the shared store ------------------------------------------------------

/** A JSON value; the store keeps nothing else. */
export type StoreValue =
  | null
  | boolean
  | number
  | string
  | StoreValue[]
  | { [key: string]: StoreValue };

export type StoreEntry = {
  key: string;
  value: StoreValue;
  /** Milliseconds since the epoch. */
  updatedAt: number;
};

/**
 * The extension's own slice of the shared store, keyed by the extension's
 * id: `get`/`set`/`delete` one key, `list` every key under a prefix. Values
 * are JSON; a key is at most 128 characters; the whole slice is capped (see
 * the limits in the workspace's AGENTS.md). Writes are visible to the
 * extension's panel and server alike, and to the host - the store is how a
 * `server.ts` background task feeds its panel, and how `presence` reads.
 */
export type PanelStore = {
  get: (key: string) => Promise<StoreValue | undefined>;
  set: (key: string, value: StoreValue) => Promise<void>;
  delete: (key: string) => Promise<void>;
  list: (prefix?: string) => Promise<StoreEntry[]>;
  /** Fires with the key whenever a key in this slice changes; returns the unsubscribe. */
  subscribe: (listener: (key: string) => void) => () => void;
};

/**
 * The server side of the same slice (panel API 2): asynchronous, because
 * `server.ts` runs in a process of its own and each call is answered by the
 * app. Await every call; a write is kept once its promise resolves.
 */
export type ServerStore = {
  get: (key: string) => Promise<StoreValue | undefined>;
  set: (key: string, value: StoreValue) => Promise<void>;
  delete: (key: string) => Promise<void>;
  list: (prefix?: string) => Promise<StoreEntry[]>;
};

// --- the panel ----------------------------------------------------------------

export type PanelTheme = "dark" | "light";

// --- the app's own data --------------------------------------------------

/**
 * The reads a panel may declare in `manifest.json` (`reads`) and subscribe
 * to through `PanelProps.reads`: the app's own quota reading, its live task
 * board, one task in full, closed work found by a key or title, its
 * activity feed, the captain's open pull requests where their projects
 * live, and - in alpha and development builds only - what the crew learned
 * (`knowledge.*`). Declared and least-privilege: a panel is served exactly
 * the reads its manifest names, and nothing it did not.
 */
export type PanelReadName =
  | "computers.resources"
  | "quota.snapshot"
  | "tasks.board"
  | "tasks.detail"
  | "tasks.search"
  | "feed.recent"
  | "forge.changes"
  | "automation.list"
  | "automation.kept"
  | "batches.list"
  | "knowledge.collections"
  | "knowledge.graph"
  | "knowledge.concepts"
  | "knowledge.findings"
  | "knowledge.entry"
  | "knowledge.directions"
  | "knowledge.direction"
  | "settings.current";

/**
 * Physical-system observations, not task limits or available scheduling capacity.
 * A panel sees installed memory, the one memory-used figure and Mac pressure.
 * It does not see the raw counts, so it cannot compute its own RAM used.
 * Unknown never means zero usage. A missing figure is unknown, never zero.
 * Ages come from the home's receiver, not a computer's wall clock.
 * Live readings stay in memory and are not history.
 */
export type PanelComputerResourceReading =
  | {
      status: "fresh";
      ageMs: number;
      /** Bytes of installed memory counted as used. Absent means unknown, never zero. */
      memoryUsedBytes?: number;
      observation: {
        status: "sampled";
        epoch: string;
        sequence: number;
        sampleMs: number;
        cpu: { logicalCpus: number; idleFraction: number };
        memory: {
          totalBytes: number;
          /** Absent when this reading did not carry a Mac pressure level. */
          memoryPressure?: "normal" | "warning" | "critical";
        };
      };
    }
  | {
      status: "unknown";
      reason:
        | "missing"
        | "stale"
        | "out-of-reach"
        | "unsupported"
        | "unavailable"
        | "invalid"
        | "timeout";
    };

/** computers.resources: the home (null) and each paired work computer. */
export type PanelComputerResources = {
  computers: {
    computerId: string | null;
    label: string;
    reading: PanelComputerResourceReading;
  }[];
};

/** One window of one account's quota, as the app's own sensor reads it. */
export type PanelQuotaWindow = {
  id: string;
  label: string;
  /** Absent means unread: render "–", never 0%. */
  percentRemaining?: number;
  /**
   * Pace vocabulary: "ahead" is usage ahead of the reset clock (burning
   * faster than linear - conserve), "behind" is allowance on track to go
   * unused.
   */
  pace?: "ahead" | "on_pace" | "behind" | "unknown";
  resetText?: string;
  resetsAtMs?: number;
  windowSeconds?: number;
};

/** One signed-in account's quota row. */
export type PanelQuotaProvider = {
  /** Quota provider id: codex, grok, claude. */
  provider: string;
  label: string;
  /**
   * The account's name here: the one the captain gave it, or for a Claude
   * account its place among the Claude accounts ("Account 2"), never a
   * sign-in email. Absent when the reading names no account: show `label`.
   */
  accountLabel?: string;
  plan?: string;
  /**
   * What the sensor established: `ok` a real reading; `auth_required` the
   * one status that may say "sign in again"; `rate_limited`, `unavailable`
   * transient; `not_measured` no usage window is read for this sign-in.
   */
  status:
    | "ok"
    | "auth_required"
    | "rate_limited"
    | "unavailable"
    | "not_measured"
    | "error"
    | "skipped";
  /** A carried-forward reading: dim it and say its age from `measuredAt`. */
  stale: boolean;
  measuredAt?: number;
  /** What the sensor said about a read with no window; render it verbatim. */
  detail?: string;
  windows: PanelQuotaWindow[];
};

/** `quota.snapshot`: the latest reading across signed-in accounts, or null before the first. */
export type PanelQuotaSnapshot = {
  fetchedAt: number;
  providers: PanelQuotaProvider[];
} | null;

/**
 * One of the moves on a task: the task record's own buttons and the
 * task board's. `start-task` starts it now; `start-again` replaces dropped work; `stop-task` drops started work,
 * keeping a copy of what it did; `continue-task` tells an interrupted
 * crewmate to carry on; `drop-task` drops work that never started;
 * `queue-task` lets never-started work start by itself once nothing holds
 * it; `unqueue-task` makes it wait for the captain's word again. Merge and
 * discard are never moves: they stay on the task's own card.
 */
export type PanelTaskMove =
  | "start-task"
  | "start-again"
  | "stop-task"
  | "continue-task"
  | "drop-task"
  | "queue-task"
  | "unqueue-task"
  | "show-card";

/** Whether a move is open to a task now, or why not, in the app's words. */
export type PanelMoveAllowance = { ok: true } | { ok: false; text: string };

/** A standing wait fact, shared with the task read; never a scheduling instruction. */
export type PanelTaskWait = {
  id: string;
  kind: "dependency" | "checks" | "run" | "job" | "allowance" | "start" | "decision" | "backlog";
  label: string;
  taskKeys?: string[];
  since?: number;
  next?: { kind: "next-read" | "check-back" | "reset" | "start"; at: number };
};

/** One row of the live task board. */
export type PanelTaskRow = {
  /** Optional standing wait projection, never a list-row presentation requirement. */
  waits?: PanelTaskWait[];
  id: string;
  /** `<PROJECT_KEY>-<seq>`, the conversational handle. */
  key: string;
  projectId: string;
  parentId: string | null;
  /** A script-run program; its direct children are its parts. Absent on older homes. */
  program?: true;
  /** Assigned to the first mate: `handed` once it has the task, `assigned` before. Absent otherwise, and on older homes. */
  firstmate?: "assigned" | "handed";
  kind: "work" | "question" | "decision" | "operation";
  title: string;
  /**
   * Its name in at most three words, as its title's author wrote it. Absent when none was written,
   * and on an older home: the title's first three words stand in for it.
   */
  shortTitle?: string;
  goal: string | null;
  /** 0 urgent .. 3 low. */
  priority: number;
  status: "open" | "active" | "done" | "dropped";
  /** While active: what the crewmate is doing right now. */
  activity: "starting" | "running" | "idle" | "interrupted" | null;
  closedReason: string | null;
  /** needsYou is broader attention, not a ready decision. */
  flags: { blocked: boolean; held: boolean; needsYou: boolean; ready: boolean };
  /**
   * How never-started work starts: `on-request` waits for the captain's word (the board's Backlog),
   * `when-ready` starts by itself once nothing holds it (Queued).
   */
  startPolicy: "when-ready" | "on-request";
  /** Keys of the open tasks it waits on. */
  blockedBy: string[];
  /**
   * When each of those waits was recorded, by key; a key with no known time is absent, and so is
   * the whole field on an older home.
   */
  blockedSince?: Record<string, number>;
  /**
   * Started work waiting on one task: that task's key (`on`), the last task in its line of waits
   * when another (`end`), and that last task's hold - when it ends (`until`, epoch ms) or that it
   * waits for an app update. Absent otherwise, and on an older home.
   */
  waitChain?: { on: string; end?: string; until?: number; update?: true };
  /** The home’s dated start-wait line, also read by the first mate. */
  queueWait?: { line: string; since?: number };
  /**
   * Started work that went back to the backlog: when it went. It waits for Start with its work
   * kept. Absent otherwise, and on an older home.
   */
  backlogSince?: number;
  /** On a backlog parent that runs no program and nothing blocks: its open parts' status. */
  partsStatus?: "waiting" | "interrupted" | "working" | "starting" | "idle" | "queued" | "backlog";
  /** Its project's tags it carries, alphabetical, with who set each; absent while none. */
  tags?: { id: string; name: string; by: "decision" | "captain" | "firstmate" }[];
  /**
   * When the captain pinned it to the top of Tasks: the Tasks panel lists it in Pinned whatever its
   * state. Absent while it is not pinned, and on an older home.
   */
  pinnedAt?: number;
  /** Its parts: how many, how many are closed, and the closed ones' ids in the order they closed, oldest first (absent on an older home). */
  children: { total: number; closed: number; closedIds?: string[] };
  /** Reachable shown ready decision, null on hidden/working/closed tasks. */
  waitingCardId: string | null;
  /** A saved marked answer waits for the captain’s Done, even after it is read. */
  answerNoteId?: string;
  answerSince?: number;
  /** Desktop presentation only; leaves task status and operational waiting unchanged. */
  minimizedCardId?: string;
  /** Its waiting card settles with a merge: only that card's own button merges. */
  waitingCardMerges?: true;
  /** Its crewmate said it waits on the captain, card or no card. */
  captainWait?: true;
  requiredAction?: {
    cardId: string;
    state: "blocked" | "ready" | "deferred" | "confirmed" | "checked" | "cancelled";
    result: string;
  };
  /** The key of the task a crewmate filed it from; absent for one the captain asked for. */
  foundOn?: string;
  /** A crewmate filed it and the captain has not opened its record yet. */
  filingNew?: boolean;
  /**
   * A crew filing waiting in the backlog: `unread` before the first mate's verdict, `yours` after
   * it, with that verdict. Absent on any other row, and on an older home.
   */
  crewFiling?: { state: "unread" | "yours"; verdict?: string };
  /**
   * Open or underway work only: which of the six moves it allows now, and why not, by the task
   * record's own rule. The app checks again when a move runs.
   */
  moves?: Record<PanelTaskMove, PanelMoveAllowance>;
  /**
   * Where it runs when another computer runs it: that computer's name as the feed says it, where as
   * the row says it after the project (`on <name>`, or `as <user>` for another user of this
   * computer), both in the window's language, and, on open or underway work, the core's single
   * reach reading; `catchingUpSince` (epoch ms) while that computer is connected and still catching
   * up with the task. Absent for a task this computer runs.
   */
  place?: {
    name: string;
    where: string;
    reach?: "in-reach" | "connecting" | "reconnecting" | "out-of-reach";
    noNewWork?: true;
    /** Its computer is being updated: the row reads updating, never out of reach. */
    updating?: true;
    /** That update is a restart: the row reads restarting instead. */
    restarting?: true;
    catchingUpSince?: number;
  };
  assignee: string | null;
  model: string | null;
  repo: { name: string; branch: string } | null;
  /** First sentence of the latest report. */
  outcomeSummary: string | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  closedAt: number | null;
};

/** One project of the board: Scratch, or a managed repository. */
export type PanelProject = {
  id: string;
  key: string;
  name: string;
  /** The managed repository it lives in, by its name - its first one; null for Scratch. */
  repo: { name: string } | null;
  /** Every repository it holds, by name, first first; absent from an older app. */
  repos?: { name: string }[];
  archived: boolean;
  /**
   * Its own tags, alphabetical: which tasks qualify, a revision raised when that changes, and how
   * many tasks carry it. Absent while it has none, and on an older home.
   */
  tags?: { id: string; name: string; description: string; revision: number; tasks: number }[];
  counts: {
    needsYou: number;
    waitingOnYou: number;
    open: number;
    active: number;
    doneRecent: number;
  };
};

/**
 * `tasks.board`: open and underway work plus recently closed rows. Read with
 * `{ closed: false }` (`reads.subscribe("tasks.board", { closed: false }, listener)`),
 * it may leave out the closed rows until a panel that reads them whole asks.
 */
export type PanelTaskBoard = {
  /** Monotonic per change; a later value with a lower seq is stale. */
  seq: number;
  at: number;
  projects: PanelProject[];
  tasks: PanelTaskRow[];
  /**
   * Present when the closed rows were left out: the ids of the left-out rows
   * Tasks lists under Done, by project id, so a count can include them.
   */
  closedLeftOut?: { done: Record<string, string[]> };
};

/** One task a Drop task would name: a part, or a task waiting on it. */
export type PanelDropEffect = { key: string; title: string };

/**
 * `tasks.detail` (`reads.subscribe("tasks.detail", { id }, listener)`): one task in full - its
 * board row, the brief its crewmate ran from, its latest report, and while Drop task applies the
 * tasks it would name. A task that is not there is a read that fails: the listener is not called.
 */
export type PanelTaskDetail = PanelTaskRow & {
  /** The rendered brief its crewmate ran from. */
  brief: string;
  /** The latest complete report. */
  outcome: string | null;
  /** The newest failure or interruption in plain words, or null. */
  problem: string | null;
  /**
   * Present only while Drop task applies: what it would affect. Send the
   * keys back as the move's `review`; open parts refuse the drop.
   */
  dropEffects?: {
    parts: (PanelDropEffect & { started: boolean })[];
    waiting: PanelDropEffect[];
    underway: PanelDropEffect[];
  };
};

/** `feed.recent`: one line of the activity feed, oldest first in the array. */
export type PanelFeedLine = {
  /** The line's tone, as the app's own feed colors it. */
  kind: "info" | "ok" | "warn" | "danger" | "you";
  text: string;
  at: number;
  /** The task the line is about, by key; a task-less line has none. */
  taskKey?: string;
  /**
   * What happened, for a line about a task: the record's own name for the
   * event it was written from (`report`, `dispatched`, `landed`, ...).
   */
  event?: string;
};

/**
 * One of the captain's open pull requests where their projects live - a
 * merge request on GitLab - read by the app through their own sign-in: the
 * row a panel renders, already shaped. `checks` is the one reading the
 * row's status dot needs.
 */
export type PanelForgeChange = {
  /** Where it lives, as a host name ("github.com", "gitlab.com"). */
  host: string;
  /** The project, as `owner/name`; on GitLab its whole path, `group/subgroup/name`. */
  project: string;
  number: number;
  /** The host's own name for it, to show: `#12` on GitHub, `!4` on GitLab. */
  label?: string;
  title: string;
  /** The change's own page, for the captain to open. */
  url: string;
  draft: boolean;
  checks: "passed" | "failed" | "pending" | "none";
  updatedAt: string | null;
};

/**
 * `forge.changes`: the captain's open pull requests, newest first.
 * `signedIn` false means the app has no sign-in where projects live - the
 * rows are empty and that is not a failure; `reachable` false means a host
 * could not be read this time, and the rows are empty until it can.
 */
export type PanelForgeChanges = {
  signedIn: boolean;
  reachable: boolean;
  changes: PanelForgeChange[];
};

/**
 * One automation rule, as `automation.list` gives it: a schedule Firstmate
 * runs with a saved prompt (docs/automation.md). A `draft` never runs until
 * the captain turns it on. `nextFire` is null unless the rule is running,
 * and always for an `event` rule, which runs when an integration's event
 * arrives and says so in `when`; times are epoch milliseconds.
 */
export type PanelAutomationRule = {
  id: string;
  /** Absent when nobody named it. */
  name?: string;
  state: "draft" | "enabled" | "paused" | "completed";
  spec:
    | { kind: "every"; minutes: number }
    | { kind: "daily"; hour: number; minute: number; timeZone?: string }
    | { kind: "weekly"; days: number[]; hour: number; minute: number; timeZone: string }
    | { kind: "once"; at: number }
    | { kind: "event"; integration: string; event: string };
  prompt: string;
  projectId?: string;
  revision: number;
  nextFire: number | null;
  lastFired: number | null;
  captainRequested: boolean;
  /** What an event rule listens for, in plain words ("When an item arrives in Stand-in"). */
  when?: string;
};

/**
 * `automation.list`'s answer: every rule, or the app's words for why the
 * rules cannot be read now with the rules as they were last read - never
 * an empty list in their place.
 */
export type PanelAutomationRules =
  | { state: "ready"; rules: PanelAutomationRule[] }
  | { state: "unavailable"; reason: string; rules: PanelAutomationRule[] };

/**
 * One job the captain asked to keep running past its task's close, as
 * `automation.kept` gives it (docs/leftover-programs.md, "Kept running"):
 * its label, the computer it runs on (`computer` null for the computer the
 * first mate lives on) and that computer's name, the account it runs as,
 * the task that set it up, when its close kept it, how its last check went
 * and how a remove that did not finish went. Times are epoch milliseconds.
 */
export type PanelKeptJob = {
  id: string;
  label: string;
  computer: string | null;
  computerName: string;
  account: string;
  task: string;
  key: string;
  at: number;
  checked?: { at: number; outcome: "running" | "not-running" | "timed-out" | "unreachable" };
  removeFailed?: { at: number; outcome: "failed" | "timed-out" | "unreachable"; exitCode?: number };
};

/** `automation.kept`'s answer: every kept job, oldest first. */
export type PanelKeptJobs = { jobs: PanelKeptJob[] };

/** A task in a project's batch: its key (null for a task no longer recorded) and title. */
export type PanelBatchTask = { taskId: string; key: string | null; title: string };

/**
 * The open batch's checks as the app's last pass read them, at its
 * version: counted by state, with the failed ones' names. Kept in memory,
 * so it is null after a restart until the next pass reads it.
 */
export type PanelBatchChecks = {
  head: string;
  at: number;
  passed: number;
  failed: number;
  /** Queued or running. */
  running: number;
  failedNames: string[];
};

/**
 * One project on batched pull requests, as `batches.list` gives it
 * (docs/forge.md, "The Batches panel"). Times are epoch milliseconds.
 */
export type PanelBatchRepo = {
  repoId: string;
  name: string;
  /** The project it belongs to, as `view.focusedProjectId` names it. */
  projectId: string | null;
  /** Where the project lives, in the host's own name (GitHub), or null. */
  place: string | null;
  /** The batch gap in minutes, or null for none. */
  gap: number | null;
  /** When the next batch may form under the gap, or null for at once. */
  nextBatchAt: number | null;
  /** When the captain paused new batches, or null while they form; absent from a home before batch controls. */
  paused?: number | null;
  /** Waiting-line practice ran against a verified snapshot of the currently held batch. */
  practiceOnHeld?: boolean;
  /** Waiting-line practice ran against the early run's commit of the stale held batch ahead. */
  practiceOnTrial?: boolean;
  /** The approved changes waiting, in approval order. */
  line: (PanelBatchTask & {
    at: number;
    afterKey: string | null;
    fix: boolean;
    practice?: "fits" | "rebuilding" | "waiting-repair";
    practiceAheadKey?: string | null;
    /** Key of the unmerged change practice skipped it for, with no `practice` result of its own. */
    practiceWaitsKey?: string;
    /** It clashes on the early run's commit, with no `practice` result of its own. */
    practiceClashes?: boolean;
    /** No reading: the open batch ahead is stale with no early run to count on. */
    practiceWaitsBatch?: boolean;
  })[];
  open: {
    number: number | null;
    url: string | null;
    /** Its version, which `project-batch-control`'s stop names. */
    head?: string;
    since: number;
    members: PanelBatchTask[];
    hold: {
      reason: "checks" | "merge-way" | "rules";
      at: number;
      checks: string[];
      detail: string | null;
    } | null;
    /** In the host's own merge queue. */
    queued: boolean;
    /** Its members changed: it is combined again. */
    stale: boolean;
    /** The declared fixes for its hold, by key. */
    fixKeys: string[];
    /**
     * Ready to merge, the members whose crewmates have not yet answered your newer words, each
     * since the batch first waited for it; absent with none, and from an older home.
     */
    waits?: (PanelBatchTask & { since: number })[];
    checks: PanelBatchChecks | null;
    /**
     * The task repairing its hold: the one recorded as its repair, or a held batch of one's own
     * change (`own`); `fixing` when it declared it the hold's fix. Null with neither, or unheld.
     */
    repair:
      | (PanelBatchTask & {
          own: boolean;
          fixing: boolean;
          /** The open review, or repair assessment, of its task; absent from an older home. */
          review?: PanelBatchTask | null;
        })
      | null;
    /** It waits for its repair's fix after changes were sent back. */
    awaitsFix: boolean;
    /** Its repair declared that a rerun passed the failed checks at its version. */
    passed: boolean;
    /** The failed checks that declaration names; absent with none, or from an older home. */
    passedChecks?: string[];
    /** A declared fix joins it at the next pass; absent from an older home. */
    fixJoins?: boolean;
    checkingFix: PanelBatchTask | null; // the declared fix its checks run with before approval
    /**
     * The early run with a declared fix while it stands, failed or passed included: when its
     * commit was pushed and how its checks last read; absent from an older home.
     */
    fixRun?: (PanelBatchTask & { since: number; outcome: "running" | "failed" | "passed" }) | null;
  } | null;
  /** The changes left out: why, the change ahead each clashes with, and what says its next step. */
  leftOut: (PanelBatchTask & {
    reason: string;
    aheadKey: string | null;
    /** The open review, or repair assessment, of its task. */
    review: PanelBatchTask | null;
    /** Its kept approval covers a newer version, which goes in line once its checks pass. */
    rejoins: boolean;
    /** An outside pull request its kept approval merges alone. */
    alone: boolean;
  })[];
  /** The batches that ended in the last day, oldest first. */
  finished: {
    number: number;
    url: string | null;
    formed: number;
    ended: number;
    outcome: "merged" | "closed";
    /** Closed by the captain's Stop. */
    stopped?: boolean;
    /** How many times it was held. */
    holds: number;
    members: PanelBatchTask[];
  }[];
};

/** `batches.list`'s answer: each project on batched pull requests, or whose record still holds a batch. */
export type PanelBatches = { repos: PanelBatchRepo[] };

/**
 * `tasks.search` (`reads.subscribe("tasks.search", { query }, listener)`): closed work the board no
 * longer lists - done before its seven days, or dropped - whose key or title holds the words,
 * newest first, at most 50: an answer of 50 may have been cut, so ask for narrower words. Nothing
 * is read for empty words.
 */
export type PanelTaskSearch = PanelTaskRow[];

// The knowledge reads' types live in their own file, which the generator
// renders here, in this order (scripts/generate-personal-env.ts).
export type * from "./knowledgeContracts";

// --- the app's settings ---------------------------------------------------------

/**
 * The app settings a panel may read through `settings.current`, by their action catalog names, each
 * with the value it delivers. Any other setting is unreadable: the host refuses the read, the panel's
 * console says so, and the listener is never called. That differs from a read the manifest does not
 * declare, which throws at the call.
 */
export type PanelSettingValues = {
  theme: { theme: "dark" | "light" };
  /** Each place's chosen font family; a place left out uses Infinitary's own. */
  font: { fonts: { app?: string; reading?: string; code?: string } };
  "window-wash": { strength: number };
  "window-size": { size: number };
  "crew-model-names": { visible: boolean };
  /** Whether the ambient music is on, paused by the captain, its style and its volume in percent. */
  "ambient-music": { on: boolean; paused: boolean; style: string; volume: number };
  notifications: { enabled: boolean };
  /** The app's per-task cost limit, in estimated US dollars, or none. */
  "cost-limit": { limit: { usd: number } | { none: true } };
  "summary-point": { point: "automatic" | "model" | 150000 | 200000 | 300000 | 500000 };
  "personal-resources": { enabled: boolean };
  /** Whether the captain's own panels are on. */
  "panels-switch": { enabled: boolean };
};
export type PanelSettingName = keyof PanelSettingValues;
/** What `settings.current` delivers: each named setting's value, by name. */
export type PanelSettings<N extends PanelSettingName = PanelSettingName> = {
  [K in N]: PanelSettingValues[K];
};

/** The value each read delivers. */
export type PanelReadValue<N extends PanelReadName> = N extends "computers.resources"
  ? PanelComputerResources
  : N extends "quota.snapshot"
    ? PanelQuotaSnapshot
    : N extends "tasks.board"
      ? PanelTaskBoard
      : N extends "tasks.detail"
        ? PanelTaskDetail
        : N extends "tasks.search"
          ? PanelTaskSearch
          : N extends "forge.changes"
            ? PanelForgeChanges
            : N extends "automation.list"
              ? PanelAutomationRules
              : N extends "automation.kept"
                ? PanelKeptJobs
                : N extends "batches.list"
                  ? PanelBatches
                  : N extends "knowledge.collections"
                    ? PanelKnowledgeCollections
                    : N extends "knowledge.graph"
                      ? PanelKnowledgeGraph
                      : N extends "knowledge.concepts"
                        ? PanelKnowledgeConcepts
                        : N extends "knowledge.findings"
                          ? PanelKnowledgeFindings
                          : N extends "knowledge.entry"
                            ? PanelKnowledgeEntryRead
                            : N extends "knowledge.directions"
                              ? PanelKnowledgeDirections
                              : N extends "knowledge.direction"
                                ? PanelKnowledgeDirectionRead
                                : N extends "settings.current"
                                  ? PanelSettings
                                  : PanelFeedLine[];

// --- the app's own record, through SQL -------------------------------------

/**
 * The published views of the app's own record: what `manifest.json` `sql`
 * may name, and the only names a query can reach. Each name carries its
 * version, and a query names it exactly - there is no plain `v_usage`. A
 * view whose shape has to break ships as the next `_vN` beside the old one,
 * which stays for two releases; adding a column never changes the name.
 */
export type SqlViewName =
  | "v_version_v1"
  | "v_tasks_v1"
  | "v_task_events_v1"
  | "v_usage_v1"
  | "v_feed_v1"
  | "v_quota_windows_v1"
  | "v_routing_v1"
  | "v_placements_v1"
  | "v_projects_v1"
  | "v_repos_v1"
  | "v_task_time_v1";

/** A value bound to a `?` in the query, in order. */
export type SqlParam = string | number | null;

/**
 * One read-only `SELECT` over the views the manifest declared: at most 4 KB
 * of SQL and 32 params. Only the first statement is run.
 */
export type SqlQuery = { sql: string; params?: SqlParam[] };

/** A cell: text, a number, or null. Null is "not recorded", never zero. */
export type SqlValue = string | number | null;

/**
 * An answer: the column names in order, one object per row keyed by them,
 * and whether the host cut the answer short (at 2,000 rows or 256 KB).
 */
export type SqlRows = {
  columns: string[];
  rows: Record<string, SqlValue>[];
  truncated: boolean;
  elapsedMs: number;
};

/**
 * Why a query was not run, or was stopped:
 * `sql_view_not_declared` it reaches a name the manifest's `sql` does not
 * list (a table is never reachable); `sql_not_readonly` it is not a read;
 * `sql_invalid` SQLite cannot run it as written; `sql_timeout` it ran past
 * 250 ms and was stopped; `sql_too_large` the query or one row is over the caps.
 */
export type SqlRefusalCode =
  | "sql_view_not_declared"
  | "sql_not_readonly"
  | "sql_invalid"
  | "sql_timeout"
  | "sql_too_large";

export type SqlRefusal = { refused: SqlRefusalCode; message: string };

/** What a query delivers: rows, or the refusal (`"refused" in answer`). */
export type SqlAnswer = SqlRows | SqlRefusal;

/**
 * The app's own data, served read-only. `subscribe` delivers the current
 * value as soon as the host has it and again on every change, and the
 * returned function stops it. Only a read the manifest's `reads` names is
 * served: any other name throws, so the declaration is the grant. A panel
 * renders these; it never writes the app.
 *
 * `subscribe("tasks.detail", { id }, listener)` reads one task in full,
 * by the id `tasks.board` gave it, again whenever it changes.
 *
 * `subscribe("tasks.search", { query }, listener)` finds closed work the
 * board no longer lists by a key or the words of a title.
 *
 * `subscribe("settings.current", { names }, listener)` reads the named app
 * settings (`PanelSettingValues`), again whenever one changes.
 *
 * `subscribe("sql", query, listener)` runs a read-only query over the views
 * the manifest's `sql` names, and runs it again whenever the app's record
 * changed; an unchanged answer is not delivered twice. A manifest with no
 * `sql` is served no query.
 */
export type PanelReads = {
  subscribe: {
    <
      N extends Exclude<
        PanelReadName,
        | "tasks.detail"
        | "tasks.search"
        | "knowledge.graph"
        | "knowledge.concepts"
        | "knowledge.findings"
        | "knowledge.entry"
        | "knowledge.directions"
        | "knowledge.direction"
        | "settings.current"
      >,
    >(
      name: N,
      listener: (value: PanelReadValue<N>) => void,
    ): () => void;
    (
      name: "tasks.board",
      args: { closed?: false },
      listener: (value: PanelTaskBoard) => void,
    ): () => void;
    (
      name: "tasks.detail",
      args: { id: string },
      listener: (value: PanelTaskDetail) => void,
    ): () => void;
    (
      name: "tasks.search",
      args: { query: string },
      listener: (value: PanelTaskSearch) => void,
    ): () => void;
    (
      name: "knowledge.graph",
      args: { scope: string; focus?: string; hops?: 1 | 2; query?: string },
      listener: (value: PanelKnowledgeGraph) => void,
    ): () => void;
    (
      name: "knowledge.concepts",
      args: { scope: string; query?: string; page?: number },
      listener: (value: PanelKnowledgeConcepts) => void,
    ): () => void;
    (
      name: "knowledge.findings",
      args: {
        scope: string;
        query?: string;
        filter?: "all" | "recheck" | "differing";
        page?: number;
      },
      listener: (value: PanelKnowledgeFindings) => void,
    ): () => void;
    (
      name: "knowledge.entry",
      args: { id: string; revision?: number },
      listener: (value: PanelKnowledgeEntryRead) => void,
    ): () => void;
    (
      name: "knowledge.directions",
      args: { scope: string; query?: string; page?: number },
      listener: (value: PanelKnowledgeDirections) => void,
    ): () => void;
    (
      name: "knowledge.direction",
      args: { id: string; page?: number },
      listener: (value: PanelKnowledgeDirectionRead) => void,
    ): () => void;
    <N extends PanelSettingName>(
      name: "settings.current",
      args: { names: N[] },
      listener: (value: PanelSettings<N>) => void,
    ): () => void;
    (name: "sql", query: SqlQuery, listener: (answer: SqlAnswer) => void): () => void;
  };
};

// --- the cards a panel puts up -------------------------------------------------

/**
 * How wide a card asks to be on the stack: `regular` (560 px), `wide` (the
 * default, up to 800 px) or `full` (the stage). The stage gives way to the
 * side panels first, as it does for every card.
 */
export type PanelCardWidth = "regular" | "wide" | "full";

/**
 * How tall a card is: `content` (the default) grows with its view up to
 * the stage, the card scrolling it; `fill` takes the stage's height and its
 * view fills it, scrolling on its own, so a view can keep a row of its own
 * in place - a toolbar on top, a foot under its list.
 */
export type PanelCardHeight = "content" | "fill";

/**
 * One card a panel puts up on the main card stack. `view` names one of the
 * panel's card views, the file `cards/<view>.tsx` beside `panel.tsx`; the
 * app draws the card's title row - its title, then "yours" or its maker's
 * name - and its Hide, and the view draws the rest.
 */
export type PanelCardEmit = {
  /**
   * The card's id within this panel. An open card with this id is revised
   * in place - its view, title, width and data replaced - and its view
   * hears the new data; absent, the app gives the new card an id of its own.
   * Up to 64 letters, digits and `_.:-`.
   */
  id?: string;
  view: string;
  /** Sentence case, at most 80 characters. */
  title: string;
  width?: PanelCardWidth;
  height?: PanelCardHeight;
  /** Handed to the card's view as `card.data`: JSON, at most 3,072 bytes. */
  data?: StoreValue;
};

/** One of this panel's open cards, as `cards.open()` lists them. */
export type PanelOpenCard = {
  id: string;
  view: string;
  title: string;
  width: PanelCardWidth;
  height: PanelCardHeight;
  /** It is the entry on screen now. */
  shown: boolean;
};

/**
 * The cards this panel has on the main card stack, any number of them (at
 * most 50 open at once). A card put up from the captain's own click or key
 * inside the panel or the card comes to the front; one put up otherwise
 * waits behind the card they are reading, marked new. Nothing a card does is
 * saved: Hide, a relaunch, or turning the panels off takes it away.
 */
export type PanelCards = {
  /** Puts a card up, or revises the open one with its id; resolves to the card's id. */
  emit: (card: PanelCardEmit) => Promise<string>;
  /** Takes one of this panel's cards off the stack; an id that is not open does nothing. */
  close: (id: string) => Promise<void>;
  /** This panel's open cards, newest first. */
  open: () => Promise<PanelOpenCard[]>;
};

/**
 * How an ask came: `click`, the button's own click in the panel's header;
 * `key`, a key or command search running the command that presses it. A
 * panel may treat them apart: a click on a search button opens or closes
 * the search, its key always opens it.
 */
export type PanelAskVia = "click" | "key";

/**
 * The asks the app pushes into a panel: a press of one of its header
 * buttons that puts up no card (and the command that presses it), by the
 * button's id. The app brings a collapsed panel out first and gives its page
 * the keyboard, so the panel can put focus where the button points (its
 * search field, say).
 */
export type PanelAsks = {
  subscribe: (listener: (button: string, via: PanelAskVia) => void) => () => void;
  /**
   * F6 brought the keyboard into the panel: put focus where a person starts
   * in it, such as its list. The app has already given the panel's page
   * focus; a panel that does nothing keeps focus where it last had it.
   */
  onFocus: (listener: () => void) => () => void;
};

/**
 * The card a card view draws: its id, the data it was last put up with,
 * and the place it keeps. Only the shown card runs a page, so a card the
 * captain pages away from is born again when they page back: `kept` is what
 * it last kept, handed back at that birth, and `keep` stores a new place.
 */
export type PanelCard = {
  id: string;
  data: StoreValue;
  /**
   * How many times the card was put up: 1, and one more each time an emit
   * revised it, with new data or the same. A view that acts on what it was
   * put up with - focus the field its data names - acts when this moves,
   * and keeps the one it answered (`keep`) so a page born again does not
   * act twice.
   */
  revision: number;
  /**
   * What this card last kept with `keep`, as its page was born: null until
   * it keeps something. A later `keep` does not change it for this page.
   */
  kept: StoreValue;
  /**
   * Keeps the card's place - its scroll, its tab, a filter - on its entry
   * in the stack, until Hide takes the card away: JSON, at most 4,096
   * bytes. Never saved across a relaunch.
   */
  keep: (value: StoreValue) => Promise<void>;
};

// --- pointing at the app's own things -------------------------------------------

/** A box in the panel's own page, in CSS pixels from its top-left corner. */
export type PanelBox = { top: number; right: number; bottom: number; left: number };

/**
 * Pointing at the app's own tasks and cards, for a panel that reads
 * `tasks.board`: each names a task or a card by the id that read gave it.
 * Opening a task, bringing a card forward and aiming count only from the
 * captain's own click or key in this panel or card; one made otherwise
 * does nothing and answers false. Resting on a task needs no click.
 * `draft` names nothing of the app's, so any panel may.
 */
export type PanelPoint = {
  /**
   * Opens a task as a Tasks row does: restore put-aside cards, then show its
   * waiting decision, deferred action, newest showable card or record.
   */
  openTask: (taskId: string) => Promise<boolean>;
  /** Opens a task's record at the front of the stack, even while a card of it waits. */
  openRecord: (taskId: string) => Promise<boolean>;
  /**
   * The task the pointer or the keyboard rests on, with its box in this
   * page, or null to let go: the app opens the crew summary beside it,
   * adding where the page sits in the window. `part` is the part of a task
   * key it rests on: `project` opens the summary of that task's project
   * instead; none, or `number`, the task's.
   */
  peekTask: (peek: { taskId: string; box: PanelBox; part?: "project" | "number" } | null) => void;
  /** Rest on a line returned by feed.recent; the host checks the recorded line. */
  peekLine: (peek: { line: PanelFeedLine; box: PanelBox } | null) => void;
  /**
   * Brings a task's waiting card forward on the stack, by the
   * `waitingCardId` the read gave; answers whether it came forward.
   */
  showCard: (cardId: string) => Promise<boolean>;
  /**
   * In a card view: while this card is the one on screen, the captain's
   * next message is about this task, as it is about a task whose record is
   * shown. Null lets go. Only a task the read lists.
   */
  aim: (taskId: string | null) => Promise<boolean>;
  /**
   * Puts words at the head of the captain's next message, in the main
   * message field, with the keyboard there and the caret after them for them
   * to finish or change; what they had typed stays after them, and nothing is
   * sent until they send it. Any panel may: one line of at most
   * `PANEL_DRAFT_MAX` characters. Counts only from their own click or key in
   * this panel or card, and answers false while the message field is held
   * (a recording, for one).
   */
  draft: (text: string) => Promise<boolean>;
  /**
   * Opens Settings at one of its sections, by id (`automation`, say), and hands that section `item`
   * to show - an id the section knows, such as an automation rule's - which the section reads once
   * and ignores when it knows no such item. Any panel may; counts only from their own click or key
   * in this panel or card, and answers false for a section this window does not offer.
   */
  openSettings: (section: string, item?: string) => Promise<boolean>;
  /**
   * Focuses the window on one project, by the id the board gave it, or on
   * every project with null: the same focus as the top bar's project pill
   * (`view.focusedProjectId`). Counts only from their own click or key in
   * this panel or card; answers false for a project the board does not list.
   */
  focusProject: (projectId: string | null) => Promise<boolean>;
};

/** The most a panel's `point.draft` puts in the message field. */
export const PANEL_DRAFT_MAX = 500;

/**
 * What the captain has open, pushed in by the app for a panel that reads
 * `tasks.board`; empty for any other panel.
 */
export type PanelView = {
  /** The tasks whose records are open on the stack, shown or paged away. */
  openTaskIds: string[];
  /** The task of the entry on screen now - a record, a task's browser, or a card's aim - or null. */
  shownTaskId: string | null;
  /**
   * The task the pointer or the keyboard rests on anywhere in the window - a
   * Tasks row or tile, a crewmate, a task key in a card, a thread, an
   * Activity line - or null. A panel draws it as its own rest, without the
   * summary (INF-237).
   */
  litTaskId: string | null;
  /**
   * The project the window is focused on (the top bar's project pill), or
   * null for every project. A panel that lists tasks narrows to it.
   */
  focusedProjectId: string | null;
};

/**
 * The key one of the panel's own commands has now (its manifest's
 * `commands`), as this computer draws it - `⌘J` on a Mac, `Ctrl+J` on
 * Linux - and as `aria-keyshortcuts` names it: spread it onto the control
 * that does what the command does, `<Button {...keys.find}>`, and the
 * control shows the key after its words. A two-key shortcut has no
 * `aria-keyshortcuts`. `data-key-command` names the command on the
 * control, so a mouse click on it shows its key at the bottom of the
 * window, as a click on the window's own controls does; a control that
 * draws the key itself passes it on with `aria-keyshortcuts`.
 */
export type PanelCommandKeys = {
  keys: string;
  "aria-keyshortcuts"?: string;
  "data-key-command"?: string;
};

/**
 * The panel's own commands that have a key now, by the command's id in the
 * manifest; a command with no key is not listed. The app pushes it again
 * whenever a key changes in Keyboard settings.
 */
export type PanelKeys = Readonly<Record<string, PanelCommandKeys>>;

// --- moving tasks -----------------------------------------------------------------

/** The effects of Drop task the captain reviewed: the keys `tasks.detail`'s `dropEffects` listed. */
export type PanelDropReview = { parts: string[]; waiting: string[]; underway: string[] };

/** What a move did: the app took it, or why not in its own words, with nothing written. */
export type PanelMoveResult = { ok: true } | { ok: false; text: string };

/**
 * The moves a panel that asked for them (`manifest.json` `"moves": true`)
 * makes on the captain's tasks. A move counts only from their own click or
 * key in this panel or card, runs the same path and checks as the task
 * record's buttons, and lands on the task's record as theirs. Drop task on
 * never-started work sends the `review` its `tasks.detail` listed.
 */
export type PanelTasks = {
  run: (taskId: string, move: PanelTaskMove, review?: PanelDropReview) => Promise<PanelMoveResult>;
  /**
   * Pin a task to the top of Tasks, or unpin it (`pinned` false): a fact on
   * its own record, written on the captain's own click or key in this page,
   * like a move. A refusal comes back as the app's words.
   */
  pin: (taskId: string, pinned: boolean) => Promise<PanelMoveResult>;
};

/** An app setting a panel may change (`manifest.json` `"actions"`): a line of the app's action catalog, the same one the first mate changes it through. */
export type PanelChangeSetting =
  | "account-pause"
  | "account-prefer"
  | "account-use-on"
  | "account-rename"
  | "ambient-away"
  | "ambient-music"
  | "ambient-own-style"
  | "automation-edit"
  | "automation-pause-all"
  | "automation-state"
  | "card-size"
  | "copy-stop"
  | "cost-limit"
  | "crew-grouping"
  | "crew-model-names"
  | "crew-reasoning"
  | "crew-slots"
  | "crew-slots-reset"
  | "crew-speed"
  | "custom-connection-file"
  | "decision-model"
  | "decision-use-off"
  | "device-fix-work"
  | "device-keep"
  | "device-rename"
  | "device-try-again"
  | "dictation"
  | "firstmate-account"
  | "firstmate-model"
  | "font"
  | "home-move-cancel"
  | "inbox-link"
  | "integration-check"
  | "integration-settings"
  | "kept-job-check"
  | "language"
  | "model-pins"
  | "models-check"
  | "notifications"
  | "panel"
  | "panel-collapse"
  | "personal-resources"
  | "private-site-remove"
  | "project-batch-answer"
  | "project-batch-control"
  | "project-move"
  | "project-name"
  | "project-runs-on"
  | "project-settings"
  | "projects-folder"
  | "refresh-usage"
  | "release-page"
  | "runbook"
  | "runbook-copy"
  | "show-in-dock"
  | "show-whats-new"
  | "side-by-side-views"
  | "start-at-login"
  | "summary-point"
  | "theme"
  | "update-channel"
  | "update-check"
  | "usage-unit"
  | "voice-model"
  | "window-size"
  | "window-wash";

/**
 * The settings a panel that names them (`manifest.json` `"actions"`) changes,
 * and for one from elsewhere that the captain agreed to. A change counts only
 * while their own click or key is in this panel or card, as a task move does;
 * it runs as theirs, through the same checks as Settings, and
 * Activity names the panel it came from. `value` is what the setting's
 * catalog line takes, such as `{ theme: "light" }` for `theme`; a refusal
 * comes back as the app's words, with nothing changed.
 */
export type PanelSettingChanges = {
  change: (action: PanelChangeSetting, value: Record<string, unknown>) => Promise<PanelMoveResult>;
};

// --- the panel on its rail --------------------------------------------------------

/**
 * One part of what a collapsed panel says it holds: short words, the one
 * that matters strong, or a line (`PanelSummaryLine`). The header draws
 * whole parts only, in order, and leaves out whole each part that does not
 * fit; an `onRest` part it never draws, such as a zero that would push the
 * news out. Resting on the summary, or its keyboard focus, reads every part
 * whole while any is left out, and assistive technology always does.
 */
export type PanelSummaryPart =
  | { text: string; strong?: boolean; onRest?: boolean }
  | PanelSummaryLine;

/**
 * The newest thing a collapsed panel holds, as one line that takes its
 * title's place in the header: a dot in the line's tone, a short lead in
 * mono (a task's key), then the words, cut where the header runs out and
 * read whole while the pointer rests on them. A new line rises in and the
 * one it replaces lifts out; a click on it, or Enter, opens the panel.
 */
export type PanelSummaryLine = {
  /** The words, at most 500 characters. */
  line: string;
  /** A short lead before the words, at most 32 characters, such as a task key. */
  lead?: string;
  /** The dot's color, as the app's own feed colors a line. */
  tone?: PanelFeedLine["kind"];
  /** The recorded feed line to read on rest, checked against feed.recent. */
  feed?: PanelFeedLine;
};

/**
 * The panel on its rail, from its own code: its page keeps running while
 * it is collapsed, so it can say what it holds, and - with `presence`
 * `{ "code": true }` - whether it shows at all.
 */
export type PanelRail = {
  /** It is collapsed now: its page runs on, out of sight. */
  collapsed: boolean;
  /**
   * What it holds, drawn by the app in its header while it is collapsed: at most four parts of at
   * most 32 characters, such as `[{ text: "2 waiting", strong: true }, { text: "1 working" }]`. One
   * of them may be a line instead (`PanelSummaryLine`), such as `[{ line: "merged", lead: "FI3-12",
   * tone: "ok" }, { text: "now" }]`: it takes the title's place while it shows. Null clears it.
   */
  summarize: (parts: PanelSummaryPart[] | null) => void;
  /**
   * Shows the panel on its rail, or takes it off while its page runs on out of sight. Only a panel
   * whose `presence` is `{ "code": true }` decides: such a panel starts off its rail until it says
   * `show(true)`. Off its rail, `why` (at most 60 characters, such as "There are no tasks yet") is
   * what command search says beside a command that would press into it; without one, the app says
   * the panel has nothing to show.
   */
  show: (shown: boolean, why?: string) => void;
  /**
   * One of its own commands, by its `manifest.json` id, cannot run now, and why (at most 60
   * characters, such as "SCR has no tags yet"): command search lists it with those words and
   * refuses it. Null takes the words back.
   */
  refuse: (command: string, why: string | null) => void;
};

/**
 * One integration a panel uses, as `manifest.json` `integrations` names it:
 * the connection by its name or id (as Settings -> Integrations shows it),
 * the actions it calls, the events it hears, and why, in the panel's own
 * words, which an approval card shows as the panel's.
 */
export type PanelIntegrationUse = {
  /** The connection's name or id, such as `github`. */
  integration: string;
  /** The actions it calls, such as `["read"]`. */
  actions?: string[];
  /** The events it hears, such as `["workflow_run_finished"]`. */
  events?: string[];
  /** One line of why, which the approval card shows as the panel's. */
  why: string;
};

/**
 * An integration's answer, the same one the first mate and a crewmate get:
 * words, or a refusal that says why and what to do. `refused: "refused"`
 * means the app or the captain's rule turned it down (paused, off, asking
 * the captain, an unknown outcome); `"invalid"` means the call itself was
 * wrong (an unknown name, an input that does not fit).
 */
export type PanelIntegrationAnswer = { text: string; refused?: "refused" | "invalid" };

/** One thing an integration told, by the place's own id, in one line. */
export type PanelIntegrationEventItem = { id: string; summary: string };

/**
 * The integrations a panel reaches (`PanelProps.integrations`,
 * `ServerContext.integrations`): the same three verbs a crewmate's
 * integrations command has, with the same answers, plus the events its
 * manifest names. A panel sees only the connections its manifest names.
 */
export type PanelIntegrations = {
  /** The connections its manifest names, with their health and the rules of the actions it uses. */
  list: () => Promise<Record<string, unknown>[]>;
  /** One connection's actions it uses, what each does and its input's JSON Schema; a refusal when unnamed. */
  show: (name: string) => Promise<Record<string, unknown> | PanelIntegrationAnswer>;
  /** Run one action it names; the answer or a refusal, never a throw for the place's own refusal. */
  call: (name: string, action: string, input?: unknown) => Promise<PanelIntegrationAnswer>;
  /**
   * Hear one event its manifest names, by the connection as the manifest
   * spells it: the app looks on the event's own cadence and hands over what
   * arrived since. Returns the unsubscribe.
   */
  on: (
    name: string,
    event: string,
    listener: (items: PanelIntegrationEventItem[]) => void,
  ) => () => void;
};

// --- files a panel shows -------------------------------------------------------

/**
 * The kinds of file the app's own viewer shows, as a file's own first bytes
 * say: a PDF, a video (MP4, MOV, M4V, WebM), a picture (PNG, JPEG, WebP,
 * GIF) or a sound (MP3, M4A, WAV).
 */
export type PanelKeptFileKind = "pdf" | "video" | "picture" | "sound";

/** One file a panel's `server.ts` kept (`context.files.keep`), for its pages to show. */
export type PanelKeptFile = {
  /** What `props.files.show` takes: 32 hex, the same for the same bytes. */
  id: string;
  /** The name the viewer shows and Save to Downloads gives it. */
  name: string;
  /** Its size in bytes. */
  size: number;
  kind: PanelKeptFileKind;
};

/**
 * Keeping a file for the panel's pages to show (docs/personal-panels.md,
 * "Files a panel shows"). `keep` copies the file at an absolute path on
 * this computer into the panel's own kept files and answers what to show
 * it by. It rejects with words saying why for a link, a folder, the app's
 * own sign-ins or keys, an empty file, a file over 1 GB, a PDF over 256 MB
 * or a kind the viewer does not show, judged by the file's own bytes,
 * never its name. A panel keeps at most 2 GB: a keep past that lets its
 * oldest files go first. Keeping the same bytes again names them anew and
 * makes them the newest. The copies go when the panel is removed.
 */
export type ServerFiles = {
  keep: (path: string, options?: { name?: string }) => Promise<PanelKeptFile>;
};

/**
 * Showing a kept file (`PanelProps.files`): `show` opens it in the app's own
 * viewer over the window, only while this page holds the window's focus
 * after the captain's own click or key in it, and answers whether it opened.
 * Call it from that click's or key's own handler: once the captain has
 * moved elsewhere it opens nothing and answers false, and so does an id
 * this panel's server does not keep. It rejects in a panel with no
 * `server.ts` and for a value that is not a kept file's id.
 */
export type PanelShownFiles = {
  show: (id: string) => Promise<boolean>;
};

/** What the host hands a panel component on every render. */
export type PanelProps = {
  /** The extension's id: its directory name in the personal workspace. */
  id: string;
  /** The extension's slice of the shared store, already bound to `id`. */
  store: PanelStore;
  /**
   * Runs one of the extension's `server.ts` actions in the core and returns
   * what it returned. Rejects with the action's error message.
   */
  invoke: <T = unknown>(action: string, input?: unknown) => Promise<T>;
  /** The app's own reads the manifest declared (`reads`), read-only. */
  reads: PanelReads;
  /** The integrations the manifest names (`integrations`), under each action's own rule. */
  integrations: PanelIntegrations;
  /** Showing a file its `server.ts` kept in the app's own viewer, on the captain's press. */
  files: PanelShownFiles;
  /** The shell's theme; the design tokens already follow it. */
  theme: PanelTheme;
  /** The cards this panel puts up on the main card stack (emitCard). */
  cards: PanelCards;
  /** Presses of its header buttons that ask the panel itself. */
  asks: PanelAsks;
  /** Pointing at the app's own tasks and cards; a panel that reads `tasks.board` may. */
  point: PanelPoint;
  /** What the captain has open, for a panel that reads `tasks.board`. */
  view: PanelView;
  /** The keys its own commands have now, by command id, for the controls that do the same. */
  keys: PanelKeys;
  /** Set only for a panel whose manifest asks for `moves`, and one from elsewhere the captain agreed to. */
  tasks?: PanelTasks;
  /** Set only for a panel whose manifest names `actions`, and one from elsewhere the captain agreed to. */
  settings?: PanelSettingChanges;
  /** Set only in the panel itself, never in a card view: the panel on its rail. */
  rail?: PanelRail;
  /**
   * Set only in a card view (`cards/<view>.tsx`): the card it draws. The
   * view gets every other prop its panel gets, so a card can put up cards
   * of its own.
   */
  card?: PanelCard;
};

/**
 * `panel.tsx` default-exports a React function component taking
 * `PanelProps`; nothing else is read from the module, and each card view
 * (`cards/<view>.tsx`) has the same shape. Typed structurally so the
 * contract needs no React types on disk.
 */
export type PanelComponent = (props: PanelProps) => unknown;

export type PanelModule = {
  default: PanelComponent;
};

// --- the server -----------------------------------------------------------------

export type ServerContext = {
  /** The extension's id. */
  id: string;
  /** The extension's slice of the shared store, bound to `id`. */
  db: ServerStore;
  /**
   * A line for the panel log, `logs/panels.log` in the app's data folder, where
   * what the code prints goes too; never a user surface.
   */
  log: (message: string) => void;
  /**
   * The same read-only query a panel runs, over the views `manifest.json`
   * `sql` names, answered once (no subscription).
   */
  sql: (sql: string, params?: SqlParam[]) => Promise<SqlAnswer>;
  /** The integrations `manifest.json` `integrations` names, the same verbs the drawing gets. */
  integrations: PanelIntegrations;
  /** Keeping a file for the panel's pages to show in the app's own viewer. */
  files: ServerFiles;
};

export type ServerAction = (input: unknown, context: ServerContext) => unknown;

/**
 * A task the host runs on its own timer. `everyMs` under the floor
 * (`MIN_BACKGROUND_INTERVAL_MS`, 60 s) is clamped up to it; a task still
 * running when its next tick arrives is skipped, never overlapped; a throw
 * is logged and the timer keeps going.
 */
export type BackgroundTask = {
  everyMs: number;
  /** Run once as soon as the module loads (default true). */
  runOnStart?: boolean;
  run: (context: ServerContext) => unknown;
};

/** `server.ts` exports these two records by name; anything else is ignored. */
export type ServerModule = {
  actions?: Record<string, ServerAction>;
  background?: Record<string, BackgroundTask>;
};

// --- the manifest -----------------------------------------------------------------

/**
 * When the panel is on the rail. `always` (the default when `manifest.json` says nothing) shows it
 * whenever it compiles; `store` shows it only while the named key of the extension's store slice is
 * non-empty (a value other than `null`, `""`, `[]` or `{}`), so an empty list docks nothing; `code`
 * lets its own code decide (`rail.show`): its page runs out of sight until it says to show.
 */
export type PersonalPresence =
  | { always: true }
  | { store: string; when: "nonEmpty" }
  | { code: true };

/**
 * A card the manifest names (`cards`), for a header button or a command to
 * put up: the view it draws, its title and width, and the data it starts
 * with. Its name is the card's id, so a second press brings the same card
 * forward rather than a copy.
 */
export type PanelCardDeclaration = {
  view: string;
  title: string;
  width?: PanelCardWidth;
  height?: PanelCardHeight;
  data?: StoreValue;
};

/**
 * The icons a header button may wear, drawn by the app: `open` (a card
 * opened large), `search`, `add`, `list`, `note`, `filter`, `clock`, `chart`.
 */
export type PanelHeaderIcon =
  | "open"
  | "search"
  | "add"
  | "list"
  | "note"
  | "filter"
  | "clock"
  | "chart";

/**
 * A button the app draws in the panel's header, collapsed or not, with
 * the key of the command that does the same. One that `emits` puts up that
 * named card itself, even while the panel is collapsed, with `data` in
 * place of the card's own; one that emits nothing is pushed into the panel
 * as an ask (`PanelAsks`).
 */
export type PanelHeaderButton = {
  /** kebab-case, unique among the panel's buttons. */
  id: string;
  icon: PanelHeaderIcon;
  /** What a person reads on rest, sentence case, at most 40 characters. */
  label: string;
  emits?: string;
  data?: StoreValue;
};

/**
 * A command in command search, listed under the panel's title: it puts up
 * one of the named cards (`emits`, with `data` in place of the card's own)
 * or presses one of the header buttons (`presses`) - exactly one of them.
 */
export type PanelCommandDeclaration = {
  /** kebab-case, unique among the panel's commands; how a key of your own is kept. */
  id: string;
  /** What it does, sentence case, at most 60 characters. */
  label: string;
  emits?: string;
  presses?: string;
  /**
   * Instead of `emits` or `presses`: a name of the panel's own, with no
   * button, that the command asks the panel by, heard as a header button's
   * press (`asks.subscribe`); it opens the panel first.
   */
  asks?: string;
  data?: StoreValue;
  /**
   * A key it suggests, as a Mac writes it: `⌘B`, `⇧⌘F`, `⌃⌥N`, `F7`. The
   * app gives it only where no other command already uses it, and Keyboard
   * settings can give the command another.
   */
  key?: string;
  /** Other words command search finds it by, beside its label and the panel's title. */
  words?: string[];
};

/**
 * `manifest.json`, every field optional: the ONE plugin manifest, whether
 * the panel is the captain's own (their personal workspace) or one they added
 * (npm, a git address, a folder). Where it came from is the host's to
 * stamp and never a field here. `reads`, `sql`, `moves`, `integrations`
 * and `storage` are its capabilities: what it is served, and - for one they
 * added - what they are asked to agree to. Undeclared is unserved.
 */
export type PersonalManifest = {
  /**
   * The version of the panel API this folder is written for. This app
   * serves 1, the default, and 2; a folder naming another mounts nothing.
   * A `server.ts` runs only under 2, where `context.db` answers
   * asynchronously from the panel's own process; a panel without one is
   * the same under either.
   */
  api?: 1 | 2;
  /**
   * Who a plugin is by, at most 40 characters: the name on the header of a
   * panel the captain added (their own always read "yours"). Required to add one.
   */
  name?: string;
  /** Semver (`1.2.0`). Required to add a plugin; an update is a new version. */
  version?: string;
  /** Host-rendered panel title, sentence case, at most 40 characters; defaults to the id. */
  title?: string;
  /** A preference the host honours in v1; defaults to the left rail, top. */
  placement?: { x: "left" | "right"; y: "top" | "bottom" };
  /** Lower sorts first within a rail stack; defaults to 100. */
  order?: number;
  /** `content` hugs what it shows; `fill` takes the rail height its siblings leave. */
  size?: "content" | "fill";
  /** Reads newest last: when the app gives the panel less room than its page asks, it shows the page's end. */
  newestLast?: boolean;
  presence?: PersonalPresence;
  /** Cards its header buttons and commands put up, by name; each names a `cards/<view>.tsx`. */
  cards?: Record<string, PanelCardDeclaration>;
  /** Buttons the app draws in its header, at most three. */
  header?: PanelHeaderButton[];
  /** Commands it adds to command search, at most sixteen. */
  commands?: PanelCommandDeclaration[];
  /**
   * The app's own reads this panel is served through `PanelProps.reads`
   * (`quota.snapshot`, `tasks.board`, `tasks.detail`, `feed.recent`,
   * `forge.changes`). Undeclared is unserved.
   */
  reads?: PanelReadName[];
  /**
   * It moves the captain's tasks (`PanelProps.tasks`), each move only on their
   * click or key in it. A panel from elsewhere asks them once, when they add it.
   */
  moves?: true;
  /**
   * The app settings it changes (`PanelProps.settings`), each only on their
   * click or key in it, as a move is. A panel from elsewhere
   * asks them once, when they add it, and its approval card names each one.
   */
  actions?: PanelChangeSetting[];
  /**
   * The views of the app's own record this extension may query, by their
   * exact versioned names (`v_usage_v1`), through `PanelProps.reads`
   * (`"sql"`) and `ServerContext.sql`. Undeclared is unreachable.
   */
  sql?: SqlViewName[];
  /**
   * The integrations it uses (Settings -> Integrations), each by the connection's name or id, with
   * the actions it calls, the events it hears and one line of why. A call or event it does not name
   * is refused. Each call follows that action's own rule in Settings, the same rule the first mate
   * and every crewmate follow. A panel brings no host, key or sign-in of its own: a service outside
   * your projects is reached only through an integration.
   */
  integrations?: PanelIntegrationUse[];
  /**
   * How much of its own store it may keep, in bytes of JSON, at most
   * 1,048,576 (the default and the cap).
   */
  storage?: { kv: { maxBytes: number } };
  /** The task that built this extension; while it is active the panel's header shows a running dot. */
  origin?: { taskId?: string };
};
