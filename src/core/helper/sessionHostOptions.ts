import type { WorkInvokeChannel } from "@shared/ipc";
import type { PlacedSpec } from "@shared/work";
import type { CrewmateBrowser } from "../browser/taskBrowsers";
import type { TaskFiles } from "../files/taskFiles";
import type { TaskIntegrations } from "../integrations";
import type { MediaProbe, TypefaceProbe } from "../pi/cardImages";
import type { SecretsCatalog, SecretsCommand } from "../secrets/requests";
import type { SelfSourceReader } from "../selfSource/resolve";
import type { SessionBinding, SessionFactories, TaskShell } from "../session/session";
import type { BoundTool, CrewmateTool } from "../session/tools";
import type { CommitName } from "../workspace/commitName";
import type { BesideImagesHere } from "./besideImages";
import type { BesideWebSearchOptions } from "./besideWebSearch";
import type { OwnAccounts } from "./ownAccounts";
import type { PersonalCopy } from "./personalCopy";
import type { PlacedTasks } from "./placedTasks";
import type { WorkingCopies } from "./workingCopies";

/** What a `SessionHost` is given (`sessionHost.ts`). */
export type SessionHostOptions = {
  source?: SelfSourceReader;
  tasks: PlacedTasks;
  /**
   * This app's own folder for the private copies a Secrets use binds here
   * (docs/secrets.md, "On a computer that runs work"). Absent, a task here
   * lists the home's catalog alone.
   */
  secretRunsDir?: string;
  /** Asks the home one work request; asked again after every drop until it answers. */
  ask: (channel: WorkInvokeChannel, args: unknown, signal?: AbortSignal) => Promise<unknown>;
  factories: Partial<SessionFactories>;
  /** The binding the home described, resolved with this computer's own sign-ins. */
  bind: (binding: PlacedSpec["binding"], model?: PlacedSpec["model"]) => Promise<SessionBinding>;
  /**
   * This computer's own accounts, as far as a conversation's facts go: which
   * of them a resolved binding is, which the state names to the home so its
   * usage is booked there, and where a typed cut-off a turn here meets is
   * recorded - on that account in this computer's own store, never the
   * home's (docs/helper.md, "Its own sign-ins"). Absent, a conversation
   * names no account of its own.
   */
  accounts?: OwnAccounts;
  /**
   * The routed `web_search` run here beside a crewmate, on this computer's
   * own accounts (`besideWebSearch`). Absent, a crewmate here is bound no
   * `web_search`.
   */
  webSearch?: Pick<BesideWebSearchOptions, "accounts" | "claudeLoginHere" | "exaUrl">;
  /**
   * The pictures made here beside a crewmate, on this computer's own Codex
   * accounts and allowance (`besideImages.ts`). Absent, a crewmate here is
   * bound no `generate_image`.
   */
  images?: BesideImagesHere;
  /** This computer's own Pi shell jobs; Claude reports its own background work. */
  runningJobCount?: (task: string) => number;
  /** The task's longest-running Pi shell job, which the count names to the home. */
  oldestRunningJob?: (task: string) => { jobId: string; command: string } | undefined;
  /** Ends what a task's shell left running, when its conversation closes. */
  killJobs?: (task: string) => void;
  /**
   * This computer's decoder for a card's demo recording (docs/card-authoring.md
   * "Demo recordings"). Absent, a card naming one is refused here.
   */
  mediaProbe?: MediaProbe;
  /**
   * The app's own sign-ins and keys on this computer (`protectedPlaces`),
   * which a crewmate's card files never copy.
   */
  protectedPlaces?: readonly string[];
  /**
   * This computer's loader for a preview's project font (docs/card-authoring.md
   * "Fonts by reference"). Absent, a card naming one is refused here.
   */
  typefaceProbe?: TypefaceProbe;
  /**
   * The contract the home said in its welcome, while it is known: a project
   * font goes home only to a home that keeps one (`CARD_TYPEFACES_SINCE`).
   */
  homeVersion?: () => string | null;
  /**
   * The contract changes the home listed in its welcome, while known: what a
   * feature added since this major waits for by name
   * (src/shared/contract-changes/README.md).
   */
  homeChanges?: () => readonly string[] | null;
  /**
   * The last run of the work here ended without its stop: a crash, a kill or
   * a power loss (src/core/runNote.ts). A turn it left running ends
   * `unexpected`, which the home counts toward holding its lane.
   */
  lastRunEndedUnexpectedly?: true;
  /** The home's personal set as it last sent it (docs/personal-resources.md); absent, this user's own is read. */
  personal?: PersonalCopy;
  /**
   * This computer's own administrator policy as it stands
   * (docs/managed-policy.md): added to what the home sends at each open, so
   * a key turned on here holds for every conversation here.
   */
  policy?: () => import("@shared/managedPolicy").EffectivePolicy | undefined;
  /**
   * This computer's working copies, which a conversation runs in. Absent,
   * a conversation runs in an empty folder of its task's own.
   */
  copies?: WorkingCopies;
  /**
   * The commit name a conversation's shell carries, resolved in its working
   * copy here as it opens (`workspace/commitName.ts`). Absent, as in tests
   * with no real git, the shell carries none.
   */
  commitName?: (cwd: string, taskId: string) => Promise<CommitName>;
  /**
   * This computer's task channel and its task browsers (docs/task-browser.md,
   * "On another computer"): a conversation whose task the home says has a
   * browser is given it, through `infinitary-browser-axi` in its shell, and
   * one the home says reaches its integrations is given
   * `infinitary-integrations-axi`, each call asked of the home
   * (docs/integrations.md, "On a computer that runs work"), and one the
   * home says lists its secrets is given `infinitary-secrets-axi` with the
   * catalog alone, each list asked of the home (docs/secrets.md); all go
   * when the conversation closes for good. Absent, this computer keeps no
   * browsers, and its roster says so.
   */
  commands?: {
    keepsBrowserEngine?: boolean;
    grant: (
      task: string,
      tools: {
        browser: boolean;
        integrations?: TaskIntegrations;
        load?: boolean;
        files?: TaskFiles;
        secretsCatalog?: SecretsCatalog;
        secrets?: SecretsCommand;
        stops?: boolean;
      },
    ) => { browser?: CrewmateBrowser; shell: TaskShell };
    /** `appHome` reads what a bare command shows of its task (`AppToolGrant.appHome`). */
    grantAppTools?: (
      task: string,
      appTools: readonly BoundTool[],
      appHome?: (command: string) => Promise<Record<string, unknown>>,
    ) => TaskShell;
    close: (task: string) => void;
  };
  /**
   * The crewmate tools it binds, by the names the home sends: the crewmate's
   * own whose callbacks ask the home, unless a test stands in its own.
   */
  tools?: readonly CrewmateTool[];
  /**
   * Where this computer's Claude client keeps its transcripts - the
   * terminal's `~/.claude` and each Claude account's own folder - so the
   * words from outside a conversation there holds go from them too
   * (`inf:session:delete-outside`). Absent, only its record is read.
   */
  claudeConfigDirs?: () => string[];
  /**
   * The close's sweep of what the task left running here (docs/leftover-programs.md):
   * its stops run, or go to the task that carries its work on here, and the
   * programs holding its folders end. Absent, a close stops nothing.
   */
  leftovers?: (
    task: string,
    close: { carriedTo?: { task: string; key: string }; startedAt?: number },
  ) => Promise<import("@shared/leftoverPrograms").LeftoversReport>;
  /**
   * Wraps a close from its start to its sweep's end, so what finished tasks
   * left leaves the task out until its own cleanup is done (`LeftBehindHere.sweep`).
   */
  closing?: <T>(task: string, run: () => Promise<T>) => Promise<T>;
  /**
   * How long a saved update waits for its home before it lets the save go
   * here (`saveForUpdate`); `UPDATE_RETURN_MS` unless a test stands in a shorter wait.
   */
  updateReturnMs?: number;
  now?: () => number;
  log?: (line: string) => void;
};
