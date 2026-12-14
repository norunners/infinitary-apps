import { randomBytes, randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import {
  INTEGRATION_KIND_NAMES,
  INTEGRATION_NOTICES,
  type IntegrationApprovalChoice,
  type IntegrationKind,
  type IntegrationOwnApp,
  type IntegrationPlacesView,
  type IntegrationRule,
  type IntegrationSettingsPatch,
  type IntegrationSignInConsent,
  type IntegrationsView,
  type IntegrationView,
  integrationIdSchema,
  integrationKindSchema,
  integrationNoticeRefusal,
  integrationRenameWords,
  integrationRule,
  SIGN_IN_WAIT_MS,
} from "@shared/integrations";
import { type McpPolicy, NO_MCP_POLICY } from "@shared/mcpPolicy";
import { type Fence, fenced, fencedAnswer } from "@shared/outsideData";
import type { PanelIntegrationUse } from "@shared/personal/contracts";
import { undeclaredIntegrationMessage } from "@shared/personal/manifest";
import type { KeptOutsideData } from "@shared/savedOutsideData";
import type { WriteAskOutcome } from "@shared/writeAsk";
import { zodRefusal } from "@shared/zodRefusal";
import type { LegacyCalls } from "../storage/outsideDataScrub";
import { APP_EVENTS, appEventSource } from "./appEvents";
import { AHEAD_WORDS, type AheadAnswer, askAhead } from "./askAhead";
import type { IntegrationAskSent, IntegrationAskTaken } from "./askStore";
import {
  type IntegrationActionSpec,
  type IntegrationAnswer,
  type IntegrationCaller,
  type IntegrationConfirmed,
  type IntegrationLook,
  IntegrationOutcomeUnknown,
  type PanelCaller,
  requiredInputs,
} from "./binding";
import {
  type CallApproval,
  type CallAt,
  type CallOutcome,
  callAudit,
  callOutcome,
  takenApproval,
} from "./callAudit";
import { IntegrationConnectionNames, type IntegrationRow as Row } from "./connectionNames";
import { checkGrant, commandRevision, reconcileRows, replaceCommand } from "./connectionRows";
import { saveDeliveredFile } from "./deliveredFile";
import { eventShown, eventView } from "./eventViews";
import { DENIED_TOOL_WORDS, heldFacts } from "./heldWords";
import { type AskedCall, confirmAgain, keepAsk, keepConfirm, withRan } from "./keptAsks";
import { mcpRefusal, mcpToolDenied } from "./mcpLimits";
import { FIRSTMATE_READER } from "./outsideReads";
import { chooseAsks, placeAsks, placeAsksWords, reasonRefusal } from "./placeAsks";
import { IntegrationPlaceKeeps } from "./placeKeeps";
import {
  READER_INTEGRATION_ANSWER_MAX,
  READER_INTEGRATION_FENCE,
  READER_REFUSED_KINDS,
  READER_WORDS,
  type ReaderRule,
} from "./readerReach";
import { type PlacedCall, placedLine, screenCall, stillHeld } from "./screenCall";
import {
  type IntegrationListen,
  IntegrationRefusal,
  type IntegrationsServiceOptions,
  isIntegrationAnswer,
  type PanelIntegrationsReach,
  type TaskIntegrations,
} from "./serviceTypes";
import type { IntegrationSettings } from "./store";
import {
  actionSignature,
  IntegrationYeses,
  lastingYes,
  NO_LASTING_YES,
  PLACE_TOO_LONG,
  scopeOf,
  signatureHolds,
  type YesRow,
} from "./yeses";

/**
 * The integrations' one writer and one door for every caller
 * (docs/integrations.md): Settings -> Integrations and the first mate's
 * `app_change` change it through the action catalog, and the first mate's
 * `integrations` and `use_integration` and a crewmate's
 * `infinitary-integrations-axi` read and call through it. A row is a
 * connection a kind's binding has now; its settings - name, paused, which
 * actions are off - are this service's, in `IntegrationSettingsStore`.
 */

export {
  type IntegrationListen,
  IntegrationRefusal,
  type IntegrationsServiceOptions,
  isIntegrationAnswer,
  type PanelIntegrationsReach,
  type TaskIntegrations,
} from "./serviceTypes";

function yesRow(row: Row): YesRow {
  return { id: row.connection.id, ref: row.ref, actions: row.connection.actions };
}

/** A placed call (`IntegrationsService.insideJob`) with its connection and action as checked again. */
type Placed = PlacedCall & { row: Row; view: IntegrationView; spec: IntegrationActionSpec };

/** A connection's reference as `reconcileRows` gives it. */
const CONNECTION_REF = /^c-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A fence's random value: 64 bits, which nobody who wrote the fenced words could guess. */
const FENCE_VALUE_BYTES = 8;

/** What a crewmate hears of an integration ask the captain answered Not now. */
// i18n-exempt: words served to the crew, which stay English
export const NOT_NOW_WHY = "The captain chose Not now. Nothing ran.";

/** One action as a list names it: its rule, and the inputs it requires when it has any. */
function listedAction(spec: IntegrationActionSpec, rule: string): Record<string, unknown> {
  const required = requiredInputs(spec);
  return { name: spec.name, rule, ...(required.length > 0 ? { required } : {}) };
}

export class IntegrationsService {
  /** The sign-in waiting for the person's browser, at most one at a time. */
  private signingIn: AbortController | undefined;
  /**
   * That sign-in's attempt, which Cancel and Open the page again may name so
   * they act on it alone: the window's own for an MCP server it adds, since
   * another window or a retry may start one for the same name meanwhile.
   */
  private signingInAttempt: string | undefined;
  /** The page that sign-in opened, when its kind says (an MCP server's), and how to open it again. */
  private signInPage:
    | { name: string; attempt: string; page: string; again: () => Promise<void> }
    | undefined;
  private readonly yeses: IntegrationYeses;
  private readonly names: IntegrationConnectionNames;
  private readonly keeps: IntegrationPlaceKeeps;

  constructor(private readonly options: IntegrationsServiceOptions) {
    this.yeses = new IntegrationYeses(options.store, options.asks, options.now ?? Date.now);
    this.keeps = new IntegrationPlaceKeeps(options.store, options.now ?? Date.now);
    this.names = new IntegrationConnectionNames(options.bindings, options.store, () => this.rows());
  }

  /**
   * Whether any connection may be set up here, working or not, read from
   * whether its record is present without parsing any secret; a record that
   * cannot be read counts as one.
   */
  hasConnections(): boolean {
    return this.options.bindings.some(
      (binding) => binding.saved?.() ?? binding.connections().length > 0,
    );
  }

  view(): IntegrationsView {
    const rows = this.rows();
    const connected = new Set(rows.map((row) => row.binding.kind));
    return {
      integrations: rows.map((row) => this.viewOf(row)),
      addable: this.options.bindings
        .filter((binding) => binding.many || !connected.has(binding.kind))
        .map((binding) => ({
          kind: binding.kind,
          name: INTEGRATION_KIND_NAMES[binding.kind],
          ...(binding.client ? { client: binding.client() } : {}),
        })),
      // The app's own events, always there, which a rule listens to the same way.
      appEvents: APP_EVENTS.map((source) => ({
        id: source.id,
        name: source.name,
        events: source.events.map(eventView),
      })),
      ...(this.signInPage
        ? {
            signingIn: {
              name: this.signInPage.name,
              attempt: this.signInPage.attempt,
              page: this.signInPage.page,
            },
          }
        : {}),
    };
  }

  /**
   * The first mate's roster line for its context block: each integration's
   * name and who it is signed in as, and nothing of its actions, so an
   * integration nobody uses costs one name. Undefined with none.
   */
  rosterLine(): string | undefined {
    const rows = this.rows();
    if (rows.length === 0) return undefined;
    return rows
      .map((row) => {
        const view = this.viewOf(row);
        const facts = [
          view.account ? `signed in as ${view.account}` : undefined,
          view.paused ? "paused" : undefined,
          heldFacts(view).heldWhy,
          view.renamed ? integrationRenameWords(view.renamed) : undefined,
          view.health === "needs_reauth" ? "needs a sign-in again" : undefined,
        ].filter(Boolean);
        return facts.length > 0 ? `${view.name} (${facts.join(", ")})` : view.name;
      })
      .join("; ");
  }

  /**
   * Every integration a caller may reach, each action with its rule and the
   * input names it requires; the whole input shape is `show`'s.
   */
  roster(): Record<string, unknown>[] {
    return [
      ...this.rows().map((row) => this.rosterEntry(row)),
      ...APP_EVENTS.map((source) => ({
        name: source.name,
        id: source.id,
        kind: "app",
        events: source.events.map((event) => event.name),
      })),
    ];
  }

  private rosterEntry(row: Row): Record<string, unknown> {
    const view = this.viewOf(row);
    return {
      name: view.name,
      id: view.id,
      connection: row.ref,
      kind: view.kind,
      ...(view.renamed ? { renamed: view.renamed } : {}),
      ...(view.account ? { account: view.account } : {}),
      ...(view.asker ? { asks: placeAsksWords(view.asker) } : {}),
      health: view.health,
      ...(view.paused ? { paused: true } : {}),
      ...heldFacts(view),
      actions: row.connection.actions.map((spec) => ({
        ...listedAction(
          spec,
          integrationRule(this.allowed(row, spec), !row.settings.off?.includes(spec.name)),
        ),
        ...(mcpToolDenied(this.mcpPolicy(), row.connection, spec)
          ? { denied: DENIED_TOOL_WORDS }
          : {}),
      })),
      ...(view.events ? { events: view.events.map((event) => event.name) } : {}),
    };
  }

  /** One integration's actions with what each does and its input's JSON Schema. */
  show(name: string): Record<string, unknown> | IntegrationAnswer {
    const own = appEventSource(name);
    if (own)
      return {
        integration: own.name,
        id: own.id,
        kind: "app",
        about: "The app's own events: always there, with nothing to connect and no actions.",
        actions: [],
        events: own.events.map((spec) => eventShown(own.id, spec)),
      };
    const row = this.find(name);
    if (!("connection" in row)) return row;
    const view = this.viewOf(row);
    return {
      integration: view.name,
      id: view.id,
      connection: row.ref,
      kind: view.kind,
      ...(view.renamed ? { renamed: view.renamed } : {}),
      ...(view.account ? { account: view.account } : {}),
      health: view.health,
      ...(view.paused ? { paused: true } : {}),
      ...heldFacts(view),
      ...(view.asker ? { asks: placeAsksWords(view.asker) } : {}),
      ...(row.connection.about ? { about: row.connection.about } : {}),
      actions: row.connection.actions.map((spec) => {
        const enabled = !row.settings.off?.includes(spec.name);
        return {
          name: spec.name,
          effect: spec.effect,
          rule: integrationRule(this.allowed(row, spec), enabled),
          ...(mcpToolDenied(this.mcpPolicy(), row.connection, spec)
            ? { denied: DENIED_TOOL_WORDS }
            : {}),
          description: spec.offers ? `${spec.description} ${spec.offers}` : spec.description,
          input: spec.schema ?? spec.input.toJSONSchema(),
        };
      }),
      ...(row.connection.events?.length
        ? {
            events: row.connection.events.map((spec) => eventShown(view.id, spec)),
          }
        : {}),
    };
  }

  /**
   * An event a rule may listen for, by its integration's id or name and
   * the event's name; undefined when nothing connected declares it.
   */
  listenable(integration: string, event: string): IntegrationListen | undefined {
    return this.listenableIn(this.rows(), integration, event);
  }

  /**
   * `listenable` and `look` from one read of what is connected, read at first
   * use, for a caller asking about many rules in one synchronous pass (the
   * Automation list, the scheduler's tick); a look takes its row before it awaits.
   */
  reading(): Pick<IntegrationsService, "listenable" | "look"> {
    let rows: Row[] | undefined;
    const read = () => (rows ??= this.rows());
    return {
      listenable: (integration, event) => this.listenableIn(read(), integration, event),
      look: (id, event, cursor, filter, connection, reader) =>
        this.look(id, event, cursor, filter, connection, reader, read()),
    };
  }

  private listenableIn(
    rows: Row[],
    integration: string,
    event: string,
  ): IntegrationListen | undefined {
    const row = this.find(integration, rows);
    if (!("connection" in row)) return undefined;
    const spec = row.connection.events?.find((entry) => entry.name === event);
    if (!spec) return undefined;
    return {
      integration: row.connection.id,
      connection: row.ref,
      name: this.names.rowName(row),
      event: spec.name,
      label: spec.label,
      every: spec.every,
      ...(spec.shared ? { shared: true } : {}),
      ...(spec.filters ? { filters: [...spec.filters] } : {}),
      ...(spec.checkFilter ? { checkFilter: spec.checkFilter } : {}),
      ...(spec.atOnce ? { atOnce: true } : {}),
      ...(row.settings.paused ? { paused: true } : {}),
    };
  }

  async call(
    caller: IntegrationCaller,
    name: string,
    action: string,
    input: unknown,
    reason?: string,
  ): Promise<IntegrationAnswer> {
    const checked = await this.checked(caller, name, action, input);
    if (!("spec" in checked)) return checked;
    const { row, view, spec, parsed } = checked;
    const audit = <T>(answer: T, at: CallAt, approval: CallApproval, outcome: CallOutcome): T => {
      this.options.audit?.(caller, callAudit(caller, at, parsed, approval, outcome));
      return answer;
    };
    const unexplained = reasonRefusal(row, view.name, spec.name, this.callerKind(caller), reason);
    if (unexplained) return audit(unexplained, checked, "none", "refused");
    const asks = () =>
      keepAsk(
        {
          ...this.asked(caller, row, view.name, spec, parsed),
          reason: caller.kind === "panel" ? this.panelUse(caller.panel, row)?.why : reason,
        },
        this.options.asks,
      );
    const reader = this.isReader(caller);
    // The yes is read once, before the run, so a rule changed while a slow call runs does not rewrite what let it run.
    const yes = reader
      ? this.runsForReader(row, spec)
        ? "reader"
        : undefined
      : this.covered(caller, row, spec, parsed);
    const runs = yes !== undefined;
    const placed =
      runs || reader || caller.kind !== "task"
        ? undefined
        : await this.insideJob(caller.taskId, row, view.name, spec, parsed, reason);
    if (!runs && !placed) return audit(asks(), checked, "none", "asked");
    const at = placed ?? { row, view, spec };
    const { answer, unknown } = await this.run(at.row, at.view.name, at.spec.name, parsed, caller);
    audit(answer, at, yes ?? "job", callOutcome(answer, unknown));
    if (placed && caller.kind === "task")
      this.options.jobs?.note(caller.taskId, placedLine(placed, answer, unknown));
    if (answer.confirm)
      return keepConfirm(
        {
          ...this.asked(caller, at.row, at.view.name, at.spec, parsed),
          reason: caller.kind === "panel" ? this.panelUse(caller.panel, row)?.why : reason,
        },
        // No card of the app's own came before this call (INF-9048).
        { ...answer.confirm, unasked: true },
        this.options.asks,
      );
    this.panelRead(caller, row, view.name, action, answer.refused ? answer.text : null);
    return caller.kind === "firstmate" && spec.effect !== "reads" && !answer.refused
      ? { ...answer, ran: spec.effect }
      : answer;
  }

  /**
   * The yes that already lets this call run without a card, first match
   * first: the action Always allowed, a place that asks the captain itself,
   * a place Always allow here kept, or, for a task's crewmate, its task's
   * own yes; undefined where none does.
   */
  private covered(
    caller: IntegrationCaller,
    row: Row,
    spec: IntegrationActionSpec,
    input: unknown,
  ): CallApproval | undefined {
    if (this.granted(row, spec)) return "always";
    if (placeAsks(this.options.store, row, spec)) return "place-asks";
    if (this.yeses.placeAllows(row.ref, spec, input)) return "place";
    if (caller.kind === "task" && this.yeses.taskAllows(caller.taskId, row.ref, spec, input))
      return "task";
    return undefined;
  }

  /**
   * A crewmate's call a decision model placed inside a job (`screenCall`),
   * once what the captain's click would check (`sendTaken`) holds again.
   */
  private async insideJob(
    taskId: string,
    row: Row,
    name: string,
    spec: IntegrationActionSpec,
    input: unknown,
    reason: string | undefined,
  ): Promise<Placed | undefined> {
    const jobs = this.options.jobs;
    if (!jobs) return undefined;
    const host = { models: jobs.models, asks: this.options.asks, yeses: this.yeses };
    const placed = await screenCall(host, taskId, row.ref, name, spec, input, reason);
    const now = this.rows().find((entry) => entry.connection.id === row.connection.id);
    if (!placed || !now || now.ref !== row.ref || now.settings.paused) return undefined;
    const nowSpec = now.connection.actions.find((entry) => entry.name === spec.name);
    if (!nowSpec || now.settings.off?.includes(nowSpec.name) || nowSpec.unavailable)
      return undefined;
    if (actionSignature(nowSpec) !== actionSignature(spec)) return undefined;
    const view = this.viewOf(now);
    const caller: IntegrationCaller = { kind: "task", taskId };
    const fits = nowSpec.input.safeParse(input).success && !this.isReader(caller);
    if (!fits || this.fileRefusal(caller, view.name, nowSpec)) return undefined;
    return stillHeld(host, taskId, now.ref, nowSpec, placed.yes)
      ? { ...placed, row: now, view, spec: nowSpec }
      : undefined;
  }

  /** A panel's call is counted toward its reads that keep failing, by where it reached and how it ended. */
  private panelRead(
    caller: IntegrationCaller,
    row: Row,
    place: string,
    action: string,
    failure: string | null,
  ): void {
    if (caller.kind !== "panel") return;
    caller.panel.reads?.({ kind: "call", integration: row.connection.id, place, action }, failure);
  }

  /**
   * Every check a call passes before a rule decides it: the connection by
   * its name, a panel's manifest, a reader's reach, paused, the kind's own
   * preparation, the action, Off, the input's schema and a file it would
   * save. A row asked ahead passes the same checks.
   */
  private async checked(
    caller: IntegrationCaller,
    name: string,
    action: string,
    input: unknown,
  ): Promise<
    | { row: Row; view: IntegrationView; spec: IntegrationActionSpec; parsed: unknown }
    | IntegrationAnswer
  > {
    let row = this.find(name);
    if (!("connection" in row)) return row;
    if (caller.kind === "panel") {
      const unnamed = this.panelRefusal(caller.panel, row, { action });
      if (unnamed) return unnamed;
    }
    if (this.isReader(caller) && READER_REFUSED_KINDS.has(row.binding.kind))
      return { text: READER_WORDS.forge, refused: "refused" };
    if (row.settings.paused)
      return {
        text: `${this.viewOf(row).name} is paused. The captain resumes it in Settings → Integrations.`,
        refused: "refused",
      };
    // Before the kind prepares it, so a server this caller's policy blocks is never started for it.
    const blocked = mcpRefusal(this.mcpPolicy(caller), row.connection, this.names.rowName(row));
    if (blocked) return { text: blocked, refused: "refused" };
    const ref = row.ref;
    try {
      await row.binding.prepare?.(row.connection.id);
    } catch (error) {
      const text = this.redact(String(error));
      this.panelRead(caller, row, this.names.rowName(row), action, text);
      return { text, refused: "refused" };
    }
    row = this.find(name);
    if (!("connection" in row)) return row;
    if (row.ref !== ref) return { text: m.integrationsMcpEditChanged(), refused: "refused" };
    const view = this.viewOf(row);
    if (view.paused)
      return {
        text: `${view.name} is paused. The captain resumes it in Settings → Integrations.`,
        refused: "refused",
      };
    const spec = row.connection.actions.find((entry) => entry.name === action);
    if (!spec)
      return {
        text: `${view.name} has no action "${action}". Its actions: ${row.connection.actions.map((entry) => entry.name).join(", ")}.`,
        refused: "invalid",
      };
    if (row.settings.off?.includes(spec.name))
      return {
        text: `${view.name}'s action ${spec.name} is off. The captain turns it on in Settings → Integrations.`,
        refused: "refused",
      };
    if (spec.unavailable) return { text: spec.unavailable, refused: "refused" };
    const denied = mcpRefusal(
      this.mcpPolicy(caller),
      row.connection,
      this.names.rowName(row),
      spec,
    );
    if (denied) return { text: denied, refused: "refused" };
    const inputValue = input ?? {};
    const parsed = spec.input.safeParse(inputValue);
    if (!parsed.success)
      return {
        text: `That input does not fit ${view.name}'s ${spec.name}: ${zodRefusal(parsed.error, { input: inputValue, root: "input" })}`,
        refused: "invalid",
      };
    const noFile = this.fileRefusal(caller, view.name, spec);
    if (noFile) return { text: noFile, refused: "refused" };
    return { row, view, spec, parsed: parsed.data };
  }

  /**
   * A task's crewmate asks ahead for its job's calls (INF-7339 piece 3,
   * `askAhead`): each row is checked as its call would be and nothing runs.
   */
  private ahead(taskId: string, rows: unknown): Promise<AheadAnswer> {
    const caller: IntegrationCaller = { kind: "task", taskId };
    return askAhead(taskId, rows, {
      reader: this.isReader(caller),
      asks: this.options.asks,
      check: async (one) => {
        const checked = await this.checked(caller, one.name, one.action, one.input);
        if (!("spec" in checked)) return { refused: checked };
        const { row, view, spec, parsed } = checked;
        if (this.covered(caller, row, spec, parsed) !== undefined)
          return { covered: scopeOf(spec, parsed).words };
        return { call: this.asked(caller, row, view.name, spec, parsed) };
      },
    });
  }

  private callerKind(caller: IntegrationCaller): "task" | "firstmate" | "reader" | "panel" {
    return this.isReader(caller) ? "reader" : caller.kind;
  }

  /** The caller is an unsafe data reader's task (docs/agents-reach.md, "An unsafe data reader"). */
  private isReader(caller: IntegrationCaller): boolean {
    return caller.kind === "task" && this.options.readers?.is(caller.taskId) === true;
  }

  /**
   * Whether an unsafe data reader's call runs without the captain's click:
   * only a read the captain saved at Always allow themselves, on a kind
   * other than an MCP server, which receives what the call asks and may pass
   * it on. A place that asks itself starts its reads at allow with no choice
   * of the captain's (`placeAsks`), and that start never runs a reader's
   * read. Every change or send waits, whatever its rule, and no allowance
   * for the rest of a task covers a reader.
   */
  private runsForReader(row: Row, spec: IntegrationActionSpec): boolean {
    return spec.effect === "reads" && row.binding.kind !== "mcp" && this.granted(row, spec);
  }

  /**
   * The captain's click on a kept ask's card: take it once - marked taken
   * before it runs - and run exactly what was kept, if the integration and
   * its action still allow it. Its answer comes back with every kept key
   * replaced, and it is never run again. `picked` is the captain's answer
   * to a place's question on a confirmation card (`IntegrationAsk.confirm`).
   */
  async sendAsk(
    taskId: string,
    askId: string,
    choice: IntegrationApprovalChoice = "once",
    picked?: string,
  ): Promise<IntegrationAskSent> {
    const taken = this.options.asks?.take(taskId, askId) ?? { refused: "nothing keeps asks here." };
    return this.sendTaken(taskId, taken, choice, picked);
  }

  /**
   * Run an ask its owner already took, once: the first mate's ask is taken
   * from its card's row in the same transaction that closes that row
   * (INF-1108). It runs as whoever asked it. A confirmation's ask runs only
   * with one of the place's own choices, which the call carries back to it;
   * a place that asks again raises a new confirmation, and this ask ran
   * nothing.
   */
  async sendTaken(
    taskId: string,
    taken: IntegrationAskTaken,
    choice: IntegrationApprovalChoice = "once",
    picked?: string,
  ): Promise<IntegrationAskSent> {
    const asks = this.options.asks;
    if ("refused" in taken)
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } };
    if (taken.ask.kind !== "integration") {
      const why = "it is a write where a project lives, not an integration's action";
      asks?.record(taskId, taken.ask.id, { kind: "refused", why });
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why } };
    }
    const ask = taken.ask;
    const done = (outcome: WriteAskOutcome, answer?: string, told = false): IntegrationAskSent => {
      if (!told) outcome = withRan(ask, outcome);
      asks?.record(taskId, ask.id, outcome);
      return {
        ok: outcome.kind === "ran" || outcome.kind === "allowed",
        ask,
        call: ask.action,
        place: ask.place,
        outcome,
        ...(answer !== undefined ? { answer } : {}),
      };
    };
    if (choice === "deny")
      return done({
        kind: "refused",
        why: NOT_NOW_WHY,
        declined: true,
      });
    if (ask.ahead && choice !== "task") return done({ kind: "refused", why: AHEAD_WORDS.onlyTask });
    if (ask.confirm && choice !== "once")
      return done({
        kind: "refused",
        // i18n-exempt: words served to the crew, which stay English
        why: `${ask.place}'s question takes one answer, sent once. Nothing ran.`,
      });
    if (ask.confirm && !ask.confirm.options.some((option) => option.value === picked))
      return done({
        kind: "refused",
        // i18n-exempt: words served to the crew, which stay English
        why: `The captain picked none of ${ask.place}'s choices. Nothing ran.`,
      });
    // A reader's call never earns a grant: its card offers only Only this time.
    if (ask.by === undefined && choice !== "once" && this.options.readers?.is(taskId))
      return done({
        kind: "refused",
        why: READER_WORDS.onlyOnce,
      });
    let row = this.rows().find((entry) => entry.connection.id === ask.integration);
    if (!row) return done({ kind: "refused", why: `${ask.place} is no longer connected` });
    try {
      await row.binding.prepare?.(row.connection.id);
    } catch (error) {
      return done({ kind: "refused", why: this.redact(String(error)) });
    }
    row = this.rows().find((entry) => entry.connection.id === ask.integration);
    if (!row) return done({ kind: "refused", why: `${ask.place} is no longer connected` });
    // The id alone can name a connection added after this one was removed.
    if (ask.connection === undefined)
      return done({
        kind: "refused",
        why: `it was kept before the app could tell one ${ask.place} connection from another; ask again`,
      });
    if (ask.connection !== row.ref)
      return done({
        kind: "refused",
        why: `${ask.place} was removed or replaced since it was asked; ask again`,
      });
    const view = this.viewOf(row);
    const spec = row.connection.actions.find((entry) => entry.name === ask.action);
    if (view.paused) return done({ kind: "refused", why: `${view.name} is paused` });
    if (!spec || row.settings.off?.includes(spec.name))
      return done({ kind: "refused", why: `${view.name}'s action ${ask.action} is off` });
    const signature = ask.ahead?.signature ?? ask.signature;
    if (!signature || !signatureHolds(spec, signature))
      return done({
        kind: "refused",
        why: "The action changed since it was asked; call again with a reason.",
      });
    const parsed = spec.input.safeParse(JSON.parse(ask.input));
    if (!parsed.success)
      return done({ kind: "refused", why: `its input no longer fits ${view.name}'s ${spec.name}` });
    const caller: IntegrationCaller =
      ask.by === "firstmate"
        ? { kind: "firstmate" }
        : ask.by === "panel" && ask.panel
          ? // The captain's click runs exactly what was kept, as the panel that asked it.
            { kind: "panel", panel: { key: ask.panel.key, title: ask.panel.title, uses: [] } }
          : { kind: "task", taskId };
    const noFile = this.fileRefusal(caller, view.name, spec);
    if (noFile) return done({ kind: "refused", why: noFile });
    // The policy may have changed while the ask waited for the captain.
    const blocked = mcpRefusal(
      this.mcpPolicy(caller),
      row.connection,
      this.names.rowName(row),
      spec,
    );
    if (blocked) return done({ kind: "refused", why: blocked });
    // A row asked ahead keeps its task yes, for the scope its input still names, and runs nothing.
    if (ask.ahead) {
      if (caller.kind !== "task" || scopeOf(spec, parsed.data).key !== ask.scope?.key)
        return done({ kind: "refused", why: AHEAD_WORDS.scopeChanged });
      const allowance = this.yeses.allowForTask(taskId, row.ref, spec, ask);
      if (!allowance) return done({ kind: "refused", why: AHEAD_WORDS.notKept });
      this.changed();
      return { ...done({ kind: "allowed" }), allowance };
    }
    // Always allow saves what its card said (`IntegrationAsk.always`), before the call runs.
    if (choice === "always" && ask.always === "none")
      return done({ kind: "refused", why: NO_LASTING_YES });
    if (choice === "always" && ask.always === "place") {
      const scope = scopeOf(spec, parsed.data);
      if (lastingYes(spec, scope) !== "place" || scope.key !== ask.scope?.key)
        return done({ kind: "refused", why: NO_LASTING_YES });
      if (!this.yeses.keepPlace(row.ref, spec, scope, ask.card ?? `integration-ask-${ask.id}`))
        return done({ kind: "refused", why: PLACE_TOO_LONG });
      this.changed();
    } else if (choice === "always") {
      this.grant(row, spec, true);
      this.options.ruleChanged?.();
    }
    // Allow for the rest of this task is kept before the call runs, as Always allow is.
    const allowance =
      choice === "task" && caller.kind === "task"
        ? this.yeses.allowForTask(taskId, row.ref, spec, ask)
        : undefined;
    if (allowance) this.changed();
    const confirmed: IntegrationConfirmed | undefined =
      ask.confirm && picked !== undefined
        ? { state: ask.confirm.state, choice: picked }
        : undefined;
    // An Always choice is kept as it leaves for the place, whatever the call then answers (INF-9048).
    if (picked !== undefined && this.keeps.keep(row.ref, ask, picked)) this.changed();
    const { answer, unknown } = await this.run(
      row,
      view.name,
      spec.name,
      parsed.data,
      caller,
      confirmed,
    );
    const outcome = callOutcome(answer, unknown);
    this.options.audit?.(
      caller,
      callAudit(caller, { row, view, spec }, parsed.data, takenApproval(choice), outcome),
    );
    if (answer.confirm) {
      const now = (this.options.now ?? Date.now)();
      // confirmAgain's words name what ran, for the answered ask and the new one alike.
      const sent = done(
        { kind: "refused", ...confirmAgain(this.options.asks, taskId, ask, answer.confirm, now) },
        undefined,
        true,
      );
      return allowance ? { ...sent, allowance } : sent;
    }
    const sent = unknown
      ? done({ kind: "unknown", why: answer.text })
      : answer.refused
        ? done({ kind: "refused", why: answer.text })
        : done({ kind: "ran" }, answer.text);
    return allowance ? { ...sent, allowance } : sent;
  }

  /**
   * A key typed into an integration's row. No kind keeps one any more: a
   * sign-in keeps its key in Secrets (docs/integrations.md, "Keys"), so
   * every slot is refused and nothing is written.
   */
  setSecret(id: string, slot: string, _value: string | null): IntegrationsView {
    const row = this.byId(id);
    throw new IntegrationRefusal(`${this.viewOf(row).name} has no key named ${slot}.`);
  }

  /** Text with every key a kind holds in memory replaced, for whatever leaves the service. */
  private redact(text: string): string {
    return this.options.bindings.reduce((out, binding) => binding.redact?.(out) ?? out, text);
  }

  /**
   * Run one action through its binding; its answer leaves with every kept
   * key replaced. `unknown` says it failed after the request left, so what
   * came of it is not known.
   */
  private async run(
    row: Row,
    name: string,
    action: string,
    input: unknown,
    caller: IntegrationCaller,
    confirmed?: IntegrationConfirmed,
  ): Promise<{ answer: IntegrationAnswer; unknown?: true }> {
    const redact = (text: string) => this.redact(text);
    // An unsafe data reader's answer is marked whole, its binding's refusals
    // and errors too, since a server's own words can carry a stranger's; and
    // once an answer reaches it, the reader holds something of the captain's.
    const reader = this.isReader(caller);
    const served = (fenced: string): string => {
      if (!reader || caller.kind !== "task") return fenced;
      if (fenced.length > READER_INTEGRATION_ANSWER_MAX)
        return READER_WORDS.tooLong(name, action, fenced.length);
      this.options.readers?.holds(caller.taskId, name);
      return fenced;
    };
    const ownLabel = row.connection.fence ?? row.binding.fence;
    const readerLabel = ownLabel ?? READER_INTEGRATION_FENCE;
    // Only the binding's own label is kept for a while and noted as read
    // (`IntegrationBinding.kept`); a connection's label and the reader's
    // stand-in label are not.
    const noted = !row.connection.fence && row.binding.fence !== undefined;
    try {
      if (
        row.connection.canEditRuns &&
        this.options.store.connections()[row.connection.id]?.ref !== row.ref
      )
        return { answer: { text: m.integrationsMcpEditChanged(), refused: "refused" } };
      const called = await (confirmed
        ? row.binding.call(row.connection.id, action, input, caller, confirmed)
        : row.binding.call(row.connection.id, action, input, caller));
      // The place's question: nothing ran, and its words go to the captain alone.
      if (called.confirm) return { answer: { text: "", confirm: called.confirm } };
      const { file: delivered, ...answer } = called;
      if (delivered && !answer.refused)
        answer.text = await saveDeliveredFile(this.options, row, caller, delivered);
      const text = redact(answer.text);
      const label = reader ? readerLabel : answer.refused ? undefined : ownLabel;
      // A too-long answer is withheld, not refused: a change behind it still ran.
      const marked = label ? fencedAnswer(text, this.fence(label, caller, noted)) : text;
      return { answer: { ...answer, text: served(marked) } };
    } catch (error) {
      const text = redact(
        error instanceof IntegrationOutcomeUnknown
          ? `${name}'s ${action} has an unknown outcome: ${error.message}
Do not repeat this call; read ${name} to check what happened first.`
          : `${name} could not do that: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {
        answer: {
          text: reader ? served(fencedAnswer(text, this.fence(readerLabel, caller, noted))) : text,
          refused: "refused",
        },
        ...(error instanceof IntegrationOutcomeUnknown ? { unknown: true as const } : {}),
      };
    }
  }

  /**
   * Why an action that delivers a file cannot run for this caller: the
   * first mate has no folder to save into, and a task's computer may need
   * an update first. Undefined for every other action.
   */
  private fileRefusal(
    caller: IntegrationCaller,
    name: string,
    spec: IntegrationActionSpec,
  ): string | undefined {
    if (spec.delivers !== "file") return undefined;
    if (this.isReader(caller)) return READER_WORDS.file(name, spec.name);
    if (caller.kind === "firstmate")
      return `Not run: ${name}'s ${spec.name} saves a file into a task's hand-over folder, so only a crewmate can call it. Start a crewmate whose brief names the call and its reason.`;
    if (caller.kind === "panel")
      return `Not run: ${name}'s ${spec.name} saves a file into a task's hand-over folder, so only a crewmate can call it.`;
    if (!this.options.files) return `Not run: ${name}'s ${spec.name} cannot save files here.`;
    const refusal = this.options.files.refusal(caller.taskId);
    return refusal ? `Not run: ${refusal}` : undefined;
  }

  /**
   * What an ask's card offers past Only this time: the scope, always for a
   * crewmate and for the first mate or a panel where Always allow keeps a
   * place or none, and what Always allow saves (INF-7339 piece 2).
   */
  private offered(caller: IntegrationCaller, spec: IntegrationActionSpec, input: unknown) {
    const scope = scopeOf(spec, input);
    const always = lastingYes(spec, scope);
    return {
      ...(caller.kind === "task" || always ? { scope } : {}),
      ...(always ? { always } : {}),
    };
  }

  /** The call a kept ask names (`AskedCall`), as this service resolved it. */
  private asked(
    caller: IntegrationCaller,
    row: Row,
    name: string,
    spec: IntegrationActionSpec,
    input: unknown,
  ): Omit<AskedCall, "reason"> {
    const reader = this.isReader(caller);
    return {
      caller,
      integration: row.connection.id,
      connection: row.ref,
      name,
      spec,
      input,
      reader,
      signature: actionSignature(spec),
      ...(reader ? {} : this.offered(caller, spec, input)),
      now: this.options.now ?? Date.now,
    };
  }

  /**
   * The entry of a panel's manifest that names this row: the connection it
   * names by name, id or reference is the row's (docs/integrations.md,
   * "Names"), so a rename in Settings never strands it.
   */
  private panelUse(panel: PanelCaller, row: Row): PanelIntegrationUse | undefined {
    return panel.uses.find((use) => {
      const named = this.find(use.integration);
      return "connection" in named && named.connection.id === row.connection.id;
    });
  }

  /**
   * Why a panel may not reach this row, action or event: its manifest names
   * neither. Undefined when it does. One wording, the lint's too.
   */
  private panelRefusal(
    panel: PanelCaller,
    row: Row,
    what?: { action: string } | { event: string },
  ): IntegrationAnswer | undefined {
    const use = this.panelUse(panel, row);
    const name = this.viewOf(row).name;
    if (!use) return { text: undeclaredIntegrationMessage(name), refused: "refused" };
    if (what && "action" in what && !use.actions?.includes(what.action))
      return { text: undeclaredIntegrationMessage(name, what), refused: "refused" };
    if (what && "event" in what && !use.events?.includes(what.event))
      return { text: undeclaredIntegrationMessage(name, what), refused: "refused" };
    return undefined;
  }

  /**
   * One panel's reach (docs/integrations.md, "Panels"): the connections its
   * manifest names, with only the actions and events it names, the same
   * answers every caller gets, and its calls under each action's own rule.
   */
  forPanel(panel: PanelCaller): PanelIntegrationsReach {
    const caller: IntegrationCaller = { kind: "panel", panel };
    const narrowed = (row: Row) => {
      const use = this.panelUse(panel, row);
      return use
        ? { actions: new Set(use.actions ?? []), events: new Set(use.events ?? []) }
        : undefined;
    };
    return {
      list: () =>
        this.rows().flatMap((row) => {
          const use = narrowed(row);
          if (!use) return [];
          const entry = this.rosterEntry(row);
          return [
            {
              ...entry,
              actions: (entry.actions as { name: string }[]).filter((action) =>
                use.actions.has(action.name),
              ),
              ...(entry.events
                ? { events: (entry.events as string[]).filter((event) => use.events.has(event)) }
                : {}),
            },
          ];
        }),
      show: (name) => {
        const row = this.find(name);
        if (!("connection" in row)) return row;
        const unnamed = this.panelRefusal(panel, row);
        if (unnamed) return unnamed;
        const use = narrowed(row);
        const shown = this.show(name);
        if (isIntegrationAnswer(shown) || !use) return shown;
        const { keys: _keys, ...rest } = shown;
        return {
          ...rest,
          actions: (shown.actions as { name: string }[]).filter((action) =>
            use.actions.has(action.name),
          ),
          ...(shown.events
            ? {
                events: (shown.events as { name: string; listen?: string }[])
                  .filter((event) => use.events.has(event.name))
                  .map(({ listen: _listen, ...event }) => event),
              }
            : {}),
        };
      },
      call: (name, action, input) => this.call(caller, name, action, input),
      look: async (name, event, cursor) => {
        const row = this.find(name);
        if (!("connection" in row)) return row;
        const unnamed = this.panelRefusal(panel, row, { event });
        if (unnamed) return unnamed;
        const read = (failure: string | null) =>
          panel.reads?.(
            {
              kind: "event",
              integration: row.connection.id,
              place: this.names.rowName(row),
              event,
            },
            failure,
            (row.connection.events?.find((spec) => spec.name === event)?.every ?? 0) * 60_000,
          );
        try {
          const look = await this.look(
            row.connection.id,
            event,
            cursor,
            undefined,
            row.ref,
            caller,
          );
          read(null);
          return look;
        } catch (error) {
          // The app's own refusal - paused, removed, no such event - is no failed read.
          if (!(error instanceof IntegrationRefusal))
            read(this.redact(error instanceof Error ? error.message : String(error)));
          return {
            text: this.redact(error instanceof Error ? error.message : String(error)),
            refused: "refused",
          };
        }
      },
      every: (name, event) => {
        const row = this.find(name);
        if (!("connection" in row) || this.panelRefusal(panel, row, { event })) return undefined;
        return row.connection.events?.find((spec) => spec.name === event)?.every;
      },
    };
  }

  private allowed(row: Row, spec: IntegrationActionSpec): boolean {
    return this.granted(row, spec) || placeAsks(this.options.store, row, spec);
  }

  /** The captain saved Always allow for this action as it now reads. */
  private granted(row: Row, spec: IntegrationActionSpec): boolean {
    return this.options.store.approvals()[row.ref]?.[spec.name] === actionSignature(spec);
  }

  private grant(row: Row, spec: IntegrationActionSpec, allowed: boolean): void {
    const all = this.options.store.approvals();
    const actions = all[row.ref] ?? {};
    if (allowed) actions[spec.name] = actionSignature(spec);
    else delete actions[spec.name];
    if (Object.keys(actions).length) all[row.ref] = actions;
    else delete all[row.ref];
    this.options.store.writeApprovals(all);
    if (allowed) chooseAsks(this.options.store, row, spec, false);
    // Any change of the rule or the switch ends Allow for the rest of this task (INF-2993).
    const marks = this.options.store.ruleMarks();
    marks[row.ref] = { ...(marks[row.ref] ?? {}), [spec.name]: randomUUID() };
    this.options.store.writeRuleMarks(marks);
    this.changed();
  }

  /**
   * The captain's rule now for `action` of the connection `id`, while it is
   * still the connection `ref` names; undefined once it is gone or replaced.
   */
  actionRule(id: string, ref: string | undefined, action: string): IntegrationRule | undefined {
    const row = this.rows().find((entry) => entry.connection.id === id);
    const spec = row?.connection.actions.find((entry) => entry.name === action);
    if (!row || !spec || ref === undefined || row.ref !== ref) return undefined;
    return integrationRule(this.allowed(row, spec), !row.settings.off?.includes(spec.name));
  }

  /** Captain-only action-catalog setting, separate from agents' rename/pause changes. */
  setRule(id: string, action: string, allowed: boolean, expected?: string): IntegrationsView {
    const row = this.byId(id);
    if (allowed) checkGrant(row, expected);
    const spec = row.connection.actions.find((entry) => entry.name === action);
    if (!spec) throw new IntegrationRefusal(`${this.viewOf(row).name} has no action ${action}.`);
    // Kept before the grant goes, so no reading between them finds the place asking.
    if (!allowed) chooseAsks(this.options.store, row, spec, true);
    this.grant(row, spec, allowed);
    this.options.ruleChanged?.();
    return this.view();
  }

  /** Settings' list of saved places and open tasks' yeses (INF-7339 piece 2). */
  places(): IntegrationPlacesView {
    return this.yeses.view(this.rows().map(yesRow), this.options.openAllowances?.() ?? []);
  }

  /** The captain's Remove on one saved place, in Settings: the next call there asks. */
  forgetPlace(id: string, action: string, scope: string): IntegrationPlacesView {
    if (this.yeses.forget(this.byId(id).ref, action, scope)) this.changed();
    return this.places();
  }

  /** What one task's crewmate reaches: every integration, under that task's rules. */
  forTask(taskId: string): TaskIntegrations {
    return {
      list: async () => this.roster(),
      show: async (name) => this.show(name),
      call: (name, action, input, _signal, reason) =>
        this.call({ kind: "task", taskId }, name, action, input, reason),
      ahead: (rows) => this.ahead(taskId, rows),
    };
  }

  /**
   * What an unsafe data reader reaches (docs/agents-reach.md, "An unsafe
   * data reader"): every integration but those where projects live, under
   * its task's rules (`call`), with each action's rule as it holds for the
   * reader: allow only where the call would run without the captain's click.
   * Neither its list nor a show names the account a connection signed in as.
   */
  forReader(taskId: string): TaskIntegrations {
    const reach = (name: string): Row | IntegrationAnswer => {
      const row = this.find(name);
      if ("connection" in row && READER_REFUSED_KINDS.has(row.binding.kind))
        return { text: READER_WORDS.forge, refused: "refused" };
      return row;
    };
    return {
      list: async () =>
        this.rows()
          .filter((row) => !READER_REFUSED_KINDS.has(row.binding.kind))
          .map((row) => {
            // The signed-in account is the captain's own, which a reader could carry off.
            const { account: _account, ...entry } = this.rosterEntry(row);
            return {
              ...entry,
              actions: row.connection.actions.map((spec) =>
                listedAction(spec, this.readerRule(row, spec)),
              ),
            };
          }),
      show: async (name) => {
        const row = reach(name);
        if (!("connection" in row)) return row;
        const whole = this.show(name);
        if (isIntegrationAnswer(whole)) return whole;
        const { account: _account, ...shown } = whole;
        const rules = new Map(
          row.connection.actions.map((spec) => [spec.name, this.readerRule(row, spec)]),
        );
        return {
          ...shown,
          actions: (shown.actions as Record<string, unknown>[]).map((action) => ({
            ...action,
            rule: rules.get(String(action.name)) ?? action.rule,
          })),
        };
      },
      call: (name, action, input, _signal, reason) =>
        this.call({ kind: "task", taskId }, name, action, input, reason),
      // A reader's task is refused there: its calls wait one at a time.
      ahead: (rows) => this.ahead(taskId, rows),
    };
  }

  /** An action's rule as it holds for an unsafe data reader (`runsForReader`). */
  private readerRule(row: Row, spec: IntegrationActionSpec): ReaderRule {
    // A file-saving action is refused for a reader (`fileRefusal`) whatever the captain set.
    if (spec.delivers === "file") return "closed";
    if (row.settings.off?.includes(spec.name)) return integrationRule(false, false);
    return integrationRule(this.runsForReader(row, spec), true);
  }

  /**
   * Add a connection of a kind the person adds from their own words (an
   * MCP server): the binding connects, and the new row shows what it found.
   */
  async add(
    kind: IntegrationKind,
    input: { name: string } & Record<string, unknown>,
    signIn = false,
    /** The window's id for the sign-in this addition may wait on. */
    attempt?: string,
    /** The app the person registered there, for a sign-in that registers none itself. */
    app?: IntegrationOwnApp,
  ) {
    const binding = this.options.bindings.find((entry) => entry.kind === kind);
    if (!binding?.add)
      throw new IntegrationRefusal(
        `${INTEGRATION_KIND_NAMES[kind]} is connected by signing in, not added from a form.`,
      );
    // The name and the id are held before the place is asked, so an addition
    // or a sign-in that overlaps this one cannot take either (INF-948).
    this.assertNameFree(input.name);
    const by = Symbol(kind);
    this.names.claim(input.name, kind, by);
    // Only Settings' own form signs in, in the person's browser; the first
    // mate's addition of a server that asks for one is refused with words.
    const waiting = signIn ? this.waitForSignIn(input.name, attempt) : undefined;
    let id: string;
    try {
      id = await binding.add(
        input,
        (candidate) => {
          if (this.names.holder(candidate) || !integrationIdSchema.safeParse(candidate).success)
            return false;
          this.names.claim(candidate, kind, by);
          return true;
        },
        waiting && app ? { ...waiting.handle, app } : waiting?.handle,
      );
    } catch (error) {
      const ended = waiting?.ended();
      if (ended) throw new IntegrationRefusal(ended);
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      this.names.release(by);
      waiting?.done();
    }
    return { id, view: this.changed() };
  }

  /**
   * Sign one connection in again in the person's browser (an MCP server
   * whose sign-in ended). Its switches stay as they were; Always allow
   * ends on each of its actions, since the sign-in may be another account.
   */
  async signInAgain(id: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    if (!row.binding.signInAgain || !row.connection.signIn)
      throw new IntegrationRefusal(m.integrationsSignInNoneAgain({ name: this.viewOf(row).name }));
    const waiting = this.waitForSignIn(this.viewOf(row).name);
    try {
      await row.binding.signInAgain(row.connection.id, waiting.handle);
    } catch (error) {
      const ended = waiting.ended();
      if (ended) throw new IntegrationRefusal(ended);
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      waiting.done();
    }
    const after = this.byId(id);
    for (const spec of after.connection.actions)
      if (this.allowed(after, spec)) this.grant(after, spec, false);
    this.yeses.forgetConnection(after.ref);
    const view = this.changed();
    this.options.ruleChanged?.();
    return view;
  }

  /**
   * Open the page the waiting sign-in opened once more, as when the person
   * closed it; with `attempt`, only that attempt's page.
   */
  async openSignInPage(attempt?: string): Promise<IntegrationsView> {
    const page = this.signInPage;
    if (!page || (attempt !== undefined && page.attempt !== attempt))
      throw new IntegrationRefusal(m.integrationsSignInNoneWaiting());
    await page.again();
    return this.view();
  }

  /**
   * One sign-in waiting for the person's browser, ending any before it;
   * the page it opens shows in the view until `done`.
   */
  private waitForSignIn(name: string, attempt: string = randomUUID()) {
    this.signingIn?.abort();
    this.signInPage = undefined;
    const controller = new AbortController();
    this.signingIn = controller;
    this.signingInAttempt = attempt;
    // A page that shows an error and never comes back would otherwise hold
    // the wait, and the form's Connect, until the person cancels.
    let timedOut = false;
    const limit = setTimeout(() => {
      if (this.signingIn !== controller) return;
      timedOut = true;
      this.cancelSignIn();
    }, SIGN_IN_WAIT_MS);
    limit.unref?.();
    controller.signal.addEventListener("abort", () => clearTimeout(limit), { once: true });
    // The wait stops being this sign-in's to end: Cancel, the limit or
    // another sign-in no longer reach it. False when one already had.
    const settle = () => {
      clearTimeout(limit);
      if (this.signingIn !== controller || controller.signal.aborted) return false;
      this.signingIn = undefined;
      this.signingInAttempt = undefined;
      if (this.signInPage) {
        this.signInPage = undefined;
        this.changed();
      }
      return true;
    };
    return {
      /** The words an ended wait refuses with, or undefined while it was not ended. */
      ended: () =>
        controller.signal.aborted
          ? timedOut
            ? m.integrationsSignInTimedOut({ name })
            : m.integrationsSignInCancelled()
          : undefined,
      handle: {
        signal: controller.signal,
        opened: (page: { page: string; again: () => Promise<void> }) => {
          if (this.signingIn !== controller) return;
          this.signInPage = { name, attempt, ...page };
          this.changed();
        },
      },
      settle,
      done: () => void settle(),
    };
  }

  /**
   * Sign in to a kind that signs in in the person's browser (Google): the
   * binding opens the page and waits for it to come back, and the new row
   * shows who it is. A second sign-in ends the first, and so does
   * `cancelSignIn`; an ended one throws words. A kind with a notice
   * (`INTEGRATION_NOTICES`, INF-949) signs in only with the person's accept
   * of it: without one, nothing opens, nothing waiting ends, and nothing is
   * asked of the kind.
   */
  async signIn(
    kind: IntegrationKind,
    consent?: IntegrationSignInConsent,
  ): Promise<{ id: string; view: IntegrationsView }> {
    const binding = this.options.bindings.find((entry) => entry.kind === kind);
    if (!binding?.signIn)
      throw new IntegrationRefusal(
        `${INTEGRATION_KIND_NAMES[kind]} is not signed in to from here in this version of the app.`,
      );
    if (INTEGRATION_NOTICES[kind] && consent?.noticeAccepted !== true)
      throw new IntegrationRefusal(integrationNoticeRefusal(INTEGRATION_KIND_NAMES[kind]));
    // Two rows never share a name: the row keeps its name, or a new one takes
    // its kind's, so another row under that name stops the sign-in before the
    // browser opens and before any key is kept.
    const kindName = INTEGRATION_KIND_NAMES[kind];
    const own = this.rows().find((row) => row.binding.kind === kind);
    const name = own ? this.viewOf(own).name : kindName;
    const holder = this.names.holder(name, { kind });
    if (holder && "row" in holder) {
      const held = INTEGRATION_KIND_NAMES[holder.row.binding.kind];
      throw new IntegrationRefusal(
        `The ${held} named ${this.viewOf(holder.row).name} already uses that name, so ${kindName} cannot be added beside it. Remove that ${held} in Settings → Integrations, or ask your first mate to rename it, then sign in to ${kindName} again.`,
      );
    }
    if (holder)
      throw new IntegrationRefusal(
        "claim" in holder
          ? `An integration named ${name} is being added, so ${kindName} cannot be added beside it until that ends. Then sign in to ${kindName} again.`
          : "app" in holder
            ? `${name} names the app's own ${holder.app} events, so ${kindName} cannot be added under it.`
            : `${name} belongs to your ${holder.reserved} connection, so ${kindName} cannot be added under it.`,
      );
    const waiting = this.waitForSignIn(name);
    // The name is held while the browser is open; a sign-in this one ends lets go of its own.
    const by = Symbol(kind);
    this.names.claim(name, kind, by);
    // Aborted last, after the view that holds the new sign-in was pushed.
    const over = new AbortController();
    try {
      const id = await binding.signIn(waiting.handle.signal, waiting.settle, over.signal);
      return { id, view: this.changed() };
    } catch (error) {
      const ended = waiting.ended();
      if (ended) throw new IntegrationRefusal(ended);
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      this.names.release(by);
      waiting.done();
      over.abort();
    }
  }

  /**
   * Keep the person's own client for a kind that signs in as one, from the
   * file its place gave them (Google's client file). The file's secret goes
   * into Secrets inside the binding and is never answered back; the next
   * sign-in uses the client.
   */
  async keepClient(kind: IntegrationKind, file: string): Promise<IntegrationsView> {
    const binding = this.options.bindings.find((entry) => entry.kind === kind);
    if (!binding?.keepClientFile)
      throw new IntegrationRefusal(
        m.integrationsClientFileNotTaken({ name: INTEGRATION_KIND_NAMES[kind] }),
      );
    try {
      await binding.keepClientFile(file);
    } catch (error) {
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    }
    return this.changed();
  }

  /**
   * End the waiting sign-in. With `attempt`, only that attempt ends: a form
   * replacing its own server's attempt never ends one another window or a
   * retry started since, under any name.
   */
  cancelSignIn(attempt?: string): void {
    if (attempt !== undefined && this.signingInAttempt !== attempt) return;
    this.signingIn?.abort();
    this.signingIn = undefined;
    this.signingInAttempt = undefined;
    if (this.signInPage) {
      this.signInPage = undefined;
      this.changed();
    }
  }

  /**
   * Look for one of an integration's events since the cursor
   * (`IntegrationBinding.look`); with `connection`, only while the id
   * still stands for that connection.
   */
  async look(
    id: string,
    event: string,
    cursor: string | null,
    filter?: Record<string, string>,
    connection?: string,
    reader: IntegrationCaller = { kind: "firstmate" },
    rows?: Row[],
  ): Promise<IntegrationLook> {
    const row = this.byId(id, rows);
    const view = this.viewOf(row);
    if (connection !== undefined && connection !== row.ref)
      throw new IntegrationRefusal(
        `${view.name} was removed or replaced since the rule was saved.`,
      );
    if (view.paused) throw new IntegrationRefusal(`${view.name} is paused.`);
    const names = (row.connection.events ?? []).map((spec) => spec.name);
    if (!row.binding.look || !names.includes(event))
      throw new IntegrationRefusal(
        names.length > 0
          ? `${view.name} has no event "${event}". Its events: ${names.join(", ")}.`
          : `${view.name} tells of nothing.`,
      );
    const fields = row.connection.events?.find((spec) => spec.name === event)?.filters ?? [];
    if (Object.keys(filter ?? {}).some((key) => !fields.some((field) => field.name === key)))
      throw new IntegrationRefusal("This event does not declare that filter.");
    const look = await row.binding.look(row.connection.id, event, cursor, filter);
    const label = row.connection.fence ?? row.binding.fence;
    if (!label) return look;
    // A rule's events reach the first mate; a panel's, that panel; a hold's
    // rule's, its task. A rule's run also keeps a copy in Automation's
    // history, which the first mate's pass cleans, so that is noted too.
    if (reader.kind === "task" && look.items.length > 0 && !row.connection.fence)
      this.options.reads?.note(FIRSTMATE_READER, (this.options.now ?? Date.now)());
    return {
      ...look,
      items: look.items.map((item) => ({
        ...item,
        summary: fenced(item.summary, this.fence(label, reader, !row.connection.fence)),
      })),
    };
  }

  /**
   * A fresh fence for one answer or summary of a kind whose words anyone
   * can write (`IntegrationBinding.fence`): a random value nobody who wrote
   * them could know, and the moment they were read, noted against the
   * conversation that receives them so they go when due (`OutsideReads`).
   * A connection's own fence keeps no days, so its reads are not `noted`:
   * they never tie a reader to another kind's deletion.
   */
  private fence(label: string, reader: IntegrationCaller, noted = true): Fence {
    const at = (this.options.now ?? Date.now)();
    if (noted) {
      if (reader.kind === "panel") this.options.panelReads?.(reader.panel.key, label, at);
      else this.options.reads?.note(reader.kind === "task" ? reader.taskId : FIRSTMATE_READER, at);
    }
    return { label, value: randomBytes(FENCE_VALUE_BYTES).toString("hex"), at };
  }

  /** Each fenced kind kept for a while, and for how long (`IntegrationBinding.kept`). */
  kept(): KeptOutsideData[] {
    return this.options.bindings.flatMap(({ fence, kept }) =>
      fence && kept ? [{ label: fence, days: kept.days, what: kept.what }] : [],
    );
  }

  /**
   * The names a call reached each kept kind by before its words were
   * fenced: its identity, its connections' ids and their names now
   * (`LegacyCalls`).
   */
  legacyCalls(): LegacyCalls[] {
    const settings = this.options.store.read();
    return this.options.bindings.flatMap((binding) => {
      if (!binding.fence || !binding.kept) return [];
      const ids = [
        ...(binding.identity ? [binding.identity.id] : []),
        ...binding.connections().map((connection) => connection.id),
      ];
      const names = new Set([
        ...ids,
        ...(binding.identity ? [binding.identity.name] : []),
        ...ids.flatMap((id) => settings[id]?.name ?? []),
      ]);
      return [{ label: binding.fence, names: [...names] }];
    });
  }

  /** Stop whatever a binding started, as the app quits. */
  async dispose(): Promise<void> {
    this.cancelSignIn();
    await Promise.all(this.options.bindings.map((binding) => binding.close?.()));
  }

  async editRuns(id: string, runs: string, expected?: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    if (!row.binding.editRuns || !row.connection.canEditRuns)
      throw new IntegrationRefusal(m.integrationsMcpEditUnavailable());
    if (expected !== undefined && expected !== commandRevision(row))
      throw new IntegrationRefusal(m.integrationsMcpEditChanged());
    let saved: Row | undefined;
    await row.binding.editRuns(id, runs, (save) => {
      const ref = replaceCommand(this.options.store, row, save);
      const connection = row.binding.connections().find((entry) => entry.id === id);
      if (connection)
        saved = { ...row, connection, ref, settings: this.options.store.read()[id] ?? {} };
    });
    try {
      return this.changed();
    } catch (error) {
      if (!saved || !(error instanceof Error) || !("code" in error)) throw error;
      // A receipt must not replace a list or row a caller has read more recently.
      const revision = commandRevision(saved);
      return {
        integrations: [],
        addable: [],
        refreshPending: { id, name: this.names.rowName(saved), revision },
      };
    }
  }

  configure(id: string, patch: IntegrationSettingsPatch): IntegrationsView {
    const row = this.byId(id);
    const all = this.options.store.read();
    const next: IntegrationSettings = { ...(all[id] ?? {}) };
    if (patch.name !== undefined) {
      // A reset is a rename to the default name, checked the same way (INF-938).
      const name = patch.name ?? this.names.defaultName(row);
      this.assertNameFree(name, id);
      if (name === this.names.defaultName(row)) delete next.name;
      else next.name = name;
      delete next.renamed;
    }
    if (patch.paused !== undefined) {
      if (patch.paused) next.paused = true;
      else delete next.paused;
    }
    if (patch.actions) {
      const known = new Set(row.connection.actions.map((spec) => spec.name));
      const unknown = Object.keys(patch.actions).filter((name) => !known.has(name));
      if (unknown.length > 0)
        throw new IntegrationRefusal(
          `${this.viewOf(row).name} has no action ${unknown.join(", ")}. Its actions: ${[...known].join(", ")}.`,
        );
      const off = new Set(next.off ?? []);
      for (const [name, on] of Object.entries(patch.actions)) {
        const spec = row.connection.actions.find((entry) => entry.name === name);
        if (spec && on !== !off.has(name)) this.grant(row, spec, false);
        if (on) off.delete(name);
        else off.add(name);
      }
      if (off.size > 0) next.off = [...off].sort();
      else delete next.off;
    }
    if (Object.keys(next).length > 0) all[id] = next;
    else delete all[id];
    this.options.store.write(all);
    const view = this.changed();
    // Only once the switch is saved, since a redrawn question reads it (`actionRule`).
    if (patch.actions) this.options.ruleChanged?.();
    return view;
  }

  /**
   * Forget the connection's sign-in and its settings, and for a kind that
   * keeps words from outside, what agents read through it. The binding first
   * tells the place to forget it where it can (Google's revocation), and
   * the row goes whatever the place answered.
   */
  async remove(id: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    try {
      await row.binding.remove(row.connection.id);
    } catch (error) {
      console.warn(
        `[integrations] ${id} could not be signed out where it lives; forgetting it here: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const all = this.options.store.read();
    if (all[id]) {
      delete all[id];
      this.options.store.write(all);
    }
    // A connection added later under the same id is another one.
    const refs = this.options.store.connections();
    if (refs[id]) {
      delete refs[id];
      this.options.store.writeConnections(refs);
    }
    // A conversation in a turn is replaced once it pauses, so the row goes
    // without waiting for it.
    if (row.binding.kept && this.options.deleteOutside)
      this.options
        .deleteOutside()
        .catch((error: unknown) =>
          console.warn(
            `[integrations] what agents read through ${id} could not be deleted: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    return this.changed();
  }

  /** Ask the place now, and show its answer as the row's health. */
  async check(id: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    await row.binding.check(row.connection.id);
    return this.changed();
  }

  /** Something a row reads changed (a sign-in, its health): push the whole view. */
  changed(): IntegrationsView {
    const view = this.view();
    this.options.push?.(view);
    return view;
  }

  private rows(): Row[] {
    const settings = this.options.store.read();
    const order = integrationKindSchema.options;
    const rows = [...this.options.bindings]
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
      .flatMap((binding) =>
        binding.connections().map((connection) => ({
          binding,
          connection,
          settings: settings[connection.id] ?? {},
          ref: "",
        })),
      );
    this.names.repairNames(rows, settings);
    const away = reconcileRows(this.options.store, rows);
    this.yeses.prune(rows.map(yesRow), away);
    this.keeps.prune(rows.map((row) => row.ref));
    return rows;
  }

  private viewOf(row: Row): IntegrationView {
    return {
      id: row.connection.id,
      kind: row.binding.kind,
      ...(row.connection.host ? { host: row.connection.host } : {}),
      name: this.names.rowName(row),
      ...(row.settings.renamed ? { renamed: row.settings.renamed } : {}),
      account: row.connection.account,
      health: row.connection.health,
      paused: row.settings.paused === true,
      ...(row.connection.runs !== undefined ? { runs: row.connection.runs } : {}),
      ...(row.connection.runsAt ? { runsAt: row.connection.runsAt } : {}),
      ...(row.connection.canEditRuns ? { runsRevision: commandRevision(row) } : {}),
      ...(row.connection.door ? { door: row.connection.door } : {}),
      ...(row.connection.signIn ? { signIn: true as const } : {}),
      ...(row.connection.held ? { held: row.connection.held } : {}),
      ...(row.connection.blocked ? { blocked: true as const } : {}),
      ...(row.binding.client ? { client: row.binding.client() } : {}),
      ...(row.binding.asksItself ? { asker: row.binding.asksItself.name } : {}),
      actions: row.connection.actions.map((spec) => {
        const enabled = !row.settings.off?.includes(spec.name);
        const kept = this.keeps.keptFor(row.ref, spec.name);
        return {
          name: spec.name,
          label: spec.label,
          effect: spec.effect,
          enabled,
          rule: integrationRule(this.allowed(row, spec), enabled),
          ...(kept ? { placeKept: { asker: kept.asker, label: kept.label, at: kept.at } } : {}),
          ...(mcpToolDenied(this.mcpPolicy(), row.connection, spec)
            ? { blocked: true as const }
            : {}),
        };
      }),
      ...(row.connection.events?.length ? { events: row.connection.events.map(eventView) } : {}),
    };
  }

  /** Two holders never share a name: a name is how the crew and the first mate reach one. */
  private assertNameFree(name: string, except?: string): void {
    if (CONNECTION_REF.test(name.trim()))
      throw new IntegrationRefusal(
        `${name.trim()} reads as a connection's reference, which the app gives. Choose another name.`,
      );
    const holder = this.names.holder(name, { id: except });
    if (!holder) return;
    if ("row" in holder)
      throw new IntegrationRefusal(
        `An integration is already named ${this.viewOf(holder.row).name}. Choose another name.`,
      );
    if ("claim" in holder)
      throw new IntegrationRefusal(
        `An integration named ${name.trim()} is being added. Choose another name.`,
      );
    if ("app" in holder)
      throw new IntegrationRefusal(
        `${name.trim()} names the app's own ${holder.app} events. Choose another name.`,
      );
    throw new IntegrationRefusal(
      `${name.trim()} belongs to your ${holder.reserved} connection${holder.signedOut ? ", even while signed out" : ""}. Choose another name.`,
    );
  }

  /**
   * The row a caller means (docs/integrations.md, "Names"). A connection's
   * reference reaches only that connection, and one removed or replaced is
   * refused, never looked up again as a name. Anything else is a name or an
   * id in any case, reaching a row only when exactly one answers to it.
   */
  private find(name: string, rows: Row[] = this.rows()): Row | IntegrationAnswer {
    const wanted = name.trim();
    if (CONNECTION_REF.test(wanted)) {
      const row = rows.find((entry) => entry.ref === wanted);
      if (row) return row;
      return {
        text: `No integration is connection ${wanted} now: it was removed or replaced. List the integrations again and use one's connection or name.`,
        refused: "invalid",
      };
    }
    const key = this.names.nameKey(wanted);
    const matches = rows.filter(
      (row) => row.connection.id === key || this.names.nameKey(this.names.rowName(row)) === key,
    );
    const [only, ...more] = matches;
    if (!only) return this.unknown(name, rows);
    if (more.length === 0) return only;
    return {
      text: `"${wanted}" could mean ${matches.map((row) => `${this.viewOf(row).name} (connection ${row.ref})`).join(" or ")}. Use one's connection.`,
      refused: "invalid",
    };
  }

  /** The administrator's MCP limits on this caller, or the home's with no caller. */
  private mcpPolicy(caller?: IntegrationCaller): McpPolicy {
    return this.options.mcpPolicy?.(caller) ?? NO_MCP_POLICY;
  }

  private byId(id: string, rows: Row[] = this.rows()): Row {
    const row = rows.find((entry) => entry.connection.id === id);
    if (!row) throw new IntegrationRefusal(this.unknown(id).text);
    return row;
  }

  private unknown(name: string, rows: Row[] = this.rows()): IntegrationAnswer {
    const names = rows.map((row) => this.names.rowName(row));
    return {
      text:
        names.length > 0
          ? `No integration named "${name}". Connected: ${names.join(", ")}.`
          : `No integration named "${name}": nothing is connected. The captain connects one in Settings → Integrations.`,
      refused: "invalid",
    };
  }
}
