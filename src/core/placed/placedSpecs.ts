/** What the home asks a computer that runs work to open, how a conversation there opens again, and what it confirmed it opened against what the home asked. */
import type { CrewApproval } from "@shared/approvalMode";
import type { HookRun } from "@shared/hooks";
import { offeringKey } from "@shared/modelSlots";
import { backendForProvider } from "@shared/providers";
import { type PlacedSpec, type PlacedState, placedSpecSchema, workOrders } from "@shared/work";
import {
  ComputerBehindError,
  type ContractChangeName,
  contractChange,
} from "../connection/contractChanges";
import { compactionNow } from "../session/compaction";
import type { SessionBackend, SessionShape, SessionSpec } from "../session/session";
import { sameNames } from "../session/workRecovery";
import {
  FRESH_OPEN,
  NotOpenThere,
  OPEN_NOT_OPENED,
  type PlacedBrowserSink,
  REATTACH_ONLY_OPEN,
} from "./crewMachines";

/** A computer that applies the skill switches of a task's policy (`policy-skill-switches.md`). */
export const POLICY_SKILL_SWITCHES = contractChange("policy-skill-switches");

/** A computer that opens a session at the Max reasoning level (`reasoning-max.md`). */
const REASONING_ABOVE_XHIGH = contractChange("reasoning-max");
/** A computer that serves the routed `web_search` and takes `providerSearch` (`web-search-list.md`). */
const WEB_SEARCH_LIST = contractChange("web-search-list");

const BROWSER_POLICY = contractChange("task-browser-policy");
/** A computer that builds an unsafe data reader's fence (`fenced-reader.md`). */
export const FENCED_READER = contractChange("fenced-reader");
/** A computer that opens a crewmate under the crew's approval mode (`crew-approval.md`). */
export const CREW_APPROVAL = contractChange("crew-approval");
/** A computer that asks the home's action gate before a crewmate's calls (`action-gate.md`). */
export const ACTION_GATE = contractChange("action-gate");

/** A computer that runs the person's hooks at its crewmates' calls (`personal-hooks.md`). */
export const PERSONAL_HOOKS = contractChange("personal-hooks");

/** A computer that runs an organization's hooks as the home sends them, refusals included (`organization-hooks.md`). */
export const ORGANIZATION_HOOKS = contractChange("organization-hooks");

/** The task's hooks a computer is sent now: the organization's, and the person's while Hooks is on. */
export function hooksNow(spec: Pick<SessionSpec, "hooks">): HookRun[] | undefined {
  const runs = spec.hooks?.runs();
  return runs && runs.length > 0 ? [...runs] : undefined;
}

/**
 * The refusal for a computer without `personal-hooks.md` while the task has
 * a hook to run, or without `organization-hooks.md` while one is the
 * organization's: it would run the crewmate's calls with no hook, or run a
 * hook the policy wrote wrong instead of stopping its calls, so no message
 * is sent there until it updates. It holds only while such a hook is
 * there, read again each time.
 */
export function hooksRefusal(
  spec: Pick<SessionSpec, "hooks">,
  deviceId: string,
  lists: (change: ContractChangeName) => boolean,
): ComputerBehindError | undefined {
  // A computer without personal-hooks.md lacks organization-hooks.md too, so the organization's words come first.
  const organization = () =>
    (hooksNow(spec) ?? []).some((hook) => hook.organization) && !lists(ORGANIZATION_HOOKS);
  const personal = () => hooksNow(spec) !== undefined && !lists(PERSONAL_HOOKS);
  if (organization())
    return new ComputerBehindError(
      // i18n-exempt: served to the first mate, which words it for the captain.
      "This computer must be updated before a crewmate can work on it while the organization's policy sets hooks.",
      deviceId,
      ORGANIZATION_HOOKS,
      organization,
    );
  if (personal())
    return new ComputerBehindError(
      // i18n-exempt: served to the first mate, which words it for the captain.
      "This computer must be updated before a crewmate can work on it while Hooks is on in Settings, General.",
      deviceId,
      PERSONAL_HOOKS,
      personal,
    );
  return undefined;
}

/**
 * The crew's approval a computer is sent now: nothing at Full access with no
 * review rules, which is how every computer runs without the field.
 */
export function approvalNow(spec: Pick<SessionSpec, "approval">): CrewApproval | undefined {
  const approval = spec.approval?.();
  if (!approval || (approval.mode === "full" && !approval.autoReview)) return undefined;
  return approval;
}

/**
 * The refusal for a computer without `crew-approval.md` or `action-gate.md`
 * while the crew's approval has to be sent: it would run its crewmate with
 * full access and no gate, looser than the crew's mode, so no message is
 * sent there until it updates. The refusal names a change the computer
 * lacks, since its task's wait ends as soon as the computer lists the named
 * one (`waitsForUpdateThere`). It holds only while that is still so, read
 * again each time (`ComputerBehindError.stillRequired`), so a return to
 * Full access ends the wait without the update.
 */
export function approvalRefusal(
  spec: Pick<SessionSpec, "approval">,
  deviceId: string,
  lists: (change: ContractChangeName) => boolean,
): ComputerBehindError | undefined {
  const lacking = () => [ACTION_GATE, CREW_APPROVAL].find((change) => !lists(change));
  const required = () => approvalNow(spec) !== undefined && lacking() !== undefined;
  const change = lacking();
  if (!required() || !change) return undefined;
  return new ComputerBehindError(
    // i18n-exempt: served to the first mate, which words it for the captain.
    "This computer must be updated before a crewmate can work on it under your organization's approval rules or a Crew actions setting other than Full access.",
    deviceId,
    change,
    required,
  );
}

/** A session spec for a rolling session, the only shape a conversation held on another computer serves. */
export type HeldSpec = SessionSpec & { shape: Extract<SessionShape, { turns: "rolling" }> };

/** Whether a computer on this contract confirmed it takes crew speed settings: 5.2 and later. */
export function takesSpeed(version: string | undefined): boolean {
  return Boolean(
    version &&
      (Number(version.split(".")[0]) > 5 ||
        (Number(version.split(".")[0]) === 5 && Number(version.split(".")[1]) >= 2)),
  );
}

/** What a computer takes, as the spec the home asks of it reads it (`PlacedSessions`). */
export type OpenTakes = {
  takesStops(machine: string): boolean;
  takesKeeps(machine: string): boolean | undefined;
  takesIntegrations(machine: string): boolean;
  takesFiles(machine: string): boolean;
  takesSecrets(machine: string): boolean;
  takesSecretUses(machine: string): boolean;
  takesSecretAsks(machine: string): boolean;
  takesSecretBrings(machine: string): boolean;
  listsChange(machine: string, change: ContractChangeName): boolean;
};

/** The computer an open is asked of. */
export type OpenThere = {
  readonly deviceId: string;
  /** The conversation's record to resume there, if any. */
  readonly resume: string | undefined;
  /** It takes crew speed settings (`takesSpeed`). */
  readonly speed: boolean;
  /** Its roster as last read, which says whether it keeps its tasks' own browsers. */
  readonly roster: { readonly browsers: boolean };
  /** The task's project, which that computer's own accounts' Use on reads; null for none. */
  readonly project: string | null;
  /** The task's key, which that computer's audit events and errors carry; none where the task has none. */
  readonly taskKey?: string | undefined;
  readonly takes: OpenTakes;
};

/**
 * A session's own provider search as a computer that runs work takes it: a
 * gate the home holds becomes "ask", so that computer asks the home before
 * each search (`inf:work:web-search-choice`).
 */
export function placedProviderSearch(
  providerSearch: NonNullable<SessionSpec["providerSearch"]>,
): PlacedSpec["providerSearch"] {
  return providerSearch === false ? false : "ask";
}

/**
 * The spec the home asks a computer to open for a crewmate's session: each
 * part only as far as that computer takes it, so an older one is never
 * asked for what it cannot serve.
 */
export function askedSpec(backend: SessionBackend, spec: HeldSpec, there: OpenThere): PlacedSpec {
  const { deviceId, resume, speed: supportsSpeed, roster, takes, project, taskKey } = there;
  const compaction = compactionNow(spec.compaction);
  // An older computer opens with no approval and is refused every message
  // until it may run one (`placedOpens`' order for inf:session:prompt): a
  // refusal here would fail the task's start, which waits only for a turn.
  const approval = takes.listsChange(deviceId, CREW_APPROVAL) ? approvalNow(spec) : undefined;
  // Sent without its fence, a reader would get the whole coding set there.
  if (spec.fenced && !takes.listsChange(deviceId, FENCED_READER))
    throw new ComputerBehindError(
      "The computer must be updated before it can hold an unsafe data reader's fenced conversation.",
      deviceId,
      FENCED_READER,
    );
  return placedSpecSchema.parse({
    binding: {
      backend,
      ...(spec.binding.accountId ? { accountId: spec.binding.accountId } : {}),
      ...(spec.model?.provider ? { provider: spec.model.provider } : {}),
      project,
    },
    ...(spec.model ? { model: spec.model } : {}),
    ...(spec.speed && supportsSpeed ? { speed: true } : {}),
    thinking: {
      // An older computer refuses the whole spec over a level it has no word for.
      level:
        spec.thinking.level === "max" && !takes.listsChange(deviceId, REASONING_ABOVE_XHIGH)
          ? "xhigh"
          : spec.thinking.level,
      ...(spec.thinking.quick ? { quick: true } : {}),
    },
    instructions: spec.instructions.base,
    ...(spec.homeSource ? { homeSource: spec.homeSource } : {}),
    ...(spec.runbookSkills ? { runbookSkills: spec.runbookSkills } : {}),
    ...(spec.runbooks ? { runbooks: spec.runbooks } : {}),
    ...(spec.personalResources !== undefined
      ? {
          // A computer that cannot leave plugin skills out reads no personal
          // resources at all rather than serve them.
          personalResources:
            spec.personalResources &&
            !(spec.noClaudePluginSkills && !takes.listsChange(deviceId, POLICY_SKILL_SWITCHES)),
        }
      : {}),
    ...(spec.noClaudePluginSkills && takes.listsChange(deviceId, POLICY_SKILL_SWITCHES)
      ? { noClaudePluginSkills: true }
      : {}),
    ...(spec.noRepositorySkills ? { noRepositorySkills: true } : {}),
    ...(taskKey ? { taskKey } : {}),
    // Only to a computer that builds the fence, refused above for any other.
    ...(spec.fenced ? { fenced: true } : {}),
    // Served commands, it binds the bridged tools there too, for its shell alone.
    tools: [...spec.tools, ...(spec.appCommands ?? [])].map((tool) => tool.name),
    ...(spec.appCommands ? { appCommands: true } : {}),
    ...(spec.providerSearch !== undefined && takes.listsChange(deviceId, WEB_SEARCH_LIST)
      ? { providerSearch: placedProviderSearch(spec.providerSearch) }
      : {}),
    ...(spec.load ? { load: true } : {}),
    ...(spec.stops && takes.takesStops(deviceId) ? { stops: true } : {}),
    // Its keeps there, or a refusal naming another user (docs/leftover-programs.md).
    ...(spec.stops && takes.takesKeeps(deviceId) !== undefined
      ? { keeps: takes.takesKeeps(deviceId) }
      : {}),
    // Its own browser, there beside its shell (docs/task-browser.md, "On another computer").
    ...(roster.browsers &&
    (spec.callbacks?.browser ||
      (spec.browserEligible && takes.listsChange(deviceId, BROWSER_POLICY)))
      ? { browser: true }
      : {}),
    // Its integrations, asked of this Mac (docs/integrations.md, "On a computer that runs work").
    ...(spec.callbacks?.integrations && takes.takesIntegrations(deviceId)
      ? { integrations: true }
      : {}),
    // Its files on the captain's other computers, asked of this Mac (docs/files.md).
    ...(spec.callbacks?.files && takes.takesFiles(deviceId) ? { files: true } : {}),
    ...(spec.callbacks?.secretsCatalog && takes.takesSecrets(deviceId) ? { secrets: true } : {}),
    // Its uses, decided here and run there (docs/secrets.md, "On a computer that runs work").
    ...(spec.callbacks?.secretUses && takes.takesSecretUses(deviceId) ? { secretUses: true } : {}),
    // Its asks to keep a secret, raised on this Mac's own card (docs/secrets.md, "Asking to keep a secret").
    ...(spec.callbacks?.secretUses?.ask && takes.takesSecretAsks(deviceId)
      ? { secretAsks: true }
      : {}),
    // Its brings from another tool there, kept by this Mac's Secrets (docs/secrets.md).
    ...(spec.callbacks?.secretUses?.bring && takes.takesSecretBrings(deviceId)
      ? { secretBrings: true }
      : {}),
    ...(resume ? { resume } : {}),
    // Only the conversation held there, so a new one routes first (`reattach-only-open.md`).
    ...(spec.shape.record.reattach && takes.listsChange(deviceId, REATTACH_ONLY_OPEN)
      ? { reattach: true }
      : {}),
    ...(takes.listsChange(deviceId, OPEN_NOT_OPENED) ? { notOpened: true } : {}),
    // A restart asks for a new conversation there, never the one it replaces (`fresh-open.md`).
    ...(spec.shape.record.fresh && takes.listsChange(deviceId, FRESH_OPEN) ? { fresh: true } : {}),
    ...(spec.bounds?.request?.retries !== undefined
      ? { retries: spec.bounds.request.retries }
      : {}),
    // The rule as it stands when the conversation opens there (`summary-point.md`).
    ...(compaction ? { compaction } : {}),
    ...(approval ? { approval } : {}),
    ...(takes.listsChange(deviceId, PERSONAL_HOOKS) && hooksNow(spec)
      ? { hooks: hooksNow(spec) }
      : {}),
  });
}

/**
 * The spec to open there again. Tool names are what the supervisor binds
 * now (`names`); instructions stay exactly as the home opened the
 * conversation with them, so a restart does not start it over.
 */
export function withToolsNow(spec: PlacedSpec, names: readonly string[] | undefined): PlacedSpec {
  return names && !sameNames(names, spec.tools) ? { ...spec, tools: [...names] } : spec;
}

export function withReplacementBrowser(
  spec: PlacedSpec | undefined,
  refresh?: { browser: boolean },
): PlacedSpec | undefined {
  return spec && refresh ? { ...spec, browser: refresh.browser ? true : undefined } : spec;
}

/**
 * The spec of the conversation a computer confirmed it opened: the one asked,
 * bound to the account that computer says it bound, which may not be the one
 * the home named.
 */
export function confirmedSpec(
  asked: PlacedSpec,
  state: { accountId?: string | undefined },
): PlacedSpec {
  return state.accountId && state.accountId !== asked.binding.accountId
    ? { ...asked, binding: { ...asked.binding, accountId: state.accountId } }
    : asked;
}

/** Whether a conversation's model is the one asked, by offering; one asked for none is any. */
export function sameModel(
  model: { provider: string; id: string } | undefined,
  asked: { provider: string; id: string } | undefined,
): boolean {
  return !asked || (model !== undefined && offeringKey(model) === offeringKey(asked));
}

export type OpenOutcome<S> =
  | { state: S; browserlessReplacement?: string }
  | { needsOpen: true }
  | { notOpened: string; leftOut?: true };

/**
 * Reads an open's answer as exactly one outcome: its state; `needsOpen`, only
 * for a `reattach` open; or `notOpened`, only for an open that asked for it
 * (`open-not-opened.md`). Any other answer, an empty one included, says
 * nothing sure about what opened there and throws, so the home treats it
 * as an open whose outcome is unknown, never as leave to open anew.
 */
export function openOutcome<S>(
  answer: {
    state?: S | undefined;
    needsOpen?: true | undefined;
    notOpened?: string | undefined;
    leftOut?: true | undefined;
  },
  asked: Pick<PlacedSpec, "reattach" | "notOpened">,
): OpenOutcome<S> {
  const { state, needsOpen, notOpened, leftOut } = answer;
  const given = [state !== undefined, needsOpen === true, notOpened !== undefined];
  if (given.filter(Boolean).length === 1) {
    if (state !== undefined) return { state };
    if (needsOpen && asked.reattach) return { needsOpen: true };
    if (notOpened !== undefined && asked.notOpened)
      return { notOpened, ...(leftOut ? { leftOut } : {}) };
  }
  // i18n-exempt: an internal failure the home catches; no person reads it.
  throw new Error("The computer's answer to an open said nothing sure about what opened there.");
}

export async function openWithBrowserPolicy(
  device: string,
  task: string,
  spec: PlacedSpec,
  browser: PlacedBrowserSink | undefined,
  dispatch: () => Promise<unknown>,
) {
  const browserless = spec.fresh === true && !spec.reattach && !spec.browser;
  const issuesBrowser = spec.browser === true && !spec.reattach;
  const requestsShell = Boolean(
    spec.integrations || spec.load || spec.files || spec.secrets || spec.stops,
  );
  for (;;) {
    await browser?.beforeWork?.(device, task, browserless, issuesBrowser);
    if (issuesBrowser) browser?.openingBrowser?.(task);
    const token = browser?.revocationToken?.(device, task);
    let result: OpenOutcome<PlacedState>;
    try {
      result = openOutcome(workOrders["inf:session:open"].response.parse(await dispatch()), spec);
    } catch (error) {
      await browser?.afterOpen?.(device, task);
      throw error;
    }
    const accepted = await browser?.afterOpen?.(
      device,
      task,
      "state" in result && browserless && requestsShell,
      token,
    );
    if (accepted === false) continue;
    return accepted && "state" in result ? { ...result, browserlessReplacement: accepted } : result;
  }
}

export function requireGrantRefresh(device: string, name: string, supportsFresh: boolean): void {
  if (!supportsFresh)
    throw new ComputerBehindError(
      `${name} must be updated before it can refresh this task’s commands.`,
      device,
      FRESH_OPEN,
    );
}

export function placedGrantRefresh(
  browser: PlacedBrowserSink | undefined,
  device: string,
  task: string,
  placed: PlacedSpec | undefined,
  eligible: boolean,
): { browser: boolean; revocation?: string } | undefined {
  const allowed = eligible && !browser?.disabledFor?.(task);
  const revocation = browser?.legacyRefreshRequired?.(device, task);
  if (revocation || (allowed && placed && !placed.browser))
    return { browser: allowed, ...(revocation ? { revocation } : {}) };
  return undefined;
}

export async function readyPlacedPrompt(options: {
  browser: PlacedBrowserSink | undefined;
  device: string;
  task: string;
  placed: () => PlacedSpec | undefined;
  eligible: boolean;
  accepted?: string;
  replace: (
    refresh: NonNullable<ReturnType<typeof placedGrantRefresh>>,
  ) => Promise<boolean | undefined>;
}): Promise<void> {
  const { browser, device, task, placed, eligible, accepted, replace } = options;
  await browser?.beforeWork?.(device, task);
  if (accepted) browser?.legacyRefreshed?.(device, task, accepted);
  const refresh = placedGrantRefresh(browser, device, task, placed(), eligible);
  if (!refresh) return;
  if ((await replace(refresh)) === false) throw new NotOpenThere(task);
  await browser?.beforeWork?.(device, task);
  if (browser?.legacyRefreshRequired?.(device, task)) throw new NotOpenThere(task);
}

export function routedSpec(
  opened: PlacedSpec,
  routed: {
    model: { provider: string; id: string };
    accountId?: string;
    thinking: PlacedSpec["thinking"];
  },
): PlacedSpec {
  return placedSpecSchema.parse({
    ...opened,
    binding: {
      backend: opened.binding.backend,
      ...(routed.accountId ? { accountId: routed.accountId } : {}),
      provider: routed.model.provider,
      ...(opened.binding.project !== undefined ? { project: opened.binding.project } : {}),
    },
    model: routed.model,
    thinking: routed.thinking,
  });
}

/**
 * The spec a reopen confirmed open there keeps, or false when it takes no
 * words. A routed one commits its move only for the model routing still
 * picks and an account there that serves it; one opened anew on the model
 * it had, routing nothing, only on that model and while it is still held
 * there (`kept`): one on another is refused (`refuse`), so nothing
 * reattaches to it. Any other is let go unless a stop or another move
 * already took it, and the next turn opens one through the ordinary resume.
 * A live conversation reattached to keeps the spec it had, on whatever
 * model it runs.
 */
export async function reopenedSpec(
  progress: ReopenProgress,
  state: { model?: { provider: string; id: string } | undefined; accountId?: string | undefined },
  o: { ours(): boolean; letGo(): void; refuse(): void; kept(): Promise<boolean> | undefined },
): Promise<PlacedSpec | undefined | false> {
  const { asked, routed } = progress;
  if (!routed) {
    if (!progress.anew)
      return sameModel(state.model, asked.model) ? confirmedSpec(asked, state) : undefined;
    if (!sameModel(state.model, asked.model)) {
      if (o.ours()) o.refuse();
      o.letGo();
      return false;
    }
    if ((await o.kept()) === false) {
      o.letGo();
      return false;
    }
    return confirmedSpec(asked, state);
  }
  const outcome = o.ours()
    ? await routed.commit({
        ...(state.model ? { model: state.model } : {}),
        ...(state.accountId ? { account: state.accountId } : {}),
      })
    : "stale";
  if (outcome === "committed") return confirmedSpec(asked, state);
  if (outcome !== "stale") o.letGo();
  return false;
}

type OpenedThere = { model?: { provider: string; id: string }; account?: string };

/** A routing pick for a reopen, committed only once the conversation opened on it. */
type ReopenRoute = {
  model: { provider: string; id: string };
  accountId?: string;
  thinking: PlacedSpec["thinking"];
  commit(opened: OpenedThere): Promise<"committed" | "stale" | "again">;
  /** Passes this model and account over, once that computer answered that nothing opened on it. */
  passOver(): void;
};

export type ReopenProgress = { asked: PlacedSpec; routed?: ReopenRoute; anew: boolean };

/**
 * Asks a computer that runs work to open a conversation again. One that
 * keeps only what it holds (`reattachOnly`) is asked to reattach first,
 * unless what it holds was refused words here (`refused`); a new
 * conversation routes before it opens: a model that left every level opens
 * on another that computer serves, or not at all until one can take it
 * (docs/routing.md, "A model that left every level"). `route(attach)` says
 * whether an older computer, holding a conversation of the task (`held`),
 * may bring the old model back; whatever an older computer answers is
 * checked as opened anew, as it may be. An open anew is marked first
 * (`creating`), so a quit or failure before it is accepted leaves nothing
 * the next reopen reattaches to. Undefined opens nothing.
 */
export async function askReopen<S>(
  progress: ReopenProgress,
  o: {
    reattachOnly: boolean;
    held: boolean;
    refused: boolean;
    replace?: boolean;
    ours(): boolean;
    ask(spec: PlacedSpec): Promise<OpenOutcome<S>>;
    route(attach: boolean): Promise<ReopenRoute | "wait" | "stale" | undefined> | undefined;
    letGo(): void;
    creating(): void;
  },
): Promise<OpenOutcome<S> | undefined> {
  const opened = progress.asked;
  const anew = (spec: PlacedSpec) => {
    if (progress.anew) o.creating();
    return o.ask(spec);
  };
  if (o.replace) progress.anew = true;
  else if (o.reattachOnly) {
    if (!o.refused) {
      const kept = await o.ask({ ...opened, reattach: true });
      if (!("needsOpen" in kept) || !o.ours()) return kept;
    }
    progress.anew = true;
  } else progress.anew = true; // An older computer may open anew anywhere.
  if (!o.ours()) return undefined;
  const routed = await o.route(!o.replace && !o.reattachOnly && o.held);
  if (routed === "stale" || !o.ours()) return undefined;
  if (
    routed === "wait" ||
    (routed && backendForProvider(routed.model.provider) !== opened.binding.backend)
  ) {
    // Nothing opens in this session: the task's next turn opens a new
    // conversation through the ordinary resume, which routes it again.
    o.letGo();
    return undefined;
  }
  if (!routed) return anew(opened);
  progress.routed = routed;
  progress.anew = true;
  progress.asked = routedSpec(opened, routed);
  return anew(progress.asked);
}
