import { homedir } from "node:os";
import { join } from "node:path";
import {
  ACTION_NAMES,
  ACTIONS,
  type ActionActor,
  type ActionLine,
  type ActionName,
  actionActors,
  actionRefusal,
  type DirectionCitation,
  type HandoverOffer,
  isMultiMachineLine,
  isProjectChange,
  OWN_WORDS_ACTIONS,
} from "@shared/actions";
import type { IntegrationsView } from "@shared/integrations";
import type { CoreInvokeChannel } from "@shared/ipc";
import type { KeymapSnapshot } from "@shared/keymap";
import type { KnowledgeDirectionChanged, KnowledgeDirectionHeard } from "@shared/knowledge";
import { REMOTE_ACCESS_DISABLED } from "@shared/managedPolicy";
import { knownPanels } from "@shared/panelArrangement";
import type { Layout } from "@shared/preferences";
import { someRemoteAllowed } from "@shared/remoteAccess";
import { runbookGatesOf } from "@shared/surfaces";
import type { ProjectView } from "@shared/tasks";
import { isWindowChannel, WINDOW_ONLY_CHANNELS } from "@shared/windowAsks";
import { parseWithZodRefusal } from "@shared/zodRefusal";
import { Type } from "typebox";
import { LOCAL_CLIENT } from "../connection/connection";
import type { CoreDispatch } from "../dispatcher";
import { renderSignInRefusal, SignInRequiredError } from "../forge";
import { DIRECTION_HEARD_FIELD_REFUSAL } from "../orchestrator/captainOverrides";
import { boundTool, stringEnum } from "../session/tools";
import { appReadList, type ReadHost, runAppRead, windowComputer } from "./appReads";
import { listSurfaces } from "./personalizeTool";

export type AppToolsDelegate = {
  dispatch: CoreDispatch;
  /** Files the hands line's card for the captain; answers what the Firstmate is told. */
  handover?: (target: NonNullable<ActionLine["handover"]>, offer: HandoverOffer) => string;
  /**
   * Puts up the host's own card for a line that proposes (`ActionLine.proposes`),
   * at any wake; answers what the Firstmate is told, or throws a refusal.
   */
  propose?: (action: ActionName, value: unknown) => Promise<string>;
  changeProject?: (action: ActionName, value: unknown, actor: ActionActor) => Promise<string>;
  actor: () => Extract<ActionActor, { kind: "firstmate" }>;
  /**
   * Checks the captain's words a `direction` change cites (`from`, and
   * `task` for a task's Crewmate tab or standing reply) and answers where
   * they were heard, nothing when it cites none, or the refusal.
   */
  heard?: (
    change: DirectionCitation & { op: string; id?: string; text?: string; scope?: string },
  ) => { ok: true; heard?: KnowledgeDirectionHeard } | { ok: false; text: string };
  /**
   * For a direction change that cites no words of the captain's, read before
   * it saves: the words its answer opens with once saved, when the turn
   * carries words or a click it could have cited (`unheardDirectionNotice`).
   */
  unheard?: (
    change: DirectionCitation & { op: string; id?: string; text?: string; scope?: string },
  ) => ((saved: KnowledgeDirectionChanged) => string) | undefined;
  /** The home's system, for an offer whose words name its settings; a Mac's unless named. */
  platform?: string;
  /** The window's installed keys, which `keyboard.keys` reads; null or absent with no window open, which reads the saved keys. */
  installedKeys?: () => KeymapSnapshot | null;
  /** The runbooks, which `runbooks.crew` and a runbook's `firstmate.guide` read; absent reads that none are connected. */
  runbooks?: ReadHost["runbooks"];
};

/** A direction change's value, as the delegate's checks read it. */
function heardChange(
  value: unknown,
): DirectionCitation & { op: string; id?: string; text?: string; scope?: string } {
  return (value ?? {}) as DirectionCitation & {
    op: string;
    id?: string;
    text?: string;
    scope?: string;
  };
}

/** Where the captain's words a direction change cites were heard, as the delegate checks them. */
function heardOf(
  delegate: AppToolsDelegate,
  value: unknown,
): { ok: true; heard?: KnowledgeDirectionHeard } | { ok: false; text: string } {
  const change = heardChange(value);
  if (typeof change === "object" && change !== null && Object.hasOwn(change, "heard"))
    return { ok: false, text: DIRECTION_HEARD_FIELD_REFUSAL };
  if (change.from === undefined && change.task === undefined) return { ok: true };
  return delegate.heard
    ? delegate.heard(change)
    : { ok: false, text: "Nothing was saved: this seat cannot check the captain's words." };
}

/**
 * The card a hands line offers: the line's own when it has one, built from
 * the value the Firstmate passed and the line's current value, or a plain
 * Open Settings card that says the line.
 */
export async function handoverOffer(
  dispatch: CoreDispatch,
  action: ActionName,
  raw: unknown,
  platform = "darwin",
): Promise<HandoverOffer> {
  const line: ActionLine = ACTIONS[action];
  if (
    [
      "device-invite",
      "device-remove",
      "device-address",
      "device-update",
      "device-tailscale",
      "device-sign-in",
    ].includes(action)
  ) {
    const policy = await dispatch("inf:policy:get", []);
    // Every kind closed; a kind closed alone is refused where its path is.
    if (!someRemoteAllowed(policy.effective)) throw new Error(REMOTE_ACCESS_DISABLED);
  }
  if (!line.offer)
    return {
      cardId: `app-${action}`,
      title: line.line,
      paragraphs: [line.line],
      label: "Open Settings",
      decline: "Not now",
    };
  // A value the line does not read is refused, never offered as something
  // else: an address that is not one never becomes a card for a link.
  const value = parseWithZodRefusal(line.value, raw ?? {}, { prefix: "value" }) as Record<
    string,
    unknown
  >;
  const current = line.current ? await dispatch(line.current as CoreInvokeChannel, []) : null;
  const also = line.offerReads ? await dispatch(line.offerReads, []) : undefined;
  return line.offer(value, current, { platform, ...(also === undefined ? {} : { also }) });
}

/**
 * The window a line's own requests go to (docs/view.md, "What the first mate
 * asks of a window"): the named Mac's that controls this one, for a window's
 * own request, or this computer's window for a key reminder, which only a
 * window keeps. Undefined means the core answers itself.
 */
export async function windowOf(
  dispatch: CoreDispatch,
  line: ActionLine,
  computer: string | undefined,
): Promise<{ deviceId: string; name: string } | undefined> {
  if (computer !== undefined) {
    if (!line.change || !isWindowChannel(line.change))
      throw new Error(
        "computer names a window only for a window's own setting; this one is the first mate's computer's.",
      );
    return windowComputer(dispatch, computer);
  }
  return line.change && WINDOW_ONLY_CHANNELS.has(line.change)
    ? { deviceId: LOCAL_CLIENT, name: "this computer" }
    : undefined;
}

/** Each request preserves unrelated values on the existing whole-value channels. */
export async function actionRequest(
  dispatch: CoreDispatch,
  action: ActionName,
  raw: unknown,
  evidence?: string,
): Promise<unknown[]> {
  const line: ActionLine = ACTIONS[action];
  const value = parseWithZodRefusal(line.value, raw, { prefix: "value" }) as Record<
    string,
    unknown
  >;
  let current: unknown = line.current
    ? await dispatch(line.current as CoreInvokeChannel, [])
    : null;
  if (action === "panel") {
    const personal = await dispatch("inf:plugins:personal:list", []);
    const { held: knowledge } = await dispatch("inf:knowledge:enabled", []);
    const rules = await dispatch("inf:automation:list", []);
    const automation = rules.state === "ready" && rules.rules.length > 0;
    const runbooks = await dispatch("inf:settings:runbooks:get", []);
    const surfaces = listSurfaces(current as Layout, personal, {
      knowledge,
      automation,
      ...runbookGatesOf(runbooks),
    });
    const find = (name: string) => {
      const found =
        surfaces.find((s) => s.id === name) ??
        surfaces.find((s) => s.title.toLowerCase() === name.toLowerCase());
      if (!found)
        throw new Error(
          `No surface "${name}". Your surfaces: ${surfaces.map((s) => s.id).join(", ")}. The captain's panels switch is in Settings.`,
        );
      return found;
    };
    // A reset names no surface: every panel goes back where it asks to be.
    const surface = value.surface === undefined ? undefined : find(value.surface as string);
    // "Put Rolling alpha above Mac CI": the panel it goes next to.
    const next = (value.above ?? value.below) as string | undefined;
    current = {
      layout: current,
      surface,
      surfaces,
      known: knownPanels(personal),
      ...(next !== undefined ? { neighbour: find(next) } : {}),
      ...(value.projects !== undefined
        ? {
            projects:
              value.projects === "all"
                ? null
                : panelProjectIds(
                    value.projects as string[],
                    await dispatch("inf:projects:list", []),
                  ),
          }
        : {}),
    };
  }
  return line.toRequest(
    value,
    current,
    (path) =>
      path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path,
    evidence,
  );
}

/**
 * The project ids a panel action's `projects` names, each by id, key or
 * name; an archived or unknown one is refused with the projects it may name.
 */
export function panelProjectIds(
  names: readonly string[],
  projects: readonly Pick<ProjectView, "id" | "key" | "name" | "archived">[],
): string[] {
  const open = projects.filter((project) => !project.archived);
  return names.map((name) => {
    const lower = name.toLowerCase();
    const found =
      open.find((project) => project.id === name) ??
      open.find((project) => project.key.toLowerCase() === lower) ??
      open.find((project) => project.name.toLowerCase() === lower);
    if (!found)
      throw new Error(
        `No project "${name}". Your projects: ${open.map((project) => `${project.name} (${project.key})`).join(", ")}.`,
      );
    return found.id;
  });
}

export function actionValue(action: ActionName, current: unknown): Record<string, unknown> {
  return ACTIONS[action].readValue(current);
}
/**
 * A line's current value for app_state: from the named computer's window when
 * `namedWindow` is set and the line belongs to a window, else this computer's
 * (or this computer's window's for a key reminder, where no window reads null).
 */
async function stateOf(
  delegate: AppToolsDelegate,
  line: ActionLine,
  name: ActionName,
  namedWindow?: { deviceId: string; name: string },
  windowReads?: Map<string, Promise<unknown>>,
): Promise<unknown> {
  const channel = line.current as CoreInvokeChannel;
  if (namedWindow && line.change && isWindowChannel(line.change)) {
    let reading = windowReads?.get(channel);
    if (!reading) {
      reading = delegate.dispatch(channel, [], {
        ...delegate.actor(),
        action: name,
        window: namedWindow,
      });
      windowReads?.set(channel, reading);
    }
    return reading;
  }
  const window = await windowOf(delegate.dispatch, line, undefined);
  if (!window) return delegate.dispatch(channel, []);
  return delegate
    .dispatch(channel, [], {
      ...delegate.actor(),
      action: name,
      window,
    })
    .catch(() => null);
}

export function createAppTools(delegate: AppToolsDelegate) {
  return [
    boundTool({
      name: "app_state",
      label: "App actions",
      description:
        "App actions: schemas, current values, who may act (captainAllowed, firstmateAllowed); asked: the captain asked in any form, own-words: their typed words, judgment: your own reason, each at any wake. area reads lists reads, a runbook's crew part among them, which your runbook text leaves out. No changes.",
      parameters: Type.Object({
        area: Type.Optional(
          stringEnum([
            "projects",
            "appearance",
            "general",
            "panels",
            "intelligence",
            "integrations",
            "automation",
            "reads",
          ]),
        ),
        read: Type.Optional(Type.String()),
        args: Type.Optional(Type.Unsafe<Record<string, unknown>>({ type: "object" })),
        computer: Type.Optional(
          Type.String({
            minLength: 1,
            description:
              "For a window's own setting (window true): the computer, by name or id, that controls this one and whose window to read. Omit it for this computer.",
          }),
        ),
      }),
      run: async (params) => {
        if (params.read !== undefined) {
          if (params.computer !== undefined)
            throw new Error(
              "Reads answer the first mate's computer; computer names a window only for a window's own setting.",
            );
          return {
            text: await runAppRead(delegate.dispatch, params.read, params.args, delegate),
          };
        }
        if (params.area === "reads") return { text: appReadList() };
        try {
          const namedWindow =
            params.computer !== undefined
              ? await windowComputer(delegate.dispatch, params.computer as string)
              : undefined;
          const windowReads = namedWindow ? new Map<string, Promise<unknown>>() : undefined;
          const lines = await Promise.all(
            ACTION_NAMES.filter((name) => !params.area || ACTIONS[name].area === params.area).map(
              async (name) => {
                const line = ACTIONS[name];
                return {
                  action: name,
                  area: line.area,
                  tier: line.tier,
                  ...actionActors(line),
                  allowedNow:
                    line.proposes === true ||
                    isProjectChange(name) ||
                    !actionRefusal(line, {
                      ...delegate.actor(),
                      evidence: "permission preview",
                    }),
                  line: line.lineOn?.(delegate.platform ?? "darwin") ?? line.line,
                  valueSchema: line.value.toJSONSchema(),
                  // A window's own setting: app_change's computer names which window.
                  ...(line.change && isWindowChannel(line.change) ? { window: true } : {}),
                  current: actionValue(
                    name,
                    line.current
                      ? await stateOf(delegate, line, name, namedWindow, windowReads)
                      : null,
                  ),
                };
              },
            ),
          );
          return { text: JSON.stringify(lines) };
        } catch (error) {
          return { text: error instanceof Error ? error.message : String(error) };
        }
      },
    }),
    boundTool({
      name: "app_change",
      label: "Change app setting",
      description: `Apply a catalog action (schema: app_state). evidence quotes the captain's ask (their message, card choice or schedule), never your own, except a judgment action's reason; ${OWN_WORDS_ACTIONS.join(", ")} need their typed words. For project-settings, project-runs-on and project-move, on_words true declares the exact change their words named; omit it to propose with its source as evidence, applied only on the app’s card, once. Hands offer a card (project-setup at any wake); yours explain.`,
      parameters: Type.Object({
        action: stringEnum(ACTION_NAMES),
        value: Type.Object({}, { additionalProperties: true }),
        evidence: Type.String({ minLength: 1 }),
        on_words: Type.Optional(Type.Boolean()),
        computer: Type.Optional(
          Type.String({
            minLength: 1,
            description:
              "For a window's own setting (window true in app_state): the Mac, by name or id, that controls this one and whose window the captain means, usually the one captain_at names. Omit it for this computer.",
          }),
        ),
      }),
      run: async (params) => {
        try {
          const action = params.action as ActionName;
          if (!ACTION_NAMES.includes(action)) return { text: "No such app action." };
          // A proposal changes nothing, so any wake may make one: only the
          // captain's click on the host's card runs the change.
          if (ACTIONS[action].proposes)
            return {
              text: delegate.propose
                ? await delegate.propose(action, params.value)
                : ACTIONS[action].line,
            };
          const named = (params.value as { surface?: unknown } | undefined)?.surface;
          const window = await windowOf(
            delegate.dispatch,
            ACTIONS[action],
            params.computer as string | undefined,
          );
          const cited =
            action === "direction" ? heardOf(delegate, params.value) : { ok: true as const };
          if (!cited.ok) return { text: cited.text };
          const unheard =
            action === "direction" && !cited.heard
              ? delegate.unheard?.(heardChange(params.value))
              : undefined;
          const actor = {
            ...delegate.actor(),
            action,
            evidence: params.evidence as string,
            projectWords: params.on_words === true,
            ...(action === "panel" && typeof named === "string" ? { target: named } : {}),
            ...(window ? { window } : {}),
            ...(cited.heard ? { heard: cited.heard } : {}),
          };
          // A window's own request, and the reads around it, go to that window.
          const asked: CoreDispatch = ((channel: CoreInvokeChannel, args: unknown) =>
            delegate.dispatch(channel, args, actor)) as CoreDispatch;
          if (isProjectChange(action) && delegate.changeProject)
            return { text: await delegate.changeProject(action, params.value, actor) };
          const refusal = actionRefusal(ACTIONS[action], actor);
          if (refusal) {
            const line = ACTIONS[action];
            if (line.tier === "hands" && line.handover && delegate.actor().wake !== "other") {
              if (!delegate.handover)
                return {
                  text: isMultiMachineLine(line)
                    ? line.line
                    : `${line.line} Use emit_card with an open ${line.handover} button.`,
                };
              const offer = await handoverOffer(
                delegate.dispatch,
                action,
                params.value,
                delegate.platform,
              );
              return { text: delegate.handover(line.handover, offer) };
            }
            return { text: `${refusal} ${line.line}` };
          }
          const line = ACTIONS[action];
          if (!line.change || !line.current) return { text: line.line };
          // A window's request is built from one reading of its value, which
          // the change carries so the window changes only what it changes.
          const read = window ? await asked(line.current as CoreInvokeChannel, []) : undefined;
          const reading: CoreDispatch = window
            ? (((channel: CoreInvokeChannel, args: unknown) =>
                channel === line.current
                  ? Promise.resolve(read)
                  : asked(channel, args)) as CoreDispatch)
            : asked;
          const args = await actionRequest(
            reading,
            action,
            params.value,
            params.evidence as string,
          );
          const answer = window
            ? await delegate.dispatch(line.change as CoreInvokeChannel, args, {
                ...actor,
                window: {
                  ...window,
                  read,
                  ...(line.sets
                    ? {
                        sets: line.sets(
                          parseWithZodRefusal(line.value, params.value, {
                            prefix: "value",
                          }) as Record<string, unknown>,
                        ),
                      }
                    : {}),
                },
              })
            : await asked(line.change as CoreInvokeChannel, args);
          // A window answers its whole value with the change, checked as it
          // arrives, so a change it made is never lost to a read after it.
          const result =
            window || action === "integration-settings"
              ? answer
              : await asked(line.current as CoreInvokeChannel, []);
          // The notice is the answer's first field, before the long list of
          // every direction, so it is read first and the answer stays JSON.
          const notice = unheard?.(answer as KnowledgeDirectionChanged);
          return {
            text: JSON.stringify({
              ...(notice ? { notice } : {}),
              action,
              ...(line.answers ? { answer: line.answers(answer) } : {}),
              ...(action === "integration-settings" && (result as IntegrationsView).refreshPending
                ? {}
                : { current: actionValue(action, result) }),
            }),
          };
        } catch (error) {
          if (error instanceof SignInRequiredError)
            return { text: renderSignInRefusal(error.refusal) };
          return { text: error instanceof Error ? error.message : String(error) };
        }
      },
    }),
  ];
}
